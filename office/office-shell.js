/* ============================================================================
   NEW HORIZONS FOUNDATION (NHF) — V2.0 DIGITAL OFFICE & FINANCE ERP SHELL
   Location: office/office-shell.js
   Zero Exposed Keys: All Auth, DB Queries, RPCs, Private Vault Storage &
   Python SMTP Emails flow securely through /api/* with HttpOnly JWT Cookies.
   ============================================================================ */

(function () {
    const NHF_ORG = {
        name: 'New Horizons Foundation',
        address: 'Santipur, Nadia, West Bengal, Pin: 741404',
        domain: 'www.nhf.org.in',
        email: 'teamnhf2022ngo@gmail.com',
        regNo: 'IV-190200447/2022',
        darpanId: 'WB/2022/0320105',
        logoUrl: '../images/New Logo.png'
    };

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

    const ROLE_LABELS = {
        'chairman': 'Chairman-Founder',
        'co-founder': 'Co-Founder',
        'treasurer': 'Treasurer',
        'secretary': 'Secretary',
        'ceo': 'CEO',
        'it-head': 'IT-Head'
    };

    const PERM_RANKS = {
        'none': 0,
        'view': 1,
        'draft': 2,
        'manage': 2,
        'verify': 3,
        'approve': 4,
        'full': 4
    };

    const ERP_MODULES = [
        { key: 'mis',            label: 'Executive MIS',        href: 'mis.html',        icon: 'fa-solid fa-chart-pie',           color: '#38bdf8', group: 'Executive' },
        { key: 'treasurer',      label: 'Treasurer & Vouchers', href: 'treasurer.html',  icon: 'fa-solid fa-file-invoice-dollar', color: '#34d399', group: 'Finance & Accounts', badgeId: 'badge-treasurer' },
        { key: 'ledger',         label: 'General Ledger',       href: 'ledger.html',     icon: 'fa-solid fa-book',                color: '#60a5fa', group: 'Finance & Accounts' },
        { key: 'passbooks',      label: 'Passbooks & BRS',      href: 'passbooks.html',  icon: 'fa-solid fa-building-columns',    color: '#a78bfa', group: 'Finance & Accounts' },
        { key: 'office_docs',    label: 'Office Vault & Books', href: 'vault.html',      icon: 'fa-solid fa-folder-tree',         color: '#fbbf24', group: 'Office & Governance', badgeId: 'badge-vault' },
        { key: 'datasheets',     label: 'Data Sheets',          href: 'datasheets.html', icon: 'fa-solid fa-table-cells',         color: '#f472b6', group: 'Office & Governance' },
        { key: 'annual_reports', label: 'Annual Reports',       href: 'reports.html',    icon: 'fa-solid fa-file-contract',       color: '#fb7185', group: 'Office & Governance' }
    ];

    // Internal Runtime State
    const state = {
        initialized: false,
        user: null,
        erpLevels: {},
        settings: null,
        rolePolicies: [],
        rolePolicyMap: {},
        financialYears: [],
        activeFy: '2026-27',
        activeFyObj: null,
        currentPageOpts: null
    };

    // =========================================================================
    // 0. SECURE PYTHON API ADAPTER (DROP-IN REPLACEMENT FOR SUPABASE CLIENT)
    //    Ensures all 8 ERP modules work cleanly with ZERO keys in the browser.
    // =========================================================================
    const uploadedPublicUrlCache = new Map();

    async function apiJson(url, options = {}) {
        const resp = await fetch(url, {
            credentials: 'include',
            cache: 'no-store',
            ...options
        });
        const ct = resp.headers.get('content-type') || '';
        const data = ct.includes('application/json') ? await resp.json().catch(() => ({})) : {};
        if (!resp.ok) {
            const err = new Error(data.detail || `Server error (${resp.status})`);
            err.status = resp.status;
            throw err;
        }
        return data;
    }

    class ErpQueryBuilder {
        constructor(table) {
            this._table = table;
            this._op = 'select';
            this._params = {};
            this._orders = [];
            this._payload = null;
            this._single = false;
            this._headCount = false;
            this._emptyShortCircuit = false;
        }

        select(cols = '*', opts = {}) {
            // Preserve insert/update op when chained as .insert(...).select().single()
            if (this._op === 'select') {
                this._params.select = cols || '*';
            }
            if (opts && opts.head && opts.count) {
                this._headCount = true;
            }
            return this;
        }

        insert(rows) {
            this._op = 'insert';
            this._payload = Array.isArray(rows) ? rows : [rows];
            return this;
        }

        update(payload) {
            this._op = 'update';
            this._payload = payload;
            return this;
        }

        delete() {
            this._op = 'delete';
            return this;
        }

        eq(col, val) {
            this._params[col] = `eq.${val}`;
            return this;
        }

        neq(col, val) {
            this._params[col] = `neq.${val}`;
            return this;
        }

        gt(col, val) {
            this._params[col] = `gt.${val}`;
            return this;
        }

        gte(col, val) {
            this._params[col] = `gte.${val}`;
            return this;
        }

        lt(col, val) {
            this._params[col] = `lt.${val}`;
            return this;
        }

        lte(col, val) {
            this._params[col] = `lte.${val}`;
            return this;
        }

        ilike(col, val) {
            this._params[col] = `ilike.${val}`;
            return this;
        }

        in(col, arr) {
            if (!Array.isArray(arr) || arr.length === 0) {
                this._emptyShortCircuit = true;
                return this;
            }
            const formatted = arr.map((v) => {
                const s = String(v);
                return /[,"\s()]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
            });
            this._params[col] = `in.(${formatted.join(',')})`;
            return this;
        }

        not(col, op, val) {
            const vStr = val === null ? 'null' : String(val);
            this._params[col] = `not.${op}.${vStr}`;
            return this;
        }

        order(col, opts = {}) {
            const dir = opts.ascending === false ? 'desc' : 'asc';
            let clause = `${col}.${dir}`;
            if (opts.nullsFirst === true) clause += '.nullsfirst';
            else if (opts.nullsFirst === false) clause += '.nullslast';
            this._orders.push(clause);
            return this;
        }

        limit(n) {
            this._params.limit = String(n);
            return this;
        }

        single() {
            this._single = true;
            return this;
        }

        maybeSingle() {
            this._single = true;
            return this;
        }

        async _execute() {
            if (this._emptyShortCircuit) {
                return { data: this._single ? null : [], count: 0, error: null };
            }
            const finalParams = { ...this._params };
            if (this._orders.length > 0) {
                finalParams.order = this._orders.join(',');
            }
            try {
                const res = await apiJson('/api/erp/query', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        table: this._table,
                        op: this._op,
                        params: finalParams,
                        payload: this._payload,
                        single: this._single,
                        head_count: this._headCount
                    })
                });
                return {
                    data: res.data ?? null,
                    count: res.count ?? null,
                    error: null
                };
            } catch (err) {
                return { data: null, count: 0, error: err };
            }
        }

        then(resolve, reject) {
            return this._execute().then(resolve, reject);
        }

        catch(reject) {
            return this._execute().catch(reject);
        }
    }

    const erpProxyClient = {
        from(table) {
            return new ErpQueryBuilder(table);
        },
        async rpc(fnName, params = {}) {
            try {
                const res = await apiJson(`/api/erp/rpc/${encodeURIComponent(fnName)}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ params })
                });
                return { data: res.data ?? null, error: null };
            } catch (err) {
                return { data: null, error: err };
            }
        },
        storage: {
            from(bucket) {
                return {
                    async upload(storagePath, file) {
                        try {
                            const fd = new FormData();
                            fd.append('bucket', bucket);
                            const folderPart = String(storagePath || '').includes('/')
                                ? storagePath.split('/').slice(0, -1).join('/')
                                : 'uploads';
                            fd.append('folder', folderPart);
                            fd.append('fy_code', state.activeFy || '2026-27');
                            fd.append('file', file);

                            const res = await apiJson('/api/erp/storage/upload', {
                                method: 'POST',
                                body: fd
                            });
                            if (res.public_url) {
                                uploadedPublicUrlCache.set(`${bucket}:${storagePath}`, res.public_url);
                            }
                            return { data: { path: res.path, publicUrl: res.public_url }, error: null };
                        } catch (err) {
                            return { data: null, error: err };
                        }
                    },
                    getPublicUrl(storagePath) {
                        const cached = uploadedPublicUrlCache.get(`${bucket}:${storagePath}`) || '';
                        return { data: { publicUrl: cached } };
                    }
                };
            }
        }
    };

    // =========================================================================
    // 1. HISTORY-SAFE LOGOUT & BACK-BUTTON REDIRECT TO MAIN WEBSITE
    // =========================================================================
    window.addEventListener('pageshow', async (event) => {
        if (event.persisted || sessionStorage.getItem('nhf_just_logged_out') === '1') {
            try {
                await apiJson('/api/auth/me');
            } catch (err) {
                window.location.replace('/');
            }
        }
    });

    async function performErpLogout() {
        try {
            await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
        } catch (e) {}
        sessionStorage.removeItem('nhf_active_fy');
        sessionStorage.setItem('nhf_just_logged_out', '1');
        // Redirect through admin.html?logged_out=1 so pressing Back redirects straight to Main Website (/)
        window.location.replace('../admin.html?logged_out=1');
    }

    // =========================================================================
    // 2. FORMATTING & UTILITY HELPERS
    // =========================================================================
    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatRoleLabel(role) {
        if (!role) return 'Officer';
        const lower = String(role).trim().toLowerCase();
        if (ROLE_LABELS[lower]) return ROLE_LABELS[lower];
        if (state.rolePolicyMap[lower] && state.rolePolicyMap[lower].role_label) {
            return state.rolePolicyMap[lower].role_label;
        }
        return String(role)
            .trim()
            .replace(/[-_]+/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase());
    }

    function getDisplayName(userObj = state.user) {
        if (!userObj) return 'Administrator';
        if (userObj.display_name && String(userObj.display_name).trim() !== '') {
            return String(userObj.display_name).trim();
        }
        if (userObj.name && String(userObj.name).trim() !== '') {
            return String(userObj.name).trim();
        }
        return formatRoleLabel(userObj.role);
    }

    function getRole() {
        return state.user && state.user.role ? String(state.user.role).trim().toLowerCase() : '';
    }

    function isChairman() {
        return !!(state.user && state.user.is_chairman) || getRole() === 'chairman';
    }

    function canManageGovernance() {
        return isChairman() || !!(state.user && state.user.permissions && state.user.permissions.governance);
    }

    function formatINR(amount, includeSymbol = true) {
        const num = Number(amount || 0);
        const formatted = (isNaN(num) ? 0 : num).toLocaleString('en-IN', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
        return includeSymbol ? `₹${formatted}` : formatted;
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

    function isActiveFyLocked() {
        return !!(state.activeFyObj && state.activeFyObj.is_locked);
    }

    // =========================================================================
    // 3. DYNAMIC PERMISSION & WORKFLOW POLICY RESOLVER
    // =========================================================================
    function getPermLevel(moduleKey) {
        if (!state.user) return 'none';
        if (isChairman()) return 'approve';
        if (state.erpLevels && state.erpLevels[moduleKey]) {
            return String(state.erpLevels[moduleKey]).toLowerCase();
        }
        return 'none';
    }

    function permRank(level) {
        return PERM_RANKS[String(level || 'none').toLowerCase()] || 0;
    }

    function hasPerm(moduleKey, minLevel = 'view') {
        if (isChairman()) return true;
        return permRank(getPermLevel(moduleKey)) >= permRank(minLevel);
    }

    function hasAnyErpAccess() {
        if (isChairman()) return true;
        return ERP_MODULES.some((m) => hasPerm(m.key, 'view'));
    }

    function getFirstAccessiblePage() {
        if (isChairman()) return 'mis.html';
        const match = ERP_MODULES.find((m) => hasPerm(m.key, 'view'));
        return match ? match.href : '../admin.html';
    }

    function evaluateVoucherTier(amount) {
        const cfg = state.settings || {
            tier1_max_amount: 2000,
            tier2_max_amount: 15000,
            tier1_checker_roles: ['treasurer', 'chairman'],
            tier1_approver_roles: ['treasurer', 'chairman'],
            tier2_checker_roles: ['treasurer', 'chairman'],
            tier2_approver_roles: ['chairman'],
            tier3_checker_roles: ['treasurer', 'secretary', 'chairman'],
            tier3_approver_roles: ['chairman'],
            tier3_require_resolution: true
        };
        const amt = Number(amount || 0);
        if (amt <= Number(cfg.tier1_max_amount)) {
            return {
                tier: 1,
                label: `Tier 1 (≤ ${formatINR(cfg.tier1_max_amount)})`,
                checkerRoles: cfg.tier1_checker_roles || ['treasurer', 'chairman'],
                approverRoles: cfg.tier1_approver_roles || ['treasurer', 'chairman'],
                requireResolution: false
            };
        }
        if (amt <= Number(cfg.tier2_max_amount)) {
            return {
                tier: 2,
                label: `Tier 2 (≤ ${formatINR(cfg.tier2_max_amount)})`,
                checkerRoles: cfg.tier2_checker_roles || ['treasurer', 'chairman'],
                approverRoles: cfg.tier2_approver_roles || ['chairman'],
                requireResolution: false
            };
        }
        return {
            tier: 3,
            label: `Tier 3 (> ${formatINR(cfg.tier2_max_amount)})`,
            checkerRoles: cfg.tier3_checker_roles || ['treasurer', 'secretary', 'chairman'],
            approverRoles: cfg.tier3_approver_roles || ['chairman'],
            requireResolution: !!cfg.tier3_require_resolution
        };
    }

    // =========================================================================
    // 4. TOAST NOTIFICATIONS, AUDIT LOG & PRIVATE VAULT FILES
    // =========================================================================
    function ensureToastContainer() {
        let container = document.getElementById('erp-toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'erp-toast-container';
            container.className = 'erp-toast-container';
            document.body.appendChild(container);
        }
        return container;
    }

    function toast(message, type = 'info', durationMs = 3800) {
        const container = ensureToastContainer();
        const el = document.createElement('div');
        const iconMap = {
            success: 'fa-solid fa-circle-check',
            error: 'fa-solid fa-circle-xmark',
            warn: 'fa-solid fa-triangle-exclamation',
            info: 'fa-solid fa-circle-info'
        };
        el.className = `erp-toast toast-${type}`;
        el.innerHTML = `<i class="${iconMap[type] || iconMap.info}"></i><span>${escapeHtml(message)}</span>`;
        container.appendChild(el);

        setTimeout(() => {
            el.style.opacity = '0';
            el.style.transform = 'translateY(8px)';
            el.style.transition = '0.2s ease';
            setTimeout(() => el.remove(), 220);
        }, durationMs);
    }

    async function logActivity(action, details) {
        if (!state.user) return;
        try {
            await erpProxyClient.from('activity_log').insert([{
                user_id: state.user.user_id,
                user_name: getDisplayName(),
                role: state.user.role,
                action,
                details
            }]);
        } catch (err) {}
    }

    async function nextRefNo(prefix, fyCode = state.activeFy) {
        const { data, error } = await erpProxyClient.rpc('nhf_next_ref_no', {
            p_prefix: prefix,
            p_fy_code: fyCode
        });
        if (error) throw error;
        return data;
    }

    async function uploadPrivateFile(folder, file) {
        if (!file) return { path: '', mime: '' };
        const fd = new FormData();
        fd.append('bucket', 'ngo-private-vault');
        fd.append('folder', folder);
        fd.append('fy_code', state.activeFy);
        fd.append('file', file);
        const res = await apiJson('/api/erp/storage/upload', { method: 'POST', body: fd });
        return { path: res.path, mime: res.mime || file.type || '' };
    }

    async function getPrivateSignedUrl(filePath) {
        if (!filePath) return '';
        const res = await apiJson(`/api/erp/storage/signed-url?path=${encodeURIComponent(filePath)}`);
        return res.signed_url || '';
    }

    async function openPrivateFile(filePath) {
        if (!filePath) {
            toast('No file attached to this record.', 'warn');
            return;
        }
        try {
            const url = await getPrivateSignedUrl(filePath);
            if (url) window.open(url, '_blank', 'noopener,noreferrer');
        } catch (err) {
            toast('Unable to open protected file. Check permissions.', 'error');
        }
    }

    async function sendEmailNotification(params) {
        if (!params || !params.to_email) return { sent: false };
        try {
            return await apiJson('/api/erp/email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    to_email: params.to_email,
                    to_name: params.to_name || 'Recipient',
                    subject: params.subject || 'New Horizons Foundation Notification',
                    email_title: params.email_title || params.subject || 'Official Notification',
                    message_body: params.message_body || '',
                    status_label: params.status_label || ''
                })
            });
        } catch (err) {
            return { sent: false, error: err };
        }
    }

    // =========================================================================
    // 5. OFFICIAL A4 PRINT ENGINE (BIG NEW LOGO.PNG), PDF LETTERHEAD & EXPORTS
    // =========================================================================
    function getOrgRegLine() {
        const cfg = state.settings || {};
        const parts = [`Reg No: ${NHF_ORG.regNo}`, `NGO Darpan ID: ${NHF_ORG.darpanId}`];
        if (cfg.org_pan) parts.push(`PAN: ${cfg.org_pan}`);
        if (cfg.org_12a_reg) parts.push(`12A: ${cfg.org_12a_reg}`);
        if (cfg.org_80g_reg && cfg.enable_80g_receipt) parts.push(`80G: ${cfg.org_80g_reg}`);
        return parts.join('  |  ');
    }

    async function generateQrDataUrl(text) {
        if (!text || typeof window.QRCode === 'undefined') return '';
        try {
            const temp = document.createElement('div');
            temp.style.cssText = 'position:fixed; left:-9999px; top:0;';
            document.body.appendChild(temp);
            new window.QRCode(temp, {
                text: String(text),
                width: 96,
                height: 96,
                colorDark: '#0B2C59',
                colorLight: '#ffffff',
                correctLevel: window.QRCode.CorrectLevel.M
            });
            await new Promise((r) => setTimeout(r, 60));
            const canvas = temp.querySelector('canvas');
            const img = temp.querySelector('img');
            const dataUrl = canvas ? canvas.toDataURL('image/png') : (img ? img.src : '');
            document.body.removeChild(temp);
            return dataUrl;
        } catch (e) {
            return '';
        }
    }

    async function openOfficialPrintWindow({
        title = 'Official Document',
        docCode = '',
        subtitle = '',
        bodyHtml = '',
        qrText = '',
        physicalLoc = '',
        signatures = ['Prepared By', 'Verified By (Treasurer)', 'Approved By (Chairman)'],
        orientation = 'portrait'
    }) {
        const qrDataUrl = qrText ? await generateQrDataUrl(qrText) : '';
        const regLine = getOrgRegLine();
        const printTimestamp = new Date().toLocaleString('en-IN');
        const absLogoUrl = new URL('../images/New Logo.png', window.location.href).href;

        const sigHtml = signatures && signatures.length > 0
            ? `<div class="sig-row">${signatures.map((s) => `<div class="sig-box"><div class="sig-line">${escapeHtml(s)}</div></div>`).join('')}</div>`
            : '';

        const frame = document.createElement('iframe');
        frame.style.cssText = 'position:fixed; right:0; bottom:0; width:0; height:0; border:0;';
        document.body.appendChild(frame);

        const doc = frame.contentWindow.document;
        doc.open();
        doc.write(`<!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <title>${escapeHtml(title)}${docCode ? ' — ' + escapeHtml(docCode) : ''}</title>
            <style>
                @page { size: A4 ${orientation}; margin: 12mm; }
                * { box-sizing: border-box; }
                body { font-family: 'Segoe UI', Arial, sans-serif; color: #0B2C59; margin: 0; padding: 0; font-size: 10pt; line-height: 1.45; }
                .lh-header { display: flex; align-items: center; justify-content: space-between; border-bottom: 3px solid #E59819; padding-bottom: 10px; margin-bottom: 14px; gap: 12px; }
                .lh-left { display: flex; align-items: center; gap: 14px; }
                .lh-logo { width: 72px; height: 72px; object-fit: contain; }
                .lh-org { font-size: 16pt; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; margin: 0; color: #0B2C59; }
                .lh-addr { font-size: 8.5pt; color: #475569; margin: 2px 0; }
                .lh-reg { font-size: 8pt; color: #0089A7; font-weight: 700; margin: 0; }
                .lh-qr { text-align: center; flex-shrink: 0; }
                .lh-qr img { width: 68px; height: 68px; border: 1px solid #0089A7; padding: 2px; border-radius: 5px; }
                .lh-qr span { display: block; font-size: 6.5pt; color: #0B2C59; margin-top: 2px; font-weight: 700; }
                .doc-banner { display: flex; justify-content: space-between; align-items: center; background: #F4F8FB; border-left: 4px solid #0B2C59; padding: 8px 12px; margin-bottom: 14px; }
                .doc-banner h2 { margin: 0; font-size: 12pt; text-transform: uppercase; letter-spacing: 0.4px; color: #0B2C59; }
                .doc-banner .doc-sub { font-size: 8.5pt; color: #475569; margin-top: 2px; }
                .doc-code { font-size: 10pt; font-weight: 800; color: #0B2C59; border: 1px solid #0089A7; background: #E6F6FA; padding: 4px 9px; border-radius: 5px; }
                table { width: 100%; border-collapse: collapse; margin: 10px 0; }
                th, td { border: 1px solid #cbd5e1; padding: 6px 8px; font-size: 9pt; text-align: left; }
                th { background: #F4F8FB; font-weight: 700; text-transform: uppercase; font-size: 8pt; color: #0B2C59; }
                .num { text-align: right; font-variant-numeric: tabular-nums; }
                .sig-row { display: flex; justify-content: space-between; gap: 20px; margin-top: 46px; page-break-inside: avoid; }
                .sig-box { flex: 1; text-align: center; }
                .sig-line { border-top: 1px solid #0B2C59; padding-top: 5px; font-weight: 700; font-size: 8.5pt; color: #0B2C59; }
                .doc-footer { margin-top: 22px; padding-top: 8px; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; font-size: 7.5pt; color: #64748b; }
            </style>
        </head>
        <body>
            <div class="lh-header">
                <div class="lh-left">
                    <img src="${absLogoUrl}" class="lh-logo" alt="NHF Logo" onerror="this.style.display='none'">
                    <div>
                        <h1 class="lh-org">${escapeHtml(NHF_ORG.name)}</h1>
                        <p class="lh-addr">${escapeHtml(NHF_ORG.address)} &bull; ${escapeHtml(NHF_ORG.domain)}</p>
                        <p class="lh-reg">${escapeHtml(regLine)}</p>
                    </div>
                </div>
                ${qrDataUrl ? `<div class="lh-qr"><img src="${qrDataUrl}" alt="QR"><span>${escapeHtml(docCode || 'VERIFIED')}</span></div>` : ''}
            </div>
            <div class="doc-banner">
                <div>
                    <h2>${escapeHtml(title)}</h2>
                    ${subtitle ? `<div class="doc-sub">${escapeHtml(subtitle)}</div>` : ''}
                </div>
                ${docCode ? `<div class="doc-code">${escapeHtml(docCode)}</div>` : ''}
            </div>
            <div class="doc-body">${bodyHtml}</div>
            ${sigHtml}
            <div class="doc-footer">
                <span>Physical File Ref: <strong>${escapeHtml(physicalLoc || '___________________________')}</strong></span>
                <span>Generated via NHF ERP by ${escapeHtml(getDisplayName())} on ${escapeHtml(printTimestamp)}</span>
            </div>
        </body>
        </html>`);
        doc.close();

        frame.onload = () => {
            setTimeout(() => {
                frame.contentWindow.focus();
                frame.contentWindow.print();
                setTimeout(() => frame.remove(), 1200);
            }, 250);
        };
    }

    function drawPdfLetterhead(doc, title, subtitle = '') {
        const pageW = doc.internal.pageSize.getWidth();
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.setTextColor(11, 44, 89);
        doc.text(NHF_ORG.name.toUpperCase(), pageW / 2, 14, { align: 'center' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);
        doc.text(`${NHF_ORG.address} | ${NHF_ORG.domain}`, pageW / 2, 19, { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(0, 137, 167);
        doc.text(getOrgRegLine(), pageW / 2, 23.5, { align: 'center' });

        doc.setDrawColor(229, 152, 25);
        doc.setLineWidth(0.8);
        doc.line(12, 26, pageW - 12, 26);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11.5);
        doc.setTextColor(11, 44, 89);
        doc.text(title, 12, 33);

        if (subtitle) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8.5);
            doc.setTextColor(100, 116, 139);
            doc.text(subtitle, 12, 38);
            return 43;
        }
        return 38;
    }

    function exportToExcel(rows, sheetName = 'Report', filename = 'NHF_Export.xlsx') {
        if (typeof XLSX === 'undefined') {
            toast('Excel library (SheetJS) not loaded on this page.', 'error');
            return;
        }
        if (!rows || rows.length === 0) {
            toast('No data available to export.', 'warn');
            return;
        }
        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
        XLSX.writeFile(wb, filename);
        logActivity('ERP Export', `Exported Excel file: ${filename}`);
    }

    function exportToCsv(rows, filename = 'NHF_Export.csv') {
        if (typeof XLSX === 'undefined') {
            toast('CSV library not loaded on this page.', 'error');
            return;
        }
        if (!rows || rows.length === 0) {
            toast('No data available to export.', 'warn');
            return;
        }
        const ws = XLSX.utils.json_to_sheet(rows);
        const csv = XLSX.utils.sheet_to_csv(ws);
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
        link.download = filename;
        link.click();
        logActivity('ERP Export', `Exported CSV file: ${filename}`);
    }

    // =========================================================================
    // 6. SIDEBAR, HEADER & LIVE BADGE COUNTERS (WITH NEW LOGO + OFFICER PHOTO)
    // =========================================================================
    function isMobileMode() {
        return window.innerWidth <= 1024;
    }

    function setSidebarOpen(open) {
        const sidebar = document.getElementById('erp-sidebar');
        const backdrop = document.getElementById('erp-sidebar-backdrop');
        if (!sidebar) return;

        if (open) {
            sidebar.classList.remove('sidebar-collapsed');
            if (isMobileMode() && backdrop) backdrop.classList.remove('hidden');
            if (!isMobileMode()) localStorage.setItem('nhf_erp_sidebar', 'open');
        } else {
            sidebar.classList.add('sidebar-collapsed');
            if (backdrop) backdrop.classList.add('hidden');
            if (!isMobileMode()) localStorage.setItem('nhf_erp_sidebar', 'collapsed');
        }
    }

    function renderSidebar(activePageKey) {
        const sidebar = document.getElementById('erp-sidebar');
        if (!sidebar) return;

        const groups = ['Executive', 'Finance & Accounts', 'Office & Governance'];
        let navHtml = '';

        groups.forEach((groupName) => {
            const visibleItems = ERP_MODULES.filter((m) => m.group === groupName && hasPerm(m.key, 'view'));
            if (visibleItems.length === 0) return;

            navHtml += `<div class="sidebar-nav-section">${escapeHtml(groupName)}</div>`;
            visibleItems.forEach((item) => {
                const isActive = activePageKey === item.key ? 'active' : '';
                const badgeSlot = item.badgeId ? `<span id="${item.badgeId}" class="sidebar-badge-count hidden">0</span>` : '';
                navHtml += `
                    <a href="${item.href}" class="sidebar-nav-link ${isActive}">
                        <span class="sidebar-nav-link-inner">
                            <i class="${item.icon}" style="color: ${item.color};"></i>
                            <span>${escapeHtml(item.label)}</span>
                        </span>
                        ${badgeSlot}
                    </a>`;
            });
        });

        if (canManageGovernance()) {
            const isGovActive = activePageKey === 'governance' ? 'active' : '';
            navHtml += `
                <div class="sidebar-nav-section">Governance Controls</div>
                <a href="governance.html" class="sidebar-nav-link ${isGovActive}">
                    <span class="sidebar-nav-link-inner">
                        <i class="fa-solid fa-scale-balanced" style="color: #E59819;"></i>
                        <span>Governance &amp; Policies</span>
                    </span>
                </a>`;
        }

        const fallbackAvatar = getDefaultAvatar(state.user && state.user.gender);
        const avatarSrc = (state.user && state.user.photo_url) ? state.user.photo_url : fallbackAvatar;

        sidebar.innerHTML = `
            <div class="sidebar-top">
                <a href="${getFirstAccessiblePage()}" class="sidebar-brand">
                    <span class="sidebar-logo-badge"><img src="../images/New Logo.png" alt="NHF"></span>
                    <span>NHF Office<small>Finance &amp; ERP</small></span>
                </a>
                <button type="button" id="erp-sidebar-hide" class="sidebar-hide-btn" title="Hide Sidebar" aria-label="Hide Sidebar">
                    <i class="fa-solid fa-angles-left"></i>
                </button>
            </div>

            <div class="sidebar-user-card">
                <img src="${escapeHtml(avatarSrc)}" alt="Officer Photo" class="sidebar-user-avatar" onerror="this.src='${fallbackAvatar}'">
                <div class="sidebar-user-body">
                    <div class="sidebar-user-label">Signed In Officer</div>
                    <div class="sidebar-user-name">${escapeHtml(getDisplayName())}</div>
                    <div class="sidebar-meta-row">
                        <span class="sidebar-role-badge">${escapeHtml(formatRoleLabel(getRole()))}</span>
                        <span class="sidebar-fy-pill" id="sidebar-fy-display">
                            <i class="fa-regular fa-calendar"></i> FY ${escapeHtml(state.activeFy)}
                        </span>
                    </div>
                </div>
            </div>

            <nav class="sidebar-nav" aria-label="NHF Office ERP Navigation">
                ${navHtml}
            </nav>

            <div class="sidebar-footer">
                <a href="../admin.html" class="sidebar-back-admin">
                    <i class="fa-solid fa-arrow-left-long"></i> Website &amp; Member Admin
                </a>
                <button type="button" id="erp-logout-btn" class="btn btn-danger btn-sm btn-block">
                    <i class="fa-solid fa-right-from-bracket"></i> Log Out
                </button>
            </div>
        `;

        document.getElementById('erp-sidebar-hide')?.addEventListener('click', () => setSidebarOpen(false));
        document.getElementById('erp-sidebar-backdrop')?.addEventListener('click', () => setSidebarOpen(false));
        document.getElementById('erp-logout-btn')?.addEventListener('click', performErpLogout);

        if (isMobileMode()) setSidebarOpen(false);
        else setSidebarOpen(localStorage.getItem('nhf_erp_sidebar') !== 'collapsed');
    }

    function renderHeader(opts) {
        const header = document.getElementById('erp-header');
        if (!header) return;

        const fyOptions = state.financialYears.map((fy) => {
            const lockMark = fy.is_locked ? ' (Locked)' : (fy.is_active ? ' (Active)' : '');
            const selected = fy.fy_code === state.activeFy ? 'selected' : '';
            return `<option value="${escapeHtml(fy.fy_code)}" ${selected}>FY ${escapeHtml(fy.fy_code)}${lockMark}</option>`;
        }).join('');

        const fySelectorHtml = opts.showFySelector !== false ? `
            <div class="fy-selector-pill" title="Switch Financial Year">
                <i class="fa-solid fa-calendar-days text-primary"></i>
                <select id="erp-fy-select" aria-label="Select Financial Year">${fyOptions}</select>
            </div>` : '';

        const fallbackAvatar = getDefaultAvatar(state.user && state.user.gender);
        const avatarSrc = (state.user && state.user.photo_url) ? state.user.photo_url : fallbackAvatar;

        header.innerHTML = `
            <div class="erp-header-left">
                <button type="button" id="erp-sidebar-toggle" class="sidebar-toggle-btn" title="Show/Hide Menu" aria-label="Toggle Sidebar">
                    <i class="fa-solid fa-bars"></i>
                </button>
                <div>
                    <h1 class="erp-header-title">
                        <i class="${escapeHtml(opts.pageIcon || 'fa-solid fa-building-shield')} text-primary"></i>
                        <span>${escapeHtml(opts.pageTitle || 'NHF Office ERP')}</span>
                    </h1>
                    ${opts.pageSubtitle ? `<p class="erp-header-subtitle">${escapeHtml(opts.pageSubtitle)}</p>` : ''}
                </div>
            </div>
            <div class="erp-header-actions">
                ${fySelectorHtml}
                <a href="../admin.html" class="erp-header-avatar-link" title="Admin Portal & Profile">
                    <img src="${escapeHtml(avatarSrc)}" alt="Officer" onerror="this.src='${fallbackAvatar}'">
                    <span>${escapeHtml(getDisplayName())}</span>
                </a>
                <div id="erp-header-custom-actions" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;"></div>
            </div>
        `;

        document.getElementById('erp-sidebar-toggle')?.addEventListener('click', () => {
            const sidebar = document.getElementById('erp-sidebar');
            setSidebarOpen(sidebar && sidebar.classList.contains('sidebar-collapsed'));
        });

        const fySelect = document.getElementById('erp-fy-select');
        fySelect?.addEventListener('change', () => {
            state.activeFy = fySelect.value;
            state.activeFyObj = state.financialYears.find((f) => f.fy_code === state.activeFy) || null;
            sessionStorage.setItem('nhf_active_fy', state.activeFy);

            const sideFy = document.getElementById('sidebar-fy-display');
            if (sideFy) sideFy.innerHTML = `<i class="fa-regular fa-calendar"></i> FY ${escapeHtml(state.activeFy)}`;

            window.dispatchEvent(new CustomEvent('nhf:fy-changed', {
                detail: { fyCode: state.activeFy, fyObj: state.activeFyObj }
            }));

            if (typeof opts.onFyChange === 'function') {
                opts.onFyChange(state.activeFy, state.activeFyObj);
            }
        });
    }

    async function loadSidebarPendingBadges() {
        try {
            if (hasPerm('treasurer', 'view')) {
                const { count } = await erpProxyClient
                    .from('vouchers')
                    .select('id', { count: 'exact', head: true })
                    .in('status', ['pending_checker', 'pending_approver']);
                const badge = document.getElementById('badge-treasurer');
                if (badge && count > 0) {
                    badge.textContent = count > 99 ? '99+' : String(count);
                    badge.classList.remove('hidden');
                }
            }

            if (hasPerm('office_docs', 'view')) {
                const soon = new Date();
                soon.setDate(soon.getDate() + 30);
                const { count } = await erpProxyClient
                    .from('office_documents')
                    .select('id', { count: 'exact', head: true })
                    .not('expiry_date', 'is', null)
                    .lte('expiry_date', soon.toISOString().slice(0, 10));
                const badge = document.getElementById('badge-vault');
                if (badge && count > 0) {
                    badge.textContent = count > 99 ? '99+' : String(count);
                    badge.classList.remove('hidden');
                }
            }
        } catch (err) {}
    }

    // =========================================================================
    // 7. AUTH GATE & CORE SESSION BOOTSTRAP (/api/auth/me)
    // =========================================================================
    function showGateError(title, message, primaryHref = '../admin.html', primaryLabel = 'Go to Portal Login') {
        const gate = document.getElementById('erp-auth-gate');
        if (!gate) return;
        gate.classList.remove('hidden');
        gate.innerHTML = `
            <div class="erp-auth-gate-card">
                <i class="fa-solid fa-shield-halved gate-icon" style="color: var(--erp-danger);"></i>
                <h2>${escapeHtml(title)}</h2>
                <p>${escapeHtml(message)}</p>
                <a href="${escapeHtml(primaryHref)}" class="btn btn-primary btn-block">
                    <i class="fa-solid fa-arrow-right-to-bracket"></i> ${escapeHtml(primaryLabel)}
                </a>
            </div>`;
    }

    async function refreshCoreConfig() {
        const me = await apiJson('/api/auth/me');
        state.user = me.user;
        state.erpLevels = me.erp_levels || {};
        state.settings = me.governance_settings || null;
        state.rolePolicies = me.role_policies || [];
        state.rolePolicyMap = {};
        state.rolePolicies.forEach((p) => {
            state.rolePolicyMap[String(p.role_key || '').toLowerCase()] = p;
        });

        state.financialYears = me.financial_years || [];

        const savedFy = sessionStorage.getItem('nhf_active_fy');
        const validSaved = state.financialYears.find((f) => f.fy_code === savedFy);
        const defaultFy = state.financialYears.find((f) => f.is_active) || state.financialYears[0];

        if (validSaved) {
            state.activeFy = validSaved.fy_code;
            state.activeFyObj = validSaved;
        } else if (state.settings && state.settings.active_fy) {
            state.activeFy = state.settings.active_fy;
            state.activeFyObj = state.financialYears.find((f) => f.fy_code === state.activeFy) || defaultFy || null;
        } else if (defaultFy) {
            state.activeFy = defaultFy.fy_code;
            state.activeFyObj = defaultFy;
        }
    }

    async function init(options = {}) {
        state.currentPageOpts = options;

        try {
            await refreshCoreConfig();

            if (options.chairmanOnly && !canManageGovernance()) {
                showGateError(
                    'Governance Authorization Required',
                    'Governance thresholds, approval tiers, and role boundary templates require Chairman or delegated Governance authorization.',
                    getFirstAccessiblePage(),
                    'Return to My Workspace'
                );
                return false;
            }

            if (options.moduleKey && !hasPerm(options.moduleKey, options.requiredLevel || 'view')) {
                showGateError(
                    'Access Restricted',
                    `Your current role (${formatRoleLabel(getRole())}) does not have permission to open this module.`,
                    getFirstAccessiblePage(),
                    'Return to Authorized Module'
                );
                return false;
            }

            sessionStorage.removeItem('nhf_just_logged_out');
            renderSidebar(options.chairmanOnly ? 'governance' : options.moduleKey);
            renderHeader(options);

            document.getElementById('erp-auth-gate')?.classList.add('hidden');
            document.getElementById('erp-workspace')?.classList.remove('hidden');

            window.addEventListener('resize', () => {
                if (!isMobileMode()) {
                    document.getElementById('erp-sidebar-backdrop')?.classList.add('hidden');
                }
            });

            state.initialized = true;
            loadSidebarPendingBadges();
            return true;
        } catch (err) {
            if (err && err.status === 401) {
                if (sessionStorage.getItem('nhf_just_logged_out') === '1') {
                    window.location.replace('/');
                    return false;
                }
                showGateError(
                    'Authentication Required',
                    'Please sign in through the NHF Secure Admin Portal to access the Digital Office & Finance ERP.',
                    '../admin.html',
                    'Sign In at NHF Portal'
                );
                return false;
            }
            console.error('ERP Shell Init Error:', err);
            showGateError(
                'Connection Error',
                'Could not reach the NHF Python backend. Please verify your server is online and try again.',
                '../admin.html',
                'Back to Admin Portal'
            );
            return false;
        }
    }

    // Expose Global ERP API (100% compatible with mis.js, treasurer.js, ledger.js, passbooks.js, vault.js, datasheets.js, reports.js, governance.js)
    window.NHFOffice = {
        supabase: erpProxyClient,
        ORG: NHF_ORG,
        ERP_MODULES,
        init,
        refreshCoreConfig,
        get state() { return state; },
        get user() { return state.user; },
        get settings() { return state.settings; },
        get rolePolicies() { return state.rolePolicies; },
        get financialYears() { return state.financialYears; },
        get activeFy() { return state.activeFy; },
        get activeFyObj() { return state.activeFyObj; },
        isActiveFyLocked,
        isChairman,
        getRole,
        getDisplayName,
        formatRoleLabel,
        getPermLevel,
        hasPerm,
        hasAnyErpAccess,
        evaluateVoucherTier,
        escapeHtml,
        formatINR,
        formatDateGB,
        getTodayISO,
        toast,
        logActivity,
        nextRefNo,
        uploadPrivateFile,
        getPrivateSignedUrl,
        openPrivateFile,
        openOfficialPrintWindow,
        drawPdfLetterhead,
        exportToExcel,
        exportToCsv,
        sendEmailNotification,
        getDefaultAvatar
    };
})();