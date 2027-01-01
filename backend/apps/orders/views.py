import re
import logging
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Count, DecimalField, F, Q, Sum
from django.db.models.functions import Coalesce
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import AuthenticationFailed, NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from apps.accounts.serializers import AddressSerializer, UserSerializer
from apps.catalog.models import Product, ProductVariant, StoreSettings
from apps.common.money import cents_to_str, from_cents, to_cents
from apps.core.demo_guard import (
    filter_demo_admin_customers,
    filter_demo_admin_orders,
    guard_demo_admin_destructive,
    is_demo_admin,
)
from apps.core.throttles import CheckoutRateThrottle
from apps.core.emails import (
    dispatch_email_safely,
    build_order_confirmation_email,
    build_payment_receipt_email,
    build_order_processing_email,
    build_order_shipped_email,
    build_order_delivered_email,
    build_order_cancelled_email,
)
from apps.orders.models import (

    Cart,
    CartItem,
    Coupon,
    NewsletterSubscription,
    Order,
    OrderItem,
    PaymentWebhookEvent,
    WishlistItem,
)
from apps.orders.payments import (
    PaymentConfigurationError,
    PaymentError,
    PaymentProviderError,
    get_payment_provider,
)

from .serializers import (
    CartItemSerializer,
    CouponInputSerializer,
    CouponSerializer,
    LowStockSerializer,
    OrderItemSerializer,
    OrderSerializer,
    OrderUpdateSerializer,
    NewsletterSerializer,
    WishlistItemSerializer,
    shipping_cost_cents,
    shipping_quote_data,
    validate_coupon,
)

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
logger = logging.getLogger("studio.orders")


def _dispatch_email_safely(email_message):
    """Deliver an email message safely without failing parent workflows on network or provider error."""
    return dispatch_email_safely(email_message)


def _restore_order_stock_and_notify(order: Order, actor=None, note: str = "") -> None:
    """Restore deducted variant stock on order cancellation/expiry and safely trigger restock alerts."""
    if not order.is_stock_deducted:
        return
    from apps.catalog.inventory_service import record_inventory_movement
    from apps.catalog.models import InventoryAdjustment

    restocked: list[tuple[int, int]] = []
    for item in order.items.all():
        variant = (
            ProductVariant.objects.select_for_update()
            .filter(product=item.product, sku=item.sku)
            .first()
        )
        if variant:
            prev_stock = variant.stock
            new_stock = prev_stock + item.quantity
            variant.stock = new_stock
            variant.save(update_fields=["stock"])
            record_inventory_movement(
                variant=variant,
                previous_quantity=prev_stock,
                new_quantity=new_stock,
                movement_type=InventoryAdjustment.MOVEMENT_CANCELLATION,
                reason=InventoryAdjustment.REASON_ORDER_CANCELLATION,
                note=note or f"Order {order.order_number} cancelled",
                actor=actor,
                order_number=order.order_number,
                reference_key=f"order:{order.order_number}:cancellation:{variant.pk}",
            )
            if prev_stock <= 0 and item.quantity > 0:
                restocked.append((variant.pk, prev_stock))
    order.is_stock_deducted = False

    if restocked:
        from apps.catalog.restock_notifications import notify_variant_back_in_stock

        for vid, prev in restocked:
            try:
                v = ProductVariant.objects.select_related("product", "color", "size").filter(pk=vid).first()
                if v and v.stock > 0:
                    notify_variant_back_in_stock(v, prev)
            except Exception as exc:
                logger.warning(f"Failed to trigger back-in-stock notifications for variant {vid}: {exc}")



def _guest_key_from_request(request) -> str:
    session_id = request.headers.get("x-guest-session-id") or request.META.get("HTTP_X_GUEST_SESSION_ID")
    if session_id:
        cleaned = re.sub(r"[^a-zA-Z0-9_-]", "", str(session_id))[:56]
        if cleaned:
            return f"guest:{cleaned}"
    return "guest:default"


def _owner(request):
    """(user_or_None, owner_key)"""
    user = request.user
    if user and user.is_authenticated:
        return user, None
    return None, _guest_key_from_request(request)


def _cart(request):
    user, key = _owner(request)
    if user:
        cart, _ = Cart.objects.get_or_create(user=user)
    else:
        cart, _ = Cart.objects.get_or_create(owner_key=key)
    return cart


def _cart_data(cart: Cart) -> dict:
    items = cart.items.select_related("variant__product", "variant__color", "variant__size").prefetch_related("variant__product__images").all()
    serialized = CartItemSerializer(items, many=True).data
    subtotal_cents = sum(to_cents(i["unit_price"]) * i["quantity"] for i in serialized)
    return {
        "item_count": sum(i["quantity"] for i in serialized),
        "subtotal": cents_to_str(subtotal_cents),
        "items": serialized,
    }


def _require_auth(request):
    user = request.user
    if not user or not user.is_authenticated:
        raise AuthenticationFailed("Authentication credentials were not provided.")
    return user


def _require_staff(request):
    user = _require_auth(request)
    if not user.is_staff:
        raise PermissionDenied("Staff only.")
    return user


# --- Cart -----------------------------------------------------------------------


def _cart_quantity(value):
    try:
        if isinstance(value, bool) or (isinstance(value, float) and not value.is_integer()):
            raise ValueError
        quantity = int(value)
        if quantity < 1:
            raise ValueError
        return quantity
    except (TypeError, ValueError):
        raise ValidationError({"quantity": ["Quantity must be a positive integer."]})


@api_view(["GET"])
@permission_classes([AllowAny])
def cart_view(request):
    return Response(_cart_data(_cart(request)))


