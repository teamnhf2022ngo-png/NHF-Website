/* ============================================================================
   NHF DATA SHEETS & FIELD REGISTERS ENGINE (office/datasheets.js)
   Handles: Beneficiary Distribution, Blood Donation Camp Rosters, Volunteer
   Attendance, Custom Column Builder, Bulk Excel/CSV Import & Export, Cost per
   Beneficiary Cross-Audit, Emergency Blood Donor Finder (90-Day Eligibility),
   Signed Field Sheet Archiving & Printable Blank/Filled A4 Sign-Off Sheets
   ============================================================================ */

document.addEventListener('DOMContentLoaded', async () => {
    const ERP = window.NHFOffice;
    if (!ERP) return;

    const ok = await ERP.init({
        moduleKey: 'datasheets',
        requiredLevel: 'view',
        pageTitle: 'Data Sheets & Field Registers',
        pageSubtitle: 'Beneficiary lists, emergency blood donors, volunteer logs, Excel import & printable field sign-off sheets',
        pageIcon: 'fa-solid fa-table-cells',
        onFyChange: () => reloadAllDataSheets()
    });
    if (!ok) return;

    // =========================================================================
    // CONSTANTS, STATE & PERMISSIONS
    // =========================================================================
    const permLevel = ERP.getPermLevel('datasheets');
    const canManage = ERP.hasPerm('datasheets', 'manage');
    const canVerify = ERP.hasPerm('datasheets', 'verify');
    const canDeleteSheet = ERP.isChairman() || ERP.hasPerm('datasheets', 'approve');
    const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

    const TYPE_LABELS = {
        beneficiary: 'Beneficiary Distribution',
        blood_donor: 'Blood Donation Roster',
        volunteer: 'Volunteer Attendance',
        custom: 'Custom Data Sheet'
    };

    const TYPE_PREFIXES = {
        beneficiary: 'BEN',
        blood_donor: 'BDC',
        volunteer: 'VOL',
        custom: 'DS'
    };

    const PRESET_SCHEMAS = {
        beneficiary: [
            { key: 'full_name',   label: 'Beneficiary Name',       type: 'text',   required: true },
            { key: 'age_gender',  label: 'Age / Gender',           type: 'text',   required: false },
            { key: 'phone',       label: 'Mobile Number',          type: 'tel',    required: false },
            { key: 'address',     label: 'Address / Area',         type: 'text',   required: false },
            { key: 'id_proof',    label: 'ID Proof / Card No.',    type: 'text',   required: false },
            { key: 'item_given',  label: 'Item / Relief Provided', type: 'text',   required: true },
            { key: 'quantity',    label: 'Qty / Amount',           type: 'text',   required: false },
            { key: 'remarks',     label: 'Remarks',                type: 'text',   required: false }
        ],
        blood_donor: [
            { key: 'full_name',         label: 'Donor Name',         type: 'text',        required: true },
            { key: 'blood_group',       label: 'Blood Group',        type: 'blood_group', required: true },
            { key: 'phone',             label: 'Mobile Number',      type: 'tel',         required: true },
            { key: 'age_gender',        label: 'Age / Gender',       type: 'text',        required: false },
            { key: 'address',           label: 'Address / Area',     type: 'text',        required: false },
            { key: 'units',             label: 'Units Donated',      type: 'number',      required: false },
            { key: 'last_donated_date', label: 'Donation Date',      type: 'date',        required: false },
            { key: 'remarks',           label: 'Medical / Remarks',  type: 'text',        required: false }
        ],
        volunteer: [
            { key: 'full_name',   label: 'Volunteer Name',         type: 'text',   required: true },
            { key: 'member_id',   label: 'NHF Member ID',          type: 'text',   required: false },
            { key: 'phone',       label: 'Mobile Number',          type: 'tel',    required: false },
            { key: 'duty',        label: 'Duty / Responsibility',  type: 'text',   required: false },
            { key: 'hours',       label: 'Hours Served',           type: 'number', required: false },
            { key: 'remarks',     label: 'Remarks',                type: 'text',   required: false }
        ],
        custom: [
            { key: 'name_title',  label: 'Name / Particulars',     type: 'text',   required: true },
            { key: 'contact',     label: 'Phone / Reference',      type: 'text',   required: false },
            { key: 'details',     label: 'Details / Description',  type: 'text',   required: false },
            { key: 'value_qty',   label: 'Value / Quantity',       type: 'text',   required: false },
            { key: 'remarks',     label: 'Remarks',                type: 'text',   required: false }
        ]
    };

    let fySheets = [];
    let sheetRowCountMap = {};
    let fyPaymentVouchers = [];
    let activeSheet = null;
    let activeRows = [];
    let emergencyBloodDonors = [];

    // Bulk Import State
    let impRawRows = [];
    let impHeaders = [];
    let impParsedRecords = [];

    const permBadge = document.getElementById('ds-perm-badge');
    if (permBadge) permBadge.textContent = `Access: ${permLevel.toUpperCase()}`;

    const newSheetTabBtn = document.getElementById('tab-btn-new-sheet');
    if (newSheetTabBtn) newSheetTabBtn.classList.toggle('hidden', !canManage);

    const sfDateEl = document.getElementById('sf-date');
    if (sfDateEl) sfDateEl.value = ERP.getTodayISO();

    // =========================================================================
    // TAB & MODAL CONTROLS
    // =========================================================================
    function switchTab(tabId) {
        if (tabId === 'tab-new-sheet' && !canManage) {
            ERP.toast('View-only access cannot create new data sheets.', 'warn');
            return;
        }
        document.querySelectorAll('.erp-tab-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.tab === tabId);
        });
        document.querySelectorAll('.ds-tab-panel').forEach(p => {
            p.classList.toggle('hidden', p.id !== tabId);
        });
    }

    document.querySelectorAll('.erp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('[data-close-modal]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.getElementById(btn.dataset.closeModal)?.classList.add('hidden');
        });
    });

    // =========================================================================
    // DATA LOADING
    // =========================================================================
    async function reloadAllDataSheets() {
        const listTbody = document.getElementById('ds-list-tbody');
        if (listTbody) {
            listTbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted"><i class="fa-solid fa-spinner fa-spin"></i> Loading data sheets...</td></tr>';
        }

        try {
            const [
                { data: sheetsData, error: sErr },
                { data: vData, error: vErr },
                { data: allBloodSheets, error: bsErr }
            ] = await Promise.all([
                ERP.supabase.from('data_sheets').select('*').eq('fy_code', ERP.activeFy).order('event_date', { ascending: false }).order('created_at', { ascending: false }),
                ERP.supabase.from('vouchers').select('amount, event_tag').eq('fy_code', ERP.activeFy).eq('voucher_type', 'payment').in('status', ['approved', 'disbursed', 'physically_archived']),
                ERP.supabase.from('data_sheets').select('id, title, event_date, location').eq('sheet_type', 'blood_donor').order('event_date', { ascending: false })
            ]);

            if (sErr) throw sErr;
            if (bsErr) throw bsErr;

            fySheets = sheetsData || [];
            fyPaymentVouchers = vErr ? [] : (vData || []);

            // Fetch row counts for all FY sheets
            sheetRowCountMap = {};
            if (fySheets.length > 0) {
                const fyIds = fySheets.map(s => s.id);
                const { data: rowMeta } = await ERP.supabase
                    .from('data_sheet_rows')
                    .select('sheet_id')
                    .in('sheet_id', fyIds);
                (rowMeta || []).forEach(r => {
                    sheetRowCountMap[r.sheet_id] = (sheetRowCountMap[r.sheet_id] || 0) + 1;
                });
            }

            // Build Cross-FY Emergency Blood Donor Database
            await loadEmergencyBloodDonors(allBloodSheets || []);

            updateKPIs();
            renderSheetsList();

            // If a sheet is currently open in editor, refresh it or return to list if FY changed
            if (activeSheet) {
                const stillExists = fySheets.find(s => s.id === activeSheet.id);
                if (stillExists) {
                    await openSheetWorkspace(stillExists);
                } else {
                    closeSheetWorkspace();
                }
            }
        } catch (err) {
            console.error('Data Sheets load error:', err);
            ERP.toast('Failed to load Data Sheets.', 'error');
            if (listTbody) {
                listTbody.innerHTML = '<tr><td colspan="7" class="text-center text-danger">Error loading data sheets.</td></tr>';
            }
        }
    }

    async function loadEmergencyBloodDonors(bloodSheets) {
        emergencyBloodDonors = [];
        if (!bloodSheets || bloodSheets.length === 0) {
            renderBloodFinder();
            return;
        }

        const sheetMetaMap = {};
        bloodSheets.forEach(s => { sheetMetaMap[s.id] = s; });

        const { data: donorRows, error } = await ERP.supabase
            .from('data_sheet_rows')
            .select('sheet_id, row_data, created_at')
            .in('sheet_id', bloodSheets.map(s => s.id));

        if (error) {
            console.error('Blood donors aggregation error:', error);
            renderBloodFinder();
            return;
        }

        const dedupMap = new Map();
        const todayMs = new Date(ERP.getTodayISO() + 'T00:00:00').getTime();

        (donorRows || []).forEach(r => {
            const d = r.row_data || {};
            const meta = sheetMetaMap[r.sheet_id] || {};
            const name = String(d.full_name || d.donor_name || d.name || '').trim();
            const bg = String(d.blood_group || '').trim().toUpperCase();
            const phone = String(d.phone || d.mobile || '').trim();
            if (!name && !phone) return;

            const donatedDate = String(d.last_donated_date || meta.event_date || '').slice(0, 10);
            const dedupKey = phone
                ? `${phone.replace(/\D/g, '').slice(-10)}_${bg}`
                : `${name.toLowerCase()}_${bg}`;

            const existing = dedupMap.get(dedupKey);
            if (!existing || (donatedDate && (!existing.lastDate || donatedDate > existing.lastDate))) {
                let daysSince = null;
                if (donatedDate) {
                    const dtMs = new Date(donatedDate + 'T00:00:00').getTime();
                    if (!isNaN(dtMs)) {
                        daysSince = Math.floor((todayMs - dtMs) / (1000 * 60 * 60 * 24));
                    }
                }
                const eligible = daysSince === null || daysSince >= 90;

                dedupMap.set(dedupKey, {
                    name: name || 'Unnamed Donor',
                    bloodGroup: bg || 'Unknown',
                    phone: phone || '—',
                    address: String(d.address || meta.location || '').trim(),
                    lastDate: donatedDate,
                    campTitle: meta.title || 'Blood Donation Camp',
                    daysSince,
                    eligible,
                    daysRemaining: daysSince !== null && daysSince < 90 ? (90 - daysSince) : 0
                });
            }
        });

        emergencyBloodDonors = Array.from(dedupMap.values()).sort((a, b) => {
            if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
            return a.name.localeCompare(b.name);
        });

        renderBloodFinder();
    }

    // =========================================================================
    // KPI UPDATES
    // =========================================================================
    function updateKPIs() {
        const totalRows = Object.values(sheetRowCountMap).reduce((s, n) => s + n, 0);
        const benSheets = fySheets.filter(s => s.sheet_type === 'beneficiary');
        const totalBeneficiaries = benSheets.reduce((s, sh) => s + (sheetRowCountMap[sh.id] || 0), 0);
        const verifiedCount = fySheets.filter(s => !!s.verified_by).length;
        const scannedCount = fySheets.filter(s => !!s.signed_sheet_path).length;
        const eligibleDonors = emergencyBloodDonors.filter(d => d.eligible).length;

        document.getElementById('kpi-ds-total').textContent = String(fySheets.length);
        document.getElementById('kpi-ds-rows').textContent = `${totalRows} total row(s) logged`;

        document.getElementById('kpi-ds-beneficiaries').textContent = String(totalBeneficiaries);
        document.getElementById('kpi-ds-ben-sheets').textContent = `Across ${benSheets.length} distribution drive(s)`;

        document.getElementById('kpi-ds-donors').textContent = String(emergencyBloodDonors.length);
        document.getElementById('kpi-ds-donors-eligible').textContent = `${eligibleDonors} eligible to donate now`;

        document.getElementById('kpi-ds-verified').textContent = String(verifiedCount);
        document.getElementById('kpi-ds-scanned').textContent = `${scannedCount} signed field scan(s) attached`;
    }

    // =========================================================================
    // TAB 1A: DATA SHEETS MASTER LIST
    // =========================================================================
    function getFilteredSheets() {
        const q = (document.getElementById('ds-search')?.value || '').trim().toLowerCase();
        const typeVal = document.getElementById('ds-type-filter')?.value || 'all';
        const verVal = document.getElementById('ds-verify-filter')?.value || 'all';

        return fySheets.filter(s => {
            if (typeVal !== 'all' && s.sheet_type !== typeVal) return false;
            if (verVal === 'verified' && !s.verified_by) return false;
            if (verVal === 'unverified' && !!s.verified_by) return false;
            if (q) {
                const hay = [s.sheet_code, s.title, s.event_tag, s.location, s.physical_location].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderSheetsList() {
        const tbody = document.getElementById('ds-list-tbody');
        if (!tbody) return;
        const rows = getFilteredSheets();

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><i class="fa-solid fa-table-cells"></i>No data sheets created for FY ${ERP.escapeHtml(ERP.activeFy)} yet. Click <strong>Create New Data Sheet</strong> to begin.</div></td></tr>`;
            return;
        }

        tbody.innerHTML = rows.map(s => {
            const count = sheetRowCountMap[s.id] || 0;
            const typeClass = s.sheet_type === 'beneficiary'
                ? 'status-approved'
                : s.sheet_type === 'blood_donor'
                    ? 'status-overdue'
                    : s.sheet_type === 'volunteer'
                        ? 'status-pending_checker'
                        : 'status-physically_archived';

            return `
                <tr>
                    <td><span class="ref-badge">${ERP.escapeHtml(s.sheet_code)}</span></td>
                    <td>
                        <div class="fw-700">${ERP.escapeHtml(s.title)}</div>
                        ${s.event_tag ? `<small class="text-muted"><i class="fa-solid fa-tag"></i> ${ERP.escapeHtml(s.event_tag)}</small>` : ''}
                    </td>
                    <td><span class="status-pill ${typeClass}">${ERP.escapeHtml(TYPE_LABELS[s.sheet_type] || s.sheet_type)}</span></td>
                    <td>
                        <div>${ERP.formatDateGB(s.event_date)}</div>
                        <small class="text-muted">${ERP.escapeHtml(s.location || '—')}</small>
                    </td>
                    <td class="num-col fw-700">${count}</td>
                    <td>
                        <div>
                            <span class="status-pill ${s.verified_by ? 'status-approved' : 'status-returned'}">
                                ${s.verified_by ? '<i class="fa-solid fa-check"></i> Verified' : 'Pending'}
                            </span>
                        </div>
                        ${s.signed_sheet_path ? '<small class="text-primary"><i class="fa-solid fa-paperclip"></i> Signed Scan</small>' : ''}
                    </td>
                    <td>
                        <div class="action-group">
                            <button type="button" class="btn btn-primary btn-sm open-sheet-btn" data-id="${s.id}">
                                <i class="fa-solid fa-folder-open"></i> Open
                            </button>
                            ${canManage ? `<button type="button" class="btn btn-outline btn-sm edit-sheet-btn" data-id="${s.id}" title="Edit Sheet Settings / Columns"><i class="fa-solid fa-pen"></i></button>` : ''}
                            ${canDeleteSheet ? `<button type="button" class="btn btn-danger btn-sm del-sheet-btn" data-id="${s.id}" title="Delete Sheet"><i class="fa-solid fa-trash"></i></button>` : ''}
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    ['ds-search', 'ds-type-filter', 'ds-verify-filter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(id === 'ds-search' ? 'input' : 'change', renderSheetsList);
    });

    document.getElementById('ds-export-index-btn')?.addEventListener('click', () => {
        const rows = getFilteredSheets().map(s => ({
            'Sheet Code': s.sheet_code,
            Title: s.title,
            Type: TYPE_LABELS[s.sheet_type] || s.sheet_type,
            'Event Tag': s.event_tag || '',
            Date: ERP.formatDateGB(s.event_date),
            Location: s.location || '',
            'Entries Count': sheetRowCountMap[s.id] || 0,
            Verified: s.verified_by ? `Yes (${s.verified_by})` : 'Pending',
            'Physical Location': s.physical_location || '',
            'Signed Scan Archived': s.signed_sheet_path ? 'Yes' : 'No'
        }));
        ERP.exportToExcel(rows, 'DataSheets_Index', `NHF_DataSheets_Index_FY${ERP.activeFy}.xlsx`);
    });

    document.getElementById('ds-list-tbody')?.addEventListener('click', async (e) => {
        const openBtn = e.target.closest('.open-sheet-btn');
        const editBtn = e.target.closest('.edit-sheet-btn');
        const delBtn  = e.target.closest('.del-sheet-btn');

        if (openBtn) {
            const sheet = fySheets.find(s => s.id === openBtn.dataset.id);
            if (sheet) await openSheetWorkspace(sheet);
            return;
        }

        if (editBtn) {
            const sheet = fySheets.find(s => s.id === editBtn.dataset.id);
            if (sheet) loadSheetIntoBuilder(sheet);
            return;
        }

        if (delBtn) {
            const sheet = fySheets.find(s => s.id === delBtn.dataset.id);
            if (!sheet) return;
            const count = sheetRowCountMap[sheet.id] || 0;
            if (!confirm(`Permanently delete data sheet ${sheet.sheet_code} ("${sheet.title}") and all ${count} row(s) inside it?`)) return;

            try {
                const { error } = await ERP.supabase.from('data_sheets').delete().eq('id', sheet.id);
                if (error) throw error;
                await ERP.logActivity('Data Sheet Deleted', `Deleted ${sheet.sheet_code} (${sheet.title}, ${count} rows).`);
                ERP.toast(`Deleted ${sheet.sheet_code}.`, 'success');
                await reloadAllDataSheets();
            } catch (err) {
                ERP.toast(err.message || 'Could not delete data sheet.', 'error');
            }
        }
    });

    // =========================================================================
    // TAB 1B: ACTIVE SHEET WORKSPACE (ROWS, COST AUDIT, ARCHIVE, VERIFY)
    // =========================================================================
    function getSheetColumns(sheet) {
        if (sheet && Array.isArray(sheet.columns_schema) && sheet.columns_schema.length > 0) {
            return sheet.columns_schema;
        }
        return PRESET_SCHEMAS[sheet?.sheet_type] || PRESET_SCHEMAS.custom;
    }

    function closeSheetWorkspace() {
        activeSheet = null;
        activeRows = [];
        document.getElementById('ds-editor-view')?.classList.add('hidden');
        document.getElementById('ds-list-view')?.classList.remove('hidden');
    }

    document.getElementById('ds-back-to-list-btn')?.addEventListener('click', closeSheetWorkspace);

    async function openSheetWorkspace(sheet) {
        activeSheet = sheet;
        document.getElementById('ds-list-view')?.classList.add('hidden');
        document.getElementById('ds-editor-view')?.classList.remove('hidden');
        document.getElementById('ed-row-search').value = '';

        // Header Meta
        document.getElementById('ed-sheet-code').textContent = sheet.sheet_code;
        document.getElementById('ed-sheet-type-pill').textContent = TYPE_LABELS[sheet.sheet_type] || sheet.sheet_type;
        document.getElementById('ed-sheet-title').textContent = sheet.title;
        document.getElementById('ed-sheet-meta').textContent =
            `Date: ${ERP.formatDateGB(sheet.event_date)} • Location: ${sheet.location || '—'}${sheet.event_tag ? ` • Event Tag: ${sheet.event_tag}` : ''} • Created by: ${sheet.created_by || '—'}`;
        document.getElementById('ed-physical-loc').textContent = sheet.physical_location || 'Not filed yet';

        const verifyPill = document.getElementById('ed-verify-pill');
        if (sheet.verified_by) {
            verifyPill.className = 'status-pill status-approved';
            verifyPill.innerHTML = `<i class="fa-solid fa-check-double"></i> Verified by ${ERP.escapeHtml(sheet.verified_by)}`;
        } else {
            verifyPill.className = 'status-pill status-returned';
            verifyPill.textContent = 'Pending Verification';
        }

        // Action Buttons by Role
        document.getElementById('ed-add-row-btn')?.classList.toggle('hidden', !canManage);
        document.getElementById('ed-import-btn')?.classList.toggle('hidden', !canManage);
        document.getElementById('ed-archive-btn')?.classList.toggle('hidden', !canManage);
        document.getElementById('ed-view-scan-btn')?.classList.toggle('hidden', !sheet.signed_sheet_path);
        document.getElementById('ed-verify-btn')?.classList.toggle('hidden', !(canVerify && !sheet.verified_by));

        // Fetch Rows
        const tbody = document.getElementById('ed-rows-tbody');
        if (tbody) tbody.innerHTML = '<tr><td class="text-center text-muted"><i class="fa-solid fa-spinner fa-spin"></i> Loading rows...</td></tr>';

        try {
            const { data, error } = await ERP.supabase
                .from('data_sheet_rows')
                .select('*')
                .eq('sheet_id', sheet.id)
                .order('row_order', { ascending: true })
                .order('created_at', { ascending: true });
            if (error) throw error;

            activeRows = data || [];
            sheetRowCountMap[sheet.id] = activeRows.length;
            updateWorkspaceAuditStrip();
            renderActiveSheetRows();
        } catch (err) {
            console.error('Load sheet rows error:', err);
            ERP.toast('Failed to load sheet rows.', 'error');
        }
    }

    function updateWorkspaceAuditStrip() {
        if (!activeSheet) return;
        const count = activeRows.length;
        document.getElementById('ed-row-count').textContent = String(count);

        const spendWrap = document.getElementById('ed-voucher-spend-wrap');
        const tag = (activeSheet.event_tag || '').trim().toLowerCase();
        if (tag && spendWrap) {
            const matchedSpend = fyPaymentVouchers
                .filter(v => (v.event_tag || '').trim().toLowerCase() === tag)
                .reduce((s, v) => s + Number(v.amount || 0), 0);

            if (matchedSpend > 0) {
                spendWrap.classList.remove('hidden');
                document.getElementById('ed-voucher-spend').textContent = ERP.formatINR(matchedSpend);
                document.getElementById('ed-cost-per-row').textContent = count > 0 ? ERP.formatINR(matchedSpend / count) : '—';
            } else {
                spendWrap.classList.add('hidden');
            }
        } else {
            spendWrap?.classList.add('hidden');
        }
    }

    function getFilteredActiveRows() {
        const q = (document.getElementById('ed-row-search')?.value || '').trim().toLowerCase();
        if (!q) return activeRows;
        return activeRows.filter(r => {
            const vals = Object.values(r.row_data || {}).join(' ').toLowerCase();
            return vals.includes(q);
        });
    }

    function renderActiveSheetRows() {
        if (!activeSheet) return;
        const cols = getSheetColumns(activeSheet);
        const thead = document.getElementById('ed-rows-thead');
        const tbody = document.getElementById('ed-rows-tbody');
        if (!thead || !tbody) return;

        thead.innerHTML = `
            <tr>
                <th style="width:52px;">Sl.</th>
                ${cols.map(c => `<th>${ERP.escapeHtml(c.label)}</th>`).join('')}
                ${canManage ? '<th style="width:110px;">Actions</th>' : ''}
            </tr>`;

        const rows = getFilteredActiveRows();
        const colSpan = cols.length + 1 + (canManage ? 1 : 0);

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="${colSpan}"><div class="empty-state"><i class="fa-solid fa-table-list"></i>No rows recorded yet. Click <strong>Add Row</strong> or <strong>Import Excel/CSV</strong> above.</div></td></tr>`;
            return;
        }

        tbody.innerHTML = rows.map((r, idx) => {
            const d = r.row_data || {};
            const cells = cols.map(c => {
                const rawVal = d[c.key] ?? '';
                if (c.type === 'blood_group' && rawVal) {
                    return `<td><span class="status-pill status-overdue">${ERP.escapeHtml(rawVal)}</span></td>`;
                }
                if (c.type === 'date' && rawVal) {
                    return `<td style="white-space:nowrap;">${ERP.formatDateGB(rawVal)}</td>`;
                }
                return `<td>${ERP.escapeHtml(rawVal)}</td>`;
            }).join('');

            return `
                <tr>
                    <td class="text-muted fw-700">${idx + 1}</td>
                    ${cells}
                    ${canManage ? `
                        <td>
                            <div class="action-group">
                                <button type="button" class="btn btn-outline btn-sm edit-row-btn" data-id="${r.id}" title="Edit Row"><i class="fa-solid fa-pen"></i></button>
                                <button type="button" class="btn btn-danger btn-sm del-row-btn" data-id="${r.id}" title="Delete Row"><i class="fa-solid fa-trash"></i></button>
                            </div>
                        </td>` : ''}
                </tr>`;
        }).join('');
    }

    document.getElementById('ed-row-search')?.addEventListener('input', renderActiveSheetRows);

    // ---- Modal 1: Add / Edit Row ----
    function openRowModal(rowObj = null) {
        if (!activeSheet || !canManage) return;
        const cols = getSheetColumns(activeSheet);
        const container = document.getElementById('row-dynamic-fields');
        document.getElementById('row-edit-id').value = rowObj ? rowObj.id : '';
        document.getElementById('row-modal-title').textContent = rowObj ? 'Edit Sheet Row' : `Add Row — ${activeSheet.title}`;

        const data = rowObj ? (rowObj.row_data || {}) : {};
        container.innerHTML = cols.map(c => {
            const val = data[c.key] ?? (c.type === 'date' && !rowObj ? (activeSheet.event_date || ERP.getTodayISO()) : '');
            const req = c.required ? 'required' : '';
            const reqStar = c.required ? ' *' : '';

            if (c.type === 'blood_group') {
                return `
                    <div class="form-group">
                        <label>${ERP.escapeHtml(c.label)}${reqStar}</label>
                        <select class="form-control row-dyn-input" data-col-key="${ERP.escapeHtml(c.key)}" ${req}>
                            <option value="">-- Select Blood Group --</option>
                            ${BLOOD_GROUPS.map(bg => `<option value="${bg}" ${String(val).toUpperCase() === bg ? 'selected' : ''}>${bg}</option>`).join('')}
                        </select>
                    </div>`;
            }

            const inputType = ['number', 'date', 'tel'].includes(c.type) ? c.type : 'text';
            return `
                <div class="form-group">
                    <label>${ERP.escapeHtml(c.label)}${reqStar}</label>
                    <input type="${inputType}" class="form-control row-dyn-input" data-col-key="${ERP.escapeHtml(c.key)}" value="${ERP.escapeHtml(val)}" ${inputType === 'number' ? 'step="any"' : ''} ${req}>
                </div>`;
        }).join('');

        document.getElementById('ds-row-modal').classList.remove('hidden');
    }

    document.getElementById('ed-add-row-btn')?.addEventListener('click', () => openRowModal(null));

    document.getElementById('ed-rows-tbody')?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.edit-row-btn');
        const delBtn  = e.target.closest('.del-row-btn');

        if (editBtn) {
            const row = activeRows.find(r => r.id === editBtn.dataset.id);
            if (row) openRowModal(row);
            return;
        }

        if (delBtn) {
            if (!confirm('Delete this row from the data sheet?')) return;
            try {
                const { error } = await ERP.supabase.from('data_sheet_rows').delete().eq('id', delBtn.dataset.id);
                if (error) throw error;
                ERP.toast('Row deleted.', 'success');
                await openSheetWorkspace(activeSheet);
                await reloadAllDataSheets();
            } catch (err) {
                ERP.toast('Could not delete row.', 'error');
            }
        }
    });

    document.getElementById('ds-row-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!activeSheet || !canManage) return;

        const editId = document.getElementById('row-edit-id').value;
        const rowData = {};
        document.querySelectorAll('.row-dyn-input').forEach(inp => {
            rowData[inp.dataset.colKey] = inp.value.trim();
        });

        const btn = document.getElementById('row-save-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            if (editId) {
                const { error } = await ERP.supabase
                    .from('data_sheet_rows')
                    .update({ row_data: rowData })
                    .eq('id', editId);
                if (error) throw error;
            } else {
                const nextOrder = activeRows.length > 0
                    ? Math.max(...activeRows.map(r => Number(r.row_order || 0))) + 1
                    : 1;
                const { error } = await ERP.supabase
                    .from('data_sheet_rows')
                    .insert([{
                        sheet_id: activeSheet.id,
                        row_order: nextOrder,
                        row_data: rowData,
                        created_by: ERP.getDisplayName()
                    }]);
                if (error) throw error;
            }

            document.getElementById('ds-row-modal').classList.add('hidden');
            ERP.toast(editId ? 'Row updated!' : 'Row added!', 'success');
            await openSheetWorkspace(activeSheet);
            await reloadAllDataSheets();
        } catch (err) {
            console.error('Row save error:', err);
            ERP.toast(err.message || 'Could not save row.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ---- Verify Sheet (Secretary / Chairman) ----
    document.getElementById('ed-verify-btn')?.addEventListener('click', async () => {
        if (!activeSheet || !canVerify) return;
        if (!confirm(`Mark ${activeSheet.sheet_code} ("${activeSheet.title}") as officially VERIFIED?`)) return;

        try {
            const { data: updated, error } = await ERP.supabase
                .from('data_sheets')
                .update({
                    verified_by: ERP.getDisplayName(),
                    verified_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
                .eq('id', activeSheet.id)
                .select()
                .single();
            if (error) throw error;

            await ERP.logActivity('Data Sheet Verified', `Verified ${updated.sheet_code} (${updated.title}, ${activeRows.length} entries).`);
            ERP.toast(`${updated.sheet_code} verified!`, 'success');
            activeSheet = updated;
            await reloadAllDataSheets();
        } catch (err) {
            ERP.toast('Could not verify data sheet.', 'error');
        }
    });

    // ---- Archive Wet-Signed Field Sheet Scan ----
    document.getElementById('ed-view-scan-btn')?.addEventListener('click', () => {
        if (activeSheet?.signed_sheet_path) ERP.openPrivateFile(activeSheet.signed_sheet_path);
    });

    document.getElementById('ed-archive-btn')?.addEventListener('click', () => {
        if (!activeSheet || !canManage) return;
        document.getElementById('ds-arch-loc').value = activeSheet.physical_location || '';
        document.getElementById('ds-arch-file').value = '';
        document.getElementById('ds-archive-modal').classList.remove('hidden');
    });

    document.getElementById('ds-archive-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!activeSheet || !canManage) return;

        const loc = document.getElementById('ds-arch-loc').value.trim();
        const file = document.getElementById('ds-arch-file').files[0];

        const btn = document.getElementById('ds-arch-save-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Archiving...';

        try {
            let scanPath = activeSheet.signed_sheet_path || '';
            if (file) {
                const up = await ERP.uploadPrivateFile('datasheets/signed', file);
                scanPath = up.path;
            }
            const { data: updated, error } = await ERP.supabase
                .from('data_sheets')
                .update({
                    physical_location: loc,
                    signed_sheet_path: scanPath,
                    updated_at: new Date().toISOString()
                })
                .eq('id', activeSheet.id)
                .select()
                .single();
            if (error) throw error;

            await ERP.logActivity('Signed Field Sheet Archived', `Archived signed copy for ${updated.sheet_code} at "${loc}".`);
            document.getElementById('ds-archive-modal').classList.add('hidden');
            ERP.toast('Signed field sheet archive updated!', 'success');
            activeSheet = updated;
            await reloadAllDataSheets();
        } catch (err) {
            ERP.toast(err.message || 'Failed to archive signed sheet.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ---- Modal 2: Bulk Excel/CSV Import ----
    document.getElementById('ed-import-btn')?.addEventListener('click', () => {
        if (!activeSheet || !canManage) return;
        document.getElementById('ds-imp-sheet-name').textContent = activeSheet.title;
        document.getElementById('ds-imp-file').value = '';
        document.getElementById('ds-imp-mapping-wrap').classList.add('hidden');
        document.getElementById('ds-imp-confirm-btn').disabled = true;
        impRawRows = [];
        impParsedRecords = [];
        document.getElementById('ds-import-modal').classList.remove('hidden');
    });

    function refreshDsImportPreview() {
        if (!activeSheet) return;
        const cols = getSheetColumns(activeSheet);
        const mapping = {};
        document.querySelectorAll('.ds-imp-map-select').forEach(sel => {
            mapping[sel.dataset.colKey] = sel.value;
        });

        impParsedRecords = [];
        impRawRows.forEach(raw => {
            const rec = {};
            let hasAnyVal = false;
            cols.forEach(c => {
                const hdr = mapping[c.key];
                const val = hdr ? String(raw[hdr] ?? '').trim() : '';
                rec[c.key] = val;
                if (val) hasAnyVal = true;
            });
            if (hasAnyVal) impParsedRecords.push(rec);
        });

        document.getElementById('ds-imp-preview-status').textContent =
            `${impParsedRecords.length} row(s) ready to import (previewing up to first 15).`;
        document.getElementById('ds-imp-confirm-btn').disabled = impParsedRecords.length === 0;

        document.getElementById('ds-imp-preview-thead').innerHTML =
            `<tr>${cols.map(c => `<th>${ERP.escapeHtml(c.label)}</th>`).join('')}</tr>`;
        document.getElementById('ds-imp-preview-tbody').innerHTML = impParsedRecords.slice(0, 15).map(rec =>
            `<tr>${cols.map(c => `<td>${ERP.escapeHtml(rec[c.key] || '')}</td>`).join('')}</tr>`
        ).join('') || `<tr><td colspan="${cols.length}" class="text-center text-muted">No rows mapped yet.</td></tr>`;
    }

    document.getElementById('ds-imp-file')?.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file || !activeSheet || typeof XLSX === 'undefined') return;

        try {
            const buf = await file.arrayBuffer();
            const wb = XLSX.read(buf, { type: 'array' });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
            if (!rows || rows.length === 0) {
                ERP.toast('Uploaded file has no rows.', 'warn');
                return;
            }

            impRawRows = rows;
            impHeaders = Object.keys(rows[0]);
            const cols = getSheetColumns(activeSheet);

            const opts = '<option value="">-- Skip Column --</option>' +
                impHeaders.map(h => `<option value="${ERP.escapeHtml(h)}">${ERP.escapeHtml(h)}</option>`).join('');

            const grid = document.getElementById('ds-imp-mapping-grid');
            grid.innerHTML = cols.map(c => `
                <div class="form-group">
                    <label>${ERP.escapeHtml(c.label)}</label>
                    <select class="form-control ds-imp-map-select" data-col-key="${ERP.escapeHtml(c.key)}">${opts}</select>
                </div>`).join('');

            // Smart auto-match headers by label/key similarity
            cols.forEach(c => {
                const sel = grid.querySelector(`select[data-col-key="${CSS.escape(c.key)}"]`);
                if (!sel) return;
                const target = `${c.label} ${c.key}`.toLowerCase();
                const best = impHeaders.find(h => {
                    const hl = h.toLowerCase().trim();
                    return hl === c.label.toLowerCase() || hl === c.key.toLowerCase() || target.includes(hl) || hl.includes(c.label.toLowerCase().split(' ')[0]);
                });
                if (best) sel.value = best;
                sel.addEventListener('change', refreshDsImportPreview);
            });

            document.getElementById('ds-imp-mapping-wrap').classList.remove('hidden');
            refreshDsImportPreview();
        } catch (err) {
            console.error('Sheet import parse error:', err);
            ERP.toast('Could not parse spreadsheet file.', 'error');
        }
    });

    document.getElementById('ds-imp-confirm-btn')?.addEventListener('click', async () => {
        if (!activeSheet || impParsedRecords.length === 0) return;

        const btn = document.getElementById('ds-imp-confirm-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Importing...';

        try {
            let startOrder = activeRows.length > 0
                ? Math.max(...activeRows.map(r => Number(r.row_order || 0))) + 1
                : 1;

            const payload = impParsedRecords.map(rec => ({
                sheet_id: activeSheet.id,
                row_order: startOrder++,
                row_data: rec,
                created_by: ERP.getDisplayName()
            }));

            const { error } = await ERP.supabase.from('data_sheet_rows').insert(payload);
            if (error) throw error;

            await ERP.logActivity('Data Sheet Bulk Import', `Imported ${payload.length} row(s) into ${activeSheet.sheet_code} (${activeSheet.title}).`);
            document.getElementById('ds-import-modal').classList.add('hidden');
            ERP.toast(`Imported ${payload.length} row(s) successfully!`, 'success');
            await openSheetWorkspace(activeSheet);
            await reloadAllDataSheets();
        } catch (err) {
            console.error('Bulk insert rows error:', err);
            ERP.toast(err.message || 'Bulk import failed.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ---- Modal 4: Printable Blank / Pre-Filled A4 Field Sign-Off Sheet ----
    const printModeSel = document.getElementById('ds-print-mode');
    printModeSel?.addEventListener('change', () => {
        document.getElementById('ds-print-blank-rows-wrap')?.classList.toggle('hidden', printModeSel.value !== 'blank');
    });

    document.getElementById('ed-print-btn')?.addEventListener('click', () => {
        if (!activeSheet) return;
        printModeSel.value = activeRows.length > 0 ? 'filled' : 'blank';
        document.getElementById('ds-print-blank-rows-wrap')?.classList.toggle('hidden', printModeSel.value !== 'blank');
        document.getElementById('ds-print-modal').classList.remove('hidden');
    });

    document.getElementById('ds-print-confirm-btn')?.addEventListener('click', async () => {
        if (!activeSheet) return;
        const mode = printModeSel.value;
        const blankCount = parseInt(document.getElementById('ds-print-blank-count').value, 10) || 20;
        const orient = document.getElementById('ds-print-orient').value || 'landscape';
        const cols = getSheetColumns(activeSheet);

        let rowsHtml = '';
        if (mode === 'blank') {
            for (let i = 1; i <= blankCount; i++) {
                rowsHtml += `<tr><td style="height:26px; text-align:center;">${i}</td>${cols.map(() => '<td>&nbsp;</td>').join('')}<td>&nbsp;</td></tr>`;
            }
        } else {
            const list = getFilteredActiveRows();
            rowsHtml = list.map((r, idx) => {
                const d = r.row_data || {};
                return `<tr><td style="text-align:center;">${idx + 1}</td>${cols.map(c => `<td>${ERP.escapeHtml(d[c.key] ?? '')}</td>`).join('<td style="width:14%;">&nbsp;</td>')}</tr>`;
            }).join('');
            // Fix signature cell cleanly
            rowsHtml = list.map((r, idx) => {
                const d = r.row_data || {};
                return `<tr><td style="text-align:center;">${idx + 1}</td>${cols.map(c => `<td>${ERP.escapeHtml(d[c.key] ?? '')}</td>`).join('')}<td style="min-width:95px; height:24px;">&nbsp;</td></tr>`;
            }).join('') || '<tr><td colspan="100" style="text-align:center;">No rows recorded</td></tr>';
        }

        const bodyHtml = `
            <table style="margin-bottom:10px;">
                <tbody>
                    <tr>
                        <th>Register Title</th><td><strong>${ERP.escapeHtml(activeSheet.title)}</strong></td>
                        <th>Date / Venue</th><td>${ERP.formatDateGB(activeSheet.event_date)} • ${ERP.escapeHtml(activeSheet.location || '—')}</td>
                    </tr>
                    <tr>
                        <th>Type / Event Tag</th><td>${ERP.escapeHtml(TYPE_LABELS[activeSheet.sheet_type] || activeSheet.sheet_type)}${activeSheet.event_tag ? ` (${ERP.escapeHtml(activeSheet.event_tag)})` : ''}</td>
                        <th>Verification</th><td>${activeSheet.verified_by ? `Verified by ${ERP.escapeHtml(activeSheet.verified_by)}` : 'Field Copy'}</td>
                    </tr>
                </tbody>
            </table>
            <table>
                <thead>
                    <tr>
                        <th style="width:34px; text-align:center;">Sl.</th>
                        ${cols.map(c => `<th>${ERP.escapeHtml(c.label)}</th>`).join('')}
                        <th style="min-width:105px;">Signature / Thumb</th>
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>`;

        document.getElementById('ds-print-modal').classList.add('hidden');
        await ERP.openOfficialPrintWindow({
            title: `${(TYPE_LABELS[activeSheet.sheet_type] || 'DATA SHEET').toUpperCase()} — FIELD SIGN-OFF REGISTER`,
            docCode: activeSheet.sheet_code,
            subtitle: `${activeSheet.title} • FY ${activeSheet.fy_code}`,
            bodyHtml,
            qrText: `NHF|SHEET|${activeSheet.sheet_code}|ROWS:${mode === 'blank' ? 'BLANK' : activeRows.length}`,
            physicalLoc: activeSheet.physical_location,
            orientation: orient,
            signatures: ['Camp Coordinator (CEO)', 'Verified By (Secretary)', 'Approved By (Chairman)']
        });
    });

    // ---- PDF, Excel & Blank Excel Template Exports ----
    document.getElementById('ed-pdf-btn')?.addEventListener('click', () => {
        if (!activeSheet || !window.jspdf || !window.jspdf.jsPDF) return;
        const cols = getSheetColumns(activeSheet);
        const rows = getFilteredActiveRows();
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
        const startY = ERP.drawPdfLetterhead(
            doc,
            `${activeSheet.sheet_code} — ${activeSheet.title}`,
            `${TYPE_LABELS[activeSheet.sheet_type] || activeSheet.sheet_type} | Date: ${ERP.formatDateGB(activeSheet.event_date)} | Location: ${activeSheet.location || '—'} | Rows: ${rows.length}`
        );

        doc.autoTable({
            startY,
            head: [['Sl.', ...cols.map(c => c.label)]],
            body: rows.map((r, i) => [i + 1, ...cols.map(c => (r.row_data || {})[c.key] ?? '')]),
            theme: 'grid',
            styles: { fontSize: 7.5, cellPadding: 2 },
            headStyles: { fillColor: [15, 23, 42], textColor: 255 }
        });

        const fname = `NHF_${activeSheet.sheet_code.replace(/\//g, '_')}.pdf`;
        doc.save(fname);
        ERP.logActivity('Data Sheet PDF Export', `Downloaded ${fname}`);
    });

    document.getElementById('ed-excel-btn')?.addEventListener('click', () => {
        if (!activeSheet) return;
        const cols = getSheetColumns(activeSheet);
        const rows = getFilteredActiveRows().map((r, i) => {
            const out = { 'Sl.': i + 1 };
            cols.forEach(c => { out[c.label] = (r.row_data || {})[c.key] ?? ''; });
            return out;
        });
        ERP.exportToExcel(rows, activeSheet.sheet_code.replace(/\//g, '_'), `NHF_${activeSheet.sheet_code.replace(/\//g, '_')}.xlsx`);
    });

    document.getElementById('ed-download-template-btn')?.addEventListener('click', () => {
        if (!activeSheet || typeof XLSX === 'undefined') return;
        const cols = getSheetColumns(activeSheet);
        const sample = {};
        cols.forEach(c => { sample[c.label] = ''; });
        const ws = XLSX.utils.json_to_sheet([sample]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Template');
        XLSX.writeFile(wb, `NHF_Template_${activeSheet.sheet_code.replace(/\//g, '_')}.xlsx`);
    });

    // =========================================================================
    // TAB 2: CREATE / EDIT DATA SHEET SCHEMA BUILDER
    // =========================================================================
    const sheetForm = document.getElementById('sheet-form');
    const sfTypeSel = document.getElementById('sf-type');
    const colsBuilder = document.getElementById('sf-columns-builder');

    function slugifyColKey(label, fallbackIdx) {
        const s = String(label || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        return s || `col_${fallbackIdx}`;
    }

    function addColumnBuilderRow(col = { key: '', label: '', type: 'text', required: false }) {
        if (!colsBuilder) return;
        const row = document.createElement('div');
        row.className = 'col-builder-row';
        row.style.cssText = 'display:grid; grid-template-columns: 2fr 1.2fr auto auto; gap:10px; align-items:center; background:#ffffff; border:1px solid var(--erp-border); padding:10px; border-radius:8px;';
        row.innerHTML = `
            <input type="text" class="form-control col-label-inp" data-orig-key="${ERP.escapeHtml(col.key || '')}" value="${ERP.escapeHtml(col.label || '')}" placeholder="Column Header Name (e.g. Student Name)" required>
            <select class="form-control col-type-inp">
                <option value="text" ${col.type === 'text' ? 'selected' : ''}>Text</option>
                <option value="number" ${col.type === 'number' ? 'selected' : ''}>Number / Qty</option>
                <option value="tel" ${col.type === 'tel' ? 'selected' : ''}>Mobile / Phone</option>
                <option value="date" ${col.type === 'date' ? 'selected' : ''}>Date</option>
                <option value="blood_group" ${col.type === 'blood_group' ? 'selected' : ''}>Blood Group</option>
            </select>
            <label style="display:inline-flex; align-items:center; gap:5px; font-size:0.8rem; font-weight:600; white-space:nowrap; margin:0;">
                <input type="checkbox" class="col-req-inp" ${col.required ? 'checked' : ''}> Req
            </label>
            <button type="button" class="btn btn-danger btn-sm rm-col-btn" title="Remove Column"><i class="fa-solid fa-trash"></i></button>`;
        colsBuilder.appendChild(row);
    }

    function populatePresetColumns(type) {
        if (!colsBuilder) return;
        colsBuilder.innerHTML = '';
        const preset = PRESET_SCHEMAS[type] || PRESET_SCHEMAS.custom;
        preset.forEach(c => addColumnBuilderRow(c));
    }

    populatePresetColumns(sfTypeSel?.value || 'beneficiary');

    sfTypeSel?.addEventListener('change', () => {
        if (!document.getElementById('sf-edit-id').value) {
            populatePresetColumns(sfTypeSel.value);
        }
    });
    document.getElementById('sf-load-preset-btn')?.addEventListener('click', () => populatePresetColumns(sfTypeSel.value));
    document.getElementById('sf-add-col-btn')?.addEventListener('click', () => addColumnBuilderRow());
    colsBuilder?.addEventListener('click', (e) => {
        const rm = e.target.closest('.rm-col-btn');
        if (rm) rm.closest('.col-builder-row')?.remove();
    });

    function resetSheetBuilderForm() {
        sheetForm?.reset();
        document.getElementById('sf-edit-id').value = '';
        document.getElementById('sf-date').value = ERP.getTodayISO();
        document.getElementById('sheet-form-title').innerHTML = '<i class="fa-solid fa-table-cells-large text-emerald"></i> Create New Operational Data Sheet';
        document.getElementById('cancel-sheet-edit-btn')?.classList.add('hidden');
        populatePresetColumns('beneficiary');
    }

    function loadSheetIntoBuilder(sheet) {
        document.getElementById('sf-edit-id').value = sheet.id;
        document.getElementById('sheet-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Data Sheet — ${ERP.escapeHtml(sheet.sheet_code)}`;
        document.getElementById('cancel-sheet-edit-btn')?.classList.remove('hidden');
        sfTypeSel.value = sheet.sheet_type;
        document.getElementById('sf-title').value = sheet.title || '';
        document.getElementById('sf-date').value = sheet.event_date || ERP.getTodayISO();
        document.getElementById('sf-event-tag').value = sheet.event_tag || '';
        document.getElementById('sf-location').value = sheet.location || '';
        document.getElementById('sf-phys-loc').value = sheet.physical_location || '';

        colsBuilder.innerHTML = '';
        getSheetColumns(sheet).forEach(c => addColumnBuilderRow(c));
        switchTab('tab-new-sheet');
    }

    document.getElementById('cancel-sheet-edit-btn')?.addEventListener('click', () => {
        resetSheetBuilderForm();
        switchTab('tab-sheets');
    });

    sheetForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!canManage) return;

        const cols = [];
        const usedKeys = new Set();
        colsBuilder.querySelectorAll('.col-builder-row').forEach((row, idx) => {
            const lblInp = row.querySelector('.col-label-inp');
            const label = lblInp?.value.trim();
            if (!label) return;
            let key = lblInp.dataset.origKey || slugifyColKey(label, idx + 1);
            while (usedKeys.has(key)) key = `${key}_${idx + 1}`;
            usedKeys.add(key);
            cols.push({
                key,
                label,
                type: row.querySelector('.col-type-inp')?.value || 'text',
                required: !!row.querySelector('.col-req-inp')?.checked
            });
        });

        if (cols.length === 0) {
            ERP.toast('Please add at least one column to the data sheet.', 'warn');
            return;
        }

        const editId = document.getElementById('sf-edit-id').value;
        const btn = document.getElementById('save-sheet-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const sType = sfTypeSel.value;
            const payload = {
                title: document.getElementById('sf-title').value.trim(),
                sheet_type: sType,
                fy_code: ERP.activeFy,
                event_tag: document.getElementById('sf-event-tag').value.trim(),
                event_date: document.getElementById('sf-date').value,
                location: document.getElementById('sf-location').value.trim(),
                physical_location: document.getElementById('sf-phys-loc').value.trim(),
                columns_schema: cols,
                updated_at: new Date().toISOString()
            };

            let savedSheet;
            if (editId) {
                const { data, error } = await ERP.supabase.from('data_sheets').update(payload).eq('id', editId).select().single();
                if (error) throw error;
                savedSheet = data;
                await ERP.logActivity('Data Sheet Updated', `Updated ${savedSheet.sheet_code}: ${savedSheet.title}`);
            } else {
                payload.sheet_code = await ERP.nextRefNo(TYPE_PREFIXES[sType] || 'DS', ERP.activeFy);
                payload.created_by = ERP.getDisplayName();
                const { data, error } = await ERP.supabase.from('data_sheets').insert([payload]).select().single();
                if (error) throw error;
                savedSheet = data;
                await ERP.logActivity('Data Sheet Created', `Created ${savedSheet.sheet_code} (${TYPE_LABELS[sType]}): ${savedSheet.title}`);
            }

            ERP.toast(`${savedSheet.sheet_code} saved!`, 'success');
            resetSheetBuilderForm();
            switchTab('tab-sheets');
            await reloadAllDataSheets();
            await openSheetWorkspace(savedSheet);
        } catch (err) {
            console.error('Save sheet error:', err);
            ERP.toast(err.message || 'Could not save data sheet.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // =========================================================================
    // TAB 3: EMERGENCY BLOOD DONOR FINDER
    // =========================================================================
    function getFilteredBloodDonors() {
        const bg = document.getElementById('bf-blood-group')?.value || 'all';
        const elig = document.getElementById('bf-eligibility')?.value || 'all';
        const q = (document.getElementById('bf-search')?.value || '').trim().toLowerCase();

        return emergencyBloodDonors.filter(d => {
            if (bg !== 'all' && d.bloodGroup !== bg) return false;
            if (elig === 'eligible' && !d.eligible) return false;
            if (elig === 'cooling' && d.eligible) return false;
            if (q) {
                const hay = [d.name, d.bloodGroup, d.phone, d.address, d.campTitle].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }

    function renderBloodFinder() {
        const tbody = document.getElementById('bf-tbody');
        if (!tbody) return;
        const rows = getFilteredBloodDonors();

        if (rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6"><div class="empty-state"><i class="fa-solid fa-droplet"></i>No blood donors recorded across camp rosters yet. Create a <strong>Blood Donation Camp Roster</strong> sheet to populate this emergency directory automatically.</div></td></tr>';
            return;
        }

        tbody.innerHTML = rows.map(d => {
            const eligBadge = d.eligible
                ? '<span class="status-pill status-approved"><i class="fa-solid fa-check"></i> Eligible Now</span>'
                : `<span class="status-pill status-returned"><i class="fa-solid fa-clock"></i> Wait ${d.daysRemaining}d</span>`;

            return `
                <tr>
                    <td class="fw-700">${ERP.escapeHtml(d.name)}</td>
                    <td><span class="status-pill status-overdue" style="font-size:0.84rem;">${ERP.escapeHtml(d.bloodGroup)}</span></td>
                    <td>
                        ${d.phone && d.phone !== '—' ? `<a href="tel:${ERP.escapeHtml(d.phone)}" style="font-weight:700; color:var(--erp-primary); text-decoration:none;"><i class="fa-solid fa-phone"></i> ${ERP.escapeHtml(d.phone)}</a>` : '—'}
                    </td>
                    <td>${ERP.escapeHtml(d.address || '—')}</td>
                    <td>
                        <div>${d.lastDate ? ERP.formatDateGB(d.lastDate) : 'Unknown'}</div>
                        <small class="text-muted">${ERP.escapeHtml(d.campTitle)}</small>
                    </td>
                    <td>${eligBadge}</td>
                </tr>`;
        }).join('');
    }

    ['bf-blood-group', 'bf-eligibility'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', renderBloodFinder);
    });
    document.getElementById('bf-search')?.addEventListener('input', renderBloodFinder);

    document.getElementById('bf-export-excel-btn')?.addEventListener('click', () => {
        const rows = getFilteredBloodDonors().map(d => ({
            'Donor Name': d.name,
            'Blood Group': d.bloodGroup,
            'Mobile Number': d.phone,
            'Address / Area': d.address,
            'Last Donated Date': d.lastDate ? ERP.formatDateGB(d.lastDate) : '',
            'Last Camp': d.campTitle,
            'Eligibility (90-Day Rule)': d.eligible ? 'Eligible Now' : `Wait ${d.daysRemaining} days`
        }));
        ERP.exportToExcel(rows, 'Blood_Donors', `NHF_Emergency_Blood_Donors_${ERP.getTodayISO()}.xlsx`);
    });

    // =========================================================================
    // INITIAL LOAD
    // =========================================================================
    await reloadAllDataSheets();
});