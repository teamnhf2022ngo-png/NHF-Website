/* ==========================================================================
   NEW HORIZONS FOUNDATION (NHF) — V2.0 PUBLIC DATA LOADER
   Location: public.js
   Fetches Announcements, Website Content, Ordered Team Profiles, Published
   Annual Reports, Active Members & Welcome Popup securely from Python API.
   ========================================================================== */

document.addEventListener('DOMContentLoaded', async () => {
    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtINR(n) {
        return '₹' + Number(n || 0).toLocaleString('en-IN', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
    }

    // ----------------------------------------------------------------------
    // POPUP BANNER CONTROLLER (EVERY VISIT, RELOAD, HOME, BRAND & LOGO CLICK)
    // ----------------------------------------------------------------------
    let activePopupImageUrl = '';
    const popupEl = document.getElementById('welcome-popup');
    const popupImg = document.getElementById('popup-banner-img');
    const closePopupBtn = document.getElementById('close-popup-btn');

    function closePopup() {
        popupEl?.classList.add('hidden');
    }

    function showPopupIfActive() {
        if (!activePopupImageUrl || !popupEl || !popupImg) return;
        popupImg.src = activePopupImageUrl;
        popupEl.classList.remove('hidden');
    }

    closePopupBtn?.addEventListener('click', closePopup);
    popupEl?.addEventListener('click', (e) => {
        if (e.target === popupEl) closePopup();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && popupEl && !popupEl.classList.contains('hidden')) {
            closePopup();
        }
    });

    // Re-open popup on every Home, Brand Name, Header Logo & Footer Logo click
    window.addEventListener('nhf:show-popup', showPopupIfActive);

    // Detect if visitor landed directly via QR code (/verify or ?id=...)
    const urlParams = new URLSearchParams(window.location.search);
    const isDirectVerifyLanding =
        window.location.pathname.startsWith('/verify') || urlParams.has('id');

    // ----------------------------------------------------------------------
    // FETCH ALL PUBLIC DATA FROM PYTHON BACKEND (/api/public/bootstrap)
    // ----------------------------------------------------------------------
    let bootstrapData = null;
    try {
        const resp = await fetch('/api/public/bootstrap', { cache: 'no-store' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        bootstrapData = await resp.json();
    } catch (err) {
        console.error('Error loading public website data:', err);
        const errHtml =
            '<p style="color:#dc2626; font-weight:700;"><i class="fa-solid fa-triangle-exclamation"></i> Unable to connect to server. Please refresh in a moment.</p>';
        [
            'home-notices-container',
            'home-events-container',
            'page-notices-container',
            'page-events-container',
            'page-orders-container',
            'page-tenders-container'
        ].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = errHtml;
        });
        window.dispatchEvent(new CustomEvent('nhf:bootstrap-loaded', { detail: null }));
        return;
    }

    // Share bootstrap payload globally so member.js uses it immediately
    window.__NHF_BOOTSTRAP__ = bootstrapData;
    window.dispatchEvent(new CustomEvent('nhf:bootstrap-loaded', { detail: bootstrapData }));

    // ----------------------------------------------------------------------
    // MODULE 1: ANNOUNCEMENTS (HOME TICKERS + FULL SUBPAGE TABS)
    // ----------------------------------------------------------------------
    const allAnnouncements = Array.isArray(bootstrapData.announcements) ? bootstrapData.announcements : [];
    const notices = allAnnouncements.filter((item) => item.category === 'Notice');
    const events = allAnnouncements.filter((item) => item.category === 'Event');
    const orders = allAnnouncements.filter((item) => item.category === 'Order');
    const tenders = allAnnouncements.filter((item) => item.category === 'Tender');

    function renderAnnouncementCards(containerId, items, limit = null) {
        const container = document.getElementById(containerId);
        if (!container) return;

        container.innerHTML = '';
        container.removeAttribute('data-duplicated');

        if (!items || items.length === 0) {
            container.innerHTML =
                '<p class="text-muted" style="font-style: italic; padding: 10px;"><i class="fa-solid fa-folder-open"></i> No updates available at this time.</p>';
            const vp = container.closest('.ticker-viewport');
            if (vp) vp.classList.remove('active-ticker');
            return;
        }

        const displayItems = limit ? items.slice(0, limit) : items;
        displayItems.forEach((item) => {
            const card = document.createElement('div');
            card.className = 'modern-announcement-card';

            const pdfButtonHTML = item.file_url
                ? `<a href="${escapeHtml(item.file_url)}" target="_blank" rel="noopener noreferrer" class="btn-download">
                       <i class="fa-solid fa-file-pdf"></i> Download PDF
                   </a>`
                : '';

            let newBadge = '';
            if (item.created_at) {
                const diffDays = Math.ceil(Math.abs(Date.now() - new Date(item.created_at).getTime()) / (1000 * 60 * 60 * 24));
                if (diffDays <= 7) {
                    newBadge = '<span class="ann-new-badge">NEW</span>';
                }
            }

            card.innerHTML = `
                <div class="ann-meta">
                    <span class="ann-category">${escapeHtml(item.category)}</span>
                    ${newBadge}
                </div>
                <h3>${escapeHtml(item.title)}</h3>
                <div class="content-div">${item.content || ''}</div>
                ${pdfButtonHTML}
            `;
            container.appendChild(card);
        });

        const isHomeContainer =
            containerId === 'home-notices-container' || containerId === 'home-events-container';
        const viewport = container.closest('.ticker-viewport');

        if (isHomeContainer && viewport) {
            if (items.length > 1) {
                viewport.classList.add('active-ticker');
                if (!container.getAttribute('data-duplicated')) {
                    container.innerHTML += container.innerHTML;
                    container.setAttribute('data-duplicated', 'true');
                }
            } else {
                viewport.classList.remove('active-ticker');
            }
        }
    }

    renderAnnouncementCards('home-notices-container', notices, 100);
    renderAnnouncementCards('home-events-container', events, 100);
    renderAnnouncementCards('page-notices-container', notices);
    renderAnnouncementCards('page-events-container', events);
    renderAnnouncementCards('page-orders-container', orders);
    renderAnnouncementCards('page-tenders-container', tenders);

    // ----------------------------------------------------------------------
    // MODULE 2: DYNAMIC WEBSITE CONTENT
    // ----------------------------------------------------------------------
    const contentMap = bootstrapData.website_content || {};
    Object.entries(contentMap).forEach(([sectionName, htmlContent]) => {
        const el = document.getElementById(`dynamic-${sectionName}`);
        if (el && htmlContent !== null && htmlContent !== undefined && String(htmlContent).trim() !== '') {
            el.innerHTML = htmlContent;
        }
    });

    // Update Hero Impact Ribbon Active Members Counter
    const activeMembersCount = Array.isArray(bootstrapData.members) ? bootstrapData.members.length : 0;
    const statMembersEl = document.getElementById('stat-active-members');
    if (statMembersEl) {
        statMembersEl.textContent = activeMembersCount > 0 ? `${activeMembersCount}+` : 'Active';
    }

    // ----------------------------------------------------------------------
    // MODULE 3: TEAM DIRECTORY (IN EXACT ADMIN DRAG-AND-DROP SEQUENCE)
    // ----------------------------------------------------------------------
    const teamData = Array.isArray(bootstrapData.team_members) ? bootstrapData.team_members : [];
    const teamContainer = document.getElementById('public-team-container');
    const modalTeamContainer = document.getElementById('modal-team-directory-container');

    if (teamContainer) {
        teamContainer.innerHTML = '';
        if (modalTeamContainer) modalTeamContainer.innerHTML = '';

        if (teamData.length === 0) {
            const emptyMsg =
                '<p class="text-muted" style="text-align: center; flex: 1 1 100%;">The team directory is currently being updated.</p>';
            teamContainer.innerHTML = emptyMsg;
            if (modalTeamContainer) modalTeamContainer.innerHTML = emptyMsg;
        } else {
            teamData.forEach((member) => {
                const card = document.createElement('div');
                card.className = 'team-card';
                card.innerHTML = `
                    <img src="${escapeHtml(member.image_url)}" alt="${escapeHtml(member.name)}" class="team-photo" onerror="this.src='https://via.placeholder.com/150'">
                    <h3>${escapeHtml(member.name)}</h3>
                    <p>${escapeHtml(member.designation)}</p>
                `;
                teamContainer.appendChild(card);
                if (modalTeamContainer) {
                    modalTeamContainer.appendChild(card.cloneNode(true));
                }
            });
        }
    }

    // ----------------------------------------------------------------------
    // MODULE 4: WELCOME POPUP BANNER (SHOWS EVERY VISIT / RELOAD ON HOME)
    // ----------------------------------------------------------------------
    if (bootstrapData.popup && bootstrapData.popup.status === 'active' && bootstrapData.popup.image_url) {
        activePopupImageUrl = bootstrapData.popup.image_url;
        if (!isDirectVerifyLanding && window.location.hash !== '#annual-reports') {
            showPopupIfActive();
        }
    }

    // ----------------------------------------------------------------------
    // MODULE 5: PUBLISHED ANNUAL REPORTS & FINANCIAL DISCLOSURES
    // ----------------------------------------------------------------------
    const reportsContainer = document.getElementById('public-annual-reports-container');
    const reportsData = Array.isArray(bootstrapData.annual_reports) ? bootstrapData.annual_reports : [];

    if (reportsContainer) {
        if (reportsData.length === 0) {
            reportsContainer.innerHTML = `
                <div class="glass-card" style="text-align:center; padding:32px 20px;">
                    <i class="fa-solid fa-file-contract" style="font-size:2rem; color:#94a3b8; margin-bottom:10px;"></i>
                    <p class="text-muted" style="margin:0;">Annual reports are currently being compiled and audited. Published reports will appear here shortly.</p>
                </div>`;
        } else {
            reportsContainer.innerHTML = reportsData.map((r) => {
                const m = r.compiled_metrics_json || {};
                const f = r.financial_summary_json || {};
                const pubDate = r.published_at ? new Date(r.published_at).toLocaleDateString('en-GB') : '';
                const progPct = Number(f.program_ratio_pct || 0).toFixed(1);

                const reportPdfBtn = r.annual_report_pdf_url
                    ? `<a href="${escapeHtml(r.annual_report_pdf_url)}" target="_blank" rel="noopener noreferrer" class="btn-download">
                           <i class="fa-solid fa-file-pdf"></i> Download Annual Report (PDF)
                       </a>`
                    : '';

                const auditPdfBtn = r.audited_statement_pdf_url
                    ? `<a href="${escapeHtml(r.audited_statement_pdf_url)}" target="_blank" rel="noopener noreferrer" class="btn-download" style="background:var(--teal);">
                           <i class="fa-solid fa-file-invoice-dollar"></i> Audited Financial Statement (PDF)
                       </a>`
                    : '';

                return `
                    <div class="modern-announcement-card glass-card" style="padding:24px; margin-bottom:20px; text-align:left;">
                        <div class="ann-meta" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                            <span class="ann-category">FY ${escapeHtml(r.fy_code)}</span>
                            ${pubDate ? `<span style="font-size:0.82rem; color:#64748b; font-weight:700;"><i class="fa-solid fa-circle-check" style="color:#059669;"></i> Board Approved &bull; Published ${escapeHtml(pubDate)}</span>` : ''}
                        </div>
                        <h3 style="margin:0 0 12px 0; font-size:1.3rem;">${escapeHtml(r.title)}</h3>
                        <div class="content-div" style="margin-bottom:16px;">${r.executive_summary_html || ''}</div>
                        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; margin-bottom:18px; padding:14px; background:var(--bg-main); border:1px solid var(--border-light); border-radius:10px;">
                            <div>
                                <div style="font-size:0.72rem; text-transform:uppercase; color:#64748b; font-weight:700;">Total Receipts</div>
                                <div style="font-size:1.05rem; font-weight:800; color:#059669;">${fmtINR(f.total_receipts)}</div>
                            </div>
                            <div>
                                <div style="font-size:0.72rem; text-transform:uppercase; color:#64748b; font-weight:700;">Total Expenditure</div>
                                <div style="font-size:1.05rem; font-weight:800; color:var(--navy);">${fmtINR(f.total_expenditure)}</div>
                            </div>
                            <div>
                                <div style="font-size:0.72rem; text-transform:uppercase; color:#64748b; font-weight:700;">Program Efficiency</div>
                                <div style="font-size:1.05rem; font-weight:800; color:var(--teal-dark);">${progPct}% Direct Welfare</div>
                            </div>
                            <div>
                                <div style="font-size:0.72rem; text-transform:uppercase; color:#64748b; font-weight:700;">Grassroots Impact</div>
                                <div style="font-size:1.05rem; font-weight:800; color:var(--gold-dark);">${Number(m.beneficiaries_served || 0)} Beneficiaries</div>
                            </div>
                        </div>
                        <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
                            ${reportPdfBtn}
                            ${auditPdfBtn}
                            ${(!reportPdfBtn && !auditPdfBtn) ? '<span class="text-muted" style="font-size:0.85rem;"><em>Official PDF downloads will be attached shortly.</em></span>' : ''}
                        </div>
                    </div>`;
            }).join('');
        }
    }

    // Deep-link support for QR codes on printed Annual Reports (https://nhf.org.in/#annual-reports)
    if (window.location.hash === '#annual-reports' && window.NHFPublicNav) {
        window.NHFPublicNav.openInnerPage('page-annual-reports', true);
    }
});