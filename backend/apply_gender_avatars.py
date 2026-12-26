"""
One-Time Auto-Updater: Male, Female & Neutral Default Avatars
Location: backend/apply_gender_avatars.py

Safely updates all 6 files automatically:
  1. backend/security.py
  2. backend/main.py
  3. admin.html
  4. admin.js
  5. office/office-shell.js
  6. member.js
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

AVATAR_HELPER_JS = r"""    function encodeAvatarSvg(svg) {
        return 'data:image/svg+xml,' + encodeURIComponent(svg).replace(/'/g, '%27');
    }

    const GENDER_AVATARS = {
        male: encodeAvatarSvg(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
            '<rect width="64" height="64" rx="32" fill="#E6F6FA"/>' +
            '<path d="M12 64c2-13 10-19 20-19s18 6 20 19z" fill="#0B2C59"/>' +
            '<path d="M27 45l5 8 5-8z" fill="#FFFFFF"/>' +
            '<path d="M30.5 47h3l1 10-2.5 3-2.5-3z" fill="#0089A7"/>' +
            '<circle cx="32" cy="27" r="11" fill="#1E3A5F"/>' +
            '<path d="M21 25c0-8 5-13 11-13s11 4 11 11c-3-3-7-4-12-4-4 0-7 2-10 6z" fill="#071A36"/>' +
            '</svg>'
        ),
        female: encodeAvatarSvg(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
            '<rect width="64" height="64" rx="32" fill="#FEF6E6"/>' +
            '<path d="M18 39c0-17 4-27 14-27s14 10 14 27c0 4-1 7-3 9H21c-2-2-3-5-3-9z" fill="#071A36"/>' +
            '<path d="M12 64c2-12 9-18 20-18s18 6 20 18z" fill="#0089A7"/>' +
            '<path d="M24 46c3 4 13 4 16 0" fill="none" stroke="#E59819" stroke-width="2.5" stroke-linecap="round"/>' +
            '<circle cx="32" cy="27" r="10.5" fill="#1E3A5F"/>' +
            '<path d="M21.5 25c1-7 6-11 10.5-11 5.5 0 9.5 4 10.5 11-3.5-2.5-6.5-4.5-10.5-6-3.5 2-7 4-10.5 6z" fill="#071A36"/>' +
            '</svg>'
        ),
        neutral: encodeAvatarSvg(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
            '<rect width="64" height="64" rx="32" fill="#EDF3F8"/>' +
            '<circle cx="32" cy="24" r="11" fill="#0B2C59"/>' +
            '<path d="M12 64c2-13 10-20 20-20s18 7 20 20z" fill="#0089A7"/>' +
            '</svg>'
        )
    };

    function getDefaultAvatar(gender) {
        const g = String(gender || '').trim().toLowerCase();
        if (g === 'male' || g === 'm') return GENDER_AVATARS.male;
        if (g === 'female' || g === 'f') return GENDER_AVATARS.female;
        return GENDER_AVATARS.neutral;
    }"""


def patch_file(rel_path: str, replacements: list[tuple[str, str]], marker: str) -> None:
    path = ROOT / rel_path
    if not path.exists():
        print(f"  [MISSING] {rel_path} (file not found)")
        return

    text = path.read_text(encoding="utf-8")
    if marker in text:
        print(f"  [SKIPPED] {rel_path} (already updated)")
        return

    missing = 0
    for old, new in replacements:
        if old not in text:
            missing += 1
            print(f"  [WARN]    {rel_path}: could not find a target block")
        else:
            text = text.replace(old, new)

    path.write_text(text, encoding="utf-8")
    if missing == 0:
        print(f"  [UPDATED] {rel_path}")
    else:
        print(f"  [PARTIAL] {rel_path} ({missing} block(s) skipped)")


def main() -> None:
    print("Applying gender-aware avatar updates to NHF files...\n")

    # 1. backend/security.py
    patch_file(
        "backend/security.py",
        [
            (
                '        "display_name": get_display_name(user),\n        "email": user.get("email") or "",',
                '        "display_name": get_display_name(user),\n        "gender": user.get("gender") or "",\n        "email": user.get("email") or "",',
            ),
            (
                'def normalize_mobile(raw: Optional[str]) -> str:\n    digits = re.sub(r"\\D+", "", str(raw or ""))\n    if len(digits) == 12 and digits.startswith("91"):\n        return digits[2:]\n    return digits',
                'def normalize_mobile(raw: Optional[str]) -> str:\n    digits = re.sub(r"\\D+", "", str(raw or ""))\n    if len(digits) == 12 and digits.startswith("91"):\n        return digits[2:]\n    return digits\n\n\ndef normalize_gender(raw: Optional[str]) -> Optional[str]:\n    val = str(raw or "").strip().lower()\n    if val in ("male", "m"):\n        return "Male"\n    if val in ("female", "f"):\n        return "Female"\n    if val in ("other", "neutral", "non-binary"):\n        return "Other"\n    return None',
            ),
        ],
        marker="def normalize_gender(",
    )

    # 2. backend/main.py
    patch_file(
        "backend/main.py",
        [
            (
                "    is_chairman,\n    normalize_mobile,\n    rate_limiter,",
                "    is_chairman,\n    normalize_gender,\n    normalize_mobile,\n    rate_limiter,",
            ),
            (
                '@app.put("/api/auth/profile")\nasync def update_own_profile(\n    response: Response,\n    name: str = Form(...),',
                '@app.put("/api/auth/profile")\nasync def update_own_profile(\n    response: Response,\n    name: str = Form(...),\n    gender: str = Form(""),',
            ),
            (
                '    updates: Dict[str, Any] = {\n        "name": clean_name,\n        "email": clean_email,',
                '    updates: Dict[str, Any] = {\n        "name": clean_name,\n        "gender": normalize_gender(gender),\n        "email": clean_email,',
            ),
            (
                '@app.post("/api/admin/users")\nasync def admin_create_user(\n    name: str = Form(...),',
                '@app.post("/api/admin/users")\nasync def admin_create_user(\n    name: str = Form(...),\n    gender: str = Form(""),',
            ),
            (
                '    payload = {\n        "user_id": new_uid,\n        "name": name.strip(),',
                '    payload = {\n        "user_id": new_uid,\n        "name": name.strip(),\n        "gender": normalize_gender(gender),',
            ),
            (
                '@app.put("/api/admin/users/{target_user_id}")\nasync def admin_update_user(\n    target_user_id: str,\n    name: str = Form(...),',
                '@app.put("/api/admin/users/{target_user_id}")\nasync def admin_update_user(\n    target_user_id: str,\n    name: str = Form(...),\n    gender: str = Form(""),',
            ),
            (
                '    updates: Dict[str, Any] = {\n        "name": name.strip(),\n        "email": email.strip().lower(),',
                '    updates: Dict[str, Any] = {\n        "name": name.strip(),\n        "gender": normalize_gender(gender),\n        "email": email.strip().lower(),',
            ),
        ],
        marker="normalize_gender",
    )

    # 3. admin.html
    patch_file(
        "admin.html",
        [
            (
                '                        <div class="form-group">\n                            <label for="prof-name">Full Name *</label>\n                            <input type="text" id="prof-name" class="form-control" required>\n                        </div>',
                '                        <div class="form-group">\n                            <label for="prof-name">Full Name *</label>\n                            <input type="text" id="prof-name" class="form-control" required>\n                        </div>\n                        <div class="form-group">\n                            <label for="prof-gender">Gender</label>\n                            <select id="prof-gender" class="form-control">\n                                <option value="">-- Prefer Not to Specify (Neutral Avatar) --</option>\n                                <option value="Male">Male</option>\n                                <option value="Female">Female</option>\n                                <option value="Other">Other</option>\n                            </select>\n                        </div>',
            ),
            (
                '                        <div class="form-group">\n                            <label for="new-user-name">Full Name *</label>\n                            <input type="text" id="new-user-name" class="form-control" placeholder="e.g., Debjit Mondal" required>\n                        </div>',
                '                        <div class="form-group">\n                            <label for="new-user-name">Full Name *</label>\n                            <input type="text" id="new-user-name" class="form-control" placeholder="e.g., Debjit Mondal" required>\n                        </div>\n                        <div class="form-group">\n                            <label for="new-user-gender">Gender</label>\n                            <select id="new-user-gender" class="form-control">\n                                <option value="">-- Neutral / Unspecified --</option>\n                                <option value="Male">Male</option>\n                                <option value="Female">Female</option>\n                                <option value="Other">Other</option>\n                            </select>\n                        </div>',
            ),
        ],
        marker='id="prof-gender"',
    )

    # 4. admin.js
    patch_file(
        "admin.js",
        [
            (
                "    const DEFAULT_AVATAR_SVG =\n        \"data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%230B2C59'%3E%3Cpath d='M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z'/%3E%3C/svg%3E\";",
                AVATAR_HELPER_JS,
            ),
            (
                "        const avatar = currentUserData.photo_url || DEFAULT_AVATAR_SVG;",
                "        const fallbackAvatar = getDefaultAvatar(currentUserData.gender);\n        const avatar = currentUserData.photo_url || fallbackAvatar;",
            ),
            (
                "                img.onerror = () => { img.src = DEFAULT_AVATAR_SVG; };",
                "                img.onerror = () => { img.src = fallbackAvatar; };",
            ),
            (
                "        document.getElementById('prof-mobile').value = currentUserData.mobile_number || '';",
                "        document.getElementById('prof-mobile').value = currentUserData.mobile_number || '';\n        const profGenderEl = document.getElementById('prof-gender');\n        if (profGenderEl) profGenderEl.value = currentUserData.gender || '';",
            ),
            (
                "            fd.append('name', document.getElementById('prof-name').value.trim());\n            fd.append('email', document.getElementById('prof-email').value.trim());",
                "            fd.append('name', document.getElementById('prof-name').value.trim());\n            fd.append('gender', document.getElementById('prof-gender')?.value || '');\n            fd.append('email', document.getElementById('prof-email').value.trim());",
            ),
            (
                "            userTableBody.innerHTML = allUsersCache.map((u) => {\n                const avatar = u.photo_url || DEFAULT_AVATAR_SVG;",
                "            userTableBody.innerHTML = allUsersCache.map((u) => {\n                const fallbackAvatar = getDefaultAvatar(u.gender);\n                const avatar = u.photo_url || fallbackAvatar;",
            ),
            (
                "onerror=\"this.src='${DEFAULT_AVATAR_SVG}'\"",
                "onerror=\"this.src='${fallbackAvatar}'\"",
            ),
            (
                "        fd.append('name', document.getElementById('new-user-name').value.trim());\n        fd.append('email', document.getElementById('new-user-email').value.trim());",
                "        fd.append('name', document.getElementById('new-user-name').value.trim());\n        fd.append('gender', document.getElementById('new-user-gender')?.value || '');\n        fd.append('email', document.getElementById('new-user-email').value.trim());",
            ),
            (
                "            document.getElementById('new-user-name').value = u.name || '';",
                "            document.getElementById('new-user-name').value = u.name || '';\n            const gSel = document.getElementById('new-user-gender');\n            if (gSel) gSel.value = u.gender || '';",
            ),
            (
                "app.photo_url || DEFAULT_AVATAR_SVG",
                "app.photo_url || getDefaultAvatar(app.gender)",
            ),
            (
                "activeApplication.photo_url || DEFAULT_AVATAR_SVG",
                "activeApplication.photo_url || getDefaultAvatar(activeApplication.gender)",
            ),
            (
                "m.photo_url || DEFAULT_AVATAR_SVG",
                "m.photo_url || getDefaultAvatar(m.gender)",
            ),
            (
                "member.photo_url || DEFAULT_AVATAR_SVG",
                "member.photo_url || getDefaultAvatar(member.gender)",
            ),
            (
                "activeCardMember.photo_url || DEFAULT_AVATAR_SVG",
                "activeCardMember.photo_url || getDefaultAvatar(activeCardMember.gender)",
            ),
        ],
        marker="function getDefaultAvatar(",
    )

    # 5. office/office-shell.js
    patch_file(
        "office/office-shell.js",
        [
            (
                "    const DEFAULT_AVATAR_SVG =\n        \"data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%230B2C59'%3E%3Cpath d='M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z'/%3E%3C/svg%3E\";",
                AVATAR_HELPER_JS,
            ),
            (
                "        const avatarSrc = (state.user && state.user.photo_url) ? state.user.photo_url : DEFAULT_AVATAR_SVG;",
                "        const fallbackAvatar = getDefaultAvatar(state.user && state.user.gender);\n        const avatarSrc = (state.user && state.user.photo_url) ? state.user.photo_url : fallbackAvatar;",
            ),
            (
                "onerror=\"this.src='${DEFAULT_AVATAR_SVG}'\"",
                "onerror=\"this.src='${fallbackAvatar}'\"",
            ),
            (
                "        sendEmailNotification\n    };",
                "        sendEmailNotification,\n        getDefaultAvatar\n    };",
            ),
        ],
        marker="function getDefaultAvatar(",
    )

    # 6. member.js
    patch_file(
        "member.js",
        [
            (
                "    const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];",
                "    const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];\n\n" + AVATAR_HELPER_JS,
            ),
            (
                "<img src=\"${escapeHtml(member.photo_url || 'https://via.placeholder.com/150')}\" class=\"mnc-vc-photo\" alt=\"${escapeHtml(member.full_name)}\" onerror=\"this.src='https://via.placeholder.com/150'\">",
                "<img src=\"${escapeHtml(member.photo_url || getDefaultAvatar(member.gender))}\" class=\"mnc-vc-photo\" alt=\"${escapeHtml(member.full_name)}\" onerror=\"this.src='${getDefaultAvatar(member.gender)}'\">",
            ),
            (
                "<img src=\"${escapeHtml(m.photo_url || 'https://via.placeholder.com/120')}\" alt=\"${escapeHtml(m.full_name)}\" class=\"member-directory-photo\" onerror=\"this.src='https://via.placeholder.com/120'\">",
                "<img src=\"${escapeHtml(m.photo_url || getDefaultAvatar(m.gender))}\" alt=\"${escapeHtml(m.full_name)}\" class=\"member-directory-photo\" onerror=\"this.src='${getDefaultAvatar(m.gender)}'\">",
            ),
        ],
        marker="function getDefaultAvatar(",
    )

    print("\nDone! Restart your local uvicorn server (or push to GitHub/Render) to see the new avatars.")


if __name__ == "__main__":
    main()