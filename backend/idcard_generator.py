"""
NHF MNC-Grade CR80 Member ID Card PDF Generator & In-Place Storage Replacer
Location: backend/idcard_generator.py

100% matched to the Admin Portal Lightbox (CR80 Portrait: 53.98 mm x 85.60 mm):
  - Page 1 (Front): Tri-color bar, NHF logo on white header, circular portrait
                    photo with Navy/Gold rings, Name, Teal Role Pill, 5-row MNC
                    data box, and Dark Navy footer.
  - Page 2 (Back):  Executive Navy header, scannable QR card linking directly to
                    https://www.nhf.org.in/verify?id=<MEMBER_ID>, contact/address
                    card, gold Office address line, Authorized Signatory card,
                    and Teal credential footer.
"""

from __future__ import annotations

import io
import re
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
from urllib.parse import quote, unquote

import httpx
import qrcode
from PIL import Image, ImageDraw
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from security import sb

# CR80 Standard Physical Card Dimensions (Portrait)
CARD_W = 53.98 * mm
CARD_H = 85.60 * mm

# Brand Palette matching Admin Portal Lightbox
NAVY = colors.HexColor("#0B2C59")
NAVY_DARK = colors.HexColor("#071A36")
NAVY_PANEL = colors.HexColor("#0E2649")
NAVY_BORDER = colors.HexColor("#1E3A5F")
TEAL = colors.HexColor("#0089A7")
TEAL_LIGHT = colors.HexColor("#E6F5F8")
GOLD = colors.HexColor("#E59819")
SLATE = colors.HexColor("#475569")
SLATE_LIGHT = colors.HexColor("#94A3B8")
LINE_GRAY = colors.HexColor("#CBD5E1")
BG_TINT = colors.HexColor("#F4F8FB")
CRIMSON = colors.HexColor("#DC2626")
EMERALD = colors.HexColor("#059669")
AMBER = colors.HexColor("#D97706")
WHITE = colors.white

ORG_REG_NO = "IV-190200447/2022"
ORG_DARPAN_ID = "WB/2022/0320105"
ORG_OFFICE_ADDR = "Santipur, Nadia, West Bengal - 741404"
ORG_DOMAIN = "www.nhf.org.in"

_LOCAL_LOGO_PATHS = [
    Path(__file__).resolve().parent.parent / "images" / "New Logo.png",
    Path(__file__).resolve().parent.parent / "images" / "android-chrome-192x192.png",
]
_REMOTE_LOGO_URLS = [
    f"https://{ORG_DOMAIN}/images/New%20Logo.png",
    f"https://{ORG_DOMAIN}/images/android-chrome-192x192.png",
]


# ============================================================================
# IMAGE HELPERS (AUTO-TRIM LOGO, CIRCULAR PHOTO MASK, HIGH-CONTRAST QR)
# ============================================================================
async def _fetch_bytes(url: str) -> Optional[bytes]:
    if not url or not url.startswith("http"):
        return None
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(url)
        if resp.status_code == 200 and resp.content:
            return resp.content
    except Exception:
        pass
    return None


def _trim_white_margin(img: Image.Image, tolerance: int = 245) -> Image.Image:
    rgba = img.convert("RGBA")
    bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    comp = Image.alpha_composite(bg, rgba)
    gray = comp.convert("L")
    mask = gray.point(lambda p: 255 if p < tolerance else 0)
    bbox = mask.getbbox()
    return rgba.crop(bbox) if bbox else rgba


async def _load_logo_reader() -> Optional[Tuple[ImageReader, float]]:
    """Loads NHF logo (local first, then live site URL with fallback) and trims whitespace."""
    raw: Optional[bytes] = None
    for path in _LOCAL_LOGO_PATHS:
        if path.exists():
            raw = path.read_bytes()
            break

    if not raw:
        for url in _REMOTE_LOGO_URLS:
            raw = await _fetch_bytes(url)
            if raw:
                break

    if not raw:
        return None

    try:
        img = Image.open(io.BytesIO(raw))
        trimmed = _trim_white_margin(img)
        w, h = trimmed.size
        aspect = w / max(1, h)
        buf = io.BytesIO()
        trimmed.save(buf, format="PNG")
        buf.seek(0)
        return ImageReader(buf), aspect
    except Exception:
        return None


