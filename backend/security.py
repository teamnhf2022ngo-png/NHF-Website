"""
NHF Backend Security, Auth, CAPTCHA, Rate-Limiting & Supabase Service Client
Location: backend/security.py
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import io
import os
import random
import re
import secrets
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Tuple

import bcrypt
import httpx
import jwt
from dotenv import load_dotenv
from fastapi import HTTPException, Request, Response, status
from PIL import Image, ImageDraw, ImageFilter, ImageFont

# Load backend/.env if present (on Render, environment variables are injected directly)
_ENV_PATH = Path(__file__).resolve().parent / ".env"
if _ENV_PATH.exists():
    load_dotenv(_ENV_PATH)

# ============================================================================
# 1. PRIVATE SERVER CONFIGURATION (NEVER EXPOSED TO FRONTEND)
# ============================================================================
APP_ENV = os.getenv("APP_ENV", "production").strip().lower()
SITE_URL = os.getenv("SITE_URL", "https://nhf.org.in").rstrip("/")
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv(
        "ALLOWED_ORIGINS",
        "https://nhf.org.in,https://www.nhf.org.in,http://localhost:8000,http://127.0.0.1:8000",
    ).split(",")
    if o.strip()
]

JWT_SECRET = os.getenv("JWT_SECRET", "").strip()
if not JWT_SECRET:
    # Ephemeral fallback for local dev only; always set JWT_SECRET in .env / Render
    JWT_SECRET = secrets.token_hex(32)

SESSION_COOKIE_NAME = os.getenv("SESSION_COOKIE_NAME", "nhf_session").strip()
SESSION_EXPIRE_HOURS = int(os.getenv("SESSION_EXPIRE_HOURS", "12"))

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "").strip()
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_CHAT_MODEL = os.getenv("GEMINI_CHAT_MODEL", "gemini-2.5-flash").strip()
GEMINI_TTS_MODEL = os.getenv("GEMINI_TTS_MODEL", "gemini-2.5-flash-preview-tts").strip()
GEMINI_TTS_VOICE = os.getenv("GEMINI_TTS_VOICE", "Kore").strip()

WEB3FORMS_ACCESS_KEY = os.getenv("WEB3FORMS_ACCESS_KEY", "").strip()

# ============================================================================
# 2. ROLE & PERMISSION CONSTANTS (IMMUTABLE CHAIRMAN-FOUNDER SUPER-ADMIN)
# ============================================================================
ERP_MODULE_KEYS = [
    "mis",
    "treasurer",
    "ledger",
    "passbooks",
    "office_docs",
    "datasheets",
    "annual_reports",
]

PERM_RANKS = {
    "none": 0,
    "view": 1,
    "draft": 2,
    "manage": 2,
    "verify": 3,
    "approve": 4,
    "full": 4,
}

DEFAULT_ROLE_LABELS = {
    "chairman": "Chairman-Founder",
    "co-founder": "Co-Founder",
    "treasurer": "Treasurer",
    "secretary": "Secretary",
    "ceo": "CEO",
    "it-head": "IT-Head",
}


def is_chairman(user: Optional[Dict[str, Any]]) -> bool:
    if not user:
        return False
    return str(user.get("role") or "").strip().lower() == "chairman"


def format_role_label(role: Optional[str]) -> str:
    if not role:
        return "Officer"
    low = str(role).strip().lower()
    if low in DEFAULT_ROLE_LABELS:
        return DEFAULT_ROLE_LABELS[low]
    return re.sub(r"[-_]+", " ", str(role).strip()).title()


def get_display_name(user: Optional[Dict[str, Any]]) -> str:
    if not user:
        return "Administrator"
    name = str(user.get("name") or "").strip()
    if name:
        return name
    return format_role_label(user.get("role"))


def has_web_perm(user: Optional[Dict[str, Any]], perm_key: str) -> bool:
    """
    Chairman-Founder always has full access.
    Other admins have access if the Chairman explicitly granted them that key
    (including 'access', 'activity', 'governance', 'content', 'announcements',
    'media', 'popup', 'members', 'digital_office').
    """
    if not user:
        return False
    if is_chairman(user):
        return True
    perms = user.get("permissions") or {}
    return bool(perms.get(perm_key))


def resolve_erp_level(
    user: Optional[Dict[str, Any]],
    module_key: str,
    role_policy_map: Optional[Dict[str, Dict[str, Any]]] = None,
) -> str:
    if not user:
        return "none"
    if is_chairman(user):
        return "approve"

    perms = user.get("permissions") or {}
    if perms.get("digital_office") is False:
        return "none"

    erp_overrides = perms.get("erp") or {}
    override_val = erp_overrides.get(module_key)
    if override_val and str(override_val).lower() != "inherit":
        return str(override_val).lower()

    role_key = str(user.get("role") or "").strip().lower()
    if role_policy_map and role_key in role_policy_map:
        policy_erp = role_policy_map[role_key].get("erp_permissions") or {}
        if module_key in policy_erp:
            return str(policy_erp[module_key]).lower()

    return "none"


def has_erp_perm(
    user: Optional[Dict[str, Any]],
    module_key: str,
    min_level: str = "view",
    role_policy_map: Optional[Dict[str, Dict[str, Any]]] = None,
) -> bool:
    if is_chairman(user):
        return True
    actual = resolve_erp_level(user, module_key, role_policy_map)
    return PERM_RANKS.get(actual, 0) >= PERM_RANKS.get(min_level.lower(), 1)


def assert_can_modify_target_user(actor: Dict[str, Any], target: Dict[str, Any]) -> None:
    """
    Chairman-Founder is immutable and super-owner:
    - Any other admin (even one granted 'access') is strictly forbidden from
      editing, resetting, demoting, or removing the Chairman-Founder.
    """
    if is_chairman(target) and not is_chairman(actor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: The Chairman-Founder account is immutable and cannot be modified by other admins.",
        )


def sanitize_user_for_client(user: Dict[str, Any]) -> Dict[str, Any]:
    """Never send password_hash or secret_code to the browser."""
    return {
        "user_id": user.get("user_id"),
        "name": user.get("name") or "",
        "display_name": get_display_name(user),
        "gender": user.get("gender") or "",
        "email": user.get("email") or "",
        "mobile_number": user.get("mobile_number") or "",
        "photo_url": user.get("photo_url") or "",
        "role": user.get("role") or "",
        "role_label": format_role_label(user.get("role")),
        "is_chairman": is_chairman(user),
        "permissions": user.get("permissions") or {},
    }


# ============================================================================
# 3. PASSWORD HASHING, VERIFICATION & PHONE NORMALIZATION
# ============================================================================
def normalize_mobile(raw: Optional[str]) -> str:
    digits = re.sub(r"\D+", "", str(raw or ""))
    if len(digits) == 12 and digits.startswith("91"):
        return digits[2:]
    return digits


def normalize_gender(raw: Optional[str]) -> Optional[str]:
    val = str(raw or "").strip().lower()
    if val in ("male", "m"):
        return "Male"
    if val in ("female", "f"):
        return "Female"
    if val in ("other", "neutral", "non-binary"):
        return "Other"
    return None


def hash_password(plain_password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(plain_password.encode("utf-8"), salt).decode("utf-8")


def verify_bcrypt(plain_password: str, hashed: Optional[str]) -> bool:
    if not hashed or not plain_password:
        return False
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def validate_password_strength(password: str) -> None:
    if not password or len(password) < 8:
        raise HTTPException(
            status_code=400,
            detail="Password must be at least 8 characters long.",
        )
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise HTTPException(
            status_code=400,
            detail="Password must contain at least one letter and one number.",
        )


# ============================================================================
# 4. SLIDING-WINDOW RATE LIMITER (BRUTE-FORCE PROTECTION)
# ============================================================================
class RateLimiter:
    def __init__(self) -> None:
        self._hits: Dict[str, Deque[float]] = defaultdict(deque)

    def check(self, key: str, max_attempts: int = 10, window_seconds: int = 900) -> None:
        now = time.time()
        bucket = self._hits[key]
        while bucket and (now - bucket[0]) > window_seconds:
            bucket.popleft()
        if len(bucket) >= max_attempts:
            retry_mins = max(1, int((window_seconds - (now - bucket[0])) / 60) + 1)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many attempts. Please wait about {retry_mins} minute(s) and try again.",
            )
        bucket.append(now)

    def reset(self, key: str) -> None:
        self._hits.pop(key, None)


rate_limiter = RateLimiter()


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


# ============================================================================
# 5. SERVER-SIDE GRAPHICAL CAPTCHA (LOGIN & FORGOT PASSWORD)
# ============================================================================
_CAPTCHA_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_USED_CAPTCHA_NONCES: Dict[str, float] = {}


def _cleanup_used_nonces() -> None:
    now = time.time()
    expired = [k for k, exp in _USED_CAPTCHA_NONCES.items() if exp < now]
    for k in expired:
        _USED_CAPTCHA_NONCES.pop(k, None)


def _captcha_signature(code_upper: str, nonce: str, exp_ts: int) -> str:
    msg = f"{code_upper}|{nonce}|{exp_ts}".encode("utf-8")
    return hmac.new(JWT_SECRET.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def _load_captcha_font(size: int = 30) -> ImageFont.ImageFont:
    candidate_paths = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    ]
    for p in candidate_paths:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                continue
    return ImageFont.load_default()


def generate_captcha_challenge(ttl_seconds: int = 300) -> Dict[str, str]:
    """Generate a distorted 6-character PNG CAPTCHA and a signed one-time token."""
    code = "".join(secrets.choice(_CAPTCHA_CHARS) for _ in range(6))
    nonce = secrets.token_hex(12)
    exp_ts = int(time.time()) + ttl_seconds
    sig = _captcha_signature(code, nonce, exp_ts)
    token = f"{nonce}.{exp_ts}.{sig}"

    # Render PNG image (matching NHF Navy/Teal/Gold palette)
    width, height = 210, 62
    img = Image.new("RGB", (width, height), (244, 248, 251))
    draw = ImageDraw.Draw(img)

    # Background noise lines
    palette = [(11, 44, 89), (0, 137, 167), (229, 152, 25), (100, 116, 139)]
    for _ in range(7):
        x1, y1 = random.randint(0, width), random.randint(0, height)
        x2, y2 = random.randint(0, width), random.randint(0, height)
        draw.line([(x1, y1), (x2, y2)], fill=random.choice(palette), width=random.randint(1, 2))

    # Subtle dots
    for _ in range(75):
        dx, dy = random.randint(0, width - 1), random.randint(0, height - 1)
        draw.point((dx, dy), fill=(148, 163, 184))

    font = _load_captcha_font(30)
    char_colors = [(11, 44, 89), (0, 110, 138), (180, 108, 0), (15, 23, 42)]

    for i, ch in enumerate(code):
        ch_img = Image.new("RGBA", (36, 48), (0, 0, 0, 0))
        ch_draw = ImageDraw.Draw(ch_img)
        ch_draw.text((6, 6), ch, font=font, fill=random.choice(char_colors))
        angle = random.uniform(-16, 16)
        rotated = ch_img.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
        px = 12 + i * 31 + random.randint(-2, 2)
        py = 6 + random.randint(-4, 4)
        img.paste(rotated, (px, py), rotated)

    img = img.filter(ImageFilter.SMOOTH_MORE)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64_img = base64.b64encode(buf.getvalue()).decode("ascii")

    return {
        "captcha_token": token,
        "image_data_uri": f"data:image/png;base64,{b64_img}",
    }


def verify_captcha_challenge(captcha_token: str, user_answer: str) -> None:
    """Validate one-time CAPTCHA token & case-insensitive answer."""
    _cleanup_used_nonces()
    if not captcha_token or not user_answer:
        raise HTTPException(status_code=400, detail="Please complete the security CAPTCHA.")

    parts = captcha_token.split(".")
    if len(parts) != 3:
        raise HTTPException(status_code=400, detail="Invalid CAPTCHA session. Please refresh and try again.")

    nonce, exp_str, provided_sig = parts
    try:
        exp_ts = int(exp_str)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid CAPTCHA token.")

    if exp_ts < int(time.time()):
        raise HTTPException(status_code=400, detail="CAPTCHA expired. Please refresh and try again.")

    if nonce in _USED_CAPTCHA_NONCES:
        raise HTTPException(status_code=400, detail="CAPTCHA already used. Please refresh and try again.")

    expected_sig = _captcha_signature(user_answer.strip().upper(), nonce, exp_ts)
    if not hmac.compare_digest(expected_sig, provided_sig):
        raise HTTPException(status_code=400, detail="Incorrect CAPTCHA characters. Please try again.")

    # Mark nonce as consumed so the same CAPTCHA can never be replayed
    _USED_CAPTCHA_NONCES[nonce] = float(exp_ts)


# ============================================================================
# 6. JWT SESSION COOKIES (HttpOnly + SECURE)
# ============================================================================
def create_session_token(user: Dict[str, Any]) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user.get("email") or "").strip().lower(),
        "uid": str(user.get("user_id") or ""),
        "role": str(user.get("role") or "").strip().lower(),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=SESSION_EXPIRE_HOURS)).timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def set_session_cookie(response: Response, token: str) -> None:
    is_prod = APP_ENV == "production"
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=is_prod,
        samesite="lax",
        max_age=SESSION_EXPIRE_HOURS * 3600,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    is_prod = APP_ENV == "production"
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        secure=is_prod,
        samesite="lax",
        path="/",
    )


def extract_token_from_request(request: Request) -> Optional[str]:
    cookie_tok = request.cookies.get(SESSION_COOKIE_NAME)
    if cookie_tok:
        return cookie_tok
    auth_header = request.headers.get("authorization") or ""
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return None


def decode_session_token(token: str) -> Dict[str, Any]:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Your session has expired. Please log in again.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid authentication session.")


# ============================================================================
# 7. ASYNC SUPABASE SERVICE-ROLE CLIENT (POSTGREST, RPC, STORAGE & AUTH)
# ============================================================================
class SupabaseAdminClient:
    """
    Lightweight async client using Supabase's Service Role Key strictly on the
    Python backend. Zero database credentials ever reach the browser.
    """

    def __init__(self) -> None:
        self.url = SUPABASE_URL
        self.service_key = SUPABASE_SERVICE_ROLE_KEY
        self.anon_key = SUPABASE_ANON_KEY

    def _headers(self, extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
        if not self.url or not self.service_key:
            raise HTTPException(
                status_code=500,
                detail="Server Supabase credentials are not configured in .env.",
            )
        h = {
            "apikey": self.service_key,
            "Authorization": f"Bearer {self.service_key}",
            "Content-Type": "application/json",
        }
        if extra:
            h.update(extra)
        return h

    async def select(
        self,
        table: str,
        params: Optional[Dict[str, str]] = None,
        single: bool = False,
    ) -> Any:
        url = f"{self.url}/rest/v1/{table}"
        headers = self._headers()
        if single:
            headers["Accept"] = "application/vnd.pgrst.object+json"
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.get(url, headers=headers, params=params or {})
        if single and resp.status_code == 406:
            return None
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=self._err_msg(resp))
        return resp.json()

    async def insert(self, table: str, payload: Any, returning: bool = True) -> Any:
        url = f"{self.url}/rest/v1/{table}"
        headers = self._headers(
            {"Prefer": "return=representation" if returning else "return=minimal"}
        )
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=self._err_msg(resp))
        return resp.json() if returning and resp.text else None

    async def update(
        self, table: str, params: Dict[str, str], payload: Dict[str, Any], returning: bool = True
    ) -> Any:
        url = f"{self.url}/rest/v1/{table}"
        headers = self._headers(
            {"Prefer": "return=representation" if returning else "return=minimal"}
        )
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.patch(url, headers=headers, params=params, json=payload)
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=self._err_msg(resp))
        return resp.json() if returning and resp.text else None

    async def delete(self, table: str, params: Dict[str, str]) -> None:
        url = f"{self.url}/rest/v1/{table}"
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.delete(url, headers=self._headers(), params=params)
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=self._err_msg(resp))

    async def rpc(self, fn_name: str, payload: Optional[Dict[str, Any]] = None) -> Any:
        url = f"{self.url}/rest/v1/rpc/{fn_name}"
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.post(url, headers=self._headers(), json=payload or {})
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=self._err_msg(resp))
        return resp.json() if resp.text else None

    async def verify_supabase_auth_password(self, email: str, password: str) -> bool:
        """
        Backward-compatibility check: verifies a user's existing password against
        Supabase GoTrue Auth so existing officers never get locked out on Day 1.
        """
        if not self.url or not self.anon_key or not email or not password:
            return False
        url = f"{self.url}/auth/v1/token?grant_type=password"
        headers = {
            "apikey": self.anon_key,
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(
                    url, headers=headers, json={"email": email, "password": password}
                )
            return resp.status_code == 200
        except Exception:
            return False

    async def upload_storage_file(
        self,
        bucket: str,
        object_path: str,
        content: bytes,
        content_type: str = "application/octet-stream",
        upsert: bool = True,
    ) -> str:
        """
        Upload or overwrite a file in Supabase Storage.
        When `upsert=True` and the same `object_path` is used, Supabase replaces
        the file in-place and preserves the exact same public URL!
        """
        clean_path = object_path.lstrip("/")
        url = f"{self.url}/storage/v1/object/{bucket}/{clean_path}"
        headers = {
            "apikey": self.service_key,
            "Authorization": f"Bearer {self.service_key}",
            "Content-Type": content_type,
            "x-upsert": "true" if upsert else "false",
            "cache-control": "no-cache",
        }
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(url, headers=headers, content=content)
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=self._err_msg(resp))
        return f"{self.url}/storage/v1/object/public/{bucket}/{clean_path}"

    async def delete_storage_files(self, bucket: str, paths: List[str]) -> None:
        cleaned = [p.lstrip("/") for p in paths if p]
        if not cleaned:
            return
        url = f"{self.url}/storage/v1/object/{bucket}"
        async with httpx.AsyncClient(timeout=20.0) as client:
            await client.request(
                "DELETE", url, headers=self._headers(), json={"prefixes": cleaned}
            )

    async def create_signed_url(self, bucket: str, object_path: str, expires_in: int = 300) -> str:
        clean_path = object_path.lstrip("/")
        url = f"{self.url}/storage/v1/object/sign/{bucket}/{clean_path}"
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                url, headers=self._headers(), json={"expiresIn": expires_in}
            )
        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=self._err_msg(resp))
        data = resp.json()
        signed = data.get("signedURL") or data.get("signedUrl") or ""
        if signed.startswith("http"):
            return signed
        return f"{self.url}/storage/v1{signed}"

    async def find_user_by_identifier(self, identifier: str) -> Optional[Dict[str, Any]]:
        """Lookup user by registered Email OR registered Mobile Number (unified)."""
        rows = await self.rpc("nhf_find_user_by_identifier", {"p_identifier": identifier.strip()})
        if isinstance(rows, list) and len(rows) > 0:
            return rows[0]
        return None

    async def log_activity(
        self,
        user: Optional[Dict[str, Any]],
        action: str,
        details: str,
        fallback_email: str = "system",
        fallback_role: str = "system",
    ) -> None:
        try:
            await self.insert(
                "activity_log",
                [
                    {
                        "user_id": (user or {}).get("user_id") or fallback_email,
                        "user_name": get_display_name(user) if user else fallback_email,
                        "role": (user or {}).get("role") or fallback_role,
                        "action": action,
                        "details": details,
                    }
                ],
                returning=False,
            )
        except Exception:
            pass

    @staticmethod
    def _err_msg(resp: httpx.Response) -> str:
        try:
            body = resp.json()
            return body.get("message") or body.get("error_description") or body.get("error") or resp.text
        except Exception:
            return resp.text or f"Supabase error ({resp.status_code})"


sb = SupabaseAdminClient()


# ============================================================================
# 8. FASTAPI AUTH DEPENDENCIES
# ============================================================================
async def get_current_user(request: Request) -> Dict[str, Any]:
    token = extract_token_from_request(request)
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required.")
    payload = decode_session_token(token)
    email = payload.get("sub")
    if not email:
        raise HTTPException(status_code=401, detail="Invalid session payload.")

    rows = await sb.select("users", {"email": f"ilike.{email}", "limit": "1"})
    if not rows:
        raise HTTPException(status_code=401, detail="Officer account no longer active.")
    return rows[0]


async def get_role_policy_map() -> Dict[str, Dict[str, Any]]:
    try:
        rows = await sb.select("role_policies", {"select": "*"})
        return {str(r.get("role_key") or "").lower(): r for r in (rows or [])}
    except Exception:
        return {}