@api_view(["POST"])
@permission_classes([AllowAny])
def cart_add_item(request):
    variant_id = request.data.get("variant_id")
    if not variant_id:
        raise ValidationError({"variant_id": ["Variant ID is required."]})
    variant = ProductVariant.objects.filter(pk=variant_id).first()
    if not variant:
        raise ValidationError({"variant_id": ["Variant not found."]})
    if variant.stock <= 0:
        raise ValidationError({"variant_id": ["This size is currently out of stock."]})

    quantity = _cart_quantity(request.data.get("quantity", 1))

    cart = _cart(request)
    item = cart.items.filter(variant=variant).first()
    current_qty = item.quantity if item else 0
    new_total_qty = current_qty + quantity

    if new_total_qty > variant.stock:
        available_more = max(0, variant.stock - current_qty)
        if available_more == 0:
            raise ValidationError({
                "quantity": [f"You already have the maximum available quantity ({variant.stock}) in your bag."]
            })
        else:
            raise ValidationError({
                "quantity": [f"Only {variant.stock} available in this size. You can add at most {available_more} more."]
            })

    if item:
        item.quantity = new_total_qty
        item.save(update_fields=["quantity"])
    else:
        CartItem.objects.create(cart=cart, variant=variant, quantity=quantity)

    return Response(_cart_data(cart), status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@permission_classes([AllowAny])
def cart_item_detail(request, pk):
    cart = _cart(request)
    item = cart.items.select_related("variant__product").filter(pk=pk).first()
    if not item:
        raise NotFound("Cart item not found.")
    if request.method == "DELETE":
        item.delete()
        return Response(_cart_data(cart))

    quantity = _cart_quantity(request.data.get("quantity"))

    if quantity > item.variant.stock:
        if item.variant.stock <= 0:
            raise ValidationError({
                "quantity": [f"'{item.variant.product.name}' is now out of stock."]
            })
        raise ValidationError({
            "quantity": [f"Only {item.variant.stock} available for {item.variant.sku}."]
        })

    item.quantity = quantity
    item.save(update_fields=["quantity"])
    return Response({"cart": _cart_data(cart), "item": CartItemSerializer(item).data})


@api_view(["POST"])
@permission_classes([AllowAny])
def cart_merge(request):
    user = _require_auth(request)
    guest_key = _guest_key_from_request(request)
    guest = Cart.objects.filter(owner_key=guest_key).first()
    if not guest and guest_key != "guest":
        guest = Cart.objects.filter(owner_key="guest").first()
    mine, _ = Cart.objects.get_or_create(user=user)
    if guest:
        for g in guest.items.select_related("variant").all():
            existing = mine.items.filter(variant=g.variant).first()
            if existing:
                existing.quantity = min(existing.quantity + g.quantity, g.variant.stock)
                existing.save(update_fields=["quantity"])
            else:
                merged_qty = min(g.quantity, g.variant.stock)
                if merged_qty > 0:
                    CartItem.objects.create(cart=mine, variant=g.variant, quantity=merged_qty)
        guest.items.all().delete()
        guest.delete()
    return Response(_cart_data(mine))


# --- Wishlist --------------------------------------------------------------------


def _wishlist_qs(user, key: str):
    base = WishlistItem.objects.select_related("product__category", "variant").prefetch_related(
        "product__images",
        "product__variants__color",
        "product__variants__size",
    )
    if user:
        return base.filter(user=user)
    return base.filter(owner_key=key)


def _wishlist_data(user, key: str, request=None) -> list:
    items = _wishlist_qs(user, key)
    return WishlistItemSerializer(items, many=True, context={"request": request} if request else {}).data


@api_view(["GET", "POST", "DELETE"])
@permission_classes([AllowAny])
def wishlist_view(request):
    user, key = _owner(request)
    if request.method == "GET":
        return Response(_wishlist_data(user, key, request))

    if request.method == "DELETE":
        if user:
            WishlistItem.objects.filter(user=user).delete()
        else:
            WishlistItem.objects.filter(owner_key=key).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    product = Product.objects.filter(pk=request.data.get("product_id")).first()
    if not product:
        raise NotFound("Product not found.")

    raw_variant_id = request.data.get("variant_id")
    variant = None
    if raw_variant_id is not None and raw_variant_id != "":
        variant = ProductVariant.objects.filter(pk=raw_variant_id, product=product).first()
        if not variant:
            raise ValidationError({"variant_id": ["Selected variant does not belong to this product."]})

    if user:
        item, created = WishlistItem.objects.get_or_create(
            user=user,
            product=product,
            defaults={"owner_key": None, "variant": variant},
        )
    else:
        item, created = WishlistItem.objects.get_or_create(
            owner_key=key,
            product=product,
            defaults={"user": None, "variant": variant},
        )

    if not created and variant is not None and item.variant_id != variant.id:
        item.variant = variant
        item.save(update_fields=["variant"])

    return Response(
        {
            "id": item.id,
            "product_id": product.pk,
            "variant_id": item.variant_id,
            "created": created,
            "count": _wishlist_qs(user, key).count(),
        },
        status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
    )


@api_view(["DELETE"])
@permission_classes([AllowAny])
def wishlist_delete(request, product_id):
    user, key = _owner(request)
    if user:
        WishlistItem.objects.filter(user=user, product_id=product_id).delete()
    else:
        WishlistItem.objects.filter(owner_key=key, product_id=product_id).delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["POST"])
@permission_classes([AllowAny])
@transaction.atomic
def wishlist_merge(request):
    """Merge guest session wishlist into the authenticated user's wishlist without duplicates."""
    user = _require_auth(request)
    guest_key = _guest_key_from_request(request)
    guest_items = list(
        WishlistItem.objects.filter(owner_key=guest_key).select_related("product", "variant")
    )
    if guest_key != "guest:default" and not guest_items:
        guest_items = list(
            WishlistItem.objects.filter(owner_key="guest:default").select_related("product", "variant")
        )

    for g in guest_items:
        existing = WishlistItem.objects.filter(user=user, product=g.product).first()
        if existing:
            if existing.variant_id is None and g.variant_id is not None:
                existing.variant = g.variant
                existing.save(update_fields=["variant"])
            g.delete()
        else:
            g.user = user
            g.owner_key = None
            g.save(update_fields=["user", "owner_key"])

    return Response(_wishlist_data(user, "", request))


