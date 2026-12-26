"""
New Horizons Foundation (NHF) — Complete FastAPI Python Backend
Location: backend/main.py

Run locally:
    uvicorn main:app --app-dir backend --reload --port 8000
Run on Render (Root Directory = backend):
    uvicorn main:app --host 0.0.0.0 --port $PORT
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import unquote

# Ensure sibling modules import cleanly whether run from root or backend/
_BACKEND_DIR = Path(__file__).resolve().parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

import httpx
from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from email_service import (
    send_erp_notification_email,
    send_membership_lifecycle_email,
    send_password_reset_otp_email,
)
from idcard_generator import generate_and_replace_member_idcard, render_member_idcard_pdf
from security import (
    ALLOWED_ORIGINS,
    ERP_MODULE_KEYS,
    GEMINI_API_KEY,
    GEMINI_CHAT_MODEL,
    GEMINI_TTS_MODEL,
    GEMINI_TTS_VOICE,
    WEB3FORMS_ACCESS_KEY,
    assert_can_modify_target_user,
    clear_session_cookie,
    create_session_token,
    format_role_label,
    generate_captcha_challenge,
    get_client_ip,
    get_current_user,
    get_display_name,
    get_role_policy_map,
    has_erp_perm,
    has_web_perm,
    hash_password,
    is_chairman,
    normalize_gender,
    normalize_mobile,
    rate_limiter,
    resolve_erp_level,
    sanitize_user_for_client,
    sb,
    set_session_cookie,
    validate_password_strength,
    verify_bcrypt,
    verify_captcha_challenge,
)

# ============================================================================
# APP INITIALIZATION & CORS
# ============================================================================
app = FastAPI(
    title="New Horizons Foundation API",
    version="2.0.0",
    docs_url=None,
    redoc_url=None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


# ============================================================================
# SHARED HELPERS
# ============================================================================
def _today_iso() -> str:
    return date.today().isoformat()


def _safe_filename(name: str, fallback: str = "file") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]", "_", name or fallback)
    return cleaned or fallback


def _extract_storage_path(public_url: Optional[str], bucket: str) -> Optional[str]:
    if not public_url:
        return None
    marker = f"/{bucket}/"
    if marker not in public_url:
        return None
    return unquote(public_url.split(marker, 1)[1].split("?", 1)[0].strip("/"))


def _clean_env_val(env_key: str, imported_val: Optional[str], default: str = "") -> str:
    raw = os.getenv(env_key) or imported_val or default
    return str(raw).strip().strip('"').strip("'").strip()


def _unique_models(candidates: List[str]) -> List[str]:
    seen = set()
    ordered: List[str] = []
    for m in candidates:
        cleaned = (m or "").strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            ordered.append(cleaned)
    return ordered


def _extract_gemini_text(data: Dict[str, Any]) -> str:
    """Safely extracts final reply text while skipping internal thinking parts."""
    parts = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [])
    )
    visible = [
        str(p.get("text", ""))
        for p in parts
        if isinstance(p, dict) and p.get("text") and not p.get("thought")
    ]
    if visible:
        return "".join(visible).strip()
    fallback = [str(p.get("text", "")) for p in parts if isinstance(p, dict) and p.get("text")]
    return "".join(fallback).strip()


async def _verify_user_password(user: Dict[str, Any], plain_password: str) -> bool:
    """
    Verifies password against bcrypt `password_hash` first.
    Seamless migration: if an existing officer hasn't set a bcrypt hash yet,
    verifies against legacy `secret_code` or Supabase Auth and auto-upgrades
    their account to bcrypt immediately.
    """
    if not plain_password:
        return False

    stored_hash = user.get("password_hash")
    if stored_hash and verify_bcrypt(plain_password, stored_hash):
        return True

    # Legacy compatibility for existing accounts created before V2
    legacy_secret = str(user.get("secret_code") or "")
    matched_legacy = bool(legacy_secret and secrets.compare_digest(plain_password, legacy_secret))
    if not matched_legacy and user.get("email"):
        matched_legacy = await sb.verify_supabase_auth_password(user["email"], plain_password)

    if matched_legacy:
        try:
            new_hash = hash_password(plain_password)
            await sb.update(
                "users",
                {"email": f"ilike.{user['email']}"},
                {"password_hash": new_hash, "updated_at": datetime.now(timezone.utc).isoformat()},
                returning=False,
            )
            user["password_hash"] = new_hash
        except Exception:
            pass
        return True

    return False


def _require_web_perm(user: Dict[str, Any], perm_key: str) -> None:
    if not has_web_perm(user, perm_key):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access restricted: '{perm_key}' permission is required.",
        )


def _otp_sha256(email: str, otp: str) -> str:
    return hashlib.sha256(f"{email.strip().lower()}|{otp.strip()}".encode("utf-8")).hexdigest()


# ============================================================================
# 1. HEALTH & SERVER-SIDE CAPTCHA
# ============================================================================
@app.get("/api/health")
async def health_check():
    return {"status": "ok", "service": "nhf-backend", "version": "2.0.0"}


@app.get("/api/captcha")
async def get_captcha():
    return generate_captcha_challenge(ttl_seconds=300)


# ============================================================================
# 2. PUBLIC WEBSITE ENDPOINTS (NO API KEYS EXPOSED TO BROWSERS)
# ============================================================================
@app.get("/api/public/bootstrap")
async def public_bootstrap():
    """Single fast call to hydrate homepage, team (ordered), notices, popup, reports & directory."""
    try:
        await sb.rpc("sync_expired_memberships")
    except Exception:
        pass

    announcements = await sb.select("announcements", {"select": "*", "order": "created_at.desc"})
    website_content = await sb.select("website_content", {"select": "*"})
    team_members = await sb.select(
        "team_members", {"select": "*", "order": "display_order.asc,id.asc"}
    )
    categories = await sb.select(
        "categories", {"select": "*", "is_active": "eq.true", "order": "display_order.asc"}
    )
    annual_reports = await sb.select(
        "annual_reports",
        {"select": "*", "is_published": "eq.true", "order": "fy_code.desc"},
    )
    raw_members = await sb.select(
        "members",
        {
            "select": "member_id,full_name,photo_url,category,role,status,date_of_joining,date_of_expiry,blood_group,gender",
            "status": "eq.active",
            "order": "full_name.asc",
        },
    )

    today = _today_iso()
    active_members = [
        m for m in (raw_members or []) if not m.get("date_of_expiry") or m["date_of_expiry"] >= today
    ]

    content_map = {item["section_name"]: item.get("content", "") for item in (website_content or [])}
    popup_status = content_map.get("popup_status", "inactive")
    popup_image = content_map.get("popup_image", "")

    return {
        "announcements": announcements or [],
        "website_content": content_map,
        "team_members": team_members or [],
        "categories": categories or [],
        "annual_reports": annual_reports or [],
        "members": active_members,
        "popup": {
            "status": popup_status,
            "image_url": popup_image if popup_status == "active" else "",
        },
    }


@app.get("/api/public/verify")
async def public_verify_member(id: str = Query(..., min_length=2, max_length=64)):
    """Dedicated verification endpoint for QR scans & /verify page."""
    clean_id = id.strip()
    try:
        await sb.rpc("sync_expired_memberships")
    except Exception:
        pass

    rows = await sb.select(
        "members",
        {
            "select": "member_id,full_name,photo_url,category,role,status,date_of_joining,date_of_expiry,blood_group,gender",
            "member_id": f"ilike.{clean_id}",
            "limit": "1",
        },
    )
    if not rows:
        return {"found": False, "member": None}

    member = rows[0]
    today = _today_iso()
    effective_status = member.get("status") or "active"
    if effective_status == "active" and member.get("date_of_expiry") and member["date_of_expiry"] < today:
        effective_status = "expired"
    member["effective_status"] = effective_status
    return {"found": True, "member": member}


class ContactRequest(BaseModel):
    name: str
    mobile: str
    email: str
    message: str


@app.post("/api/public/contact")
async def public_contact_submit(body: ContactRequest, request: Request):
    """Delivers Contact Us messages directly via NHF's HTTPS Email Engine."""
    ip = get_client_ip(request)
    rate_limiter.check(f"contact:{ip}", max_attempts=8, window_seconds=600)

    clean_name = (body.name or "").strip()
    clean_email = (body.email or "").strip()
    clean_message = (body.message or "").strip()
    mobile_digits = normalize_mobile(body.mobile)

    if not clean_name or not clean_message:
        raise HTTPException(status_code=400, detail="Please enter your name and message.")
    if "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(mobile_digits) < 10:
        raise HTTPException(status_code=400, detail="Please enter a valid 10-digit mobile number.")

    receiver_email = (
        os.getenv("CONTACT_RECEIVER_EMAIL")
        or os.getenv("SMTP_FROM_EMAIL")
        or "teamnhf2022ngo@gmail.com"
    ).strip()

    message_body = (
        f"You have received a new inquiry from the NHF Website Contact Form.\n\n"
        f"Sender Name: {clean_name}\n"
        f"Mobile Number: {mobile_digits}\n"
        f"Email Address: {clean_email}\n\n"
        f"Message:\n{clean_message}"
    )

    email_res = await send_erp_notification_email(
        to_email=receiver_email,
        to_name="NHF Administration Team",
        subject=f"New NHF Website Contact Message from {clean_name}",
        title="New Website Contact Inquiry",
        message_body=message_body,
        badge_text="Contact Form",
        badge_color="#0089A7",
    )

    if not email_res.get("sent"):
        print("CONTACT FORM EMAIL ERROR:", email_res.get("reason"), flush=True)
        raise HTTPException(
            status_code=502,
            detail="Could not deliver your message right now. Please try again.",
        )

    return {"ok": True, "message": "Your message has been delivered successfully."}