def _make_circular_portrait(raw_bytes: bytes, size_px: int = 420) -> Optional[ImageReader]:
    """Center-crops the member photo to a crisp anti-aliased circle."""
    try:
        img = Image.open(io.BytesIO(raw_bytes)).convert("RGBA")
        w, h = img.size
        side = min(w, h)
        left = (w - side) // 2
        top = (h - side) // 2
        cropped = img.crop((left, top, left + side, top + side)).resize(
            (size_px, size_px), Image.Resampling.LANCZOS
        )

        # 2x supersampled circular mask for smooth edges
        mask = Image.new("L", (size_px * 2, size_px * 2), 0)
        draw = ImageDraw.Draw(mask)
        draw.ellipse((0, 0, size_px * 2 - 1, size_px * 2 - 1), fill=255)
        mask = mask.resize((size_px, size_px), Image.Resampling.LANCZOS)

        out = Image.new("RGBA", (size_px, size_px), (255, 255, 255, 0))
        out.paste(cropped, (0, 0), mask)

        buf = io.BytesIO()
        out.save(buf, format="PNG")
        buf.seek(0)
        return ImageReader(buf)
    except Exception:
        return None


def _make_signature_reader(raw_bytes: bytes) -> Optional[Tuple[ImageReader, float]]:
    try:
        img = Image.open(io.BytesIO(raw_bytes))
        trimmed = _trim_white_margin(img, tolerance=240)
        w, h = trimmed.size
        buf = io.BytesIO()
        trimmed.save(buf, format="PNG")
        buf.seek(0)
        return ImageReader(buf), (w / max(1, h))
    except Exception:
        return None