@api_view(["POST"])
@permission_classes([AllowAny])
@transaction.atomic
def wishlist_move_to_cart(request, product_id):
    """
    Validate selected variant + live stock and move a saved wishlist item into the active cart.
    Does not auto-select an invalid or out-of-stock variant.
    """
    user, key = _owner(request)
    wish_item = _wishlist_qs(user, key).filter(product_id=product_id).first()
    if not wish_item:
        raise NotFound("Wishlist item not found.")

    raw_vid = request.data.get("variant_id")
    target_vid = raw_vid if raw_vid not in (None, "") else wish_item.variant_id
    if not target_vid:
        raise ValidationError({"variant_id": ["Please select an available color and size before adding to bag."]})

    variant = ProductVariant.objects.select_for_update().filter(pk=target_vid, product_id=product_id).first()
    if not variant:
        raise ValidationError({"variant_id": ["Selected size/color variant is invalid for this product."]})
    if variant.stock <= 0:
        raise ValidationError({"variant_id": ["Selected variant is currently out of stock."]})

    quantity = _cart_quantity(request.data.get("quantity", 1))

    cart = _cart(request)
    cart_item = cart.items.filter(variant=variant).first()
    current_qty = cart_item.quantity if cart_item else 0
    if current_qty + quantity > variant.stock:
        available_more = max(0, variant.stock - current_qty)
        msg = (
            f"You already have the maximum available stock ({variant.stock}) of {variant.sku} in your bag."
            if available_more == 0
            else f"Only {available_more} more available for {variant.sku} ({variant.stock} in stock)."
        )
        raise ValidationError({"quantity": [msg]})

    if cart_item:
        cart_item.quantity = current_qty + quantity
        cart_item.save(update_fields=["quantity"])
    else:
        CartItem.objects.create(cart=cart, variant=variant, quantity=quantity)

    if not request.data.get("keep_in_wishlist"):
        wish_item.delete()

    return Response(
        {
            "cart": _cart_data(cart),
            "wishlist": _wishlist_data(user, key, request),
        }
    )


# --- Checkout -----------------------------------------------------------------------


@api_view(["GET"])
@permission_classes([AllowAny])
def shipping_quote(request):
    return Response(shipping_quote_data())


@api_view(["POST"])
@permission_classes([AllowAny])
def checkout_coupon(request):
    cart = _cart(request)
    subtotal = _cart_subtotal_cents(cart)
    return Response(validate_coupon(str(request.data.get("code", "")), subtotal))


@api_view(["POST"])
@permission_classes([AllowAny])
def checkout_validate(request):
    cart = _cart(request)
    errors = []
    for item in cart.items.select_related("variant").all():
        if item.quantity > item.variant.stock:
            errors.append({"sku": item.variant.sku, "message": f"Only {item.variant.stock} available."})
    subtotal = _cart_subtotal_cents(cart)
    coupon_code = request.data.get("coupon_code") or None
    return Response(
        {
            "ok": len(errors) == 0,
            "errors": errors,
            "coupon": validate_coupon(coupon_code, subtotal) if coupon_code else None,
        }
    )


def _cart_subtotal_cents(cart: Cart) -> int:
    total = Decimal("0.00")
    for item in cart.items.select_related("variant").all():
        total += item.variant.effective_price() * item.quantity
    return to_cents(total)


def _next_order_number() -> str:
    latest = Order.objects.order_by("-id").first()
    seq = (latest.id if latest else 0) + 1
    return f"ST-{1000 + seq * 17}"


def _address_from_payload(payload: dict) -> dict:
    keys = ["recipient", "line1", "line2", "city", "state", "postal_code", "country", "phone"]
    return {k: str(payload.get(k, "")) for k in keys}


def _owns_checkout_order(request, order):
    if order.user_id is not None:
        return request.user.is_authenticated and request.user.pk == order.user_id
    return bool(order.guest_session_key) and _guest_key_from_request(request) == order.guest_session_key