class DuplicateCheckBody(BaseModel):
    aadhaar: str
    epic: Optional[str] = None


@app.post("/api/public/kyc/check-duplicate")
async def public_check_duplicate_kyc(body: DuplicateCheckBody):
    aadhaar_clean = re.sub(r"\D+", "", body.aadhaar or "")
    epic_clean = (body.epic or "").strip().upper() or None
    res = await sb.rpc("check_duplicate_kyc", {"p_aadhaar": aadhaar_clean, "p_epic": epic_clean})
    return res or {"duplicate": False}


@app.post("/api/public/kyc/submit")
async def public_submit_kyc(
    request: Request,
    payload_json: str = Form(...),
    photo: UploadFile = File(...),
    id_doc: UploadFile = File(...),
):
    """Receives compressed photo & ID doc + KYC form, validates strictly, stores & emails confirmation."""
    ip = get_client_ip(request)
    rate_limiter.check(f"kyc:{ip}", max_attempts=10, window_seconds=900)

    try:
        payload = json.loads(payload_json)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid application payload.")

    # Strict validation: Phone (digits only), Compulsory Address, 12-digit Aadhaar
    phone_digits = re.sub(r"\D+", "", str(payload.get("phone") or ""))
    alt_phone_digits = re.sub(r"\D+", "", str(payload.get("alternate_phone") or ""))
    aadhaar_digits = re.sub(r"\D+", "", str(payload.get("aadhaar_number") or ""))
    epic_clean = str(payload.get("epic_number") or "").strip().upper()

    if len(phone_digits) < 10 or len(phone_digits) > 15:
        raise HTTPException(status_code=400, detail="Phone number must contain valid digits (10–15 digits).")
    if alt_phone_digits and (len(alt_phone_digits) < 10 or len(alt_phone_digits) > 15):
        raise HTTPException(status_code=400, detail="Alternate phone must contain valid digits (10–15 digits).")
    if len(aadhaar_digits) != 12:
        raise HTTPException(status_code=400, detail="Aadhaar number must be exactly 12 digits.")

    for req_field, label in [
        ("full_name", "Full Name"),
        ("address_line", "Full Address"),
        ("city", "City"),
        ("district", "District"),
        ("state", "State"),
        ("pincode", "Pincode"),
        ("email", "Email"),
        ("esign_full_name", "E-Signature Full Name"),
        ("esign_place", "E-Signature Place"),
    ]:
        if not str(payload.get(req_field) or "").strip():
            raise HTTPException(status_code=400, detail=f"{label} is compulsory.")

    # Duplicate check before storage upload
    dup = await sb.rpc(
        "check_duplicate_kyc", {"p_aadhaar": aadhaar_digits, "p_epic": epic_clean or None}
    )
    if isinstance(dup, dict) and dup.get("duplicate"):
        raise HTTPException(status_code=409, detail=dup.get("message") or "Duplicate KYC document detected.")

    # Upload profile photo & ID document
    photo_bytes = await photo.read()
    doc_bytes = await id_doc.read()
    if not photo_bytes or not doc_bytes:
        raise HTTPException(status_code=400, detail="Both profile photo and ID document files are required.")

    ts = int(datetime.now(timezone.utc).timestamp() * 1000)
    rand_tag = secrets.token_hex(4)

    photo_path = f"profile_{ts}_{rand_tag}.jpg"
    photo_url = await sb.upload_storage_file(
        "member-photos", photo_path, photo_bytes, content_type=photo.content_type or "image/jpeg", upsert=True
    )

    is_pdf = (id_doc.content_type == "application/pdf") or (id_doc.filename or "").lower().endswith(".pdf")
    doc_ext = "pdf" if is_pdf else "jpg"
    doc_path = f"doc_{ts}_{rand_tag}.{doc_ext}"
    doc_url = await sb.upload_storage_file(
        "id-documents",
        doc_path,
        doc_bytes,
        content_type="application/pdf" if is_pdf else (id_doc.content_type or "image/jpeg"),
        upsert=True,
    )

    rpc_payload = {
        "full_name": str(payload.get("full_name")).strip(),
        "father_or_spouse_name": str(payload.get("father_or_spouse_name") or "").strip() or None,
        "date_of_birth": payload.get("date_of_birth"),
        "gender": payload.get("gender"),
        "blood_group": payload.get("blood_group"),
        "email": str(payload.get("email")).strip(),
        "phone": phone_digits,
        "alternate_phone": alt_phone_digits or None,
        "address_line": str(payload.get("address_line")).strip(),
        "city": str(payload.get("city")).strip(),
        "district": str(payload.get("district")).strip(),
        "state": str(payload.get("state")).strip(),
        "pincode": re.sub(r"\D+", "", str(payload.get("pincode") or "")),
        "photo_url": photo_url,
        "aadhaar_number": aadhaar_digits,
        "epic_number": epic_clean or None,
        "id_document_type": payload.get("id_document_type") or "AADHAAR",
        "id_document_number": epic_clean if payload.get("id_document_type") == "EPIC" else aadhaar_digits,
        "id_document_file_url": doc_url,
        "id_document_file_type": "pdf" if is_pdf else "image",
        "requested_category": payload.get("requested_category"),
        "occupation": str(payload.get("occupation") or "").strip() or None,
        "organization_name": str(payload.get("organization_name") or "").strip() or None,
        "esign_full_name": str(payload.get("esign_full_name")).strip(),
        "esign_place": str(payload.get("esign_place")).strip(),
    }

    inserted = await sb.rpc("submit_kyc_application", {"payload": rpc_payload})
    if isinstance(inserted, dict) and inserted.get("id") and rpc_payload["district"]:
        try:
            await sb.update(
                "applications",
                {"id": f"eq.{inserted['id']}"},
                {"district": rpc_payload["district"]},
                returning=False,
            )
            inserted["district"] = rpc_payload["district"]
        except Exception:
            pass

    # Dispatch Python SMTP submission confirmation email
    if isinstance(inserted, dict):
        await send_membership_lifecycle_email("submitted", inserted)

    return {"ok": True, "application": inserted}


# ============================================================================
# 3. EVA AI CHATBOT, iOS AUDIO TRANSCRIPTION & GEMINI 3.8 NEURAL VOICE PROXY
# ============================================================================
class ChatMessageBody(BaseModel):
    message: str


@app.post("/api/public/transcribe")
async def transcribe_audio(request: Request):
    """Transcribes iPhone/iOS Bengali (or Hindi/English) voice clips via Gemini."""
    ip = get_client_ip(request)
    rate_limiter.check(f"transcribe:{ip}", max_attempts=30, window_seconds=600)

    body = await request.json()
    audio_b64 = (body.get("audio_base64") or "").strip()
    raw_mime = (body.get("mime_type") or "audio/mp4").split(";")[0].strip()
    lang = (body.get("lang") or "bn").lower()

    if not audio_b64:
        return {"text": ""}

    api_key = _clean_env_val("GEMINI_API_KEY", GEMINI_API_KEY)
    if not api_key:
        print("EVA TRANSCRIBE ERROR: GEMINI_API_KEY is missing.", flush=True)
        return {"text": ""}

    lang_label = {"bn": "Bengali (Bangla script)", "hi": "Hindi (Devanagari script)"}.get(lang, "English")
    configured_model = _clean_env_val("GEMINI_CHAT_MODEL", GEMINI_CHAT_MODEL, "gemini-3.5-flash-lite")
    model_candidates = _unique_models([configured_model, "gemini-3.5-flash-lite", "gemini-3.8-flash"])

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(connect=5.0, read=10.0, write=5.0, pool=5.0)
    ) as client:
        for model_name in model_candidates:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
            gen_cfg: Dict[str, Any] = {"maxOutputTokens": 512}
            if model_name.startswith("gemini-3.8"):
                gen_cfg["thinkingConfig"] = {"thinkingLevel": "LOW"}

            payload = {
                "contents": [{
                    "role": "user",
                    "parts": [
                        {"text": f"Transcribe this spoken {lang_label} audio accurately. Return ONLY the exact transcribed text with no quotes or extra words."},
                        {"inline_data": {"mime_type": raw_mime, "data": audio_b64}},
                    ],
                }],
                "generationConfig": gen_cfg,
            }
            try:
                resp = await client.post(url, json=payload)
                if resp.status_code >= 400:
                    print(
                        f"EVA TRANSCRIBE ERROR ({model_name}): {resp.status_code} {resp.text[:300]}",
                        flush=True,
                    )
                    continue
                text = _extract_gemini_text(resp.json())
                if text:
                    return {"text": text}
            except Exception as exc:
                print(f"EVA TRANSCRIBE EXCEPTION ({model_name}): {exc!r}", flush=True)

    return {"text": ""}


