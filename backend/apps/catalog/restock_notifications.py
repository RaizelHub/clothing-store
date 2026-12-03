import logging
from typing import Optional

from django.db import transaction
from django.utils import timezone

from apps.catalog.media_storage import build_product_image_urls
from apps.catalog.models import BackInStockSubscription, ProductVariant
from apps.core.emails import build_back_in_stock_email, dispatch_email_safely

logger = logging.getLogger("studio.catalog")


def _safe_variant_image_url(variant: ProductVariant) -> Optional[str]:
    """Return an HTTP(S) image URL suitable for transactional email rendering, or None."""
    images = list(variant.product.images.all())
    if not images:
        return None
    chosen = (
        next((i for i in images if i.color_id == variant.color_id and i.is_primary), None)
        or next((i for i in images if i.color_id == variant.color_id), None)
        or next((i for i in images if i.is_primary), None)
        or images[0]
    )
    url = build_product_image_urls(chosen).get("card") or ""
    if url.startswith("https://") or url.startswith("http://"):
        return url
    return None


def notify_variant_back_in_stock(variant: ProductVariant, previous_stock: int) -> int:
    """
    Detect transition from unavailable (<= 0) to available (> 0) and safely notify active subscribers.

    Guarantees:
    - Does not trigger if previous_stock > 0 or variant.stock <= 0.
    - Atomically claims active subscriptions with select_for_update so concurrent requests
      cannot send duplicate emails for the same restock event.
    - Dispatches emails outside the DB transaction using dispatch_email_safely so email
      errors never roll back inventory updates or block subsequent subscribers.
    """
    if previous_stock > 0 or variant.stock <= 0:
        return 0

    now = timezone.now()
    with transaction.atomic():
        active_subs = list(
            BackInStockSubscription.objects.select_for_update()
            .filter(variant=variant, status=BackInStockSubscription.STATUS_ACTIVE)
            .select_related("product", "variant__color", "variant__size")
            .prefetch_related("product__images")
        )
        if not active_subs:
            return 0
        sub_ids = [s.id for s in active_subs]
        BackInStockSubscription.objects.filter(id__in=sub_ids).update(
            status=BackInStockSubscription.STATUS_NOTIFIED,
            notified_at=now,
            updated_at=now,
        )

    sent_count = 0
    safe_img = _safe_variant_image_url(variant)
    for sub in active_subs:
        try:
            msg = build_back_in_stock_email(sub, safe_image_url=safe_img)
            result = dispatch_email_safely(msg)
            if result.success:
                sent_count += 1
        except Exception as exc:
            logger.warning(f"[BackInStock] Error notifying subscriber id={sub.id} for {variant.sku}: {exc}")

    return sent_count