def _checkout_replay(request, idempotency_key):
    order = Order.objects.filter(idempotency_key=idempotency_key).prefetch_related("items").first()
    if order and not _owns_checkout_order(request, order):
        raise ValidationError({"detail": "This checkout request could not be reused."})
    return order


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([CheckoutRateThrottle])
@transaction.atomic
def place_order(request):
    body = request.data
    payment = body.get("payment") or {}

    # Extract Idempotency Key from standard headers or request payload
    raw_idempotency = (
        request.headers.get("Idempotency-Key")
        or request.META.get("HTTP_IDEMPOTENCY_KEY")
        or body.get("idempotency_key")
    )
    idempotency_key = str(raw_idempotency).strip()[:120] if raw_idempotency else None

    # Fast-path idempotency replay: if order already exists with this key, return it immediately
    if idempotency_key:
        existing_order = _checkout_replay(request, idempotency_key)
        if existing_order:
            return Response(OrderSerializer(existing_order).data, status=status.HTTP_200_OK)

    # Server configuration strictly controls the active payment provider.
    # Never permit clients to downgrade a live/sandbox PayMongo deployment to "mock".
    env_provider = getattr(settings, "PAYMENTS_PROVIDER", "mock").strip().lower()
    if env_provider == "paymongo":
        provider_name = "paymongo"
    else:
        provider_name = "mock"

    card_number = str(payment.get("number", "")).replace(" ", "")
    last4 = card_number[-4:] if len(card_number) >= 4 else "4242"

    # Simulate declines only when the server itself is configured in mock payment mode.
    if provider_name == "mock":
        if card_number == "4242424242424444":
            return Response({"detail": "Your card was declined. Try 4242 4242 4242 4242."}, status=status.HTTP_402_PAYMENT_REQUIRED)
        if last4 and last4[-1].isdigit() and int(last4[-1]) % 5 == 0:
            return Response({"detail": "Your card was declined."}, status=status.HTTP_402_PAYMENT_REQUIRED)

    cart = _cart(request)
    # Concurrency Lock: Lock the Cart record so concurrent checkout attempts cannot duplicate
    locked_cart = Cart.objects.select_for_update().filter(pk=cart.pk).first()
    if not locked_cart:
        raise ValidationError({"detail": "Cart not found."})

    # Re-check idempotency key under cart lock (in case concurrent thread finished while waiting)
    if idempotency_key:
        existing_order = _checkout_replay(request, idempotency_key)
        if existing_order:
            return Response(OrderSerializer(existing_order).data, status=status.HTTP_200_OK)

    items = list(locked_cart.items.select_related("variant__product", "variant__color", "variant__size").all())
    if not items:
        raise ValidationError({"detail": "Cart is empty."})

    # Concurrency Lock: Lock all variants to prevent overselling race conditions
    variant_ids = [item.variant_id for item in items]
    locked_variants = {
        v.id: v for v in ProductVariant.objects.select_for_update().filter(id__in=variant_ids)
    }
    for item in items:
        v = locked_variants.get(item.variant_id)
        if not v:
            raise ValidationError({"detail": f"Variant {item.variant_id} is no longer available."})
        if v.stock < item.quantity:
            raise ValidationError({"stock": [f"Only {v.stock} available for {v.sku}."]})

    subtotal_c = _cart_subtotal_cents(cart)
    coupon = validate_coupon(body.get("coupon_code"), subtotal_c)
    if body.get("coupon_code") and (not coupon or not coupon["valid"]):
        raise ValidationError({"coupon": [coupon["error"] or "Invalid coupon."]})
    discount_c = to_cents(coupon["discount"]) if coupon and coupon["valid"] else 0
    shipping_c = shipping_cost_cents(str(body.get("shipping_method", "standard")), max(0, subtotal_c - discount_c))
    settings_obj = StoreSettings.get_solo()
    tax_c = round((subtotal_c - discount_c + shipping_c) * settings_obj.tax_rate)
    total_c = max(0, subtotal_c - discount_c) + shipping_c + tax_c

    user, guest_key = _owner(request)
    shipping_address = _address_from_payload(body.get("shipping_address") or {})
    billing_same = bool(body.get("billing_same_as_shipping", True))
    billing_address = shipping_address if billing_same else _address_from_payload(body.get("billing_address") or {})
    now = timezone.now()

    raw_email = body.get("customer_email") or (user.email if user else "")
    customer_email = str(raw_email).strip().lower()
    if not EMAIL_RE.match(customer_email):
        raise ValidationError({"customer_email": ["A valid email address is required for order confirmation."]})
    customer_name = str(
        body.get("customer_name")
        or (f"{user.first_name} {user.last_name}".strip() if user else shipping_address.get("recipient") or "")
    ).strip()

    is_paymongo = (provider_name == "paymongo")
    initial_status = Order.STATUS_PENDING if is_paymongo else Order.STATUS_PAID
    initial_payment_status = "pending" if is_paymongo else "paid"
    payment_method_label = (
        "PayMongo Checkout"
        if is_paymongo
        else f"{payment.get('provider', 'mock')} {payment.get('method', 'card')} •••• {last4}".strip()
    )
    initial_timeline = [
        {"status": "pending", "at": now.isoformat(), "note": "Order created, awaiting payment" if is_paymongo else None}
    ]
    if not is_paymongo:
        initial_timeline.append({"status": "paid", "at": now.isoformat(), "note": "Payment confirmed"})

    try:
        with transaction.atomic():
            order = Order.objects.create(
                order_number=_next_order_number(),
                user=user,
                guest_session_key=guest_key if guest_key and guest_key != "guest:default" else "",
                customer_email=customer_email,
                customer_name=customer_name,
                status=initial_status,
                payment_status=initial_payment_status,
                payment_provider=provider_name,
                subtotal=from_cents(subtotal_c),
                shipping=from_cents(shipping_c),
                discount=from_cents(discount_c),
                tax=from_cents(tax_c),
                total=from_cents(total_c),
                coupon=Coupon.objects.filter(code__iexact=coupon["code"]).first() if coupon and coupon["valid"] else None,
                shipping_address=shipping_address,
                billing_address=billing_address,
                billing_same_as_shipping=billing_same,
                shipping_method=str(body.get("shipping_method", "standard")),
                payment_method=payment_method_label,
                timeline=initial_timeline,
                is_stock_deducted=True,
                idempotency_key=idempotency_key,
            )
    except IntegrityError:
        if idempotency_key:
            existing_order = _checkout_replay(request, idempotency_key)
            if existing_order:
                return Response(OrderSerializer(existing_order).data, status=status.HTTP_200_OK)
        raise ValidationError({"detail": "A duplicate order submission was detected. Please check your orders."})

    for item in items:
        from apps.catalog.media_storage import build_product_image_urls

        v = locked_variants[item.variant_id]
        img = (
            v.product.images.filter(color=v.color, is_primary=True).first()
            or v.product.images.filter(color=v.color).first()
            or v.product.images.filter(is_primary=True).first()
            or v.product.images.first()
        )
        OrderItem.objects.create(
            order=order,
            product=v.product,
            product_name=v.product.name,
            sku=v.sku,
            color_name=v.color.name,
            size_name=v.size.name,
            unit_price=v.effective_price(),
            quantity=item.quantity,
            image=build_product_image_urls(img)["thumbnail"] if img else "",
        )
        prev_stock = v.stock
        new_stock = prev_stock - item.quantity
        ProductVariant.objects.filter(pk=v.pk).update(stock=F("stock") - item.quantity)
        from apps.catalog.inventory_service import record_inventory_movement
        from apps.catalog.models import InventoryAdjustment

        record_inventory_movement(
            variant=v,
            previous_quantity=prev_stock,
            new_quantity=new_stock,
            movement_type=InventoryAdjustment.MOVEMENT_PURCHASE,
            reason=InventoryAdjustment.REASON_ORDER_PURCHASE,
            note=f"Order {order.order_number}",
            actor=request.user,
            order_number=order.order_number,
            reference_key=f"order:{order.order_number}:purchase:{v.pk}",
        )

    if order.coupon:
        Coupon.objects.filter(pk=order.coupon.pk).update(uses=F("uses") + 1)

    locked_cart.items.all().delete()

    if is_paymongo:
        frontend_base = getattr(settings, "FRONTEND_URL", "http://localhost:5173").rstrip("/")
        success_url = f"{frontend_base}/checkout/success/{order.order_number}"
        cancel_url = f"{frontend_base}/checkout?cancelled=true&order_number={order.order_number}"
        provider = get_payment_provider("paymongo")
        try:
            session = provider.create_checkout_session(
                order=order,
                success_url=success_url,
                cancel_url=cancel_url,
            )
            order.payment_reference = session.session_id
            order.checkout_url = session.checkout_url
            order.payment_data = {
                "session_id": session.session_id,
                "checkout_url": session.checkout_url,
                **session.metadata,
            }
            order.save(update_fields=["payment_reference", "checkout_url", "payment_data"])
        except (PaymentProviderError, PaymentConfigurationError) as e:
            # Transaction rolls back automatically due to @transaction.atomic
            raise ValidationError({"payment": [str(e)]})
    else:
        order.payment_reference = f"mock_ref_{order.order_number}"
        order.save(update_fields=["payment_reference"])

    # Transactional emails: order confirmation and receipt
    _dispatch_email_safely(build_order_confirmation_email(order))
    if order.status == Order.STATUS_PAID:
        _dispatch_email_safely(build_payment_receipt_email(order))

    return Response(OrderSerializer(order).data, status=status.HTTP_201_CREATED)


