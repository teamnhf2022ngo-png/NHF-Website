/* ============================================================================
   NHF ANNUAL REPORTS HANDLER (office/reports.js)
   Handles: FY Annual Report Initialization, Live Auto-Compilation across
   Finance + Members + Data Sheets + Governance, CKEditor Narrative Drafting,
   Three-Pillar Sign-Off (CEO / Treasurer / Secretary), Official PDF Uploads
   to Public Bucket, Chairman Publish-to-Website Toggle & A4/PDF Draft Exports
   ============================================================================ */

document.addEventListener('DOMContentLoaded', async () => {
    const ERP = window.NHFOffice;
    if (!ERP) return;

    const ok = await ERP.init({
        moduleKey: 'annual_reports',
        requiredLevel: 'view',
        pageTitle: 'Annual Reports Handler',
        pageSubtitle: 'Auto-compile FY impact & audited finances, collect 3-pillar sign-offs & publish to nhf.org.in',
        pageIcon: 'fa-solid fa-file-contract',
        onFyChange: () => reloadReportsData()
    });
    if (!ok) return;

    // =========================================================================
    // STATE & PERMISSIONS
    // =========================================================================
    const permLevel = ERP.getPermLevel('annual_reports');
    const canManage = ERP.hasPerm('annual_reports', 'manage');
    const canPublish = ERP.isChairman() || ERP.hasPerm('annual_reports', 'approve');
    const currentRole = ERP.getRole();

    const canSignCeo       = canManage && (currentRole === 'ceo' || ERP.isChairman());
    const canSignTreasurer = canManage && (currentRole === 'treasurer' || ERP.isChairman());
    const canSignSecretary = canManage && (currentRole === 'secretary' || ERP.isChairman());

    const FINAL_VOUCHER_STATUSES = ['approved', 'disbursed', 'physically_archived'];
    const EDITOR_IDS = ['ar-exec-editor', 'ar-prog-editor', 'ar-gov-editor'];

    let allReports = [];
    let currentReport = null;
    let editorsInitialized = false;

    const permBadge = document.getElementById('ar-perm-badge');
    if (permBadge) permBadge.textContent = `Access: ${permLevel.toUpperCase()}`;

    // =========================================================================
    // TAB NAVIGATION & CKEDITOR HELPERS
    // =========================================================================
    function switchTab(tabId) {
        document.querySelectorAll('.erp-tab-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.tab === tabId);
        });
        document.querySelectorAll('.ar-tab-panel').forEach(p => {
            p.classList.toggle('hidden', p.id !== tabId);
        });
    }

    document.querySelectorAll('.erp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    function ensureEditors() {
        if (editorsInitialized || typeof window.CKEDITOR === 'undefined') return;
        EDITOR_IDS.forEach(id => {
            const el = document.getElementById(id);
            if (el && !window.CKEDITOR.instances[id]) {
                window.CKEDITOR.replace(id, {
                    versionCheck: false,
                    height: 175,
                    readOnly: !canManage
                });
            }
        });
        editorsInitialized = true;
    }

    function getEditorVal(id) {
        if (editorsInitialized && window.CKEDITOR && window.CKEDITOR.instances[id]) {
            return window.CKEDITOR.instances[id].getData();
        }
        return document.getElementById(id)?.value || '';
    }

    function setEditorVal(id, html) {
        if (editorsInitialized && window.CKEDITOR && window.CKEDITOR.instances[id]) {
            window.CKEDITOR.instances[id].setData(html || '');
        } else {
            const el = document.getElementById(id);
            if (el) el.value = html || '';
        }
    }

    function stripHtmlToPlain(html) {
        const div = document.createElement('div');
        div.innerHTML = html || '';
        return (div.textContent || div.innerText || '').replace(/\s+\n/g, '\n').trim();
    }

    async function safeQuery(promise, fallback = []) {
        try {
            const { data, error } = await promise;
            if (error) return fallback;
            return data ?? fallback;
        } catch (e) {
            return fallback;
        }
    }

    // =========================================================================
    // LIVE FY AUTO-COMPILER (AGGREGATES FINANCE + IMPACT + GOVERNANCE)
    // =========================================================================
    async function compileLiveFyData(fyCode) {
        const [
            coas,
            ledger,
            vouchers,
            sheets,
            members,
            minutes,
            docs,
            assets
        ] = await Promise.all([
            safeQuery(ERP.supabase.from('chart_of_accounts').select('id, code, name, account_type')),
            safeQuery(ERP.supabase.from('ledger_entries').select('coa_id, debit, credit, event_tag').eq('fy_code', fyCode)),
            safeQuery(ERP.supabase.from('vouchers').select('voucher_type, amount, status').eq('fy_code', fyCode)),
            safeQuery(ERP.supabase.from('data_sheets').select('id, title, sheet_type, event_tag').eq('fy_code', fyCode)),
            safeQuery(ERP.supabase.from('members').select('id, status, category')),
            safeQuery(ERP.supabase.from('meeting_minutes').select('id, meeting_type, status').eq('fy_code', fyCode)),
            safeQuery(ERP.supabase.from('office_documents').select('id, expiry_date')),
            safeQuery(ERP.supabase.from('asset_inventory').select('quantity, unit_value, total_value, status'))
        ]);

        let sheetRows = [];
        if (sheets.length > 0) {
            sheetRows = await safeQuery(
                ERP.supabase.from('data_sheet_rows').select('sheet_id').in('sheet_id', sheets.map(s => s.id))
            );
        }

        const coaMap = {};
        coas.forEach(c => { coaMap[c.id] = c; });

        const incomeByHead = {};
        const expenseByHead = {};
        let totalIncome = 0;
        let totalProgramExp = 0;
        let totalAdminExp = 0;

        ledger.forEach(le => {
            const c = coaMap[le.coa_id];
            if (!c) return;
            const dr = Number(le.debit || 0);
            const cr = Number(le.credit || 0);
            const key = `[${c.code}] ${c.name}`;

            if (c.account_type === 'income') {
                const net = cr - dr;
                totalIncome += net;
                incomeByHead[key] = (incomeByHead[key] || 0) + net;
            } else if (c.account_type === 'program_expense') {
                const net = dr - cr;
                totalProgramExp += net;
                expenseByHead[key] = (expenseByHead[key] || 0) + net;
            } else if (c.account_type === 'admin_expense') {
                const net = dr - cr;
                totalAdminExp += net;
                expenseByHead[key] = (expenseByHead[key] || 0) + net;
            }
        });

        const totalExpense = totalProgramExp + totalAdminExp;
        const netSurplus = totalIncome - totalExpense;
        const programRatioPct = totalExpense > 0 ? Number(((totalProgramExp / totalExpense) * 100).toFixed(1)) : 0;

        const confirmedReceiptsCount = vouchers.filter(v => v.voucher_type === 'receipt' && FINAL_VOUCHER_STATUSES.includes(v.status)).length;
        const finalizedPaymentsCount = vouchers.filter(v => v.voucher_type === 'payment' && FINAL_VOUCHER_STATUSES.includes(v.status)).length;

        const rowCountsBySheet = {};
        sheetRows.forEach(r => { rowCountsBySheet[r.sheet_id] = (rowCountsBySheet[r.sheet_id] || 0) + 1; });

        let beneficiaries = 0;
        let bloodDonors = 0;
        let volunteers = 0;
        sheets.forEach(s => {
            const cnt = rowCountsBySheet[s.id] || 0;
            if (s.sheet_type === 'beneficiary') beneficiaries += cnt;
            else if (s.sheet_type === 'blood_donor') bloodDonors += cnt;
            else if (s.sheet_type === 'volunteer') volunteers += cnt;
        });

        const activeMembers = members.filter(m => m.status === 'active').length;
        const activeAssetsVal = assets
            .filter(a => a.status === 'active')
            .reduce((sum, a) => sum + Number(a.total_value ?? (Number(a.quantity || 0) * Number(a.unit_value || 0))), 0);

        const compiled_metrics_json = {
            compiled_at: new Date().toISOString(),
            compiled_by: ERP.getDisplayName(),
            beneficiaries_served: beneficiaries,
            blood_donors_logged: bloodDonors,
            volunteers_engaged: volunteers,
            field_drives_count: sheets.length,
            active_members: activeMembers,
            total_members: members.length,
            meetings_held: minutes.length,
            statutory_docs_archived: docs.length,
            assets_stock_value: Number(activeAssetsVal.toFixed(2))
        };

        const financial_summary_json = {
            total_receipts: Number(totalIncome.toFixed(2)),
            total_program_expense: Number(totalProgramExp.toFixed(2)),
            total_admin_expense: Number(totalAdminExp.toFixed(2)),
            total_expenditure: Number(totalExpense.toFixed(2)),
            net_surplus: Number(netSurplus.toFixed(2)),
            program_ratio_pct: programRatioPct,
            confirmed_receipts_count: confirmedReceiptsCount,
            finalized_payments_count: finalizedPaymentsCount,
            income_breakdown: Object.entries(incomeByHead)
                .filter(([, amt]) => Math.abs(amt) > 0.005)
                .map(([head, amount]) => ({ head, amount: Number(amount.toFixed(2)) })),
            expense_breakdown: Object.entries(expenseByHead)
                .filter(([, amt]) => Math.abs(amt) > 0.005)
                .map(([head, amount]) => ({ head, amount: Number(amount.toFixed(2)) }))
        };

        return { compiled_metrics_json, financial_summary_json };
    }

    // =========================================================================
    // LOAD ANNUAL REPORTS & RENDER WORKSPACE
    // =========================================================================
    async function reloadReportsData() {
        try {
            const { data, error } = await ERP.supabase
                .from('annual_reports')
                .select('*')
                .order('fy_code', { ascending: false });
            if (error) throw error;

            allReports = data || [];
            currentReport = allReports.find(r => r.fy_code === ERP.activeFy) || null;

            renderActiveFyWorkspace();
            renderArchiveTable();
        } catch (err) {
            console.error('Load annual reports error:', err);
            ERP.toast('Failed to load Annual Reports.', 'error');
        }
    }

    function renderActiveFyWorkspace() {
        const initPanel = document.getElementById('ar-init-panel');
        const wsContent = document.getElementById('ar-workspace-content');

        if (!currentReport) {
            wsContent?.classList.add('hidden');
            initPanel?.classList.remove('hidden');
            document.getElementById('ar-init-fy-code').textContent = ERP.activeFy;
            const createBtn = document.getElementById('ar-create-btn');
            if (createBtn) createBtn.classList.toggle('hidden', !canManage);
            return;
        }

        initPanel?.classList.add('hidden');
        wsContent?.classList.remove('hidden');
        ensureEditors();

        const r = currentReport;
        const m = r.compiled_metrics_json || {};
        const f = r.financial_summary_json || {};

        // Top Bar
        document.getElementById('ar-fy-badge').textContent = `FY ${r.fy_code}`;
        document.getElementById('ar-display-title').textContent = r.title || `Annual Report FY ${r.fy_code}`;
        document.getElementById('ar-compiled-time').textContent = m.compiled_at
            ? `Last compiled: ${ERP.formatDateGB(m.compiled_at)} by ${m.compiled_by || 'System'}`
            : 'Not compiled yet';

        const pubPill = document.getElementById('ar-publish-pill');
        if (r.is_published) {
            pubPill.className = 'status-pill status-approved';
            pubPill.innerHTML = '<i class="fa-solid fa-globe"></i> Published Live on nhf.org.in';
        } else {
            pubPill.className = 'status-pill status-draft';
            pubPill.textContent = 'Internal Draft';
        }

        document.getElementById('ar-recompile-btn')?.classList.toggle('hidden', !canManage);

        // Progress Bar & 4 Pillars
        const stepsDone = [r.ceo_signed_off, r.treasurer_signed_off, r.secretary_signed_off, r.is_published].filter(Boolean).length;
        document.getElementById('ar-progress-label').textContent = `${stepsDone} / 4 Complete`;
        document.getElementById('ar-progress-fill').style.width = `${Math.round((stepsDone / 4) * 100)}%`;

        renderPillarCard('ceo', r.ceo_signed_off, r.ceo_signed_by, r.ceo_signed_at, canSignCeo, 'Sign Off Operations', 'Revoke Sign-Off');
        renderPillarCard('treasurer', r.treasurer_signed_off, r.treasurer_signed_by, r.treasurer_signed_at, canSignTreasurer, 'Sign Off Finance', 'Revoke Sign-Off');
        renderPillarCard('secretary', r.secretary_signed_off, r.secretary_signed_by, r.secretary_signed_at, canSignSecretary, 'Sign Off Governance', 'Revoke Sign-Off');

        // Pillar 4: Chairman Public Release
        const chairCard = document.getElementById('pillar-chairman');
        const chairPill = document.getElementById('pillar-chairman-pill');
        const chairMeta = document.getElementById('pillar-chairman-meta');
        const pubBtn = document.getElementById('btn-toggle-publish');

        chairCard.className = `pillar-card ${r.is_published ? 'published' : ''}`;
        if (r.is_published) {
            chairPill.className = 'status-pill status-approved';
            chairPill.textContent = 'Published Live';
            chairMeta.textContent = `Published by ${r.chairman_approved_by || 'Chairman'} on ${ERP.formatDateGB(r.published_at)}. Visible to public visitors on nhf.org.in.`;
        } else {
            const allThreeReady = r.ceo_signed_off && r.treasurer_signed_off && r.secretary_signed_off;
            chairPill.className = `status-pill ${allThreeReady ? 'status-pending_checker' : 'status-draft'}`;
            chairPill.textContent = allThreeReady ? 'Ready to Publish' : 'Awaiting 3 Pillars';
            chairMeta.textContent = allThreeReady
                ? 'All 3 executive pillars signed off. Ready for Chairman final public release.'
                : 'Awaiting CEO, Treasurer & Secretary sign-offs (Chairman may override if needed).';
        }

        if (pubBtn) {
            pubBtn.classList.toggle('hidden', !canPublish);
            if (r.is_published) {
                pubBtn.className = 'btn btn-warning btn-sm';
                pubBtn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Unpublish from Website';
            } else {
                pubBtn.className = 'btn btn-emerald btn-sm';
                pubBtn.innerHTML = '<i class="fa-solid fa-globe"></i> Approve &amp; Publish Live';
            }
        }

        // Compiled Metrics KPI Cards
        document.getElementById('ar-m-receipts').textContent = ERP.formatINR(f.total_receipts || 0);
        document.getElementById('ar-m-donors').textContent = `${f.confirmed_receipts_count || 0} confirmed receipts`;

        document.getElementById('ar-m-expenses').textContent = ERP.formatINR(f.total_expenditure || 0);
        const progPct = Number(f.program_ratio_pct || 0);
        document.getElementById('ar-m-program-pct').textContent = f.total_expenditure > 0
            ? `Program: ${progPct.toFixed(1)}% | Admin: ${(100 - progPct).toFixed(1)}%`
            : 'No expenses recorded';

        document.getElementById('ar-m-beneficiaries').textContent = String(m.beneficiaries_served || 0);
        document.getElementById('ar-m-impact-sub').textContent = `${m.blood_donors_logged || 0} blood donors • ${m.field_drives_count || 0} field drive(s)`;

        document.getElementById('ar-m-members').textContent = String(m.active_members || 0);
        document.getElementById('ar-m-meetings').textContent = `${m.meetings_held || 0} Board/AGM meeting(s) held`;

        // PDF Attachment Slots
        renderPdfSlot('annual', r.annual_report_pdf_url, canManage);
        renderPdfSlot('audit', r.audited_statement_pdf_url, canManage);

        // Narrative Fields
        const titleInput = document.getElementById('ar-title-input');
        titleInput.value = r.title || '';
        titleInput.readOnly = !canManage;

        setEditorVal('ar-exec-editor', r.executive_summary_html || '');
        setEditorVal('ar-prog-editor', r.program_highlights_html || '');
        setEditorVal('ar-gov-editor', r.governance_notes_html || '');

        document.getElementById('ar-save-narrative-btn')?.classList.toggle('hidden', !canManage);
        document.getElementById('ar-save-narrative-bottom-btn')?.classList.toggle('hidden', !canManage);
    }

    function renderPillarCard(key, isSigned, signedBy, signedAt, canToggle, signLabel, revokeLabel) {
        const card = document.getElementById(`pillar-${key}`);
        const pill = document.getElementById(`pillar-${key}-pill`);
        const meta = document.getElementById(`pillar-${key}-meta`);
        const btn  = document.getElementById(`btn-sign-${key}`);

        card.className = `pillar-card ${isSigned ? 'signed' : ''}`;
        pill.className = `status-pill ${isSigned ? 'status-approved' : 'status-draft'}`;
        pill.textContent = isSigned ? 'Signed Off' : 'Pending';

        if (isSigned) {
            meta.textContent = `Signed off by ${signedBy || key.toUpperCase()} on ${ERP.formatDateGB(signedAt)}.`;
        } else {
            const defaultDescs = {
                ceo: 'Program highlights, beneficiary reach, blood camps & field data sheets.',
                treasurer: 'Receipts & Payments, Income & Expenditure & CA Audited Statement PDF.',
                secretary: 'Board composition, AGM/GB meetings, statutory compliance & disclosures.'
            };
            meta.textContent = defaultDescs[key];
        }

        if (btn) {
            btn.classList.toggle('hidden', !canToggle);
            btn.className = `btn ${isSigned ? 'btn-outline' : 'btn-primary'} btn-sm`;
            btn.innerHTML = isSigned
                ? `<i class="fa-solid fa-rotate-left"></i> ${revokeLabel}`
                : `<i class="fa-solid fa-signature"></i> ${signLabel}`;
        }
    }

    function renderPdfSlot(slotKey, url, allowUpload) {
        const card = document.getElementById(`slot-${slotKey}-pdf`);
        const pill = document.getElementById(`status-${slotKey}-pdf`);
        const linkWrap = document.getElementById(`link-${slotKey}-pdf-wrap`);
        const linkEl = document.getElementById(`link-${slotKey}-pdf`);
        const upWrap = document.getElementById(`upload-${slotKey}-pdf-wrap`);

        const hasUrl = !!(url && String(url).trim() !== '');
        card.className = `pdf-slot-card ${hasUrl ? 'has-file' : ''}`;
        pill.className = `status-pill ${hasUrl ? 'status-approved' : 'status-draft'}`;
        pill.textContent = hasUrl ? 'Uploaded' : 'Not Uploaded';

        linkWrap.classList.toggle('hidden', !hasUrl);
        if (hasUrl) linkEl.href = url;

        upWrap.classList.toggle('hidden', !allowUpload);
    }

    // =========================================================================
    // INITIALIZE NEW FY REPORT & RE-COMPILE LIVE DATA
    // =========================================================================
    document.getElementById('ar-create-btn')?.addEventListener('click', async () => {
        if (!canManage) return;
        const btn = document.getElementById('ar-create-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Compiling FY Data...';

        try {
            const { compiled_metrics_json, financial_summary_json } = await compileLiveFyData(ERP.activeFy);

            const defaultExec = `<p>New Horizons Foundation (NHF) presents its Annual Report for Financial Year <strong>${ERP.activeFy}</strong>, reflecting our steadfast grassroots commitment across Santipur, Nadia, and surrounding communities.</p>`;
            const defaultProg = `<p>During FY <strong>${ERP.activeFy}</strong>, NHF conducted <strong>${compiled_metrics_json.field_drives_count}</strong> documented field initiatives serving <strong>${compiled_metrics_json.beneficiaries_served}</strong> beneficiaries and engaging <strong>${compiled_metrics_json.blood_donors_logged}</strong> voluntary blood donors.</p>`;
            const defaultGov  = `<p>New Horizons Foundation is a registered NGO (Reg. No. ${ERP.ORG.regNo}, NGO Darpan ID: ${ERP.ORG.darpanId}). During FY ${ERP.activeFy}, the Governing Body convened <strong>${compiled_metrics_json.meetings_held}</strong> formal meeting(s) ensuring transparent financial stewardship and statutory compliance.</p>`;

            const { error } = await ERP.supabase.from('annual_reports').insert([{
                fy_code: ERP.activeFy,
                title: `New Horizons Foundation — Annual Report FY ${ERP.activeFy}`,
                executive_summary_html: defaultExec,
                program_highlights_html: defaultProg,
                governance_notes_html: defaultGov,
                compiled_metrics_json,
                financial_summary_json,
                is_published: false
            }]);
            if (error) throw error;

            await ERP.logActivity('Annual Report Initialized', `Initialized FY ${ERP.activeFy} Annual Report with auto-compiled metrics.`);
            ERP.toast(`Annual Report FY ${ERP.activeFy} initialized!`, 'success');
            await reloadReportsData();
        } catch (err) {
            console.error('Init report error:', err);
            ERP.toast(err.message || 'Could not initialize FY Annual Report.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('ar-recompile-btn')?.addEventListener('click', async () => {
        if (!currentReport || !canManage) return;
        const btn = document.getElementById('ar-recompile-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Compiling...';

        try {
            const { compiled_metrics_json, financial_summary_json } = await compileLiveFyData(currentReport.fy_code);
            const { error } = await ERP.supabase
                .from('annual_reports')
                .update({
                    compiled_metrics_json,
                    financial_summary_json,
                    updated_at: new Date().toISOString()
                })
                .eq('id', currentReport.id);
            if (error) throw error;

            await ERP.logActivity('Annual Report Compiled', `Refreshed live FY ${currentReport.fy_code} metrics & financial totals.`);
            ERP.toast(`FY ${currentReport.fy_code} metrics refreshed from live ERP books!`, 'success');
            await reloadReportsData();
        } catch (err) {
            ERP.toast('Failed to re-compile FY metrics.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // =========================================================================
    // SAVE NARRATIVE SECTIONS
    // =========================================================================
    document.getElementById('ar-narrative-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!currentReport || !canManage) return;

        const title = document.getElementById('ar-title-input').value.trim();
        if (!title) {
            ERP.toast('Please enter a Report Title.', 'warn');
            return;
        }

        const btnTop = document.getElementById('ar-save-narrative-btn');
        const btnBot = document.getElementById('ar-save-narrative-bottom-btn');
        btnTop.disabled = true;
        btnBot.disabled = true;

        try {
            const { error } = await ERP.supabase
                .from('annual_reports')
                .update({
                    title,
                    executive_summary_html: getEditorVal('ar-exec-editor'),
                    program_highlights_html: getEditorVal('ar-prog-editor'),
                    governance_notes_html: getEditorVal('ar-gov-editor'),
                    updated_at: new Date().toISOString()
                })
                .eq('id', currentReport.id);
            if (error) throw error;

            await ERP.logActivity('Annual Report Narrative Saved', `Updated narrative sections for FY ${currentReport.fy_code} Annual Report.`);
            ERP.toast('Annual Report narrative saved!', 'success');
            await reloadReportsData();
        } catch (err) {
            console.error('Narrative save error:', err);
            ERP.toast('Failed to save narrative sections.', 'error');
        } finally {
            btnTop.disabled = false;
            btnBot.disabled = false;
        }
    });

    // =========================================================================
    // THREE-PILLAR SIGN-OFFS & CHAIRMAN PUBLISH LIVE TOGGLE
    // =========================================================================
    async function togglePillarSignOff(pillarKey) {
        if (!currentReport) return;
        const boolCol = `${pillarKey}_signed_off`;
        const byCol   = `${pillarKey}_signed_by`;
        const atCol   = `${pillarKey}_signed_at`;
        const nextVal = !currentReport[boolCol];

        try {
            const { error } = await ERP.supabase
                .from('annual_reports')
                .update({
                    [boolCol]: nextVal,
                    [byCol]: nextVal ? ERP.getDisplayName() : null,
                    [atCol]: nextVal ? new Date().toISOString() : null,
                    updated_at: new Date().toISOString()
                })
                .eq('id', currentReport.id);
            if (error) throw error;

            await ERP.logActivity(
                'Annual Report Sign-Off',
                `${nextVal ? 'Signed off' : 'Revoked sign-off for'} ${pillarKey.toUpperCase()} pillar on FY ${currentReport.fy_code} Annual Report.`
            );
            ERP.toast(`${pillarKey.toUpperCase()} pillar ${nextVal ? 'signed off!' : 'sign-off revoked.'}`, 'success');
            await reloadReportsData();
        } catch (err) {
            ERP.toast(err.message || 'Failed to update pillar sign-off.', 'error');
        }
    }

    document.getElementById('btn-sign-ceo')?.addEventListener('click', () => togglePillarSignOff('ceo'));
    document.getElementById('btn-sign-treasurer')?.addEventListener('click', () => togglePillarSignOff('treasurer'));
    document.getElementById('btn-sign-secretary')?.addEventListener('click', () => togglePillarSignOff('secretary'));

    document.getElementById('btn-toggle-publish')?.addEventListener('click', async () => {
        if (!currentReport || !canPublish) return;
        const targetPublish = !currentReport.is_published;

        if (targetPublish) {
            const missing = [];
            if (!currentReport.ceo_signed_off) missing.push('CEO (Operations)');
            if (!currentReport.treasurer_signed_off) missing.push('Treasurer (Finance)');
            if (!currentReport.secretary_signed_off) missing.push('Secretary (Governance)');

            const warnMsg = missing.length > 0
                ? `Note: The following pillars have not signed off yet: ${missing.join(', ')}.\n\nAs Chairman, do you want to override and PUBLISH FY ${currentReport.fy_code} Annual Report live to www.nhf.org.in?`
                : `Approve and PUBLISH the FY ${currentReport.fy_code} Annual Report live to the public website (www.nhf.org.in)?`;
            if (!confirm(warnMsg)) return;
        } else {
            if (!confirm(`Unpublish the FY ${currentReport.fy_code} Annual Report from www.nhf.org.in? Visitors will no longer see it until republished.`)) return;
        }

        try {
            const { error } = await ERP.supabase
                .from('annual_reports')
                .update({
                    chairman_approved: targetPublish,
                    chairman_approved_by: targetPublish ? ERP.getDisplayName() : null,
                    chairman_approved_at: targetPublish ? new Date().toISOString() : null,
                    is_published: targetPublish,
                    published_at: targetPublish ? new Date().toISOString() : null,
                    updated_at: new Date().toISOString()
                })
                .eq('id', currentReport.id);
            if (error) throw error;

            await ERP.logActivity(
                'Annual Report Publication',
                `${targetPublish ? 'PUBLISHED LIVE to nhf.org.in' : 'Unpublished'}: ${currentReport.title} (FY ${currentReport.fy_code}).`
            );
            ERP.toast(
                targetPublish
                    ? `FY ${currentReport.fy_code} Annual Report is now LIVE on nhf.org.in!`
                    : `FY ${currentReport.fy_code} Annual Report unpublished.`,
                'success'
            );
            await reloadReportsData();
        } catch (err) {
            console.error('Publish toggle error:', err);
            ERP.toast(err.message || 'Could not change publication status.', 'error');
        }
    });

    // =========================================================================
    // PUBLIC PDF UPLOADS (public-annual-reports BUCKET)
    // =========================================================================
    async function uploadPublicReportPdf(slotKey) {
        if (!currentReport || !canManage) return;
        const fileInput = document.getElementById(`file-${slotKey}-pdf`);
        const btn = document.getElementById(`btn-upload-${slotKey}-pdf`);
        const file = fileInput?.files[0];

        if (!file) {
            ERP.toast('Please choose a PDF file first.', 'warn');
            return;
        }
        if (file.type !== 'application/pdf') {
            ERP.toast('Only official PDF files are accepted here.', 'error');
            return;
        }

        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Uploading...';

        try {
            const safePrefix = slotKey === 'annual' ? 'AnnualReport' : 'AuditedStatement';
            const storagePath = `FY_${currentReport.fy_code}/${safePrefix}_${Date.now()}.pdf`;

            const { error: upErr } = await ERP.supabase.storage
                .from('public-annual-reports')
                .upload(storagePath, file, { contentType: 'application/pdf', upsert: true });
            if (upErr) throw upErr;

            const { data: pubData } = ERP.supabase.storage
                .from('public-annual-reports')
                .getPublicUrl(storagePath);

            const col = slotKey === 'annual' ? 'annual_report_pdf_url' : 'audited_statement_pdf_url';
            const { error: dbErr } = await ERP.supabase
                .from('annual_reports')
                .update({ [col]: pubData.publicUrl, updated_at: new Date().toISOString() })
                .eq('id', currentReport.id);
            if (dbErr) throw dbErr;

            fileInput.value = '';
            await ERP.logActivity('Annual Report PDF Uploaded', `Uploaded ${safePrefix} PDF for FY ${currentReport.fy_code}.`);
            ERP.toast(`${safePrefix} PDF uploaded successfully!`, 'success');
            await reloadReportsData();
        } catch (err) {
            console.error('Upload report PDF error:', err);
            ERP.toast(err.message || 'Failed to upload PDF.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    }

    document.getElementById('btn-upload-annual-pdf')?.addEventListener('click', () => uploadPublicReportPdf('annual'));
    document.getElementById('btn-upload-audit-pdf')?.addEventListener('click', () => uploadPublicReportPdf('audit'));

    // =========================================================================
    // PRINT A4 DRAFT & VECTOR PDF DRAFT GENERATOR
    // =========================================================================
    document.getElementById('ar-print-draft-btn')?.addEventListener('click', async () => {
        if (!currentReport) return;
        const r = currentReport;
        const m = r.compiled_metrics_json || {};
        const f = r.financial_summary_json || {};
        const incRows = Array.isArray(f.income_breakdown) ? f.income_breakdown : [];
        const expRows = Array.isArray(f.expense_breakdown) ? f.expense_breakdown : [];

        const bodyHtml = `
            <h3 style="margin:6px 0;">1. Executive Summary &amp; Chairman's Message</h3>
            <div style="margin-bottom:14px;">${r.executive_summary_html || '<p>—</p>'}</div>

            <h3 style="margin:12px 0 6px;">2. Key Annual Impact Scorecard (FY ${ERP.escapeHtml(r.fy_code)})</h3>
            <table>
                <tbody>
                    <tr><th>Beneficiaries Served</th><td class="num"><strong>${m.beneficiaries_served || 0}</strong></td><th>Field Drives Conducted</th><td class="num">${m.field_drives_count || 0}</td></tr>
                    <tr><th>Voluntary Blood Donors</th><td class="num">${m.blood_donors_logged || 0}</td><th>Volunteers Engaged</th><td class="num">${m.volunteers_engaged || 0}</td></tr>
                    <tr><th>Active Verified Members</th><td class="num">${m.active_members || 0}</td><th>Board / AGM Meetings</th><td class="num">${m.meetings_held || 0}</td></tr>
                    <tr><th>Total Receipts (FY)</th><td class="num"><strong>${ERP.formatINR(f.total_receipts || 0)}</strong></td><th>Total Expenditure (FY)</th><td class="num"><strong>${ERP.formatINR(f.total_expenditure || 0)}</strong></td></tr>
                    <tr><th>Net Surplus / (Deficit)</th><td class="num"><strong>${ERP.formatINR(f.net_surplus || 0)}</strong></td><th>Program Spend Efficiency</th><td class="num">${Number(f.program_ratio_pct || 0).toFixed(1)}% Program</td></tr>
                </tbody>
            </table>

            <h3 style="margin:14px 0 6px;">3. Program Highlights &amp; Grassroots Impact</h3>
            <div style="margin-bottom:14px;">${r.program_highlights_html || '<p>—</p>'}</div>

            <h3 style="margin:14px 0 6px;">4. Financial Summary (Income &amp; Expenditure)</h3>
            <table>
                <thead><tr><th>Income / Expenditure Head</th><th class="num">Amount (₹)</th></tr></thead>
                <tbody>
                    <tr><th colspan="2">INCOME &amp; RECEIPTS</th></tr>
                    ${incRows.map(x => `<tr><td>${ERP.escapeHtml(x.head)}</td><td class="num">${ERP.formatINR(x.amount)}</td></tr>`).join('') || '<tr><td colspan="2">No income entries</td></tr>'}
                    <tr><th>TOTAL RECEIPTS</th><th class="num">${ERP.formatINR(f.total_receipts || 0)}</th></tr>
                    <tr><th colspan="2">EXPENDITURE</th></tr>
                    ${expRows.map(x => `<tr><td>${ERP.escapeHtml(x.head)}</td><td class="num">${ERP.formatINR(x.amount)}</td></tr>`).join('') || '<tr><td colspan="2">No expense entries</td></tr>'}
                    <tr><th>TOTAL EXPENDITURE</th><th class="num">${ERP.formatINR(f.total_expenditure || 0)}</th></tr>
                    <tr><th>NET SURPLUS / (DEFICIT)</th><th class="num">${ERP.formatINR(f.net_surplus || 0)}</th></tr>
                </tbody>
            </table>

            <h3 style="margin:14px 0 6px;">5. Governance &amp; Compliance Disclosures</h3>
            <div style="margin-bottom:14px;">${r.governance_notes_html || '<p>—</p>'}</div>`;

        await ERP.openOfficialPrintWindow({
            title: r.title.toUpperCase(),
            docCode: `AR-FY${r.fy_code}`,
            subtitle: `Official Annual Report • Financial Year ${r.fy_code}`,
            bodyHtml,
            qrText: `https://www.nhf.org.in/#annual-reports`,
            signatures: [
                `Operations — CEO (${r.ceo_signed_by || 'Pending'})`,
                `Finance — Treasurer (${r.treasurer_signed_by || 'Pending'})`,
                `Governance — Secretary (${r.secretary_signed_by || 'Pending'})`,
                `Chairman-Founder (${r.chairman_approved_by || 'Pending'})`
            ]
        });
    });

    document.getElementById('ar-pdf-draft-btn')?.addEventListener('click', () => {
        if (!currentReport || !window.jspdf || !window.jspdf.jsPDF) return;
        const r = currentReport;
        const m = r.compiled_metrics_json || {};
        const f = r.financial_summary_json || {};
        const incRows = Array.isArray(f.income_breakdown) ? f.income_breakdown : [];
        const expRows = Array.isArray(f.expense_breakdown) ? f.expense_breakdown : [];

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const pageW = doc.internal.pageSize.getWidth();
        let y = ERP.drawPdfLetterhead(doc, r.title, `Financial Year: FY ${r.fy_code} | Status: ${r.is_published ? 'PUBLISHED' : 'DRAFT'}`);

        const addSectionText = (heading, plainText) => {
            if (y > 255) { doc.addPage(); y = 18; }
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(10.5);
            doc.setTextColor(15, 23, 42);
            doc.text(heading, 12, y);
            y += 5;
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            doc.setTextColor(51, 65, 85);
            const lines = doc.splitTextToSize(plainText || '—', pageW - 24);
            doc.text(lines, 12, y);
            y += (lines.length * 4.5) + 6;
        };

        addSectionText('1. Executive Summary & Chairman\'s Message', stripHtmlToPlain(r.executive_summary_html));

        doc.autoTable({
            startY: y,
            head: [['Annual Impact & Governance Indicator', 'FY Value']],
            body: [
                ['Beneficiaries Served', String(m.beneficiaries_served || 0)],
                ['Voluntary Blood Donors Logged', String(m.blood_donors_logged || 0)],
                ['Documented Field Drives', String(m.field_drives_count || 0)],
                ['Active Verified Members', String(m.active_members || 0)],
                ['Governing Body / AGM Meetings Held', String(m.meetings_held || 0)],
                ['FY Total Receipts', `${ERP.formatINR(f.total_receipts || 0, false)} INR`],
                ['FY Total Expenditure', `${ERP.formatINR(f.total_expenditure || 0, false)} INR`],
                ['Net Surplus / (Deficit)', `${ERP.formatINR(f.net_surplus || 0, false)} INR`],
                ['Program Spend Ratio', `${Number(f.program_ratio_pct || 0).toFixed(1)}% Program / ${(100 - Number(f.program_ratio_pct || 0)).toFixed(1)}% Admin`]
            ],
            theme: 'grid',
            styles: { fontSize: 8.5, cellPadding: 2.3 },
            headStyles: { fillColor: [15, 23, 42], textColor: 255 },
            columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } }
        });
        y = doc.lastAutoTable.finalY + 8;

        addSectionText('2. Program Highlights & Grassroots Impact', stripHtmlToPlain(r.program_highlights_html));

        if (incRows.length > 0 || expRows.length > 0) {
            if (y > 235) { doc.addPage(); y = 18; }
            doc.autoTable({
                startY: y,
                head: [['Category', 'Account Head', 'Amount (INR)']],
                body: [
                    ...incRows.map(x => ['Income', x.head, ERP.formatINR(x.amount, false)]),
                    ['TOTAL', 'Total Receipts', ERP.formatINR(f.total_receipts || 0, false)],
                    ...expRows.map(x => ['Expense', x.head, ERP.formatINR(x.amount, false)]),
                    ['TOTAL', 'Total Expenditure', ERP.formatINR(f.total_expenditure || 0, false)]
                ],
                theme: 'grid',
                styles: { fontSize: 8, cellPadding: 2.1 },
                headStyles: { fillColor: [5, 150, 105], textColor: 255 },
                columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } }
            });
            y = doc.lastAutoTable.finalY + 8;
        }

        addSectionText('3. Governance & Compliance Disclosures', stripHtmlToPlain(r.governance_notes_html));

        const fname = `NHF_Annual_Report_FY${r.fy_code}.pdf`;
        doc.save(fname);
        ERP.logActivity('Annual Report PDF Draft', `Generated ${fname}`);
    });

    // =========================================================================
    // TAB 2: PUBLISHED & HISTORICAL ARCHIVE TABLE
    // =========================================================================
    function renderArchiveTable() {
        const tbody = document.getElementById('ar-archive-tbody');
        if (!tbody) return;

        if (allReports.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><i class="fa-solid fa-file-contract"></i>No Annual Reports initialized yet. Initialize the current Financial Year in Tab 1.</div></td></tr>';
            return;
        }

        tbody.innerHTML = allReports.map(r => {
            const f = r.financial_summary_json || {};
            const signedCount = [r.ceo_signed_off, r.treasurer_signed_off, r.secretary_signed_off].filter(Boolean).length;

            const attachments = [];
            if (r.annual_report_pdf_url) {
                attachments.push(`<a href="${ERP.escapeHtml(r.annual_report_pdf_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm"><i class="fa-solid fa-book"></i> Report</a>`);
            }
            if (r.audited_statement_pdf_url) {
                attachments.push(`<a href="${ERP.escapeHtml(r.audited_statement_pdf_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm"><i class="fa-solid fa-file-invoice-dollar"></i> Audit</a>`);
            }

            return `
                <tr>
                    <td><span class="ref-badge">FY ${ERP.escapeHtml(r.fy_code)}</span></td>
                    <td class="fw-700">${ERP.escapeHtml(r.title)}</td>
                    <td class="num-col">
                        <div class="cr-col">+${ERP.formatINR(f.total_receipts || 0)}</div>
                        <div class="dr-col" style="font-size:0.78rem;">-${ERP.formatINR(f.total_expenditure || 0)}</div>
                    </td>
                    <td>
                        <span class="status-pill ${signedCount === 3 ? 'status-approved' : 'status-returned'}">${signedCount} / 3 Signed</span>
                    </td>
                    <td>
                        <div class="action-group">${attachments.length ? attachments.join('') : '<span class="text-muted">None</span>'}</div>
                    </td>
                    <td>
                        <span class="status-pill ${r.is_published ? 'status-approved' : 'status-draft'}">
                            ${r.is_published ? '<i class="fa-solid fa-globe"></i> Live on Website' : 'Draft'}
                        </span>
                    </td>
                    <td>
                        <button type="button" class="btn btn-primary btn-sm open-fy-report-btn" data-fy="${ERP.escapeHtml(r.fy_code)}">
                            <i class="fa-solid fa-folder-open"></i> Open Workspace
                        </button>
                    </td>
                </tr>`;
        }).join('');
    }

    document.getElementById('ar-archive-tbody')?.addEventListener('click', (e) => {
        const openBtn = e.target.closest('.open-fy-report-btn');
        if (!openBtn) return;
        const targetFy = openBtn.dataset.fy;
        const fySelect = document.getElementById('erp-fy-select');
        if (fySelect && fySelect.value !== targetFy) {
            fySelect.value = targetFy;
            fySelect.dispatchEvent(new Event('change'));
        }
        switchTab('tab-fy-workspace');
    });

    // =========================================================================
    // INITIAL LOAD
    // =========================================================================
    await reloadReportsData();
});