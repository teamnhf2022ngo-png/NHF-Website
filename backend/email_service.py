"""
NHF Python HTTPS + SMTP Email Engine
Location: backend/email_service.py

Handles branded HTML + Plain-Text emails with full-quality PDF attachments.
Transport priority (bypasses Render Free Tier outbound SMTP port blocks):
  1. Gmail Apps Script HTTPS Relay (EMAIL_WEBHOOK_URL + EMAIL_WEBHOOK_SECRET)
  2. Brevo Transactional HTTPS API (BREVO_API_KEY)
  3. Direct SMTP fallback for local development (fast 8s timeout)
"""

from __future__ import annotations

import asyncio
import base64
import html
import os
import smtplib
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from typing import Any, Dict, Optional, Tuple

import httpx
from security import SITE_URL

# ============================================================================
# EMAIL CONFIGURATION (LOADED FROM PRIVATE .env / RENDER ENV VARS)
# ============================================================================
def _env(key: str, default: str = "") -> str:
    return str(os.getenv(key, default) or default).strip().strip('"').strip("'").strip()


# Option A: Free Gmail Apps Script HTTPS Relay (sends from teamnhf2022ngo@gmail.com)
EMAIL_WEBHOOK_URL = _env("EMAIL_WEBHOOK_URL")
EMAIL_WEBHOOK_SECRET = _env("EMAIL_WEBHOOK_SECRET")

# Option B: Brevo Free REST API (300 emails/day free over HTTPS)
BREVO_API_KEY = _env("BREVO_API_KEY")