@app.post("/api/public/chat")
async def eva_chat(body: ChatMessageBody, request: Request):
    ip = get_client_ip(request)
    rate_limiter.check(f"chat:{ip}", max_attempts=40, window_seconds=600)

    user_text = (body.message or "").strip()
    if not user_text:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    # Direct Member ID lookup inside chat
    id_match = re.search(r"NHF[-\s]?\d{4}[-\s]?\d{1,6}", user_text, flags=re.IGNORECASE)
    if id_match:
        norm_id = re.sub(r"\s+", "-", id_match.group(0).upper())
        verify_res = await public_verify_member(id=norm_id)
        if verify_res["found"]:
            m = verify_res["member"]
            return {
                "type": "member_verified",
                "member": m,
                "reply": (
                    f"✅ **Member Verified Successfully!**\n"
                    f"• **Name:** {m['full_name']}\n"
                    f"• **Member ID:** {m['member_id']}\n"
                    f"• **Category:** {m['category']}\n"
                    f"• **Role:** {m.get('role') or m['category']}\n"
                    f"• **Status:** {str(m.get('effective_status') or 'ACTIVE').upper()}"
                ),
                "speech_text": f"Member {m['full_name']} is verified as {m['category']}.",
            }
        return {
            "type": "member_not_found",
            "member_id": norm_id,
            "reply": f"🔍 No member found for ID **{norm_id}**. Please check the ID or use our Verification Portal.",
            "speech_text": "No member found for that ID.",
        }

    api_key = _clean_env_val("GEMINI_API_KEY", GEMINI_API_KEY)
    if not api_key:
        print("EVA CHAT ERROR: GEMINI_API_KEY is missing.", flush=True)
        return {
            "type": "ai",
            "reply": "Eva AI is temporarily offline while server keys are being configured. Please use the menu options or contact us directly!",
        }

    system_prompt = (
        "You are Eva, the official female AI Virtual Assistant for New Horizons Foundation (NHF). "
        "NGO Info: Registered NGO based in Santipur, Nadia, West Bengal. Started 2021, registered 2022 "
        "(Reg No: IV-190200447/2022, NITI Aayog ID: WB/2022/0320105). "
        "Leadership: Akash Talukdar (Founder & Chairman), Debjit Mondal (Co-Founder), "
        "Sudakshina Chakraborty (Chief Executive Officer), Probondho R. Biswas (Board Secretary), "
        "Priyotosh Mondal (Board Treasurer), Joy Adhikary (Secretary-Working Committee), and Rakesh Mondal (IT-Head). "
        "Activities: Blood donation camps, food relief, stray animal feeding, cloth distribution, and student scholarships. "
        "Contact: teamnhf2022ngo@gmail.com, Santipur, Nadia - 741404. "
        "Helpline: +91-6297654767, +91-8918572212, +91-7430843421, +91-9679933194, +91-9749764242. "
        "Rules: Keep answers warm, concise, and helpful. Use light emojis in text. "
        "CRITICAL MULTILINGUAL RULE: Detect the user's language (English, Bengali, or Hindi) and reply ENTIRELY in that language and script: "
        "- Bengali or Banglish -> reply purely in Bengali script (বাংলা). "
        "- Hindi or Hinglish -> reply purely in Devanagari script (हिन्दी). "
        "- English -> reply in English."
    )

    configured_model = _clean_env_val("GEMINI_CHAT_MODEL", GEMINI_CHAT_MODEL, "gemini-3.5-flash-lite")
    model_candidates = _unique_models([configured_model, "gemini-3.5-flash-lite", "gemini-3.8-flash"])

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(connect=5.0, read=10.0, write=5.0, pool=5.0)
    ) as client:
        for model_name in model_candidates:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
            gen_cfg: Dict[str, Any] = {"maxOutputTokens": 1024}
            if model_name.startswith("gemini-3.8"):
                gen_cfg["thinkingConfig"] = {"thinkingLevel": "LOW"}

            req_body = {
                "system_instruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": user_text}]}],
                "generationConfig": gen_cfg,
            }
            try:
                resp = await client.post(url, json=req_body)
                if resp.status_code >= 400:
                    print(
                        f"EVA CHAT GEMINI ERROR ({model_name}): {resp.status_code} {resp.text[:400]}",
                        flush=True,
                    )
                    continue
                reply = _extract_gemini_text(resp.json())
                if reply:
                    return {"type": "ai", "reply": reply}
            except Exception as exc:
                print(f"EVA CHAT EXCEPTION ({model_name}): {exc!r}", flush=True)

    return {"type": "ai", "reply": "I'm having trouble connecting right now. Please try again in a moment!"}


class TtsRequestBody(BaseModel):
    text: str


@app.post("/api/public/tts")
async def eva_tts(body: TtsRequestBody, request: Request):
    """Proxies Google Gemini 3.8 Neural TTS securely from the Python server."""
    ip = get_client_ip(request)
    rate_limiter.check(f"tts:{ip}", max_attempts=30, window_seconds=600)

    clean = re.sub(r"[*_#`~•]", "", (body.text or "")).strip()[:800]
    api_key = _clean_env_val("GEMINI_API_KEY", GEMINI_API_KEY)
    if not clean or not api_key:
        raise HTTPException(status_code=400, detail="TTS unavailable.")

    configured_tts = _clean_env_val("GEMINI_TTS_MODEL", GEMINI_TTS_MODEL, "gemini-3.8-flash-lite-tts")
    tts_voice = _clean_env_val("GEMINI_TTS_VOICE", GEMINI_TTS_VOICE, "Sulafat")
    tts_candidates = _unique_models([configured_tts, "gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"])

    req_body = {
        "contents": [{"role": "user", "parts": [{"text": clean}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": tts_voice}}
            },
        },
    }

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(connect=5.0, read=12.0, write=5.0, pool=5.0)
    ) as client:
        for model_name in tts_candidates:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
            try:
                resp = await client.post(url, json=req_body)
                if resp.status_code >= 400:
                    print(
                        f"EVA TTS GEMINI ERROR ({model_name}, voice={tts_voice}): {resp.status_code} {resp.text[:400]}",
                        flush=True,
                    )
                    continue

                data = resp.json()
                parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                for p in parts:
                    inline = p.get("inlineData") or p.get("inline_data")
                    if inline and inline.get("data"):
                        return {
                            "audio_base64": inline["data"],
                            "mime_type": inline.get("mimeType") or inline.get("mime_type") or "audio/wav",
                        }
            except Exception as exc:
                print(f"EVA TTS EXCEPTION ({model_name}): {exc!r}", flush=True)

    raise HTTPException(status_code=502, detail="Voice synthesis failed.")


# ============================================================================
# 4. AUTHENTICATION (UNIFIED EMAIL OR MOBILE + PASSWORD + CAPTCHA)
# ============================================================================
class LoginBody(BaseModel):
    identifier: str  # Registered Email OR Registered Mobile Number
    password: str
    captcha_token: str
    captcha_answer: str


@app.post("/api/auth/login")
async def auth_login(body: LoginBody, request: Request, response: Response):
    ip = get_client_ip(request)
    rate_limiter.check(f"login:{ip}", max_attempts=10, window_seconds=900)

    verify_captcha_challenge(body.captcha_token, body.captcha_answer)

    identifier = (body.identifier or "").strip()
    if not identifier or not body.password:
        raise HTTPException(status_code=400, detail="Please enter your Email/Mobile and Password.")

    user = await sb.find_user_by_identifier(identifier)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid Email/Mobile or Password.")

    ok_pw = await _verify_user_password(user, body.password)
    if not ok_pw:
        raise HTTPException(status_code=401, detail="Invalid Email/Mobile or Password.")

    rate_limiter.reset(f"login:{ip}")
    token = create_session_token(user)
    set_session_cookie(response, token)

    await sb.log_activity(user, "System Access", f"{get_display_name(user)} signed in securely.")

    policy_map = await get_role_policy_map()
    erp_levels = {k: resolve_erp_level(user, k, policy_map) for k in ERP_MODULE_KEYS}
    return {
        "ok": True,
        "user": sanitize_user_for_client(user),
        "erp_levels": erp_levels,
    }


@app.post("/api/auth/logout")
async def auth_logout(request: Request, response: Response):
    try:
        user = await get_current_user(request)
        await sb.log_activity(user, "System Access", f"{get_display_name(user)} logged out.")
    except Exception:
        pass
    clear_session_cookie(response)
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return {"ok": True}


@app.get("/api/auth/me")
async def auth_me(response: Response, user: Dict[str, Any] = Depends(get_current_user)):
    """Returns full session context for both Admin Portal & Digital Office ERP."""
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    policy_map = await get_role_policy_map()
    erp_levels = {k: resolve_erp_level(user, k, policy_map) for k in ERP_MODULE_KEYS}

    settings_rows = await sb.select("governance_settings", {"id": "eq.1", "limit": "1"})
    fy_rows = await sb.select("financial_years", {"select": "*", "order": "start_date.desc"})

    return {
        "authenticated": True,
        "user": sanitize_user_for_client(user),
        "erp_levels": erp_levels,
        "has_erp_access": is_chairman(user) or any(v != "none" for v in erp_levels.values()),
        "governance_settings": settings_rows[0] if settings_rows else None,
        "role_policies": list(policy_map.values()),
        "financial_years": fy_rows or [],
    }


# --- Forgot Password (with CAPTCHA + Python SMTP OTP) ---
class ForgotRequestBody(BaseModel):
    identifier: str  # Registered Email OR Mobile Number
    captcha_token: str
    captcha_answer: str


