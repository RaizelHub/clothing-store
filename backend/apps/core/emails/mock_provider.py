import logging
import uuid
from typing import List, Dict, Any, Optional
from .base import BaseEmailProvider, EmailMessage, EmailSendResult

logger = logging.getLogger("studio.emails")


class MockEmailProvider(BaseEmailProvider):
    """
    Mock email provider for local development, automated testing, and offline modes.
    Stores sent messages in-memory and outputs cleanly to logging.
    """
    name = "mock"
    outbox: List[Dict[str, Any]] = []

    @classmethod
    def reset_outbox(cls):
        cls.outbox.clear()

    @classmethod
    def get_last_email(cls) -> Optional[Dict[str, Any]]:
        return cls.outbox[-1] if cls.outbox else None

    @classmethod
    def filter_by_recipient(cls, to_email: str) -> List[Dict[str, Any]]:
        target = (to_email or "").strip().lower()
        return [m for m in cls.outbox if (m.get("to") or "").strip().lower() == target]

    @classmethod
    def filter_by_type(cls, email_type: str) -> List[Dict[str, Any]]:
        target = (email_type or "").strip().lower()
        return [
            m for m in cls.outbox
            if (m.get("metadata", {}).get("type") or "").strip().lower() == target
        ]

    def send(self, message: EmailMessage) -> EmailSendResult:
        msg_id = f"mock_mail_{uuid.uuid4().hex[:12]}"
        record = {
            "id": msg_id,
            "to": message.to_email,
            "subject": message.subject,
            "from_email": message.from_email,
            "reply_to": message.reply_to,
            "html": message.html_body,
            "text": message.text_body,
            "metadata": message.metadata,
        }
        self.outbox.append(record)
        logger.info(f"[MockEmail] Dispatched to <{message.to_email}>: '{message.subject}' (id: {msg_id})")
        return EmailSendResult(success=True, message_id=msg_id, provider=self.name)