# Local Fallback: Direct SMTP (works locally; blocked on Render Free Tier)
SMTP_HOST = _env("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(_env("SMTP_PORT", "465") or "465")
SMTP_USE_SSL = _env("SMTP_USE_SSL", "true").lower() == "true"
SMTP_USERNAME = _env("SMTP_USERNAME")
SMTP_APP_PASSWORD = _env("SMTP_APP_PASSWORD")
SMTP_FROM_NAME = _env("SMTP_FROM_NAME", "New Horizons Foundation")
SMTP_FROM_EMAIL = _env("SMTP_FROM_EMAIL", SMTP_USERNAME or "teamnhf2022ngo@gmail.com")

# Guarantee a clean public HTTPS URL for email images & links (never localhost or double slashes)
_PUBLIC_SITE_URL = str(SITE_URL or "https://nhf.org.in").strip().rstrip("/")
if not _PUBLIC_SITE_URL.startswith("http") or "localhost" in _PUBLIC_SITE_URL or "127.0.0.1" in _PUBLIC_SITE_URL:
    _PUBLIC_SITE_URL = "https://nhf.org.in"

ORG_LOGO_URL = _env("EMAIL_LOGO_URL", f"{_PUBLIC_SITE_URL}/images/android-chrome-192x192.png")


def is_smtp_configured() -> bool:
    """Returns True if any email transport (HTTPS relay, Brevo API, or SMTP) is configured."""
    return bool(
        EMAIL_WEBHOOK_URL
        or BREVO_API_KEY
        or (SMTP_HOST and SMTP_USERNAME and SMTP_APP_PASSWORD)
    )


# ============================================================================
# BRANDED NHF HTML EMAIL TEMPLATE (NAVY #0B2C59 • TEAL #0089A7 • GOLD #E59819)
# ============================================================================
def _build_branded_html(
    title: str,
    recipient_name: str,
    body_text: str,
    badge_text: str = "",
    badge_color: str = "#0089A7",
    cta_label: str = "",
    cta_url: str = "",
    highlight_box: Optional[str] = None,
) -> str:
    safe_title = html.escape(title)
    safe_name = html.escape(recipient_name or "Member")
    paragraphs = [
        f'<p style="margin:0 0 14px 0;color:#1e293b;font-size:15px;line-height:1.65;">'
        f"{html.escape(p).replace(chr(10), '<br>')}</p>"
        for p in body_text.strip().split("\n\n")
        if p.strip()
    ]
    body_html = "\n".join(paragraphs)

    badge_html = ""
    if badge_text:
        badge_html = (
            f'<div style="margin-top:10px;">'
            f'<span style="display:inline-block;padding:5px 14px;border-radius:999px;'
            f'background:{badge_color};color:#ffffff;font-size:12px;font-weight:700;'
            f'letter-spacing:0.6px;text-transform:uppercase;">{html.escape(badge_text)}</span>'
            f"</div>"
        )

    highlight_html = ""
    if highlight_box:
        highlight_html = (
            f'<div style="margin:20px 0;padding:18px 20px;background:#f4f8fb;'
            f'border:1px solid #cbd5e1;border-left:5px solid #E59819;border-radius:10px;'
            f'text-align:center;">{highlight_box}</div>'
        )

    cta_html = ""
    if cta_label and cta_url:
        cta_html = (
            f'<div style="margin:24px 0 8px 0;text-align:center;">'
            f'<a href="{html.escape(cta_url)}" target="_blank" rel="noopener noreferrer" '
            f'style="display:inline-block;padding:13px 28px;background:#0B2C59;color:#ffffff;'
            f'text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;'
            f'border-bottom:3px solid #E59819;">{html.escape(cta_label)}</a>'
            f"</div>"
        )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{safe_title}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f8fb;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f8fb;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 8px 24px rgba(11,44,89,0.08);">
          <!-- Header with pure white canvas so the NHF logo is crystal clear -->
          <tr>
            <td style="background:#ffffff;padding:24px 28px 18px 28px;text-align:center;border-bottom:4px solid #E59819;">
              <img src="{ORG_LOGO_URL}" alt="New Horizons Foundation" width="96" height="96" style="display:block;margin:0 auto 10px auto;width:96px;height:96px;object-fit:contain;border:0;">
              <div style="font-size:19px;font-weight:800;color:#0B2C59;letter-spacing:0.4px;">NEW HORIZONS FOUNDATION</div>
              <div style="font-size:12px;color:#0089A7;font-weight:700;margin-top:2px;">Empowering Communities &bull; Santipur, Nadia, West Bengal</div>
            </td>
          </tr>
          <!-- Title Banner -->
          <tr>
            <td style="background:linear-gradient(135deg,#0B2C59 0%,#0089A7 100%);padding:18px 28px;text-align:center;">
              <h1 style="margin:0;color:#ffffff;font-size:19px;font-weight:700;line-height:1.3;">{safe_title}</h1>
              {badge_html}
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:28px 28px 20px 28px;">
              <p style="margin:0 0 16px 0;color:#0B2C59;font-size:15px;font-weight:700;">Dear {safe_name},</p>
              {body_html}
              {highlight_html}
              {cta_html}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="background:#f8fafc;padding:18px 28px;border-top:1px solid #e2e8f0;text-align:center;font-size:12px;color:#64748b;line-height:1.6;">
              <strong style="color:#0B2C59;">New Horizons Foundation (NHF)</strong><br>
              Santipur, Nadia, West Bengal &ndash; 741404 &bull; Reg. No: IV-190200447/2022 &bull; NITI Aayog ID: WB/2022/0320105<br>
              Website: <a href="{_PUBLIC_SITE_URL}" style="color:#0089A7;text-decoration:none;font-weight:600;">{_PUBLIC_SITE_URL}</a> &bull;
              Email: <a href="mailto:{SMTP_FROM_EMAIL}" style="color:#0089A7;text-decoration:none;">{SMTP_FROM_EMAIL}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


# ============================================================================
# TRANSPORT 1: GMAIL APPS SCRIPT HTTPS RELAY (PORT 443 — FREE ON RENDER)
# ============================================================================
async def _send_via_apps_script(
    to_email: str,
    subject: str,
    plain_text: str,
    html_body: str,
    attachment: Optional[Tuple[bytes, str, str, str]] = None,
) -> Dict[str, Any]:
    webhook_url = _env("EMAIL_WEBHOOK_URL") or EMAIL_WEBHOOK_URL
    webhook_secret = _env("EMAIL_WEBHOOK_SECRET") or EMAIL_WEBHOOK_SECRET

    payload: Dict[str, Any] = {
        "secret": webhook_secret,
        "to": to_email.strip(),
        "subject": subject,
        "text": plain_text,
        "html": html_body,
        "from_name": SMTP_FROM_NAME,
        "reply_to": SMTP_FROM_EMAIL,
    }
    if attachment:
        file_bytes, maintype, subtype, filename = attachment
        payload["attachment"] = {
            "filename": filename,
            "mime_type": f"{maintype}/{subtype}",
            "content": base64.b64encode(file_bytes).decode("ascii"),
        }

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(connect=5.0, read=15.0, write=10.0, pool=5.0),
            follow_redirects=True,
        ) as client:
            resp = await client.post(webhook_url, json=payload)

        if resp.status_code >= 400:
            msg = f"Apps Script HTTP {resp.status_code}: {resp.text[:200]}"
            print(f"[EMAIL WEBHOOK ERROR] {msg}", flush=True)
            return {"sent": False, "reason": msg}

        try:
            data = resp.json()
        except Exception:
            msg = f"Apps Script returned non-JSON (check Web App access = Anyone): {resp.text[:160]}"
            print(f"[EMAIL WEBHOOK ERROR] {msg}", flush=True)
            return {"sent": False, "reason": msg}

        if data.get("ok"):
            return {"sent": True, "attached": bool(attachment), "via": "apps_script"}
        reason = data.get("error") or "Apps Script relay rejected request."
        print(f"[EMAIL WEBHOOK ERROR] {reason}", flush=True)
        return {"sent": False, "reason": reason}
    except Exception as exc:
        print(f"[EMAIL WEBHOOK EXCEPTION] {exc!r}", flush=True)
        return {"sent": False, "reason": str(exc)}


