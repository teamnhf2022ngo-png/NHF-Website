/* ============================================================================
   NHF TREASURER & VOUCHER SUITE (office/treasurer.js)
   Handles: Payment/Receipt/Contra Vouchers, Live Chairman Tier Evaluation,
   Maker -> Checker -> Approver Workflow, Disbursement, Physical Hard-Copy
   Counter-Upload, Accounting Reversals, 80G Donation Receipts, EmailJS & Print
   ============================================================================ */

document.addEventListener('DOMContentLoaded', async () => {
    const ERP = window.NHFOffice;
    if (!ERP) return;

    const ok = await ERP.init({
        moduleKey: 'treasurer',
        requiredLevel: 'view',
        pageTitle: 'Treasurer & Vouchers',
        pageSubtitle: 'Expense requisitions, donations, Maker–Checker approvals, 80G receipts & physical archiving',
        pageIcon: 'fa-solid fa-file-invoice-dollar',
        onFyChange: () => reloadAllTreasurerData()
    });
    if (!ok) return;

    // =========================================================================
    // STATE & PERMISSION FLAGS
    // =========================================================================
    const permLevel = ERP.getPermLevel('treasurer');
    const canManage = ERP.hasPerm('treasurer', 'manage');
    const canVerify = ERP.hasPerm('treasurer', 'verify');
    const canApproveLedger = ERP.isChairman() || ERP.hasPerm('ledger', 'approve');
    const currentRole = ERP.getRole();
    const currentEmail = String(ERP.user?.email || '').trim().toLowerCase();

    let coaList = [];
    let coaMap = {};
    let bankList = [];
    let bankMap = {};
    let donorList = [];
    let donorMap = {};
    let voucherList = [];
    let activeVoucher = null;

    // Show user permission badge & live Chairman policy summary
    const permBadge = document.getElementById('user-perm-badge');
    if (permBadge) permBadge.textContent = `Access: ${permLevel.toUpperCase()}`;

    function renderPolicyStrip() {
        const cfg = ERP.settings || {};
        const el = document.getElementById('policy-strip-text');
        if (!el) return;
        const t1 = ERP.formatINR(cfg.tier1_max_amount ?? 2000);
        const t2 = ERP.formatINR(cfg.tier2_max_amount ?? 15000);
        el.textContent = `Tier 1 ≤ ${t1} | Tier 2 ≤ ${t2} | Tier 3 > ${t2}${cfg.tier3_require_resolution ? ' (Board Resolution Required)' : ''} • Self-Approval Blocked: ${cfg.strict_no_self_approval ? 'Yes' : 'No'}`;
    }

    function syncFyLockUI() {
        const locked = ERP.isActiveFyLocked();
        document.getElementById('fy-locked-banner')?.classList.toggle('hidden', !locked);

        const newVoucherTabBtn = document.getElementById('tab-btn-new-voucher');
        if (newVoucherTabBtn) {
            newVoucherTabBtn.classList.toggle('hidden', !canManage || locked);
        }

        const donorForm = document.getElementById('donor-form');
        if (donorForm) {
            donorForm.classList.toggle('hidden', !canManage);
        }

        // If currently on New Voucher tab and FY becomes locked, switch back to Vouchers list
        const newTabPanel = document.getElementById('tab-new-voucher');
        if (locked && newTabPanel && !newTabPanel.classList.contains('hidden')) {
            switchTab('tab-vouchers');
        }
    }

    // =========================================================================
    // TAB NAVIGATION
    // =========================================================================
    function switchTab(tabId) {
        document.querySelectorAll('.erp-tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tabId);
        });
        document.querySelectorAll('.tr-tab-panel').forEach(panel => {
            panel.classList.toggle('hidden', panel.id !== tabId);
        });
    }

    document.querySelectorAll('.erp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.dataset.tab === 'tab-new-voucher' && (!canManage || ERP.isActiveFyLocked())) {
                ERP.toast('You cannot create vouchers in a locked Financial Year or with view-only access.', 'warn');
                return;
            }
            switchTab(btn.dataset.tab);
        });
    });

    // =========================================================================
    // LOAD REFERENCE DATA (COA, BANKS, DONORS) + VOUCHERS
    // =========================================================================
    async function loadReferenceData() {
        const [
            { data: coas, error: coaErr },
            { data: banks, error: bankErr },
            { data: donors, error: donorErr }
        ] = await Promise.all([
            ERP.supabase.from('chart_of_accounts').select('*').eq('is_active', true).order('code', { ascending: true }),
            ERP.supabase.from('bank_accounts').select('*').eq('is_active', true).order('account_name', { ascending: true }),
            ERP.supabase.from('donors').select('*').order('full_name', { ascending: true })
        ]);

        if (coaErr) console.error('COA fetch error:', coaErr);
        if (bankErr) console.error('Bank fetch error:', bankErr);
        if (donorErr) console.error('Donor fetch error:', donorErr);

        coaList = coas || [];
        coaMap = {};
        coaList.forEach(c => { coaMap[c.id] = c; });

        bankList = banks || [];
        bankMap = {};
        bankList.forEach(b => { bankMap[b.id] = b; });

        donorList = donors || [];
        donorMap = {};
        donorList.forEach(d => { donorMap[d.id] = d; });

        populateBankDropdown();
        populateDonorDropdown();
        populateCoaDropdown(document.getElementById('vf-type')?.value || 'payment');
    }

    function populateBankDropdown() {
        const sel = document.getElementById('vf-bank-account');
        if (!sel) return;
        const curr = sel.value;
        sel.innerHTML = '<option value="">-- Primary NGO Bank (Default) --</option>' +
            bankList.map(b => `<option value="${b.id}">${ERP.escapeHtml(b.account_name)} (${ERP.escapeHtml(b.bank_name)} • ${ERP.escapeHtml(b.account_number.slice(-4))})</option>`).join('');
        if (curr) sel.value = curr;
    }

    function populateDonorDropdown() {
        const sel = document.getElementById('vf-donor-select');
        if (!sel) return;
        const curr = sel.value;
        sel.innerHTML = '<option value="">-- Walk-in / Enter Party Manually --</option>' +
            donorList.map(d => `<option value="${d.id}">${ERP.escapeHtml(d.full_name)} (${ERP.escapeHtml(d.donor_type)})${d.pan_number ? ' — ' + ERP.escapeHtml(d.pan_number) : ''}</option>`).join('');
        if (curr) sel.value = curr;
    }

    function populateCoaDropdown(voucherType, preselectId = '') {
        const sel = document.getElementById('vf-coa');
        if (!sel) return;

        let filtered = coaList;
        if (voucherType === 'payment') {
            filtered = coaList.filter(c => ['program_expense', 'admin_expense', 'asset', 'liability'].includes(c.account_type) && c.code !== '1001' && c.code !== '1002');
        } else if (voucherType === 'receipt') {
            filtered = coaList.filter(c => ['income', 'corpus', 'liability'].includes(c.account_type));
        } else if (voucherType === 'contra') {
            filtered = coaList.filter(c => c.code === '1001' || c.code === '1002' || c.parent_group === 'Cash & Bank');
        }

        const groups = {};
        filtered.forEach(c => {
            const g = c.parent_group || 'General';
            if (!groups[g]) groups[g] = [];
            groups[g].push(c);
        });

        let html = '<option value="" disabled selected>-- Select Account Head --</option>';
        Object.keys(groups).forEach(g => {
            html += `<optgroup label="${ERP.escapeHtml(g)}">`;
            groups[g].forEach(c => {
                html += `<option value="${c.id}">[${ERP.escapeHtml(c.code)}] ${ERP.escapeHtml(c.name)}</option>`;
            });
            html += '</optgroup>';
        });
        sel.innerHTML = html;
        if (preselectId) sel.value = preselectId;
    }

    async function loadVouchers() {
        const tbody = document.getElementById('vouchers-tbody');
        if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted"><i class="fa-solid fa-spinner fa-spin"></i> Loading vouchers...</td></tr>';

        try {
            const { data, error } = await ERP.supabase
                .from('vouchers')
                .select('*')
                .eq('fy_code', ERP.activeFy)
                .order('voucher_date', { ascending: false })
                .order('created_at', { ascending: false });
            if (error) throw error;

            voucherList = data || [];
            populateEventFilter();
            updateKPIs();
            renderVouchersTable();
            renderDonorsTable();
        } catch (err) {
            console.error('Error loading vouchers:', err);
            if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="text-center text-danger">Failed to load vouchers.</td></tr>';
        }
    }

    async function reloadAllTreasurerData() {
        renderPolicyStrip();
        syncFyLockUI();
        await loadReferenceData();
        await loadVouchers();
    }

    // =========================================================================
    // KPI CALCULATIONS & FILTERS
    // =========================================================================
    const FINAL_STATUSES = ['approved', 'disbursed', 'physically_archived'];

    function updateKPIs() {
        const activeReceipts = voucherList.filter(v => v.voucher_type === 'receipt' && FINAL_STATUSES.includes(v.status));
        const activePayments = voucherList.filter(v => v.voucher_type === 'payment' && FINAL_STATUSES.includes(v.status));
        const pendingList    = voucherList.filter(v => ['pending_checker', 'pending_approver'].includes(v.status));
        const archivedList   = voucherList.filter(v => v.status === 'physically_archived');

        const sumReceipts = activeReceipts.reduce((s, v) => s + Number(v.amount || 0), 0);
        const sumPayments = activePayments.reduce((s, v) => s + Number(v.amount || 0), 0);
        const sumPending  = pendingList.reduce((s, v) => s + Number(v.amount || 0), 0);

        document.getElementById('kpi-total-receipts').textContent = ERP.formatINR(sumReceipts);
        document.getElementById('kpi-receipts-count').textContent = `${activeReceipts.length} confirmed receipt(s)`;
        document.getElementById('kpi-total-payments').textContent = ERP.formatINR(sumPayments);
        document.getElementById('kpi-payments-count').textContent = `${activePayments.length} approved/disbursed`;
        document.getElementById('kpi-pending-count').textContent = String(pendingList.length);
        document.getElementById('kpi-pending-amount').textContent = `${ERP.formatINR(sumPending)} awaiting action`;
        document.getElementById('kpi-archived-count').textContent = String(archivedList.length);
    }

    function populateEventFilter() {
        const sel = document.getElementById('v-event-filter');
        if (!sel) return;
        const curr = sel.value;
        const uniqueTags = Array.from(new Set(voucherList.map(v => (v.event_tag || '').trim()).filter(Boolean))).sort();
        sel.innerHTML = '<option value="all">All Events / Projects</option>' +
            uniqueTags.map(tag => `<option value="${ERP.escapeHtml(tag)}">${ERP.escapeHtml(tag)}</option>`).join('');
        if (uniqueTags.includes(curr)) sel.value = curr;
    }

    function getFilteredVouchers() {
        const q = (document.getElementById('v-search')?.value || '').trim().toLowerCase();
        const typeVal = document.getElementById('v-type-filter')?.value || 'all';
        const statusVal = document.getElementById('v-status-filter')?.value || 'all';
        const eventVal = document.getElementById('v-event-filter')?.value || 'all';

        return voucherList.filter(v => {
            if (typeVal !== 'all' && v.voucher_type !== typeVal) return false;
            if (statusVal === 'action_needed') {
                if (!['pending_checker', 'pending_approver'].includes(v.status)) return false;
            } else if (statusVal !== 'all' && v.status !== statusVal) {
                return false;
            }
            if (eventVal !== 'all' && (v.event_tag || '').trim() !== eventVal) return false;

            if (q) {
                const coaName = coaMap[v.coa_id]?.name || '';
                const haystack = [
                    v.voucher_no, v.party_name, v.event_tag, v.narration,
                    v.instrument_no, v.linked_member_id, v.physical_location, coaName
                ].join(' ').toLowerCase();
                if (!haystack.includes(q)) return false;
            }
            return true;
        });
    }

    function formatStatusLabel(status) {
        const map = {
            draft: 'Draft',
            pending_checker: 'Pending Checker',
            pending_approver: 'Pending Approver',
            approved: 'Approved',
            disbursed: 'Disbursed',
            physically_archived: 'Physically Archived',
            returned: 'Returned',
            reversed: 'Reversed'
        };
        return map[status] || status;
    }

    function renderVouchersTable() {
        const tbody = document.getElementById('vouchers-tbody');
        if (!tbody) return;
        const rows = getFilteredVouchers();

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><i class="fa-solid fa-file-invoice"></i>No vouchers found for FY ${ERP.escapeHtml(ERP.activeFy)} matching your filters.</div></td></tr>`;
            return;
        }

        tbody.innerHTML = rows.map(v => {
            const coa = coaMap[v.coa_id];
            const typeBadge = v.voucher_type === 'receipt'
                ? '<span class="status-pill status-approved">Receipt</span>'
                : v.voucher_type === 'payment'
                    ? '<span class="status-pill status-returned">Payment</span>'
                    : v.voucher_type === 'contra'
                        ? '<span class="status-pill status-pending_checker">Contra</span>'
                        : '<span class="status-pill status-reversed">Reversal</span>';

            const tierHtml = v.voucher_type === 'payment'
                ? `<span class="tier-badge tier-${v.approval_tier || 1}" style="margin-left:4px;">T${v.approval_tier || 1}</span>`
                : '';

            const amtClass = v.voucher_type === 'receipt' ? 'cr-col' : (v.voucher_type === 'payment' ? 'dr-col' : '');
            const canEditDraft = !ERP.isActiveFyLocked() && ['draft', 'returned'].includes(v.status) &&
                (String(v.created_by_email).toLowerCase() === currentEmail || canVerify || ERP.isChairman());
            const canDeleteDraft = !ERP.isActiveFyLocked() && ['draft', 'returned'].includes(v.status) &&
                (String(v.created_by_email).toLowerCase() === currentEmail || ERP.isChairman());

            return `
                <tr>
                    <td>
                        <span class="ref-badge">${ERP.escapeHtml(v.voucher_no)}</span>
                        ${v.event_tag ? `<div style="font-size:0.74rem; color:var(--erp-text-muted); margin-top:3px;"><i class="fa-solid fa-tag"></i> ${ERP.escapeHtml(v.event_tag)}</div>` : ''}
                    </td>
                    <td style="white-space:nowrap;">${ERP.formatDateGB(v.voucher_date)}</td>
                    <td>${typeBadge}${tierHtml}</td>
                    <td>
                        <div class="fw-700">${ERP.escapeHtml(v.party_name)}</div>
                        <small class="text-muted">${coa ? `[${ERP.escapeHtml(coa.code)}] ${ERP.escapeHtml(coa.name)}` : 'Account Head'}</small>
                    </td>
                    <td>
                        <div>${ERP.escapeHtml(v.payment_mode)}</div>
                        ${v.instrument_no ? `<small class="text-muted">Ref: ${ERP.escapeHtml(v.instrument_no)}</small>` : ''}
                    </td>
                    <td class="num-col ${amtClass}">${ERP.formatINR(v.amount)}</td>
                    <td><span class="status-pill status-${ERP.escapeHtml(v.status)}">${ERP.escapeHtml(formatStatusLabel(v.status))}</span></td>
                    <td>
                        <div class="action-group">
                            <button type="button" class="btn btn-outline btn-sm review-v-btn" data-id="${v.id}" title="Review, Approve or Print">
                                <i class="fa-solid fa-eye"></i> Open
                            </button>
                            ${canEditDraft ? `<button type="button" class="btn btn-primary btn-sm edit-v-btn" data-id="${v.id}" title="Edit Draft"><i class="fa-solid fa-pen"></i></button>` : ''}
                            ${canDeleteDraft ? `<button type="button" class="btn btn-danger btn-sm del-v-btn" data-id="${v.id}" title="Delete Draft"><i class="fa-solid fa-trash"></i></button>` : ''}
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    ['v-search', 'v-type-filter', 'v-status-filter', 'v-event-filter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(id === 'v-search' ? 'input' : 'change', renderVouchersTable);
    });

    // Export Filtered Vouchers
    function getVoucherExportRows() {
        return getFilteredVouchers().map(v => ({
            'Voucher No': v.voucher_no,
            'FY': v.fy_code,
            'Date': ERP.formatDateGB(v.voucher_date),
            'Type': v.voucher_type.toUpperCase(),
            'Tier': v.voucher_type === 'payment' ? `Tier ${v.approval_tier}` : '—',
            'Party / Payee / Donor': v.party_name,
            'Account Head': coaMap[v.coa_id] ? `${coaMap[v.coa_id].code} - ${coaMap[v.coa_id].name}` : '',
            'Payment Mode': v.payment_mode,
            'UTR / Cheque No': v.instrument_no || '',
            'Amount (INR)': Number(v.amount || 0),
            'Event / Project': v.event_tag || '',
            'Linked Member ID': v.linked_member_id || '',
            'Status': formatStatusLabel(v.status),
            'Created By': v.created_by_name,
            'Verified By': v.checked_by_name || '',
            'Approved By': v.approved_by_name || '',
            'Physical Location': v.physical_location || '',
            'Narration': v.narration
        }));
    }

    document.getElementById('v-export-excel')?.addEventListener('click', () => {
        ERP.exportToExcel(getVoucherExportRows(), `Vouchers_${ERP.activeFy}`, `NHF_Vouchers_FY${ERP.activeFy}.xlsx`);
    });
    document.getElementById('v-export-csv')?.addEventListener('click', () => {
        ERP.exportToCsv(getVoucherExportRows(), `NHF_Vouchers_FY${ERP.activeFy}.csv`);
    });

    // =========================================================================
    // TAB 2: VOUCHER CREATION / EDITING FORM
    // =========================================================================
    const vfForm = document.getElementById('voucher-form');
    const vfType = document.getElementById('vf-type');
    const vfDate = document.getElementById('vf-date');
    const vfAmount = document.getElementById('vf-amount');
    const vfMode = document.getElementById('vf-mode');
    const vfBankGroup = document.getElementById('vf-bank-group');
    const vfDonorRow = document.getElementById('vf-donor-row');
    const vfDonorSelect = document.getElementById('vf-donor-select');

    if (vfDate) vfDate.value = ERP.getTodayISO();

    function syncVoucherFormFields() {
        const type = vfType.value;
        const mode = vfMode.value;
        const cfg = ERP.settings || {};

        // Update labels based on voucher type
        const coaLabel = document.getElementById('vf-coa-label');
        const partyLabel = document.getElementById('vf-party-label');
        if (type === 'payment') {
            if (coaLabel) coaLabel.textContent = 'Expense / Asset Ledger Head *';
            if (partyLabel) partyLabel.textContent = 'Payee / Vendor Name *';
        } else if (type === 'receipt') {
            if (coaLabel) coaLabel.textContent = 'Income / Donation / Fund Head *';
            if (partyLabel) partyLabel.textContent = 'Donor / Member / Payer Name *';
        } else {
            if (coaLabel) coaLabel.textContent = 'Destination Account (Dr) *';
            if (partyLabel) partyLabel.textContent = 'Transfer Description / Bank *';
        }

        // Show Bank dropdown when mode != Cash or on Contra
        vfBankGroup?.classList.toggle('hidden', mode === 'Cash' && type !== 'contra');

        // Show Donor & Member linking row on Receipt vouchers
        vfDonorRow?.classList.toggle('hidden', type !== 'receipt');
        const wrap80g = document.getElementById('vf-80g-wrap');
        if (wrap80g) {
            wrap80g.classList.toggle('hidden', !cfg.enable_80g_receipt);
            if (cfg.enable_80g_receipt && !document.getElementById('vf-edit-id').value) {
                document.getElementById('vf-is-80g').checked = true;
            }
        }

        updateVoucherTierPreview();
    }

    function updateVoucherTierPreview() {
        const box = document.getElementById('vf-tier-preview');
        const amt = parseFloat(vfAmount.value) || 0;
        if (!box) return;

        if (amt <= 0 || vfType.value === 'receipt') {
            if (vfType.value === 'receipt' && amt > 0) {
                box.className = 'erp-banner erp-banner-success';
                document.getElementById('vf-tier-label').textContent = 'Receipt / Donation Verification';
                document.getElementById('vf-tier-route-text').textContent = 'Treasurer or Chairman verifies funds receipt → auto-posts to Ledger & dispatches Receipt.';
                document.getElementById('vf-tier-res-badge').classList.add('hidden');
            } else {
                box.classList.add('hidden');
            }
            return;
        }

        const evalRes = ERP.evaluateVoucherTier(amt);
        box.className = `erp-banner ${evalRes.tier === 3 ? 'erp-banner-warn' : 'erp-banner-info'}`;
        document.getElementById('vf-tier-label').textContent = evalRes.label;
        const checkers = evalRes.checkerRoles.map(r => ERP.formatRoleLabel(r)).join(', ');
        const approvers = evalRes.approverRoles.map(r => ERP.formatRoleLabel(r)).join(', ');
        document.getElementById('vf-tier-route-text').textContent = `Checker: ${checkers}  →  Final Approver: ${approvers}`;
        document.getElementById('vf-tier-res-badge').classList.toggle('hidden', !evalRes.requireResolution);
    }

    vfType?.addEventListener('change', () => {
        populateCoaDropdown(vfType.value);
        syncVoucherFormFields();
    });
    vfMode?.addEventListener('change', syncVoucherFormFields);
    vfAmount?.addEventListener('input', updateVoucherTierPreview);

    vfDonorSelect?.addEventListener('change', () => {
        const d = donorMap[vfDonorSelect.value];
        if (!d) return;
        document.getElementById('vf-party').value = d.full_name || '';
        if (d.linked_member_id) {
            document.getElementById('vf-member-id').value = d.linked_member_id;
        }
    });

    function resetVoucherForm() {
        vfForm?.reset();
        document.getElementById('vf-edit-id').value = '';
        document.getElementById('voucher-form-title').innerHTML = '<i class="fa-solid fa-file-invoice-dollar text-emerald"></i> Create Voucher / Expense Requisition';
        document.getElementById('cancel-edit-voucher-btn')?.classList.add('hidden');
        document.getElementById('vf-bill-hint').textContent = 'Stored securely in private bucket (PDF/JPG/PNG).';
        vfDate.value = ERP.getTodayISO();
        populateCoaDropdown('payment');
        syncVoucherFormFields();
    }

    document.getElementById('cancel-edit-voucher-btn')?.addEventListener('click', () => {
        resetVoucherForm();
        switchTab('tab-vouchers');
    });

    async function saveVoucher(targetStatus) {
        if (!canManage || ERP.isActiveFyLocked()) {
            ERP.toast('You do not have permission to save vouchers in this Financial Year.', 'error');
            return;
        }

        const editId = document.getElementById('vf-edit-id').value;
        const vType = vfType.value;
        const vDate = vfDate.value;
        const amount = parseFloat(vfAmount.value);
        const coaId = document.getElementById('vf-coa').value;
        const mode = vfMode.value;
        const bankId = document.getElementById('vf-bank-account').value || null;
        const partyName = document.getElementById('vf-party').value.trim();
        const narration = document.getElementById('vf-narration').value.trim();

        if (!vDate || isNaN(amount) || amount <= 0 || !coaId || !partyName || !narration) {
            ERP.toast('Please fill all required fields with a valid amount greater than ₹0.', 'error');
            return;
        }

        // Check PAN reminder policy for high-value donations
        const cfg = ERP.settings || {};
        const selectedDonorId = vfDonorSelect.value || null;
        if (vType === 'receipt' && selectedDonorId && amount > Number(cfg.pan_required_above ?? 2000)) {
            const donor = donorMap[selectedDonorId];
            if (donor && !donor.pan_number && !confirm(`Donation exceeds ${ERP.formatINR(cfg.pan_required_above)} and donor "${donor.full_name}" has no PAN on file. Continue anyway?`)) {
                return;
            }
        }

        const submitBtn = document.getElementById('vf-submit-btn');
        const draftBtn = document.getElementById('vf-save-draft-btn');
        const origSubmitHtml = submitBtn.innerHTML;
        submitBtn.disabled = true;
        draftBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            // Optional bill/invoice upload to Private Vault
            const billFile = document.getElementById('vf-bill-file').files[0];
            let billFilePath = undefined;
            if (billFile) {
                const uploaded = await ERP.uploadPrivateFile('vouchers/bills', billFile);
                billFilePath = uploaded.path;
            }

            // Evaluate tier & snapshot live routing rules from Chairman's Governance Policy
            let tierInfo = {
                tier: 1,
                checkerRoles: ['treasurer', 'chairman'],
                approverRoles: ['treasurer', 'chairman']
            };
            if (vType === 'payment' || vType === 'contra') {
                tierInfo = ERP.evaluateVoucherTier(amount);
            }

            const payload = {
                fy_code: ERP.activeFy,
                voucher_type: vType,
                voucher_date: vDate,
                amount: amount,
                payment_mode: mode,
                coa_id: coaId,
                bank_account_id: mode === 'Cash' ? null : bankId,
                party_name: partyName,
                donor_id: vType === 'receipt' ? selectedDonorId : null,
                linked_member_id: vType === 'receipt' ? document.getElementById('vf-member-id').value.trim() : '',
                event_tag: document.getElementById('vf-event-tag').value.trim(),
                narration: narration,
                instrument_no: document.getElementById('vf-inst-no').value.trim(),
                instrument_date: document.getElementById('vf-inst-date').value || null,
                physical_location: document.getElementById('vf-physical-loc').value.trim(),
                resolution_ref: document.getElementById('vf-resolution').value.trim(),
                approval_tier: tierInfo.tier,
                required_checker_roles: tierInfo.checkerRoles,
                required_approver_roles: tierInfo.approverRoles,
                is_80g_eligible: vType === 'receipt' && !!document.getElementById('vf-is-80g')?.checked,
                status: targetStatus,
                updated_at: new Date().toISOString()
            };

            if (billFilePath !== undefined) {
                payload.bill_file_path = billFilePath;
            }

            let savedRecord;
            if (editId) {
                const { data, error } = await ERP.supabase
                    .from('vouchers')
                    .update(payload)
                    .eq('id', editId)
                    .select()
                    .single();
                if (error) throw error;
                savedRecord = data;
                await ERP.logActivity('Voucher Updated', `Updated ${savedRecord.voucher_no} (${ERP.formatINR(amount)}) — Status: ${targetStatus}`);
            } else {
                const prefix = vType === 'receipt' ? 'DR' : (vType === 'contra' ? 'CV' : 'PV');
                const voucherNo = await ERP.nextRefNo(prefix, ERP.activeFy);

                payload.voucher_no = voucherNo;
                payload.created_by_email = currentEmail;
                payload.created_by_name = ERP.getDisplayName();
                payload.created_by_role = currentRole;

                const { data, error } = await ERP.supabase
                    .from('vouchers')
                    .insert([payload])
                    .select()
                    .single();
                if (error) throw error;
                savedRecord = data;
                await ERP.logActivity('Voucher Created', `Created ${savedRecord.voucher_no} (${vType.toUpperCase()}, ${ERP.formatINR(amount)}) for ${partyName}.`);
            }

            ERP.toast(`${savedRecord.voucher_no} saved (${formatStatusLabel(savedRecord.status)})!`, 'success');
            resetVoucherForm();
            switchTab('tab-vouchers');
            await loadVouchers();

        } catch (err) {
            console.error('Save voucher error:', err);
            ERP.toast(err.message || 'Failed to save voucher.', 'error');
        } finally {
            submitBtn.disabled = false;
            draftBtn.disabled = false;
            submitBtn.innerHTML = origSubmitHtml;
        }
    }

    vfForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        saveVoucher('pending_checker');
    });

    document.getElementById('vf-save-draft-btn')?.addEventListener('click', () => {
        saveVoucher('draft');
    });

    // Edit & Delete Draft Clicks from Table
    document.getElementById('vouchers-tbody')?.addEventListener('click', async (e) => {
        const reviewBtn = e.target.closest('.review-v-btn');
        const editBtn = e.target.closest('.edit-v-btn');
        const delBtn = e.target.closest('.del-v-btn');

        if (reviewBtn) {
            const v = voucherList.find(x => x.id === reviewBtn.dataset.id);
            if (v) openVoucherModal(v);
            return;
        }

        if (editBtn) {
            const v = voucherList.find(x => x.id === editBtn.dataset.id);
            if (!v) return;

            document.getElementById('vf-edit-id').value = v.id;
            document.getElementById('voucher-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Voucher — ${ERP.escapeHtml(v.voucher_no)}`;
            document.getElementById('cancel-edit-voucher-btn')?.classList.remove('hidden');

            vfType.value = v.voucher_type;
            populateCoaDropdown(v.voucher_type, v.coa_id);
            vfDate.value = v.voucher_date;
            vfAmount.value = v.amount;
            vfMode.value = v.payment_mode;
            document.getElementById('vf-bank-account').value = v.bank_account_id || '';
            vfDonorSelect.value = v.donor_id || '';
            document.getElementById('vf-member-id').value = v.linked_member_id || '';
            document.getElementById('vf-is-80g').checked = !!v.is_80g_eligible;
            document.getElementById('vf-party').value = v.party_name || '';
            document.getElementById('vf-event-tag').value = v.event_tag || '';
            document.getElementById('vf-narration').value = v.narration || '';
            document.getElementById('vf-inst-no').value = v.instrument_no || '';
            document.getElementById('vf-inst-date').value = v.instrument_date || '';
            document.getElementById('vf-resolution').value = v.resolution_ref || '';
            document.getElementById('vf-physical-loc').value = v.physical_location || '';
            document.getElementById('vf-bill-hint').textContent = v.bill_file_path
                ? 'A supporting bill is already attached. Leave empty to keep it, or choose a new file to replace.'
                : 'Stored securely in private bucket (PDF/JPG/PNG).';

            syncVoucherFormFields();
            switchTab('tab-new-voucher');
            return;
        }

        if (delBtn) {
            const v = voucherList.find(x => x.id === delBtn.dataset.id);
            if (!v) return;
            if (!confirm(`Permanently delete unapproved draft ${v.voucher_no}?`)) return;

            try {
                const { error } = await ERP.supabase.from('vouchers').delete().eq('id', v.id);
                if (error) throw error;
                await ERP.logActivity('Voucher Draft Deleted', `Deleted unapproved draft ${v.voucher_no} (${v.party_name}).`);
                ERP.toast(`Deleted draft ${v.voucher_no}.`, 'success');
                await loadVouchers();
            } catch (err) {
                console.error('Delete draft error:', err);
                ERP.toast(err.message || 'Could not delete draft.', 'error');
            }
        }
    });

    // =========================================================================
    // VOUCHER DETAIL MODAL: WORKFLOW, DISBURSEMENT, ARCHIVE, REVERSAL & PRINT
    // =========================================================================
    const vdModal = document.getElementById('voucher-detail-modal');
    const closeVdModal = () => {
        vdModal?.classList.add('hidden');
        activeVoucher = null;
    };
    document.getElementById('close-vd-modal')?.addEventListener('click', closeVdModal);
    document.getElementById('vd-close-footer-btn')?.addEventListener('click', closeVdModal);

    function canCurrentUserActAs(rolesArr, v) {
        const cfg = ERP.settings || {};
        const isCreator = String(v.created_by_email || '').toLowerCase() === currentEmail;
        if (cfg.strict_no_self_approval && isCreator && !(ERP.isChairman() && cfg.chairman_solo_override)) {
            return false;
        }
        return ERP.isChairman() || (Array.isArray(rolesArr) && rolesArr.map(r => r.toLowerCase()).includes(currentRole));
    }

    function openVoucherModal(v) {
        activeVoucher = v;
        const coa = coaMap[v.coa_id];
        const bank = v.bank_account_id ? bankMap[v.bank_account_id] : null;
        const donor = v.donor_id ? donorMap[v.donor_id] : null;
        const locked = ERP.isActiveFyLocked();

        document.getElementById('vd-modal-title').textContent = `${v.voucher_no} — ${v.voucher_type.toUpperCase()}`;

        const emailBtn = document.getElementById('vd-email-receipt-btn');
        if (emailBtn) {
            const showEmail = v.voucher_type === 'receipt' && FINAL_STATUSES.includes(v.status) && donor && donor.email;
            emailBtn.classList.toggle('hidden', !showEmail);
        }

        const billLinkHtml = v.bill_file_path
            ? `<button type="button" class="btn btn-outline btn-sm" id="vd-open-bill-btn"><i class="fa-solid fa-paperclip"></i> View Attached Bill/Slip</button>`
            : '<span class="text-muted">None uploaded</span>';

        const signedLinkHtml = v.signed_voucher_path
            ? `<button type="button" class="btn btn-outline btn-sm" id="vd-open-signed-btn"><i class="fa-solid fa-file-signature"></i> View Signed Hard Copy</button>`
            : '<span class="text-muted">Not scanned yet</span>';

        document.getElementById('vd-summary-body').innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:16px; padding-bottom:12px; border-bottom:1px solid var(--erp-border);">
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                    <span class="ref-badge">${ERP.escapeHtml(v.voucher_no)}</span>
                    <span class="status-pill status-${ERP.escapeHtml(v.status)}">${ERP.escapeHtml(formatStatusLabel(v.status))}</span>
                    ${v.voucher_type === 'payment' ? `<span class="tier-badge tier-${v.approval_tier}">Tier ${v.approval_tier}</span>` : ''}
                    ${v.is_80g_eligible ? '<span class="status-pill status-approved">80G Eligible</span>' : ''}
                </div>
                <div style="font-size:1.45rem; font-weight:800;" class="${v.voucher_type === 'receipt' ? 'cr-col' : 'dr-col'}">
                    ${ERP.formatINR(v.amount)}
                </div>
            </div>

            <div class="erp-form-grid-2" style="font-size:0.9rem;">
                <div><strong>Voucher Date:</strong> ${ERP.formatDateGB(v.voucher_date)} (FY ${ERP.escapeHtml(v.fy_code)})</div>
                <div><strong>Party / Payee / Donor:</strong> ${ERP.escapeHtml(v.party_name)}</div>
                <div><strong>Ledger Account Head:</strong> ${coa ? `[${ERP.escapeHtml(coa.code)}] ${ERP.escapeHtml(coa.name)}` : '—'}</div>
                <div><strong>Payment Mode:</strong> ${ERP.escapeHtml(v.payment_mode)}${bank ? ` (${ERP.escapeHtml(bank.account_name)})` : ''}</div>
                <div><strong>UTR / Cheque No.:</strong> ${ERP.escapeHtml(v.instrument_no || '—')}${v.instrument_date ? ` (${ERP.formatDateGB(v.instrument_date)})` : ''}</div>
                <div><strong>Event / Project Tag:</strong> ${ERP.escapeHtml(v.event_tag || '—')}</div>
                <div><strong>Linked Member ID:</strong> ${ERP.escapeHtml(v.linked_member_id || '—')}</div>
                <div><strong>Board Resolution Ref:</strong> ${ERP.escapeHtml(v.resolution_ref || '—')}</div>
                <div><strong>Physical File Locator:</strong> ${ERP.escapeHtml(v.physical_location || 'Not filed yet')}</div>
                <div><strong>Supporting Bill:</strong> ${billLinkHtml}</div>
                <div><strong>Signed Hard Copy:</strong> ${signedLinkHtml}</div>
                ${donor ? `<div><strong>Donor Contact / PAN:</strong> ${ERP.escapeHtml(donor.email || donor.phone || '—')} ${donor.pan_number ? `(PAN: ${ERP.escapeHtml(donor.pan_number)})` : ''}</div>` : ''}
            </div>

            <div style="margin-top:14px; padding:12px 14px; background:#f8fafc; border:1px solid var(--erp-border); border-radius:8px; font-size:0.9rem;">
                <strong>Narration / Particulars:</strong><br>${ERP.escapeHtml(v.narration)}
            </div>

            <div style="margin-top:14px; display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:10px; font-size:0.82rem;">
                <div style="padding:10px; border:1px solid var(--erp-border); border-radius:8px;">
                    <div class="text-muted fw-700">1. MAKER (INITIATED)</div>
                    <div class="fw-700">${ERP.escapeHtml(v.created_by_name)}</div>
                    <div class="text-muted">${ERP.formatRoleLabel(v.created_by_role)} • ${ERP.formatDateGB(v.created_at)}</div>
                </div>
                <div style="padding:10px; border:1px solid var(--erp-border); border-radius:8px;">
                    <div class="text-muted fw-700">2. CHECKER (VERIFIED)</div>
                    <div class="fw-700">${ERP.escapeHtml(v.checked_by_name || 'Pending')}</div>
                    <div class="text-muted">${v.checked_at ? ERP.formatDateGB(v.checked_at) : `Needs: ${(v.required_checker_roles || []).map(r => ERP.formatRoleLabel(r)).join(', ')}`}</div>
                    ${v.checker_remarks ? `<div style="margin-top:4px; color:#0369a1;">"${ERP.escapeHtml(v.checker_remarks)}"</div>` : ''}
                </div>
                <div style="padding:10px; border:1px solid var(--erp-border); border-radius:8px;">
                    <div class="text-muted fw-700">3. FINAL APPROVER</div>
                    <div class="fw-700">${ERP.escapeHtml(v.approved_by_name || 'Pending')}</div>
                    <div class="text-muted">${v.approved_at ? ERP.formatDateGB(v.approved_at) : `Needs: ${(v.required_approver_roles || []).map(r => ERP.formatRoleLabel(r)).join(', ')}`}</div>
                    ${v.approver_remarks ? `<div style="margin-top:4px; color:#047857;">"${ERP.escapeHtml(v.approver_remarks)}"</div>` : ''}
                </div>
            </div>
        `;

        document.getElementById('vd-open-bill-btn')?.addEventListener('click', () => ERP.openPrivateFile(v.bill_file_path));
        document.getElementById('vd-open-signed-btn')?.addEventListener('click', () => ERP.openPrivateFile(v.signed_voucher_path));

        // 1. Workflow Box Visibility
        const wfBox = document.getElementById('vd-workflow-box');
        const verifyBtn = document.getElementById('vd-verify-btn');
        const approveBtn = document.getElementById('vd-approve-btn');
        const returnBtn = document.getElementById('vd-return-btn');

        const canCheckNow = !locked && v.status === 'pending_checker' && canCurrentUserActAs(v.required_checker_roles, v);
        const canApproveNow = !locked &&
            (v.status === 'pending_approver' || (v.status === 'pending_checker' && ERP.isChairman())) &&
            canCurrentUserActAs(v.required_approver_roles, v);
        const canReturnNow = !locked && ['pending_checker', 'pending_approver'].includes(v.status) &&
            (ERP.isChairman() || canCheckNow || canApproveNow);

        wfBox.classList.toggle('hidden', !(canCheckNow || canApproveNow || canReturnNow));
        verifyBtn.classList.toggle('hidden', !canCheckNow);
        approveBtn.classList.toggle('hidden', !canApproveNow);
        returnBtn.classList.toggle('hidden', !canReturnNow);
        document.getElementById('vd-remarks').value = '';
        document.getElementById('vd-resolution-input').value = v.resolution_ref || '';

        // 2. Disbursement Box (Approved Payment Vouchers)
        const disbBox = document.getElementById('vd-disburse-box');
        const showDisburse = !locked && v.voucher_type === 'payment' && v.status === 'approved' && (canVerify || ERP.isChairman());
        disbBox.classList.toggle('hidden', !showDisburse);
        document.getElementById('vd-disb-inst-no').value = v.instrument_no || '';
        document.getElementById('vd-disb-inst-date').value = v.instrument_date || ERP.getTodayISO();

        // 3. Physical Hard-Copy Archive Counter-Upload Box
        const archBox = document.getElementById('vd-archive-box');
        const showArchive = !locked && ['approved', 'disbursed', 'physically_archived'].includes(v.status) && (canVerify || ERP.isChairman());
        archBox.classList.toggle('hidden', !showArchive);
        document.getElementById('vd-archive-loc').value = v.physical_location || '';
        document.getElementById('vd-signed-file').value = '';

        // 4. Immutable Accounting Reversal Box
        const revBox = document.getElementById('vd-reversal-box');
        const showReversal = !locked && v.voucher_type !== 'reversal' && FINAL_STATUSES.includes(v.status) && canApproveLedger;
        revBox.classList.toggle('hidden', !showReversal);
        document.getElementById('vd-reversal-reason').value = '';

        vdModal.classList.remove('hidden');
    }

    async function runVoucherAction(actionType) {
        if (!activeVoucher) return;
        const remarks = document.getElementById('vd-remarks').value.trim();
        const resRef = document.getElementById('vd-resolution-input').value.trim() || null;

        if (actionType === 'return' && !remarks) {
            ERP.toast('Please enter a remark explaining what needs correction before returning.', 'warn');
            return;
        }

        const params = {
            p_voucher_id: activeVoucher.id,
            p_action: actionType,
            p_remarks: remarks,
            p_resolution_ref: resRef,
            p_instrument_no: actionType === 'disburse' ? (document.getElementById('vd-disb-inst-no').value.trim() || null) : null,
            p_instrument_date: actionType === 'disburse' ? (document.getElementById('vd-disb-inst-date').value || null) : null
        };

        try {
            const { data: updated, error } = await ERP.supabase.rpc('nhf_process_voucher_action', params);
            if (error) throw error;

            await ERP.logActivity(
                `Voucher ${actionType.toUpperCase()}`,
                `${updated.voucher_no} (${ERP.formatINR(updated.amount)}) moved to ${formatStatusLabel(updated.status)}.`
            );

            // Auto-email Donation Receipt when a Receipt voucher is Approved (if policy enabled)
            if (updated.voucher_type === 'receipt' && updated.status === 'approved' && ERP.settings?.auto_email_receipts && !updated.receipt_emailed) {
                await dispatchDonationReceiptEmail(updated, true);
            }

            ERP.toast(`Voucher ${updated.voucher_no} updated to ${formatStatusLabel(updated.status)}.`, 'success');
            await loadVouchers();
            const refreshed = voucherList.find(x => x.id === updated.id);
            if (refreshed) openVoucherModal(refreshed);
            else closeVdModal();
        } catch (err) {
            console.error('Voucher workflow action error:', err);
            ERP.toast(err.message || 'Action blocked by governance policy.', 'error', 5200);
        }
    }

    document.getElementById('vd-verify-btn')?.addEventListener('click', () => runVoucherAction('verify'));
    document.getElementById('vd-approve-btn')?.addEventListener('click', () => runVoucherAction('approve'));
    document.getElementById('vd-return-btn')?.addEventListener('click', () => runVoucherAction('return'));
    document.getElementById('vd-disburse-btn')?.addEventListener('click', () => runVoucherAction('disburse'));

    // Physical Hard-Copy Counter-Upload
    document.getElementById('vd-archive-btn')?.addEventListener('click', async () => {
        if (!activeVoucher) return;
        const loc = document.getElementById('vd-archive-loc').value.trim();
        const file = document.getElementById('vd-signed-file').files[0];

        if (!loc) {
            ERP.toast('Please enter the Physical File / Binder Location.', 'warn');
            return;
        }

        const btn = document.getElementById('vd-archive-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Archiving...';

        try {
            let signedPath = activeVoucher.signed_voucher_path || '';
            if (file) {
                const uploaded = await ERP.uploadPrivateFile('vouchers/signed', file);
                signedPath = uploaded.path;
            }

            const { data: updated, error } = await ERP.supabase
                .from('vouchers')
                .update({
                    physical_location: loc,
                    signed_voucher_path: signedPath,
                    status: 'physically_archived',
                    updated_at: new Date().toISOString()
                })
                .eq('id', activeVoucher.id)
                .select()
                .single();
            if (error) throw error;

            await ERP.logActivity('Voucher Physically Archived', `Archived wet-signed ${updated.voucher_no} at "${loc}".`);
            ERP.toast(`${updated.voucher_no} marked as Physically Archived!`, 'success');
            await loadVouchers();
            openVoucherModal(updated);
        } catch (err) {
            console.error('Archive error:', err);
            ERP.toast(err.message || 'Failed to archive signed copy.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // Accounting Reversal Entry
    document.getElementById('vd-reverse-btn')?.addEventListener('click', async () => {
        if (!activeVoucher) return;
        const reason = document.getElementById('vd-reversal-reason').value.trim();
        if (!reason) {
            ERP.toast('Please enter a mandatory reason for posting a reversal entry.', 'warn');
            return;
        }
        if (!confirm(`Post an immutable accounting REVERSAL for ${activeVoucher.voucher_no} (${ERP.formatINR(activeVoucher.amount)})?\n\nThis creates a counter-voucher in the General Ledger and marks the original voucher as REVERSED.`)) {
            return;
        }

        try {
            const { data: revVoucher, error } = await ERP.supabase.rpc('nhf_create_reversal_voucher', {
                p_original_voucher_id: activeVoucher.id,
                p_reason: reason
            });
            if (error) throw error;

            await ERP.logActivity('Accounting Reversal', `Posted reversal ${revVoucher.voucher_no} against ${activeVoucher.voucher_no}. Reason: ${reason}`);
            ERP.toast(`Reversal voucher ${revVoucher.voucher_no} posted to Ledger.`, 'success');
            closeVdModal();
            await loadVouchers();
        } catch (err) {
            console.error('Reversal error:', err);
            ERP.toast(err.message || 'Failed to post accounting reversal.', 'error');
        }
    });

    // =========================================================================
    // OFFICIAL A4 VOUCHER & 80G DONATION RECEIPT PRINTING + EMAILJS
    // =========================================================================
    async function dispatchDonationReceiptEmail(v, silent = false) {
        const donor = v.donor_id ? donorMap[v.donor_id] : null;
        if (!donor || !donor.email) {
            if (!silent) ERP.toast('No registered donor email found on this receipt.', 'warn');
            return;
        }

        const cfg = ERP.settings || {};
        const taxNote = (v.is_80g_eligible && cfg.enable_80g_receipt && cfg.org_80g_reg)
            ? `\n80G Tax Exemption Reg No.: ${cfg.org_80g_reg}\nOrganization PAN: ${cfg.org_pan || 'N/A'}\n`
            : '';

        const res = await ERP.sendEmailNotification({
            to_email: donor.email,
            to_name: donor.full_name,
            subject: `Official Donation Receipt — ${v.voucher_no} | New Horizons Foundation`,
            email_title: 'Official Contribution Receipt',
            reference_number: v.voucher_no,
            member_id: v.linked_member_id || 'Donor',
            status_label: 'CONFIRMED',
            expiry_date: ERP.formatDateGB(v.voucher_date),
            id_card_link: '',
            message_body:
                `Dear ${donor.full_name},\n\n` +
                `Thank you for your generous contribution to New Horizons Foundation!\n\n` +
                `Receipt Number: ${v.voucher_no}\n` +
                `Date: ${ERP.formatDateGB(v.voucher_date)}\n` +
                `Amount Received: ${ERP.formatINR(v.amount)}\n` +
                `Payment Mode: ${v.payment_mode}${v.instrument_no ? ` (Ref: ${v.instrument_no})` : ''}\n` +
                `Purpose / Fund: ${v.narration}\n` +
                (donor.pan_number ? `Donor PAN: ${donor.pan_number}\n` : '') +
                taxNote +
                `\nWith heartfelt gratitude,\nNew Horizons Foundation\nSantipur, Nadia, West Bengal\nwww.nhf.org.in`
        });

        if (res.sent) {
            await ERP.supabase.from('vouchers').update({ receipt_emailed: true }).eq('id', v.id);
            await ERP.logActivity('Donation Receipt Emailed', `Emailed official receipt ${v.voucher_no} to ${donor.email}.`);
            if (!silent) ERP.toast(`Official receipt emailed to ${donor.email}!`, 'success');
        } else if (!silent) {
            ERP.toast('Could not dispatch receipt email. Check EmailJS settings.', 'error');
        }
    }

    document.getElementById('vd-email-receipt-btn')?.addEventListener('click', () => {
        if (activeVoucher) dispatchDonationReceiptEmail(activeVoucher, false);
    });

    document.getElementById('vd-print-btn')?.addEventListener('click', async () => {
        if (!activeVoucher) return;
        const v = activeVoucher;
        const coa = coaMap[v.coa_id];
        const donor = v.donor_id ? donorMap[v.donor_id] : null;
        const cfg = ERP.settings || {};

        const isReceipt = v.voucher_type === 'receipt';
        const docTitle = isReceipt
            ? 'OFFICIAL DONATION / CONTRIBUTION RECEIPT'
            : v.voucher_type === 'contra'
                ? 'CONTRA TRANSFER VOUCHER'
                : v.voucher_type === 'reversal'
                    ? 'ACCOUNTING REVERSAL VOUCHER'
                    : 'OFFICIAL PAYMENT VOUCHER';

        const taxClauseHtml = (isReceipt && v.is_80g_eligible && cfg.enable_80g_receipt)
            ? `<div style="margin-top:12px; padding:10px; border:1px solid #10b981; background:#ecfdf5; font-size:8.5pt;">
                   <strong>Income Tax Exemption (Section 80G):</strong> Donations to New Horizons Foundation are eligible for deduction under Section 80G of the Income Tax Act, 1961.
                   ${cfg.org_80g_reg ? `<br><strong>80G Approval No.:</strong> ${ERP.escapeHtml(cfg.org_80g_reg)}` : ''}
                   ${cfg.org_pan ? ` &nbsp;|&nbsp; <strong>NGO PAN:</strong> ${ERP.escapeHtml(cfg.org_pan)}` : ''}
               </div>`
            : '';

        const bodyHtml = `
            <table>
                <tbody>
                    <tr>
                        <th style="width:24%;">Date</th>
                        <td style="width:26%;">${ERP.formatDateGB(v.voucher_date)}</td>
                        <th style="width:24%;">Financial Year</th>
                        <td style="width:26%;">FY ${ERP.escapeHtml(v.fy_code)}</td>
                    </tr>
                    <tr>
                        <th>${isReceipt ? 'Received With Thanks From' : 'Paid To (Payee / Vendor)'}</th>
                        <td colspan="3"><strong>${ERP.escapeHtml(v.party_name)}</strong>${donor && donor.address ? `<br>${ERP.escapeHtml(donor.address)}` : ''}</td>
                    </tr>
                    ${donor && (donor.pan_number || donor.phone || donor.email) ? `
                    <tr>
                        <th>Donor PAN / ID</th>
                        <td>${ERP.escapeHtml(donor.pan_number || v.linked_member_id || '—')}</td>
                        <th>Contact</th>
                        <td>${ERP.escapeHtml([donor.phone, donor.email].filter(Boolean).join(' / ') || '—')}</td>
                    </tr>` : ''}
                    <tr>
                        <th>Ledger Head</th>
                        <td>${coa ? `[${ERP.escapeHtml(coa.code)}] ${ERP.escapeHtml(coa.name)}` : '—'}</td>
                        <th>Mode &amp; Ref No.</th>
                        <td>${ERP.escapeHtml(v.payment_mode)}${v.instrument_no ? ` — ${ERP.escapeHtml(v.instrument_no)}` : ''}</td>
                    </tr>
                    <tr>
                        <th>Event / Fund Tag</th>
                        <td>${ERP.escapeHtml(v.event_tag || 'General Fund')}</td>
                        <th>Resolution Ref / Status</th>
                        <td>${ERP.escapeHtml(v.resolution_ref || '—')} / <strong>${ERP.escapeHtml(formatStatusLabel(v.status).toUpperCase())}</strong></td>
                    </tr>
                </tbody>
            </table>

            <table>
                <thead>
                    <tr>
                        <th>Particulars / Purpose Narration</th>
                        <th class="num" style="width:28%;">Amount (INR)</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td style="padding:14px 10px;">${ERP.escapeHtml(v.narration)}</td>
                        <td class="num" style="font-size:13pt; font-weight:800;">${ERP.formatINR(v.amount)}</td>
                    </tr>
                </tbody>
            </table>

            ${taxClauseHtml}

            <table style="margin-top:14px;">
                <tbody>
                    <tr>
                        <th>Prepared By (Maker)</th>
                        <td>${ERP.escapeHtml(v.created_by_name)} (${ERP.formatRoleLabel(v.created_by_role)})</td>
                        <th>Verified By (Checker)</th>
                        <td>${ERP.escapeHtml(v.checked_by_name || 'Pending')}</td>
                    </tr>
                    <tr>
                        <th>Approved By</th>
                        <td>${ERP.escapeHtml(v.approved_by_name || 'Pending')}</td>
                        <th>Approval Tier</th>
                        <td>${v.voucher_type === 'payment' ? `Tier ${v.approval_tier}` : 'Standard'}</td>
                    </tr>
                </tbody>
            </table>
        `;

        const signatures = isReceipt
            ? ['Received By (Treasurer)', 'Authorized Signatory (Chairman / Secretary)']
            : ['Prepared By', 'Verified By (Treasurer)', 'Approved By (Chairman)', 'Receiver / Payee Signature'];

        await ERP.openOfficialPrintWindow({
            title: docTitle,
            docCode: v.voucher_no,
            subtitle: `FY ${v.fy_code} • ${v.event_tag || 'New Horizons Foundation Official Record'}`,
            bodyHtml,
            qrText: `NHF|${v.voucher_no}|${v.amount}|${v.voucher_date}|${v.status}`,
            physicalLoc: v.physical_location,
            signatures
        });
    });

    // =========================================================================
    // TAB 3: DONOR DIRECTORY CRUD
    // =========================================================================
    const donorForm = document.getElementById('donor-form');

    function resetDonorForm() {
        donorForm?.reset();
        document.getElementById('df-edit-id').value = '';
        document.getElementById('donor-form-title').innerHTML = '<i class="fa-solid fa-user-plus text-primary"></i> Register / Edit Donor';
        document.getElementById('cancel-donor-edit-btn')?.classList.add('hidden');
    }

    document.getElementById('cancel-donor-edit-btn')?.addEventListener('click', resetDonorForm);

    function renderDonorsTable() {
        const tbody = document.getElementById('donors-tbody');
        if (!tbody) return;
        const q = (document.getElementById('donor-search')?.value || '').trim().toLowerCase();

        // Compute FY donation totals per donor
        const fyTotals = {};
        voucherList.forEach(v => {
            if (v.voucher_type === 'receipt' && FINAL_STATUSES.includes(v.status) && v.donor_id) {
                fyTotals[v.donor_id] = (fyTotals[v.donor_id] || 0) + Number(v.amount || 0);
            }
        });

        const filtered = donorList.filter(d => {
            if (!q) return true;
            return [d.full_name, d.phone, d.email, d.pan_number, d.linked_member_id, d.donor_type]
                .join(' ').toLowerCase().includes(q);
        });

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6"><div class="empty-state"><i class="fa-solid fa-hand-holding-heart"></i>No donors registered yet.</div></td></tr>';
            return;
        }

        tbody.innerHTML = filtered.map(d => `
            <tr>
                <td>
                    <div class="fw-700">${ERP.escapeHtml(d.full_name)}</div>
                    ${d.address ? `<small class="text-muted">${ERP.escapeHtml(d.address)}</small>` : ''}
                </td>
                <td><span class="ref-badge">${ERP.escapeHtml(d.donor_type)}</span></td>
                <td>
                    <div>${ERP.escapeHtml(d.phone || '—')}</div>
                    <small class="text-muted">${ERP.escapeHtml(d.email || '')}</small>
                </td>
                <td>
                    <div>${d.pan_number ? `PAN: <strong>${ERP.escapeHtml(d.pan_number)}</strong>` : '<span class="text-muted">No PAN</span>'}</div>
                    ${d.linked_member_id ? `<small class="text-primary">ID: ${ERP.escapeHtml(d.linked_member_id)}</small>` : ''}
                </td>
                <td class="num-col cr-col">${ERP.formatINR(fyTotals[d.id] || 0)}</td>
                <td>
                    <div class="action-group">
                        ${canManage && !ERP.isActiveFyLocked() ? `<button type="button" class="btn btn-emerald btn-sm quick-receipt-btn" data-id="${d.id}" title="Create Receipt for this Donor"><i class="fa-solid fa-plus"></i> Receipt</button>` : ''}
                        ${canManage ? `<button type="button" class="btn btn-outline btn-sm edit-donor-btn" data-id="${d.id}" title="Edit Donor"><i class="fa-solid fa-pen"></i></button>` : ''}
                        ${ERP.isChairman() ? `<button type="button" class="btn btn-danger btn-sm del-donor-btn" data-id="${d.id}" title="Delete Donor"><i class="fa-solid fa-trash"></i></button>` : ''}
                    </div>
                </td>
            </tr>`).join('');
    }

    document.getElementById('donor-search')?.addEventListener('input', renderDonorsTable);

    donorForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!canManage) return;

        const editId = document.getElementById('df-edit-id').value;
        const payload = {
            full_name: document.getElementById('df-name').value.trim(),
            donor_type: document.getElementById('df-type').value,
            phone: document.getElementById('df-phone').value.trim(),
            email: document.getElementById('df-email').value.trim(),
            pan_number: document.getElementById('df-pan').value.trim().toUpperCase(),
            linked_member_id: document.getElementById('df-member-id').value.trim(),
            address: document.getElementById('df-address').value.trim(),
            notes: document.getElementById('df-notes').value.trim()
        };

        const btn = document.getElementById('save-donor-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            if (editId) {
                const { error } = await ERP.supabase.from('donors').update(payload).eq('id', editId);
                if (error) throw error;
                await ERP.logActivity('Donor Updated', `Updated donor profile: ${payload.full_name}`);
            } else {
                payload.created_by = ERP.getDisplayName();
                const { error } = await ERP.supabase.from('donors').insert([payload]);
                if (error) throw error;
                await ERP.logActivity('Donor Registered', `Registered new donor: ${payload.full_name} (${payload.donor_type})`);
            }

            ERP.toast('Donor record saved!', 'success');
            resetDonorForm();
            await loadReferenceData();
            renderDonorsTable();
        } catch (err) {
            console.error('Donor save error:', err);
            ERP.toast(err.message || 'Error saving donor record.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('donors-tbody')?.addEventListener('click', async (e) => {
        const quickBtn = e.target.closest('.quick-receipt-btn');
        const editBtn = e.target.closest('.edit-donor-btn');
        const delBtn = e.target.closest('.del-donor-btn');

        if (quickBtn) {
            const d = donorMap[quickBtn.dataset.id];
            if (!d) return;
            resetVoucherForm();
            vfType.value = 'receipt';
            populateCoaDropdown('receipt');
            vfDonorSelect.value = d.id;
            document.getElementById('vf-party').value = d.full_name;
            document.getElementById('vf-member-id').value = d.linked_member_id || '';
            syncVoucherFormFields();
            switchTab('tab-new-voucher');
            vfAmount.focus();
            return;
        }

        if (editBtn) {
            const d = donorMap[editBtn.dataset.id];
            if (!d) return;
            document.getElementById('df-edit-id').value = d.id;
            document.getElementById('donor-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Donor — ${ERP.escapeHtml(d.full_name)}`;
            document.getElementById('cancel-donor-edit-btn')?.classList.remove('hidden');
            document.getElementById('df-name').value = d.full_name || '';
            document.getElementById('df-type').value = d.donor_type || 'Individual';
            document.getElementById('df-phone').value = d.phone || '';
            document.getElementById('df-email').value = d.email || '';
            document.getElementById('df-pan').value = d.pan_number || '';
            document.getElementById('df-member-id').value = d.linked_member_id || '';
            document.getElementById('df-address').value = d.address || '';
            document.getElementById('df-notes').value = d.notes || '';
            donorForm.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (delBtn) {
            const d = donorMap[delBtn.dataset.id];
            if (!d) return;
            if (!confirm(`Delete donor "${d.full_name}"? (Fails safely if linked to existing receipts.)`)) return;
            try {
                const { error } = await ERP.supabase.from('donors').delete().eq('id', d.id);
                if (error) throw error;
                await ERP.logActivity('Donor Deleted', `Deleted donor profile: ${d.full_name}`);
                ERP.toast('Donor deleted.', 'success');
                await loadReferenceData();
                renderDonorsTable();
            } catch (err) {
                ERP.toast('Cannot delete donor linked to existing donation receipts.', 'error');
            }
        }
    });

    document.getElementById('donor-export-excel')?.addEventListener('click', () => {
        const rows = donorList.map(d => ({
            'Full Name': d.full_name,
            'Type': d.donor_type,
            'Phone': d.phone || '',
            'Email': d.email || '',
            'PAN': d.pan_number || '',
            'Linked Member ID': d.linked_member_id || '',
            'Address': d.address || '',
            'Notes': d.notes || ''
        }));
        ERP.exportToExcel(rows, 'Donors', `NHF_Donors_${ERP.getTodayISO()}.xlsx`);
    });

    // =========================================================================
    // INITIAL LOAD
    // =========================================================================
    await reloadAllTreasurerData();
    syncVoucherFormFields();
});