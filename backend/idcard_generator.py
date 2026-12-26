"""
NHF MNC-Grade CR80 Member ID Card PDF Generator & In-Place Storage Replacer
Location: backend/idcard_generator.py

Physical Size: ISO/IEC 7810 ID-1 (CR80 Portrait): 53.98 mm x 85.60 mm
  - Page 1 (Front): Crisp NHF logo on pure white header, circular portrait photo
                    with Navy/Gold rings, Full Name, Teal Role Pill, and complete
                    MNC credential table (Member ID, Category, Gender, Blood Group,
                    Status, Issued Date, Valid Until Date).
  - Page 2 (Back):  Executive Navy header with Reg No & NITI Aayog ID, high-contrast
                    scannable QR code (https://nhf.org.in/verify?id=<MEMBER_ID>),
                    complete Phone, Email, FULL untruncated Postal Address,
                    Property & Office Return Notice, and Authorized Signatory card.
"""

from __future__ import annotations

import io
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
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

# Brand Palette
NAVY = colors.HexColor("#0B2C59")
NAVY_DARK = colors.HexColor("#071A36")
NAVY_PANEL = colors.HexColor("#0D2446")
NAVY_LINE = colors.HexColor("#1E3A5F")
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

# Locked directly to the live canonical domain so QR verification always works
_PUBLIC_SITE_URL = "https://nhf.org.in"

_LOCAL_LOGO_PATHS = [
    Path(__file__).resolve().parent.parent / "images" / "New Logo.png",
    Path(__file__).resolve().parent.parent / "images" / "android-chrome-192x192.png",
]
_REMOTE_LOGO_URLS = [
    f"{_PUBLIC_SITE_URL}/images/New%20Logo.png",
    f"{_PUBLIC_SITE_URL}/images/android-chrome-192x192.png",
]


# ============================================================================
# IMAGE & DATA HELPERS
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


def _non_empty(val: Any) -> str:
    s = str(val or "").strip()
    if not s or s.lower() in ("null", "none", "undefined"):
        return ""
    return s


def _fit_font_size(
    c: canvas.Canvas, text: str, font_name: str, max_size: float, min_size: float, max_width: float
) -> float:
    size = max_size
    while size > min_size and c.stringWidth(text, font_name, size) > max_width:
        size -= 0.25
    return max(min_size, size)


def _wrap_all_lines(
    c: canvas.Canvas, text: str, font_name: str, font_size: float, max_width: float
) -> List[str]:
    """
    Wraps ALL words cleanly inside `max_width` without EVER dropping a word.
    Splits single unbroken tokens (e.g. long emails or URLs) only if they exceed `max_width`.
    """
    clean = re.sub(r"\s+", " ", str(text or "").strip())
    if not clean:
        return ["N/A"]

    lines: List[str] = []
    cur = ""
    for word in clean.split(" "):
        trial = f"{cur} {word}".strip() if cur else word
        if c.stringWidth(trial, font_name, font_size) <= max_width:
            cur = trial
            continue

        if cur:
            lines.append(cur)
            cur = ""

        # Handle an individual word longer than max_width
        if c.stringWidth(word, font_name, font_size) <= max_width:
            cur = word
        else:
            chunk = ""
            for ch in word:
                if c.stringWidth(chunk + ch, font_name, font_size) <= max_width:
                    chunk += ch
                else:
                    if chunk:
                        lines.append(chunk)
                    chunk = ch
            cur = chunk

    if cur:
        lines.append(cur)
    return lines or ["N/A"]


def _fit_wrapped_block(
    c: canvas.Canvas,
    text: str,
    font_name: str,
    max_width: float,
    max_height: float,
    size_steps: List[Tuple[float, float]],
) -> Tuple[List[str], float, float]:
    """
    Picks the largest (font_size, leading_mm) where ALL wrapped lines fit inside `max_height`.
    Never truncates or drops text.
    """
    best_lines: List[str] = []
    best_size, best_lead = size_steps[-1]
    for f_size, lead_mm in size_steps:
        lines = _wrap_all_lines(c, text, font_name, f_size, max_width)
        lead_pt = lead_mm * mm
        needed_h = (len(lines) * lead_pt)
        if needed_h <= max_height:
            return lines, f_size, lead_pt
        best_lines, best_size, best_lead = lines, f_size, lead_pt
    return best_lines, best_size, best_lead * mm


