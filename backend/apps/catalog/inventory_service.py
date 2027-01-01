import csv
import io
from decimal import Decimal

from django.db.models import (
    Case,
    Count,
    DecimalField,
    ExpressionWrapper,
    F,
    IntegerField,
    Q,
    QuerySet,
    Sum,
    Value,
    When,
)
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.common.money import to_str

from .models import BackInStockSubscription, InventoryAdjustment, Product, ProductVariant

STOCK_STATUS_IN_STOCK = "in_stock"
STOCK_STATUS_LOW_STOCK = "low_stock"
STOCK_STATUS_OUT_OF_STOCK = "out_of_stock"

STOCK_STATUS_LABELS = {
    STOCK_STATUS_IN_STOCK: "In stock",
    STOCK_STATUS_LOW_STOCK: "Low stock",
    STOCK_STATUS_OUT_OF_STOCK: "Out of stock",
}

CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

CSV_HEADERS = [
    "Product Name",
    "SKU",
    "Category",
    "Size",
    "Color",
    "Price",
    "Currency",
    "Quantity",
    "Stock Value",
    "Stock Status",
    "Low Stock Threshold",
    "Export Date",
]

SORT_MAP = {
    "default": ("product_id", "id"),
    "product_asc": ("product__name", "id"),
    "product_desc": ("-product__name", "id"),
    "sku_asc": ("sku", "id"),
    "sku_desc": ("-sku", "id"),
    "category_asc": ("product__category__name", "product__name", "id"),
    "category_desc": ("-product__category__name", "product__name", "id"),
    "size_asc": ("size__sort_order", "size__name", "id"),
    "size_desc": ("-size__sort_order", "-size__name", "id"),
    "color_asc": ("color__name", "id"),
    "color_desc": ("-color__name", "id"),
    "price_asc": ("effective_price_db", "id"),
    "price_desc": ("-effective_price_db", "id"),
    "stock_asc": ("stock", "product__name", "id"),
    "stock_desc": ("-stock", "product__name", "id"),
    "status_asc": ("status_rank", "stock", "id"),
    "status_desc": ("-status_rank", "-stock", "id"),
}


def get_stock_status(stock: int, threshold: int) -> str:
    """Classify a variant's stock count against the configured low-stock threshold."""
    if stock <= 0:
        return STOCK_STATUS_OUT_OF_STOCK
    if stock <= threshold:
        return STOCK_STATUS_LOW_STOCK
    return STOCK_STATUS_IN_STOCK


def parse_threshold(raw_value, fallback: int) -> int:
    """Parse an optional non-negative low-stock threshold override."""
    if raw_value is None or str(raw_value).strip() == "":
        return fallback
    try:
        parsed = int(str(raw_value).strip())
    except (TypeError, ValueError):
        raise ValidationError({"threshold": ["Low-stock threshold must be a non-negative integer."]})
    if parsed < 0:
        raise ValidationError({"threshold": ["Low-stock threshold cannot be negative."]})
    return parsed


def _effective_price_expr():
    return Coalesce(
        "price_override",
        "product__sale_price",
        "product__base_price",
        output_field=DecimalField(max_digits=12, decimal_places=2),
    )


def _effective_threshold_expr(default_threshold: int, use_override: bool = False):
    if use_override:
        return Value(default_threshold, output_field=IntegerField())
    return Coalesce(
        "low_stock_threshold",
        Value(default_threshold),
        output_field=IntegerField(),
    )