# --- Customer orders ---------------------------------------------------------------


def _customer_order_or_404(request, order_number):
    user = _require_auth(request)
    order = Order.objects.filter(order_number=order_number, user=user).prefetch_related("items").first()
    if not order:
        raise NotFound("Not found.")
    return order


@api_view(["GET"])
def my_orders(request):
    _require_auth(request)
    orders = Order.objects.filter(user=request.user).prefetch_related("items").all()
    return Response(OrderSerializer(orders, many=True).data)


@api_view(["GET"])
def my_order(request, order_number):
    return Response(OrderSerializer(_customer_order_or_404(request, order_number)).data)


@api_view(["POST"])
@transaction.atomic
def cancel_order(request, order_number):
    order = _customer_order_or_404(request, order_number)
    if order.status not in (Order.STATUS_PENDING, Order.STATUS_PAID):
        raise ValidationError({"detail": "Only pending or paid orders can be cancelled."})
    order.status = Order.STATUS_CANCELLED
    order.payment_status = "cancelled"
    order.timeline = [*order.timeline, {"status": "cancelled", "at": timezone.now().isoformat(), "note": "Cancelled by customer"}]

    # Restore inventory stock if deducted
    _restore_order_stock_and_notify(order, actor=request.user, note="Cancelled by customer")

    # Decrement coupon uses if applicable
    if order.coupon:
        Coupon.objects.filter(pk=order.coupon.pk, uses__gt=0).update(uses=F("uses") - 1)

    order.save(update_fields=["status", "payment_status", "timeline", "is_stock_deducted"])
    dispatch_email_safely(build_order_cancelled_email(order, reason="Cancelled by customer"))
    return Response(OrderSerializer(order).data)


# --- Newsletter -----------------------------------------------------------------------


@api_view(["POST"])
@permission_classes([AllowAny])
def newsletter(request):
    ser = NewsletterSerializer(data=request.data)
    if not ser.is_valid():
        return Response({"ok": False, "message": "Enter a valid email address."}, status=status.HTTP_400_BAD_REQUEST)
    NewsletterSubscription.objects.get_or_create(email=ser.validated_data["email"].lower())
    return Response({"ok": True, "message": "Welcome to the list. Consider this your confirmation email."})


# --- Admin: stats, orders, customers ------------------------------------------------------


@api_view(["GET"])
def admin_stats(request):
    _require_staff(request)
    now = timezone.now()
    thirty_days_ago = now - timedelta(days=30)

    # Revenue-recognized lifecycle statuses (excludes pending, cancelled, refunded, failed, expired, requires_action).
    # Also explicitly guards against any order whose payment_status was marked failed/cancelled/refunded/expired.
    paid_statuses = [Order.STATUS_PAID, Order.STATUS_PROCESSING, Order.STATUS_SHIPPED, Order.STATUS_DELIVERED]
    invalid_payment_statuses = ["failed", "cancelled", "refunded", "expired"]

    active_orders = Order.objects.filter(status__in=paid_statuses).exclude(
        payment_status__in=invalid_payment_statuses
    )
    rev_agg = active_orders.aggregate(
        total_rev=Coalesce(Sum("total"), Decimal("0.00")),
        rev_30d=Coalesce(Sum("total", filter=Q(created_at__gte=thirty_days_ago)), Decimal("0.00")),
        ord_30d=Count("id", filter=Q(created_at__gte=thirty_days_ago)),
    )
    revenue_total = cents_to_str(to_cents(rev_agg["total_rev"]))
    revenue_30d = cents_to_str(to_cents(rev_agg["rev_30d"]))
    orders_30d = rev_agg["ord_30d"]

    status_counts = {s: 0 for s in [s[0] for s in Order.STATUS_CHOICES]}
    for row in Order.objects.values("status").annotate(n=Count("id")):
        status_counts[row["status"]] = row["n"]

    total_orders = sum(status_counts.values())
    paid_orders_count = sum(status_counts[s] for s in paid_statuses)
    pending_orders = status_counts[Order.STATUS_PENDING] + status_counts[Order.STATUS_REQUIRES_ACTION]
    awaiting_fulfillment_orders = status_counts[Order.STATUS_PAID] + status_counts[Order.STATUS_PROCESSING]
    completed_orders = status_counts[Order.STATUS_DELIVERED]
    cancelled_orders = (
        status_counts[Order.STATUS_CANCELLED]
        + status_counts[Order.STATUS_REFUNDED]
        + status_counts[Order.STATUS_FAILED]
        + status_counts[Order.STATUS_EXPIRED]
    )

    top_rows = (
        OrderItem.objects.filter(order__in=active_orders)
        .values("product_name")
        .annotate(
            units=Sum("quantity"),
            revenue=Sum(F("quantity") * F("unit_price"), output_field=DecimalField(max_digits=12, decimal_places=2)),
        )
        .order_by("-revenue", "-units")[:5]
    )
    top = [
        {"name": r["product_name"], "units": r["units"], "revenue": cents_to_str(to_cents(Decimal(str(r["revenue"]))))}
        for r in top_rows
    ]

    settings_obj = StoreSettings.get_solo()
    threshold = settings_obj.low_stock_threshold

    from django.db.models import IntegerField, Value
    from apps.catalog.inventory_service import compute_inventory_analytics

    inv_analytics = compute_inventory_analytics(settings_obj.currency, threshold)
    low_stock_variants_count = inv_analytics["low_stock_variants_count"]
    out_of_stock_variants_count = inv_analytics["out_of_stock_variants_count"]
    low_stock_products_count = inv_analytics["low_stock_products_count"]
    out_of_stock_products_count = inv_analytics["out_of_stock_products_count"]

    alert_variants = (
        ProductVariant.objects.annotate(
            effective_threshold_db=Coalesce(
                "low_stock_threshold",
                Value(threshold),
                output_field=IntegerField(),
            )
        )
        .filter(stock__lte=F("effective_threshold_db"))
        .select_related("product", "color", "size")
        .order_by("stock", "id")[:50]
    )
    low = [
        {
            "variant_id": v.id,
            "product_id": v.product_id,
            "sku": v.sku,
            "product_name": v.product.name,
            "color_name": v.color.name,
            "size_name": v.size.name,
            "stock": v.stock,
            "threshold": v.effective_threshold_db,
            "is_out_of_stock": v.stock == 0,
        }
        for v in alert_variants
    ]

    recent_orders = (
        Order.objects.select_related("coupon")
        .prefetch_related("items")
        .order_by("-created_at")[:6]
    )

    from django.contrib.auth import get_user_model

    return Response(
        {
            "currency": settings_obj.currency,
            "revenue_total": revenue_total,
            "revenue_30d": revenue_30d,
            "orders_30d": orders_30d,
            "total_orders": total_orders,
            "paid_orders_count": paid_orders_count,
            "pending_orders": pending_orders,
            "awaiting_fulfillment_orders": awaiting_fulfillment_orders,
            "completed_orders": completed_orders,
            "cancelled_orders": cancelled_orders,
            "orders_by_status": status_counts,
            "top_products": top,
            "low_stock_threshold": threshold,
            "total_products": inv_analytics["total_products"],
            "total_variants": inv_analytics["total_variants"],
            "total_available_stock": inv_analytics["total_available_stock"],
            "in_stock_variants_count": inv_analytics["in_stock_variants_count"],
            "estimated_inventory_value": inv_analytics["estimated_inventory_value"],
            "low_stock_variants_count": low_stock_variants_count,
            "out_of_stock_variants_count": out_of_stock_variants_count,
            "low_stock_products_count": low_stock_products_count,
            "out_of_stock_products_count": out_of_stock_products_count,
            "low_stock": LowStockSerializer(low, many=True).data,
            "recent_orders": OrderSerializer(recent_orders, many=True).data,
            "customer_count": get_user_model().objects.filter(is_staff=False).count(),
        }
    )