def _make_qr_reader(verify_url: str) -> ImageReader:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=12,
        border=2,
    )
    qr.add_data(verify_url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0B2C59", back_color="#FFFFFF").convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return ImageReader(buf)


def _fmt_date_gb(val: Optional[str]) -> str:
    if not val:
        return "Lifetime"
    s = str(val)[:10]
    parts = s.split("-")
    if len(parts) == 3:
        return f"{parts[2]}/{parts[1]}/{parts[0]}"
    return s


def _clean_text(val: Any, fallback: str = "N/A") -> str:
    s = str(val or "").strip()
    if not s or s.lower() in ("null", "none", "undefined"):
        return fallback
    return s


def _fit_font_size(
    c: canvas.Canvas, text: str, font_name: str, max_size: float, min_size: float, max_width: float
) -> float:
    size = max_size
    while size > min_size and c.stringWidth(text, font_name, size) > max_width:
        size -= 0.4
    return size


def _wrap_lines(
    c: canvas.Canvas, text: str, font_name: str, font_size: float, max_width: float, max_lines: int = 2
) -> list[str]:
    words = text.split()
    if not words:
        return ["N/A"]
    lines: list[str] = []
    cur = ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if c.stringWidth(trial, font_name, font_size) <= max_width:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = w
            if len(lines) == max_lines - 1:
                break
    if cur:
        lines.append(cur)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
    last = lines[-1]
    while len(last) > 3 and c.stringWidth(last, font_name, font_size) > max_width:
        last = last[:-1]
    if last != lines[-1]:
        lines[-1] = last.rstrip() + "…"
    return lines


# ============================================================================
# CORE CR80 2-SIDED MNC ID CARD RENDERER (100% MATCH TO ADMIN LIGHTBOX)
# ============================================================================
async def render_member_idcard_pdf(
    member: Dict[str, Any],
    authority: Optional[Dict[str, Any]] = None,
) -> bytes:
    """Render an MNC-grade 2-page CR80 portrait PDF ID card matching the Admin Lightbox."""
    member_id = _clean_text(member.get("member_id"), "NHF-MEMBER")
    full_name = _clean_text(member.get("full_name"), "N/A")
    category = _clean_text(member.get("category"), "Member")
    role_label = _clean_text(member.get("role"), category)
    gender = _clean_text(member.get("gender"), "N/A")
    blood_group = _clean_text(member.get("blood_group"), "N/A")
    status_str = _clean_text(member.get("status"), "ACTIVE").upper()
    phone = _clean_text(member.get("phone"), "N/A")
    email = _clean_text(member.get("email"), "N/A")
    address = _clean_text(member.get("address_line"), "N/A")
    issued_str = _fmt_date_gb(member.get("date_of_joining") or member.get("created_at"))
    expiry_str = _fmt_date_gb(member.get("date_of_expiry"))

    # Exact verification URL matching the working Admin Lightbox QR code
    verify_url = f"https://{ORG_DOMAIN}/verify?id={quote(member_id, safe='-_.')}"

    # Load assets
    logo_tuple = await _load_logo_reader()
    photo_bytes = await _fetch_bytes(member.get("photo_url") or "")
    photo_reader = _make_circular_portrait(photo_bytes) if photo_bytes else None

    sig_tuple = None
    if authority and authority.get("signature_image_url"):
        sig_bytes = await _fetch_bytes(authority["signature_image_url"])
        if sig_bytes:
            sig_tuple = _make_signature_reader(sig_bytes)

    qr_reader = _make_qr_reader(verify_url)

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(CARD_W, CARD_H))
    c.setTitle(f"NHF Official ID Card - {member_id}")
    c.setAuthor("New Horizons Foundation")

    # ========================================================================
    # PAGE 1: FRONT FACE (MATCHES LIGHTBOX FRONT FACE)
    # ========================================================================
    c.setFillColor(WHITE)
    c.rect(0, 0, CARD_W, CARD_H, stroke=0, fill=1)

    c.setFillColor(BG_TINT)
    c.rect(0, 0, CARD_W, 66.3 * mm, stroke=0, fill=1)

    # Top MNC Tri-Color Accent Bar (Navy + Teal + Gold)
    c.setFillColor(NAVY)
    c.rect(0, CARD_H - 2.6 * mm, CARD_W * 0.56, 2.6 * mm, stroke=0, fill=1)
    c.setFillColor(TEAL)
    c.rect(CARD_W * 0.56, CARD_H - 2.6 * mm, CARD_W * 0.24, 2.6 * mm, stroke=0, fill=1)
    c.setFillColor(GOLD)
    c.rect(CARD_W * 0.80, CARD_H - 2.6 * mm, CARD_W * 0.20, 2.6 * mm, stroke=0, fill=1)

    # Pure White Logo Zone
    c.setFillColor(WHITE)
    c.rect(0, CARD_H - 19.3 * mm, CARD_W, 16.7 * mm, stroke=0, fill=1)

    if logo_tuple:
        logo_reader, aspect = logo_tuple
        max_w = 34 * mm
        max_h = 14.5 * mm
        draw_h = max_h
        draw_w = draw_h * aspect
        if draw_w > max_w:
            draw_w = max_w
            draw_h = draw_w / aspect
        lx = (CARD_W - draw_w) / 2
        ly = CARD_H - 19.3 * mm + ((16.7 * mm - draw_h) / 2)
        c.drawImage(logo_reader, lx, ly, width=draw_w, height=draw_h, mask="auto")
    else:
        c.setFillColor(NAVY)
        c.setFont("Helvetica-Bold", 8.5)
        c.drawCentredString(CARD_W / 2, CARD_H - 11 * mm, "NEW HORIZONS FOUNDATION")

    # Clean Gold Divider below Logo
    c.setStrokeColor(GOLD)
    c.setLineWidth(0.75)
    c.line(7 * mm, CARD_H - 19.3 * mm, CARD_W - 7 * mm, CARD_H - 19.3 * mm)

    # Circular Portrait Photo (Centered, 22mm diameter)
    photo_d = 22 * mm
    photo_r = photo_d / 2
    photo_cx = CARD_W / 2
    photo_cy = CARD_H - 32.2 * mm

    c.setFillColor(WHITE)
    c.setStrokeColor(NAVY)
    c.setLineWidth(1.2)
    c.circle(photo_cx, photo_cy, photo_r + 1.1 * mm, stroke=1, fill=1)

    c.setStrokeColor(GOLD)
    c.setLineWidth(0.6)
    c.circle(photo_cx, photo_cy, photo_r + 0.35 * mm, stroke=1, fill=0)

    if photo_reader:
        c.drawImage(
            photo_reader,
            photo_cx - photo_r,
            photo_cy - photo_r,
            width=photo_d,
            height=photo_d,
            mask="auto",
        )
    else:
        c.setFillColor(TEAL_LIGHT)
        c.circle(photo_cx, photo_cy, photo_r, stroke=0, fill=1)
        c.setFillColor(NAVY)
        c.setFont("Helvetica-Bold", 14)
        c.drawCentredString(photo_cx, photo_cy - 2 * mm, full_name[:1].upper())

    # Member Full Name
    name_display = full_name.upper()
    name_size = _fit_font_size(c, name_display, "Helvetica-Bold", 9.6, 6.8, CARD_W - 7 * mm)
    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", name_size)
    c.drawCentredString(CARD_W / 2, CARD_H - 47.4 * mm, name_display)

    # Role / Designation Pill Badge
    role_display = role_label.upper()
    role_size = _fit_font_size(c, role_display, "Helvetica-Bold", 6.4, 5.2, CARD_W - 14 * mm)
    pill_w = min(CARD_W - 10 * mm, c.stringWidth(role_display, "Helvetica-Bold", role_size) + 7 * mm)
    pill_h = 4.2 * mm
    pill_x = (CARD_W - pill_w) / 2
    pill_y = CARD_H - 53.0 * mm
    c.setFillColor(TEAL)
    c.roundRect(pill_x, pill_y, pill_w, pill_h, 2.1 * mm, stroke=0, fill=1)
    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", role_size)
    c.drawCentredString(CARD_W / 2, pill_y + 1.25 * mm, role_display)

    # Structured MNC Credential Card Box (White rounded panel)
    box_x = 3.5 * mm
    box_y = 7.4 * mm
    box_w = CARD_W - 7 * mm
    box_h = 23.4 * mm
    c.setFillColor(WHITE)
    c.setStrokeColor(LINE_GRAY)
    c.setLineWidth(0.45)
    c.roundRect(box_x, box_y, box_w, box_h, 2 * mm, stroke=1, fill=1)

    pad_l = box_x + 2.4 * mm
    pad_r = box_x + box_w - 2.4 * mm
    row_top = box_y + box_h - 4.0 * mm
    row_step = 4.55 * mm

    def draw_kv_row(y_pos: float, label: str, val: str, val_color=NAVY, bold_val: bool = True, divider: bool = True):
        c.setFillColor(SLATE)
        c.setFont("Helvetica", 5.8)
        c.drawString(pad_l, y_pos, label)
        c.setFillColor(val_color)
        v_font = "Helvetica-Bold" if bold_val else "Helvetica"
        v_size = _fit_font_size(c, val, v_font, 6.2, 5.0, box_w * 0.62)
        c.setFont(v_font, v_size)
        c.drawRightString(pad_r, y_pos, val)
        if divider:
            c.setStrokeColor(colors.HexColor("#E2E8F0"))
            c.setLineWidth(0.35)
            c.line(pad_l, y_pos - 1.45 * mm, pad_r, y_pos - 1.45 * mm)

    draw_kv_row(row_top, "MEMBER ID", member_id, NAVY, True, True)
    draw_kv_row(row_top - row_step, "CATEGORY", category, TEAL, True, True)

    # Dual Column Row: Gender | Blood Group
    y_gb = row_top - 2 * row_step
    c.setFillColor(SLATE)
    c.setFont("Helvetica", 5.6)
    c.drawString(pad_l, y_gb, "GENDER:")
    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", 6.0)
    c.drawString(pad_l + 10.5 * mm, y_gb, gender)

    c.setFillColor(SLATE)
    c.setFont("Helvetica", 5.6)
    c.drawRightString(pad_r - 7.5 * mm, y_gb, "BLOOD:")
    c.setFillColor(CRIMSON)
    c.setFont("Helvetica-Bold", 6.4)
    c.drawRightString(pad_r, y_gb, blood_group)
    c.setStrokeColor(colors.HexColor("#E2E8F0"))
    c.setLineWidth(0.35)
    c.line(pad_l, y_gb - 1.45 * mm, pad_r, y_gb - 1.45 * mm)

    # Status Row
    st_color = EMERALD if status_str == "ACTIVE" else (AMBER if "EXPIR" in status_str else CRIMSON)
    draw_kv_row(row_top - 3 * row_step, "STATUS", status_str, st_color, True, True)

    # Dates Row: Issued | Valid Till
    y_dt = row_top - 4 * row_step
    c.setFillColor(SLATE)
    c.setFont("Helvetica", 5.2)
    c.drawString(pad_l, y_dt, "ISSUED: ")
    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", 5.4)
    c.drawString(pad_l + 8.5 * mm, y_dt, issued_str)

    exp_color = CRIMSON if member.get("date_of_expiry") else EMERALD
    c.setFillColor(SLATE)
    c.setFont("Helvetica", 5.2)
    c.drawRightString(pad_r - 12.2 * mm, y_dt, "VALID:")
    c.setFillColor(exp_color)
    c.setFont("Helvetica-Bold", 5.4)
    c.drawRightString(pad_r, y_dt, expiry_str)

    # Bottom Executive Navy Footer Strip
    c.setFillColor(NAVY_DARK)
    c.rect(0, 0, CARD_W, 5.2 * mm, stroke=0, fill=1)
    c.setFillColor(GOLD)
    c.rect(0, 5.2 * mm, CARD_W, 0.55 * mm, stroke=0, fill=1)
    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", 5.6)
    c.drawCentredString(CARD_W / 2, 1.8 * mm, f"OFFICIAL IDENTITY CARD  •  {ORG_DOMAIN}")

    c.showPage()

    # ========================================================================
    # PAGE 2: BACK FACE (100% MATCH TO ADMIN LIGHTBOX BACK FACE)
    # ========================================================================
    c.setFillColor(NAVY_DARK)
    c.rect(0, 0, CARD_W, CARD_H, stroke=0, fill=1)

    # Top Navy & Gold Header Band (.mnc-b-header)
    c.setFillColor(NAVY)
    c.rect(0, CARD_H - 10.8 * mm, CARD_W, 10.8 * mm, stroke=0, fill=1)
    c.setFillColor(GOLD)
    c.rect(0, CARD_H - 11.45 * mm, CARD_W, 0.65 * mm, stroke=0, fill=1)

    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", 7.4)
    c.drawCentredString(CARD_W / 2, CARD_H - 5.0 * mm, "NEW HORIZONS FOUNDATION")
    c.setFillColor(colors.HexColor("#7DD3FC"))
    c.setFont("Helvetica-Bold", 5.2)
    c.drawCentredString(CARD_W / 2, CARD_H - 8.8 * mm, f"REG: {ORG_REG_NO}  |  NITI AAYOG: {ORG_DARPAN_ID}")

    # White QR Verification Card (.mnc-b-qr-card)
    qr_box_w = 27.0 * mm
    qr_box_h = 27.0 * mm
    qr_box_x = (CARD_W - qr_box_w) / 2
    qr_box_y = CARD_H - 40.4 * mm  # 45.2 mm from bottom

    c.setFillColor(WHITE)
    c.setStrokeColor(TEAL)
    c.setLineWidth(0.9)
    c.roundRect(qr_box_x, qr_box_y, qr_box_w, qr_box_h, 2.2 * mm, stroke=1, fill=1)

    qr_size = 21.6 * mm
    c.drawImage(
        qr_reader,
        (CARD_W - qr_size) / 2,
        qr_box_y + 4.2 * mm,
        width=qr_size,
        height=qr_size,
    )
    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", 5.2)
    c.drawCentredString(CARD_W / 2, qr_box_y + 1.45 * mm, "SCAN TO VERIFY MEMBER")

    # Contact & Address Panel (.mnc-b-info)
    addr_lines = _wrap_lines(c, address, "Helvetica-Bold", 5.1, CARD_W - 23.0 * mm, max_lines=2)
    info_box_x = 3.8 * mm
    info_box_w = CARD_W - 7.6 * mm
    info_box_top = qr_box_y - 2.0 * mm  # 43.2 mm
    info_box_h = 15.6 * mm if len(addr_lines) > 1 else 13.4 * mm
    info_box_y = info_box_top - info_box_h  # 27.6 mm (2 lines) or 29.8 mm (1 line)

    c.setFillColor(NAVY_PANEL)
    c.setStrokeColor(NAVY_BORDER)
    c.setLineWidth(0.45)
    c.roundRect(info_box_x, info_box_y, info_box_w, info_box_h, 1.8 * mm, stroke=1, fill=1)

    info_l = info_box_x + 2.2 * mm
    info_r = info_box_x + info_box_w - 2.2 * mm
    cur_y = info_box_top - 3.3 * mm

    def draw_dark_kv(y_pos: float, lbl: str, val: str):
        c.setFillColor(SLATE_LIGHT)
        c.setFont("Helvetica", 5.1)
        c.drawString(info_l, y_pos, lbl)
        c.setFillColor(WHITE)
        f_sz = _fit_font_size(c, val, "Helvetica-Bold", 5.5, 4.4, info_box_w - 15.5 * mm)
        c.setFont("Helvetica-Bold", f_sz)
        c.drawRightString(info_r, y_pos, val)
        c.setStrokeColor(NAVY_BORDER)
        c.setLineWidth(0.35)
        c.line(info_l, y_pos - 1.35 * mm, info_r, y_pos - 1.35 * mm)

    draw_dark_kv(cur_y, "PHONE", phone)
    cur_y -= 4.2 * mm
    draw_dark_kv(cur_y, "EMAIL", email)
    cur_y -= 4.2 * mm

    # Address row (no bottom border, matches Lightbox)
    c.setFillColor(SLATE_LIGHT)
    c.setFont("Helvetica", 5.1)
    c.drawString(info_l, cur_y, "ADDRESS")
    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", 5.1)
    for i, line in enumerate(addr_lines):
        c.drawRightString(info_r, cur_y - (i * 2.4 * mm), line)

    # Authorized Signatory White Card Geometry (.mnc-b-sig-card)
    sig_x = 3.8 * mm
    sig_y = 5.6 * mm
    sig_w = CARD_W - 7.6 * mm
    sig_h = 15.8 * mm
    sig_top = sig_y + sig_h  # 21.4 mm

    # Registered Office Line (.mnc-b-office) — centered cleanly between info panel & signatory card
    office_text = f"Office: {ORG_OFFICE_ADDR}"
    office_size = _fit_font_size(c, office_text, "Helvetica-Bold", 5.2, 4.3, CARD_W - 6.0 * mm)
    office_y = ((info_box_y + sig_top) / 2) - 0.65 * mm
    c.setFillColor(GOLD)
    c.setFont("Helvetica-Bold", office_size)
    c.drawCentredString(CARD_W / 2, office_y, office_text)

    # Draw Authorized Signatory White Card
    c.setFillColor(WHITE)
    c.setStrokeColor(GOLD)
    c.setLineWidth(0.6)
    c.roundRect(sig_x, sig_y, sig_w, sig_h, 1.8 * mm, stroke=1, fill=1)

    if sig_tuple:
        s_reader, s_aspect = sig_tuple
        max_sw = sig_w - 8 * mm
        max_sh = 7.8 * mm
        sh = max_sh
        sw = sh * s_aspect
        if sw > max_sw:
            sw = max_sw
            sh = sw / s_aspect
        sig_img_y = sig_y + 6.4 * mm + ((max_sh - sh) / 2)
        c.drawImage(
            s_reader,
            (CARD_W - sw) / 2,
            sig_img_y,
            width=sw,
            height=sh,
            mask="auto",
        )
    else:
        c.setStrokeColor(SLATE_LIGHT)
        c.setLineWidth(0.45)
        c.line(sig_x + 8 * mm, sig_y + 7.2 * mm, sig_x + sig_w - 8 * mm, sig_y + 7.2 * mm)

    auth_name = _clean_text(authority.get("full_name") if authority else "", "Authorized Signatory")
    auth_desig = _clean_text(authority.get("designation") if authority else "", "New Horizons Foundation")

    name_auth_size = _fit_font_size(c, auth_name, "Helvetica-Bold", 6.2, 5.0, sig_w - 4 * mm)
    desig_auth_size = _fit_font_size(c, auth_desig, "Helvetica-Bold", 5.0, 4.2, sig_w - 4 * mm)

    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", name_auth_size)
    c.drawCentredString(CARD_W / 2, sig_y + 3.6 * mm, auth_name)
    c.setFillColor(TEAL)
    c.setFont("Helvetica-Bold", desig_auth_size)
    c.drawCentredString(CARD_W / 2, sig_y + 1.3 * mm, auth_desig)

    # Bottom Teal Footer Bar (.mnc-b-footer)
    c.setFillColor(TEAL)
    c.rect(0, 0, CARD_W, 4.4 * mm, stroke=0, fill=1)
    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", 5.5)
    c.drawCentredString(CARD_W / 2, 1.45 * mm, f"{ORG_DOMAIN}  •  VERIFIED DIGITAL CREDENTIAL")

    c.showPage()
    c.save()
    return buf.getvalue()