def build_inventory_queryset(params, threshold: int, use_override: bool = False) -> QuerySet[ProductVariant]:
    """
    Build a single query-efficient ProductVariant queryset with effective price,
    effective per-variant threshold, line value, waitlist counts, filters, and sorting.
    """
    effective_price = _effective_price_expr()
    effective_threshold = _effective_threshold_expr(threshold, use_override=use_override)
    qs = (
        ProductVariant.objects.select_related("product", "product__category", "color", "size")
        .annotate(
            effective_price_db=effective_price,
            effective_threshold_db=effective_threshold,
            stock_value_db=ExpressionWrapper(
                F("stock") * effective_price,
                output_field=DecimalField(max_digits=14, decimal_places=2),
            ),
            status_rank=Case(
                When(stock=0, then=Value(0)),
                When(stock__gt=0, stock__lte=F("effective_threshold_db"), then=Value(1)),
                default=Value(2),
                output_field=IntegerField(),
            ),
            active_waitlist_count=Count(
                "back_in_stock_subscriptions",
                filter=Q(back_in_stock_subscriptions__status=BackInStockSubscription.STATUS_ACTIVE),
            ),
            notified_waitlist_count=Count(
                "back_in_stock_subscriptions",
                filter=Q(back_in_stock_subscriptions__status=BackInStockSubscription.STATUS_NOTIFIED),
            ),
        )
    )

    q = (params.get("q") or "").strip()
    if q:
        qs = qs.filter(
            Q(product__name__icontains=q)
            | Q(sku__icontains=q)
            | Q(product__category__name__icontains=q)
            | Q(color__name__icontains=q)
            | Q(size__name__icontains=q)
        )

    status_filter = (params.get("status") or "").strip().lower()
    low_only = (params.get("low") or "").strip().lower() in ("true", "1")
    if status_filter == STOCK_STATUS_OUT_OF_STOCK:
        qs = qs.filter(stock=0)
    elif status_filter == STOCK_STATUS_LOW_STOCK:
        qs = qs.filter(stock__gt=0, stock__lte=F("effective_threshold_db"))
    elif status_filter == STOCK_STATUS_IN_STOCK:
        qs = qs.filter(stock__gt=F("effective_threshold_db"))
    elif low_only:
        qs = qs.filter(stock__lte=F("effective_threshold_db"))

    category = (params.get("category") or "").strip()
    if category and category != "all":
        if category.isdigit():
            qs = qs.filter(product__category_id=int(category))
        else:
            qs = qs.filter(product__category__slug=category)

    color = (params.get("color") or "").strip()
    if color and color != "all":
        if color.isdigit():
            qs = qs.filter(color_id=int(color))
        else:
            qs = qs.filter(color__name__iexact=color)

    size = (params.get("size") or "").strip()
    if size and size != "all":
        if size.isdigit():
            qs = qs.filter(size_id=int(size))
        else:
            qs = qs.filter(size__name__iexact=size)

    sort_key = (params.get("sort") or "default").strip().lower()
    order_fields = SORT_MAP.get(sort_key, SORT_MAP["default"])
    return qs.order_by(*order_fields)


def serialize_inventory_variant(v: ProductVariant, default_threshold: int) -> dict:
    """Convert an annotated ProductVariant into an inventory row dictionary."""
    price_dec = getattr(v, "effective_price_db", None)
    if price_dec is None:
        price_dec = v.effective_price()
    stock_val = getattr(v, "stock_value_db", None)
    if stock_val is None:
        stock_val = Decimal(v.stock) * price_dec
    eff_threshold = getattr(v, "effective_threshold_db", None)
    if eff_threshold is None:
        eff_threshold = v.effective_low_stock_threshold(default_threshold)
    st = get_stock_status(v.stock, eff_threshold)
    return {
        "variant_id": v.id,
        "sku": v.sku,
        "product_id": v.product_id,
        "product_name": v.product.name,
        "category_id": v.product.category_id,
        "category_name": v.product.category.name,
        "category_slug": v.product.category.slug,
        "color_id": v.color_id,
        "color_name": v.color.name,
        "size_id": v.size_id,
        "size_name": v.size.name,
        "price": to_str(price_dec),
        "stock_value": to_str(stock_val),
        "stock": v.stock,
        "status": st,
        "low": v.stock <= eff_threshold,
        "low_stock_threshold": v.low_stock_threshold,
        "threshold": eff_threshold,
        "active_waitlist_count": getattr(v, "active_waitlist_count", 0),
        "notified_waitlist_count": getattr(v, "notified_waitlist_count", 0),
    }