# ============================================================================
# TRANSPORT 2: BREVO HTTPS REST API (PORT 443 — 300 FREE EMAILS/DAY)
# ============================================================================
async def _send_via_brevo(
    to_email: str,
    subject: str,
    plain_text: str,
    html_body: str,
    attachment: Optional[Tuple[bytes, str, str, str]] = None,
) -> Dict[str, Any]:
    api_key = _env("BREVO_API_KEY") or BREVO_API_KEY
    payload: Dict[str, Any] = {
        "sender": {"name": SMTP_FROM_NAME, "email": SMTP_FROM_EMAIL},
        "to": [{"email": to_email.strip()}],
        "replyTo": {"name": SMTP_FROM_NAME, "email": SMTP_FROM_EMAIL},
        "subject": subject,
        "htmlContent": html_body,
        "textContent": plain_text,
    }
    if attachment:
        file_bytes, _, _, filename = attachment
        payload["attachment"] = [
            {
                "name": filename,
                "content": base64.b64encode(file_bytes).decode("ascii"),
            }
        ]

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(connect=5.0, read=12.0, write=10.0, pool=5.0)
        ) as client:
            resp = await client.post(
                "https://api.brevo.com/v3/smtp/email",
                headers={
                    "api-key": api_key,
                    "content-type": "application/json",
                    "accept": "application/json",
                },
                json=payload,
            )
        if resp.status_code in (200, 201, 202):
            return {"sent": True, "attached": bool(attachment), "via": "brevo"}
        msg = f"Brevo HTTP {resp.status_code}: {resp.text[:250]}"
        print(f"[BREVO EMAIL ERROR] {msg}", flush=True)
        return {"sent": False, "reason": msg}
    except Exception as exc:
        print(f"[BREVO EMAIL EXCEPTION] {exc!r}", flush=True)
        return {"sent": False, "reason": str(exc)}


# ============================================================================
# TRANSPORT 3: LOCAL SMTP FALLBACK (FAST 8s TIMEOUT SO IT NEVER CAUSES 504)
# ============================================================================
def _send_smtp_sync(msg: EmailMessage) -> None:
    if SMTP_USE_SSL:
        with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=8) as server:
            server.login(SMTP_USERNAME, SMTP_APP_PASSWORD)
            server.send_message(msg)
    else:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=8) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(SMTP_USERNAME, SMTP_APP_PASSWORD)
            server.send_message(msg)