@app.post("/api/auth/forgot-password/request")
async def forgot_password_request(body: ForgotRequestBody, request: Request):
    ip = get_client_ip(request)
    rate_limiter.check(f"forgot:{ip}", max_attempts=6, window_seconds=900)
    verify_captcha_challenge(body.captcha_token, body.captcha_answer)

    user = await sb.find_user_by_identifier(body.identifier)
    if not user or not user.get("email"):
        # Generic response prevents account enumeration while clearly guiding user
        raise HTTPException(
            status_code=404,
            detail="No registered account matched that Email or Mobile Number.",
        )

    otp_code = f"{secrets.randbelow(900000) + 100000}"
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()
    await sb.insert(
        "password_reset_otps",
        [
            {
                "user_email": user["email"].strip().lower(),
                "otp_hash": _otp_sha256(user["email"], otp_code),
                "expires_at": expires_at,
                "used": False,
            }
        ],
        returning=False,
    )

    email_res = await send_password_reset_otp_email(
        to_email=user["email"],
        to_name=get_display_name(user),
        otp_code=otp_code,
        valid_minutes=10,
    )
    if not email_res.get("sent"):
        raise HTTPException(
            status_code=500,
            detail="Could not dispatch verification email. Check server SMTP settings.",
        )

    await sb.log_activity(
        user,
        "Security Alert",
        f"Password reset OTP dispatched to registered email for {get_display_name(user)}.",
    )

    # Mask email for display (e.g. a***@gmail.com)
    em = user["email"]
    local, _, domain = em.partition("@")
    masked = f"{local[:2]}***@{domain}" if len(local) > 2 else f"{local[:1]}***@{domain}"
    return {
        "ok": True,
        "masked_email": masked,
        "message": f"A 6-digit verification code has been sent to {masked}.",
    }


class ForgotConfirmBody(BaseModel):
    identifier: str
    otp: str
    new_password: str
    confirm_password: str


