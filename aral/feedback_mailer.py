"""Forward anonymous learner feedback privately to configured developer inbox."""

from __future__ import annotations

import json
import smtplib
import urllib.error
import urllib.request
from email.message import EmailMessage

from aral.config import AralError, ConfigError, Settings

_SUBJECT = "[ARAL] Message as a Learner"
_SENDER_HEADER_LABEL = "Message as a Learner (Unknown)"


def _build_body(comment: str) -> str:
    cleaned = comment.strip()
    return (
        f"Sender: {_SENDER_HEADER_LABEL}\n"
        f"{'-' * 40}\n\n"
        f"{cleaned}\n"
    )


def _send_via_resend(comment: str, settings: Settings) -> str:
    payload = json.dumps(
        {
            "from": settings.resend_from_email or "ARAL Feedback <onboarding@resend.dev>",
            "to": [settings.feedback_to_email],
            "subject": _SUBJECT,
            "text": _build_body(comment),
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {settings.resend_api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "ARAL-Feedback/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            if resp.status < 200 or resp.status >= 300:
                raise AralError(
                    "Unable to send feedback right now. Please try again later.",
                    status_code=502,
                    code="feedback_delivery_failed",
                )
    except urllib.error.URLError as exc:
        raise AralError(
            "Unable to send feedback right now. Please try again later.",
            status_code=502,
            code="feedback_delivery_failed",
        ) from exc
    return "resend"


def _send_via_smtp(comment: str, settings: Settings) -> str:
    msg = EmailMessage()
    msg["Subject"] = _SUBJECT
    msg["From"] = settings.smtp_from_email or settings.smtp_user
    msg["To"] = settings.feedback_to_email
    msg.set_content(_build_body(comment))

    host = settings.smtp_host or "smtp.gmail.com"
    port = settings.smtp_port or 587
    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=10) as client:
                client.login(settings.smtp_user, settings.smtp_pass)
                client.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=10) as client:
                client.ehlo()
                client.starttls()
                client.ehlo()
                client.login(settings.smtp_user, settings.smtp_pass)
                client.send_message(msg)
    except (smtplib.SMTPException, OSError) as exc:
        raise AralError(
            "Unable to send feedback right now. Please try again later.",
            status_code=502,
            code="feedback_delivery_failed",
        ) from exc
    return "smtp"


def send_learner_feedback(comment: str, settings: Settings) -> str:
    """Forward an anonymous learner comment without exposing recipient details."""
    if not settings.feedback_to_email:
        raise ConfigError("Feedback email delivery is not configured yet.")

    if settings.resend_api_key:
        return _send_via_resend(comment, settings)

    if settings.smtp_user and settings.smtp_pass:
        return _send_via_smtp(comment, settings)

    raise ConfigError("Feedback email delivery is not configured yet.")
