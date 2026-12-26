/* ==========================================================================
   NEW HORIZONS FOUNDATION (NHF) — V2.0 SECURE ADMIN PORTAL ENGINE
   Location: admin.js
   All authentication, database, storage, SMTP email & MNC PDF ID Card
   operations run strictly via the Python FastAPI backend (/api/*).
   Zero API keys are exposed in browser JavaScript.
   ========================================================================== */

document.addEventListener('DOMContentLoaded', async () => {
    const NHF_LOGO_PATH = 'images/New Logo.png';
    const CARD_DOMAIN = 'www.nhf.org.in';
    const CARD_REG_NUMBER = 'IV-190200447/2022';
    const CARD_NITI_AAYOG_ID = 'WB/2022/0320105';
    const PRESET_ROLES = ['co-founder', 'treasurer', 'secretary', 'ceo', 'it-head'];

    const ERP_MODULE_DEFS = [
        { key: 'mis',            label: 'MIS',       href: 'office/mis.html' },
        { key: 'treasurer',      label: 'Treasurer', href: 'office/treasurer.html' },
        { key: 'ledger',         label: 'Ledger',    href: 'office/ledger.html' },
        { key: 'passbooks',      label: 'Passbooks', href: 'office/passbooks.html' },
        { key: 'office_docs',    label: 'Vault',     href: 'office/vault.html' },
        { key: 'datasheets',     label: 'Sheets',    href: 'office/datasheets.html' },
        { key: 'annual_reports', label: 'Reports',   href: 'office/reports.html' }
    ];

    function encodeAvatarSvg(svg) {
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
    }

    // Runtime State
    let currentUserData = null;
    let currentErpLevels = {};
    let hasErpAccess = false;
    let erpRolePolicyMap = {};
    let currentScreenId = 'dashboard-screen';

    let loginCaptchaToken = '';
    let recCaptchaToken = '';
    let rpCaptchaToken = '';
    let pendingRecoveryIdentifier = '';

    // ======================================================================
    // 0. CORE API CLIENT & HELPERS
    // ======================================================================
    async function apiFetch(url, options = {}) {
        const opts = {
            credentials: 'include',
            cache: 'no-store',
            ...options
        };
        const resp = await fetch(url, opts);
        const contentType = resp.headers.get('content-type') || '';
        const data = contentType.includes('application/json')
            ? await resp.json().catch(() => ({}))
            : null;
        if (!resp.ok) {
            const msg = (data && data.detail) ? data.detail : `Request failed (HTTP ${resp.status})`;
            const err = new Error(msg);
            err.status = resp.status;
            throw err;
        }
        return data;
    }

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatDateGB(dateInput) {
        if (!dateInput) return '—';
        const d = new Date(dateInput);
        if (isNaN(d.getTime())) return '—';
        return d.toLocaleDateString('en-GB');
    }

    function getTodayISO() {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    function getDaysUntilExpiry(expiryIso) {
        if (!expiryIso) return null;
        const today = new Date(getTodayISO() + 'T00:00:00');
        const exp = new Date(String(expiryIso).slice(0, 10) + 'T00:00:00');
        return Math.round((exp - today) / (1000 * 60 * 60 * 24));
    }

    function isExpiringSoon(member) {
        if (!member || member.status !== 'active' || !member.date_of_expiry) return false;
        const d = getDaysUntilExpiry(member.date_of_expiry);
        return d !== null && d >= 0 && d <= 7;
    }

    function showStatusBox(el, message, isSuccess = true) {
        if (!el) return;
        el.style.display = 'block';
        el.style.backgroundColor = isSuccess ? '#d1fae5' : '#fee2e2';
        el.style.color = isSuccess ? '#059669' : '#dc2626';
        el.innerHTML = `<i class="fa-solid ${isSuccess ? 'fa-circle-check' : 'fa-circle-exclamation'}"></i> ${escapeHtml(message)}`;
    }

    // Strict digits-only guard for mobile/phone/OTP fields
    function attachDigitsOnlyGuards() {
        document.querySelectorAll('.strict-tel-input').forEach((input) => {
            const maxLen = parseInt(input.getAttribute('maxlength') || '15', 10);
            input.addEventListener('keydown', (e) => {
                if (e.ctrlKey || e.metaKey || e.altKey) return;
                const okKeys = ['Backspace', 'Delete', 'Tab', 'Escape', 'Enter', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
                if (okKeys.includes(e.key)) return;
                if (!/^[0-9]$/.test(e.key)) e.preventDefault();
            });
            input.addEventListener('input', () => {
                const cleaned = input.value.replace(/\D+/g, '').slice(0, maxLen);
                if (input.value !== cleaned) input.value = cleaned;
            });
        });
    }
    attachDigitsOnlyGuards();

    function bindPasswordToggle(btnId, inputId, iconId) {
        const btn = document.getElementById(btnId);
        const inp = document.getElementById(inputId);
        const ico = document.getElementById(iconId);
        if (!btn || !inp || !ico) return;
        btn.addEventListener('click', () => {
            const hidden = inp.type === 'password';
            inp.type = hidden ? 'text' : 'password';
            ico.className = hidden ? 'fa-solid fa-eye' : 'fa-solid fa-eye-slash';
        });
    }
    bindPasswordToggle('toggle-login-pw-btn', 'login-password', 'toggle-login-pw-icon');
    bindPasswordToggle('toggle-rec-new-pw', 'rec-new-pw', 'toggle-rec-new-pw-icon');
    bindPasswordToggle('toggle-newpw-btn', 'new-user-password', 'toggle-newpw-icon');

    document.querySelectorAll('.rp-eye-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const inp = document.getElementById(btn.dataset.target);
            const ico = btn.querySelector('i');
            if (!inp || !ico) return;
            const hidden = inp.type === 'password';
            inp.type = hidden ? 'text' : 'password';
            ico.className = hidden ? 'fa-solid fa-eye' : 'fa-solid fa-eye-slash';
        });
    });

    // ======================================================================
    // 1. HISTORY-SAFE LOGOUT GUARD (BACK BUTTON REDIRECTS TO MAIN WEBSITE)
    // ======================================================================
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('logged_out') === '1' || sessionStorage.getItem('nhf_just_logged_out') === '1') {
        try {
            window.history.replaceState({ nhfLoggedOutBase: true }, '', '/admin.html?logged_out=1');
            window.history.pushState({ nhfLoggedOutGuard: true }, '', '/admin.html');
        } catch (e) {}
    }

    window.addEventListener('popstate', () => {
        if (!currentUserData && sessionStorage.getItem('nhf_just_logged_out') === '1') {
            window.location.replace('/');
        }
    });

    // Guard against browser Back-Forward Cache (BFCache) restoring logged-in UI after logout
    window.addEventListener('pageshow', async (event) => {
        if (event.persisted || sessionStorage.getItem('nhf_just_logged_out') === '1') {
            try {
                await apiFetch('/api/auth/me');
            } catch (err) {
                if (sessionStorage.getItem('nhf_just_logged_out') === '1') {
                    window.location.replace('/');
                }
            }
        }
    });

    async function handleLogout() {
        try {
            await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
        } catch (e) {}
        currentUserData = null;
        sessionStorage.removeItem('nhf_active_fy');
        sessionStorage.setItem('nhf_just_logged_out', '1');
        window.location.replace('/admin.html?logged_out=1');
    }

    document.getElementById('logout-btn')?.addEventListener('click', handleLogout);
    document.getElementById('sidebar-logout-btn')?.addEventListener('click', handleLogout);

    // ======================================================================
    // 2. SERVER-SIDE CAPTCHA LOADER (LOGIN, FORGOT PW & IN-PORTAL RESET)
    // ======================================================================
    async function loadCaptchaInto(imgId, setter) {
        const img = document.getElementById(imgId);
        if (!img) return;
        try {
            const data = await apiFetch('/api/captcha');
            img.src = data.image_data_uri;
            setter(data.captcha_token);
        } catch (err) {
            console.error('CAPTCHA load failed:', err);
        }
    }

    document.getElementById('refresh-login-captcha-btn')?.addEventListener('click', () =>
        loadCaptchaInto('login-captcha-img', (t) => { loginCaptchaToken = t; })
    );
    document.getElementById('refresh-rec-captcha-btn')?.addEventListener('click', () =>
        loadCaptchaInto('rec-captcha-img', (t) => { recCaptchaToken = t; })
    );
    document.getElementById('rp-refresh-captcha-btn')?.addEventListener('click', () =>
        loadCaptchaInto('rp-forgot-captcha-img', (t) => { rpCaptchaToken = t; })
    );

    // ======================================================================
    // 3. LOGIN & FORGOT PASSWORD FLOWS (UNIFIED EMAIL OR MOBILE)
    // ======================================================================
    const loginScreen = document.getElementById('login-screen');
    const adminWorkspace = document.getElementById('admin-workspace');
    const loginForm = document.getElementById('login-form');
    const recoveryReqForm = document.getElementById('recovery-request-form');
    const recoveryConfForm = document.getElementById('recovery-confirm-form');
    const loginErrorMsg = document.getElementById('login-error-msg');

    document.getElementById('show-recovery-btn')?.addEventListener('click', () => {
        loginForm.classList.add('hidden');
        recoveryConfForm.classList.add('hidden');
        recoveryReqForm.classList.remove('hidden');
        document.getElementById('recovery-status').style.display = 'none';
        document.getElementById('rec-captcha-input').value = '';
        loadCaptchaInto('rec-captcha-img', (t) => { recCaptchaToken = t; });
    });

    document.getElementById('back-to-login-btn')?.addEventListener('click', () => {
        recoveryReqForm.classList.add('hidden');
        recoveryConfForm.classList.add('hidden');
        loginForm.classList.remove('hidden');
        loadCaptchaInto('login-captcha-img', (t) => { loginCaptchaToken = t; });
    });

    document.getElementById('rec-restart-btn')?.addEventListener('click', () => {
        recoveryConfForm.classList.add('hidden');
        recoveryReqForm.classList.remove('hidden');
        loadCaptchaInto('rec-captcha-img', (t) => { recCaptchaToken = t; });
    });

    loginForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        loginErrorMsg.style.display = 'none';

        const btn = document.getElementById('login-submit-btn');
        const origHtml = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Verifying...';

        try {
            await apiFetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    identifier: document.getElementById('login-identifier').value.trim(),
                    password: document.getElementById('login-password').value,
                    captcha_token: loginCaptchaToken,
                    captcha_answer: document.getElementById('login-captcha-input').value.trim()
                })
            });

            sessionStorage.removeItem('nhf_just_logged_out');
            if (window.location.search.includes('logged_out')) {
                try { window.history.replaceState({}, '', '/admin.html'); } catch (e) {}
            }

            await hydrateAuthenticatedWorkspace();
        } catch (err) {
            loginErrorMsg.innerHTML = `<i class="fa-solid fa-circle-xmark"></i> ${escapeHtml(err.message)}`;
            loginErrorMsg.style.display = 'block';
            document.getElementById('login-captcha-input').value = '';
            loadCaptchaInto('login-captcha-img', (t) => { loginCaptchaToken = t; });
        } finally {
            btn.disabled = false;
            btn.innerHTML = origHtml;
        }
    });

    // Forgot Password Step 1: Send OTP
    recoveryReqForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const statusEl = document.getElementById('recovery-status');
        statusEl.style.display = 'none';
        const btn = document.getElementById('rec-send-otp-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending OTP...';

        const identifier = document.getElementById('rec-identifier').value.trim();
        try {
            const res = await apiFetch('/api/auth/forgot-password/request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    identifier,
                    captcha_token: recCaptchaToken,
                    captcha_answer: document.getElementById('rec-captcha-input').value.trim()
                })
            });
            pendingRecoveryIdentifier = identifier;
            document.getElementById('rec-otp-sent-hint').textContent = res.message || 'Verification code sent!';
            recoveryReqForm.classList.add('hidden');
            recoveryConfForm.classList.remove('hidden');
            document.getElementById('rec-otp-code').focus();
        } catch (err) {
            showStatusBox(statusEl, err.message, false);
            document.getElementById('rec-captcha-input').value = '';
            loadCaptchaInto('rec-captcha-img', (t) => { recCaptchaToken = t; });
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // Forgot Password Step 2: Confirm OTP + New Password
    recoveryConfForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const statusEl = document.getElementById('recovery-confirm-status');
        statusEl.style.display = 'none';
        const btn = document.getElementById('rec-confirm-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Updating...';

        try {
            const res = await apiFetch('/api/auth/forgot-password/confirm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    identifier: pendingRecoveryIdentifier,
                    otp: document.getElementById('rec-otp-code').value.trim(),
                    new_password: document.getElementById('rec-new-pw').value,
                    confirm_password: document.getElementById('rec-confirm-pw').value
                })
            });
            showStatusBox(statusEl, res.message || 'Password reset successful!', true);
            setTimeout(() => {
                recoveryConfForm.reset();
                recoveryConfForm.classList.add('hidden');
                loginForm.classList.remove('hidden');
                document.getElementById('login-identifier').value = pendingRecoveryIdentifier;
                document.getElementById('login-password').value = '';
                document.getElementById('login-captcha-input').value = '';
                loadCaptchaInto('login-captcha-img', (t) => { loginCaptchaToken = t; });
            }, 1400);
        } catch (err) {
            showStatusBox(statusEl, err.message, false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ======================================================================
    // 4. WORKSPACE INITIALIZATION, IDENTITY & LEFT SIDEBAR NAVIGATION
    // ======================================================================
    const adminSidebar = document.getElementById('admin-sidebar');
    const sidebarBackdrop = document.getElementById('sidebar-backdrop');
    const ALL_SCREEN_IDS = [
        'dashboard-screen',
        'profile-screen',
        'reset-password-screen',
        'activity-screen',
        'access-screen',
        'content-screen',
        'announcements-screen',
        'media-screen',
        'popup-screen',
        'member-mgmt-screen'
    ];

    function isMobileSidebarMode() {
        return window.innerWidth <= 992;
    }

    function setSidebarVisible(show) {
        if (!adminSidebar) return;
        if (show) {
            adminSidebar.classList.remove('sidebar-collapsed');
            if (isMobileSidebarMode()) sidebarBackdrop?.classList.remove('hidden');
        } else {
            adminSidebar.classList.add('sidebar-collapsed');
            sidebarBackdrop?.classList.add('hidden');
        }
    }

    document.getElementById('sidebar-hide-btn')?.addEventListener('click', () => setSidebarVisible(false));
    sidebarBackdrop?.addEventListener('click', () => setSidebarVisible(false));
    document.querySelectorAll('.sidebar-toggle-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (!adminSidebar || adminSidebar.classList.contains('hidden')) return;
            setSidebarVisible(adminSidebar.classList.contains('sidebar-collapsed'));
        });
    });
    window.addEventListener('resize', () => {
        if (!isMobileSidebarMode()) sidebarBackdrop?.classList.add('hidden');
    });

    function hasWebPerm(key) {
        if (!currentUserData) return false;
        if (currentUserData.is_chairman) return true;
        return !!(currentUserData.permissions && currentUserData.permissions[key]);
    }

    function hasPermissionForScreen(screenId) {
        if (!currentUserData) return false;
        switch (screenId) {
            case 'dashboard-screen':
            case 'profile-screen':
            case 'reset-password-screen': return true;
            case 'activity-screen': return hasWebPerm('activity');
            case 'access-screen': return hasWebPerm('access');
            case 'content-screen': return hasWebPerm('content');
            case 'announcements-screen': return hasWebPerm('announcements');
            case 'media-screen': return hasWebPerm('media');
            case 'popup-screen': return hasWebPerm('popup');
            case 'member-mgmt-screen': return hasWebPerm('members');
            default: return false;
        }
    }

    function updateIdentityUI() {
        if (!currentUserData) return;
        const name = currentUserData.display_name || currentUserData.name || 'Officer';
        const roleLabel = currentUserData.role_label || currentUserData.role || 'Officer';
        const fallbackAvatar = getDefaultAvatar(currentUserData.gender);
        const avatar = currentUserData.photo_url || fallbackAvatar;

        document.getElementById('welcome-message').textContent = `Welcome back, ${name}`;
        document.getElementById('header-officer-name').textContent = name;
        document.getElementById('role-badge').textContent = roleLabel;
        document.getElementById('sidebar-user-name').textContent = name;
        document.getElementById('sidebar-role-badge').textContent = roleLabel;

        ['header-officer-avatar', 'sidebar-user-avatar', 'profile-banner-avatar'].forEach((id) => {
            const img = document.getElementById(id);
            if (img) {
                img.src = avatar;
                img.onerror = () => { img.src = fallbackAvatar; };
            }
        });

        // Populate My Profile Banner & Form
        document.getElementById('profile-banner-name').textContent = name;
        document.getElementById('profile-banner-role').textContent = roleLabel;
        document.getElementById('profile-banner-meta').textContent =
            `Email: ${currentUserData.email || '—'}  •  Mobile: ${currentUserData.mobile_number || 'Not Set'}`;

        document.getElementById('prof-name').value = currentUserData.name || '';
        document.getElementById('prof-email').value = currentUserData.email || '';
        document.getElementById('prof-mobile').value = currentUserData.mobile_number || '';
        const profGenderEl = document.getElementById('prof-gender');
        if (profGenderEl) profGenderEl.value = currentUserData.gender || '';
    }

    async function hydrateAuthenticatedWorkspace() {
        const me = await apiFetch('/api/auth/me');
        currentUserData = me.user;
        currentErpLevels = me.erp_levels || {};
        hasErpAccess = !!me.has_erp_access;

        erpRolePolicyMap = {};
        (me.role_policies || []).forEach((p) => {
            erpRolePolicyMap[String(p.role_key || '').toLowerCase()] = p;
        });

        loginScreen.classList.add('hidden');
        adminWorkspace.classList.remove('hidden');

        updateIdentityUI();

        const isChair = !!currentUserData.is_chairman;
        const canGov = isChair || hasWebPerm('governance');

        const firstErp = isChair
            ? ERP_MODULE_DEFS[0]
            : ERP_MODULE_DEFS.find((m) => (currentErpLevels[m.key] || 'none') !== 'none');
        const erpHref = firstErp ? firstErp.href : 'office/mis.html';

        // Cards visibility
        const visMap = {
            'card-office-erp': hasErpAccess,
            'card-governance': canGov,
            'card-activity': hasWebPerm('activity'),
            'card-access': hasWebPerm('access'),
            'card-content': hasWebPerm('content'),
            'card-announcements': hasWebPerm('announcements'),
            'card-media': hasWebPerm('media'),
            'card-popup': hasWebPerm('popup'),
            'card-members': hasWebPerm('members'),
            'side-nav-office-erp': hasErpAccess,
            'side-nav-governance': canGov,
            'side-erp-section-label': hasErpAccess || canGov,
            'side-nav-activity': hasWebPerm('activity'),
            'side-nav-access': hasWebPerm('access'),
            'side-nav-content': hasWebPerm('content'),
            'side-nav-announcements': hasWebPerm('announcements'),
            'side-nav-media': hasWebPerm('media'),
            'side-nav-popup': hasWebPerm('popup'),
            'side-nav-members': hasWebPerm('members'),
            'access-role-templates-link': canGov
        };

        Object.entries(visMap).forEach(([id, show]) => {
            document.getElementById(id)?.classList.toggle('hidden', !show);
        });

        document.getElementById('open-office-erp-btn')?.setAttribute('href', erpHref);
        document.getElementById('side-nav-office-erp')?.setAttribute('href', erpHref);

        // Only Chairman can delegate Governance permission
        document.getElementById('perm-governance-wrap')?.classList.toggle('hidden', !isChair);

        if (hasWebPerm('members')) {
            runExpirySync(false);
        }

        navigateToScreen('dashboard-screen');
    }

    let ckContentInit = false;
    let ckNoticeInit = false;

    async function navigateToScreen(screenId) {
        if (!hasPermissionForScreen(screenId)) return;

        ALL_SCREEN_IDS.forEach((id) => document.getElementById(id)?.classList.add('hidden'));
        document.getElementById(screenId)?.classList.remove('hidden');
        currentScreenId = screenId;

        if (screenId === 'dashboard-screen') {
            adminSidebar?.classList.add('hidden');
            sidebarBackdrop?.classList.add('hidden');
        } else if (adminSidebar) {
            const wasHidden = adminSidebar.classList.contains('hidden');
            adminSidebar.classList.remove('hidden');
            if (wasHidden) setSidebarVisible(!isMobileSidebarMode());
            else if (isMobileSidebarMode()) setSidebarVisible(false);
        }

        document.querySelectorAll('.sidebar-nav-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.target === screenId);
        });
        window.scrollTo({ top: 0, behavior: 'instant' });

        if (screenId === 'activity-screen') loadActivityLogs();
        else if (screenId === 'access-screen') loadUsers();
        else if (screenId === 'content-screen') {
            if (!ckContentInit && typeof CKEDITOR !== 'undefined') {
                CKEDITOR.replace('section-content', { versionCheck: false });
                ckContentInit = true;
            }
        } else if (screenId === 'announcements-screen') {
            if (!ckNoticeInit && typeof CKEDITOR !== 'undefined') {
                CKEDITOR.replace('notice-content', { versionCheck: false });
                ckNoticeInit = true;
            }
            loadAnnouncements();
        } else if (screenId === 'media-screen') loadTeam();
        else if (screenId === 'popup-screen') loadPopupSettings();
        else if (screenId === 'member-mgmt-screen') loadMembersBootstrap();
        else if (screenId === 'profile-screen') updateIdentityUI();
        else if (screenId === 'reset-password-screen') {
            document.getElementById('reset-password-form')?.reset();
            document.getElementById('rp-status-msg').style.display = 'none';
            document.getElementById('rp-inline-forgot-box')?.classList.add('hidden');
            updatePasswordStrengthMeter('');
        }
    }

    // Bind navigation buttons
    document.querySelectorAll('.sidebar-nav-btn[data-target]').forEach((btn) => {
        btn.addEventListener('click', () => navigateToScreen(btn.dataset.target));
    });
    document.querySelectorAll('.nav-back-home').forEach((btn) => {
        btn.addEventListener('click', () => navigateToScreen('dashboard-screen'));
    });

    document.getElementById('sidebar-profile-trigger')?.addEventListener('click', () => navigateToScreen('profile-screen'));
    document.getElementById('header-profile-chip')?.addEventListener('click', () => navigateToScreen('profile-screen'));
    document.getElementById('open-profile-card-btn')?.addEventListener('click', () => navigateToScreen('profile-screen'));
    document.getElementById('open-resetpw-card-btn')?.addEventListener('click', () => navigateToScreen('reset-password-screen'));
    document.getElementById('dash-reset-pw-btn')?.addEventListener('click', () => navigateToScreen('reset-password-screen'));
    document.getElementById('profile-goto-resetpw-btn')?.addEventListener('click', () => navigateToScreen('reset-password-screen'));

    document.getElementById('view-activity-btn')?.addEventListener('click', () => navigateToScreen('activity-screen'));
    document.getElementById('manage-access-btn')?.addEventListener('click', () => navigateToScreen('access-screen'));
    document.getElementById('manage-content-btn')?.addEventListener('click', () => navigateToScreen('content-screen'));
    document.getElementById('manage-notices-btn')?.addEventListener('click', () => navigateToScreen('announcements-screen'));
    document.getElementById('manage-media-btn')?.addEventListener('click', () => navigateToScreen('media-screen'));
    document.getElementById('manage-popup-btn')?.addEventListener('click', () => navigateToScreen('popup-screen'));
    document.getElementById('manage-members-btn')?.addEventListener('click', () => navigateToScreen('member-mgmt-screen'));

    // ======================================================================
    // 5. MY PROFILE & IN-PORTAL RESET PASSWORD (+ INLINE FORGOT PASSWORD)
    // ======================================================================
    document.getElementById('profile-update-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const statusEl = document.getElementById('profile-status-msg');
        statusEl.style.display = 'none';
        const btn = document.getElementById('save-profile-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const fd = new FormData();
            fd.append('name', document.getElementById('prof-name').value.trim());
            fd.append('gender', document.getElementById('prof-gender')?.value || '');
            fd.append('email', document.getElementById('prof-email').value.trim());
            fd.append('mobile_number', document.getElementById('prof-mobile').value.trim());
            const photoFile = document.getElementById('prof-photo').files[0];
            if (photoFile) fd.append('photo', photoFile);

            const res = await apiFetch('/api/auth/profile', { method: 'PUT', body: fd });
            currentUserData = res.user;
            document.getElementById('prof-photo').value = '';
            updateIdentityUI();
            showStatusBox(statusEl, 'Your profile has been updated successfully!', true);
        } catch (err) {
            showStatusBox(statusEl, err.message, false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // Live Password Strength Meter
    function updatePasswordStrengthMeter(pw) {
        const fill = document.getElementById('rp-strength-fill');
        const txt = document.getElementById('rp-strength-text');
        if (!fill || !txt) return;
        if (!pw) {
            fill.style.width = '0%';
            txt.textContent = '';
            return;
        }
        let score = 0;
        if (pw.length >= 8) score++;
        if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
        if (/\d/.test(pw)) score++;
        if (/[^A-Za-z0-9]/.test(pw)) score++;

        const levels = [
            { w: '25%', c: '#dc2626', t: 'Weak — Use at least 8 characters with letters & numbers' },
            { w: '50%', c: '#d97706', t: 'Fair — Add uppercase letters or symbols' },
            { w: '75%', c: '#0089A7', t: 'Good — Strong password' },
            { w: '100%', c: '#059669', t: 'Excellent — Very strong password' }
        ];
        const lv = levels[Math.max(0, Math.min(score - 1, 3))];
        fill.style.width = lv.w;
        fill.style.backgroundColor = lv.c;
        txt.style.color = lv.c;
        txt.textContent = lv.t;
    }

    document.getElementById('rp-new')?.addEventListener('input', (e) => updatePasswordStrengthMeter(e.target.value));

    document.getElementById('reset-password-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const statusEl = document.getElementById('rp-status-msg');
        statusEl.style.display = 'none';
        const btn = document.getElementById('rp-submit-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Updating...';

        try {
            const res = await apiFetch('/api/auth/reset-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    current_password: document.getElementById('rp-current').value,
                    new_password: document.getElementById('rp-new').value,
                    confirm_password: document.getElementById('rp-confirm').value
                })
            });
            e.target.reset();
            updatePasswordStrengthMeter('');
            showStatusBox(statusEl, res.message || 'Password updated successfully!', true);
        } catch (err) {
            showStatusBox(statusEl, err.message, false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // Inline Forgot Current Password inside Reset Password page
    document.getElementById('rp-forgot-inline-btn')?.addEventListener('click', () => {
        const box = document.getElementById('rp-inline-forgot-box');
        box.classList.toggle('hidden');
        if (!box.classList.contains('hidden')) {
            document.getElementById('rp-forgot-status').style.display = 'none';
            document.getElementById('rp-otp-confirm-area').classList.add('hidden');
            document.getElementById('rp-forgot-captcha-input').value = '';
            loadCaptchaInto('rp-forgot-captcha-img', (t) => { rpCaptchaToken = t; });
        }
    });

    document.getElementById('rp-send-otp-btn')?.addEventListener('click', async () => {
        const statusEl = document.getElementById('rp-forgot-status');
        statusEl.style.display = 'none';
        const btn = document.getElementById('rp-send-otp-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending...';

        try {
            const res = await apiFetch('/api/auth/forgot-password/request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    identifier: currentUserData.email,
                    captcha_token: rpCaptchaToken,
                    captcha_answer: document.getElementById('rp-forgot-captcha-input').value.trim()
                })
            });
            showStatusBox(statusEl, res.message || 'OTP sent to your registered email.', true);
            document.getElementById('rp-otp-confirm-area').classList.remove('hidden');
        } catch (err) {
            showStatusBox(statusEl, err.message, false);
            document.getElementById('rp-forgot-captcha-input').value = '';
            loadCaptchaInto('rp-forgot-captcha-img', (t) => { rpCaptchaToken = t; });
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('rp-otp-confirm-btn')?.addEventListener('click', async () => {
        const statusEl = document.getElementById('rp-forgot-status');
        statusEl.style.display = 'none';
        const btn = document.getElementById('rp-otp-confirm-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Resetting...';

        try {
            const res = await apiFetch('/api/auth/forgot-password/confirm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    identifier: currentUserData.email,
                    otp: document.getElementById('rp-otp-input').value.trim(),
                    new_password: document.getElementById('rp-otp-new-pw').value,
                    confirm_password: document.getElementById('rp-otp-confirm-pw').value
                })
            });
            showStatusBox(statusEl, res.message || 'Password updated successfully!', true);
            document.getElementById('rp-otp-confirm-area').classList.add('hidden');
        } catch (err) {
            showStatusBox(statusEl, err.message, false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ======================================================================
    // 6. MODULE: SYSTEM ACTIVITY LOG
    // ======================================================================
    const activityTableBody = document.getElementById('activity-table-body');
    const selectAllLogsCb = document.getElementById('select-all-logs');
    const deleteSelectedLogsBtn = document.getElementById('delete-selected-activity-btn');

    function syncActivityDeleteBtn() {
        const checked = document.querySelectorAll('.log-checkbox:checked').length;
        deleteSelectedLogsBtn?.classList.toggle('hidden', checked === 0);
    }

    async function loadActivityLogs() {
        if (!activityTableBody) return;
        activityTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Loading...</td></tr>';
        try {
            const data = await apiFetch('/api/admin/activity');
            const logs = data.logs || [];
            if (selectAllLogsCb) selectAllLogsCb.checked = false;
            syncActivityDeleteBtn();

            if (logs.length === 0) {
                activityTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#64748b; padding:20px;">No activity logged yet.</td></tr>';
                return;
            }
            activityTableBody.innerHTML = logs.map((log) => {
                const dt = new Date(log.created_at);
                return `
                    <tr>
                        <td style="text-align:center;"><input type="checkbox" class="log-checkbox" value="${escapeHtml(log.id)}"></td>
                        <td><span style="font-size:0.84rem; color:#64748b;">${dt.toLocaleDateString('en-GB')}<br>${dt.toLocaleTimeString()}</span></td>
                        <td>
                            <div style="font-weight:700; color:var(--navy);">${escapeHtml(log.user_name || 'Officer')}</div>
                            <small style="text-transform:capitalize; color:#64748b;">${escapeHtml(log.role || '')}</small>
                        </td>
                        <td><span class="badge">${escapeHtml(log.action)}</span></td>
                        <td style="font-size:0.9rem;">${escapeHtml(log.details)}</td>
                    </tr>`;
            }).join('');
        } catch (err) {
            activityTableBody.innerHTML = `<tr><td colspan="5" style="color:#dc2626;">${escapeHtml(err.message)}</td></tr>`;
        }
    }

    selectAllLogsCb?.addEventListener('change', (e) => {
        document.querySelectorAll('.log-checkbox').forEach((cb) => { cb.checked = e.target.checked; });
        syncActivityDeleteBtn();
    });
    activityTableBody?.addEventListener('change', (e) => {
        if (e.target.classList.contains('log-checkbox')) syncActivityDeleteBtn();
    });

    deleteSelectedLogsBtn?.addEventListener('click', async () => {
        const ids = Array.from(document.querySelectorAll('.log-checkbox:checked')).map((cb) => cb.value);
        if (!ids.length || !confirm(`Delete ${ids.length} selected log(s)?`)) return;
        await apiFetch('/api/admin/activity/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids })
        });
        loadActivityLogs();
    });

    document.getElementById('clear-activity-btn')?.addEventListener('click', async () => {
        if (!confirm('Permanently delete ALL activity logs?')) return;
        await apiFetch('/api/admin/activity/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clear_all: true })
        });
        loadActivityLogs();
    });

    // ======================================================================
    // 7. MODULE: MANAGE TEAM ACCESS (IMMUTABLE CHAIRMAN-FOUNDER SUPER-ADMIN)
    // ======================================================================
    const addUserForm = document.getElementById('add-user-form');
    const userTableBody = document.getElementById('user-table-body');
    const newUserRoleSelect = document.getElementById('new-user-role');
    const customRoleGroup = document.getElementById('custom-role-group');
    const customRoleInput = document.getElementById('custom-role-input');
    const permDigitalOfficeCb = document.getElementById('perm-digital-office');
    const erpPermBox = document.getElementById('erp-perm-box');

    let allUsersCache = [];

    function syncErpPermBox(autoReset = false) {
        const on = !!(permDigitalOfficeCb && permDigitalOfficeCb.checked);
        erpPermBox?.classList.toggle('hidden', !on);
        if (on && autoReset) {
            const allNone = ERP_MODULE_DEFS.every((m) => document.getElementById(`perm-erp-${m.key}`)?.value === 'none');
            if (allNone) setErpSelectValues({});
        }
    }
    permDigitalOfficeCb?.addEventListener('change', () => syncErpPermBox(true));

    function setErpSelectValues(erpObj = {}) {
        ERP_MODULE_DEFS.forEach((m) => {
            const el = document.getElementById(`perm-erp-${m.key}`);
            if (el) el.value = (erpObj && erpObj[m.key]) ? erpObj[m.key] : 'inherit';
        });
    }

    function getErpSelectValues() {
        const enabled = !!(permDigitalOfficeCb && permDigitalOfficeCb.checked);
        const out = {};
        ERP_MODULE_DEFS.forEach((m) => {
            const el = document.getElementById(`perm-erp-${m.key}`);
            out[m.key] = enabled ? (el ? el.value : 'inherit') : 'none';
        });
        return out;
    }

    newUserRoleSelect?.addEventListener('change', () => {
        const isCustom = newUserRoleSelect.value === 'custom';
        customRoleGroup?.classList.toggle('hidden', !isCustom);
        if (customRoleInput) customRoleInput.required = isCustom;
    });

    document.getElementById('apply-role-template-btn')?.addEventListener('click', () => {
        const selRole = newUserRoleSelect.value === 'custom' ? customRoleInput.value.trim() : newUserRoleSelect.value;
        const policy = erpRolePolicyMap[String(selRole || '').toLowerCase()];
        if (!policy) {
            alert('No saved Role Template found for this role yet.');
            return;
        }
        const wp = policy.website_permissions || {};
        document.getElementById('perm-content').checked = !!wp.content;
        document.getElementById('perm-announcements').checked = !!wp.announcements;
        document.getElementById('perm-media').checked = !!wp.media;
        document.getElementById('perm-popup').checked = !!wp.popup;
        document.getElementById('perm-members').checked = !!wp.members;
        setErpSelectValues({});
    });

    function resetUserForm() {
        addUserForm?.reset();
        document.getElementById('edit-target-user-id').value = '';
        document.getElementById('access-form-title').textContent = 'Authorize New Officer';
        document.getElementById('new-user-password-label').textContent = 'Initial Password *';
        document.getElementById('new-user-password').required = true;
        document.getElementById('new-user-role').disabled = false;
        document.getElementById('access-permissions-group').classList.remove('hidden');
        document.getElementById('cancel-user-edit-btn').classList.add('hidden');
        document.getElementById('save-user-btn').innerHTML = '<i class="fa-solid fa-user-plus"></i> Save Officer';
        customRoleGroup?.classList.add('hidden');
        if (customRoleInput) customRoleInput.required = false;
        if (permDigitalOfficeCb) permDigitalOfficeCb.checked = false;
        setErpSelectValues({});
        syncErpPermBox(false);
    }

    document.getElementById('cancel-user-edit-btn')?.addEventListener('click', resetUserForm);

    async function loadUsers() {
        if (!userTableBody) return;
        userTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;">Loading officers...</td></tr>';
        try {
            const data = await apiFetch('/api/admin/users');
            allUsersCache = data.users || [];
            erpRolePolicyMap = {};
            (data.role_policies || []).forEach((p) => {
                erpRolePolicyMap[String(p.role_key || '').toLowerCase()] = p;
            });

            userTableBody.innerHTML = allUsersCache.map((u) => {
                const fallbackAvatar = getDefaultAvatar(u.gender);
                const avatar = u.photo_url || fallbackAvatar;
                let permHtml = '';
                if (u.is_chairman) {
                    permHtml = '<div class="perm-group-row"><span class="perm-pill perm-pill-all"><i class="fa-solid fa-crown" style="margin-right:4px;"></i> Super Owner • All Access</span></div>';
                } else {
                    const p = u.permissions || {};
                    const webList = [];
                    if (p.content) webList.push('Content');
                    if (p.announcements) webList.push('Notices');
                    if (p.media) webList.push('Media');
                    if (p.popup) webList.push('Popup');
                    if (p.members) webList.push('Members');
                    if (p.activity) webList.push('Activity Log');
                    if (p.access) webList.push('Team Access');
                    if (p.governance) webList.push('Governance');

                    const erpList = [];
                    if (p.digital_office !== false) {
                        const rolePol = erpRolePolicyMap[String(u.role || '').toLowerCase()]?.erp_permissions || {};
                        ERP_MODULE_DEFS.forEach((m) => {
                            const ov = p.erp && p.erp[m.key];
                            const lvl = (ov && ov !== 'inherit') ? ov : (rolePol[m.key] || 'none');
                            if (lvl && lvl !== 'none') erpList.push(`${m.label}: ${lvl}`);
                        });
                    }

                    const rows = [];
                    if (webList.length) {
                        rows.push(`<div class="perm-group-row"><span class="perm-group-label">Portal:</span>${webList.map((w) => `<span class="perm-pill perm-pill-web">${escapeHtml(w)}</span>`).join('')}</div>`);
                    }
                    if (erpList.length) {
                        rows.push(`<div class="perm-group-row"><span class="perm-group-label">ERP:</span>${erpList.map((x) => `<span class="perm-pill perm-pill-erp">${escapeHtml(x)}</span>`).join('')}</div>`);
                    }
                    permHtml = rows.length ? rows.join('') : '<span class="perm-pill perm-pill-none">No Modules</span>';
                }

                // Chairman-Founder is strictly protected from other admins
                let actionsHtml = '';
                if (u.is_chairman) {
                    actionsHtml = currentUserData.is_chairman
                        ? `<div class="action-btn-group"><span class="perm-pill perm-pill-all">Immutable</span><button type="button" class="btn btn-outline btn-sm edit-officer-btn" data-uid="${escapeHtml(u.user_id)}"><i class="fa-solid fa-pen"></i> Edit Profile</button></div>`
                        : `<span class="perm-pill perm-pill-all"><i class="fa-solid fa-shield-halved" style="margin-right:4px;"></i> Protected Super-Admin</span>`;
                } else {
                    actionsHtml = `
                        <div class="action-btn-group">
                            <button type="button" class="btn btn-outline btn-sm edit-officer-btn" data-uid="${escapeHtml(u.user_id)}"><i class="fa-solid fa-pen"></i> Edit</button>
                            <button type="button" class="btn btn-danger btn-sm del-officer-btn" data-uid="${escapeHtml(u.user_id)}"><i class="fa-solid fa-trash"></i></button>
                        </div>`;
                }

                return `
                    <tr>
                        <td>
                            <div style="display:flex; align-items:center; gap:10px;">
                                <img src="${escapeHtml(avatar)}" style="width:42px; height:42px; border-radius:50%; object-fit:cover; border:2px solid var(--teal); flex-shrink:0;" onerror="this.src='${fallbackAvatar}'">
                                <div>
                                    <div style="font-weight:800; color:var(--navy);">${escapeHtml(u.display_name)}</div>
                                    <span class="badge" style="font-size:0.68rem; padding:2px 8px;">${escapeHtml(u.role_label)}</span>
                                </div>
                            </div>
                        </td>
                        <td>
                            <div style="font-weight:600; font-size:0.86rem;"><i class="fa-solid fa-envelope text-primary"></i> ${escapeHtml(u.email || '—')}</div>
                            <div style="font-size:0.82rem; color:#64748b;"><i class="fa-solid fa-phone"></i> ${escapeHtml(u.mobile_number || 'Not Set')}</div>
                        </td>
                        <td><div class="perm-cell-stack">${permHtml}</div></td>
                        <td>${actionsHtml}</td>
                    </tr>`;
            }).join('');
        } catch (err) {
            userTableBody.innerHTML = `<tr><td colspan="4" style="color:#dc2626;">${escapeHtml(err.message)}</td></tr>`;
        }
    }

    addUserForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const targetUid = document.getElementById('edit-target-user-id').value;
        const isEdit = !!targetUid;
        const btn = document.getElementById('save-user-btn');
        const orig = btn.innerHTML;

        const selRole = newUserRoleSelect.disabled ? 'chairman' : (newUserRoleSelect.value === 'custom' ? customRoleInput.value.trim() : newUserRoleSelect.value);
        if (!selRole) { alert('Please select a role.'); return; }

        const perms = {
            content: document.getElementById('perm-content').checked,
            announcements: document.getElementById('perm-announcements').checked,
            media: document.getElementById('perm-media').checked,
            popup: document.getElementById('perm-popup').checked,
            members: document.getElementById('perm-members').checked,
            activity: document.getElementById('perm-activity').checked,
            access: document.getElementById('perm-access').checked,
            governance: currentUserData.is_chairman ? document.getElementById('perm-governance').checked : false,
            digital_office: !!permDigitalOfficeCb?.checked,
            erp: getErpSelectValues()
        };

        const fd = new FormData();
        fd.append('name', document.getElementById('new-user-name').value.trim());
        fd.append('gender', document.getElementById('new-user-gender')?.value || '');
        fd.append('email', document.getElementById('new-user-email').value.trim());
        fd.append('mobile_number', document.getElementById('new-user-mobile').value.trim());
        fd.append('role', selRole);
        fd.append('permissions_json', JSON.stringify(perms));

        const pwVal = document.getElementById('new-user-password').value;
        if (isEdit) fd.append('new_password', pwVal);
        else fd.append('password', pwVal);

        const photoFile = document.getElementById('new-user-photo').files[0];
        if (photoFile) fd.append('photo', photoFile);

        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
        try {
            if (isEdit) {
                await apiFetch(`/api/admin/users/${encodeURIComponent(targetUid)}`, { method: 'PUT', body: fd });
            } else {
                await apiFetch('/api/admin/users', { method: 'POST', body: fd });
            }
            resetUserForm();
            await loadUsers();
            // Refresh own profile header if Chairman edited self
            if (targetUid === currentUserData.user_id) {
                const me = await apiFetch('/api/auth/me');
                currentUserData = me.user;
                updateIdentityUI();
            }
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    userTableBody?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.edit-officer-btn');
        const delBtn = e.target.closest('.del-officer-btn');

        if (editBtn) {
            const u = allUsersCache.find((x) => x.user_id === editBtn.dataset.uid);
            if (!u) return;
            resetUserForm();
            document.getElementById('edit-target-user-id').value = u.user_id;
            document.getElementById('access-form-title').textContent = `Edit Officer — ${u.display_name}`;
            document.getElementById('new-user-name').value = u.name || '';
            const gSel = document.getElementById('new-user-gender');
            if (gSel) gSel.value = u.gender || '';
            document.getElementById('new-user-email').value = u.email || '';
            document.getElementById('new-user-mobile').value = u.mobile_number || '';
            document.getElementById('new-user-password-label').textContent = 'Reset Password (Leave blank to keep current)';
            document.getElementById('new-user-password').required = false;
            document.getElementById('new-user-password').value = '';
            document.getElementById('cancel-user-edit-btn').classList.remove('hidden');
            document.getElementById('save-user-btn').innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Update Officer';

            if (u.is_chairman) {
                newUserRoleSelect.disabled = true;
                document.getElementById('access-permissions-group').classList.add('hidden');
            } else {
                newUserRoleSelect.disabled = false;
                document.getElementById('access-permissions-group').classList.remove('hidden');
                const lowRole = String(u.role || '').toLowerCase();
                if (PRESET_ROLES.includes(lowRole)) {
                    newUserRoleSelect.value = lowRole;
                    customRoleGroup.classList.add('hidden');
                    customRoleInput.required = false;
                } else {
                    newUserRoleSelect.value = 'custom';
                    customRoleGroup.classList.remove('hidden');
                    customRoleInput.required = true;
                    customRoleInput.value = u.role || '';
                }
                const p = u.permissions || {};
                document.getElementById('perm-content').checked = !!p.content;
                document.getElementById('perm-announcements').checked = !!p.announcements;
                document.getElementById('perm-media').checked = !!p.media;
                document.getElementById('perm-popup').checked = !!p.popup;
                document.getElementById('perm-members').checked = !!p.members;
                document.getElementById('perm-activity').checked = !!p.activity;
                document.getElementById('perm-access').checked = !!p.access;
                document.getElementById('perm-governance').checked = !!p.governance;
                permDigitalOfficeCb.checked = !!p.digital_office;
                setErpSelectValues(p.erp || {});
                syncErpPermBox(false);
            }
            addUserForm.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (delBtn) {
            const u = allUsersCache.find((x) => x.user_id === delBtn.dataset.uid);
            if (!u || !confirm(`Permanently revoke access for ${u.display_name}?`)) return;
            try {
                await apiFetch(`/api/admin/users/${encodeURIComponent(u.user_id)}`, { method: 'DELETE' });
                loadUsers();
            } catch (err) {
                alert(err.message);
            }
        }
    });

    // ======================================================================
    // 8. MODULE: WEBSITE CONTENT MANAGER
    // ======================================================================
    const contentSectionSelect = document.getElementById('content-section');
    const contentStatus = document.getElementById('content-status');

    contentSectionSelect?.addEventListener('change', async (e) => {
        const sec = e.target.value;
        contentStatus.style.display = 'none';
        if (ckContentInit) CKEDITOR.instances['section-content'].setData('Loading...');
        try {
            const res = await apiFetch(`/api/admin/content/${encodeURIComponent(sec)}`);
            if (ckContentInit) CKEDITOR.instances['section-content'].setData(res.content || '');
            else document.getElementById('section-content').value = res.content || '';
        } catch (err) {
            showStatusBox(contentStatus, err.message, false);
        }
    });

    document.getElementById('content-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const sec = contentSectionSelect.value;
        const htmlVal = ckContentInit
            ? CKEDITOR.instances['section-content'].getData()
            : document.getElementById('section-content').value;
        const btn = document.getElementById('save-content-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            await apiFetch(`/api/admin/content/${encodeURIComponent(sec)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content: htmlVal })
            });
            showStatusBox(contentStatus, 'Website content saved successfully!', true);
        } catch (err) {
            showStatusBox(contentStatus, err.message, false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ======================================================================
    // 9. MODULE: ANNOUNCEMENTS
    // ======================================================================
    const annForm = document.getElementById('announcement-form');
    const annCatSel = document.getElementById('notice-category');
    const annPdfGroup = document.getElementById('pdf-upload-group');
    const annStatus = document.getElementById('notice-status');
    const annTableBody = document.getElementById('announcement-table-body');
    let editingNoticeId = null;
    let editingNoticeFileUrl = '';
    let announcementsCache = [];

    function resetNoticeForm() {
        annForm?.reset();
        editingNoticeId = null;
        editingNoticeFileUrl = '';
        annPdfGroup?.classList.remove('hidden');
        document.getElementById('post-notice-btn').innerHTML = '<i class="fa-solid fa-paper-plane"></i> Publish';
        document.getElementById('cancel-notice-edit-btn')?.remove();
        if (ckNoticeInit) CKEDITOR.instances['notice-content'].setData('');
    }

    annCatSel?.addEventListener('change', (e) => {
        const isEv = e.target.value === 'Event';
        annPdfGroup?.classList.toggle('hidden', isEv);
        if (isEv) document.getElementById('notice-pdf').value = '';
    });

    async function loadAnnouncements() {
        if (!annTableBody) return;
        const res = await apiFetch('/api/admin/announcements');
        announcementsCache = res.announcements || [];
        annTableBody.innerHTML = announcementsCache.map((item) => `
            <tr>
                <td><span class="badge">${escapeHtml(item.category)}</span></td>
                <td style="font-weight:700; color:var(--navy);">${escapeHtml(item.title)}</td>
                <td>
                    <div class="action-btn-group">
                        <button type="button" class="btn btn-outline btn-sm edit-ann-btn" data-id="${escapeHtml(item.id)}">Edit</button>
                        <button type="button" class="btn btn-danger btn-sm del-ann-btn" data-id="${escapeHtml(item.id)}">Delete</button>
                    </div>
                </td>
            </tr>`).join('') || '<tr><td colspan="3" style="text-align:center;">No announcements published yet.</td></tr>';
    }

    annForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        annStatus.style.display = 'none';
        const btn = document.getElementById('post-notice-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const fd = new FormData();
            fd.append('category', annCatSel.value);
            fd.append('title', document.getElementById('notice-title').value.trim());
            fd.append('content', ckNoticeInit ? CKEDITOR.instances['notice-content'].getData() : document.getElementById('notice-content').value);
            if (editingNoticeId) fd.append('keep_file_url', editingNoticeFileUrl || '');
            const pdfFile = document.getElementById('notice-pdf').files[0];
            if (pdfFile && annCatSel.value !== 'Event') fd.append('pdf', pdfFile);

            if (editingNoticeId) {
                await apiFetch(`/api/admin/announcements/${encodeURIComponent(editingNoticeId)}`, { method: 'PUT', body: fd });
            } else {
                await apiFetch('/api/admin/announcements', { method: 'POST', body: fd });
            }
            showStatusBox(annStatus, 'Announcement saved successfully!', true);
            resetNoticeForm();
            loadAnnouncements();
        } catch (err) {
            showStatusBox(annStatus, err.message, false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    annTableBody?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.edit-ann-btn');
        const delBtn = e.target.closest('.del-ann-btn');

        if (editBtn) {
            const item = announcementsCache.find((x) => String(x.id) === String(editBtn.dataset.id));
            if (!item) return;
            editingNoticeId = item.id;
            editingNoticeFileUrl = item.file_url || '';
            annCatSel.value = item.category;
            annPdfGroup.classList.toggle('hidden', item.category === 'Event');
            document.getElementById('notice-title').value = item.title || '';
            if (ckNoticeInit) CKEDITOR.instances['notice-content'].setData(item.content || '');
            const postBtn = document.getElementById('post-notice-btn');
            postBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Update';
            if (!document.getElementById('cancel-notice-edit-btn')) {
                const cBtn = document.createElement('button');
                cBtn.type = 'button';
                cBtn.id = 'cancel-notice-edit-btn';
                cBtn.className = 'btn btn-outline';
                cBtn.style.cssText = 'width:auto; margin-left:10px;';
                cBtn.innerHTML = '<i class="fa-solid fa-xmark"></i> Cancel';
                cBtn.addEventListener('click', resetNoticeForm);
                postBtn.parentNode.insertBefore(cBtn, postBtn.nextSibling);
            }
            annForm.scrollIntoView({ behavior: 'smooth' });
        }

        if (delBtn) {
            if (!confirm('Delete this announcement permanently?')) return;
            await apiFetch(`/api/admin/announcements/${encodeURIComponent(delBtn.dataset.id)}`, { method: 'DELETE' });
            loadAnnouncements();
        }
    });

    // ======================================================================
    // 10. MODULE: MEDIA & TEAM (DRAG-AND-DROP REORDER + SEQUENCE-LOCKED EDIT)
    // ======================================================================
    const teamForm = document.getElementById('team-form');
    const teamTableBody = document.getElementById('team-table-body');
    const teamStatus = document.getElementById('team-status');
    const teamOrderStatus = document.getElementById('team-order-status');
    let teamCache = [];
    let editingTeamId = null;
    let draggedTeamId = null;

    function resetTeamForm() {
        teamForm?.reset();
        editingTeamId = null;
        document.getElementById('team-form-title').textContent = 'Add Team Member';
        document.getElementById('team-photo-label').textContent = 'Profile Photo *';
        document.getElementById('team-photo').required = true;
        document.getElementById('team-current-photo-preview').classList.add('hidden');
        document.getElementById('save-team-btn').innerHTML = '<i class="fa-solid fa-upload"></i> Upload';
        document.getElementById('cancel-team-edit-btn')?.remove();
    }

    async function persistTeamOrder() {
        const orderedIds = Array.from(teamTableBody.querySelectorAll('tr.team-drag-row'))
            .map((tr) => parseInt(tr.dataset.id, 10))
            .filter((n) => !isNaN(n));
        if (!orderedIds.length) return;

        // Re-number sequence pills immediately
        teamTableBody.querySelectorAll('tr.team-drag-row').forEach((tr, i) => {
            const pill = tr.querySelector('.seq-pill');
            if (pill) pill.textContent = `#${i + 1}`;
        });

        if (teamOrderStatus) teamOrderStatus.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving order...';
        try {
            await apiFetch('/api/admin/team/reorder', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ordered_ids: orderedIds })
            });
            // Sync local cache to match new order
            const byId = new Map(teamCache.map((m) => [Number(m.id), m]));
            teamCache = orderedIds.map((id, idx) => ({ ...byId.get(id), display_order: idx + 1 }));
            if (teamOrderStatus) teamOrderStatus.innerHTML = '<i class="fa-solid fa-circle-check" style="color:#059669;"></i> Sequence saved!';
            setTimeout(() => { if (teamOrderStatus) teamOrderStatus.textContent = ''; }, 2400);
        } catch (err) {
            if (teamOrderStatus) teamOrderStatus.textContent = 'Error saving order';
            alert(err.message);
        }
    }

    function renderTeamTable() {
        if (!teamTableBody) return;
        if (teamCache.length === 0) {
            teamTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center;">No team profiles added yet.</td></tr>';
            return;
        }
        teamTableBody.innerHTML = teamCache.map((m, idx) => `
            <tr class="team-drag-row" draggable="true" data-id="${escapeHtml(m.id)}">
                <td>
                    <span class="drag-handle" title="Drag to reorder">
                        <i class="fa-solid fa-grip-vertical"></i>
                        <span class="seq-pill">#${idx + 1}</span>
                    </span>
                </td>
                <td><img src="${escapeHtml(m.image_url)}" style="width:44px; height:44px; border-radius:50%; object-fit:cover; border:2px solid var(--teal);"></td>
                <td style="font-weight:800; color:var(--navy);">${escapeHtml(m.name)}</td>
                <td style="color:#64748b; font-weight:600;">${escapeHtml(m.designation)}</td>
                <td>
                    <div class="action-btn-group">
                        <button type="button" class="btn btn-outline btn-sm move-team-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Move Up"><i class="fa-solid fa-arrow-up"></i></button>
                        <button type="button" class="btn btn-outline btn-sm move-team-down" data-idx="${idx}" ${idx === teamCache.length - 1 ? 'disabled' : ''} title="Move Down"><i class="fa-solid fa-arrow-down"></i></button>
                        <button type="button" class="btn btn-outline btn-sm edit-team-btn" data-id="${escapeHtml(m.id)}">Edit</button>
                        <button type="button" class="btn btn-danger btn-sm del-team-btn" data-id="${escapeHtml(m.id)}">Remove</button>
                    </div>
                </td>
            </tr>`).join('');

        // Bind HTML5 Drag-and-Drop handlers
        teamTableBody.querySelectorAll('tr.team-drag-row').forEach((row) => {
            row.addEventListener('dragstart', (e) => {
                draggedTeamId = row.dataset.id;
                row.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
            });
            row.addEventListener('dragend', () => {
                row.classList.remove('dragging');
                teamTableBody.querySelectorAll('tr.drag-over').forEach((r) => r.classList.remove('drag-over'));
            });
            row.addEventListener('dragover', (e) => {
                e.preventDefault();
                if (row.dataset.id !== draggedTeamId) row.classList.add('drag-over');
            });
            row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
            row.addEventListener('drop', async (e) => {
                e.preventDefault();
                row.classList.remove('drag-over');
                const draggedRow = teamTableBody.querySelector(`tr[data-id="${CSS.escape(draggedTeamId || '')}"]`);
                if (!draggedRow || draggedRow === row) return;
                const rows = Array.from(teamTableBody.querySelectorAll('tr.team-drag-row'));
                const fromIdx = rows.indexOf(draggedRow);
                const toIdx = rows.indexOf(row);
                if (fromIdx < toIdx) row.after(draggedRow);
                else row.before(draggedRow);
                await persistTeamOrder();
                renderTeamTable();
            });
        });
    }

    async function loadTeam() {
        const res = await apiFetch('/api/admin/team');
        teamCache = res.team || [];
        renderTeamTable();
    }

    teamForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        teamStatus.style.display = 'none';
        const btn = document.getElementById('save-team-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const fd = new FormData();
            fd.append('name', document.getElementById('team-name').value.trim());
            fd.append('designation', document.getElementById('team-designation').value.trim());
            const file = document.getElementById('team-photo').files[0];
            if (file) fd.append('photo', file);

            if (editingTeamId) {
                await apiFetch(`/api/admin/team/${encodeURIComponent(editingTeamId)}`, { method: 'PUT', body: fd });
                showStatusBox(teamStatus, 'Team profile updated in-place (exact sequence preserved)!', true);
            } else {
                await apiFetch('/api/admin/team', { method: 'POST', body: fd });
                showStatusBox(teamStatus, 'Team member added successfully!', true);
            }
            resetTeamForm();
            await loadTeam();
        } catch (err) {
            showStatusBox(teamStatus, err.message, false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    teamTableBody?.addEventListener('click', async (e) => {
        const upBtn = e.target.closest('.move-team-up');
        const downBtn = e.target.closest('.move-team-down');
        const editBtn = e.target.closest('.edit-team-btn');
        const delBtn = e.target.closest('.del-team-btn');

        if (upBtn || downBtn) {
            const idx = parseInt((upBtn || downBtn).dataset.idx, 10);
            const swapIdx = upBtn ? idx - 1 : idx + 1;
            if (swapIdx < 0 || swapIdx >= teamCache.length) return;
            [teamCache[idx], teamCache[swapIdx]] = [teamCache[swapIdx], teamCache[idx]];
            renderTeamTable();
            await persistTeamOrder();
            return;
        }

        if (editBtn) {
            const m = teamCache.find((x) => String(x.id) === String(editBtn.dataset.id));
            if (!m) return;
            editingTeamId = m.id;
            document.getElementById('team-name').value = m.name || '';
            document.getElementById('team-designation').value = m.designation || '';
            document.getElementById('team-photo').required = false;
            document.getElementById('team-photo').value = '';
            document.getElementById('team-form-title').textContent = `Edit Team Member — ${m.name}`;
            document.getElementById('team-photo-label').textContent = 'Replace Profile Photo (Optional)';
            document.getElementById('team-current-photo-img').src = m.image_url;
            document.getElementById('team-current-photo-preview').classList.remove('hidden');

            const saveBtn = document.getElementById('save-team-btn');
            saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Update Member';
            if (!document.getElementById('cancel-team-edit-btn')) {
                const cBtn = document.createElement('button');
                cBtn.type = 'button';
                cBtn.id = 'cancel-team-edit-btn';
                cBtn.className = 'btn btn-outline';
                cBtn.style.cssText = 'width:auto; margin-left:10px;';
                cBtn.innerHTML = '<i class="fa-solid fa-xmark"></i> Cancel';
                cBtn.addEventListener('click', resetTeamForm);
                saveBtn.parentNode.insertBefore(cBtn, saveBtn.nextSibling);
            }
            teamForm.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (delBtn) {
            if (!confirm('Remove this team member from Our Team?')) return;
            await apiFetch(`/api/admin/team/${encodeURIComponent(delBtn.dataset.id)}`, { method: 'DELETE' });
            if (String(editingTeamId) === String(delBtn.dataset.id)) resetTeamForm();
            loadTeam();
        }
    });

    // ======================================================================
    // 11. MODULE: POPUP BANNER
    // ======================================================================
    const popupStatusMsg = document.getElementById('popup-status-msg');

    async function loadPopupSettings() {
        popupStatusMsg.style.display = 'none';
        document.getElementById('popup-image-file').value = '';
        const res = await apiFetch('/api/admin/popup');
        document.getElementById('popup-status').value = res.status || 'inactive';
        const previewWrap = document.getElementById('current-popup-preview-container');
        if (res.status === 'active' && res.image_url) {
            previewWrap.style.display = 'block';
            document.getElementById('current-popup-img').src = res.image_url;
        } else {
            previewWrap.style.display = 'none';
        }
    }

    document.getElementById('popup-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('save-popup-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const fd = new FormData();
            fd.append('status', document.getElementById('popup-status').value);
            const imgFile = document.getElementById('popup-image-file').files[0];
            if (imgFile) fd.append('image', imgFile);
            const res = await apiFetch('/api/admin/popup', { method: 'PUT', body: fd });
            showStatusBox(popupStatusMsg, 'Popup banner settings saved!', true);
            const previewWrap = document.getElementById('current-popup-preview-container');
            if (res.status === 'active' && res.image_url) {
                previewWrap.style.display = 'block';
                document.getElementById('current-popup-img').src = res.image_url;
            } else {
                previewWrap.style.display = 'none';
            }
            document.getElementById('popup-image-file').value = '';
        } catch (err) {
            showStatusBox(popupStatusMsg, err.message, false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ======================================================================
    // 12. MODULE: MEMBER MANAGEMENT & MNC CR80 ID CARD STUDIO
    // ======================================================================
    let mmCategories = [];
    let mmAuthorities = [];
    let mmApplications = [];
    let mmMembers = [];
    let activeApplication = null;
    let activeEditMemberId = null;
    let renewingMember = null;
    let activeCardMember = null;

    document.querySelectorAll('.member-subtab-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.member-subtab-btn').forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
            document.querySelectorAll('.member-subtab-panel').forEach((p) => p.classList.add('hidden'));
            document.getElementById(btn.dataset.target)?.classList.remove('hidden');
            if (btn.dataset.target === 'idcard-panel') populateIdCardMemberSelect();
        });
    });

    async function loadMembersBootstrap() {
        const data = await apiFetch('/api/admin/members/bootstrap');
        mmCategories = data.categories || [];
        mmAuthorities = data.authorities || [];
        mmApplications = data.applications || [];
        mmMembers = data.members || [];

        const catOpts = '<option value="" disabled selected>-- Select Category --</option>' +
            mmCategories.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
        const authOpts = '<option value="">-- No Signature Assigned --</option>' +
            mmAuthorities.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.designation)} (${escapeHtml(a.full_name)})</option>`).join('');

        document.getElementById('admin-directory-category-filter').innerHTML =
            '<option value="all">All Categories</option>' +
            mmCategories.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');

        ['approve-category', 'edit-member-category', 'edit-app-req-category'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = catOpts;
        });
        ['approve-signing-authority', 'edit-member-signing-authority', 'idcard-signing-authority-select', 'renew-signing-authority'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = authOpts;
        });

        updateAppStats();
        renderApplicationsTable();
        updateMemberStats();
        renderMembersTable();
        populateIdCardMemberSelect();
    }

    async function runExpirySync(isManual = false) {
        const btn = document.getElementById('sync-expiry-alerts-btn');
        const badge = document.getElementById('expiry-sync-status');
        if (isManual && btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Syncing...';
        }
        try {
            const res = await apiFetch('/api/admin/members/sync-expiry', { method: 'POST' });
            if (badge) {
                badge.textContent = `(Checked ${new Date().toLocaleTimeString()} • Sent: ${res.expired_sent} expired, ${res.soon_sent} expiring soon)`;
            }
            if (isManual) {
                await loadMembersBootstrap();
                alert(`Expiry sync complete!\n• Expired SMTP alerts sent: ${res.expired_sent}\n• Expiring-soon reminders sent: ${res.soon_sent}`);
            }
        } catch (err) {
            if (isManual) alert(err.message);
        } finally {
            if (isManual && btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="fa-solid fa-arrows-rotate"></i> Check Expiry &amp; Send Alerts';
            }
        }
    }

    document.getElementById('sync-expiry-alerts-btn')?.addEventListener('click', () => runExpirySync(true));

    // ---- 12A. Applications ----
    function updateAppStats() {
        document.getElementById('dash-app-total').textContent = String(mmApplications.length);
        document.getElementById('dash-app-pending').textContent = String(mmApplications.filter((a) => a.status === 'pending').length);
        document.getElementById('dash-app-approved').textContent = String(mmApplications.filter((a) => a.status === 'approved').length);
        document.getElementById('dash-app-rejected').textContent = String(mmApplications.filter((a) => a.status === 'rejected').length);
    }

    function getFilteredApps() {
        const st = document.getElementById('app-status-filter')?.value || 'pending';
        const q = (document.getElementById('app-search-input')?.value || '').trim().toLowerCase();
        return mmApplications.filter((a) => {
            if (st !== 'all' && a.status !== st) return false;
            if (!q) return true;
            return [a.reference_number, a.id, a.full_name, a.phone, a.aadhaar_number, a.epic_number]
                .join(' ').toLowerCase().includes(q);
        });
    }

    function renderApplicationsTable() {
        const tbody = document.getElementById('applications-table-body');
        if (!tbody) return;
        const list = getFilteredApps();
        document.getElementById('bulk-app-delete').checked = false;
        document.getElementById('delete-selected-apps-btn').classList.add('hidden');

        if (!list.length) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No applications found.</td></tr>';
            return;
        }
        tbody.innerHTML = list.map((app) => `
            <tr>
                <td style="text-align:center;"><input type="checkbox" class="app-checkbox" value="${escapeHtml(app.id)}"></td>
                <td><span class="ref-code-badge">${escapeHtml(app.reference_number || String(app.id).slice(0, 8))}</span></td>
                <td>
                    <div style="display:flex; align-items:center; gap:9px;">
                        <img src="${escapeHtml(app.photo_url || getDefaultAvatar(app.gender))}" style="width:36px; height:36px; border-radius:50%; object-fit:cover; border:1px solid #cbd5e1;">
                        <span style="font-weight:700;">${escapeHtml(app.full_name)}</span>
                    </div>
                </td>
                <td>${escapeHtml(app.phone)}</td>
                <td>${escapeHtml(app.requested_category || '—')}</td>
                <td><span class="status-pill status-${escapeHtml(app.status)}">${escapeHtml(app.status)}</span></td>
                <td>${formatDateGB(app.created_at)}</td>
                <td><button type="button" class="btn btn-outline btn-sm view-app-btn" data-id="${escapeHtml(app.id)}"><i class="fa-solid fa-eye"></i> Review</button></td>
            </tr>`).join('');
    }

    document.getElementById('app-status-filter')?.addEventListener('change', renderApplicationsTable);
    document.getElementById('app-search-input')?.addEventListener('input', renderApplicationsTable);

    document.getElementById('bulk-app-delete')?.addEventListener('change', (e) => {
        document.querySelectorAll('.app-checkbox').forEach((cb) => { cb.checked = e.target.checked; });
        document.getElementById('delete-selected-apps-btn').classList.toggle('hidden', !e.target.checked);
    });

    document.getElementById('applications-table-body')?.addEventListener('change', (e) => {
        if (e.target.classList.contains('app-checkbox')) {
            const cnt = document.querySelectorAll('.app-checkbox:checked').length;
            document.getElementById('delete-selected-apps-btn').classList.toggle('hidden', cnt === 0);
        }
    });

    document.getElementById('applications-table-body')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.view-app-btn');
        if (btn) openApplicationDetail(btn.dataset.id);
    });

    document.getElementById('delete-selected-apps-btn')?.addEventListener('click', async () => {
        const ids = Array.from(document.querySelectorAll('.app-checkbox:checked')).map((cb) => cb.value);
        if (!ids.length || !confirm(`Delete ${ids.length} selected application(s)?`)) return;
        await apiFetch('/api/admin/applications/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids })
        });
        loadMembersBootstrap();
    });

    document.getElementById('clear-all-apps-btn')?.addEventListener('click', async () => {
        const list = getFilteredApps();
        if (!list.length || !confirm(`Permanently delete ALL ${list.length} applications in this view?`)) return;
        await apiFetch('/api/admin/applications/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: list.map((a) => a.id) })
        });
        loadMembersBootstrap();
    });

    function renderAppDetailMarkup(app) {
        const refNo = app.reference_number || app.id;
        const isImg = app.id_document_file_type === 'image';
        return `
            <div style="margin-bottom:14px;"><span class="ref-code-badge"><i class="fa-solid fa-hashtag"></i> ${escapeHtml(refNo)}</span></div>
            <div style="display:flex; gap:18px; align-items:flex-start; flex-wrap:wrap; margin-bottom:18px;">
                <img src="${escapeHtml(app.photo_url || getDefaultAvatar(app.gender))}" style="width:96px; height:96px; border-radius:10px; object-fit:cover; border:2px solid var(--navy);">
                <div class="app-detail-grid" style="flex:1; min-width:240px;">
                    <div><strong>Full Name:</strong> ${escapeHtml(app.full_name)}</div>
                    <div><strong>Father/Spouse:</strong> ${escapeHtml(app.father_or_spouse_name || '—')}</div>
                    <div><strong>DOB:</strong> ${formatDateGB(app.date_of_birth)}</div>
                    <div><strong>Gender / Blood:</strong> ${escapeHtml(app.gender || '—')} / ${escapeHtml(app.blood_group || '—')}</div>
                    <div><strong>Phone:</strong> ${escapeHtml(app.phone)} ${app.alternate_phone ? `(${escapeHtml(app.alternate_phone)})` : ''}</div>
                    <div><strong>Email:</strong> ${escapeHtml(app.email || '—')}</div>
                    <div><strong>Address:</strong> ${escapeHtml(app.address_line || '—')}, ${escapeHtml(app.city || '')}, ${escapeHtml(app.district || '')}, ${escapeHtml(app.state || '')} ${escapeHtml(app.pincode || '')}</div>
                    <div><strong>Occupation:</strong> ${escapeHtml(app.occupation || '—')} ${app.organization_name ? `(${escapeHtml(app.organization_name)})` : ''}</div>
                    <div><strong>Aadhaar:</strong> ${escapeHtml(app.aadhaar_number || '—')}</div>
                    <div><strong>EPIC:</strong> ${escapeHtml(app.epic_number || 'Not Provided')}</div>
                    <div><strong>E-Sign:</strong> ${escapeHtml(app.esign_full_name)} — ${escapeHtml(app.esign_place)}</div>
                    <div><strong>Requested Category:</strong> ${escapeHtml(app.requested_category || '—')}</div>
                </div>
            </div>
            <div class="app-doc-preview">
                ${isImg
                    ? `<img src="${escapeHtml(app.id_document_file_url)}" alt="ID Proof">`
                    : `<a href="${escapeHtml(app.id_document_file_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline"><i class="fa-solid fa-file-pdf"></i> Open Uploaded PDF ID Proof</a>`}
            </div>`;
    }

    function openApplicationDetail(appId) {
        activeApplication = mmApplications.find((a) => String(a.id) === String(appId));
        if (!activeApplication) return;
        document.getElementById('application-detail-content').innerHTML = renderAppDetailMarkup(activeApplication);
        document.getElementById('application-detail-content').classList.remove('hidden');
        document.getElementById('edit-application-form').classList.add('hidden');
        document.getElementById('edit-app-btn').classList.remove('hidden');

        const approveBox = document.getElementById('approve-decision-section');
        approveBox.style.display = activeApplication.status === 'pending' ? 'block' : 'none';
        document.getElementById('approve-category').value = activeApplication.requested_category || '';
        document.getElementById('approve-role').value = '';
        document.getElementById('approve-issue-date').value = '';
        document.getElementById('approve-expiry').value = '';
        document.getElementById('approve-signing-authority').value = '';
        document.getElementById('reject-reason-input').value = '';

        document.getElementById('application-detail-modal').classList.remove('hidden');
    }

    document.getElementById('close-app-detail-modal')?.addEventListener('click', () => {
        document.getElementById('application-detail-modal').classList.add('hidden');
    });

    document.getElementById('edit-app-btn')?.addEventListener('click', () => {
        if (!activeApplication) return;
        document.getElementById('application-detail-content').classList.add('hidden');
        document.getElementById('approve-decision-section').style.display = 'none';
        document.getElementById('edit-app-btn').classList.add('hidden');
        document.getElementById('edit-application-form').classList.remove('hidden');

        document.getElementById('edit-app-current-photo').src = activeApplication.photo_url || getDefaultAvatar(activeApplication.gender);
        document.getElementById('edit-app-current-doc').innerHTML = `<a href="${escapeHtml(activeApplication.id_document_file_url)}" target="_blank">Current Document</a>`;
        document.getElementById('edit-app-full-name').value = activeApplication.full_name || '';
        document.getElementById('edit-app-father').value = activeApplication.father_or_spouse_name || '';
        document.getElementById('edit-app-dob').value = activeApplication.date_of_birth || '';
        document.getElementById('edit-app-gender').value = activeApplication.gender || 'Male';
        document.getElementById('edit-app-blood').value = activeApplication.blood_group || 'A+';
        document.getElementById('edit-app-phone').value = activeApplication.phone || '';
        document.getElementById('edit-app-alt-phone').value = activeApplication.alternate_phone || '';
        document.getElementById('edit-app-email').value = activeApplication.email || '';
        document.getElementById('edit-app-req-category').value = activeApplication.requested_category || '';
        document.getElementById('edit-app-occupation').value = activeApplication.occupation || '';
        document.getElementById('edit-app-organization').value = activeApplication.organization_name || '';
        document.getElementById('edit-app-aadhaar').value = activeApplication.aadhaar_number || '';
        document.getElementById('edit-app-epic').value = activeApplication.epic_number || '';
        document.getElementById('edit-app-id-doc-type').value = activeApplication.id_document_type || 'AADHAAR';
        document.getElementById('edit-app-esign-name').value = activeApplication.esign_full_name || '';
        document.getElementById('edit-app-esign-place').value = activeApplication.esign_place || '';
        document.getElementById('edit-app-address').value = activeApplication.address_line || '';
        document.getElementById('edit-app-city').value = activeApplication.city || '';
        document.getElementById('edit-app-district').value = activeApplication.district || '';
        document.getElementById('edit-app-state').value = activeApplication.state || '';
        document.getElementById('edit-app-pincode').value = activeApplication.pincode || '';
    });

    document.getElementById('cancel-app-edit-btn')?.addEventListener('click', () => {
        document.getElementById('edit-application-form').classList.add('hidden');
        document.getElementById('application-detail-content').classList.remove('hidden');
        document.getElementById('edit-app-btn').classList.remove('hidden');
        document.getElementById('approve-decision-section').style.display = activeApplication?.status === 'pending' ? 'block' : 'none';
    });

    document.getElementById('edit-application-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!activeApplication) return;
        const btn = document.getElementById('save-app-edit-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const updates = {
                full_name: document.getElementById('edit-app-full-name').value.trim(),
                father_or_spouse_name: document.getElementById('edit-app-father').value.trim() || null,
                date_of_birth: document.getElementById('edit-app-dob').value || null,
                gender: document.getElementById('edit-app-gender').value,
                blood_group: document.getElementById('edit-app-blood').value,
                phone: document.getElementById('edit-app-phone').value.trim(),
                alternate_phone: document.getElementById('edit-app-alt-phone').value.trim() || null,
                email: document.getElementById('edit-app-email').value.trim() || null,
                requested_category: document.getElementById('edit-app-req-category').value,
                occupation: document.getElementById('edit-app-occupation').value.trim() || null,
                organization_name: document.getElementById('edit-app-organization').value.trim() || null,
                aadhaar_number: document.getElementById('edit-app-aadhaar').value.replace(/\D/g, '') || null,
                epic_number: document.getElementById('edit-app-epic').value.trim().toUpperCase() || null,
                id_document_type: document.getElementById('edit-app-id-doc-type').value,
                esign_full_name: document.getElementById('edit-app-esign-name').value.trim(),
                esign_place: document.getElementById('edit-app-esign-place').value.trim(),
                address_line: document.getElementById('edit-app-address').value.trim(),
                city: document.getElementById('edit-app-city').value.trim() || null,
                district: document.getElementById('edit-app-district').value.trim() || null,
                state: document.getElementById('edit-app-state').value.trim() || null,
                pincode: document.getElementById('edit-app-pincode').value.trim() || null
            };
            const fd = new FormData();
            fd.append('payload_json', JSON.stringify(updates));
            const pf = document.getElementById('edit-app-photo').files[0];
            const df = document.getElementById('edit-app-id-doc').files[0];
            if (pf) fd.append('photo', pf);
            if (df) fd.append('id_doc', df);

            const res = await apiFetch(`/api/admin/applications/${encodeURIComponent(activeApplication.id)}`, { method: 'PUT', body: fd });
            activeApplication = res.application;
            await loadMembersBootstrap();
            openApplicationDetail(activeApplication.id);
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('confirm-approve-btn')?.addEventListener('click', async () => {
        if (!activeApplication) return;
        const category = document.getElementById('approve-category').value;
        if (!category) { alert('Please select a category.'); return; }
        const btn = document.getElementById('confirm-approve-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Approving &amp; Generating MNC ID...';

        try {
            const res = await apiFetch(`/api/admin/applications/${encodeURIComponent(activeApplication.id)}/approve`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    category,
                    role: document.getElementById('approve-role').value.trim() || null,
                    date_of_joining: document.getElementById('approve-issue-date').value || null,
                    date_of_expiry: document.getElementById('approve-expiry').value || null,
                    signing_authority_id: document.getElementById('approve-signing-authority').value || null
                })
            });
            alert(`Application Approved!\n• Member ID: ${res.member.member_id}\n• MNC ID Card PDF & SMTP Email: ${res.email?.sent ? 'Sent with PDF attachment' : 'Generated (check SMTP/email)'}`);
            document.getElementById('application-detail-modal').classList.add('hidden');
            await loadMembersBootstrap();
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('reject-application-btn')?.addEventListener('click', async () => {
        if (!activeApplication || !confirm(`Reject application from ${activeApplication.full_name}?`)) return;
        const btn = document.getElementById('reject-application-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Rejecting...';
        try {
            await apiFetch(`/api/admin/applications/${encodeURIComponent(activeApplication.id)}/reject`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: document.getElementById('reject-reason-input').value.trim() })
            });
            document.getElementById('application-detail-modal').classList.add('hidden');
            await loadMembersBootstrap();
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // Print & PDF Application Form
    document.getElementById('print-app-btn')?.addEventListener('click', () => {
        if (!activeApplication) return;
        const win = window.open('', '_blank', 'width=850,height=950');
        win.document.write(`<html><head><title>Application - ${escapeHtml(activeApplication.full_name)}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#0B2C59;}h2{border-bottom:2px solid #E59819;padding-bottom:8px;}</style></head><body><h2>New Horizons Foundation — Membership Application</h2>${renderAppDetailMarkup(activeApplication)}</body></html>`);
        win.document.close();
        win.focus();
        setTimeout(() => win.print(), 250);
    });

    document.getElementById('download-app-pdf-btn')?.addEventListener('click', async () => {
        if (!activeApplication || typeof html2canvas === 'undefined' || !window.jspdf) return;
        const el = document.getElementById('application-detail-content');
        const canvas = await html2canvas(el, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const w = pdf.internal.pageSize.getWidth() - 20;
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 10, 12, w, (canvas.height * w) / canvas.width);
        pdf.save(`NHF_Application_${activeApplication.reference_number || activeApplication.id}.pdf`);
    });

    // ---- 12B. Member Directory ----
    function updateMemberStats() {
        document.getElementById('dash-member-total').textContent = String(mmMembers.length);
        document.getElementById('dash-member-active').textContent = String(mmMembers.filter((m) => m.status === 'active').length);
        document.getElementById('dash-member-expiring').textContent = String(mmMembers.filter((m) => isExpiringSoon(m)).length);
        document.getElementById('dash-member-expired').textContent = String(mmMembers.filter((m) => m.status === 'expired').length);
        document.getElementById('dash-member-revoked').textContent = String(mmMembers.filter((m) => m.status === 'revoked').length);

        const catBox = document.getElementById('dash-category-container');
        if (catBox) {
            catBox.innerHTML = mmCategories.map((c) => {
                const cnt = mmMembers.filter((m) => m.category === c.name).length;
                return `<div class="admin-card" style="padding:16px; border-top-color:var(--teal);"><h4 style="font-size:0.9rem; margin-bottom:4px;"><i class="fa-solid fa-layer-group text-primary"></i> ${escapeHtml(c.name)}</h4><p style="font-size:1.4rem; font-weight:800; color:var(--navy); margin:0;">${cnt}</p></div>`;
            }).join('');
        }
    }

    function getFilteredMembers() {
        const cat = document.getElementById('admin-directory-category-filter')?.value || 'all';
        const st = document.getElementById('admin-directory-status-filter')?.value || 'all';
        const q = (document.getElementById('admin-member-search-input')?.value || '').trim().toLowerCase();
        return mmMembers.filter((m) => {
            if (cat !== 'all' && m.category !== cat) return false;
            if (st === 'expiring') { if (!isExpiringSoon(m)) return false; }
            else if (st !== 'all' && m.status !== st) return false;
            if (!q) return true;
            return [m.member_id, m.full_name, m.phone, m.email].join(' ').toLowerCase().includes(q);
        });
    }

    function renderMembersTable() {
        const tbody = document.getElementById('admin-members-table-body');
        if (!tbody) return;
        const list = getFilteredMembers();
        document.getElementById('bulk-member-delete').checked = false;
        document.getElementById('delete-selected-members-btn').classList.add('hidden');

        if (!list.length) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No members found.</td></tr>';
            return;
        }
        tbody.innerHTML = list.map((m) => {
            const expSoon = isExpiringSoon(m);
            const days = m.date_of_expiry ? getDaysUntilExpiry(m.date_of_expiry) : null;
            const expiryText = m.date_of_expiry
                ? `${formatDateGB(m.date_of_expiry)}${expSoon ? `<br><small style="color:#c2410c; font-weight:800;">(${days === 0 ? 'Today' : days + 'd left'})</small>` : ''}`
                : '<span style="color:#059669; font-weight:700;">Lifetime</span>';
            const badge = expSoon
                ? '<span class="status-pill status-expiring">Expiring Soon</span>'
                : `<span class="status-pill status-${escapeHtml(m.status)}">${escapeHtml(m.status)}</span>`;

            return `
                <tr>
                    <td style="text-align:center;"><input type="checkbox" class="member-checkbox" value="${escapeHtml(m.id)}"></td>
                    <td><strong>${escapeHtml(m.member_id)}</strong></td>
                    <td>
                        <div style="display:flex; align-items:center; gap:9px;">
                            <img src="${escapeHtml(m.photo_url || getDefaultAvatar(m.gender))}" style="width:36px; height:36px; border-radius:50%; object-fit:cover; border:1px solid #cbd5e1;">
                            <span style="font-weight:700;">${escapeHtml(m.full_name)}</span>
                        </div>
                    </td>
                    <td>${escapeHtml(m.category)}</td>
                    <td>${escapeHtml(m.role || '—')}</td>
                    <td>${expiryText}</td>
                    <td>${badge}</td>
                    <td>
                        <div class="action-btn-group">
                            <button type="button" class="btn btn-success btn-sm renew-member-btn" data-id="${escapeHtml(m.id)}"><i class="fa-solid fa-rotate"></i> Renew</button>
                            <button type="button" class="btn btn-outline btn-sm edit-member-btn" data-id="${escapeHtml(m.id)}"><i class="fa-solid fa-pen"></i></button>
                            <button type="button" class="btn btn-danger btn-sm del-member-btn" data-id="${escapeHtml(m.id)}"><i class="fa-solid fa-trash"></i></button>
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    ['admin-directory-category-filter', 'admin-directory-status-filter'].forEach((id) => {
        document.getElementById(id)?.addEventListener('change', renderMembersTable);
    });
    document.getElementById('admin-member-search-input')?.addEventListener('input', renderMembersTable);

    document.getElementById('bulk-member-delete')?.addEventListener('change', (e) => {
        document.querySelectorAll('.member-checkbox').forEach((cb) => { cb.checked = e.target.checked; });
        document.getElementById('delete-selected-members-btn').classList.toggle('hidden', !e.target.checked);
    });
    document.getElementById('admin-members-table-body')?.addEventListener('change', (e) => {
        if (e.target.classList.contains('member-checkbox')) {
            const cnt = document.querySelectorAll('.member-checkbox:checked').length;
            document.getElementById('delete-selected-members-btn').classList.toggle('hidden', cnt === 0);
        }
    });

    document.getElementById('admin-members-table-body')?.addEventListener('click', async (e) => {
        const renewBtn = e.target.closest('.renew-member-btn');
        const editBtn = e.target.closest('.edit-member-btn');
        const delBtn = e.target.closest('.del-member-btn');

        if (renewBtn) {
            renewingMember = mmMembers.find((m) => String(m.id) === String(renewBtn.dataset.id));
            if (!renewingMember) return;
            document.getElementById('renew-member-info').innerHTML = `
                <div><strong>${escapeHtml(renewingMember.full_name)}</strong> (${escapeHtml(renewingMember.member_id)})</div>
                <div>Current Expiry: ${renewingMember.date_of_expiry ? formatDateGB(renewingMember.date_of_expiry) : 'Lifetime'} &bull; Email: ${escapeHtml(renewingMember.email || 'None')}</div>`;
            const base = (renewingMember.date_of_expiry && renewingMember.date_of_expiry > getTodayISO()) ? renewingMember.date_of_expiry : getTodayISO();
            const dt = new Date(base + 'T00:00:00');
            dt.setMonth(dt.getMonth() + 12);
            document.getElementById('renew-new-expiry').value = dt.toISOString().slice(0, 10);
            document.getElementById('renew-signing-authority').value = renewingMember.signing_authority_id || '';
            document.getElementById('member-renew-modal').classList.remove('hidden');
            return;
        }

        if (editBtn) {
            const m = mmMembers.find((x) => String(x.id) === String(editBtn.dataset.id));
            if (!m) return;
            activeEditMemberId = m.id;
            document.getElementById('edit-member-name').textContent = `${m.full_name} (${m.member_id})`;
            document.getElementById('edit-member-category').value = m.category;
            document.getElementById('edit-member-role').value = m.role || '';
            document.getElementById('edit-member-issue').value = m.date_of_joining || '';
            document.getElementById('edit-member-expiry').value = m.date_of_expiry || '';
            document.getElementById('edit-member-signing-authority').value = m.signing_authority_id || '';
            document.getElementById('edit-member-status').value = m.status;
            document.getElementById('member-edit-modal').classList.remove('hidden');
            return;
        }

        if (delBtn) {
            if (!confirm('Permanently delete this member?')) return;
            await apiFetch('/api/admin/members/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids: [delBtn.dataset.id] })
            });
            loadMembersBootstrap();
        }
    });

    document.getElementById('delete-selected-members-btn')?.addEventListener('click', async () => {
        const ids = Array.from(document.querySelectorAll('.member-checkbox:checked')).map((cb) => cb.value);
        if (!ids.length || !confirm(`Delete ${ids.length} selected member(s)?`)) return;
        await apiFetch('/api/admin/members/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids })
        });
        loadMembersBootstrap();
    });

    document.getElementById('clear-all-members-btn')?.addEventListener('click', async () => {
        const list = getFilteredMembers();
        if (!list.length || !confirm(`Delete ALL ${list.length} members shown in this view?`)) return;
        await apiFetch('/api/admin/members/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: list.map((m) => m.id) })
        });
        loadMembersBootstrap();
    });

    // Member Edit Save (also replaces stored PDF ID Card at the exact same URL)
    document.getElementById('close-member-edit-modal')?.addEventListener('click', () => document.getElementById('member-edit-modal').classList.add('hidden'));
    document.getElementById('save-member-edit-btn')?.addEventListener('click', async () => {
        if (!activeEditMemberId) return;
        const btn = document.getElementById('save-member-edit-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
        try {
            await apiFetch(`/api/admin/members/${encodeURIComponent(activeEditMemberId)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    category: document.getElementById('edit-member-category').value,
                    role: document.getElementById('edit-member-role').value.trim() || null,
                    date_of_joining: document.getElementById('edit-member-issue').value || null,
                    date_of_expiry: document.getElementById('edit-member-expiry').value || null,
                    signing_authority_id: document.getElementById('edit-member-signing-authority').value || null,
                    status: document.getElementById('edit-member-status').value
                })
            });
            document.getElementById('member-edit-modal').classList.add('hidden');
            await loadMembersBootstrap();
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // Renewal Modal Presets & Confirm
    document.getElementById('close-member-renew-modal')?.addEventListener('click', () => document.getElementById('member-renew-modal').classList.add('hidden'));
    document.querySelectorAll('.renew-preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const months = parseInt(btn.dataset.months, 10);
            const inp = document.getElementById('renew-new-expiry');
            if (months === 0) { inp.value = ''; return; }
            const base = (renewingMember?.date_of_expiry && renewingMember.date_of_expiry > getTodayISO()) ? renewingMember.date_of_expiry : getTodayISO();
            const dt = new Date(base + 'T00:00:00');
            dt.setMonth(dt.getMonth() + months);
            inp.value = dt.toISOString().slice(0, 10);
        });
    });

    document.getElementById('confirm-renew-member-btn')?.addEventListener('click', async () => {
        if (!renewingMember) return;
        const btn = document.getElementById('confirm-renew-member-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Renewing &amp; Emailing...';
        try {
            const res = await apiFetch(`/api/admin/members/${encodeURIComponent(renewingMember.id)}/renew`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    date_of_expiry: document.getElementById('renew-new-expiry').value || null,
                    signing_authority_id: document.getElementById('renew-signing-authority').value || null
                })
            });
            alert(`Membership Renewed!\n• ID Card PDF replaced at the exact same URL\n• SMTP Email: ${res.email?.sent ? 'Sent with updated PDF attachment' : 'Skipped'}`);
            document.getElementById('member-renew-modal').classList.add('hidden');
            await loadMembersBootstrap();
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // Directory Excel / CSV Exports
    function getExportRows() {
        return getFilteredMembers().map((m) => ({
            'Member ID': m.member_id,
            'Full Name': m.full_name,
            Category: m.category,
            Role: m.role || '',
            Phone: m.phone || '',
            Email: m.email || '',
            'Blood Group': m.blood_group || '',
            'Date of Issue': formatDateGB(m.date_of_joining),
            'Date of Expiry': m.date_of_expiry ? formatDateGB(m.date_of_expiry) : 'Lifetime',
            Status: m.status
        }));
    }

    document.getElementById('export-excel-btn')?.addEventListener('click', () => {
        const rows = getExportRows();
        if (!rows.length) { alert('No members to export.'); return; }
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Members');
        XLSX.writeFile(wb, `NHF_Members_${getTodayISO()}.xlsx`);
    });

    document.getElementById('export-csv-btn')?.addEventListener('click', () => {
        const rows = getExportRows();
        if (!rows.length) { alert('No members to export.'); return; }
        const csv = XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(rows));
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
        link.download = `NHF_Members_${getTodayISO()}.csv`;
        link.click();
    });

    // ---- 12C. MNC-Grade CR80 ID Card Studio ----
    const idCardMemberSelect = document.getElementById('idcard-member-select');
    const idCardFront = document.getElementById('idcard-front-face');
    const idCardBack = document.getElementById('idcard-back-face');

    function populateIdCardMemberSelect() {
        if (!idCardMemberSelect) return;
        const q = (document.getElementById('idcard-search-input')?.value || '').trim().toLowerCase();
        const activeList = mmMembers.filter((m) => {
            if (m.status !== 'active') return false;
            if (!q) return true;
            return [m.member_id, m.full_name, m.phone].join(' ').toLowerCase().includes(q);
        });
        const prev = idCardMemberSelect.value;
        idCardMemberSelect.innerHTML = '<option value="" disabled selected>-- Select a Member --</option>' +
            activeList.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.member_id)} — ${escapeHtml(m.full_name)}</option>`).join('');
        if (prev && activeList.some((m) => String(m.id) === String(prev))) {
            idCardMemberSelect.value = prev;
        }
    }

    document.getElementById('idcard-search-input')?.addEventListener('input', populateIdCardMemberSelect);

    function renderMncIdCardPreview(member) {
        if (!member || !idCardFront || !idCardBack) return;
        const authority = mmAuthorities.find((a) => String(a.id) === String(member.signing_authority_id));
        const clean = (v, fb = 'N/A') => (v && String(v).trim() && v !== 'null' ? String(v).trim() : fb);
        const roleLabel = clean(member.role, clean(member.category, 'Member'));
        const issueStr = formatDateGB(member.date_of_joining || member.created_at);
        const expiryStr = member.date_of_expiry ? formatDateGB(member.date_of_expiry) : 'Lifetime';
        const verifyUrl = `https://${CARD_DOMAIN}/verify?id=${encodeURIComponent(member.member_id)}`;

        idCardFront.innerHTML = `
            <div class="mnc-f-tribar"></div>
            <div class="mnc-f-logo-zone">
                <img src="${NHF_LOGO_PATH}" class="mnc-f-logo-img" alt="NHF Logo">
            </div>
            <div class="mnc-f-body">
                <img src="${escapeHtml(member.photo_url || getDefaultAvatar(member.gender))}" crossorigin="anonymous" class="mnc-f-photo" alt="${escapeHtml(member.full_name)}">
                <h3 class="mnc-f-name">${escapeHtml(clean(member.full_name))}</h3>
                <div class="mnc-f-role">${escapeHtml(roleLabel)}</div>
                <div class="mnc-f-data-box">
                    <div class="mnc-f-row"><span>MEMBER ID</span><strong>${escapeHtml(member.member_id)}</strong></div>
                    <div class="mnc-f-row"><span>CATEGORY</span><strong style="color:#0089A7;">${escapeHtml(clean(member.category))}</strong></div>
                    <div class="mnc-f-row">
                        <span>GENDER: <strong style="color:#0B2C59;">${escapeHtml(clean(member.gender))}</strong></span>
                        <span>BLOOD: <strong style="color:#DC2626;">${escapeHtml(clean(member.blood_group))}</strong></span>
                    </div>
                    <div class="mnc-f-row"><span>STATUS</span><strong style="color:#059669;">${escapeHtml(clean(member.status, 'ACTIVE').toUpperCase())}</strong></div>
                    <div class="mnc-f-row">
                        <span>ISSUED: <strong>${issueStr}</strong></span>
                        <span>VALID: <strong style="color:${member.date_of_expiry ? '#DC2626' : '#059669'};">${expiryStr}</strong></span>
                    </div>
                </div>
            </div>
            <div class="mnc-f-footer">OFFICIAL IDENTITY CARD &bull; ${CARD_DOMAIN}</div>`;

        idCardBack.innerHTML = `
            <div class="mnc-b-header">
                <h4>NEW HORIZONS FOUNDATION</h4>
                <p>REG: ${CARD_REG_NUMBER} &nbsp;|&nbsp; NITI AAYOG: ${CARD_NITI_AAYOG_ID}</p>
            </div>
            <div class="mnc-b-body">
                <div class="mnc-b-qr-card">
                    <div id="mnc-studio-qr-slot" class="mnc-b-qr-slot"></div>
                    <div class="mnc-b-qr-label">SCAN TO VERIFY MEMBER</div>
                </div>
                <div class="mnc-b-info">
                    <div class="mnc-b-row"><span>PHONE</span><strong>${escapeHtml(clean(member.phone))}</strong></div>
                    <div class="mnc-b-row"><span>EMAIL</span><strong>${escapeHtml(clean(member.email))}</strong></div>
                    <div class="mnc-b-row" style="border-bottom:none;"><span>ADDRESS</span><strong>${escapeHtml(clean(member.address_line))}</strong></div>
                </div>
                <div class="mnc-b-office">Office: Santipur, Nadia, West Bengal - 741404</div>
                <div class="mnc-b-sig-card">
                    ${authority?.signature_image_url
                        ? `<img src="${escapeHtml(authority.signature_image_url)}" crossorigin="anonymous" class="mnc-b-sig-img" alt="Signature">`
                        : '<div class="mnc-b-sig-blank"></div>'}
                    <div class="mnc-b-sig-name">${escapeHtml(authority ? authority.full_name : 'Authorized Signatory')}</div>
                    <div class="mnc-b-sig-desig">${escapeHtml(authority ? authority.designation : 'New Horizons Foundation')}</div>
                </div>
            </div>
            <div class="mnc-b-footer">${CARD_DOMAIN} &bull; VERIFIED DIGITAL CREDENTIAL</div>`;

        const qrSlot = document.getElementById('mnc-studio-qr-slot');
        if (qrSlot && window.QRCode) {
            qrSlot.innerHTML = '';
            new QRCode(qrSlot, {
                text: verifyUrl,
                width: 96,
                height: 96,
                colorDark: '#0B2C59',
                colorLight: '#ffffff',
                correctLevel: QRCode.CorrectLevel.M
            });
        }
        document.getElementById('idcard-action-bar')?.classList.remove('hidden');
    }

    idCardMemberSelect?.addEventListener('change', () => {
        activeCardMember = mmMembers.find((m) => String(m.id) === String(idCardMemberSelect.value));
        if (!activeCardMember) return;
        document.getElementById('idcard-current-photo').src = activeCardMember.photo_url || getDefaultAvatar(activeCardMember.gender);
        document.getElementById('idcard-signing-authority-select').value = activeCardMember.signing_authority_id || '';
        renderMncIdCardPreview(activeCardMember);
    });

    document.getElementById('idcard-photo-upload-btn')?.addEventListener('click', async () => {
        if (!activeCardMember) { alert('Select a member first.'); return; }
        const file = document.getElementById('idcard-photo-upload').files[0];
        if (!file) { alert('Choose a photo first.'); return; }
        const btn = document.getElementById('idcard-photo-upload-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Uploading...';
        try {
            const fd = new FormData();
            fd.append('photo', file);
            const res = await apiFetch(`/api/admin/members/${encodeURIComponent(activeCardMember.id)}/photo`, { method: 'POST', body: fd });
            activeCardMember = res.member;
            document.getElementById('idcard-current-photo').src = activeCardMember.photo_url;
            document.getElementById('idcard-photo-upload').value = '';
            renderMncIdCardPreview(activeCardMember);
            await loadMembersBootstrap();
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('idcard-save-authority-btn')?.addEventListener('click', async () => {
        if (!activeCardMember) { alert('Select a member first.'); return; }
        const authId = document.getElementById('idcard-signing-authority-select').value || null;
        try {
            const res = await apiFetch(`/api/admin/members/${encodeURIComponent(activeCardMember.id)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    category: activeCardMember.category,
                    role: activeCardMember.role || null,
                    date_of_joining: activeCardMember.date_of_joining || null,
                    date_of_expiry: activeCardMember.date_of_expiry || null,
                    signing_authority_id: authId,
                    status: activeCardMember.status
                })
            });
            activeCardMember = res.member;
            renderMncIdCardPreview(activeCardMember);
            alert('Signing authority updated & stored PDF ID Card synced in-place!');
        } catch (err) {
            alert(err.message);
        }
    });

    document.getElementById('idcard-view-btn')?.addEventListener('click', () => {
        if (!activeCardMember) return;
        const body = document.getElementById('idcard-view-modal-body');
        body.innerHTML = '';
        body.appendChild(idCardFront.cloneNode(true));
        body.appendChild(idCardBack.cloneNode(true));
        document.getElementById('idcard-view-modal').classList.remove('hidden');
    });
    document.getElementById('close-idcard-view-modal')?.addEventListener('click', () => {
        document.getElementById('idcard-view-modal').classList.add('hidden');
    });

    document.getElementById('idcard-download-pdf-btn')?.addEventListener('click', async () => {
        if (!activeCardMember) return;
        const btn = document.getElementById('idcard-download-pdf-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Building MNC PDF...';
        try {
            const resp = await fetch(`/api/admin/members/${encodeURIComponent(activeCardMember.id)}/idcard-pdf?sync=true`, {
                credentials: 'include'
            });
            if (!resp.ok) throw new Error('Failed to generate ID Card PDF.');
            const blob = await resp.blob();
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `NHF_IDCard_${activeCardMember.member_id}.pdf`;
            link.click();
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('idcard-email-pdf-btn')?.addEventListener('click', async () => {
        if (!activeCardMember) return;
        const btn = document.getElementById('idcard-email-pdf-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending SMTP PDF...';
        try {
            await apiFetch(`/api/admin/members/${encodeURIComponent(activeCardMember.id)}/email-idcard`, { method: 'POST' });
            alert(`MNC ID Card PDF replaced in storage & emailed to ${activeCardMember.email}!`);
        } catch (err) {
            alert(err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('idcard-save-image-btn')?.addEventListener('click', async () => {
        if (!activeCardMember || typeof html2canvas === 'undefined') return;
        const fCan = await html2canvas(idCardFront, { scale: 3, useCORS: true, backgroundColor: '#ffffff' });
        const bCan = await html2canvas(idCardBack, { scale: 3, useCORS: true, backgroundColor: '#071A36' });
        const combined = document.createElement('canvas');
        const gap = 24;
        combined.width = Math.max(fCan.width, bCan.width);
        combined.height = fCan.height + bCan.height + gap;
        const ctx = combined.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, combined.width, combined.height);
        ctx.drawImage(fCan, 0, 0);
        ctx.drawImage(bCan, 0, fCan.height + gap);
        const link = document.createElement('a');
        link.download = `NHF_IDCard_${activeCardMember.member_id}.png`;
        link.href = combined.toDataURL('image/png');
        link.click();
    });

    document.getElementById('idcard-print-btn')?.addEventListener('click', async () => {
        if (!activeCardMember || typeof html2canvas === 'undefined') return;
        const fCan = await html2canvas(idCardFront, { scale: 3, useCORS: true, backgroundColor: '#ffffff' });
        const bCan = await html2canvas(idCardBack, { scale: 3, useCORS: true, backgroundColor: '#071A36' });
        const frame = document.createElement('iframe');
        frame.style.cssText = 'position:fixed; right:0; bottom:0; width:0; height:0; border:0;';
        document.body.appendChild(frame);
        const doc = frame.contentWindow.document;
        doc.open();
        doc.write(`<html><head><title>ID Card — ${escapeHtml(activeCardMember.member_id)}</title><style>@media print{@page{size:53.98mm 85.6mm portrait;margin:0;}body,html{margin:0;padding:0;}img{width:53.98mm;height:85.6mm;display:block;page-break-after:always;}}</style></head><body><img src="${fCan.toDataURL('image/jpeg', 1.0)}"><img src="${bCan.toDataURL('image/jpeg', 1.0)}"></body></html>`);
        doc.close();
        frame.onload = () => {
            frame.contentWindow.focus();
            frame.contentWindow.print();
            setTimeout(() => frame.remove(), 1200);
        };
    });

    // ======================================================================
    // 13. BOOTSTRAP SESSION CHECK ON PAGE LOAD
    // ======================================================================
    try {
        await hydrateAuthenticatedWorkspace();
    } catch (err) {
        // Not logged in -> load server-side Login CAPTCHA
        await loadCaptchaInto('login-captcha-img', (t) => { loginCaptchaToken = t; });
    }
});