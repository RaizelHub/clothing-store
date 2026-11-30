import logging
import uuid
from .base import BaseEmailProvider, EmailMessage, EmailSendResult

logger = logging.getLogger("studio.emails")


class ConsoleEmailProvider(BaseEmailProvider):
    """
    Console email provider for safe local development.
    Prints clear, formatted email details to stdout and application logs without sending.
    """
    name = "console"

    def send(self, message: EmailMessage) -> EmailSendResult:
        msg_id = f"console_mail_{uuid.uuid4().hex[:12]}"
        separator = "=" * 60
        sub_sep = "-" * 60
        output = (
            f"\n{separator}\n"
            f"[STUDIO CONSOLE EMAIL DISPATCH] ID: {msg_id}\n"
            f"TO:      {message.to_email}\n"
            f"FROM:    {message.from_email or 'Default Studio Atelier'}\n"
            f"SUBJECT: {message.subject}\n"
            f"{sub_sep}\n"
            f"{message.text_body}\n"
            f"{separator}\n"
        )
        print(output)
        logger.info(f"[ConsoleEmail] Logged message to <{message.to_email}>: '{message.subject}' (id: {msg_id})")
        return EmailSendResult(success=True, message_id=msg_id, provider=self.name)