@api_view(["GET"])
def admin_orders_view(request):
    _require_staff(request)
    qs = Order.objects.prefetch_related("items").all()
    if is_demo_admin(request.user):
        qs = filter_demo_admin_orders(qs)
    s = request.query_params.get("status")
    if s and s != "all":
        qs = qs.filter(status=s)
    return Response(OrderSerializer(qs, many=True).data)


VALID_ORDER_TRANSITIONS = {
    Order.STATUS_PENDING: [Order.STATUS_PAID, Order.STATUS_CANCELLED, Order.STATUS_FAILED, Order.STATUS_EXPIRED],
    Order.STATUS_PAID: [Order.STATUS_PROCESSING, Order.STATUS_SHIPPED, Order.STATUS_CANCELLED, Order.STATUS_REFUNDED],
    Order.STATUS_PROCESSING: [Order.STATUS_SHIPPED, Order.STATUS_CANCELLED, Order.STATUS_REFUNDED],
    Order.STATUS_SHIPPED: [Order.STATUS_DELIVERED, Order.STATUS_REFUNDED],
    Order.STATUS_DELIVERED: [Order.STATUS_REFUNDED],
    Order.STATUS_CANCELLED: [],
    Order.STATUS_REFUNDED: [],
    Order.STATUS_FAILED: [],
    Order.STATUS_EXPIRED: [],
    Order.STATUS_REQUIRES_ACTION: [Order.STATUS_PAID, Order.STATUS_FAILED, Order.STATUS_CANCELLED],
}


@api_view(["GET", "PATCH"])
def admin_order_detail(request, order_number):
    _require_staff(request)
    qs = Order.objects.filter(order_number=order_number).prefetch_related("items")
    if is_demo_admin(request.user):
        qs = filter_demo_admin_orders(qs)
    order = qs.first()
    if not order:
        raise NotFound("Not found.")
    if request.method == "PATCH":
        ser = OrderUpdateSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        new_status = data.get("status")
        status_changed = bool(new_status and new_status != order.status)
        update_fields = ["status", "timeline", "tracking_number", "carrier", "payment_status", "is_stock_deducted"]
        note = None
        if status_changed:
            allowed = VALID_ORDER_TRANSITIONS.get(order.status, [])
            if new_status not in allowed:
                raise ValidationError({"status": [f"Cannot transition order from '{order.status}' to '{new_status}'."]})

            # Rule: Do not allow administrators to manually mark an order paid without an authorized, auditable process.
            if new_status == Order.STATUS_PAID and order.status != Order.STATUS_PAID:
                note = (data.get("note") or "").strip()
                if not note:
                    raise ValidationError({"note": ["An auditable note is required to manually mark an order as paid."]})
                note = f"Manual override by staff ({request.user.email}): {note}"
                order.payment_status = "paid"
                if not order.is_stock_deducted:
                    from apps.catalog.inventory_service import record_inventory_movement
                    from apps.catalog.models import InventoryAdjustment

                    for item in order.items.all():
                        v = ProductVariant.objects.select_for_update().filter(product=item.product, sku=item.sku).first()
                        if v:
                            prev_stock = v.stock
                            new_stock = max(0, prev_stock - item.quantity)
                            v.stock = new_stock
                            v.save(update_fields=["stock"])
                            record_inventory_movement(
                                variant=v,
                                previous_quantity=prev_stock,
                                new_quantity=new_stock,
                                movement_type=InventoryAdjustment.MOVEMENT_PURCHASE,
                                reason=InventoryAdjustment.REASON_ORDER_PURCHASE,
                                note=f"Order {order.order_number} marked paid",
                                actor=request.user,
                                order_number=order.order_number,
                                reference_key=f"order:{order.order_number}:purchase:{v.pk}",
                            )
                    order.is_stock_deducted = True
            elif new_status == Order.STATUS_CANCELLED and order.status != Order.STATUS_CANCELLED:
                note = data.get("note") or f"Cancelled by staff ({request.user.email})"
                order.payment_status = "cancelled"
                _restore_order_stock_and_notify(order, actor=request.user, note=note)
                if order.coupon:
                    Coupon.objects.filter(pk=order.coupon.pk, uses__gt=0).update(uses=F("uses") - 1)
            elif new_status in (Order.STATUS_REFUNDED, Order.STATUS_FAILED, Order.STATUS_EXPIRED):
                note = data.get("note") or f"Marked {new_status} by staff ({request.user.email})"
                order.payment_status = new_status
            else:
                note = data.get("note") or None

            order.status = new_status
            order.timeline = [*order.timeline, {"status": new_status, "at": timezone.now().isoformat(), "note": note}]

        if "tracking_number" in data:
            order.tracking_number = data["tracking_number"] or None
            if data.get("carrier"):
                order.carrier = data["carrier"]

        order.save(update_fields=update_fields if status_changed else ["tracking_number", "carrier"])

        # Transactional notification triggers on real status change
        if status_changed:
            if new_status == Order.STATUS_PAID:
                dispatch_email_safely(
                    build_payment_receipt_email(
                        order,
                        transaction_id="manual_verification",
                        method_label="Manual Staff Verification",
                    )
                )
            elif new_status == Order.STATUS_PROCESSING:
                dispatch_email_safely(build_order_processing_email(order))
            elif new_status == Order.STATUS_SHIPPED:
                carrier_val = order.carrier or "LBC Express"
                track_val = order.tracking_number
                dispatch_email_safely(build_order_shipped_email(order, tracking_number=track_val, carrier=carrier_val))
            elif new_status == Order.STATUS_DELIVERED:
                dispatch_email_safely(build_order_delivered_email(order))
            elif new_status == Order.STATUS_CANCELLED:
                dispatch_email_safely(build_order_cancelled_email(order, reason=note))
    return Response(OrderSerializer(order).data)