async def send_email(
    to_email: str,
    subject: str,
    plain_text: str,
    html_body: str,
    attachment: Optional[Tuple[bytes, str, str, str]] = None,
) -> Dict[str, Any]:
    """
    Send a multipart plain-text + HTML email with optional PDF attachment.
    Uses HTTPS relays first (Render Free Tier safe) and falls back to SMTP locally.
    """
    if not to_email or "@" not in to_email:
        return {"sent": False, "reason": "Recipient email is missing or invalid."}

    if _env("EMAIL_WEBHOOK_URL") or EMAIL_WEBHOOK_URL:
        return await _send_via_apps_script(to_email, subject, plain_text, html_body, attachment)

    if _env("BREVO_API_KEY") or BREVO_API_KEY:
        return await _send_via_brevo(to_email, subject, plain_text, html_body, attachment)

    if not (SMTP_HOST and SMTP_USERNAME and SMTP_APP_PASSWORD):
        return {"sent": False, "reason": "Email relay/SMTP credentials are not configured."}

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((SMTP_FROM_NAME, SMTP_FROM_EMAIL))
    msg["To"] = to_email.strip()
    msg["Reply-To"] = SMTP_FROM_EMAIL
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=SMTP_FROM_EMAIL.split("@")[-1])

    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    if attachment:
        file_bytes, maintype, subtype, filename = attachment
        msg.add_attachment(
            file_bytes,
            maintype=maintype,
            subtype=subtype,
            filename=filename,
        )

    try:
        await asyncio.to_thread(_send_smtp_sync, msg)
        return {"sent": True, "attached": bool(attachment), "via": "smtp"}
    except Exception as exc:
        print(f"[SMTP ERROR] Failed sending to {to_email}: {exc}", flush=True)
        return {"sent": False, "reason": str(exc)}


# ============================================================================
# 1. PASSWORD RESET OTP EMAIL (FORGOT PASSWORD)
# ============================================================================
async def send_password_reset_otp_email(
    to_email: str,
    to_name: str,
    otp_code: str,
    valid_minutes: int = 10,
) -> Dict[str, Any]:
    subject = "Password Reset Verification Code — NHF Admin Portal"
    plain_body = (
        f"Dear {to_name},\n\n"
        f"We received a request to reset your NHF Admin Portal password.\n\n"
        f"Your One-Time Verification Code (OTP): {otp_code}\n"
        f"This code is valid for {valid_minutes} minutes and can only be used once.\n\n"
        f"If you did not request this, please ignore this email and inform the IT Head / Secretary / Chairman / CEO.\n\n"
        f"Regards,\nNew Horizons Foundation Security Team"
    )
    highlight_box = (
        f'<div style="font-size:12px;color:#64748b;text-transform:uppercase;font-weight:700;letter-spacing:1px;">'
        f"One-Time Verification Code (Valid {valid_minutes} Mins)</div>"
        f'<div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#0B2C59;margin-top:6px;">'
        f"{html.escape(otp_code)}</div>"
    )
    html_body = _build_branded_html(
        title="Password Reset Verification",
        recipient_name=to_name,
        body_text=(
            "We received a request to reset the password for your NHF Admin Portal account.\n\n"
            "Enter the verification code below on the password recovery screen to set your new password. "
            "If you did not request this, please ignore this email and inform the IT Head / Secretary / Chairman / CEO."
        ),
        badge_text="Security Verification",
        badge_color="#0B2C59",
        highlight_box=highlight_box,
    )
    return await send_email(to_email, subject, plain_body, html_body)


# ============================================================================
# 2. MEMBERSHIP LIFECYCLE EMAILS (WITH OPTIONAL FULL-QUALITY PDF ID CARD)
# ============================================================================
def _fmt_date_gb(iso_str: Optional[str]) -> str:
    if not iso_str:
        return "Lifetime (No Expiry)"
    raw = str(iso_str)[:10]
    parts = raw.split("-")
    if len(parts) == 3:
        return f"{parts[2]}/{parts[1]}/{parts[0]}"
    return raw


