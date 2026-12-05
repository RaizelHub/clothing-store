from django.db.models import Avg, Count, Q

from apps.catalog.models import Product, Review


MAX_REVIEW_COMMENT_LENGTH = 1000
MIN_REVIEW_COMMENT_LENGTH = 3


def find_verifying_order(user, product: Product):
    """
    Confirm whether an authenticated customer genuinely purchased `product` in a valid
    paid/fulfilled order. Excludes pending, cancelled, refunded, failed, and expired orders.
    """
    if not user or not getattr(user, "is_authenticated", False):
        return None
    from apps.orders.models import Order, OrderItem

    valid_statuses = [
        Order.STATUS_PAID,
        Order.STATUS_PROCESSING,
        Order.STATUS_SHIPPED,
        Order.STATUS_DELIVERED,
    ]
    invalid_payment_statuses = ["failed", "cancelled", "refunded", "expired"]
    item = (
        OrderItem.objects.filter(
            order__user=user,
            product=product,
            order__status__in=valid_statuses,
        )
        .exclude(order__payment_status__in=invalid_payment_statuses)
        .select_related("order")
        .order_by("-order__created_at")
        .first()
    )
    return item.order if item else None


def format_reviewer_display_name(user) -> str:
    """Return a privacy-safe public reviewer name without exposing full email addresses."""
    first = (getattr(user, "first_name", "") or "").strip()
    last = (getattr(user, "last_name", "") or "").strip()
    if first and last:
        return f"{first} {last[0].upper()}."
    if first:
        return first
    email = (getattr(user, "email", "") or "").strip()
    if "@" in email:
        return email.split("@", 1)[0]
    return "Studio Client"


def compute_product_rating_summary(product: Product) -> dict:
    """
    Compute average rating, total approved review count, and 5..1 star distribution
    strictly from approved reviews.
    """
    approved = product.reviews.filter(status=Review.STATUS_APPROVED)
    agg = approved.aggregate(
        avg=Avg("rating"),
        total=Count("id"),
        r5=Count("id", filter=Q(rating=5)),
        r4=Count("id", filter=Q(rating=4)),
        r3=Count("id", filter=Q(rating=3)),
        r2=Count("id", filter=Q(rating=2)),
        r1=Count("id", filter=Q(rating=1)),
    )
    total = agg["total"] or 0
    avg = float(round(agg["avg"], 1)) if agg["avg"] is not None else None
    return {
        "average_rating": avg,
        "review_count": total,
        "rating_distribution": {
            "5": agg["r5"] or 0,
            "4": agg["r4"] or 0,
            "3": agg["r3"] or 0,
            "2": agg["r2"] or 0,
            "1": agg["r1"] or 0,
        },
    }