async def _enrich_member_details(member: Dict[str, Any]) -> Dict[str, Any]:
    """
    Combines all available member fields and, if city/district/state/pincode
    or other KYC contact details are not stored on the `members` row, looks up
    the matching `applications` row so the FULL address & every detail appear on the ID card.
    """
    enriched = dict(member)

    has_geo = any(
        _non_empty(enriched.get(k)) for k in ("city", "district", "state", "pincode")
    )
    missing_core = any(
        not _non_empty(enriched.get(k))
        for k in ("phone", "email", "blood_group", "gender", "address_line")
    )

    app_row: Optional[Dict[str, Any]] = None
    if not has_geo or missing_core:
        try:
            email_val = _non_empty(enriched.get("email"))
            phone_val = _non_empty(enriched.get("phone"))
            rows = None
            if email_val:
                rows = await sb.select(
                    "applications",
                    {
                        "select": "address_line,city,district,state,pincode,phone,alternate_phone,email,blood_group,gender,full_name",
                        "email": f"ilike.{email_val}",
                        "order": "created_at.desc",
                        "limit": "1",
                    },
                )
            if not rows and phone_val:
                rows = await sb.select(
                    "applications",
                    {
                        "select": "address_line,city,district,state,pincode,phone,alternate_phone,email,blood_group,gender,full_name",
                        "phone": f"eq.{phone_val}",
                        "order": "created_at.desc",
                        "limit": "1",
                    },
                )
            if rows and isinstance(rows, list):
                app_row = rows[0]
        except Exception:
            app_row = None

    if app_row:
        for k in ("phone", "alternate_phone", "email", "blood_group", "gender", "address_line", "city", "district", "state", "pincode"):
            if not _non_empty(enriched.get(k)) and _non_empty(app_row.get(k)):
                enriched[k] = app_row[k]

    # Assemble complete deduplicated postal address
    base_addr = _non_empty(enriched.get("address_line"))
    addr_parts: List[str] = [base_addr] if base_addr else []
    existing_lower = base_addr.lower()

    for key in ("city", "district", "state"):
        part = _non_empty(enriched.get(key))
        if part and part.lower() not in existing_lower:
            addr_parts.append(part)
            existing_lower += " " + part.lower()

    full_address = ", ".join(addr_parts)
    pin = _non_empty(enriched.get("pincode"))
    if pin and pin not in full_address:
        full_address = f"{full_address} - {pin}" if full_address else pin

    enriched["_full_address"] = full_address or "N/A"
    return enriched