def compute_inventory_analytics(currency: str, threshold: int, use_override: bool = False) -> dict:
    """Compute real-time inventory KPIs directly from database aggregates honoring per-variant thresholds."""
    effective_price = _effective_price_expr()
    effective_threshold = _effective_threshold_expr(threshold, use_override=use_override)

    total_products = Product.objects.count()
    variant_agg = ProductVariant.objects.annotate(
        effective_price_db=effective_price,
        effective_threshold_db=effective_threshold,
    ).aggregate(
        total_variants=Count("id"),
        total_available_stock=Coalesce(Sum("stock"), 0),
        in_stock_variants_count=Count("id", filter=Q(stock__gt=F("effective_threshold_db"))),
        low_stock_variants_count=Count("id", filter=Q(stock__gt=0, stock__lte=F("effective_threshold_db"))),
        out_of_stock_variants_count=Count("id", filter=Q(stock=0)),
        estimated_inventory_value=Coalesce(
            Sum(
                ExpressionWrapper(
                    F("stock") * F("effective_price_db"),
                    output_field=DecimalField(max_digits=14, decimal_places=2),
                )
            ),
            Decimal("0.00"),
            output_field=DecimalField(max_digits=14, decimal_places=2),
        ),
    )

    product_threshold_expr = (
        Value(threshold, output_field=IntegerField())
        if use_override
        else Coalesce("variants__low_stock_threshold", Value(threshold), output_field=IntegerField())
    )
    product_stock_rows = list(
        Product.objects.annotate(
            total_stock=Coalesce(Sum("variants__stock"), 0),
            alert_var_count=Count("variants", filter=Q(variants__stock__lte=product_threshold_expr)),
        ).values("total_stock", "alert_var_count")
    )
    out_of_stock_products_count = sum(1 for r in product_stock_rows if r["total_stock"] == 0)
    low_stock_products_count = sum(
        1 for r in product_stock_rows if r["total_stock"] > 0 and r["alert_var_count"] > 0
    )

    return {
        "currency": currency,
        "low_stock_threshold": threshold,
        "total_products": total_products,
        "total_variants": variant_agg["total_variants"],
        "total_available_stock": variant_agg["total_available_stock"],
        "in_stock_variants_count": variant_agg["in_stock_variants_count"],
        "low_stock_variants_count": variant_agg["low_stock_variants_count"],
        "out_of_stock_variants_count": variant_agg["out_of_stock_variants_count"],
        "low_stock_products_count": low_stock_products_count,
        "out_of_stock_products_count": out_of_stock_products_count,
        "estimated_inventory_value": to_str(variant_agg["estimated_inventory_value"]),
    }


def sanitize_csv_cell(value) -> str:
    """
    Neutralize spreadsheet formula injection payloads.
    Prefixes values starting with =, +, -, @, tab, or CR (even after leading spaces)
    with a leading single quote so spreadsheet applications treat them as plain text.
    """
    text = "" if value is None else str(value)
    stripped = text.lstrip(" ")
    if stripped and (stripped[0] in CSV_FORMULA_PREFIXES or text[0] in CSV_FORMULA_PREFIXES):
        return f"'{text}"
    return text


def record_inventory_movement(
    *,
    variant: ProductVariant,
    previous_quantity: int,
    new_quantity: int,
    movement_type: str,
    reason: str,
    note: str = "",
    actor=None,
    order_number: str = "",
    reference_key: str | None = None,
) -> InventoryAdjustment | None:
    """
    Create an immutable inventory movement audit record.
    Skips no-op changes (previous == new) and deduplicates by reference_key.
    """
    if previous_quantity == new_quantity:
        return None
    if reference_key and InventoryAdjustment.objects.filter(reference_key=reference_key).exists():
        return None
    from django.db import IntegrityError

    try:
        return InventoryAdjustment.objects.create(
            variant=variant,
            previous_quantity=previous_quantity,
            new_quantity=new_quantity,
            movement_type=movement_type,
            reason=reason,
            note=note[:300],
            order_number=order_number[:40],
            reference_key=reference_key,
            adjusted_by=actor if getattr(actor, "is_authenticated", False) else None,
        )
    except IntegrityError:
        return None


def render_inventory_csv(rows: list[dict], currency: str, threshold: int, exported_at=None) -> str:
    """Render filtered inventory rows as UTF-8 CSV with headers, export date, and formula protection."""
    ts = exported_at or timezone.now()
    export_date = ts.strftime("%Y-%m-%d %H:%M:%S UTC")

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(CSV_HEADERS)
    for row in rows:
        status_label = STOCK_STATUS_LABELS.get(row["status"], row["status"])
        writer.writerow(
            [
                sanitize_csv_cell(row["product_name"]),
                sanitize_csv_cell(row["sku"]),
                sanitize_csv_cell(row["category_name"]),
                sanitize_csv_cell(row["size_name"]),
                sanitize_csv_cell(row["color_name"]),
                sanitize_csv_cell(row["price"]),
                sanitize_csv_cell(currency),
                row["stock"],
                sanitize_csv_cell(row["stock_value"]),
                sanitize_csv_cell(status_label),
                row["threshold"],
                export_date,
            ]
        )
    return buf.getvalue()
