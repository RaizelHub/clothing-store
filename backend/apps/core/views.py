import html
import logging
import re

from django.conf import settings
from django.db import connection
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .emails import EmailMessage, build_contact_acknowledgement_email, dispatch_email_safely
from .throttles import ContactRateThrottle

logger = logging.getLogger("studio.core")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    """Verifies API + database health and returns non-sensitive runtime capability flags."""
    db_ok = True
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
    except Exception:
        logger.exception("Database readiness check failed")
        db_ok = False

    payload = {
        "status": "ok" if db_ok else "degraded",
        "service": "clothing-store-api",
        "database": "ok" if db_ok else "unavailable",
        "payments_provider": getattr(settings, "PAYMENTS_PROVIDER", "mock").lower(),
        "media_provider": getattr(settings, "MEDIA_STORAGE_PROVIDER", "local").lower(),
        "demo_mode": bool(getattr(settings, "DEMO_MODE", False)),
    }
    return Response(
        payload,
        status=status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE,
    )


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([ContactRateThrottle])
def contact_inquiry(request):
    """
    POST /api/contact/
    Receives customer care and styling concierge inquiries.
    Escapes user input in email HTML and notifies concierge safely.
    """
    data = request.data or {}
    name = str(data.get("name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    subject = str(data.get("subject", "General Inquiry")).strip()
    message = str(data.get("message", "")).strip()
    order_number = str(data.get("order_number", "")).strip()

    errors = {}
    if not name or len(name) > 120:
        errors["name"] = ["Please provide a valid name (1-120 characters)."]
    if not email or not EMAIL_RE.match(email):
        errors["email"] = ["A valid email address is required."]
    if not subject or len(subject) > 150:
        errors["subject"] = ["Please provide a subject under 150 characters."]
    if not message or len(message) < 5 or len(message) > 3000:
        errors["message"] = ["Please provide an inquiry message (5-3000 characters)."]

    if errors:
        return Response({"errors": errors}, status=status.HTTP_400_BAD_REQUEST)

    full_subject = f"[{subject}] from {name}"
    if order_number:
        full_subject += f" (Order #{order_number})"

    safe_name = html.escape(name)
    safe_email = html.escape(email)
    safe_subject = html.escape(subject)
    safe_message = html.escape(message).replace("\n", "<br />")

    # Deliver confirmation to the customer safely
    ack_email = build_contact_acknowledgement_email(
        name=safe_name,
        email=email,
        subject_text=safe_subject,
        message=safe_message,
    )
    dispatch_email_safely(ack_email)

    # Notify studio concierge staff safely
    staff_email = EmailMessage(
        to_email="concierge@studio-atelier.ph",
        subject=f"New Concierge Inquiry: {full_subject}",
        html_body=(
            f"<p><strong>From:</strong> {safe_name} &lt;{safe_email}&gt;</p>"
            f"<p><strong>Subject:</strong> {safe_subject}</p>"
            f"<p><strong>Message:</strong></p><blockquote>{safe_message}</blockquote>"
        ),
        text_body=f"From: {name} <{email}>\nSubject: {subject}\n\nMessage:\n{message}",
        reply_to=email,
        metadata={"type": "staff_concierge_notification"},
    )
    dispatch_email_safely(staff_email)

    return Response(
        {
            "ok": True,
            "message": "Thank you for contacting Studio Atelier. Our concierge team has received your message and will respond within 24 hours.",
        }
    )
