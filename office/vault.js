/* ============================================================================
   NHF OFFICE VAULT & GOVERNANCE REGISTERS (office/vault.js)
   Handles: Statutory Compliance Locker & Automated Renewal Radar (EmailJS),
   Meeting Minutes & 1-Click Certified True Copy of Resolutions (CKEditor),
   Inward/Outward Dak Register, and Fixed Assets & Relief Stock Register
   ============================================================================ */

document.addEventListener('DOMContentLoaded', async () => {
    const ERP = window.NHFOffice;
    if (!ERP) return;

    const ok = await ERP.init({
        moduleKey: 'office_docs',
        requiredLevel: 'view',
        pageTitle: 'Office Vault & Governance Books',
        pageSubtitle: 'Statutory locker, renewal radar, meeting minutes, resolutions, Dak & asset register',
        pageIcon: 'fa-solid fa-folder-tree',
        onFyChange: () => reloadAllVaultData()
    });
    if (!ok) return;

    // =========================================================================
    // STATE & PERMISSIONS
    // =========================================================================
    const permLevel = ERP.getPermLevel('office_docs');
    const canManageDocs = ERP.hasPerm('office_docs', 'manage');
    const canApproveGov = ERP.isChairman() || ERP.hasPerm('office_docs', 'approve');
    const canManageAssets = canManageDocs || ERP.hasPerm('datasheets', 'manage');

    let docList = [];
    let minutesList = [];
    let dakList = [];
    let assetList = [];
    let activeMinute = null;
    let minutesEditorReady = false;

    const permBadge = document.getElementById('vault-perm-badge');
    if (permBadge) permBadge.textContent = `Access: ${permLevel.toUpperCase()}`;

    // Reveal management forms based on role boundaries
    document.getElementById('doc-form')?.classList.toggle('hidden', !canManageDocs);
    document.getElementById('minutes-form')?.classList.toggle('hidden', !canManageDocs);
    document.getElementById('dak-form')?.classList.toggle('hidden', !canManageDocs);
    document.getElementById('asset-form')?.classList.toggle('hidden', !canManageAssets);
    document.getElementById('vault-run-alerts-btn')?.classList.toggle('hidden', !canManageDocs);

    // Default dates
    const todayIso = ERP.getTodayISO();
    const minDateEl = document.getElementById('min-date');
    const dakDateEl = document.getElementById('dak-date');
    const astDateEl = document.getElementById('ast-acq-date');
    if (minDateEl) minDateEl.value = todayIso;
    if (dakDateEl) dakDateEl.value = todayIso;
    if (astDateEl) astDateEl.value = todayIso;

    // =========================================================================
    // TAB & MODAL NAVIGATION + LAZY CKEDITOR INITIALIZATION
    // =========================================================================
    function ensureMinutesEditor() {
        if (!canManageDocs || minutesEditorReady || typeof window.CKEDITOR === 'undefined') return;
        const editorEl = document.getElementById('min-body-editor');
        if (!editorEl) return;
        if (!window.CKEDITOR.instances['min-body-editor']) {
            window.CKEDITOR.replace('min-body-editor', {
                versionCheck: false,
                height: 200
            });
        }
        minutesEditorReady = true;
    }

    function getMinutesEditorHtml() {
        if (minutesEditorReady && window.CKEDITOR && window.CKEDITOR.instances['min-body-editor']) {
            return window.CKEDITOR.instances['min-body-editor'].getData();
        }
        return document.getElementById('min-body-editor')?.value || '';
    }

    function setMinutesEditorHtml(html) {
        if (minutesEditorReady && window.CKEDITOR && window.CKEDITOR.instances['min-body-editor']) {
            window.CKEDITOR.instances['min-body-editor'].setData(html || '');
        } else {
            const el = document.getElementById('min-body-editor');
            if (el) el.value = html || '';
        }
    }

    function switchTab(tabId) {
        document.querySelectorAll('.erp-tab-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.tab === tabId);
        });
        document.querySelectorAll('.vt-tab-panel').forEach(p => {
            p.classList.toggle('hidden', p.id !== tabId);
        });
        if (tabId === 'tab-minutes') {
            ensureMinutesEditor();
        }
    }

    document.querySelectorAll('.erp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('[data-close-modal]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.getElementById(btn.dataset.closeModal)?.classList.add('hidden');
            activeMinute = null;
        });
    });

    // =========================================================================
    // DATE & COMPLIANCE HELPERS
    // =========================================================================
    function getDaysUntil(dateIso) {
        if (!dateIso) return null;
        const t = new Date(ERP.getTodayISO() + 'T00:00:00');
        const target = new Date(dateIso + 'T00:00:00');
        if (isNaN(target.getTime())) return null;
        return Math.round((target - t) / (1000 * 60 * 60 * 24));
    }

    function getDocComplianceState(doc) {
        if (!doc.expiry_date) return { state: 'valid', label: 'Permanent / Valid', days: null, pillClass: 'status-approved' };
        const days = getDaysUntil(doc.expiry_date);
        if (days < 0) {
            return { state: 'overdue', label: `Overdue (${Math.abs(days)}d)`, days, pillClass: 'status-overdue' };
        }
        if (days <= 30) {
            return { state: 'expiring', label: days === 0 ? 'Due Today' : `Due in ${days}d`, days, pillClass: 'status-expiring' };
        }
        return { state: 'valid', label: `Valid (${days}d left)`, days, pillClass: 'status-approved' };
    }

    // =========================================================================
    // LOAD ALL VAULT & REGISTER DATA
    // =========================================================================
    async function reloadAllVaultData() {
        try {
            const [
                { data: docs, error: dErr },
                { data: mins, error: mErr },
                { data: daks, error: kErr },
                { data: assets, error: aErr }
            ] = await Promise.all([
                ERP.supabase.from('office_documents').select('*').order('expiry_date', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }),
                ERP.supabase.from('meeting_minutes').select('*').eq('fy_code', ERP.activeFy).order('meeting_date', { ascending: false }),
                ERP.supabase.from('dak_register').select('*').eq('fy_code', ERP.activeFy).order('entry_date', { ascending: false }).order('created_at', { ascending: false }),
                ERP.supabase.from('asset_inventory').select('*').order('created_at', { ascending: false })
            ]);

            if (dErr) throw dErr;
            if (mErr) throw mErr;
            if (kErr) throw kErr;
            if (aErr) throw aErr;

            docList = docs || [];
            minutesList = mins || [];
            dakList = daks || [];
            assetList = assets || [];

            updateKPIsAndRadar();
            renderDocsTable();
            renderMinutesTable();
            renderDakTable();
            renderAssetsTable();
        } catch (err) {
            console.error('Vault load error:', err);
            ERP.toast('Failed to load Office Vault registers.', 'error');
        }
    }

    function updateKPIsAndRadar() {
        let overdueCount = 0;
        let expiringCount = 0;
        docList.forEach(d => {
            const st = getDocComplianceState(d);
            if (st.state === 'overdue') overdueCount++;
            else if (st.state === 'expiring') expiringCount++;
        });

        document.getElementById('kpi-docs-total').textContent = String(docList.length);
        document.getElementById('kpi-docs-alerts').textContent = `${overdueCount} overdue • ${expiringCount} due ≤30d`;

        const pendingMins = minutesList.filter(m => m.status === 'pending_approval').length;
        document.getElementById('kpi-meetings-total').textContent = String(minutesList.length);
        document.getElementById('kpi-meetings-pending').textContent = `${pendingMins} awaiting Chair sign-off (FY ${ERP.activeFy})`;

        const openDaks = dakList.filter(k => k.status !== 'closed').length;
        document.getElementById('kpi-dak-total').textContent = String(dakList.length);
        document.getElementById('kpi-dak-open').textContent = `${openDaks} open / in-progress`;

        const activeAssets = assetList.filter(a => a.status === 'active');
        const totalAssetVal = activeAssets.reduce((s, a) => s + Number(a.total_value || (Number(a.quantity) * Number(a.unit_value)) || 0), 0);
        document.getElementById('kpi-assets-value').textContent = ERP.formatINR(totalAssetVal);
        document.getElementById('kpi-assets-count').textContent = `${activeAssets.length} active asset & stock item(s)`;

        // Update Compliance Radar Banner
        const banner = document.getElementById('vault-radar-banner');
        const textEl = document.getElementById('vault-radar-text');
        if (banner && textEl) {
            if (overdueCount > 0) {
                banner.className = 'erp-banner erp-banner-danger';
                textEl.textContent = `${overdueCount} statutory document(s) OVERDUE and ${expiringCount} expiring within 30 days. Immediate filing or renewal required.`;
            } else if (expiringCount > 0) {
                banner.className = 'erp-banner erp-banner-warn';
                textEl.textContent = `${expiringCount} statutory document(s) approaching renewal within 30 days. Review and dispatch reminder alerts.`;
            } else {
                banner.className = 'erp-banner erp-banner-success';
                textEl.textContent = `All ${docList.length} archived statutory documents are current and compliant.`;
            }
        }
    }

    // =========================================================================
    // COMPLIANCE RENEWAL ALERT DISPATCHER (EMAILJS)
    // =========================================================================
    document.getElementById('vault-run-alerts-btn')?.addEventListener('click', async () => {
        if (!canManageDocs) return;
        const btn = document.getElementById('vault-run-alerts-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Checking...';

        try {
            const cfg = ERP.settings || {};
            const alertRoles = (cfg.compliance_alert_roles || ['secretary', 'treasurer', 'chairman']).map(r => r.toLowerCase());

            // Fetch recipient officers matching Chairman's compliance escalation roles
            const { data: officers, error: uErr } = await ERP.supabase.from('users').select('name, email, role');
            if (uErr) throw uErr;

            const recipients = (officers || []).filter(u => u.email && alertRoles.includes(String(u.role || '').trim().toLowerCase()));
            if (recipients.length === 0) {
                ERP.toast('No officer emails found matching configured compliance alert roles.', 'warn');
                return;
            }

            let sentDocs = 0;

            for (const doc of docList) {
                if (!doc.expiry_date) continue;
                const days = getDaysUntil(doc.expiry_date);
                let flagField = null;
                let urgencyLabel = '';

                if (days < 0 && !doc.alert_overdue_sent) {
                    flagField = 'alert_overdue_sent';
                    urgencyLabel = `OVERDUE by ${Math.abs(days)} day(s)`;
                } else if (days >= 0 && days <= 7 && !doc.alert_7d_sent) {
                    flagField = 'alert_7d_sent';
                    urgencyLabel = days === 0 ? 'DUE TODAY' : `EXPIRING IN ${days} DAY(S)`;
                } else if (days > 7 && days <= 30 && !doc.alert_30d_sent) {
                    flagField = 'alert_30d_sent';
                    urgencyLabel = `UPCOMING RENEWAL (${days} days remaining)`;
                }

                if (!flagField) continue;

                let anySent = false;
                for (const officer of recipients) {
                    const res = await ERP.sendEmailNotification({
                        to_email: officer.email,
                        to_name: officer.name || ERP.formatRoleLabel(officer.role),
                        subject: `[NHF Compliance Alert] ${doc.title} — ${urgencyLabel}`,
                        email_title: 'Statutory Document Renewal Alert',
                        reference_number: doc.doc_ref_no,
                        member_id: doc.category,
                        status_label: urgencyLabel,
                        expiry_date: ERP.formatDateGB(doc.expiry_date),
                        id_card_link: '',
                        message_body:
                            `Dear ${officer.name || ERP.formatRoleLabel(officer.role)},\n\n` +
                            `This is an automated compliance reminder from the NHF Digital Office Vault.\n\n` +
                            `Document Title: ${doc.title}\n` +
                            `Reference No.: ${doc.doc_ref_no}\n` +
                            `Category: ${doc.category}\n` +
                            `Certificate / Reg No.: ${doc.document_number || 'N/A'}\n` +
                            `Due / Expiry Date: ${ERP.formatDateGB(doc.expiry_date)} (${urgencyLabel})\n` +
                            `Physical File Location: ${doc.physical_location || 'Not recorded'}\n\n` +
                            `Please initiate renewal or statutory filing promptly and upload the renewed copy to the NHF Office Vault.\n\n` +
                            `New Horizons Foundation Digital Office`
                    });
                    if (res.sent) anySent = true;
                }

                if (anySent) {
                    await ERP.supabase.from('office_documents').update({ [flagField]: true }).eq('id', doc.id);
                    sentDocs++;
                }
            }

            if (sentDocs > 0) {
                await ERP.logActivity('Compliance Alerts Sent', `Dispatched statutory renewal email reminders for ${sentDocs} document(s) to ${recipients.length} officer(s).`);
                ERP.toast(`Dispatched renewal alerts for ${sentDocs} statutory document(s)!`, 'success');
                await reloadAllVaultData();
            } else {
                ERP.toast('All due statutory documents have already been alerted (or none are due within 30 days).', 'info');
            }
        } catch (err) {
            console.error('Compliance alert error:', err);
            ERP.toast('Could not dispatch compliance alerts.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // =========================================================================
    // TAB 1: STATUTORY & COMPLIANCE DOCUMENT LOCKER
    // =========================================================================
    const docForm = document.getElementById('doc-form');
    const VISIBILITY_LABELS = {
        all_erp: 'All ERP Officers',
        governance_only: 'Governance Only',
        chairman_treasurer_only: 'Chairman & Treasurer'
    };

    function resetDocForm() {
        docForm?.reset();
        document.getElementById('doc-edit-id').value = '';
        document.getElementById('doc-form-title').innerHTML = '<i class="fa-solid fa-file-circle-plus text-primary"></i> Archive Statutory / Office Document';
        document.getElementById('cancel-doc-edit-btn')?.classList.add('hidden');
        document.getElementById('doc-file-hint').textContent = 'Stored securely in private vault.';
    }

    document.getElementById('cancel-doc-edit-btn')?.addEventListener('click', resetDocForm);

    function getFilteredDocs() {
        const q = (document.getElementById('doc-search')?.value || '').trim().toLowerCase();
        const cat = document.getElementById('doc-cat-filter')?.value || 'all';
        const exp = document.getElementById('doc-exp-filter')?.value || 'all';

        return docList.filter(d => {
            if (cat !== 'all' && d.category !== cat) return false;
            const st = getDocComplianceState(d);
            if (exp !== 'all' && st.state !== exp) return false;
            if (q) {
                const hay = [d.doc_ref_no, d.title, d.category, d.document_number, d.issuing_authority, d.physical_location, d.notes].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderDocsTable() {
        const tbody = document.getElementById('docs-tbody');
        if (!tbody) return;
        const rows = getFilteredDocs();

        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><i class="fa-solid fa-vault"></i>No statutory documents archived matching your filters.</div></td></tr>';
            return;
        }

        tbody.innerHTML = rows.map(d => {
            const st = getDocComplianceState(d);
            return `
                <tr>
                    <td><span class="ref-badge">${ERP.escapeHtml(d.doc_ref_no)}</span></td>
                    <td>
                        <div class="fw-700">${ERP.escapeHtml(d.title)}</div>
                        <small class="text-muted">${ERP.escapeHtml(d.category)}</small>
                    </td>
                    <td>
                        <div>${ERP.escapeHtml(d.document_number || '—')}</div>
                        <small class="text-muted">${ERP.escapeHtml(d.issuing_authority || '')}</small>
                    </td>
                    <td>
                        <div>${d.expiry_date ? ERP.formatDateGB(d.expiry_date) : 'No Expiry'}</div>
                        <span class="status-pill ${st.pillClass}" style="margin-top:3px;">${ERP.escapeHtml(st.label)}</span>
                    </td>
                    <td><small>${ERP.escapeHtml(d.physical_location || 'Digital Only')}</small></td>
                    <td><span class="status-pill status-draft">${ERP.escapeHtml(VISIBILITY_LABELS[d.visibility_level] || d.visibility_level)}</span></td>
                    <td>
                        <div class="action-group">
                            ${d.file_path ? `<button type="button" class="btn btn-primary btn-sm open-doc-file-btn" data-path="${ERP.escapeHtml(d.file_path)}" title="Open Protected File"><i class="fa-solid fa-file-shield"></i> View</button>` : ''}
                            ${canManageDocs ? `<button type="button" class="btn btn-outline btn-sm edit-doc-btn" data-id="${d.id}" title="Edit Metadata / Replace File"><i class="fa-solid fa-pen"></i></button>` : ''}
                            ${canApproveGov ? `<button type="button" class="btn btn-danger btn-sm del-doc-btn" data-id="${d.id}" title="Delete Document"><i class="fa-solid fa-trash"></i></button>` : ''}
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    ['doc-search', 'doc-cat-filter', 'doc-exp-filter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(id === 'doc-search' ? 'input' : 'change', renderDocsTable);
    });

    docForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!canManageDocs) return;

        const editId = document.getElementById('doc-edit-id').value;
        const btn = document.getElementById('save-doc-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Archiving...';

        try {
            const file = document.getElementById('doc-file').files[0];
            let uploaded = null;
            if (file) {
                uploaded = await ERP.uploadPrivateFile('statutory-vault', file);
            }

            const newExpiry = document.getElementById('doc-expiry-date').value || null;
            const payload = {
                category: document.getElementById('doc-category').value,
                title: document.getElementById('doc-title').value.trim(),
                document_number: document.getElementById('doc-number').value.trim(),
                issuing_authority: document.getElementById('doc-authority').value.trim(),
                issue_date: document.getElementById('doc-issue-date').value || null,
                expiry_date: newExpiry,
                visibility_level: document.getElementById('doc-visibility').value,
                physical_location: document.getElementById('doc-physical-loc').value.trim(),
                notes: document.getElementById('doc-notes').value.trim(),
                updated_at: new Date().toISOString()
            };

            if (uploaded) {
                payload.file_path = uploaded.path;
                payload.file_mime = uploaded.mime;
            }

            if (editId) {
                const existing = docList.find(d => d.id === editId);
                if (existing && existing.expiry_date !== newExpiry) {
                    // Reset renewal alert flags if expiry date was renewed/changed
                    payload.alert_30d_sent = false;
                    payload.alert_7d_sent = false;
                    payload.alert_overdue_sent = false;
                }
                const { error } = await ERP.supabase.from('office_documents').update(payload).eq('id', editId);
                if (error) throw error;
                await ERP.logActivity('Vault Document Updated', `Updated statutory document: ${payload.title} (${existing?.doc_ref_no || ''})`);
            } else {
                payload.doc_ref_no = await ERP.nextRefNo('DOC', ERP.activeFy);
                payload.uploaded_by = ERP.getDisplayName();
                const { error } = await ERP.supabase.from('office_documents').insert([payload]);
                if (error) throw error;
                await ERP.logActivity('Vault Document Archived', `Archived ${payload.doc_ref_no}: ${payload.title} (${payload.category})`);
            }

            ERP.toast('Document saved to private vault!', 'success');
            resetDocForm();
            await reloadAllVaultData();
        } catch (err) {
            console.error('Save doc error:', err);
            ERP.toast(err.message || 'Failed to save document.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('docs-tbody')?.addEventListener('click', async (e) => {
        const openBtn = e.target.closest('.open-doc-file-btn');
        const editBtn = e.target.closest('.edit-doc-btn');
        const delBtn = e.target.closest('.del-doc-btn');

        if (openBtn) {
            ERP.openPrivateFile(openBtn.dataset.path);
            return;
        }

        if (editBtn) {
            const d = docList.find(x => x.id === editBtn.dataset.id);
            if (!d) return;
            document.getElementById('doc-edit-id').value = d.id;
            document.getElementById('doc-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Document — ${ERP.escapeHtml(d.doc_ref_no)}`;
            document.getElementById('cancel-doc-edit-btn')?.classList.remove('hidden');
            document.getElementById('doc-category').value = d.category;
            document.getElementById('doc-title').value = d.title || '';
            document.getElementById('doc-number').value = d.document_number || '';
            document.getElementById('doc-authority').value = d.issuing_authority || '';
            document.getElementById('doc-issue-date').value = d.issue_date || '';
            document.getElementById('doc-expiry-date').value = d.expiry_date || '';
            document.getElementById('doc-visibility').value = d.visibility_level || 'all_erp';
            document.getElementById('doc-physical-loc').value = d.physical_location || '';
            document.getElementById('doc-notes').value = d.notes || '';
            document.getElementById('doc-file-hint').textContent = d.file_path
                ? 'A protected file is already archived. Leave empty to keep it, or upload a renewed scan to replace.'
                : 'Stored securely in private vault.';
            docForm?.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (delBtn) {
            const d = docList.find(x => x.id === delBtn.dataset.id);
            if (!d) return;
            if (!confirm(`Permanently delete statutory record ${d.doc_ref_no} (${d.title})?`)) return;
            try {
                const { error } = await ERP.supabase.from('office_documents').delete().eq('id', d.id);
                if (error) throw error;
                await ERP.logActivity('Vault Document Deleted', `Deleted statutory document ${d.doc_ref_no}: ${d.title}`);
                ERP.toast('Document record deleted.', 'success');
                await reloadAllVaultData();
            } catch (err) {
                ERP.toast('Failed to delete document record.', 'error');
            }
        }
    });

    document.getElementById('doc-print-index-btn')?.addEventListener('click', async () => {
        const rows = getFilteredDocs();
        const bodyHtml = `
            <table>
                <thead><tr><th>Ref No.</th><th>Category</th><th>Document Title</th><th>Certificate / Reg No.</th><th>Expiry / Renewal</th><th>Physical File Locator</th></tr></thead>
                <tbody>
                    ${rows.map(d => `
                        <tr>
                            <td>${ERP.escapeHtml(d.doc_ref_no)}</td>
                            <td>${ERP.escapeHtml(d.category)}</td>
                            <td><strong>${ERP.escapeHtml(d.title)}</strong></td>
                            <td>${ERP.escapeHtml(d.document_number || '—')}</td>
                            <td>${d.expiry_date ? ERP.formatDateGB(d.expiry_date) : 'Permanent'}</td>
                            <td>${ERP.escapeHtml(d.physical_location || '—')}</td>
                        </tr>`).join('') || '<tr><td colspan="6" style="text-align:center;">No documents archived</td></tr>'}
                </tbody>
            </table>`;

        await ERP.openOfficialPrintWindow({
            title: 'STATUTORY & OFFICE DOCUMENTS MASTER INDEX',
            docCode: `VAULT-INDEX-${ERP.activeFy}`,
            subtitle: 'Digital-to-Physical Filing Master Binder Index',
            bodyHtml,
            qrText: `NHF|VAULT_INDEX|DOCS:${rows.length}|FY:${ERP.activeFy}`,
            signatures: ['Custodian (Secretary)', 'Verified By (Treasurer)', 'Approved By (Chairman)']
        });
    });

    document.getElementById('doc-export-excel-btn')?.addEventListener('click', () => {
        const rows = getFilteredDocs().map(d => ({
            'Ref No': d.doc_ref_no,
            Category: d.category,
            Title: d.title,
            'Certificate / Reg No': d.document_number || '',
            'Issuing Authority': d.issuing_authority || '',
            'Issue Date': d.issue_date ? ERP.formatDateGB(d.issue_date) : '',
            'Expiry / Renewal Date': d.expiry_date ? ERP.formatDateGB(d.expiry_date) : 'Permanent',
            'Physical Location': d.physical_location || '',
            Visibility: VISIBILITY_LABELS[d.visibility_level] || d.visibility_level,
            Notes: d.notes || ''
        }));
        ERP.exportToExcel(rows, 'Statutory_Vault', `NHF_Statutory_Vault_${ERP.getTodayISO()}.xlsx`);
    });

    // =========================================================================
    // TAB 2: MEETING MINUTES & RESOLUTIONS REGISTER
    // =========================================================================
    const minutesForm = document.getElementById('minutes-form');
    const resBuilderList = document.getElementById('resolutions-builder-list');

    function addResolutionRow(res = { res_no: '', title: '', text: '', status: 'Passed Unanimously' }) {
        if (!resBuilderList) return;
        const idx = resBuilderList.children.length + 1;
        const shortFy = ERP.activeFy.replace('20', '');
        const defaultNo = res.res_no || `RES/${shortFy}/${String(idx).padStart(2, '0')}`;

        const row = document.createElement('div');
        row.className = 'res-builder-item';
        row.style.cssText = 'border:1px solid var(--erp-border); background:#ffffff; border-radius:8px; padding:12px;';
        row.innerHTML = `
            <div class="erp-form-grid-3" style="margin-bottom:10px;">
                <div class="form-group">
                    <label>Resolution No.</label>
                    <input type="text" class="form-control res-no-input" value="${ERP.escapeHtml(defaultNo)}" placeholder="RES/26-27/01">
                </div>
                <div class="form-group">
                    <label>Resolution Subject / Title *</label>
                    <input type="text" class="form-control res-title-input" value="${ERP.escapeHtml(res.title || '')}" placeholder="e.g. Approval of Annual Budget">
                </div>
                <div class="form-group">
                    <label>Outcome &amp; Remove</label>
                    <div style="display:flex; gap:6px;">
                        <select class="form-control res-status-input">
                            <option value="Passed Unanimously" ${res.status === 'Passed Unanimously' ? 'selected' : ''}>Passed Unanimously</option>
                            <option value="Passed by Majority" ${res.status === 'Passed by Majority' ? 'selected' : ''}>Passed by Majority</option>
                            <option value="Deferred" ${res.status === 'Deferred' ? 'selected' : ''}>Deferred</option>
                        </select>
                        <button type="button" class="btn btn-danger btn-sm remove-res-row-btn" title="Remove Resolution"><i class="fa-solid fa-trash"></i></button>
                    </div>
                </div>
            </div>
            <div class="form-group mb-0">
                <label>Exact Resolution Text ("RESOLVED THAT...")</label>
                <textarea class="form-control res-text-input" rows="2" placeholder="RESOLVED THAT New Horizons Foundation hereby authorizes...">${ERP.escapeHtml(res.text || '')}</textarea>
            </div>`;
        resBuilderList.appendChild(row);
    }

    document.getElementById('add-resolution-row-btn')?.addEventListener('click', () => addResolutionRow());
    resBuilderList?.addEventListener('click', (e) => {
        const rm = e.target.closest('.remove-res-row-btn');
        if (rm) rm.closest('.res-builder-item')?.remove();
    });

    function collectResolutionsFromBuilder() {
        const items = [];
        resBuilderList?.querySelectorAll('.res-builder-item').forEach(el => {
            const title = el.querySelector('.res-title-input')?.value.trim() || '';
            const text = el.querySelector('.res-text-input')?.value.trim() || '';
            if (!title && !text) return;
            items.push({
                res_no: el.querySelector('.res-no-input')?.value.trim() || 'RES',
                title: title || 'Board Resolution',
                text: text,
                status: el.querySelector('.res-status-input')?.value || 'Passed Unanimously'
            });
        });
        return items;
    }

    function resetMinutesForm() {
        minutesForm?.reset();
        document.getElementById('min-edit-id').value = '';
        document.getElementById('min-date').value = ERP.getTodayISO();
        document.getElementById('min-chair').value = 'Akash Talukdar';
        document.getElementById('min-venue').value = 'NHF Registered Office, Santipur, Nadia';
        document.getElementById('min-quorum').checked = true;
        document.getElementById('minutes-form-title').innerHTML = '<i class="fa-solid fa-gavel" style="color:var(--erp-purple);"></i> Draft Meeting Minutes &amp; Resolutions';
        document.getElementById('cancel-min-edit-btn')?.classList.add('hidden');
        setMinutesEditorHtml('');
        if (resBuilderList) {
            resBuilderList.innerHTML = '';
            addResolutionRow();
        }
    }

    // Seed one empty resolution row initially
    addResolutionRow();

    document.getElementById('cancel-min-edit-btn')?.addEventListener('click', resetMinutesForm);

    async function saveMeetingMinutes(targetStatus) {
        if (!canManageDocs) return;

        const editId = document.getElementById('min-edit-id').value;
        const mDate = document.getElementById('min-date').value;
        const agenda = document.getElementById('min-agenda').value.trim();
        const attendeesRaw = document.getElementById('min-attendees').value.trim();

        if (!mDate || !agenda || !attendeesRaw) {
            ERP.toast('Please fill Meeting Date, Attendees, and Agenda.', 'warn');
            return;
        }

        const attendeesArr = attendeesRaw.split(',').map(s => s.trim()).filter(Boolean);
        const resolutionsArr = collectResolutionsFromBuilder();

        const btn = document.getElementById('min-submit-approval-btn');
        const draftBtn = document.getElementById('min-save-draft-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        draftBtn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const payload = {
                fy_code: ERP.activeFy,
                meeting_type: document.getElementById('min-type').value,
                meeting_date: mDate,
                venue: document.getElementById('min-venue').value.trim(),
                chairperson: document.getElementById('min-chair').value.trim(),
                attendees: attendeesArr,
                quorum_met: document.getElementById('min-quorum').checked,
                agenda,
                minutes_html: getMinutesEditorHtml(),
                resolutions: resolutionsArr,
                physical_register_ref: document.getElementById('min-phys-ref').value.trim(),
                status: targetStatus,
                updated_at: new Date().toISOString()
            };

            if (editId) {
                const { error } = await ERP.supabase.from('meeting_minutes').update(payload).eq('id', editId);
                if (error) throw error;
                await ERP.logActivity('Minutes Updated', `Updated meeting minutes (${payload.meeting_type} on ${mDate}) — Status: ${targetStatus}`);
            } else {
                payload.meeting_no = await ERP.nextRefNo('MTG', ERP.activeFy);
                payload.drafted_by = ERP.getDisplayName();
                const { error } = await ERP.supabase.from('meeting_minutes').insert([payload]);
                if (error) throw error;
                await ERP.logActivity('Minutes Drafted', `Created ${payload.meeting_no} (${payload.meeting_type}, ${resolutionsArr.length} resolution(s)).`);
            }

            ERP.toast(`Meeting minutes saved (${targetStatus === 'draft' ? 'Draft' : 'Submitted for Chairman Sign-Off'})!`, 'success');
            resetMinutesForm();
            await reloadAllVaultData();
        } catch (err) {
            console.error('Save minutes error:', err);
            ERP.toast(err.message || 'Could not save meeting minutes.', 'error');
        } finally {
            btn.disabled = false;
            draftBtn.disabled = false;
            btn.innerHTML = orig;
        }
    }

    minutesForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        saveMeetingMinutes('pending_approval');
    });
    document.getElementById('min-save-draft-btn')?.addEventListener('click', () => saveMeetingMinutes('draft'));

    function renderMinutesTable() {
        const tbody = document.getElementById('minutes-tbody');
        if (!tbody) return;

        if (minutesList.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><i class="fa-solid fa-gavel"></i>No board or AGM meeting minutes recorded for FY ${ERP.escapeHtml(ERP.activeFy)} yet.</div></td></tr>`;
            return;
        }

        tbody.innerHTML = minutesList.map(m => {
            const resCount = Array.isArray(m.resolutions) ? m.resolutions.length : 0;
            const canEditThis = canManageDocs && m.status === 'draft';
            return `
                <tr>
                    <td><span class="ref-badge">${ERP.escapeHtml(m.meeting_no)}</span></td>
                    <td>
                        <div class="fw-700">${ERP.formatDateGB(m.meeting_date)}</div>
                        <small class="text-muted">${ERP.escapeHtml(m.meeting_type)}</small>
                    </td>
                    <td>
                        <div class="fw-700">${ERP.escapeHtml(m.agenda)}</div>
                        <small class="text-muted">${ERP.escapeHtml(m.venue)} • Chair: ${ERP.escapeHtml(m.chairperson)}</small>
                    </td>
                    <td><span class="ref-badge">${resCount} Resolution(s)</span></td>
                    <td><small>${ERP.escapeHtml(m.physical_register_ref || 'Not recorded')}</small></td>
                    <td><span class="status-pill status-${ERP.escapeHtml(m.status)}">${ERP.escapeHtml(m.status.replace(/_/g, ' '))}</span></td>
                    <td>
                        <div class="action-group">
                            <button type="button" class="btn btn-outline btn-sm view-min-btn" data-id="${m.id}"><i class="fa-solid fa-eye"></i> Open</button>
                            ${canEditThis ? `<button type="button" class="btn btn-primary btn-sm edit-min-btn" data-id="${m.id}"><i class="fa-solid fa-pen"></i></button>` : ''}
                            ${canEditThis && ERP.isChairman() ? `<button type="button" class="btn btn-danger btn-sm del-min-btn" data-id="${m.id}"><i class="fa-solid fa-trash"></i></button>` : ''}
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    document.getElementById('minutes-tbody')?.addEventListener('click', async (e) => {
        const viewBtn = e.target.closest('.view-min-btn');
        const editBtn = e.target.closest('.edit-min-btn');
        const delBtn = e.target.closest('.del-min-btn');

        if (viewBtn) {
            const m = minutesList.find(x => x.id === viewBtn.dataset.id);
            if (m) openMinutesModal(m);
            return;
        }

        if (editBtn) {
            const m = minutesList.find(x => x.id === editBtn.dataset.id);
            if (!m) return;
            ensureMinutesEditor();
            document.getElementById('min-edit-id').value = m.id;
            document.getElementById('minutes-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Minutes — ${ERP.escapeHtml(m.meeting_no)}`;
            document.getElementById('cancel-min-edit-btn')?.classList.remove('hidden');
            document.getElementById('min-type').value = m.meeting_type;
            document.getElementById('min-date').value = m.meeting_date;
            document.getElementById('min-chair').value = m.chairperson || '';
            document.getElementById('min-venue').value = m.venue || '';
            document.getElementById('min-phys-ref').value = m.physical_register_ref || '';
            document.getElementById('min-quorum').checked = !!m.quorum_met;
            document.getElementById('min-attendees').value = Array.isArray(m.attendees) ? m.attendees.join(', ') : '';
            document.getElementById('min-agenda').value = m.agenda || '';
            setMinutesEditorHtml(m.minutes_html || '');
            if (resBuilderList) {
                resBuilderList.innerHTML = '';
                const resList = Array.isArray(m.resolutions) && m.resolutions.length > 0 ? m.resolutions : [{}];
                resList.forEach(r => addResolutionRow(r));
            }
            minutesForm?.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (delBtn) {
            const m = minutesList.find(x => x.id === delBtn.dataset.id);
            if (!m || !confirm(`Delete draft meeting minutes ${m.meeting_no}?`)) return;
            try {
                const { error } = await ERP.supabase.from('meeting_minutes').delete().eq('id', m.id);
                if (error) throw error;
                await ERP.logActivity('Minutes Draft Deleted', `Deleted draft minutes ${m.meeting_no}`);
                ERP.toast('Draft deleted.', 'success');
                await reloadAllVaultData();
            } catch (err) {
                ERP.toast('Failed to delete draft.', 'error');
            }
        }
    });

    function openMinutesModal(m) {
        activeMinute = m;
        document.getElementById('md-modal-title').textContent = `${m.meeting_no} — ${m.meeting_type}`;

        const attendeesList = Array.isArray(m.attendees) ? m.attendees : [];
        const resolutions = Array.isArray(m.resolutions) ? m.resolutions : [];
        const isLocked = ['approved', 'physically_archived'].includes(m.status);

        const resCardsHtml = resolutions.length > 0
            ? resolutions.map((r, idx) => `
                <div style="border:1px solid var(--erp-border); border-left:4px solid var(--erp-primary); border-radius:8px; padding:12px; background:#ffffff; margin-bottom:10px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
                        <div>
                            <span class="ref-badge">${ERP.escapeHtml(r.res_no || `RES-${idx + 1}`)}</span>
                            <strong style="margin-left:6px;">${ERP.escapeHtml(r.title || 'Resolution')}</strong>
                        </div>
                        <div style="display:flex; gap:6px; align-items:center;">
                            <span class="status-pill status-approved">${ERP.escapeHtml(r.status || 'Passed')}</span>
                            ${isLocked ? `<button type="button" class="btn btn-primary btn-sm print-ctc-btn" data-res-idx="${idx}"><i class="fa-solid fa-certificate"></i> Certified True Copy</button>` : ''}
                        </div>
                    </div>
                    <div style="font-size:0.88rem; color:#334155;">${ERP.escapeHtml(r.text || '')}</div>
                </div>`).join('')
            : '<p class="text-muted">No formal resolutions recorded for this meeting.</p>';

        document.getElementById('md-body-content').innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:14px; padding-bottom:10px; border-bottom:1px solid var(--erp-border);">
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                    <span class="ref-badge">${ERP.escapeHtml(m.meeting_no)}</span>
                    <span class="status-pill status-${ERP.escapeHtml(m.status)}">${ERP.escapeHtml(m.status.replace(/_/g, ' '))}</span>
                    <span class="status-pill ${m.quorum_met ? 'status-approved' : 'status-overdue'}">${m.quorum_met ? 'Quorum Met' : 'No Quorum'}</span>
                </div>
                ${m.signed_pdf_path ? `<button type="button" id="md-open-signed-btn" class="btn btn-outline btn-sm"><i class="fa-solid fa-file-pdf"></i> View Signed Minute Book Scan</button>` : ''}
            </div>

            <div class="erp-form-grid-2" style="font-size:0.9rem; margin-bottom:14px;">
                <div><strong>Date:</strong> ${ERP.formatDateGB(m.meeting_date)} (FY ${ERP.escapeHtml(m.fy_code)})</div>
                <div><strong>Chairperson:</strong> ${ERP.escapeHtml(m.chairperson)}</div>
                <div><strong>Venue:</strong> ${ERP.escapeHtml(m.venue)}</div>
                <div><strong>Physical Register Ref:</strong> ${ERP.escapeHtml(m.physical_register_ref || 'Not recorded')}</div>
                <div><strong>Drafted By:</strong> ${ERP.escapeHtml(m.drafted_by || '—')}</div>
                <div><strong>Approved By:</strong> ${m.approved_by ? `${ERP.escapeHtml(m.approved_by)} (${ERP.formatDateGB(m.approved_at)})` : 'Pending Chairman Sign-Off'}</div>
            </div>

            <div style="margin-bottom:12px;">
                <strong>Attendees Present (${attendeesList.length}):</strong>
                <div style="font-size:0.88rem; color:#334155; margin-top:4px;">${ERP.escapeHtml(attendeesList.join(' • ') || '—')}</div>
            </div>

            <div style="margin-bottom:14px;">
                <strong>Proceedings / Minutes:</strong>
                <div style="margin-top:6px; padding:12px 14px; background:#f8fafc; border:1px solid var(--erp-border); border-radius:8px; font-size:0.9rem;">
                    ${m.minutes_html || '<em class="text-muted">No narrative proceedings entered.</em>'}
                </div>
            </div>

            <div>
                <h4 style="margin:0 0 10px 0;"><i class="fa-solid fa-stamp text-primary"></i> Resolutions Passed (${resolutions.length})</h4>
                ${resCardsHtml}
            </div>
        `;

        document.getElementById('md-open-signed-btn')?.addEventListener('click', () => ERP.openPrivateFile(m.signed_pdf_path));

        // Bind 1-Click Certified True Copy of Resolution Print buttons
        document.querySelectorAll('.print-ctc-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const r = resolutions[parseInt(btn.dataset.resIdx, 10)];
                if (!r) return;
                await printCertifiedTrueCopy(m, r);
            });
        });

        // Chairman Approve Box
        document.getElementById('md-chair-approve-box')?.classList.toggle(
            'hidden',
            !(canApproveGov && m.status === 'pending_approval')
        );

        // Physical Archive Box
        const archBox = document.getElementById('md-archive-box');
        archBox?.classList.toggle('hidden', !(canManageDocs && ['approved', 'physically_archived'].includes(m.status)));
        document.getElementById('md-phys-ref-input').value = m.physical_register_ref || '';
        document.getElementById('md-signed-file').value = '';

        document.getElementById('minutes-detail-modal').classList.remove('hidden');
    }

    async function printCertifiedTrueCopy(meeting, res) {
        const bodyHtml = `
            <p style="font-size:10.5pt; line-height:1.65; text-align:justify;">
                <strong>CERTIFIED TRUE COPY OF THE RESOLUTION</strong> passed at the
                <strong>${ERP.escapeHtml(meeting.meeting_type)}</strong> of <strong>New Horizons Foundation</strong>
                duly convened and held on <strong>${ERP.formatDateGB(meeting.meeting_date)}</strong>
                at <strong>${ERP.escapeHtml(meeting.venue)}</strong>, presided over by
                <strong>${ERP.escapeHtml(meeting.chairperson)}</strong>, with due quorum present.
            </p>
            <div style="margin:16px 0; padding:14px 16px; border:1.5px solid #0f172a; background:#f8fafc;">
                <div style="font-weight:800; font-size:10.5pt; margin-bottom:8px; text-transform:uppercase;">
                    ${ERP.escapeHtml(res.res_no)} — ${ERP.escapeHtml(res.title)}
                </div>
                <p style="margin:0; font-size:10.5pt; line-height:1.7; text-align:justify; white-space:pre-line;">
                    ${ERP.escapeHtml(res.text)}
                </p>
                <div style="margin-top:10px; font-size:9pt; color:#047857; font-weight:700;">
                    Outcome: ${ERP.escapeHtml(res.status || 'Passed Unanimously')}
                </div>
            </div>
            <p style="font-size:9.5pt; margin-top:16px;">
                <em>Certified to be a true extract from the official Minute Book of New Horizons Foundation
                (${ERP.escapeHtml(meeting.physical_register_ref || meeting.meeting_no)}).</em>
            </p>`;

        await ERP.openOfficialPrintWindow({
            title: 'CERTIFIED TRUE COPY OF BOARD RESOLUTION',
            docCode: res.res_no || meeting.meeting_no,
            subtitle: `Extract from ${meeting.meeting_no} (${meeting.meeting_type} • ${ERP.formatDateGB(meeting.meeting_date)})`,
            bodyHtml,
            qrText: `NHF|CTC|${res.res_no}|${meeting.meeting_no}|${meeting.meeting_date}`,
            physicalLoc: meeting.physical_register_ref,
            signatures: ['Certified By (Secretary — with Seal)', 'Counter-Signed By (Chairman-Founder)']
        });
    }

    document.getElementById('md-print-minutes-btn')?.addEventListener('click', async () => {
        if (!activeMinute) return;
        const m = activeMinute;
        const attendees = Array.isArray(m.attendees) ? m.attendees : [];
        const resolutions = Array.isArray(m.resolutions) ? m.resolutions : [];

        const bodyHtml = `
            <table style="margin-bottom:14px;">
                <tbody>
                    <tr><th>Meeting Type</th><td>${ERP.escapeHtml(m.meeting_type)}</td><th>Date</th><td>${ERP.formatDateGB(m.meeting_date)}</td></tr>
                    <tr><th>Chairperson</th><td>${ERP.escapeHtml(m.chairperson)}</td><th>Quorum</th><td>${m.quorum_met ? 'Present / Met' : 'Not Met'}</td></tr>
                    <tr><th>Venue</th><td colspan="3">${ERP.escapeHtml(m.venue)}</td></tr>
                    <tr><th>Attendees Present</th><td colspan="3">${ERP.escapeHtml(attendees.join(', '))}</td></tr>
                    <tr><th>Agenda</th><td colspan="3"><strong>${ERP.escapeHtml(m.agenda)}</strong></td></tr>
                </tbody>
            </table>
            <h3 style="margin:10px 0 6px;">Proceedings</h3>
            <div style="border:1px solid #cbd5e1; padding:10px 12px; margin-bottom:14px;">${m.minutes_html || '—'}</div>
            <h3 style="margin:10px 0 6px;">Resolutions Adopted</h3>
            <table>
                <thead><tr><th style="width:18%;">Res No.</th><th style="width:24%;">Subject</th><th>Resolution Text</th><th style="width:16%;">Status</th></tr></thead>
                <tbody>
                    ${resolutions.map(r => `<tr><td>${ERP.escapeHtml(r.res_no)}</td><td><strong>${ERP.escapeHtml(r.title)}</strong></td><td>${ERP.escapeHtml(r.text)}</td><td>${ERP.escapeHtml(r.status)}</td></tr>`).join('') || '<tr><td colspan="4" style="text-align:center;">None</td></tr>'}
                </tbody>
            </table>`;

        await ERP.openOfficialPrintWindow({
            title: `OFFICIAL MINUTES — ${m.meeting_type.toUpperCase()}`,
            docCode: m.meeting_no,
            subtitle: `Financial Year ${m.fy_code} • New Horizons Foundation Minute Book`,
            bodyHtml,
            qrText: `NHF|MINUTES|${m.meeting_no}|${m.meeting_date}|${m.status}`,
            physicalLoc: m.physical_register_ref,
            signatures: ['Recorded By (Secretary)', 'Confirmed & Signed By (Chairman-Founder)']
        });
    });

    document.getElementById('md-approve-btn')?.addEventListener('click', async () => {
        if (!activeMinute || !canApproveGov) return;
        if (!confirm(`Approve and lock ${activeMinute.meeting_no}? Once approved, proceedings cannot be silently altered.`)) return;

        try {
            const { data: updated, error } = await ERP.supabase
                .from('meeting_minutes')
                .update({
                    status: 'approved',
                    approved_by: ERP.getDisplayName(),
                    approved_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
                .eq('id', activeMinute.id)
                .select()
                .single();
            if (error) throw error;

            await ERP.logActivity('Minutes Approved', `Chairman approved and locked ${updated.meeting_no} (${updated.meeting_type}).`);
            ERP.toast(`${updated.meeting_no} approved & locked! Certified True Copies unlocked.`, 'success');
            await reloadAllVaultData();
            openMinutesModal(updated);
        } catch (err) {
            ERP.toast(err.message || 'Failed to approve minutes.', 'error');
        }
    });

    document.getElementById('md-return-draft-btn')?.addEventListener('click', async () => {
        if (!activeMinute || !canApproveGov) return;
        try {
            const { error } = await ERP.supabase
                .from('meeting_minutes')
                .update({ status: 'draft', updated_at: new Date().toISOString() })
                .eq('id', activeMinute.id);
            if (error) throw error;
            await ERP.logActivity('Minutes Returned', `Returned ${activeMinute.meeting_no} to Secretary draft.`);
            document.getElementById('minutes-detail-modal').classList.add('hidden');
            ERP.toast('Minutes returned to Draft for revision.', 'info');
            await reloadAllVaultData();
        } catch (err) {
            ERP.toast('Could not return minutes.', 'error');
        }
    });

    document.getElementById('md-archive-btn')?.addEventListener('click', async () => {
        if (!activeMinute || !canManageDocs) return;
        const physRef = document.getElementById('md-phys-ref-input').value.trim();
        const file = document.getElementById('md-signed-file').files[0];
        if (!physRef) {
            ERP.toast('Please enter the Physical Minute Book & Page Ref.', 'warn');
            return;
        }

        const btn = document.getElementById('md-archive-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Archiving...';

        try {
            let signedPath = activeMinute.signed_pdf_path || '';
            if (file) {
                const up = await ERP.uploadPrivateFile('meeting-minutes', file);
                signedPath = up.path;
            }
            const { data: updated, error } = await ERP.supabase
                .from('meeting_minutes')
                .update({
                    physical_register_ref: physRef,
                    signed_pdf_path: signedPath,
                    status: 'physically_archived',
                    updated_at: new Date().toISOString()
                })
                .eq('id', activeMinute.id)
                .select()
                .single();
            if (error) throw error;

            await ERP.logActivity('Minutes Physically Archived', `Archived signed ${updated.meeting_no} at "${physRef}".`);
            ERP.toast(`${updated.meeting_no} marked as Physically Archived!`, 'success');
            await reloadAllVaultData();
            openMinutesModal(updated);
        } catch (err) {
            ERP.toast(err.message || 'Failed to archive minutes.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // =========================================================================
    // TAB 3: INWARD & OUTWARD DAK REGISTER
    // =========================================================================
    const dakForm = document.getElementById('dak-form');

    function syncDakPartyLabel() {
        const dir = document.getElementById('dak-direction')?.value || 'inward';
        const lbl = document.getElementById('dak-party-label');
        if (lbl) lbl.textContent = dir === 'inward' ? 'Received From (Sender / Dept) *' : 'Sent To (Recipient / Office) *';
    }
    document.getElementById('dak-direction')?.addEventListener('change', syncDakPartyLabel);
    syncDakPartyLabel();

    function resetDakForm() {
        dakForm?.reset();
        document.getElementById('dak-edit-id').value = '';
        document.getElementById('dak-date').value = ERP.getTodayISO();
        document.getElementById('dak-form-title').innerHTML = '<i class="fa-solid fa-envelope-open-text text-primary"></i> Log Inward / Outward Correspondence (Dak)';
        document.getElementById('cancel-dak-edit-btn')?.classList.add('hidden');
        document.getElementById('dak-file-hint').textContent = 'Stored securely in private vault.';
        syncDakPartyLabel();
    }

    document.getElementById('cancel-dak-edit-btn')?.addEventListener('click', resetDakForm);

    function getFilteredDak() {
        const q = (document.getElementById('dak-search')?.value || '').trim().toLowerCase();
        const dir = document.getElementById('dak-dir-filter')?.value || 'all';
        const st = document.getElementById('dak-status-filter')?.value || 'all';

        return dakList.filter(k => {
            if (dir !== 'all' && k.direction !== dir) return false;
            if (st !== 'all' && k.status !== st) return false;
            if (q) {
                const hay = [k.dak_no, k.letter_ref_no, k.party_name, k.subject, k.action_assigned_to, k.physical_location, k.remarks].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderDakTable() {
        const tbody = document.getElementById('dak-tbody');
        if (!tbody) return;
        const rows = getFilteredDak();

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><i class="fa-solid fa-envelopes-bulk"></i>No Dak correspondence entries logged for FY ${ERP.escapeHtml(ERP.activeFy)}.</div></td></tr>`;
            return;
        }

        tbody.innerHTML = rows.map(k => {
            const dirPill = k.direction === 'inward'
                ? '<span class="status-pill status-pending_checker"><i class="fa-solid fa-arrow-down"></i> Inward</span>'
                : '<span class="status-pill status-physically_archived"><i class="fa-solid fa-arrow-up"></i> Outward</span>';
            const statusClass = k.status === 'closed' ? 'status-closed' : (k.status === 'in_progress' ? 'status-pending_checker' : 'status-returned');

            return `
                <tr>
                    <td><span class="ref-badge">${ERP.escapeHtml(k.dak_no)}</span></td>
                    <td>
                        <div class="fw-700">${ERP.formatDateGB(k.entry_date)}</div>
                        <div style="margin-top:3px;">${dirPill}</div>
                    </td>
                    <td>
                        <div class="fw-700">${ERP.escapeHtml(k.party_name)}</div>
                        <small class="text-muted">${k.letter_ref_no ? `Memo: ${ERP.escapeHtml(k.letter_ref_no)}` : 'No Memo Ref'}</small>
                    </td>
                    <td>
                        <div>${ERP.escapeHtml(k.subject)}</div>
                        <small class="text-muted">Via ${ERP.escapeHtml(k.delivery_mode)}${k.physical_location ? ` • File: ${ERP.escapeHtml(k.physical_location)}` : ''}</small>
                    </td>
                    <td>${ERP.escapeHtml(k.action_assigned_to || '—')}</td>
                    <td><span class="status-pill ${statusClass}">${ERP.escapeHtml(k.status.replace(/_/g, ' '))}</span></td>
                    <td>
                        <div class="action-group">
                            ${k.scan_file_path ? `<button type="button" class="btn btn-primary btn-sm open-dak-file-btn" data-path="${ERP.escapeHtml(k.scan_file_path)}" title="View Scanned Letter"><i class="fa-solid fa-paperclip"></i></button>` : ''}
                            ${canManageDocs ? `<button type="button" class="btn btn-outline btn-sm edit-dak-btn" data-id="${k.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>` : ''}
                            ${canApproveGov ? `<button type="button" class="btn btn-danger btn-sm del-dak-btn" data-id="${k.id}" title="Delete"><i class="fa-solid fa-trash"></i></button>` : ''}
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    ['dak-search', 'dak-dir-filter', 'dak-status-filter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(id === 'dak-search' ? 'input' : 'change', renderDakTable);
    });

    dakForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!canManageDocs) return;

        const editId = document.getElementById('dak-edit-id').value;
        const btn = document.getElementById('save-dak-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const file = document.getElementById('dak-file').files[0];
            let uploadedPath = undefined;
            if (file) {
                const up = await ERP.uploadPrivateFile('dak-register', file);
                uploadedPath = up.path;
            }

            const direction = document.getElementById('dak-direction').value;
            const payload = {
                fy_code: ERP.activeFy,
                direction,
                entry_date: document.getElementById('dak-date').value,
                letter_ref_no: document.getElementById('dak-letter-ref').value.trim(),
                party_name: document.getElementById('dak-party').value.trim(),
                subject: document.getElementById('dak-subject').value.trim(),
                delivery_mode: document.getElementById('dak-mode').value,
                action_assigned_to: document.getElementById('dak-assigned').value.trim(),
                status: document.getElementById('dak-status').value,
                physical_location: document.getElementById('dak-phys-loc').value.trim(),
                remarks: document.getElementById('dak-remarks').value.trim(),
                updated_at: new Date().toISOString()
            };
            if (uploadedPath !== undefined) payload.scan_file_path = uploadedPath;

            if (editId) {
                const { error } = await ERP.supabase.from('dak_register').update(payload).eq('id', editId);
                if (error) throw error;
                await ERP.logActivity('Dak Updated', `Updated ${direction.toUpperCase()} Dak entry: ${payload.subject}`);
            } else {
                payload.dak_no = await ERP.nextRefNo(direction === 'inward' ? 'DAK-IN' : 'DAK-OUT', ERP.activeFy);
                payload.logged_by = ERP.getDisplayName();
                const { error } = await ERP.supabase.from('dak_register').insert([payload]);
                if (error) throw error;
                await ERP.logActivity('Dak Logged', `Logged ${payload.dak_no} (${direction.toUpperCase()}) — ${payload.party_name}: ${payload.subject}`);
            }

            ERP.toast('Dak register entry saved!', 'success');
            resetDakForm();
            await reloadAllVaultData();
        } catch (err) {
            console.error('Save Dak error:', err);
            ERP.toast(err.message || 'Failed to save Dak entry.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('dak-tbody')?.addEventListener('click', async (e) => {
        const openBtn = e.target.closest('.open-dak-file-btn');
        const editBtn = e.target.closest('.edit-dak-btn');
        const delBtn = e.target.closest('.del-dak-btn');

        if (openBtn) {
            ERP.openPrivateFile(openBtn.dataset.path);
            return;
        }

        if (editBtn) {
            const k = dakList.find(x => x.id === editBtn.dataset.id);
            if (!k) return;
            document.getElementById('dak-edit-id').value = k.id;
            document.getElementById('dak-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Dak Entry — ${ERP.escapeHtml(k.dak_no)}`;
            document.getElementById('cancel-dak-edit-btn')?.classList.remove('hidden');
            document.getElementById('dak-direction').value = k.direction;
            syncDakPartyLabel();
            document.getElementById('dak-date').value = k.entry_date;
            document.getElementById('dak-letter-ref').value = k.letter_ref_no || '';
            document.getElementById('dak-party').value = k.party_name || '';
            document.getElementById('dak-mode').value = k.delivery_mode || 'Hand';
            document.getElementById('dak-assigned').value = k.action_assigned_to || '';
            document.getElementById('dak-subject').value = k.subject || '';
            document.getElementById('dak-status').value = k.status || 'open';
            document.getElementById('dak-phys-loc').value = k.physical_location || '';
            document.getElementById('dak-remarks').value = k.remarks || '';
            document.getElementById('dak-file-hint').textContent = k.scan_file_path
                ? 'A scan is already archived. Leave empty to keep it or upload a new file to replace.'
                : 'Stored securely in private vault.';
            dakForm?.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (delBtn) {
            const k = dakList.find(x => x.id === delBtn.dataset.id);
            if (!k || !confirm(`Delete Dak entry ${k.dak_no}?`)) return;
            try {
                const { error } = await ERP.supabase.from('dak_register').delete().eq('id', k.id);
                if (error) throw error;
                await ERP.logActivity('Dak Deleted', `Deleted Dak entry ${k.dak_no}`);
                ERP.toast('Dak entry deleted.', 'success');
                await reloadAllVaultData();
            } catch (err) {
                ERP.toast('Failed to delete Dak entry.', 'error');
            }
        }
    });

    document.getElementById('dak-print-btn')?.addEventListener('click', async () => {
        const rows = getFilteredDak();
        const bodyHtml = `
            <table>
                <thead><tr><th>Dak No.</th><th>Date</th><th>Dir</th><th>Party &amp; Memo</th><th>Subject</th><th>Mode</th><th>Status</th><th>File Ref</th></tr></thead>
                <tbody>
                    ${rows.map(k => `
                        <tr>
                            <td>${ERP.escapeHtml(k.dak_no)}</td>
                            <td>${ERP.formatDateGB(k.entry_date)}</td>
                            <td>${k.direction.toUpperCase()}</td>
                            <td><strong>${ERP.escapeHtml(k.party_name)}</strong>${k.letter_ref_no ? `<br>${ERP.escapeHtml(k.letter_ref_no)}` : ''}</td>
                            <td>${ERP.escapeHtml(k.subject)}</td>
                            <td>${ERP.escapeHtml(k.delivery_mode)}</td>
                            <td>${ERP.escapeHtml(k.status)}</td>
                            <td>${ERP.escapeHtml(k.physical_location || '—')}</td>
                        </tr>`).join('') || '<tr><td colspan="8" style="text-align:center;">No entries</td></tr>'}
                </tbody>
            </table>`;

        await ERP.openOfficialPrintWindow({
            title: `INWARD & OUTWARD CORRESPONDENCE (DAK) REGISTER`,
            docCode: `DAK-FY${ERP.activeFy}`,
            subtitle: `Financial Year ${ERP.activeFy} • Official Office Dispatch & Receipt Book`,
            bodyHtml,
            qrText: `NHF|DAK|FY${ERP.activeFy}|COUNT:${rows.length}`,
            orientation: 'landscape',
            signatures: ['Maintained By (Office / CEO)', 'Verified By (Secretary)', 'Approved By (Chairman)']
        });
    });

    document.getElementById('dak-excel-btn')?.addEventListener('click', () => {
        const rows = getFilteredDak().map(k => ({
            'Dak No': k.dak_no,
            Date: ERP.formatDateGB(k.entry_date),
            Direction: k.direction.toUpperCase(),
            'Memo / Letter Ref': k.letter_ref_no || '',
            Party: k.party_name,
            Subject: k.subject,
            'Delivery Mode': k.delivery_mode,
            'Assigned To': k.action_assigned_to || '',
            Status: k.status,
            'Physical Location': k.physical_location || '',
            Remarks: k.remarks || ''
        }));
        ERP.exportToExcel(rows, 'Dak_Register', `NHF_Dak_Register_FY${ERP.activeFy}.xlsx`);
    });

    // =========================================================================
    // TAB 4: FIXED ASSETS & RELIEF STOCK REGISTER
    // =========================================================================
    const assetForm = document.getElementById('asset-form');

    function resetAssetForm() {
        assetForm?.reset();
        document.getElementById('ast-edit-id').value = '';
        document.getElementById('ast-qty').value = '1';
        document.getElementById('ast-unit').value = 'Pcs';
        document.getElementById('ast-unit-val').value = '0';
        document.getElementById('ast-acq-date').value = ERP.getTodayISO();
        document.getElementById('ast-location').value = 'NHF Office, Santipur';
        document.getElementById('ast-condition').value = 'good';
        document.getElementById('asset-form-title').innerHTML = '<i class="fa-solid fa-box-open text-emerald"></i> Add Fixed Asset / Relief Inventory Item';
        document.getElementById('cancel-asset-edit-btn')?.classList.add('hidden');
    }

    document.getElementById('cancel-asset-edit-btn')?.addEventListener('click', resetAssetForm);

    function getFilteredAssets() {
        const q = (document.getElementById('ast-search')?.value || '').trim().toLowerCase();
        const typeF = document.getElementById('ast-type-filter')?.value || 'all';
        const stF = document.getElementById('ast-status-filter')?.value || 'all';

        return assetList.filter(a => {
            if (typeF !== 'all' && a.record_type !== typeF) return false;
            if (stF !== 'all' && a.status !== stF) return false;
            if (q) {
                const hay = [a.asset_code, a.item_name, a.category, a.custodian_name, a.location, a.linked_voucher_no, a.notes].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderAssetsTable() {
        const tbody = document.getElementById('assets-tbody');
        if (!tbody) return;
        const rows = getFilteredAssets();

        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8"><div class="empty-state"><i class="fa-solid fa-boxes-stacked"></i>No fixed assets or relief stock items recorded yet.</div></td></tr>';
            return;
        }

        tbody.innerHTML = rows.map(a => {
            const totVal = Number(a.total_value ?? (Number(a.quantity || 0) * Number(a.unit_value || 0)));
            const typeBadge = a.record_type === 'fixed_asset'
                ? '<span class="status-pill status-pending_checker">Fixed Asset</span>'
                : '<span class="status-pill status-approved">Relief Stock</span>';
            const stClass = a.status === 'active' ? 'status-active' : (a.status === 'pending_writeoff' ? 'status-returned' : 'status-reversed');

            return `
                <tr>
                    <td>
                        <span class="ref-badge">${ERP.escapeHtml(a.asset_code)}</span>
                        ${a.linked_voucher_no ? `<div style="font-size:0.74rem; color:var(--erp-text-muted); margin-top:3px;">Vch: ${ERP.escapeHtml(a.linked_voucher_no)}</div>` : ''}
                    </td>
                    <td>
                        <div class="fw-700">${ERP.escapeHtml(a.item_name)}</div>
                        <small class="text-muted">${ERP.escapeHtml(a.category)} • Acq: ${a.acquisition_date ? ERP.formatDateGB(a.acquisition_date) : '—'}</small>
                    </td>
                    <td>${typeBadge}</td>
                    <td class="num-col">${Number(a.quantity)} ${ERP.escapeHtml(a.unit)} &times; ${ERP.formatINR(a.unit_value)}</td>
                    <td class="num-col fw-700">${ERP.formatINR(totVal)}</td>
                    <td>
                        <div>${ERP.escapeHtml(a.custodian_name || '—')}</div>
                        <small class="text-muted">${ERP.escapeHtml(a.location || '')}</small>
                    </td>
                    <td>
                        <div style="text-transform:capitalize; font-size:0.82rem; font-weight:600;">${ERP.escapeHtml((a.condition || '').replace(/_/g, ' '))}</div>
                        <span class="status-pill ${stClass}" style="margin-top:3px;">${ERP.escapeHtml(a.status.replace(/_/g, ' '))}</span>
                    </td>
                    <td>
                        <div class="action-group">
                            ${canManageAssets && a.status === 'active' ? `<button type="button" class="btn btn-outline btn-sm edit-ast-btn" data-id="${a.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>` : ''}
                            ${canManageAssets && a.status === 'active' ? `<button type="button" class="btn btn-warning btn-sm req-writeoff-btn" data-id="${a.id}" title="Request Disposal / Write-Off"><i class="fa-solid fa-box-archive"></i></button>` : ''}
                            ${canApproveGov && a.status === 'pending_writeoff' ? `<button type="button" class="btn btn-danger btn-sm app-writeoff-btn" data-id="${a.id}" title="Chairman Approve Write-Off"><i class="fa-solid fa-check-double"></i> Approve</button>` : ''}
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    ['ast-search', 'ast-type-filter', 'ast-status-filter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(id === 'ast-search' ? 'input' : 'change', renderAssetsTable);
    });

    assetForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!canManageAssets) return;

        const editId = document.getElementById('ast-edit-id').value;
        const btn = document.getElementById('save-asset-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const recordType = document.getElementById('ast-type').value;
            // NOTE: total_value is a PostgreSQL GENERATED column — intentionally excluded from insert/update payload
            const payload = {
                record_type: recordType,
                item_name: document.getElementById('ast-name').value.trim(),
                category: document.getElementById('ast-category').value.trim(),
                quantity: parseFloat(document.getElementById('ast-qty').value) || 0,
                unit: document.getElementById('ast-unit').value.trim(),
                unit_value: parseFloat(document.getElementById('ast-unit-val').value) || 0,
                acquisition_date: document.getElementById('ast-acq-date').value || null,
                linked_voucher_no: document.getElementById('ast-voucher').value.trim(),
                custodian_name: document.getElementById('ast-custodian').value.trim(),
                location: document.getElementById('ast-location').value.trim(),
                condition: document.getElementById('ast-condition').value,
                notes: document.getElementById('ast-notes').value.trim(),
                updated_at: new Date().toISOString()
            };

            if (editId) {
                const { error } = await ERP.supabase.from('asset_inventory').update(payload).eq('id', editId);
                if (error) throw error;
                await ERP.logActivity('Asset/Stock Updated', `Updated ${payload.item_name} (Qty: ${payload.quantity} ${payload.unit})`);
            } else {
                payload.asset_code = await ERP.nextRefNo(recordType === 'fixed_asset' ? 'AST' : 'STK', ERP.activeFy);
                payload.created_by = ERP.getDisplayName();
                const { error } = await ERP.supabase.from('asset_inventory').insert([payload]);
                if (error) throw error;
                await ERP.logActivity('Asset/Stock Added', `Registered ${payload.asset_code}: ${payload.item_name} (${payload.quantity} ${payload.unit})`);
            }

            ERP.toast('Asset / Relief Stock saved!', 'success');
            resetAssetForm();
            await reloadAllVaultData();
        } catch (err) {
            console.error('Save asset error:', err);
            ERP.toast(err.message || 'Failed to save asset item.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('assets-tbody')?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.edit-ast-btn');
        const reqWoBtn = e.target.closest('.req-writeoff-btn');
        const appWoBtn = e.target.closest('.app-writeoff-btn');

        if (editBtn) {
            const a = assetList.find(x => x.id === editBtn.dataset.id);
            if (!a) return;
            document.getElementById('ast-edit-id').value = a.id;
            document.getElementById('asset-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Item — ${ERP.escapeHtml(a.asset_code)}`;
            document.getElementById('cancel-asset-edit-btn')?.classList.remove('hidden');
            document.getElementById('ast-type').value = a.record_type;
            document.getElementById('ast-name').value = a.item_name || '';
            document.getElementById('ast-category').value = a.category || '';
            document.getElementById('ast-qty').value = a.quantity;
            document.getElementById('ast-unit').value = a.unit || 'Pcs';
            document.getElementById('ast-unit-val').value = a.unit_value || 0;
            document.getElementById('ast-acq-date').value = a.acquisition_date || '';
            document.getElementById('ast-voucher').value = a.linked_voucher_no || '';
            document.getElementById('ast-custodian').value = a.custodian_name || '';
            document.getElementById('ast-location').value = a.location || '';
            document.getElementById('ast-condition').value = a.condition || 'good';
            document.getElementById('ast-notes').value = a.notes || '';
            assetForm?.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (reqWoBtn) {
            const a = assetList.find(x => x.id === reqWoBtn.dataset.id);
            if (!a) return;
            if (!confirm(`Submit ${a.asset_code} (${a.item_name}) for Chairman Write-Off / Disposal Approval?`)) return;
            try {
                const { error } = await ERP.supabase.from('asset_inventory').update({ status: 'pending_writeoff', updated_at: new Date().toISOString() }).eq('id', a.id);
                if (error) throw error;
                await ERP.logActivity('Asset Write-Off Requested', `Requested write-off approval for ${a.asset_code} (${a.item_name}).`);
                ERP.toast('Write-off request submitted for Chairman approval.', 'info');
                await reloadAllVaultData();
            } catch (err) {
                ERP.toast('Failed to request write-off.', 'error');
            }
            return;
        }

        if (appWoBtn) {
            const a = assetList.find(x => x.id === appWoBtn.dataset.id);
            if (!a || !canApproveGov) return;
            if (!confirm(`APPROVE Write-Off / Disposal of ${a.asset_code} (${a.item_name})?`)) return;
            try {
                const { error } = await ERP.supabase
                    .from('asset_inventory')
                    .update({
                        status: 'written_off',
                        condition: 'disposed',
                        approved_by: ERP.getDisplayName(),
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', a.id);
                if (error) throw error;
                await ERP.logActivity('Asset Written Off', `Chairman approved write-off for ${a.asset_code} (${a.item_name}).`);
                ERP.toast(`${a.asset_code} written off and logged.`, 'success');
                await reloadAllVaultData();
            } catch (err) {
                ERP.toast('Failed to approve write-off.', 'error');
            }
        }
    });

    document.getElementById('ast-print-btn')?.addEventListener('click', async () => {
        const rows = getFilteredAssets();
        const grandTotal = rows.reduce((s, a) => s + Number(a.total_value ?? (Number(a.quantity) * Number(a.unit_value))), 0);

        const bodyHtml = `
            <table>
                <thead><tr><th>Code</th><th>Type</th><th>Item &amp; Category</th><th class="num">Qty</th><th class="num">Unit Val (₹)</th><th class="num">Total (₹)</th><th>Custodian / Location</th><th>Status</th></tr></thead>
                <tbody>
                    ${rows.map(a => {
                        const tv = Number(a.total_value ?? (Number(a.quantity) * Number(a.unit_value)));
                        return `
                            <tr>
                                <td>${ERP.escapeHtml(a.asset_code)}</td>
                                <td>${a.record_type === 'fixed_asset' ? 'Asset' : 'Stock'}</td>
                                <td><strong>${ERP.escapeHtml(a.item_name)}</strong> (${ERP.escapeHtml(a.category)})</td>
                                <td class="num">${a.quantity} ${ERP.escapeHtml(a.unit)}</td>
                                <td class="num">${ERP.formatINR(a.unit_value)}</td>
                                <td class="num">${ERP.formatINR(tv)}</td>
                                <td>${ERP.escapeHtml(a.custodian_name || '—')} / ${ERP.escapeHtml(a.location || '—')}</td>
                                <td>${ERP.escapeHtml(a.status)}</td>
                            </tr>`;
                    }).join('') || '<tr><td colspan="8" style="text-align:center;">No items</td></tr>'}
                    <tr>
                        <th colspan="5" class="num">COMBINED REGISTER VALUE</th>
                        <th class="num">${ERP.formatINR(grandTotal)}</th>
                        <th colspan="2"></th>
                    </tr>
                </tbody>
            </table>`;

        await ERP.openOfficialPrintWindow({
            title: 'FIXED ASSETS & RELIEF STOCK REGISTER',
            docCode: `AST-FY${ERP.activeFy}`,
            subtitle: `Physical Verification & Valuation Sheet • FY ${ERP.activeFy}`,
            bodyHtml,
            qrText: `NHF|ASSETS|COUNT:${rows.length}|VAL:${grandTotal.toFixed(2)}`,
            orientation: 'landscape',
            signatures: ['Custodian (CEO)', 'Valuation Verified (Treasurer)', 'Approved By (Chairman)']
        });
    });

    document.getElementById('ast-excel-btn')?.addEventListener('click', () => {
        const rows = getFilteredAssets().map(a => ({
            'Asset Code': a.asset_code,
            Type: a.record_type === 'fixed_asset' ? 'Fixed Asset' : 'Relief Stock',
            'Item Name': a.item_name,
            Category: a.category,
            Quantity: Number(a.quantity),
            Unit: a.unit,
            'Unit Value (INR)': Number(a.unit_value),
            'Total Value (INR)': Number(a.total_value ?? (Number(a.quantity) * Number(a.unit_value))),
            'Acquisition Date': a.acquisition_date ? ERP.formatDateGB(a.acquisition_date) : '',
            'Linked Voucher': a.linked_voucher_no || '',
            Custodian: a.custodian_name || '',
            Location: a.location || '',
            Condition: a.condition,
            Status: a.status,
            Notes: a.notes || ''
        }));
        ERP.exportToExcel(rows, 'Assets_Stock', `NHF_Assets_Stock_${ERP.getTodayISO()}.xlsx`);
    });

    // =========================================================================
    // INITIAL LOAD
    // =========================================================================
    await reloadAllVaultData();
});