@api_view(["GET"])
def admin_customer_list(request):
    _require_staff(request)
    from django.contrib.auth import get_user_model

    paid_statuses = [Order.STATUS_PAID, Order.STATUS_PROCESSING, Order.STATUS_SHIPPED, Order.STATUS_DELIVERED]
    customer_qs = get_user_model().objects.filter(is_staff=False)
    if is_demo_admin(request.user):
        customer_qs = filter_demo_admin_customers(customer_qs)
    users = (
        customer_qs
        .annotate(
            order_count=Count("orders", filter=Q(orders__status__in=paid_statuses), distinct=True),
            total_spent=Coalesce(
                Sum("orders__total", filter=Q(orders__status__in=paid_statuses)),
                Decimal("0.00"),
                output_field=DecimalField(max_digits=10, decimal_places=2),
            ),
        )
    )
    out = [
        {
            **UserSerializer(u).data,
            "order_count": u.order_count,
            "total_spent": cents_to_str(to_cents(u.total_spent)),
        }
        for u in users
    ]
    return Response(out)


@api_view(["GET"])
def admin_customer_detail(request, pk):
    _require_staff(request)
    from django.contrib.auth import get_user_model

    customer_qs = get_user_model().objects.filter(pk=pk, is_staff=False).prefetch_related("addresses")
    if is_demo_admin(request.user):
        customer_qs = filter_demo_admin_customers(customer_qs)
    u = customer_qs.first()
    if not u:
        raise NotFound("Not found.")
    paid_statuses = [Order.STATUS_PAID, Order.STATUS_PROCESSING, Order.STATUS_SHIPPED, Order.STATUS_DELIVERED]
    orders = Order.objects.filter(user=u).prefetch_related("items").all()
    spent = orders.filter(status__in=paid_statuses).aggregate(
        t=Coalesce(Sum("total"), Decimal("0.00"), output_field=DecimalField(max_digits=10, decimal_places=2))
    )["t"]
    data = {
        **UserSerializer(u).data,
        "order_count": orders.count(),
        "total_spent": cents_to_str(to_cents(spent)),
        "addresses": AddressSerializer(u.addresses.all(), many=True).data,
        "orders": OrderSerializer(orders, many=True).data,
    }
    return Response(data)


# --- Admin: coupons ---------------------------------------------------------------------


@api_view(["GET", "POST"])
def admin_coupons_view(request):
    _require_staff(request)
    if request.method == "GET":
        return Response(CouponSerializer(Coupon.objects.all(), many=True).data)
    ser = CouponInputSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    coupon = Coupon.objects.create(
        code=ser.validated_data["code"].upper(),
        **{k: v for k, v in ser.validated_data.items() if k != "code"}
    )
    return Response(CouponSerializer(coupon).data, status=status.HTTP_201_CREATED)


@api_view(["GET", "PATCH", "DELETE"])
def admin_coupon_detail(request, pk):
    _require_staff(request)
    coupon = Coupon.objects.filter(pk=pk).first()
    if not coupon:
        raise NotFound("Not found.")
    if request.method == "DELETE":
        guard_demo_admin_destructive(request.user, "coupon")
        coupon.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    if request.method == "PATCH":
        ser = CouponInputSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        for field, value in ser.validated_data.items():
            if field == "code":
                value = value.upper()
            setattr(coupon, field, value)
        coupon.save()
    return Response(CouponSerializer(coupon).data)


# --- Order status polling & Webhooks ----------------------------------------------------


@api_view(["GET"])
@permission_classes([AllowAny])
@never_cache
def order_status_view(request, order_number):
    """Order-owner status endpoint for polling or returning from PayMongo checkout."""
    order = Order.objects.filter(order_number=order_number).prefetch_related("items").first()
    if not order or not _owns_checkout_order(request, order):
        raise NotFound("Not found.")
    return Response(
        {
            "order_number": order.order_number,
            "status": order.status,
            "payment_status": order.payment_status,
            "payment_provider": order.payment_provider,
            "payment_method": order.payment_method,
            "total": str(order.total),
            "created_at": order.created_at.isoformat(),
            "items": OrderItemSerializer(order.items.all(), many=True).data,
            "timeline": order.timeline,
        }
    )