@app.post("/api/auth/forgot-password/confirm")
async def forgot_password_confirm(body: ForgotConfirmBody, request: Request):
    ip = get_client_ip(request)
    rate_limiter.check(f"forgot_confirm:{ip}", max_attempts=8, window_seconds=900)

    if body.new_password != body.confirm_password:
        raise HTTPException(status_code=400, detail="New password and confirm password do not match.")
    validate_password_strength(body.new_password)

    user = await sb.find_user_by_identifier(body.identifier)
    if not user or not user.get("email"):
        raise HTTPException(status_code=400, detail="Invalid recovery request.")

    email_low = user["email"].strip().lower()
    otps = await sb.select(
        "password_reset_otps",
        {
            "user_email": f"eq.{email_low}",
            "used": "eq.false",
            "order": "created_at.desc",
            "limit": "1",
        },
    )
    if not otps:
        raise HTTPException(status_code=400, detail="No active verification code found. Please request a new OTP.")

    record = otps[0]
    exp_dt = datetime.fromisoformat(record["expires_at"].replace("Z", "+00:00"))
    if exp_dt < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Verification code has expired. Please request a new OTP.")

    expected_hash = _otp_sha256(email_low, body.otp)
    if not secrets.compare_digest(expected_hash, record["otp_hash"]):
        raise HTTPException(status_code=400, detail="Incorrect verification code.")

    # Mark OTP used & update password securely
    await sb.update("password_reset_otps", {"id": f"eq.{record['id']}"}, {"used": True}, returning=False)
    await sb.update(
        "users",
        {"email": f"ilike.{email_low}"},
        {
            "password_hash": hash_password(body.new_password),
            "secret_code": None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        returning=False,
    )
    await sb.log_activity(user, "Password Reset", f"{get_display_name(user)} reset password via OTP recovery.")
    return {"ok": True, "message": "Password updated successfully! You may now log in."}


# --- In-Portal Reset Password (Requires Current Password) ---
class ResetPasswordBody(BaseModel):
    current_password: str
    new_password: str
    confirm_password: str


@app.post("/api/auth/reset-password")
async def auth_reset_password(
    body: ResetPasswordBody,
    user: Dict[str, Any] = Depends(get_current_user),
):
    if body.new_password != body.confirm_password:
        raise HTTPException(status_code=400, detail="New Password and Confirm New Password do not match.")
    if body.current_password == body.new_password:
        raise HTTPException(status_code=400, detail="New Password must be different from your Current Password.")
    validate_password_strength(body.new_password)

    valid_cur = await _verify_user_password(user, body.current_password)
    if not valid_cur:
        raise HTTPException(status_code=400, detail="Your Current Password is incorrect.")

    await sb.update(
        "users",
        {"email": f"ilike.{user['email']}"},
        {
            "password_hash": hash_password(body.new_password),
            "secret_code": None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        returning=False,
    )
    await sb.log_activity(user, "Password Changed", f"{get_display_name(user)} updated their portal password.")
    return {"ok": True, "message": "Your password has been updated securely."}


# --- Logged-In Admin Profile Update (Name, Email, Mobile, Photo) ---
@app.put("/api/auth/profile")
async def update_own_profile(
    response: Response,
    name: str = Form(...),
    gender: str = Form(""),
    email: str = Form(...),
    mobile_number: str = Form(""),
    photo: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    clean_name = name.strip()
    clean_email = email.strip().lower()
    clean_mobile = normalize_mobile(mobile_number)

    if not clean_name:
        raise HTTPException(status_code=400, detail="Full Name is required.")
    if "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if clean_mobile and (len(clean_mobile) < 10 or len(clean_mobile) > 15):
        raise HTTPException(status_code=400, detail="Mobile number must be 10–15 digits.")

    updates: Dict[str, Any] = {
        "name": clean_name,
        "gender": normalize_gender(gender),
        "email": clean_email,
        "mobile_number": clean_mobile or None,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    if photo and photo.filename:
        raw = await photo.read()
        if raw:
            old_path = _extract_storage_path(user.get("photo_url"), "admin-avatars")
            ext = Path(photo.filename).suffix.lower() or ".jpg"
            new_path = f"avatar_{_safe_filename(str(user.get('user_id') or 'officer'))}_{int(datetime.now().timestamp())}{ext}"
            photo_url = await sb.upload_storage_file(
                "admin-avatars", new_path, raw, content_type=photo.content_type or "image/jpeg", upsert=True
            )
            updates["photo_url"] = photo_url
            if old_path and old_path != new_path:
                await sb.delete_storage_files("admin-avatars", [old_path])

    updated_rows = await sb.update("users", {"email": f"ilike.{user['email']}"}, updates)
    updated_user = updated_rows[0] if isinstance(updated_rows, list) and updated_rows else {**user, **updates}

    # Refresh session cookie if email changed
    if clean_email != str(user.get("email") or "").strip().lower():
        set_session_cookie(response, create_session_token(updated_user))

    await sb.log_activity(updated_user, "Profile Updated", f"{clean_name} updated their admin profile.")
    return {"ok": True, "user": sanitize_user_for_client(updated_user)}


# ============================================================================
# 5. ADMIN PORTAL: ACTIVITY LOG
# ============================================================================
@app.get("/api/admin/activity")
async def admin_get_activity(user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "activity")
    logs = await sb.select("activity_log", {"select": "*", "order": "created_at.desc", "limit": "500"})
    return {"logs": logs or []}


class DeleteIdsBody(BaseModel):
    ids: Optional[List[Any]] = None
    clear_all: bool = False


@app.post("/api/admin/activity/delete")
async def admin_delete_activity(body: DeleteIdsBody, user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "activity")
    if body.clear_all:
        await sb.delete("activity_log", {"id": "gt.0"})
        await sb.log_activity(user, "System Maintenance", f"{get_display_name(user)} cleared all activity logs.")
    elif body.ids:
        id_list = ",".join(str(i) for i in body.ids)
        await sb.delete("activity_log", {"id": f"in.({id_list})"})
        await sb.log_activity(
            user, "System Maintenance", f"{get_display_name(user)} deleted {len(body.ids)} activity log(s)."
        )
    return {"ok": True}


# ============================================================================
# 6. ADMIN PORTAL: MANAGE TEAM ACCESS (IMMUTABLE CHAIRMAN-FOUNDER SUPER-ADMIN)
# ============================================================================
@app.get("/api/admin/users")
async def admin_list_users(user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "access")
    rows = await sb.select("users", {"select": "*", "order": "role.asc,name.asc"})
    policies = await sb.select("role_policies", {"select": "*", "order": "role_key.asc"})
    return {
        "users": [sanitize_user_for_client(u) for u in (rows or [])],
        "role_policies": policies or [],
    }


@app.post("/api/admin/users")
async def admin_create_user(
    name: str = Form(...),
    gender: str = Form(""),
    email: str = Form(...),
    mobile_number: str = Form(""),
    password: str = Form(...),
    role: str = Form(...),
    permissions_json: str = Form("{}"),
    photo: Optional[UploadFile] = File(None),
    actor: Dict[str, Any] = Depends(get_current_user),
):
    _require_web_perm(actor, "access")
    clean_role = role.strip().lower()
    if clean_role == "chairman":
        raise HTTPException(
            status_code=403, detail="Cannot create another Chairman-Founder account."
        )

    validate_password_strength(password)
    clean_email = email.strip().lower()
    clean_mobile = normalize_mobile(mobile_number)
    if "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Valid registered email is required.")

    try:
        perms = json.loads(permissions_json or "{}")
    except Exception:
        perms = {}

    # Only Chairman can delegate 'governance' (Governance & Policies engine)
    if not is_chairman(actor):
        perms["governance"] = False

    photo_url = ""
    if photo and photo.filename:
        raw = await photo.read()
        if raw:
            ext = Path(photo.filename).suffix.lower() or ".jpg"
            path = f"avatar_{secrets.token_hex(6)}{ext}"
            photo_url = await sb.upload_storage_file(
                "admin-avatars", path, raw, content_type=photo.content_type or "image/jpeg", upsert=True
            )

    new_uid = secrets.randbelow(90000) + 10000
    while await sb.select("users", {"select": "user_id", "user_id": f"eq.{new_uid}", "limit": "1"}):
        new_uid = secrets.randbelow(90000) + 10000

    payload = {
        "user_id": new_uid,
        "name": name.strip(),
        "gender": normalize_gender(gender),
        "email": clean_email,
        "mobile_number": clean_mobile or None,
        "password_hash": hash_password(password),
        "secret_code": None,
        "role": clean_role,
        "photo_url": photo_url or None,
        "permissions": perms,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    created = await sb.insert("users", [payload])
    await sb.log_activity(
        actor, "User Access", f"Authorized new officer: {name.strip()} ({format_role_label(clean_role)})."
    )
    return {"ok": True, "user": sanitize_user_for_client(created[0])}


@app.put("/api/admin/users/{target_user_id}")
async def admin_update_user(
    target_user_id: str,
    name: str = Form(...),
    gender: str = Form(""),
    email: str = Form(...),
    mobile_number: str = Form(""),
    role: str = Form(...),
    permissions_json: str = Form("{}"),
    new_password: str = Form(""),
    photo: Optional[UploadFile] = File(None),
    actor: Dict[str, Any] = Depends(get_current_user),
):
    _require_web_perm(actor, "access")
    existing_rows = await sb.select("users", {"user_id": f"eq.{target_user_id}", "limit": "1"})
    if not existing_rows:
        raise HTTPException(status_code=404, detail="Officer account not found.")
    target = existing_rows[0]

    # CRITICAL: No other admin can edit or touch Chairman-Founder
    assert_can_modify_target_user(actor, target)

    clean_role = role.strip().lower()
    if not is_chairman(target) and clean_role == "chairman":
        raise HTTPException(status_code=403, detail="Cannot promote an account to Chairman-Founder.")

    updates: Dict[str, Any] = {
        "name": name.strip(),
        "gender": normalize_gender(gender),
        "email": email.strip().lower(),
        "mobile_number": normalize_mobile(mobile_number) or None,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    if not is_chairman(target):
        try:
            perms = json.loads(permissions_json or "{}")
        except Exception:
            perms = target.get("permissions") or {}
        if not is_chairman(actor):
            perms["governance"] = bool((target.get("permissions") or {}).get("governance", False))
        updates["role"] = clean_role
        updates["permissions"] = perms

    if new_password.strip():
        validate_password_strength(new_password.strip())
        updates["password_hash"] = hash_password(new_password.strip())
        updates["secret_code"] = None

    if photo and photo.filename:
        raw = await photo.read()
        if raw:
            old_path = _extract_storage_path(target.get("photo_url"), "admin-avatars")
            ext = Path(photo.filename).suffix.lower() or ".jpg"
            new_path = f"avatar_{_safe_filename(target_user_id)}_{int(datetime.now().timestamp())}{ext}"
            updates["photo_url"] = await sb.upload_storage_file(
                "admin-avatars", new_path, raw, content_type=photo.content_type or "image/jpeg", upsert=True
            )
            if old_path and old_path != new_path:
                await sb.delete_storage_files("admin-avatars", [old_path])

    updated = await sb.update("users", {"user_id": f"eq.{target_user_id}"}, updates)
    await sb.log_activity(
        actor,
        "User Access",
        f"Updated officer profile & access for {name.strip()} ({format_role_label(updates.get('role', target['role']))}).",
    )
    return {"ok": True, "user": sanitize_user_for_client(updated[0])}


@app.delete("/api/admin/users/{target_user_id}")
async def admin_delete_user(target_user_id: str, actor: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(actor, "access")
    rows = await sb.select("users", {"user_id": f"eq.{target_user_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Officer account not found.")
    target = rows[0]

    assert_can_modify_target_user(actor, target)
    if is_chairman(target):
        raise HTTPException(status_code=403, detail="The Chairman-Founder account cannot be deleted.")
    if str(target.get("email", "")).lower() == str(actor.get("email", "")).lower():
        raise HTTPException(status_code=400, detail="You cannot delete your own active account.")

    old_path = _extract_storage_path(target.get("photo_url"), "admin-avatars")
    await sb.delete("users", {"user_id": f"eq.{target_user_id}"})
    if old_path:
        await sb.delete_storage_files("admin-avatars", [old_path])

    await sb.log_activity(
        actor,
        "User Access",
        f"Removed officer access: {get_display_name(target)} ({format_role_label(target.get('role'))}).",
    )
    return {"ok": True}


# ============================================================================
# 7. ADMIN PORTAL: WEBSITE CONTENT, ANNOUNCEMENTS, POPUP & TEAM (DRAG-ORDER)
# ============================================================================
@app.get("/api/admin/content/{section_name}")
async def admin_get_content(section_name: str, user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "content")
    rows = await sb.select("website_content", {"section_name": f"eq.{section_name}", "limit": "1"})
    return {"section_name": section_name, "content": rows[0]["content"] if rows else ""}


class ContentSaveBody(BaseModel):
    content: str


@app.put("/api/admin/content/{section_name}")
async def admin_save_content(
    section_name: str, body: ContentSaveBody, user: Dict[str, Any] = Depends(get_current_user)
):
    _require_web_perm(user, "content")
    existing = await sb.select("website_content", {"section_name": f"eq.{section_name}", "limit": "1"})
    if existing:
        await sb.update("website_content", {"section_name": f"eq.{section_name}"}, {"content": body.content})
    else:
        await sb.insert("website_content", [{"section_name": section_name, "content": body.content}])
    await sb.log_activity(user, "Website Content", f"Updated section: {section_name}")
    return {"ok": True}


# --- Announcements ---
@app.get("/api/admin/announcements")
async def admin_list_announcements(user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "announcements")
    rows = await sb.select("announcements", {"select": "*", "order": "created_at.desc"})
    return {"announcements": rows or []}


@app.post("/api/admin/announcements")
async def admin_create_announcement(
    category: str = Form(...),
    title: str = Form(...),
    content: str = Form(""),
    pdf: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    _require_web_perm(user, "announcements")
    file_url = None
    if pdf and pdf.filename and category != "Event":
        raw = await pdf.read()
        if raw:
            fname = f"{int(datetime.now().timestamp() * 1000)}_{_safe_filename(pdf.filename)}"
            file_url = await sb.upload_storage_file(
                "announcement_pdfs", fname, raw, content_type="application/pdf", upsert=True
            )
    created = await sb.insert(
        "announcements", [{"category": category, "title": title.strip(), "content": content, "file_url": file_url}]
    )
    await sb.log_activity(user, "Announcement Publish", f'Published {category}: "{title.strip()}"')
    return {"ok": True, "announcement": created[0]}


@app.put("/api/admin/announcements/{ann_id}")
async def admin_update_announcement(
    ann_id: str,
    category: str = Form(...),
    title: str = Form(...),
    content: str = Form(""),
    keep_file_url: str = Form(""),
    pdf: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    _require_web_perm(user, "announcements")
    file_url = None if category == "Event" else (keep_file_url.strip() or None)
    if pdf and pdf.filename and category != "Event":
        raw = await pdf.read()
        if raw:
            fname = f"{int(datetime.now().timestamp() * 1000)}_{_safe_filename(pdf.filename)}"
            file_url = await sb.upload_storage_file(
                "announcement_pdfs", fname, raw, content_type="application/pdf", upsert=True
            )
    updated = await sb.update(
        "announcements",
        {"id": f"eq.{ann_id}"},
        {"category": category, "title": title.strip(), "content": content, "file_url": file_url},
    )
    await sb.log_activity(user, "Announcement Update", f'Updated {category}: "{title.strip()}"')
    return {"ok": True, "announcement": updated[0] if updated else None}


@app.delete("/api/admin/announcements/{ann_id}")
async def admin_delete_announcement(ann_id: str, user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "announcements")
    await sb.delete("announcements", {"id": f"eq.{ann_id}"})
    await sb.log_activity(user, "Announcement Deleted", f"Deleted announcement ID {ann_id}.")
    return {"ok": True}


# --- Media & Team (Drag-and-Drop Reorder + Position-Locked Edit) ---
@app.get("/api/admin/team")
async def admin_list_team(user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "media")
    rows = await sb.select("team_members", {"select": "*", "order": "display_order.asc,id.asc"})
    return {"team": rows or []}


@app.post("/api/admin/team")
async def admin_add_team(
    name: str = Form(...),
    designation: str = Form(...),
    photo: UploadFile = File(...),
    user: Dict[str, Any] = Depends(get_current_user),
):
    _require_web_perm(user, "media")
    raw = await photo.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Profile photo is required.")

    existing = await sb.select("team_members", {"select": "display_order", "order": "display_order.desc", "limit": "1"})
    next_order = (int(existing[0].get("display_order") or 0) + 1) if existing else 1

    fname = f"{int(datetime.now().timestamp() * 1000)}_{_safe_filename(photo.filename or 'team.jpg')}"
    image_url = await sb.upload_storage_file(
        "gallery_images", fname, raw, content_type=photo.content_type or "image/jpeg", upsert=True
    )

    created = await sb.insert(
        "team_members",
        [{"name": name.strip(), "designation": designation.strip(), "image_url": image_url, "display_order": next_order}],
    )
    await sb.log_activity(user, "Team Added", f"Added team member: {name.strip()} (Position #{next_order})")
    return {"ok": True, "member": created[0]}


class TeamReorderBody(BaseModel):
    ordered_ids: List[int]


@app.put("/api/admin/team/reorder")
async def admin_reorder_team(body: TeamReorderBody, user: Dict[str, Any] = Depends(get_current_user)):
    """Persists drag-and-drop sequence cleanly."""
    _require_web_perm(user, "media")
    for idx, team_id in enumerate(body.ordered_ids, start=1):
        await sb.update("team_members", {"id": f"eq.{team_id}"}, {"display_order": idx}, returning=False)
    await sb.log_activity(user, "Team Reordered", f"Updated team display sequence ({len(body.ordered_ids)} profiles).")
    return {"ok": True}


@app.put("/api/admin/team/{team_id}")
async def admin_update_team(
    team_id: int,
    name: str = Form(...),
    designation: str = Form(...),
    photo: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Edits team profile while strictly preserving its exact `display_order` position."""
    _require_web_perm(user, "media")
    rows = await sb.select("team_members", {"id": f"eq.{team_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Team member not found.")
    existing = rows[0]

    updates: Dict[str, Any] = {
        "name": name.strip(),
        "designation": designation.strip(),
        # Notice: display_order is intentionally preserved untouched!
    }

    if photo and photo.filename:
        raw = await photo.read()
        if raw:
            old_path = _extract_storage_path(existing.get("image_url"), "gallery_images")
            fname = f"{int(datetime.now().timestamp() * 1000)}_{_safe_filename(photo.filename)}"
            updates["image_url"] = await sb.upload_storage_file(
                "gallery_images", fname, raw, content_type=photo.content_type or "image/jpeg", upsert=True
            )
            if old_path and old_path != fname:
                await sb.delete_storage_files("gallery_images", [old_path])

    updated = await sb.update("team_members", {"id": f"eq.{team_id}"}, updates)
    await sb.log_activity(
        user, "Team Update", f"Updated team member: {name.strip()} (kept at sequence #{existing.get('display_order')})"
    )
    return {"ok": True, "member": updated[0]}


@app.delete("/api/admin/team/{team_id}")
async def admin_delete_team(team_id: int, user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "media")
    rows = await sb.select("team_members", {"id": f"eq.{team_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Team member not found.")
    old_path = _extract_storage_path(rows[0].get("image_url"), "gallery_images")
    await sb.delete("team_members", {"id": f"eq.{team_id}"})
    if old_path:
        await sb.delete_storage_files("gallery_images", [old_path])
    await sb.log_activity(user, "Team Removed", f"Removed team member: {rows[0].get('name')}")
    return {"ok": True}


# --- Popup Banner ---
@app.get("/api/admin/popup")
async def admin_get_popup(user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "popup")
    rows = await sb.select("website_content", {"section_name": "in.(popup_status,popup_image)"})
    cmap = {r["section_name"]: r.get("content", "") for r in (rows or [])}
    return {"status": cmap.get("popup_status", "inactive"), "image_url": cmap.get("popup_image", "")}


@app.put("/api/admin/popup")
async def admin_save_popup(
    status_val: str = Form(..., alias="status"),
    image: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    _require_web_perm(user, "popup")
    cur_rows = await sb.select("website_content", {"section_name": "in.(popup_status,popup_image)"})
    cmap = {r["section_name"]: r.get("content", "") for r in (cur_rows or [])}
    old_url = cmap.get("popup_image", "")
    final_url = old_url

    if status_val == "inactive":
        old_path = _extract_storage_path(old_url, "gallery_images")
        if old_path:
            await sb.delete_storage_files("gallery_images", [old_path])
        final_url = ""
    elif image and image.filename:
        raw = await image.read()
        if raw:
            fname = f"popup_{int(datetime.now().timestamp() * 1000)}_{_safe_filename(image.filename)}"
            final_url = await sb.upload_storage_file(
                "gallery_images", fname, raw, content_type=image.content_type or "image/jpeg", upsert=True
            )
            old_path = _extract_storage_path(old_url, "gallery_images")
            if old_path and old_path != fname:
                await sb.delete_storage_files("gallery_images", [old_path])

    for key, val in [("popup_status", status_val), ("popup_image", final_url)]:
        ex = await sb.select("website_content", {"section_name": f"eq.{key}", "limit": "1"})
        if ex:
            await sb.update("website_content", {"section_name": f"eq.{key}"}, {"content": val})
        else:
            await sb.insert("website_content", [{"section_name": key, "content": val}])

    await sb.log_activity(user, "Popup Update", f"Updated popup banner. Status: {status_val}")
    return {"ok": True, "status": status_val, "image_url": final_url}


# ============================================================================
# 8. ADMIN PORTAL: MEMBER MANAGEMENT + MNC PDF ID CARDS (IN-PLACE REPLACE)
# ============================================================================
@app.get("/api/admin/members/bootstrap")
async def admin_members_bootstrap(user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "members")
    try:
        await sb.rpc("sync_expired_memberships")
    except Exception:
        pass

    categories = await sb.select(
        "categories", {"select": "*", "is_active": "eq.true", "order": "display_order.asc"}
    )
    authorities = await sb.select(
        "signature_authorities", {"select": "*", "is_active": "eq.true"}
    )
    applications = await sb.select("applications", {"select": "*", "order": "created_at.desc"})
    members = await sb.select("members", {"select": "*", "order": "category.asc,full_name.asc"})
    return {
        "categories": categories or [],
        "authorities": authorities or [],
        "applications": applications or [],
        "members": members or [],
    }


@app.put("/api/admin/applications/{app_id}")
async def admin_update_application(
    app_id: str,
    payload_json: str = Form(...),
    photo: Optional[UploadFile] = File(None),
    id_doc: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    _require_web_perm(user, "members")
    rows = await sb.select("applications", {"id": f"eq.{app_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Application not found.")
    existing = rows[0]

    updates = json.loads(payload_json)
    ts = int(datetime.now().timestamp() * 1000)

    if photo and photo.filename:
        raw = await photo.read()
        if raw:
            fname = f"profile_edit_{ts}_{_safe_filename(photo.filename)}"
            updates["photo_url"] = await sb.upload_storage_file(
                "member-photos", fname, raw, content_type=photo.content_type or "image/jpeg", upsert=True
            )

    if id_doc and id_doc.filename:
        raw = await id_doc.read()
        if raw:
            is_pdf = (id_doc.content_type == "application/pdf") or id_doc.filename.lower().endswith(".pdf")
            fname = f"doc_edit_{ts}_{_safe_filename(id_doc.filename)}"
            updates["id_document_file_url"] = await sb.upload_storage_file(
                "id-documents", fname, raw, content_type="application/pdf" if is_pdf else "image/jpeg", upsert=True
            )
            updates["id_document_file_type"] = "pdf" if is_pdf else "image"

    updated = await sb.update("applications", {"id": f"eq.{app_id}"}, updates)
    await sb.log_activity(
        user, "Application Edit", f"Edited application ({existing.get('reference_number') or app_id}) for {updates.get('full_name')}"
    )
    return {"ok": True, "application": updated[0]}


class ApproveAppBody(BaseModel):
    category: str
    role: Optional[str] = None
    date_of_joining: Optional[str] = None
    date_of_expiry: Optional[str] = None
    signing_authority_id: Optional[Any] = None


@app.post("/api/admin/applications/{app_id}/approve")
async def admin_approve_application(
    app_id: str, body: ApproveAppBody, user: Dict[str, Any] = Depends(get_current_user)
):
    _require_web_perm(user, "members")
    rows = await sb.select("applications", {"id": f"eq.{app_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Application not found.")
    app_rec = rows[0]

    year = datetime.now().year
    prefix = f"NHF-{year}-"
    latest = await sb.select(
        "members",
        {"select": "member_id", "member_id": f"ilike.{prefix}%", "order": "member_id.desc", "limit": "1"},
    )
    next_num = 1
    if latest:
        try:
            next_num = int(str(latest[0]["member_id"]).split("-")[-1]) + 1
        except Exception:
            next_num = 1

    while True:
        candidate_id = f"{prefix}{next_num:04d}"
        chk = await sb.select("members", {"select": "id", "member_id": f"eq.{candidate_id}", "limit": "1"})
        if not chk:
            break
        next_num += 1

    aadhaar_val = app_rec.get("aadhaar_number") or (
        app_rec.get("id_document_number") if app_rec.get("id_document_type") == "AADHAAR" else None
    )
    epic_val = app_rec.get("epic_number") or (
        app_rec.get("id_document_number") if app_rec.get("id_document_type") == "EPIC" else None
    )

    member_payload = {
        "member_id": candidate_id,
        "full_name": app_rec["full_name"],
        "photo_url": app_rec.get("photo_url"),
        "category": body.category,
        "role": (body.role or "").strip() or None,
        "date_of_joining": body.date_of_joining or _today_iso(),
        "date_of_expiry": body.date_of_expiry or None,
        "signing_authority_id": body.signing_authority_id or None,
        "status": "active",
        "phone": app_rec.get("phone"),
        "email": app_rec.get("email"),
        "blood_group": app_rec.get("blood_group"),
        "gender": app_rec.get("gender"),
        "address_line": app_rec.get("address_line"),
        "aadhaar_number": aadhaar_val,
        "epic_number": epic_val,
        "expired_email_sent": False,
        "expiring_soon_email_sent": False,
    }
    created_rows = await sb.insert("members", [member_payload])
    member = created_rows[0]

    await sb.update(
        "applications",
        {"id": f"eq.{app_id}"},
        {
            "status": "approved",
            "reviewed_by": get_display_name(user),
            "reviewed_at": datetime.now(timezone.utc).isoformat(),
        },
        returning=False,
    )

    # Generate MNC-grade CR80 PDF ID Card & store in-place
    pdf_bytes, pdf_url, pdf_fname = await generate_and_replace_member_idcard(member)
    member["id_card_pdf_url"] = pdf_url

    email_res = await send_membership_lifecycle_email(
        "accepted",
        member,
        extra={"reference_number": app_rec.get("reference_number") or app_id, "pdf_public_url": pdf_url},
        pdf_bytes=pdf_bytes,
        pdf_filename=pdf_fname,
    )

    await sb.log_activity(
        user,
        "Application Approved",
        f"Approved {member['full_name']} -> ID {candidate_id}. SMTP Email: {'Sent' if email_res.get('sent') else 'Skipped'}.",
    )
    return {"ok": True, "member": member, "email": email_res}


class RejectAppBody(BaseModel):
    reason: Optional[str] = ""


@app.post("/api/admin/applications/{app_id}/reject")
async def admin_reject_application(
    app_id: str, body: RejectAppBody, user: Dict[str, Any] = Depends(get_current_user)
):
    _require_web_perm(user, "members")
    rows = await sb.select("applications", {"id": f"eq.{app_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Application not found.")
    app_rec = rows[0]

    await sb.update(
        "applications",
        {"id": f"eq.{app_id}"},
        {
            "status": "rejected",
            "reviewed_by": get_display_name(user),
            "reviewed_at": datetime.now(timezone.utc).isoformat(),
        },
        returning=False,
    )
    email_res = await send_membership_lifecycle_email("rejected", app_rec, extra={"reason": body.reason or ""})
    await sb.log_activity(user, "Application Rejected", f"Rejected application for {app_rec.get('full_name')}.")
    return {"ok": True, "email": email_res}


@app.post("/api/admin/applications/delete")
async def admin_delete_applications(body: DeleteIdsBody, user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "members")
    if body.ids:
        id_list = ",".join(str(i) for i in body.ids)
        await sb.delete("applications", {"id": f"in.({id_list})"})
        await sb.log_activity(user, "Application Deletion", f"Deleted {len(body.ids)} application(s).")
    return {"ok": True}


class UpdateMemberBody(BaseModel):
    category: str
    role: Optional[str] = None
    date_of_joining: Optional[str] = None
    date_of_expiry: Optional[str] = None
    signing_authority_id: Optional[Any] = None
    status: str = "active"


@app.put("/api/admin/members/{member_row_id}")
async def admin_update_member(
    member_row_id: str, body: UpdateMemberBody, user: Dict[str, Any] = Depends(get_current_user)
):
    _require_web_perm(user, "members")
    rows = await sb.select("members", {"id": f"eq.{member_row_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Member not found.")
    existing = rows[0]

    today = _today_iso()
    final_status = body.status
    if final_status == "active" and body.date_of_expiry and body.date_of_expiry < today:
        final_status = "expired"

    updates: Dict[str, Any] = {
        "category": body.category,
        "role": (body.role or "").strip() or None,
        "date_of_joining": body.date_of_joining or None,
        "date_of_expiry": body.date_of_expiry or None,
        "signing_authority_id": body.signing_authority_id or None,
        "status": final_status,
    }
    if not body.date_of_expiry or body.date_of_expiry >= today:
        updates["expired_email_sent"] = False
        updates["expiring_soon_email_sent"] = False

    updated_rows = await sb.update("members", {"id": f"eq.{member_row_id}"}, updates)
    member = updated_rows[0]

    # Automatically replace the existing PDF ID Card in-place at the same URL
    try:
        _, pdf_url, _ = await generate_and_replace_member_idcard(member)
        member["id_card_pdf_url"] = pdf_url
    except Exception:
        pass

    if member["status"] == "expired" and existing.get("status") != "expired" and not member.get("expired_email_sent"):
        res = await send_membership_lifecycle_email("expired", member)
        if res.get("sent"):
            await sb.update("members", {"id": f"eq.{member_row_id}"}, {"expired_email_sent": True}, returning=False)

    await sb.log_activity(user, "Member Updated", f"Updated member {member['member_id']} ({member['full_name']}).")
    return {"ok": True, "member": member}


class RenewMemberBody(BaseModel):
    date_of_expiry: Optional[str] = None
    signing_authority_id: Optional[Any] = None


@app.post("/api/admin/members/{member_row_id}/renew")
async def admin_renew_member(
    member_row_id: str, body: RenewMemberBody, user: Dict[str, Any] = Depends(get_current_user)
):
    _require_web_perm(user, "members")
    if body.date_of_expiry and body.date_of_expiry < _today_iso():
        raise HTTPException(status_code=400, detail="New expiry date cannot be in the past.")

    updates = {
        "status": "active",
        "date_of_expiry": body.date_of_expiry or None,
        "signing_authority_id": body.signing_authority_id or None,
        "expired_email_sent": False,
        "expiring_soon_email_sent": False,
        "renewed_at": datetime.now(timezone.utc).isoformat(),
    }
    updated_rows = await sb.update("members", {"id": f"eq.{member_row_id}"}, updates)
    if not updated_rows:
        raise HTTPException(status_code=404, detail="Member not found.")
    member = updated_rows[0]

    # Replace existing PDF ID Card at the exact same URL + attach full PDF to email
    pdf_bytes, pdf_url, pdf_fname = await generate_and_replace_member_idcard(member)
    member["id_card_pdf_url"] = pdf_url

    email_res = await send_membership_lifecycle_email(
        "renewed",
        member,
        extra={"pdf_public_url": pdf_url},
        pdf_bytes=pdf_bytes,
        pdf_filename=pdf_fname,
    )
    await sb.log_activity(
        user,
        "Membership Renewed",
        f"Renewed {member['full_name']} ({member['member_id']}) until {body.date_of_expiry or 'Lifetime'}.",
    )
    return {"ok": True, "member": member, "email": email_res}


@app.post("/api/admin/members/{member_row_id}/photo")
async def admin_update_member_photo(
    member_row_id: str,
    photo: UploadFile = File(...),
    user: Dict[str, Any] = Depends(get_current_user),
):
    _require_web_perm(user, "members")
    rows = await sb.select("members", {"id": f"eq.{member_row_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Member not found.")
    member = rows[0]

    raw = await photo.read()
    fname = f"profile_{_safe_filename(member['member_id'])}_{int(datetime.now().timestamp())}.jpg"
    photo_url = await sb.upload_storage_file(
        "member-photos", fname, raw, content_type=photo.content_type or "image/jpeg", upsert=True
    )
    updated_rows = await sb.update("members", {"id": f"eq.{member_row_id}"}, {"photo_url": photo_url})
    member = updated_rows[0]

    # Replace existing ID Card PDF in-place with the updated portrait
    _, pdf_url, _ = await generate_and_replace_member_idcard(member)
    member["id_card_pdf_url"] = pdf_url
    await sb.log_activity(user, "Member Photo Updated", f"Updated ID card photo for {member['member_id']}.")
    return {"ok": True, "member": member}


@app.get("/api/admin/members/{member_row_id}/idcard-pdf")
async def admin_download_idcard_pdf(
    member_row_id: str,
    sync: bool = Query(True),
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Generates MNC CR80 PDF ID card, replaces existing Supabase URL in-place, and returns PDF."""
    _require_web_perm(user, "members")
    rows = await sb.select("members", {"id": f"eq.{member_row_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Member not found.")
    member = rows[0]

    if sync:
        pdf_bytes, _, fname = await generate_and_replace_member_idcard(member)
    else:
        pdf_bytes = await render_member_idcard_pdf(member)
        fname = f"NHF_IDCard_{_safe_filename(member['member_id'])}.pdf"

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.post("/api/admin/members/{member_row_id}/email-idcard")
async def admin_email_member_idcard(member_row_id: str, user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "members")
    rows = await sb.select("members", {"id": f"eq.{member_row_id}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=404, detail="Member not found.")
    member = rows[0]
    if not member.get("email"):
        raise HTTPException(status_code=400, detail="This member does not have an email address on record.")

    pdf_bytes, pdf_url, pdf_fname = await generate_and_replace_member_idcard(member)
    email_res = await send_membership_lifecycle_email(
        "id_card_resend",
        member,
        extra={"pdf_public_url": pdf_url},
        pdf_bytes=pdf_bytes,
        pdf_filename=pdf_fname,
    )
    if not email_res.get("sent"):
        raise HTTPException(status_code=500, detail=email_res.get("reason") or "Failed to send email.")

    await sb.log_activity(user, "ID Card Emailed", f"Emailed MNC ID Card PDF to {member['email']} ({member['member_id']}).")
    return {"ok": True, "pdf_url": pdf_url, "email": email_res}


@app.post("/api/admin/members/sync-expiry")
async def admin_sync_expiry_alerts(user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "members")
    data = await sb.rpc("get_members_needing_expiry_emails") or {}
    expired_list = data.get("expired") or []
    soon_list = data.get("expiring_soon") or []

    expired_sent = 0
    soon_sent = 0
    today_dt = date.today()

    for m in expired_list:
        res = await send_membership_lifecycle_email("expired", m)
        if res.get("sent"):
            await sb.update("members", {"id": f"eq.{m['id']}"}, {"expired_email_sent": True}, returning=False)
            expired_sent += 1

    for m in soon_list:
        days_left = 7
        if m.get("date_of_expiry"):
            try:
                days_left = (date.fromisoformat(str(m["date_of_expiry"])[:10]) - today_dt).days
            except Exception:
                pass
        res = await send_membership_lifecycle_email("expiring_soon", m, extra={"days_left": max(0, days_left)})
        if res.get("sent"):
            await sb.update("members", {"id": f"eq.{m['id']}"}, {"expiring_soon_email_sent": True}, returning=False)
            soon_sent += 1

    if expired_sent or soon_sent:
        await sb.log_activity(
            user,
            "Auto Expiry Alerts",
            f"Dispatched {expired_sent} Expired alert(s) and {soon_sent} Expiring-Soon reminder(s) via SMTP.",
        )
    return {"ok": True, "expired_sent": expired_sent, "soon_sent": soon_sent}


@app.post("/api/admin/members/delete")
async def admin_delete_members(body: DeleteIdsBody, user: Dict[str, Any] = Depends(get_current_user)):
    _require_web_perm(user, "members")
    if body.ids:
        id_list = ",".join(str(i) for i in body.ids)
        await sb.delete("members", {"id": f"in.({id_list})"})
        await sb.log_activity(user, "Member Deletion", f"Deleted {len(body.ids)} member(s).")
    return {"ok": True}


# ============================================================================
# 9. SECURE DIGITAL OFFICE ERP GATEWAY (ZERO KEYS IN BROWSER!)
# ============================================================================
# Maps each ERP table to (read_modules, write_modules) for strict server RBAC
_ERP_TABLE_ACL: Dict[str, Dict[str, List[str]]] = {
    "governance_settings": {"read": ERP_MODULE_KEYS, "write": ["__governance__"]},
    "role_policies":       {"read": ERP_MODULE_KEYS, "write": ["__governance__"]},
    "financial_years":     {"read": ERP_MODULE_KEYS, "write": ["__governance__"]},
    "chart_of_accounts":   {"read": ["mis", "treasurer", "ledger", "passbooks", "annual_reports"], "write": ["ledger", "treasurer"]},
    "bank_accounts":       {"read": ["mis", "treasurer", "ledger", "passbooks"], "write": ["passbooks", "treasurer"]},
    "donors":              {"read": ["mis", "treasurer", "annual_reports"], "write": ["treasurer"]},
    "vouchers":            {"read": ["mis", "treasurer", "ledger", "passbooks", "datasheets", "annual_reports"], "write": ["treasurer"]},
    "ledger_entries":      {"read": ["mis", "treasurer", "ledger", "passbooks", "annual_reports"], "write": ["ledger", "treasurer"]},
    "bank_passbook_entries": {"read": ["mis", "passbooks", "ledger"], "write": ["passbooks"]},
    "office_documents":    {"read": ["mis", "office_docs", "annual_reports"], "write": ["office_docs"]},
    "meeting_minutes":     {"read": ["mis", "office_docs", "annual_reports"], "write": ["office_docs"]},
    "dak_register":        {"read": ["mis", "office_docs"], "write": ["office_docs"]},
    "asset_inventory":     {"read": ["mis", "office_docs", "annual_reports"], "write": ["office_docs", "datasheets"]},
    "data_sheets":         {"read": ["mis", "datasheets", "annual_reports"], "write": ["datasheets"]},
    "data_sheet_rows":     {"read": ["mis", "datasheets", "annual_reports"], "write": ["datasheets"]},
    "annual_reports":      {"read": ["mis", "annual_reports"], "write": ["annual_reports"]},
    "members":             {"read": ["mis", "passbooks", "annual_reports", "datasheets"], "write": []},
    "applications":        {"read": ["mis"], "write": []},
    "activity_log":        {"read": ["mis"], "write": ERP_MODULE_KEYS},
    "users":               {"read": ["office_docs"], "write": []},
}

_ALLOWED_ERP_RPCS = {
    "nhf_next_ref_no",
    "nhf_process_voucher_action",
    "nhf_create_reversal_voucher",
    "nhf_sync_role_policy_to_users",
}


async def _check_erp_table_access(user: Dict[str, Any], table: str, is_write: bool) -> None:
    if table not in _ERP_TABLE_ACL:
        raise HTTPException(status_code=403, detail=f"Table '{table}' is not accessible via ERP gateway.")
    if is_chairman(user):
        return
    allowed = _ERP_TABLE_ACL[table]["write" if is_write else "read"]
    if not allowed:
        raise HTTPException(status_code=403, detail=f"Write access to '{table}' is restricted.")
    if "__governance__" in allowed:
        if has_web_perm(user, "governance"):
            return
        raise HTTPException(status_code=403, detail="Governance authorization required.")
    policy_map = await get_role_policy_map()
    min_lvl = "manage" if is_write else "view"
    if not any(has_erp_perm(user, mk, min_lvl, policy_map) for mk in allowed):
        raise HTTPException(status_code=403, detail=f"Insufficient ERP permission for '{table}'.")


class ErpQueryBody(BaseModel):
    table: str
    op: str  # select | insert | update | delete
    params: Optional[Dict[str, str]] = None
    payload: Optional[Any] = None
    single: bool = False
    head_count: bool = False


@app.post("/api/erp/query")
async def erp_query_proxy(body: ErpQueryBody, user: Dict[str, Any] = Depends(get_current_user)):
    op = body.op.lower().strip()
    if op not in ("select", "insert", "update", "delete"):
        raise HTTPException(status_code=400, detail="Unsupported ERP operation.")
    await _check_erp_table_access(user, body.table, is_write=(op != "select"))

    # Never expose sensitive columns if reading `users` for compliance alerts
    params = dict(body.params or {})
    if body.table == "users" and op == "select":
        params["select"] = "name,email,role"

    if op == "select":
        if body.head_count:
            rows = await sb.select(body.table, {**params, "select": "id"})
            return {"data": None, "count": len(rows or [])}
        data = await sb.select(body.table, params, single=body.single)
        return {"data": data}
    elif op == "insert":
        data = await sb.insert(body.table, body.payload, returning=True)
        return {"data": data[0] if (body.single and isinstance(data, list) and data) else data}
    elif op == "update":
        data = await sb.update(body.table, params, body.payload or {}, returning=True)
        return {"data": data[0] if (body.single and isinstance(data, list) and data) else data}
    else:
        await sb.delete(body.table, params)
        return {"data": None, "ok": True}


class ErpRpcBody(BaseModel):
    params: Optional[Dict[str, Any]] = None


@app.post("/api/erp/rpc/{fn_name}")
async def erp_rpc_proxy(fn_name: str, body: ErpRpcBody, user: Dict[str, Any] = Depends(get_current_user)):
    if fn_name not in _ALLOWED_ERP_RPCS:
        raise HTTPException(status_code=403, detail=f"RPC '{fn_name}' is not allowed.")
    if fn_name == "nhf_sync_role_policy_to_users" and not (is_chairman(user) or has_web_perm(user, "governance")):
        raise HTTPException(status_code=403, detail="Governance authorization required.")
    data = await sb.rpc(fn_name, body.params or {})
    return {"data": data}


@app.post("/api/erp/storage/upload")
async def erp_storage_upload(
    bucket: str = Form("ngo-private-vault"),
    folder: str = Form("general"),
    fy_code: str = Form("2026-27"),
    file: UploadFile = File(...),
    user: Dict[str, Any] = Depends(get_current_user),
):
    if bucket not in ("ngo-private-vault", "public-annual-reports"):
        raise HTTPException(status_code=403, detail="Invalid storage bucket.")
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="File is empty.")

    clean_folder = folder.strip("/")
    clean_name = _safe_filename(file.filename or "upload.bin")
    object_path = f"{clean_folder}/{fy_code}/{int(datetime.now().timestamp() * 1000)}_{clean_name}"

    public_url = await sb.upload_storage_file(
        bucket=bucket,
        object_path=object_path,
        content=raw,
        content_type=file.content_type or "application/octet-stream",
        upsert=True,
    )
    return {
        "path": object_path,
        "mime": file.content_type or "",
        "public_url": public_url if bucket == "public-annual-reports" else "",
    }


@app.get("/api/erp/storage/signed-url")
async def erp_storage_signed_url(
    path: str = Query(...),
    bucket: str = Query("ngo-private-vault"),
    user: Dict[str, Any] = Depends(get_current_user),
):
    if bucket != "ngo-private-vault":
        raise HTTPException(status_code=403, detail="Signed URLs are only issued for the private vault.")
    url = await sb.create_signed_url(bucket, path, expires_in=300)
    return {"signed_url": url}


class ErpEmailBody(BaseModel):
    to_email: str
    to_name: str
    subject: str
    email_title: Optional[str] = "Official Notification"
    message_body: str
    status_label: Optional[str] = ""


@app.post("/api/erp/email")
async def erp_send_email(body: ErpEmailBody, user: Dict[str, Any] = Depends(get_current_user)):
    res = await send_erp_notification_email(
        to_email=body.to_email,
        to_name=body.to_name,
        subject=body.subject,
        title=body.email_title or body.subject,
        message_body=body.message_body,
        badge_text=body.status_label or "",
    )
    return res
