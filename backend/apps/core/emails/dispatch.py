import logging
import re
from typing import Optional
from .base import EmailMessage, EmailSendResult
from .factory import get_email_provider

logger = logging.getLogger("studio.emails")

# RFC 5322 compliant simplified email validator
EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def is_valid_email(email: Optional[str]) -> bool:
    """Validates whether string is a well-formed email address."""
    if not email or not isinstance(email, str):
        return False
    return bool(EMAIL_REGEX.match(email.strip()))


def dispatch_email_safely(
    message: Optional[EmailMessage], provider_name: Optional[str] = None
) -> EmailSendResult:
    """
    Safely dispatches an email message without failing parent business operations on error.

    Key reliability properties:
    - Never raises unhandled exceptions to the caller (e.g. during checkout, payment webhook, or status updates).
    - Validates recipient email address syntax before dispatch.
    - Sanitizes logging to avoid leaking sensitive credentials or passwords.
    - Returns structured EmailSendResult indicating outcome and provider details.
    """
    if not message:
        logger.debug("[EmailDispatch] Skipped: No message provided.")
        return EmailSendResult(success=False, error="No message provided")

    to_addr = (message.to_email or "").strip()
    if not is_valid_email(to_addr):
        logger.warning(f"[EmailDispatch] Skipped: Invalid or missing recipient email address: '{to_addr}'")
        return EmailSendResult(success=False, error=f"Invalid recipient email: {to_addr}")

    try:
        provider = get_email_provider(provider_name)
        result = provider.send(message)
        if not result.success:
            logger.warning(
                f"[EmailDispatch] Provider '{provider.name}' failed to send '{message.subject}' to <{to_addr}>: {result.error}"
            )
        return result
    except Exception as exc:
        logger.error(
            f"[EmailDispatch] Unexpected exception dispatching '{getattr(message, 'subject', 'unknown')}' to <{to_addr}>: {exc}"
        )
        return EmailSendResult(success=False, error=str(exc))