@csrf_exempt
def paymongo_webhook(request):
    """
    POST /api/orders/webhooks/paymongo/ and /api/orders/webhooks/
    Secure webhook endpoint verifying Paymongo-Signature before any processing.
    """
    if request.method != "POST":
        return JsonResponse({"detail": "Method not allowed"}, status=405)

    raw_body = request.body
    headers = {k: v for k, v in request.headers.items()}

    provider = get_payment_provider("paymongo")
    verification = provider.verify_webhook(raw_body, headers)

    if not verification.is_valid:
        return JsonResponse({"error": verification.error_message or "Invalid webhook signature"}, status=400)

    event_id = verification.event_id
    if not event_id:
        return JsonResponse({"error": "Missing event ID in payload"}, status=400)

    # Idempotency check: if event already processed, return 200 OK immediately
    if PaymentWebhookEvent.objects.filter(event_id=event_id, status=PaymentWebhookEvent.STATUS_PROCESSED).exists():
        return JsonResponse({"detail": "Event already processed"}, status=200)

    event_type = verification.event_type
    order_number = verification.order_number
    payment_reference = verification.payment_reference

    # Locate the order
    order = None
    if order_number:
        order = Order.objects.filter(order_number=order_number).first()
    if not order and payment_reference:
        order = Order.objects.filter(payment_reference=payment_reference).first()

    if not order:
        # Record unassociated event safely
        PaymentWebhookEvent.objects.create(
            event_id=event_id,
            provider="paymongo",
            event_type=event_type,
            order_number=order_number or "",
            payment_reference=payment_reference or "",
            status=PaymentWebhookEvent.STATUS_IGNORED,
            payload=verification.raw_event,
            error_message="Order not found for reference",
        )
        return JsonResponse({"detail": "Order not found"}, status=404)

    # Atomic processing for state and stock safety
    with transaction.atomic():
        locked_order = Order.objects.select_for_update().filter(pk=order.pk).first()

        # Handle successful payment
        if event_type in ("checkout_session.payment.paid", "payment.paid"):
            if locked_order.status in (Order.STATUS_PAID, Order.STATUS_PROCESSING, Order.STATUS_SHIPPED, Order.STATUS_DELIVERED):
                # Already confirmed, return idempotently without duplicate notifications
                PaymentWebhookEvent.objects.get_or_create(
                    event_id=event_id,
                    defaults={
                        "provider": "paymongo",
                        "event_type": event_type,
                        "order_number": locked_order.order_number,
                        "payment_reference": payment_reference or "",
                        "status": PaymentWebhookEvent.STATUS_PROCESSED,
                        "payload": verification.raw_event,
                    },
                )
                return JsonResponse({"ok": True, "detail": "Order already confirmed"}, status=200)
            else:
                # Ensure stock is safely deducted
                if not locked_order.is_stock_deducted:
                    # Check variants stock availability
                    items = list(locked_order.items.all())
                    can_fulfill = True
                    for item in items:
                        v = ProductVariant.objects.select_for_update().filter(product=item.product, sku=item.sku).first()
                        if not v or v.stock < item.quantity:
                            can_fulfill = False
                            break
                    if can_fulfill:
                        from apps.catalog.inventory_service import record_inventory_movement
                        from apps.catalog.models import InventoryAdjustment

                        for item in items:
                            v = ProductVariant.objects.select_for_update().filter(product=item.product, sku=item.sku).first()
                            if v:
                                prev_stock = v.stock
                                new_stock = prev_stock - item.quantity
                                v.stock = new_stock
                                v.save(update_fields=["stock"])
                                record_inventory_movement(
                                    variant=v,
                                    previous_quantity=prev_stock,
                                    new_quantity=new_stock,
                                    movement_type=InventoryAdjustment.MOVEMENT_PURCHASE,
                                    reason=InventoryAdjustment.REASON_ORDER_PURCHASE,
                                    note=f"Order {locked_order.order_number} payment confirmed",
                                    order_number=locked_order.order_number,
                                    reference_key=f"order:{locked_order.order_number}:purchase:{v.pk}",
                                )
                        locked_order.is_stock_deducted = True
                    else:
                        # Cannot fulfill: Safe exception path (manual review)
                        locked_order.status = Order.STATUS_REQUIRES_ACTION
                        locked_order.payment_status = "paid"
                        locked_order.payment_transaction_id = verification.payment_transaction_id or ""
                        locked_order.timeline = [
                            *locked_order.timeline,
                            {
                                "status": "requires_action",
                                "at": timezone.now().isoformat(),
                                "note": "Payment verified but inventory unavailable. Flagged for merchant manual review.",
                            },
                        ]
                        locked_order.save(update_fields=["status", "payment_status", "payment_transaction_id", "timeline"])
                        PaymentWebhookEvent.objects.create(
                            event_id=event_id,
                            provider="paymongo",
                            event_type=event_type,
                            order_number=locked_order.order_number,
                            payment_reference=payment_reference or "",
                            status=PaymentWebhookEvent.STATUS_PROCESSED,
                            payload=verification.raw_event,
                            error_message="Payment verified but inventory insufficient. Flagged for manual review.",
                        )
                        return JsonResponse({"ok": True, "detail": "Flagged for manual review"}, status=200)

                # Transition to PAID
                locked_order.status = Order.STATUS_PAID
                locked_order.payment_status = "paid"
                if verification.payment_transaction_id:
                    locked_order.payment_transaction_id = verification.payment_transaction_id
                method_name = verification.payment_method or "online"
                tx_id = verification.payment_transaction_id or ""
                locked_order.payment_method = f"paymongo {method_name} {tx_id}".strip()
                now_str = verification.paid_at or timezone.now().isoformat()
                locked_order.timeline = [
                    *locked_order.timeline,
                    {
                        "status": "paid",
                        "at": now_str,
                        "note": f"Payment verified via PayMongo webhook (tx: {tx_id})",
                    },
                ]
                locked_order.save(update_fields=["status", "payment_status", "payment_transaction_id", "payment_method", "timeline", "is_stock_deducted"])
                _dispatch_email_safely(build_payment_receipt_email(locked_order, transaction_id=tx_id, method_label=locked_order.payment_method))


        # Handle failed or expired payment
        elif event_type in ("checkout_session.expired", "payment.failed"):
            if locked_order.status == Order.STATUS_PENDING:
                new_st = Order.STATUS_EXPIRED if "expired" in event_type else Order.STATUS_FAILED
                locked_order.status = new_st
                locked_order.payment_status = "expired" if "expired" in event_type else "failed"

                # Release reserved inventory
                _restore_order_stock_and_notify(locked_order)

                # Release coupon use
                if locked_order.coupon:
                    Coupon.objects.filter(pk=locked_order.coupon.pk, uses__gt=0).update(uses=F("uses") - 1)

                locked_order.timeline = [
                    *locked_order.timeline,
                    {
                        "status": new_st,
                        "at": timezone.now().isoformat(),
                        "note": f"PayMongo event: {event_type}",
                    },
                ]
                locked_order.save(update_fields=["status", "payment_status", "timeline", "is_stock_deducted"])

        # Record webhook event as processed
        PaymentWebhookEvent.objects.create(
            event_id=event_id,
            provider="paymongo",
            event_type=event_type,
            order_number=locked_order.order_number,
            payment_reference=payment_reference or "",
            status=PaymentWebhookEvent.STATUS_PROCESSED,
            payload=verification.raw_event,
        )

    return JsonResponse({"ok": True, "event_id": event_id, "status": locked_order.status}, status=200)
