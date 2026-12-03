from .base import EmailMessage, EmailSendResult, BaseEmailProvider
from .dispatch import dispatch_email_safely
from .factory import get_email_provider
from .mock_provider import MockEmailProvider
from .console_provider import ConsoleEmailProvider
from .resend_provider import ResendEmailProvider
from .smtp_provider import SmtpEmailProvider
from .templates import (
    build_order_confirmation_email,
    build_payment_receipt_email,
    build_order_processing_email,
    build_order_shipped_email,
    build_order_delivered_email,
    build_order_cancelled_email,
    build_password_reset_email,
    build_account_verification_email,
    build_back_in_stock_email,
    build_contact_acknowledgement_email,
)

__all__ = [
    "EmailMessage",
    "EmailSendResult",
    "BaseEmailProvider",
    "dispatch_email_safely",
    "get_email_provider",
    "MockEmailProvider",
    "ConsoleEmailProvider",
    "ResendEmailProvider",
    "SmtpEmailProvider",
    "build_order_confirmation_email",
    "build_payment_receipt_email",
    "build_order_processing_email",
    "build_order_shipped_email",
    "build_order_delivered_email",
    "build_order_cancelled_email",
    "build_password_reset_email",
    "build_account_verification_email",
    "build_back_in_stock_email",
    "build_contact_acknowledgement_email",
]