# ============================================================================
# IN-PLACE STORAGE URL REPLACEMENT (REQUIREMENT #15)
# ============================================================================
def resolve_idcard_storage_path(member: Dict[str, Any]) -> str:
    """
    Preserves the EXACT existing Supabase Storage path/URL if the member already
    has an `id_card_pdf_url` in `member-id-cards`, so uploading with `upsert=True`
    replaces the old PDF in-place without generating a new URL.
    For brand-new members, uses a permanent deterministic filename.
    """
    existing_url = str(member.get("id_card_pdf_url") or "").strip()
    marker = "/member-id-cards/"
    if existing_url and marker in existing_url:
        raw_path = existing_url.split(marker, 1)[1].split("?", 1)[0].strip("/")
        if raw_path:
            return unquote(raw_path)

    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", str(member.get("member_id") or "member"))
    return f"NHF_IDCard_{safe_id}.pdf"


async def generate_and_replace_member_idcard(
    member: Dict[str, Any],
    authority: Optional[Dict[str, Any]] = None,
) -> Tuple[bytes, str, str]:
    """
    1. Builds the new MNC-grade CR80 PDF ID Card.
    2. Overwrites the exact existing storage object in `member-id-cards`
       (`upsert=True`) so the URL never changes.
    3. Saves `id_card_pdf_url` on `public.members` if it was empty.
    Returns: (pdf_bytes, public_url, download_filename)
    """
    if authority is None and member.get("signing_authority_id"):
        rows = await sb.select(
            "signature_authorities",
            {"id": f"eq.{member['signing_authority_id']}", "limit": "1"},
        )
        if rows:
            authority = rows[0]

    pdf_bytes = await render_member_idcard_pdf(member, authority)
    object_path = resolve_idcard_storage_path(member)

    public_url = await sb.upload_storage_file(
        bucket="member-id-cards",
        object_path=object_path,
        content=pdf_bytes,
        content_type="application/pdf",
        upsert=True,
    )

    if member.get("id") and member.get("id_card_pdf_url") != public_url:
        await sb.update(
            "members",
            {"id": f"eq.{member['id']}"},
            {"id_card_pdf_url": public_url},
            returning=False,
        )

    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", str(member.get("member_id") or "member"))
    download_filename = f"NHF_IDCard_{safe_id}.pdf"
    return pdf_bytes, public_url, download_filename
