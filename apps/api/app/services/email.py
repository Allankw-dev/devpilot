"""Sending email over SMTP (docs/INVITATIONS.md). Used only for invitations today.

Plain text only, so nothing a user typed (a workspace or person's name) can become markup or a
link the sender didn't intend. Logs never contain addresses, message text or server replies: only
that a message went out or failed, and the error's type.
"""

import logging
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import make_msgid
from typing import Protocol

from app.core.config import Settings

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Message:
    to: str
    subject: str
    body: str


class Mailer(Protocol):
    def send(self, message: Message) -> None:
        """Send it, or raise EmailError."""


class EmailError(Exception):
    """The message could not be sent. The text is safe to show an admin."""


def one_line(text: str, limit: int = 120) -> str:
    """User-typed text for a header or a line of the body: no line breaks, bounded length."""
    flat = " ".join(text.split())
    return flat if len(flat) <= limit else flat[: limit - 1] + "…"


class SmtpMailer:
    def __init__(self, settings: Settings) -> None:
        if not settings.email_configured:
            raise ValueError("SMTP_HOST and EMAIL_FROM must be set")
        self._settings = settings

    def send(self, message: Message) -> None:
        s = self._settings
        msg = EmailMessage()
        msg["From"] = s.email_from
        msg["To"] = message.to
        msg["Subject"] = one_line(message.subject, 200)
        msg["Message-ID"] = make_msgid()
        msg.set_content(message.body)
        host, port, timeout = str(s.smtp_host), s.smtp_port, s.smtp_timeout_seconds
        try:
            if s.smtp_security == "ssl":
                server: smtplib.SMTP = smtplib.SMTP_SSL(
                    host, port, timeout=timeout, context=ssl.create_default_context()
                )
            else:
                server = smtplib.SMTP(host, port, timeout=timeout)
            with server:
                if s.smtp_security == "starttls":
                    server.starttls(context=ssl.create_default_context())
                if s.smtp_username and s.smtp_password:
                    server.login(s.smtp_username, s.smtp_password.get_secret_value())
                server.send_message(msg)
        except smtplib.SMTPAuthenticationError:
            logger.warning("Email not sent: the SMTP server refused the username or password")
            raise EmailError("The email server refused DevPilot's credentials.") from None
        except (smtplib.SMTPException, OSError) as exc:
            logger.warning("Email not sent (%s)", type(exc).__name__)
            raise EmailError("The email could not be sent.") from None
        logger.info("Email sent")


def get_mailer(settings: Settings) -> Mailer | None:
    """The configured mailer, or None when email isn't set up (links are copied instead)."""
    return SmtpMailer(settings) if settings.email_configured else None
