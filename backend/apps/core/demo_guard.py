from django.conf import settings
from rest_framework.exceptions import PermissionDenied

DEMO_SEEDED_CUSTOMER_EMAILS = {
    "elena@example.com",
    "jonas@example.com",
    "sasha@example.com",
    "guest@example.com",
}


def is_demo_mode() -> bool:
    return bool(getattr(settings, "DEMO_MODE", False))


def get_demo_admin_email() -> str:
    return str(getattr(settings, "DEMO_ADMIN_EMAIL", "admin@studio.test") or "").strip().lower()


def get_protected_demo_emails() -> set[str]:
    configured = getattr(settings, "DEMO_PROTECTED_EMAILS", []) or []
    emails = {str(e).strip().lower() for e in configured if str(e).strip()}
    admin_email = get_demo_admin_email()
    if admin_email:
        emails.add(admin_email)
    return emails


def is_demo_protected_user(user) -> bool:
    if not is_demo_mode() or not user or not getattr(user, "is_authenticated", False):
        return False
    return str(getattr(user, "email", "")).strip().lower() in get_protected_demo_emails()


def is_demo_admin(user) -> bool:
    if not is_demo_mode() or not user or not getattr(user, "is_authenticated", False):
        return False
    if not getattr(user, "is_staff", False):
        return False
    return str(getattr(user, "email", "")).strip().lower() == get_demo_admin_email()


def guard_demo_account_mutation(user, action: str = "modify this account") -> None:
    if is_demo_protected_user(user):
        raise PermissionDenied(
            f"Cannot {action} on a shared portfolio demo account while DEMO_MODE is active."
        )


def guard_demo_admin_destructive(user, resource: str = "record") -> None:
    if is_demo_admin(user):
        raise PermissionDenied(
            f"Destructive deletion of {resource} is disabled for the shared demo admin account."
        )


def filter_demo_admin_customers(queryset):
    """When DEMO_MODE is active, keep non-demo real customer records private from shared demo admin."""
    allowed = DEMO_SEEDED_CUSTOMER_EMAILS | get_protected_demo_emails()
    return queryset.filter(email__in=allowed)


def filter_demo_admin_orders(queryset):
    """Scope orders visible to a shared demo admin away from real customer PII when DEMO_MODE is active."""
    allowed = DEMO_SEEDED_CUSTOMER_EMAILS | get_protected_demo_emails()
    return queryset.filter(customer_email__in=allowed)