async def send_membership_lifecycle_email(
    event_type: str,
    record: Dict[str, Any],
    extra: Optional[Dict[str, Any]] = None,
    pdf_bytes: Optional[bytes] = None,
    pdf_filename: Optional[str] = None,
) -> Dict[str, Any]:
    extra = extra or {}
    to_email = (record.get("email") or "").strip()
    if not to_email:
        return {"sent": False, "reason": "No recipient email address on record."}

    full_name = record.get("full_name") or "Member"
    member_id = record.get("member_id") or extra.get("member_id") or "Pending"
    ref_no = record.get("reference_number") or extra.get("reference_number") or str(record.get("id") or "N/A")
    category = record.get("category") or record.get("requested_category") or "Member"
    role = record.get("role") or category
    expiry_text = _fmt_date_gb(record.get("date_of_expiry"))
    id_card_url = extra.get("pdf_public_url") or record.get("id_card_pdf_url") or ""
    verify_url = (
        f"{_PUBLIC_SITE_URL}/verify?id={member_id}"
        if member_id and member_id != "Pending"
        else f"{_PUBLIC_SITE_URL}/verify"
    )

    subject = ""
    title = ""
    badge = ""
    badge_color = "#0089A7"
    body_text = ""
    cta_label = ""
    cta_url = ""
    highlight_box = None

    if event_type == "submitted":
        subject = f"Membership Application Received ({ref_no}) — New Horizons Foundation"
        title = "Application Received Successfully"
        badge = "Pending Review"
        badge_color = "#E59819"
        body_text = (
            f"Thank you for applying to join New Horizons Foundation.\n\n"
            f"Your membership KYC application has been successfully received and queued for review by our administrative board.\n\n"
            f"Application Reference No.: {ref_no}\n"
            f"Requested Category: {category}\n"
            f"Current Status: Pending Review\n\n"
            f"You will receive another email with your official Member ID and Digital ID Card PDF once your application is approved."
        )
        highlight_box = (
            f'<div style="font-size:12px;color:#64748b;text-transform:uppercase;font-weight:700;">Reference Number</div>'
            f'<div style="font-size:20px;font-weight:800;color:#0B2C59;margin-top:4px;">{html.escape(ref_no)}</div>'
        )

    elif event_type == "accepted":
        subject = f"Welcome to New Horizons Foundation! Membership Approved ({member_id})"
        title = "Membership Approved & Official ID Card"
        badge = "ACTIVE MEMBER"
        badge_color = "#059669"
        body_text = (
            f"Congratulations! Your membership application (Ref: {ref_no}) has been APPROVED. "
            f"Welcome to the New Horizons Foundation family!\n\n"
            f"Member ID: {member_id}\n"
            f"Category: {category}\n"
            f"Designation / Role: {role}\n"
            f"Valid Until: {expiry_text}\n\n"
            f"Your official NHF Digital Member ID Card (PDF) is attached directly to this email. "
            f"Anyone can verify your membership instantly by scanning the QR code on your card."
        )
        highlight_box = (
            f'<div style="font-size:12px;color:#64748b;text-transform:uppercase;font-weight:700;">Official Member ID</div>'
            f'<div style="font-size:22px;font-weight:800;color:#0B2C59;margin-top:4px;">{html.escape(member_id)}</div>'
            f'<div style="font-size:13px;color:#0089A7;font-weight:600;margin-top:4px;">Valid Until: {html.escape(expiry_text)}</div>'
        )
        cta_label = "Verify My Membership Online"
        cta_url = verify_url

    elif event_type == "rejected":
        reason = (extra.get("reason") or "").strip()
        subject = f"Membership Application Update ({ref_no}) — New Horizons Foundation"
        title = "Membership Application Status"
        badge = "NOT APPROVED"
        badge_color = "#dc2626"
        reason_line = f"\n\nReview Note: {reason}" if reason else ""
        body_text = (
            f"Thank you for your interest in joining New Horizons Foundation.\n\n"
            f"After careful review, we regret to inform you that your membership application (Ref: {ref_no}) "
            f"could not be approved at this time.{reason_line}\n\n"
            f"If you have any questions or wish to submit updated documents, please reply to this email."
        )

    elif event_type == "expiring_soon":
        days_left = extra.get("days_left", 7)
        day_phrase = "today" if days_left == 0 else ("in 1 day" if days_left == 1 else f"in {days_left} days")
        subject = f"Action Required: Membership Expiring Soon ({member_id}) — NHF"
        title = "Membership Renewal Reminder"
        badge = "EXPIRING SOON"
        badge_color = "#d97706"
        body_text = (
            f"This is a friendly reminder that your New Horizons Foundation membership is scheduled to expire {day_phrase}.\n\n"
            f"Member ID: {member_id}\n"
            f"Category: {category}\n"
            f"Expiry Date: {expiry_text}\n\n"
            f"Please contact our administration team to renew your membership and receive your updated ID Card."
        )
        cta_label = "Check Membership Status"
        cta_url = verify_url

    elif event_type == "expired":
        subject = f"Notice: Membership Expired ({member_id}) — New Horizons Foundation"
        title = "Membership Expired"
        badge = "EXPIRED"
        badge_color = "#64748b"
        body_text = (
            f"Your New Horizons Foundation membership has reached its expiry date and is now marked as EXPIRED.\n\n"
            f"Member ID: {member_id}\n"
            f"Category: {category}\n"
            f"Expired On: {expiry_text}\n\n"
            f"To reactivate your membership and receive your renewed ID Card, please contact us at {SMTP_FROM_EMAIL}."
        )

    elif event_type == "renewed":
        subject = f"Membership Renewed Successfully! ({member_id}) — New Horizons Foundation"
        title = "Membership Renewed & Updated ID Card"
        badge = "ACTIVE • RENEWED"
        badge_color = "#059669"
        body_text = (
            f"Great news! Your New Horizons Foundation membership has been successfully RENEWED and reactivated.\n\n"
            f"Member ID: {member_id}\n"
            f"Category: {category}\n"
            f"New Valid Until Date: {expiry_text}\n\n"
            f"Your updated official NHF Member ID Card (PDF) is attached to this email."
        )
        highlight_box = (
            f'<div style="font-size:12px;color:#64748b;text-transform:uppercase;font-weight:700;">Renewed Member ID</div>'
            f'<div style="font-size:22px;font-weight:800;color:#0B2C59;margin-top:4px;">{html.escape(member_id)}</div>'
            f'<div style="font-size:13px;color:#059669;font-weight:700;margin-top:4px;">New Validity: {html.escape(expiry_text)}</div>'
        )
        cta_label = "Verify Updated Membership"
        cta_url = verify_url

    else:  # id_card_resend
        subject = f"Your Official NHF Member ID Card ({member_id})"
        title = "Official NHF Member ID Card"
        badge = str(record.get("status") or "ACTIVE").upper()
        badge_color = "#0089A7"
        body_text = (
            f"Please find your official New Horizons Foundation Member ID Card (PDF) attached to this email.\n\n"
            f"Member ID: {member_id}\n"
            f"Category: {category}\n"
            f"Valid Until: {expiry_text}"
        )
        cta_label = "Verify ID Online"
        cta_url = verify_url

    if id_card_url and event_type in ("accepted", "renewed", "id_card_resend"):
        body_text += f"\n\nDirect Download Link: {id_card_url}"

    plain_full = f"Dear {full_name},\n\n{body_text}\n\nWarm regards,\nNew Horizons Foundation\n{_PUBLIC_SITE_URL}"
    html_body = _build_branded_html(
        title=title,
        recipient_name=full_name,
        body_text=body_text,
        badge_text=badge,
        badge_color=badge_color,
        cta_label=cta_label,
        cta_url=cta_url,
        highlight_box=highlight_box,
    )

    attachment = None
    if pdf_bytes:
        fname = pdf_filename or f"NHF_IDCard_{member_id}.pdf"
        attachment = (pdf_bytes, "application", "pdf", fname)

    return await send_email(to_email, subject, plain_full, html_body, attachment=attachment)


# ============================================================================
# 3. GENERAL ERP NOTIFICATION EMAIL (RECEIPTS, PASSBOOKS, COMPLIANCE ALERTS)
# ============================================================================
async def send_erp_notification_email(
    to_email: str,
    to_name: str,
    subject: str,
    title: str,
    message_body: str,
    badge_text: str = "",
    badge_color: str = "#0B2C59",
) -> Dict[str, Any]:
    plain_full = f"Dear {to_name},\n\n{message_body}\n\nRegards,\nNew Horizons Foundation\n{_PUBLIC_SITE_URL}"
    html_body = _build_branded_html(
        title=title,
        recipient_name=to_name,
        body_text=message_body,
        badge_text=badge_text,
        badge_color=badge_color,
    )
    return await send_email(to_email, subject, plain_full, html_body)