# ============================================================================
# CORE CR80 2-SIDED MNC ID CARD RENDERER
# ============================================================================
async def render_member_idcard_pdf(
    member: Dict[str, Any],
    authority: Optional[Dict[str, Any]] = None,
) -> bytes:
    """Render an MNC-grade 2-page CR80 portrait PDF ID card with all details complete."""
    if authority is None and member.get("signing_authority_id"):
        try:
            auth_rows = await sb.select(
                "signature_authorities",
                {"id": f"eq.{member['signing_authority_id']}", "limit": "1"},
            )
            if auth_rows:
                authority = auth_rows[0]
        except Exception:
            authority = None

    m = await _enrich_member_details(member)

    member_id = _clean_text(m.get("member_id"), "NHF-MEMBER")
    full_name = _clean_text(m.get("full_name"), "NHF Member").upper()
    category = _clean_text(m.get("category"), "Member")
    role = _clean_text(m.get("role"), category).upper()
    gender = _clean_text(m.get("gender"), "N/A")
    blood_group = _clean_text(m.get("blood_group"), "N/A")
    status_str = _clean_text(m.get("status"), "ACTIVE").upper()

    primary_phone = _clean_text(m.get("phone"), "N/A")
    alt_phone = _non_empty(m.get("alternate_phone"))
    phone_display = f"{primary_phone} / {alt_phone}" if (alt_phone and alt_phone != primary_phone) else primary_phone

    email = _clean_text(m.get("email"), "N/A")
    full_address = _clean_text(m.get("_full_address") or m.get("address_line"), "N/A")
    issued_str = _fmt_date_gb(m.get("date_of_joining") or m.get("created_at"))
    expiry_str = _fmt_date_gb(m.get("date_of_expiry"))

    # Exact verification URL matching verify.html & Lightbox QR
    verify_url = f"{_PUBLIC_SITE_URL}/verify?id={quote(member_id, safe='')}"

    # Load assets
    logo_tuple = await _load_logo_reader()
    photo_bytes = await _fetch_bytes(m.get("photo_url") or "")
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
    # PAGE 1: FRONT FACE (MNC EXECUTIVE LAYOUT — ALL CREDENTIAL DETAILS)
    # ========================================================================
    c.setFillColor(WHITE)
    c.rect(0, 0, CARD_W, CARD_H, stroke=0, fill=1)

    c.setFillColor(BG_TINT)
    c.rect(0, 0, CARD_W, 43 * mm, stroke=0, fill=1)

    # Top MNC Tri-Color Accent Bar (Navy + Teal + Gold)
    c.setFillColor(NAVY)
    c.rect(0, CARD_H - 2.5 * mm, CARD_W * 0.56, 2.5 * mm, stroke=0, fill=1)
    c.setFillColor(TEAL)
    c.rect(CARD_W * 0.56, CARD_H - 2.5 * mm, CARD_W * 0.24, 2.5 * mm, stroke=0, fill=1)
    c.setFillColor(GOLD)
    c.rect(CARD_W * 0.80, CARD_H - 2.5 * mm, CARD_W * 0.20, 2.5 * mm, stroke=0, fill=1)

    # Big, Crisp NHF Logo on Pure White Header Zone
    if logo_tuple:
        logo_reader, aspect = logo_tuple
        max_w = 34 * mm
        max_h = 13.8 * mm
        draw_h = max_h
        draw_w = draw_h * aspect
        if draw_w > max_w:
            draw_w = max_w
            draw_h = draw_w / aspect
        lx = (CARD_W - draw_w) / 2
        ly = CARD_H - 3.4 * mm - draw_h
        c.drawImage(logo_reader, lx, ly, width=draw_w, height=draw_h, mask="auto")
    else:
        c.setFillColor(NAVY)
        c.setFont("Helvetica-Bold", 8.5)
        c.drawCentredString(CARD_W / 2, CARD_H - 11 * mm, "NEW HORIZONS FOUNDATION")

    # Clean Gold Divider below Logo
    c.setStrokeColor(GOLD)
    c.setLineWidth(0.75)
    c.line(7 * mm, CARD_H - 18.4 * mm, CARD_W - 7 * mm, CARD_H - 18.4 * mm)

    # Executive Circular Portrait Photo (Centered, 21.6mm diameter)
    photo_d = 21.6 * mm
    photo_r = photo_d / 2
    photo_cx = CARD_W / 2
    photo_cy = CARD_H - 31.2 * mm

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
        c.drawCentredString(photo_cx, photo_cy - 2 * mm, full_name[:1])

    # Member Full Name (auto-fit; wraps cleanly to 2 lines if very long)
    name_max_w = CARD_W - 6.0 * mm
    c.setFillColor(NAVY)
    if c.stringWidth(full_name, "Helvetica-Bold", 6.4) <= name_max_w:
        name_size = _fit_font_size(c, full_name, "Helvetica-Bold", 9.4, 6.4, name_max_w)
        c.setFont("Helvetica-Bold", name_size)
        c.drawCentredString(CARD_W / 2, CARD_H - 46.8 * mm, full_name)
    else:
        name_lines, n_sz, n_lead = _fit_wrapped_block(
            c, full_name, "Helvetica-Bold", name_max_w, 6.0 * mm, [(7.2, 2.7), (6.4, 2.4), (5.8, 2.2)]
        )
        c.setFont("Helvetica-Bold", n_sz)
        start_ny = CARD_H - 45.4 * mm if len(name_lines) > 1 else CARD_H - 46.8 * mm
        for idx, nline in enumerate(name_lines[:2]):
            c.drawCentredString(CARD_W / 2, start_ny - idx * n_lead, nline)

    # Role / Designation Pill Badge
    role_size = _fit_font_size(c, role, "Helvetica-Bold", 6.3, 4.6, CARD_W - 12 * mm)
    pill_w = min(CARD_W - 8 * mm, c.stringWidth(role, "Helvetica-Bold", role_size) + 6.5 * mm)
    pill_h = 4.1 * mm
    pill_x = (CARD_W - pill_w) / 2
    pill_y = CARD_H - 53.3 * mm
    c.setFillColor(TEAL)
    c.roundRect(pill_x, pill_y, pill_w, pill_h, 2.05 * mm, stroke=0, fill=1)
    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", role_size)
    c.drawCentredString(CARD_W / 2, pill_y + 1.2 * mm, role)

    # Structured MNC Credential Card Box (White rounded panel)
    box_x = 3.2 * mm
    box_y = 6.8 * mm
    box_w = CARD_W - 6.4 * mm
    box_h = 23.8 * mm
    c.setFillColor(WHITE)
    c.setStrokeColor(LINE_GRAY)
    c.setLineWidth(0.45)
    c.roundRect(box_x, box_y, box_w, box_h, 2 * mm, stroke=1, fill=1)

    pad_l = box_x + 2.2 * mm
    pad_r = box_x + box_w - 2.2 * mm
    row_top = box_y + box_h - 4.0 * mm
    row_step = 4.6 * mm

    def draw_kv_row(y_pos: float, label: str, val: str, val_color=NAVY, bold_val: bool = True, divider: bool = True):
        c.setFillColor(SLATE)
        c.setFont("Helvetica", 5.6)
        c.drawString(pad_l, y_pos, label)
        lbl_w = c.stringWidth(label, "Helvetica", 5.6)
        avail_w = max(14 * mm, (pad_r - pad_l) - lbl_w - 2.0 * mm)
        c.setFillColor(val_color)
        v_font = "Helvetica-Bold" if bold_val else "Helvetica"
        v_size = _fit_font_size(c, val, v_font, 6.2, 4.4, avail_w)
        c.setFont(v_font, v_size)
        c.drawRightString(pad_r, y_pos, val)
        if divider:
            c.setStrokeColor(colors.HexColor("#E2E8F0"))
            c.setLineWidth(0.35)
            c.line(pad_l, y_pos - 1.45 * mm, pad_r, y_pos - 1.45 * mm)

    draw_kv_row(row_top, "MEMBER ID", member_id, NAVY, True, True)
    draw_kv_row(row_top - row_step, "CATEGORY", category, TEAL, True, True)

    # Dual Column Row: Gender | Blood Group (dynamically measured — zero collision)
    y_gb = row_top - 2 * row_step
    c.setFillColor(CRIMSON)
    bg_sz = _fit_font_size(c, blood_group, "Helvetica-Bold", 6.3, 4.8, 12 * mm)
    c.setFont("Helvetica-Bold", bg_sz)
    c.drawRightString(pad_r, y_gb, blood_group)
    bg_w = c.stringWidth(blood_group, "Helvetica-Bold", bg_sz)

    c.setFillColor(SLATE)
    c.setFont("Helvetica", 5.4)
    blood_lbl_x = pad_r - bg_w - 1.0 * mm
    c.drawRightString(blood_lbl_x, y_gb, "BLOOD:")
    blood_lbl_w = c.stringWidth("BLOOD:", "Helvetica", 5.4)

    c.drawString(pad_l, y_gb, "GENDER:")
    gen_lbl_w = c.stringWidth("GENDER:", "Helvetica", 5.4)
    gen_val_x = pad_l + gen_lbl_w + 1.0 * mm
    gen_max_w = max(8 * mm, (blood_lbl_x - blood_lbl_w - 1.8 * mm) - gen_val_x)
    gen_sz = _fit_font_size(c, gender, "Helvetica-Bold", 5.9, 4.4, gen_max_w)
    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", gen_sz)
    c.drawString(gen_val_x, y_gb, gender)

    c.setStrokeColor(colors.HexColor("#E2E8F0"))
    c.setLineWidth(0.35)
    c.line(pad_l, y_gb - 1.45 * mm, pad_r, y_gb - 1.45 * mm)

    # Status Row
    st_color = EMERALD if status_str == "ACTIVE" else (AMBER if "EXPIR" in status_str else CRIMSON)
    draw_kv_row(row_top - 3 * row_step, "STATUS", status_str, st_color, True, True)

    # Dates Row: Issued | Valid Till (dynamically measured — zero collision)
    y_dt = row_top - 4 * row_step
    exp_color = CRIMSON if m.get("date_of_expiry") else EMERALD
    exp_sz = _fit_font_size(c, expiry_str, "Helvetica-Bold", 5.4, 4.4, 15 * mm)
    c.setFillColor(exp_color)
    c.setFont("Helvetica-Bold", exp_sz)
    c.drawRightString(pad_r, y_dt, expiry_str)
    exp_w = c.stringWidth(expiry_str, "Helvetica-Bold", exp_sz)

    c.setFillColor(SLATE)
    c.setFont("Helvetica", 5.1)
    valid_lbl_x = pad_r - exp_w - 0.9 * mm
    c.drawRightString(valid_lbl_x, y_dt, "VALID:")
    valid_lbl_w = c.stringWidth("VALID:", "Helvetica", 5.1)

    c.drawString(pad_l, y_dt, "ISSUED:")
    iss_lbl_w = c.stringWidth("ISSUED:", "Helvetica", 5.1)
    iss_val_x = pad_l + iss_lbl_w + 0.9 * mm
    iss_max_w = max(8 * mm, (valid_lbl_x - valid_lbl_w - 1.5 * mm) - iss_val_x)
    iss_sz = _fit_font_size(c, issued_str, "Helvetica-Bold", 5.4, 4.4, iss_max_w)
    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", iss_sz)
    c.drawString(iss_val_x, y_dt, issued_str)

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
    # PAGE 2: BACK FACE (QR + COMPLETE CONTACT & FULL ADDRESS + OFFICE + SIGNATORY)
    # ========================================================================
    c.setFillColor(NAVY_DARK)
    c.rect(0, 0, CARD_W, CARD_H, stroke=0, fill=1)

    # Top Navy & Gold Accent Header Band
    header_h = 9.8 * mm
    c.setFillColor(NAVY)
    c.rect(0, CARD_H - header_h, CARD_W, header_h, stroke=0, fill=1)
    c.setFillColor(GOLD)
    c.rect(0, CARD_H - header_h - 0.6 * mm, CARD_W, 0.6 * mm, stroke=0, fill=1)

    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", 7.3)
    c.drawCentredString(CARD_W / 2, CARD_H - 4.5 * mm, "NEW HORIZONS FOUNDATION")
    c.setFillColor(colors.HexColor("#7DD3FC"))
    reg_line = f"REG: {ORG_REG_NO}  |  NITI AAYOG: {ORG_DARPAN_ID}"
    reg_sz = _fit_font_size(c, reg_line, "Helvetica-Bold", 5.1, 4.2, CARD_W - 4 * mm)
    c.setFont("Helvetica-Bold", reg_sz)
    c.drawCentredString(CARD_W / 2, CARD_H - 8.0 * mm, reg_line)

    # Pre-check address length so ultra-long addresses smoothly get extra height
    panel_x = 3.2 * mm
    panel_w = CARD_W - 6.4 * mm
    inner_l = panel_x + 1.8 * mm
    inner_r = panel_x + panel_w - 1.8 * mm
    inner_w = inner_r - inner_l  # ~44.0 mm full inner width

    probe_addr_lines = _wrap_all_lines(c, full_address, "Helvetica-Bold", 4.7, inner_w)
    needs_extra_space = len(probe_addr_lines) >= 4

    # High-Contrast QR Verification Card (Centered)
    qr_box_h = 21.8 * mm if needs_extra_space else 24.4 * mm
    qr_box_w = 22.8 * mm if needs_extra_space else 25.0 * mm
    qr_size = 17.2 * mm if needs_extra_space else 19.6 * mm
    qr_box_x = (CARD_W - qr_box_w) / 2
    qr_box_y = (CARD_H - header_h - 0.6 * mm) - 1.4 * mm - qr_box_h

    c.setFillColor(WHITE)
    c.setStrokeColor(TEAL)
    c.setLineWidth(0.9)
    c.roundRect(qr_box_x, qr_box_y, qr_box_w, qr_box_h, 2.0 * mm, stroke=1, fill=1)

    c.drawImage(
        qr_reader,
        (CARD_W - qr_size) / 2,
        qr_box_y + 3.6 * mm,
        width=qr_size,
        height=qr_size,
    )
    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", 4.9 if needs_extra_space else 5.1)
    c.drawCentredString(CARD_W / 2, qr_box_y + 1.2 * mm, "SCAN TO VERIFY MEMBER")

    # Bottom Fixed Zones: Footer + Authorized Signatory + Property/Office Notice
    sig_x = 3.2 * mm
    sig_y = 5.1 * mm
    sig_w = CARD_W - 6.4 * mm
    sig_h = 13.8 * mm
    sig_top = sig_y + sig_h  # 18.9 mm

    notice_line2_y = sig_top + 1.6 * mm  # 20.5 mm (always clean above signatory box)
    notice_line1_y = notice_line2_y + 2.4 * mm  # 22.9 mm

    # Member Contact & FULL Address Panel (occupies entire clean band between QR & Notice)
    panel_bottom = notice_line1_y + 2.5 * mm  # 25.4 mm
    panel_top = qr_box_y - 1.4 * mm
    panel_h = max(16.0 * mm, panel_top - panel_bottom)

    c.setFillColor(NAVY_PANEL)
    c.setStrokeColor(NAVY_LINE)
    c.setLineWidth(0.45)
    c.roundRect(panel_x, panel_bottom, panel_w, panel_h, 1.8 * mm, stroke=1, fill=1)

    cur_y = panel_top - 3.1 * mm

    # 1) PHONE ROW (auto-fits primary + optional alternate phone)
    c.setFillColor(SLATE_LIGHT)
    c.setFont("Helvetica-Bold", 4.7)
    c.drawString(inner_l, cur_y, "PHONE")
    ph_lbl_w = c.stringWidth("PHONE", "Helvetica-Bold", 4.7)
    ph_max_w = inner_w - ph_lbl_w - 2.0 * mm
    ph_sz = _fit_font_size(c, phone_display, "Helvetica-Bold", 5.3, 4.0, ph_max_w)
    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", ph_sz)
    c.drawRightString(inner_r, cur_y, phone_display)

    div1_y = cur_y - 1.25 * mm
    c.setStrokeColor(NAVY_LINE)
    c.setLineWidth(0.35)
    c.line(inner_l, div1_y, inner_r, div1_y)

    # 2) EMAIL ROW (auto-fits or wraps cleanly if ultra-long so nothing clips)
    cur_y = div1_y - 2.45 * mm
    c.setFillColor(SLATE_LIGHT)
    c.setFont("Helvetica-Bold", 4.7)
    c.drawString(inner_l, cur_y, "EMAIL")
    em_lbl_w = c.stringWidth("EMAIL", "Helvetica-Bold", 4.7)
    em_max_w = inner_w - em_lbl_w - 2.0 * mm

    if c.stringWidth(email, "Helvetica-Bold", 3.9) <= em_max_w:
        em_sz = _fit_font_size(c, email, "Helvetica-Bold", 5.2, 3.9, em_max_w)
        c.setFillColor(WHITE)
        c.setFont("Helvetica-Bold", em_sz)
        c.drawRightString(inner_r, cur_y, email)
        div2_y = cur_y - 1.25 * mm
    else:
        em_lines = _wrap_all_lines(c, email, "Helvetica-Bold", 4.1, em_max_w)
        c.setFillColor(WHITE)
        c.setFont("Helvetica-Bold", 4.1)
        for i, eline in enumerate(em_lines[:2]):
            c.drawRightString(inner_r, cur_y - (i * 1.85 * mm), eline)
        div2_y = cur_y - ((min(len(em_lines), 2) - 1) * 1.85 * mm) - 1.25 * mm

    c.setStrokeColor(NAVY_LINE)
    c.setLineWidth(0.35)
    c.line(inner_l, div2_y, inner_r, div2_y)

    # 3) FULL ADDRESS BLOCK (full card inner width, multi-line auto-fit, ZERO truncation)
    addr_lbl_y = div2_y - 2.2 * mm
    c.setFillColor(SLATE_LIGHT)
    c.setFont("Helvetica-Bold", 4.6)
    c.drawString(inner_l, addr_lbl_y, "FULL ADDRESS")

    addr_start_y = addr_lbl_y - 2.15 * mm
    addr_avail_h = max(6.0 * mm, (addr_start_y - (panel_bottom + 0.9 * mm)) + 1.8 * mm)

    addr_size_steps = [
        (5.0, 2.25),
        (4.7, 2.05),
        (4.4, 1.90),
        (4.1, 1.75),
        (3.8, 1.62),
        (3.5, 1.48),
        (3.2, 1.35),
    ]
    addr_lines, addr_font_sz, addr_lead_pt = _fit_wrapped_block(
        c, full_address, "Helvetica-Bold", inner_w, addr_avail_h, addr_size_steps
    )
    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", addr_font_sz)
    for idx, aline in enumerate(addr_lines):
        line_y = addr_start_y - (idx * addr_lead_pt)
        if line_y >= panel_bottom + 0.7 * mm:
            c.drawString(inner_l, line_y, aline)

    # Official Property & Registered Office Return Notice (Dedicated clear band)
    notice_line1 = "Property of New Horizons Foundation. If found, return to:"
    notice_line2 = f"Office: {ORG_OFFICE_ADDR}"

    n1_size = _fit_font_size(c, notice_line1, "Helvetica", 4.6, 3.9, CARD_W - 5.0 * mm)
    n2_size = _fit_font_size(c, notice_line2, "Helvetica-Bold", 5.0, 4.1, CARD_W - 5.0 * mm)

    c.setFillColor(colors.HexColor("#CBD5E1"))
    c.setFont("Helvetica", n1_size)
    c.drawCentredString(CARD_W / 2, notice_line1_y, notice_line1)

    c.setFillColor(GOLD)
    c.setFont("Helvetica-Bold", n2_size)
    c.drawCentredString(CARD_W / 2, notice_line2_y, notice_line2)

    # Draw Authorized Signatory White Card
    c.setFillColor(WHITE)
    c.setStrokeColor(GOLD)
    c.setLineWidth(0.6)
    c.roundRect(sig_x, sig_y, sig_w, sig_h, 1.8 * mm, stroke=1, fill=1)

    if sig_tuple:
        s_reader, s_aspect = sig_tuple
        max_sw = sig_w - 8 * mm
        max_sh = 7.2 * mm
        sh = max_sh
        sw = sh * s_aspect
        if sw > max_sw:
            sw = max_sw
            sh = sw / s_aspect
        c.drawImage(
            s_reader,
            (CARD_W - sw) / 2,
            sig_y + 5.6 * mm,
            width=sw,
            height=sh,
            mask="auto",
        )
    else:
        c.setStrokeColor(SLATE_LIGHT)
        c.setLineWidth(0.45)
        c.line(sig_x + 8 * mm, sig_y + 6.4 * mm, sig_x + sig_w - 8 * mm, sig_y + 6.4 * mm)

    auth_name = _clean_text(authority.get("full_name") if authority else "", "Authorized Signatory")
    auth_desig = _clean_text(authority.get("designation") if authority else "", "New Horizons Foundation").upper()

    an_sz = _fit_font_size(c, auth_name, "Helvetica-Bold", 5.8, 4.4, sig_w - 4 * mm)
    ad_sz = _fit_font_size(c, auth_desig, "Helvetica-Bold", 4.6, 3.8, sig_w - 4 * mm)

    c.setFillColor(NAVY)
    c.setFont("Helvetica-Bold", an_sz)
    c.drawCentredString(CARD_W / 2, sig_y + 3.1 * mm, auth_name)
    c.setFillColor(TEAL)
    c.setFont("Helvetica-Bold", ad_sz)
    c.drawCentredString(CARD_W / 2, sig_y + 1.1 * mm, auth_desig)

    # Bottom URL Bar
    c.setFillColor(TEAL)
    c.rect(0, 0, CARD_W, 4.2 * mm, stroke=0, fill=1)
    c.setFillColor(WHITE)
    c.setFont("Helvetica-Bold", 5.4)
    c.drawCentredString(CARD_W / 2, 1.35 * mm, f"{ORG_DOMAIN}  •  VERIFIED DIGITAL CREDENTIAL")

    c.showPage()
    c.save()
    return buf.getvalue()


# ============================================================================
# IN-PLACE STORAGE URL REPLACEMENT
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
    1. Builds the new MNC-grade CR80 PDF ID Card with all complete member details.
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
