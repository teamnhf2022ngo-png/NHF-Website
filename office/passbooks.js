/* ============================================================================
   NHF PASSBOOKS & BANK RECONCILIATION SUITE (office/passbooks.js)
   Handles: Organization Bank Accounts CRUD, Classic Bank Passbook View,
   Smart CSV/Excel Bank Statement Importer, BRS Voucher Matching, Monthly
   BRS Lock, Scanned Passbook Archiving, & Member Contribution Passbooks
   ============================================================================ */

document.addEventListener('DOMContentLoaded', async () => {
    const ERP = window.NHFOffice;
    if (!ERP) return;

    const ok = await ERP.init({
        moduleKey: 'passbooks',
        requiredLevel: 'view',
        pageTitle: 'Passbooks & BRS',
        pageSubtitle: 'Organization bank passbooks, statement imports, BRS reconciliation & member passbooks',
        pageIcon: 'fa-solid fa-building-columns',
        onFyChange: () => reloadAllPassbookData()
    });
    if (!ok) return;

    // =========================================================================
    // STATE & PERMISSIONS
    // =========================================================================
    const permLevel = ERP.getPermLevel('passbooks');
    const canManage = ERP.hasPerm('passbooks', 'manage');
    const canApproveLock = ERP.isChairman() || ERP.hasPerm('passbooks', 'approve');
    const FINAL_VOUCHER_STATUSES = ['approved', 'disbursed', 'physically_archived'];

    let bankList = [];
    let bankMap = {};
    let coaList = [];
    let passbookEntries = [];
    let fyVouchers = [];
    let fyLedgerEntries = [];
    let memberList = [];
    let memberMap = {};
    let allMemberReceipts = [];

    let activeMatchEntry = null;
    let activeMember = null;
    let importedRawRows = [];
    let importedHeaders = [];
    let parsedImportRows = [];

    const permBadge = document.getElementById('pb-perm-badge');
    if (permBadge) permBadge.textContent = `Access: ${permLevel.toUpperCase()}`;

    // =========================================================================
    // TAB & MODAL HELPERS
    // =========================================================================
    document.querySelectorAll('.erp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.erp-tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.querySelectorAll('.pb-tab-panel').forEach(p => p.classList.add('hidden'));
            document.getElementById(btn.dataset.tab)?.classList.remove('hidden');
        });
    });

    document.querySelectorAll('[data-close-modal]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.getElementById(btn.dataset.closeModal)?.classList.add('hidden');
        });
    });

    function syncLockAndRoleUI() {
        const fyLocked = ERP.isActiveFyLocked();
        document.getElementById('pb-fy-locked-banner')?.classList.toggle('hidden', !fyLocked);

        const editable = canManage && !fyLocked;
        document.getElementById('pb-add-entry-btn')?.classList.toggle('hidden', !editable);
        document.getElementById('pb-import-btn')?.classList.toggle('hidden', !editable);
        document.getElementById('pb-scan-btn')?.classList.toggle('hidden', !editable);
        document.getElementById('bank-account-form')?.classList.toggle('hidden', !canManage);

        const lockBtn = document.getElementById('pb-lock-month-btn');
        if (lockBtn) {
            const monthVal = document.getElementById('pb-month-filter')?.value || '';
            lockBtn.classList.toggle('hidden', !(canApproveLock && !fyLocked && monthVal && getSelectedBankId()));
        }
    }

    function getSelectedBankId() {
        return document.getElementById('pb-bank-select')?.value || '';
    }

    // =========================================================================
    // DATA LOADING
    // =========================================================================
    async function reloadAllPassbookData() {
        const pbTbody = document.getElementById('pb-entries-tbody');
        if (pbTbody) {
            pbTbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted"><i class="fa-solid fa-spinner fa-spin"></i> Loading passbooks &amp; BRS data...</td></tr>';
        }

        try {
            const [
                { data: banks, error: bErr },
                { data: coas, error: cErr },
                { data: pbRows, error: pbErr },
                { data: vouchers, error: vErr },
                { data: ledgerRows, error: lErr },
                { data: members, error: mErr },
                { data: memReceipts, error: mrErr }
            ] = await Promise.all([
                ERP.supabase.from('bank_accounts').select('*').order('account_name', { ascending: true }),
                ERP.supabase.from('chart_of_accounts').select('*').eq('is_active', true).order('code', { ascending: true }),
                ERP.supabase.from('bank_passbook_entries').select('*').eq('fy_code', ERP.activeFy).order('txn_date', { ascending: true }).order('created_at', { ascending: true }),
                ERP.supabase.from('vouchers').select('*').eq('fy_code', ERP.activeFy).in('status', FINAL_VOUCHER_STATUSES).order('voucher_date', { ascending: false }),
                ERP.supabase.from('ledger_entries').select('*').eq('fy_code', ERP.activeFy),
                ERP.supabase.from('members').select('id, member_id, full_name, photo_url, category, role, status, phone, email, date_of_joining, date_of_expiry').order('full_name', { ascending: true }),
                ERP.supabase.from('vouchers').select('*').eq('voucher_type', 'receipt').in('status', FINAL_VOUCHER_STATUSES).neq('linked_member_id', '').order('voucher_date', { ascending: true })
            ]);

            if (bErr) throw bErr;
            if (cErr) throw cErr;
            if (pbErr) throw pbErr;
            if (vErr) throw vErr;
            if (lErr) throw lErr;

            bankList = banks || [];
            bankMap = {};
            bankList.forEach(b => { bankMap[b.id] = b; });

            coaList = coas || [];
            passbookEntries = pbRows || [];
            fyVouchers = vouchers || [];
            fyLedgerEntries = ledgerRows || [];

            memberList = mErr ? [] : (members || []);
            memberMap = {};
            memberList.forEach(m => { memberMap[m.id] = m; });

            allMemberReceipts = mrErr ? [] : (memReceipts || []);

            populateBankDropdowns();
            populateCoaDropdownForBanks();
            populateMemberDropdown();

            syncLockAndRoleUI();
            updateTopKPIs();
            renderBankAccountsTable();
            renderBankPassbookView();
            renderMemberPassbook();
        } catch (err) {
            console.error('Passbooks load error:', err);
            ERP.toast('Failed to load passbook data.', 'error');
            if (pbTbody) {
                pbTbody.innerHTML = '<tr><td colspan="8" class="text-center text-danger">Error loading passbook entries.</td></tr>';
            }
        }
    }

    function populateBankDropdowns() {
        const sel = document.getElementById('pb-bank-select');
        if (!sel) return;
        const prev = sel.value;
        const activeBanks = bankList.filter(b => b.is_active);

        if (activeBanks.length === 0) {
            sel.innerHTML = '<option value="">-- Register a Bank Account in Tab 2 --</option>';
            return;
        }

        sel.innerHTML = activeBanks.map(b =>
            `<option value="${b.id}">${ERP.escapeHtml(b.account_name)} — ${ERP.escapeHtml(b.bank_name)} (••••${ERP.escapeHtml(String(b.account_number).slice(-4))})</option>`
        ).join('');

        if (prev && activeBanks.some(b => b.id === prev)) {
            sel.value = prev;
        } else {
            sel.value = activeBanks[0].id;
        }
    }

    function populateCoaDropdownForBanks() {
        const sel = document.getElementById('ba-coa');
        if (!sel) return;
        const bankCoas = coaList.filter(c => c.account_type === 'asset');
        sel.innerHTML = '<option value="">-- Primary NGO Bank (1002 Default) --</option>' +
            bankCoas.map(c => `<option value="${c.id}">[${ERP.escapeHtml(c.code)}] ${ERP.escapeHtml(c.name)}</option>`).join('');
    }

    // =========================================================================
    // TOP KPIs
    // =========================================================================
    function updateTopKPIs() {
        const activeBanks = bankList.filter(b => b.is_active);
        const combinedOpen = activeBanks.reduce((s, b) => s + Number(b.opening_balance || 0), 0);

        document.getElementById('kpi-bank-count').textContent = String(activeBanks.length);
        document.getElementById('kpi-bank-opening-sum').textContent = `Combined Opening: ${ERP.formatINR(combinedOpen)}`;

        const totalPb = passbookEntries.length;
        const reconciledCount = passbookEntries.filter(e => e.is_reconciled).length;
        const unreconciledCount = totalPb - reconciledCount;
        const pct = totalPb > 0 ? Math.round((reconciledCount / totalPb) * 100) : 100;

        document.getElementById('kpi-unreconciled-count').textContent = String(unreconciledCount);
        document.getElementById('kpi-reconciled-pct').textContent = totalPb > 0 ? `${pct}% reconciled (${reconciledCount}/${totalPb})` : 'No passbook entries yet';

        const fyMemReceipts = allMemberReceipts.filter(r => r.fy_code === ERP.activeFy);
        const memTotal = fyMemReceipts.reduce((s, r) => s + Number(r.amount || 0), 0);
        document.getElementById('kpi-member-contrib-total').textContent = ERP.formatINR(memTotal);
        document.getElementById('kpi-member-contrib-count').textContent = `${fyMemReceipts.length} linked member receipt(s)`;
    }

    // =========================================================================
    // TAB 1: BANK PASSBOOK VIEW & BRS RECONCILIATION
    // =========================================================================
    function computeBankPassbookView() {
        const bankId = getSelectedBankId();
        const bank = bankMap[bankId] || null;
        const monthFilter = document.getElementById('pb-month-filter')?.value || '';
        const reconFilter = document.getElementById('pb-recon-filter')?.value || 'all';
        const q = (document.getElementById('pb-search')?.value || '').trim().toLowerCase();

        if (!bank) {
            return { bank: null, opening: 0, deposits: 0, withdrawals: 0, closing: 0, portalBal: 0, variance: 0, rows: [], isMonthLocked: false, scanPath: '' };
        }

        const bankRows = passbookEntries.filter(e => e.bank_account_id === bankId);
        let broughtForward = Number(bank.opening_balance || 0);
        const periodRows = [];

        bankRows.forEach(e => {
            const eMonth = e.statement_month || String(e.txn_date || '').slice(0, 7);
            const dep = Number(e.deposit || 0);
            const wdr = Number(e.withdrawal || 0);

            if (monthFilter && eMonth < monthFilter) {
                broughtForward += (dep - wdr);
                return;
            }
            if (monthFilter && eMonth > monthFilter) return;

            periodRows.push(e);
        });

        let running = broughtForward;
        let deposits = 0;
        let withdrawals = 0;
        let isMonthLocked = false;
        let scanPath = '';

        const computedAll = periodRows.map(e => {
            const dep = Number(e.deposit || 0);
            const wdr = Number(e.withdrawal || 0);
            deposits += dep;
            withdrawals += wdr;
            running += (dep - wdr);
            if (e.is_month_locked) isMonthLocked = true;
            if (!scanPath && e.scan_file_path) scanPath = e.scan_file_path;
            return { entry: e, dep, wdr, running };
        });

        // Compute Portal Book Balance for this bank account (from approved ledger entries)
        const primaryBankCoa = coaList.find(c => c.code === '1002');
        const targetCoaId = bank.coa_id || primaryBankCoa?.id || null;
        const isOnlyActiveBank = bankList.filter(b => b.is_active).length === 1;

        let portalBal = Number(bank.opening_balance || 0);
        fyLedgerEntries.forEach(le => {
            if (monthFilter && String(le.entry_date || '').slice(0, 7) > monthFilter) return;
            const matchesBank = le.bank_account_id === bankId || (isOnlyActiveBank && !le.bank_account_id && targetCoaId && le.coa_id === targetCoaId);
            if (matchesBank) {
                portalBal += (Number(le.debit || 0) - Number(le.credit || 0));
            }
        });

        const visibleRows = computedAll.filter(r => {
            if (reconFilter === 'reconciled' && !r.entry.is_reconciled) return false;
            if (reconFilter === 'unreconciled' && r.entry.is_reconciled) return false;
            if (q) {
                const hay = [r.entry.narration, r.entry.ref_no, r.entry.txn_date].join(' ').toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        return {
            bank,
            monthFilter,
            opening: broughtForward,
            deposits,
            withdrawals,
            closing: running,
            portalBal,
            variance: running - portalBal,
            rows: visibleRows,
            totalPeriodCount: periodRows.length,
            isMonthLocked,
            scanPath
        };
    }

    function renderBankPassbookView() {
        const data = computeBankPassbookView();
        const tbody = document.getElementById('pb-entries-tbody');
        const clearMonthBtn = document.getElementById('pb-clear-month-btn');
        const lockBtn = document.getElementById('pb-lock-month-btn');
        const lockNote = document.getElementById('brs-month-lock-note');

        clearMonthBtn?.classList.toggle('hidden', !data.monthFilter);

        document.getElementById('kpi-stmt-balance').textContent = ERP.formatINR(data.closing);
        document.getElementById('kpi-stmt-bank-label').textContent = data.bank
            ? `${data.bank.account_name}${data.monthFilter ? ` (${data.monthFilter})` : ` (FY ${ERP.activeFy})`}`
            : 'No bank account selected';

        document.getElementById('brs-opening').textContent = ERP.formatINR(data.opening);
        document.getElementById('brs-deposits').textContent = ERP.formatINR(data.deposits);
        document.getElementById('brs-withdrawals').textContent = ERP.formatINR(data.withdrawals);
        document.getElementById('brs-closing').textContent = ERP.formatINR(data.closing);
        document.getElementById('brs-portal-bal').textContent = ERP.formatINR(data.portalBal);

        const varEl = document.getElementById('brs-variance');
        if (varEl) {
            const absVar = Math.abs(data.variance);
            varEl.textContent = absVar < 0.01 ? '₹0.00 (Matched)' : ERP.formatINR(data.variance);
            varEl.className = `fw-700 ${absVar < 0.01 ? 'cr-col' : 'dr-col'}`;
        }

        // Update Lock Month button & note
        if (lockBtn) {
            const showLock = canApproveLock && !ERP.isActiveFyLocked() && !!data.monthFilter && !!data.bank && data.totalPeriodCount > 0;
            lockBtn.classList.toggle('hidden', !showLock);
            if (showLock) {
                lockBtn.innerHTML = data.isMonthLocked
                    ? '<i class="fa-solid fa-lock-open"></i> Unlock Month BRS'
                    : '<i class="fa-solid fa-lock"></i> Lock Month BRS';
                lockBtn.className = `btn ${data.isMonthLocked ? 'btn-danger' : 'btn-warning'} btn-sm`;
            }
        }

        if (lockNote) {
            const noteParts = [];
            if (data.isMonthLocked) {
                noteParts.push(`<span class="status-pill status-locked"><i class="fa-solid fa-lock"></i> BRS Locked for ${ERP.escapeHtml(data.monthFilter || 'Period')}</span>`);
            }
            if (data.scanPath) {
                noteParts.push(`<button type="button" id="brs-open-scan-btn" class="btn btn-outline btn-sm"><i class="fa-solid fa-file-pdf"></i> View Archived Passbook Scan</button>`);
            }
            if (noteParts.length > 0) {
                lockNote.innerHTML = `<div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;">${noteParts.join('')}</div>`;
                lockNote.classList.remove('hidden');
                document.getElementById('brs-open-scan-btn')?.addEventListener('click', () => ERP.openPrivateFile(data.scanPath));
            } else {
                lockNote.classList.add('hidden');
            }
        }

        if (!tbody) return;

        if (!data.bank) {
            tbody.innerHTML = '<tr><td colspan="8"><div class="empty-state"><i class="fa-solid fa-building-columns"></i>Register your NGO bank account in the <strong>Organization Bank Accounts</strong> tab to start maintaining passbooks and BRS.</div></td></tr>';
            return;
        }

        const voucherMap = {};
        fyVouchers.forEach(v => { voucherMap[v.id] = v; });

        let html = `
            <tr style="background:#f8fafc; font-weight:700;">
                <td>—</td>
                <td>Opening Balance Brought Forward (${ERP.escapeHtml(data.bank.account_name)})</td>
                <td><span class="ref-badge">OPENING B/F</span></td>
                <td class="num-col">—</td>
                <td class="num-col">—</td>
                <td class="num-col">${ERP.formatINR(data.opening)}</td>
                <td>—</td>
                <td>—</td>
            </tr>`;

        if (data.rows.length === 0) {
            html += '<tr><td colspan="8"><div class="empty-state"><i class="fa-solid fa-book-bookmark"></i>No passbook entries recorded for this selection. Use <strong>Add Entry</strong> or <strong>Import Statement</strong> above.</div></td></tr>';
        } else {
            data.rows.forEach(r => {
                const e = r.entry;
                const matchedV = e.matched_voucher_id ? voucherMap[e.matched_voucher_id] : null;
                const rowEditable = canManage && !ERP.isActiveFyLocked() && (!e.is_month_locked || ERP.isChairman());

                const brsCell = e.is_reconciled
                    ? `<div><span class="status-pill status-approved"><i class="fa-solid fa-check"></i> Reconciled</span></div>
                       <small class="text-muted">${matchedV ? `Voucher: <strong>${ERP.escapeHtml(matchedV.voucher_no)}</strong>` : 'Direct Bank Entry'}</small>`
                    : `<span class="status-pill status-returned"><i class="fa-solid fa-clock"></i> Unreconciled</span>`;

                html += `
                    <tr>
                        <td style="white-space:nowrap;">${ERP.formatDateGB(e.txn_date)}</td>
                        <td>
                            <div class="fw-700">${ERP.escapeHtml(e.narration)}</div>
                            ${e.scan_file_path ? '<small class="text-primary"><i class="fa-solid fa-paperclip"></i> Scan Archived</small>' : ''}
                        </td>
                        <td>${e.ref_no ? `<span class="ref-badge">${ERP.escapeHtml(e.ref_no)}</span>` : '<span class="text-muted">—</span>'}</td>
                        <td class="num-col dr-col">${r.wdr > 0 ? ERP.formatINR(r.wdr) : '—'}</td>
                        <td class="num-col cr-col">${r.dep > 0 ? ERP.formatINR(r.dep) : '—'}</td>
                        <td class="num-col fw-700">${ERP.formatINR(r.running)}</td>
                        <td>${brsCell}</td>
                        <td>
                            <div class="action-group">
                                ${rowEditable ? `<button type="button" class="btn btn-outline btn-sm match-pb-btn" data-id="${e.id}" title="Reconcile / Match Voucher"><i class="fa-solid fa-code-compare"></i> ${e.is_reconciled ? 'Edit' : 'Match'}</button>` : ''}
                                ${rowEditable ? `<button type="button" class="btn btn-danger btn-sm del-pb-btn" data-id="${e.id}" title="Delete Entry"><i class="fa-solid fa-trash"></i></button>` : ''}
                                ${!rowEditable && e.is_month_locked ? '<span class="status-pill status-locked"><i class="fa-solid fa-lock"></i></span>' : ''}
                            </div>
                        </td>
                    </tr>`;
            });
        }

        tbody.innerHTML = html;
    }

    ['pb-bank-select', 'pb-month-filter', 'pb-recon-filter'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', () => {
            syncLockAndRoleUI();
            renderBankPassbookView();
        });
    });
    document.getElementById('pb-search')?.addEventListener('input', renderBankPassbookView);
    document.getElementById('pb-clear-month-btn')?.addEventListener('click', () => {
        document.getElementById('pb-month-filter').value = '';
        syncLockAndRoleUI();
        renderBankPassbookView();
    });

    // ---- Modal 1: Add Manual Entry ----
    document.getElementById('pb-add-entry-btn')?.addEventListener('click', () => {
        if (!getSelectedBankId()) {
            ERP.toast('Please register and select a bank account first.', 'warn');
            return;
        }
        document.getElementById('pb-entry-form').reset();
        document.getElementById('pbe-date').value = ERP.getTodayISO();
        document.getElementById('pb-entry-modal').classList.remove('hidden');
    });

    document.getElementById('pb-entry-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const bankId = getSelectedBankId();
        if (!bankId || !canManage || ERP.isActiveFyLocked()) return;

        const txnDate = document.getElementById('pbe-date').value;
        const narration = document.getElementById('pbe-narration').value.trim();
        const refNo = document.getElementById('pbe-ref').value.trim();
        const withdrawal = parseFloat(document.getElementById('pbe-withdrawal').value) || 0;
        const deposit = parseFloat(document.getElementById('pbe-deposit').value) || 0;
        const stmtBalRaw = document.getElementById('pbe-balance').value;
        const stmtBal = stmtBalRaw !== '' ? parseFloat(stmtBalRaw) : null;

        if ((withdrawal <= 0 && deposit <= 0) || (withdrawal > 0 && deposit > 0)) {
            ERP.toast('Enter a positive amount in EITHER Withdrawal OR Deposit (not both).', 'warn');
            return;
        }

        const btn = document.getElementById('pbe-save-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            const { error } = await ERP.supabase.from('bank_passbook_entries').insert([{
                bank_account_id: bankId,
                fy_code: ERP.activeFy,
                txn_date: txnDate,
                narration,
                ref_no: refNo,
                withdrawal,
                deposit,
                statement_balance: stmtBal,
                statement_month: txnDate.slice(0, 7)
            }]);
            if (error) throw error;

            await ERP.logActivity('Passbook Entry Added', `Added passbook entry (${txnDate}) for ${bankMap[bankId]?.account_name}: ${deposit > 0 ? '+' : '-'}${ERP.formatINR(deposit || withdrawal)}`);
            document.getElementById('pb-entry-modal').classList.add('hidden');
            ERP.toast('Bank passbook entry saved!', 'success');
            await reloadAllPassbookData();
        } catch (err) {
            console.error('Add passbook entry error:', err);
            ERP.toast(err.message || 'Could not save passbook entry.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ---- Modal 2: Smart CSV / Excel Bank Statement Importer ----
    function parseIndianNumber(val) {
        if (val === null || val === undefined || val === '') return 0;
        if (typeof val === 'number') return isNaN(val) ? 0 : Math.abs(val);
        const cleaned = String(val).replace(/[₹,\s]/g, '').replace(/(dr|cr)$/i, '');
        const num = parseFloat(cleaned);
        return isNaN(num) ? 0 : Math.abs(num);
    }

    function parseFlexibleDateToISO(val) {
        if (!val) return '';
        if (typeof val === 'number' && val > 20000 && val < 80000) {
            // Excel serial date
            const utcDays = Math.floor(val - 25569);
            const dt = new Date(utcDays * 86400 * 1000);
            if (!isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
        }
        const str = String(val).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

        // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
        const dmy = str.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/);
        if (dmy) {
            const d = dmy[1].padStart(2, '0');
            const m = dmy[2].padStart(2, '0');
            const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
            return `${y}-${m}-${d}`;
        }

        // DD-MMM-YYYY (e.g. 14-Nov-2026)
        const parsed = new Date(str);
        if (!isNaN(parsed.getTime())) {
            const y = parsed.getFullYear();
            const m = String(parsed.getMonth() + 1).padStart(2, '0');
            const d = String(parsed.getDate()).padStart(2, '0');
            return `${y}-${m}-${d}`;
        }
        return '';
    }

    function autoMatchColumn(headers, patterns) {
        for (const pat of patterns) {
            const found = headers.find(h => pat.test(h.toLowerCase()));
            if (found) return found;
        }
        return '';
    }

    function refreshImportPreview() {
        const cDate = document.getElementById('imp-col-date').value;
        const cNarr = document.getElementById('imp-col-narr').value;
        const cRef  = document.getElementById('imp-col-ref').value;
        const cDr   = document.getElementById('imp-col-dr').value;
        const cCr   = document.getElementById('imp-col-cr').value;
        const cBal  = document.getElementById('imp-col-bal').value;

        parsedImportRows = [];
        importedRawRows.forEach(row => {
            const iso = parseFlexibleDateToISO(row[cDate]);
            const narr = String(row[cNarr] || '').trim();
            const wdr = parseIndianNumber(row[cDr]);
            const dep = parseIndianNumber(row[cCr]);
            if (!iso || !narr || (wdr <= 0 && dep <= 0)) return;

            parsedImportRows.push({
                txn_date: iso,
                narration: narr,
                ref_no: cRef ? String(row[cRef] || '').trim() : '',
                withdrawal: wdr,
                deposit: dep,
                statement_balance: cBal && row[cBal] !== undefined && row[cBal] !== '' ? parseIndianNumber(row[cBal]) : null,
                statement_month: iso.slice(0, 7)
            });
        });

        const statusEl = document.getElementById('imp-preview-status');
        const tbody = document.getElementById('imp-preview-tbody');
        const confirmBtn = document.getElementById('imp-confirm-btn');

        statusEl.textContent = `${parsedImportRows.length} valid transaction row(s) ready to import (showing up to first 25).`;
        confirmBtn.disabled = parsedImportRows.length === 0;

        if (parsedImportRows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted">No valid transactions matched. Adjust column mappings above.</td></tr>';
            return;
        }

        tbody.innerHTML = parsedImportRows.slice(0, 25).map(r => `
            <tr>
                <td>${ERP.formatDateGB(r.txn_date)}</td>
                <td>${ERP.escapeHtml(r.narration)}</td>
                <td>${ERP.escapeHtml(r.ref_no || '—')}</td>
                <td class="num-col dr-col">${r.withdrawal > 0 ? ERP.formatINR(r.withdrawal) : '—'}</td>
                <td class="num-col cr-col">${r.deposit > 0 ? ERP.formatINR(r.deposit) : '—'}</td>
                <td class="num-col">${r.statement_balance !== null ? ERP.formatINR(r.statement_balance) : '—'}</td>
            </tr>`).join('');
    }

    document.getElementById('pb-import-btn')?.addEventListener('click', () => {
        const bankId = getSelectedBankId();
        if (!bankId || !bankMap[bankId]) {
            ERP.toast('Register and select a bank account first.', 'warn');
            return;
        }
        document.getElementById('imp-target-bank-name').textContent = bankMap[bankId].account_name;
        document.getElementById('imp-file-input').value = '';
        document.getElementById('imp-mapping-section').classList.add('hidden');
        document.getElementById('imp-confirm-btn').disabled = true;
        importedRawRows = [];
        parsedImportRows = [];
        document.getElementById('pb-import-modal').classList.remove('hidden');
    });

    document.getElementById('imp-file-input')?.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file || typeof XLSX === 'undefined') return;

        try {
            const buf = await file.arrayBuffer();
            const wb = XLSX.read(buf, { type: 'array' });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

            if (!rows || rows.length === 0) {
                ERP.toast('The uploaded statement file appears empty.', 'warn');
                return;
            }

            importedRawRows = rows;
            importedHeaders = Object.keys(rows[0]);

            const requiredOpts = importedHeaders.map(h => `<option value="${ERP.escapeHtml(h)}">${ERP.escapeHtml(h)}</option>`).join('');
            const optionalOpts = '<option value="">-- Not Mapped --</option>' + requiredOpts;

            ['imp-col-date', 'imp-col-narr', 'imp-col-dr', 'imp-col-cr'].forEach(id => {
                document.getElementById(id).innerHTML = requiredOpts;
            });
            ['imp-col-ref', 'imp-col-bal'].forEach(id => {
                document.getElementById(id).innerHTML = optionalOpts;
            });

            // Smart auto-detection for common Indian Bank CSV/Excel statements (SBI, PNB, Indian Bank, HDFC, ICICI)
            const setIf = (id, val) => { if (val) document.getElementById(id).value = val; };
            setIf('imp-col-date', autoMatchColumn(importedHeaders, [/txn.*date/, /trans.*date/, /value.*date/, /^date$/]));
            setIf('imp-col-narr', autoMatchColumn(importedHeaders, [/narration/, /description/, /particular/, /remark/, /detail/]));
            setIf('imp-col-ref',  autoMatchColumn(importedHeaders, [/ref/, /cheque/, /chq/, /utr/, /instrument/]));
            setIf('imp-col-dr',   autoMatchColumn(importedHeaders, [/withdraw/, /debit/, /\bdr\b/]));
            setIf('imp-col-cr',   autoMatchColumn(importedHeaders, [/deposit/, /credit/, /\bcr\b/]));
            setIf('imp-col-bal',  autoMatchColumn(importedHeaders, [/balance/, /closing/]));

            document.getElementById('imp-mapping-section').classList.remove('hidden');
            refreshImportPreview();
        } catch (err) {
            console.error('Statement parse error:', err);
            ERP.toast('Could not parse this file. Please upload a valid CSV or Excel statement.', 'error');
        }
    });

    ['imp-col-date', 'imp-col-narr', 'imp-col-ref', 'imp-col-dr', 'imp-col-cr', 'imp-col-bal'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', refreshImportPreview);
    });

    document.getElementById('imp-confirm-btn')?.addEventListener('click', async () => {
        const bankId = getSelectedBankId();
        if (!bankId || parsedImportRows.length === 0) return;

        const btn = document.getElementById('imp-confirm-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Importing...';

        try {
            const payload = parsedImportRows.map(r => ({
                ...r,
                bank_account_id: bankId,
                fy_code: ERP.activeFy
            }));

            const { error } = await ERP.supabase.from('bank_passbook_entries').insert(payload);
            if (error) throw error;

            await ERP.logActivity('Bank Statement Imported', `Imported ${payload.length} statement row(s) into ${bankMap[bankId]?.account_name} (FY ${ERP.activeFy}).`);
            document.getElementById('pb-import-modal').classList.add('hidden');
            ERP.toast(`Successfully imported ${payload.length} bank passbook entries!`, 'success');
            await reloadAllPassbookData();
        } catch (err) {
            console.error('Bulk import error:', err);
            ERP.toast(err.message || 'Statement import failed.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ---- Modal 3: BRS Matching & Table Row Actions ----
    document.getElementById('pb-entries-tbody')?.addEventListener('click', async (e) => {
        const matchBtn = e.target.closest('.match-pb-btn');
        const delBtn = e.target.closest('.del-pb-btn');

        if (matchBtn) {
            const entry = passbookEntries.find(x => x.id === matchBtn.dataset.id);
            if (!entry) return;
            openMatchModal(entry);
            return;
        }

        if (delBtn) {
            const entry = passbookEntries.find(x => x.id === delBtn.dataset.id);
            if (!entry) return;
            if (!confirm(`Delete passbook entry from ${ERP.formatDateGB(entry.txn_date)} (${entry.narration})?`)) return;

            try {
                const { error } = await ERP.supabase.from('bank_passbook_entries').delete().eq('id', entry.id);
                if (error) throw error;
                await ERP.logActivity('Passbook Entry Deleted', `Deleted passbook entry (${ERP.formatDateGB(entry.txn_date)}): ${entry.narration}`);
                ERP.toast('Passbook entry deleted.', 'success');
                await reloadAllPassbookData();
            } catch (err) {
                ERP.toast(err.message || 'Could not delete entry (month may be locked).', 'error');
            }
        }
    });

    function openMatchModal(entry) {
        activeMatchEntry = entry;
        const amount = Number(entry.deposit || 0) > 0 ? Number(entry.deposit) : Number(entry.withdrawal || 0);
        const isDeposit = Number(entry.deposit || 0) > 0;

        document.getElementById('match-entry-summary').innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <div>
                    <div class="fw-700">${ERP.escapeHtml(entry.narration)}</div>
                    <small class="text-muted">Date: ${ERP.formatDateGB(entry.txn_date)} ${entry.ref_no ? `• Ref: ${ERP.escapeHtml(entry.ref_no)}` : ''}</small>
                </div>
                <div class="fw-700 ${isDeposit ? 'cr-col' : 'dr-col'}" style="font-size:1.15rem;">
                    ${isDeposit ? 'Deposit +' : 'Withdrawal -'}${ERP.formatINR(amount)}
                </div>
            </div>`;

        // Suggest matching approved vouchers (exact amount & matching direction ranked first)
        const alreadyLinkedIds = new Set(
            passbookEntries.filter(x => x.id !== entry.id && x.matched_voucher_id).map(x => x.matched_voucher_id)
        );

        const candidates = fyVouchers.filter(v => !alreadyLinkedIds.has(v.id) && v.payment_mode !== 'Cash');
        const ranked = candidates.sort((a, b) => {
            const score = (v) => {
                let s = 0;
                if (Math.abs(Number(v.amount) - amount) < 0.01) s += 10;
                if (isDeposit && (v.voucher_type === 'receipt' || v.voucher_type === 'contra')) s += 5;
                if (!isDeposit && (v.voucher_type === 'payment' || v.voucher_type === 'contra')) s += 5;
                if (entry.ref_no && v.instrument_no && entry.ref_no.toLowerCase().includes(v.instrument_no.toLowerCase())) s += 8;
                return s;
            };
            return score(b) - score(a);
        });

        const sel = document.getElementById('match-voucher-select');
        sel.innerHTML = '<option value="">-- Mark Reconciled Without Voucher (Bank Charges / Interest) --</option>' +
            ranked.map(v => {
                const exactTag = Math.abs(Number(v.amount) - amount) < 0.01 ? '★ EXACT MATCH — ' : '';
                return `<option value="${v.id}">${exactTag}${ERP.escapeHtml(v.voucher_no)} | ${ERP.formatDateGB(v.voucher_date)} | ${ERP.escapeHtml(v.party_name)} | ${ERP.formatINR(v.amount)}</option>`;
            }).join('');

        sel.value = entry.matched_voucher_id || '';
        document.getElementById('match-unreconcile-btn')?.classList.toggle('hidden', !entry.is_reconciled);
        document.getElementById('pb-match-modal').classList.remove('hidden');
    }

    document.getElementById('match-confirm-btn')?.addEventListener('click', async () => {
        if (!activeMatchEntry) return;
        const voucherId = document.getElementById('match-voucher-select').value || null;

        try {
            const { error } = await ERP.supabase
                .from('bank_passbook_entries')
                .update({
                    matched_voucher_id: voucherId,
                    is_reconciled: true,
                    reconciled_by: ERP.getDisplayName(),
                    reconciled_at: new Date().toISOString()
                })
                .eq('id', activeMatchEntry.id);
            if (error) throw error;

            await ERP.logActivity('BRS Reconciled', `Reconciled bank entry (${ERP.formatDateGB(activeMatchEntry.txn_date)} — ${activeMatchEntry.narration}).`);
            document.getElementById('pb-match-modal').classList.add('hidden');
            ERP.toast('Bank entry reconciled!', 'success');
            await reloadAllPassbookData();
        } catch (err) {
            ERP.toast(err.message || 'Failed to reconcile bank entry.', 'error');
        }
    });

    document.getElementById('match-unreconcile-btn')?.addEventListener('click', async () => {
        if (!activeMatchEntry) return;
        try {
            const { error } = await ERP.supabase
                .from('bank_passbook_entries')
                .update({
                    matched_voucher_id: null,
                    is_reconciled: false,
                    reconciled_by: null,
                    reconciled_at: null
                })
                .eq('id', activeMatchEntry.id);
            if (error) throw error;

            document.getElementById('pb-match-modal').classList.add('hidden');
            ERP.toast('Marked as unreconciled.', 'info');
            await reloadAllPassbookData();
        } catch (err) {
            ERP.toast(err.message || 'Could not update reconciliation status.', 'error');
        }
    });

    // ---- Modal 4: Attach Scanned Physical Bank Passbook / Statement PDF ----
    document.getElementById('pb-scan-btn')?.addEventListener('click', () => {
        if (!getSelectedBankId()) {
            ERP.toast('Register and select a bank account first.', 'warn');
            return;
        }
        document.getElementById('pb-scan-form').reset();
        document.getElementById('scan-month-input').value = document.getElementById('pb-month-filter').value || ERP.getTodayISO().slice(0, 7);
        document.getElementById('pb-scan-modal').classList.remove('hidden');
    });

    document.getElementById('pb-scan-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const bankId = getSelectedBankId();
        const monthVal = document.getElementById('scan-month-input').value;
        const file = document.getElementById('scan-file-input').files[0];
        if (!bankId || !monthVal || !file) return;

        const matchingRows = passbookEntries.filter(r =>
            r.bank_account_id === bankId && (r.statement_month || String(r.txn_date).slice(0, 7)) === monthVal
        );
        if (matchingRows.length === 0) {
            ERP.toast(`No passbook entries exist for ${monthVal} yet. Import or add at least one entry for that month first.`, 'warn', 4800);
            return;
        }

        const btn = document.getElementById('scan-upload-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Uploading...';

        try {
            const uploaded = await ERP.uploadPrivateFile(`passbooks/${bankId}`, file);
            const ids = matchingRows.map(r => r.id);
            const { error } = await ERP.supabase
                .from('bank_passbook_entries')
                .update({ scan_file_path: uploaded.path })
                .in('id', ids);
            if (error) throw error;

            await ERP.logActivity('Passbook Scan Archived', `Uploaded scanned passbook/statement for ${bankMap[bankId]?.account_name} (${monthVal}).`);
            document.getElementById('pb-scan-modal').classList.add('hidden');
            ERP.toast(`Scanned statement archived for ${monthVal}!`, 'success');
            await reloadAllPassbookData();
        } catch (err) {
            console.error('Scan upload error:', err);
            ERP.toast(err.message || 'Failed to upload scanned passbook.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // ---- Lock / Unlock Monthly BRS (Chairman / Approver) ----
    document.getElementById('pb-lock-month-btn')?.addEventListener('click', async () => {
        if (!canApproveLock) return;
        const data = computeBankPassbookView();
        if (!data.bank || !data.monthFilter) return;

        const targetLocked = !data.isMonthLocked;
        const msg = targetLocked
            ? `Lock BRS for ${data.bank.account_name} (${data.monthFilter})?\n\nOnce locked, entries in this month cannot be edited or deleted unless unlocked by the Chairman.`
            : `Unlock BRS for ${data.bank.account_name} (${data.monthFilter})?`;
        if (!confirm(msg)) return;

        try {
            const ids = passbookEntries
                .filter(e => e.bank_account_id === data.bank.id && (e.statement_month || String(e.txn_date).slice(0, 7)) === data.monthFilter)
                .map(e => e.id);
            const { error } = await ERP.supabase
                .from('bank_passbook_entries')
                .update({ is_month_locked: targetLocked })
                .in('id', ids);
            if (error) throw error;

            await ERP.logActivity('Monthly BRS Lock', `${targetLocked ? 'Locked' : 'Unlocked'} BRS for ${data.bank.account_name} (${data.monthFilter}).`);
            ERP.toast(`BRS for ${data.monthFilter} is now ${targetLocked ? 'LOCKED' : 'UNLOCKED'}.`, 'success');
            await reloadAllPassbookData();
        } catch (err) {
            ERP.toast(err.message || 'Failed to update BRS lock.', 'error');
        }
    });

    // ---- Bank Passbook Print / PDF / Excel Exports ----
    document.getElementById('pb-print-btn')?.addEventListener('click', async () => {
        const data = computeBankPassbookView();
        if (!data.bank) return;

        const bodyHtml = `
            <table style="margin-bottom:12px;">
                <tbody>
                    <tr>
                        <th>Bank &amp; Account Name</th><td>${ERP.escapeHtml(data.bank.account_name)} (${ERP.escapeHtml(data.bank.bank_name)})</td>
                        <th>Account No. / IFSC</th><td>${ERP.escapeHtml(data.bank.account_number)} / ${ERP.escapeHtml(data.bank.ifsc_code)}</td>
                    </tr>
                    <tr>
                        <th>Period</th><td>${data.monthFilter ? `Month: ${ERP.escapeHtml(data.monthFilter)}` : `Full FY ${ERP.escapeHtml(ERP.activeFy)}`}</td>
                        <th>BRS Variance</th><td><strong>${Math.abs(data.variance) < 0.01 ? '₹0.00 (Matched)' : ERP.formatINR(data.variance)}</strong></td>
                    </tr>
                </tbody>
            </table>
            <table>
                <thead>
                    <tr><th>Date</th><th>Narration</th><th>Ref No.</th><th class="num">Withdrawal (Dr ₹)</th><th class="num">Deposit (Cr ₹)</th><th class="num">Balance (₹)</th><th>BRS</th></tr>
                </thead>
                <tbody>
                    <tr><td>—</td><td>Opening Balance Brought Forward</td><td>B/F</td><td class="num">—</td><td class="num">—</td><td class="num"><strong>${ERP.formatINR(data.opening)}</strong></td><td>—</td></tr>
                    ${data.rows.map(r => `
                        <tr>
                            <td>${ERP.formatDateGB(r.entry.txn_date)}</td>
                            <td>${ERP.escapeHtml(r.entry.narration)}</td>
                            <td>${ERP.escapeHtml(r.entry.ref_no || '—')}</td>
                            <td class="num">${r.wdr > 0 ? ERP.formatINR(r.wdr) : '—'}</td>
                            <td class="num">${r.dep > 0 ? ERP.formatINR(r.dep) : '—'}</td>
                            <td class="num">${ERP.formatINR(r.running)}</td>
                            <td>${r.entry.is_reconciled ? 'Reconciled' : 'Pending'}</td>
                        </tr>`).join('')}
                    <tr>
                        <th colspan="3" class="num">CLOSING TOTALS</th>
                        <th class="num">${ERP.formatINR(data.withdrawals)}</th>
                        <th class="num">${ERP.formatINR(data.deposits)}</th>
                        <th class="num">${ERP.formatINR(data.closing)}</th>
                        <th></th>
                    </tr>
                </tbody>
            </table>`;

        await ERP.openOfficialPrintWindow({
            title: `BANK PASSBOOK & BRS STATEMENT`,
            docCode: `BRS-${data.monthFilter || `FY${ERP.activeFy}`}`,
            subtitle: `${data.bank.account_name} • ${data.bank.bank_name} (${data.bank.branch || 'Branch'})`,
            bodyHtml,
            qrText: `NHF|PASSBOOK|${data.bank.account_number.slice(-4)}|CLOSE:${data.closing.toFixed(2)}`,
            signatures: ['Prepared By (Treasurer)', 'Verified By (Secretary)', 'Approved By (Chairman)']
        });
    });

    document.getElementById('pb-pdf-btn')?.addEventListener('click', () => {
        const data = computeBankPassbookView();
        if (!data.bank || !window.jspdf || !window.jspdf.jsPDF) return;
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const startY = ERP.drawPdfLetterhead(
            doc,
            `Bank Passbook & BRS — ${data.bank.account_name}`,
            `${data.bank.bank_name} | A/C: ${data.bank.account_number} | IFSC: ${data.bank.ifsc_code} | Period: ${data.monthFilter || `FY ${ERP.activeFy}`}`
        );

        const body = [
            ['—', 'Opening Balance Brought Forward', 'B/F', '', '', ERP.formatINR(data.opening, false), ''],
            ...data.rows.map(r => [
                ERP.formatDateGB(r.entry.txn_date),
                r.entry.narration,
                r.entry.ref_no || '',
                r.wdr > 0 ? ERP.formatINR(r.wdr, false) : '',
                r.dep > 0 ? ERP.formatINR(r.dep, false) : '',
                ERP.formatINR(r.running, false),
                r.entry.is_reconciled ? 'Yes' : 'No'
            ]),
            ['', 'TOTALS & CLOSING BALANCE', '', ERP.formatINR(data.withdrawals, false), ERP.formatINR(data.deposits, false), ERP.formatINR(data.closing, false), '']
        ];

        doc.autoTable({
            startY,
            head: [['Date', 'Narration', 'Ref', 'Withdrawal', 'Deposit', 'Balance (INR)', 'BRS']],
            body,
            theme: 'grid',
            styles: { fontSize: 7.5, cellPadding: 2.1 },
            headStyles: { fillColor: [15, 23, 42], textColor: 255 },
            columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } }
        });

        const fname = `NHF_BankPassbook_${data.bank.account_number.slice(-4)}_${data.monthFilter || `FY${ERP.activeFy}`}.pdf`;
        doc.save(fname);
        ERP.logActivity('Passbook PDF Export', `Downloaded ${fname}`);
    });

    document.getElementById('pb-excel-btn')?.addEventListener('click', () => {
        const data = computeBankPassbookView();
        if (!data.bank) return;
        const rows = [
            { Date: '—', Narration: 'Opening Balance Brought Forward', Ref: 'B/F', 'Withdrawal (INR)': 0, 'Deposit (INR)': 0, 'Balance (INR)': data.opening, Reconciled: '' },
            ...data.rows.map(r => ({
                Date: ERP.formatDateGB(r.entry.txn_date),
                Narration: r.entry.narration,
                Ref: r.entry.ref_no || '',
                'Withdrawal (INR)': r.wdr,
                'Deposit (INR)': r.dep,
                'Balance (INR)': r.running,
                Reconciled: r.entry.is_reconciled ? 'Yes' : 'No'
            }))
        ];
        ERP.exportToExcel(rows, 'Bank_Passbook', `NHF_BankPassbook_${data.bank.account_number.slice(-4)}_FY${ERP.activeFy}.xlsx`);
    });

    // =========================================================================
    // TAB 2: ORGANIZATION BANK ACCOUNTS CRUD
    // =========================================================================
    const bankForm = document.getElementById('bank-account-form');

    function resetBankForm() {
        bankForm?.reset();
        document.getElementById('ba-edit-id').value = '';
        document.getElementById('bank-form-title').innerHTML = '<i class="fa-solid fa-plus-circle text-emerald"></i> Register / Edit NGO Bank Account';
        document.getElementById('cancel-bank-edit-btn')?.classList.add('hidden');
    }

    document.getElementById('cancel-bank-edit-btn')?.addEventListener('click', resetBankForm);

    function renderBankAccountsTable() {
        const tbody = document.getElementById('bank-accounts-tbody');
        if (!tbody) return;

        if (bankList.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><i class="fa-solid fa-landmark"></i>No organization bank accounts registered yet.</div></td></tr>';
            return;
        }

        tbody.innerHTML = bankList.map(b => `
            <tr>
                <td>
                    <div class="fw-700">${ERP.escapeHtml(b.account_name)}</div>
                    <small class="text-muted">${ERP.escapeHtml(b.bank_name)}</small>
                </td>
                <td>
                    <div><span class="ref-badge">${ERP.escapeHtml(b.account_number)}</span></div>
                    <small class="text-muted">IFSC: ${ERP.escapeHtml(b.ifsc_code)}</small>
                </td>
                <td>
                    <div>${ERP.escapeHtml(b.branch || '—')}</div>
                    <small class="text-muted">${ERP.escapeHtml(b.authorized_signatories || '')}</small>
                </td>
                <td>${ERP.escapeHtml(b.account_type)}</td>
                <td class="num-col">${ERP.formatINR(b.opening_balance)}</td>
                <td><span class="status-pill ${b.is_active ? 'status-active' : 'status-draft'}">${b.is_active ? 'Active' : 'Inactive'}</span></td>
                <td>
                    ${canManage ? `
                        <div class="action-group">
                            <button type="button" class="btn btn-outline btn-sm edit-bank-btn" data-id="${b.id}"><i class="fa-solid fa-pen"></i></button>
                            <button type="button" class="btn ${b.is_active ? 'btn-warning' : 'btn-emerald'} btn-sm toggle-bank-btn" data-id="${b.id}" title="${b.is_active ? 'Deactivate' : 'Activate'}"><i class="fa-solid ${b.is_active ? 'fa-ban' : 'fa-check'}"></i></button>
                        </div>
                    ` : '<span class="text-muted">View Only</span>'}
                </td>
            </tr>`).join('');
    }

    bankForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!canManage) return;

        const editId = document.getElementById('ba-edit-id').value;
        const payload = {
            account_name: document.getElementById('ba-name').value.trim(),
            bank_name: document.getElementById('ba-bank-name').value.trim(),
            account_number: document.getElementById('ba-acc-no').value.trim(),
            ifsc_code: document.getElementById('ba-ifsc').value.trim().toUpperCase(),
            branch: document.getElementById('ba-branch').value.trim(),
            account_type: document.getElementById('ba-type').value,
            opening_balance: parseFloat(document.getElementById('ba-opening').value) || 0,
            coa_id: document.getElementById('ba-coa').value || null,
            authorized_signatories: document.getElementById('ba-signatories').value.trim()
        };

        const btn = document.getElementById('save-bank-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            if (editId) {
                const { error } = await ERP.supabase.from('bank_accounts').update(payload).eq('id', editId);
                if (error) throw error;
                await ERP.logActivity('Bank Account Updated', `Updated NGO bank account: ${payload.account_name} (${payload.bank_name})`);
            } else {
                const { error } = await ERP.supabase.from('bank_accounts').insert([payload]);
                if (error) throw error;
                await ERP.logActivity('Bank Account Added', `Registered NGO bank account: ${payload.account_name} (${payload.bank_name})`);
            }

            ERP.toast('Bank account saved!', 'success');
            resetBankForm();
            await reloadAllPassbookData();
        } catch (err) {
            console.error('Save bank error:', err);
            ERP.toast(err.message || 'Could not save bank account.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('bank-accounts-tbody')?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.edit-bank-btn');
        const toggleBtn = e.target.closest('.toggle-bank-btn');

        if (editBtn) {
            const b = bankMap[editBtn.dataset.id];
            if (!b) return;
            document.getElementById('ba-edit-id').value = b.id;
            document.getElementById('bank-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Bank Account — ${ERP.escapeHtml(b.account_name)}`;
            document.getElementById('cancel-bank-edit-btn')?.classList.remove('hidden');
            document.getElementById('ba-name').value = b.account_name || '';
            document.getElementById('ba-bank-name').value = b.bank_name || '';
            document.getElementById('ba-acc-no').value = b.account_number || '';
            document.getElementById('ba-ifsc').value = b.ifsc_code || '';
            document.getElementById('ba-branch').value = b.branch || '';
            document.getElementById('ba-type').value = b.account_type || 'Savings';
            document.getElementById('ba-opening').value = Number(b.opening_balance || 0);
            document.getElementById('ba-coa').value = b.coa_id || '';
            document.getElementById('ba-signatories').value = b.authorized_signatories || '';
            bankForm?.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (toggleBtn) {
            const b = bankMap[toggleBtn.dataset.id];
            if (!b) return;
            try {
                const { error } = await ERP.supabase.from('bank_accounts').update({ is_active: !b.is_active }).eq('id', b.id);
                if (error) throw error;
                await ERP.logActivity('Bank Account Status', `${!b.is_active ? 'Activated' : 'Deactivated'} ${b.account_name}`);
                ERP.toast(`Bank account ${!b.is_active ? 'activated' : 'deactivated'}.`, 'success');
                await reloadAllPassbookData();
            } catch (err) {
                ERP.toast('Failed to update bank status.', 'error');
            }
        }
    });

    // =========================================================================
    // TAB 3: MEMBER CONTRIBUTION PASSBOOKS
    // =========================================================================
    function populateMemberDropdown() {
        const sel = document.getElementById('mp-member-select');
        if (!sel) return;
        const q = (document.getElementById('mp-search')?.value || '').trim().toLowerCase();
        const prev = sel.value;

        const filtered = memberList.filter(m => {
            if (!q) return true;
            return [m.member_id, m.full_name, m.phone, m.category].join(' ').toLowerCase().includes(q);
        });

        sel.innerHTML = '<option value="" disabled selected>-- Select a Member --</option>' +
            filtered.map(m => `<option value="${m.id}">${ERP.escapeHtml(m.member_id)} — ${ERP.escapeHtml(m.full_name)} (${ERP.escapeHtml(m.category || 'Member')})</option>`).join('');

        if (prev && filtered.some(m => String(m.id) === String(prev))) {
            sel.value = prev;
        }
    }

    document.getElementById('mp-search')?.addEventListener('input', populateMemberDropdown);

    function getMemberPassbookData() {
        const selVal = document.getElementById('mp-member-select')?.value;
        const scope = document.getElementById('mp-scope-filter')?.value || 'all_time';
        const member = memberMap[selVal] || null;

        if (!member) return { member: null, scope, rows: [], total: 0 };

        const targetIdLower = String(member.member_id || '').trim().toLowerCase();
        const matching = allMemberReceipts.filter(r => {
            if (String(r.linked_member_id || '').trim().toLowerCase() !== targetIdLower) return false;
            if (scope === 'active_fy' && r.fy_code !== ERP.activeFy) return false;
            return true;
        });

        let cumulative = 0;
        const rows = matching.map(r => {
            const amt = Number(r.amount || 0);
            cumulative += amt;
            return { receipt: r, amount: amt, cumulative };
        });

        return { member, scope, rows, total: cumulative };
    }

    function renderMemberPassbook() {
        const data = getMemberPassbookData();
        activeMember = data.member;

        const card = document.getElementById('mp-member-card');
        const tbody = document.getElementById('mp-tbody');
        const actionBtns = ['mp-print-btn', 'mp-pdf-btn', 'mp-excel-btn'];

        actionBtns.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.disabled = !data.member;
        });
        const emailBtn = document.getElementById('mp-email-btn');
        if (emailBtn) emailBtn.disabled = !(data.member && data.member.email);

        if (!data.member) {
            card?.classList.add('hidden');
            if (tbody) {
                tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><i class="fa-solid fa-address-book"></i>Select a member above to view their chronological contribution, subscription &amp; donation passbook.</div></td></tr>';
            }
            return;
        }

        const m = data.member;
        card?.classList.remove('hidden');
        document.getElementById('mp-photo').src = m.photo_url || 'https://via.placeholder.com/60';
        document.getElementById('mp-name').textContent = m.full_name;
        document.getElementById('mp-id-badge').textContent = m.member_id;

        const stPill = document.getElementById('mp-status-pill');
        stPill.className = `status-pill status-${m.status === 'active' ? 'active' : (m.status === 'expired' ? 'returned' : 'reversed')}`;
        stPill.textContent = m.status || 'Active';

        document.getElementById('mp-meta-line').textContent =
            `${m.category || 'Member'}${m.role ? ` (${m.role})` : ''} • Phone: ${m.phone || '—'} • Email: ${m.email || '—'} • Valid Until: ${m.date_of_expiry ? ERP.formatDateGB(m.date_of_expiry) : 'Lifetime'}`;
        document.getElementById('mp-total-contributed').textContent = ERP.formatINR(data.total);
        document.getElementById('mp-txn-count').textContent = `${data.rows.length} verified receipt(s) (${data.scope === 'active_fy' ? `FY ${ERP.activeFy}` : 'All-Time'})`;

        if (!tbody) return;
        if (data.rows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><i class="fa-solid fa-receipt"></i>No contributions linked to this Member ID yet. Link Member IDs when creating Receipt Vouchers in the Treasurer suite.</div></td></tr>';
            return;
        }

        tbody.innerHTML = data.rows.map(r => {
            const rec = r.receipt;
            return `
                <tr>
                    <td style="white-space:nowrap;">${ERP.formatDateGB(rec.voucher_date)}</td>
                    <td><span class="ref-badge">${ERP.escapeHtml(rec.voucher_no)}</span></td>
                    <td>FY ${ERP.escapeHtml(rec.fy_code)}</td>
                    <td>
                        <div>${ERP.escapeHtml(rec.narration)}</div>
                        ${rec.event_tag ? `<small class="text-muted"><i class="fa-solid fa-tag"></i> ${ERP.escapeHtml(rec.event_tag)}</small>` : ''}
                    </td>
                    <td>${ERP.escapeHtml(rec.payment_mode)}${rec.instrument_no ? `<br><small class="text-muted">${ERP.escapeHtml(rec.instrument_no)}</small>` : ''}</td>
                    <td class="num-col cr-col">${ERP.formatINR(r.amount)}</td>
                    <td class="num-col fw-700">${ERP.formatINR(r.cumulative)}</td>
                </tr>`;
        }).join('');
    }

    document.getElementById('mp-member-select')?.addEventListener('change', renderMemberPassbook);
    document.getElementById('mp-scope-filter')?.addEventListener('change', renderMemberPassbook);

    // Member Passbook Exports & Email
    document.getElementById('mp-print-btn')?.addEventListener('click', async () => {
        const data = getMemberPassbookData();
        if (!data.member) return;
        const m = data.member;

        const bodyHtml = `
            <table style="margin-bottom:14px;">
                <tbody>
                    <tr><th>Member Name</th><td><strong>${ERP.escapeHtml(m.full_name)}</strong></td><th>Member ID</th><td><strong>${ERP.escapeHtml(m.member_id)}</strong></td></tr>
                    <tr><th>Category / Role</th><td>${ERP.escapeHtml(m.category || '—')}${m.role ? ` (${ERP.escapeHtml(m.role)})` : ''}</td><th>Status / Expiry</th><td>${ERP.escapeHtml((m.status || '').toUpperCase())} / ${m.date_of_expiry ? ERP.formatDateGB(m.date_of_expiry) : 'Lifetime'}</td></tr>
                    <tr><th>Contact</th><td>${ERP.escapeHtml([m.phone, m.email].filter(Boolean).join(' • ') || '—')}</td><th>Total Contributed</th><td class="num"><strong>${ERP.formatINR(data.total)}</strong></td></tr>
                </tbody>
            </table>
            <table>
                <thead><tr><th>Date</th><th>Receipt No.</th><th>FY</th><th>Particulars</th><th>Mode</th><th class="num">Amount (₹)</th><th class="num">Cumulative (₹)</th></tr></thead>
                <tbody>
                    ${data.rows.map(r => `
                        <tr>
                            <td>${ERP.formatDateGB(r.receipt.voucher_date)}</td>
                            <td>${ERP.escapeHtml(r.receipt.voucher_no)}</td>
                            <td>${ERP.escapeHtml(r.receipt.fy_code)}</td>
                            <td>${ERP.escapeHtml(r.receipt.narration)}</td>
                            <td>${ERP.escapeHtml(r.receipt.payment_mode)}</td>
                            <td class="num">${ERP.formatINR(r.amount)}</td>
                            <td class="num">${ERP.formatINR(r.cumulative)}</td>
                        </tr>`).join('') || '<tr><td colspan="7" style="text-align:center;">No contributions recorded</td></tr>'}
                </tbody>
            </table>`;

        await ERP.openOfficialPrintWindow({
            title: 'MEMBER CONTRIBUTION PASSBOOK',
            docCode: m.member_id,
            subtitle: `${m.full_name} • ${data.scope === 'active_fy' ? `FY ${ERP.activeFy}` : 'Complete Contribution History'}`,
            bodyHtml,
            qrText: `https://www.nhf.org.in/verify?id=${encodeURIComponent(m.member_id)}`,
            signatures: ['Treasurer (NHF)', 'Authorized Signatory (Chairman / Secretary)']
        });
    });

    document.getElementById('mp-pdf-btn')?.addEventListener('click', () => {
        const data = getMemberPassbookData();
        if (!data.member || !window.jspdf || !window.jspdf.jsPDF) return;
        const m = data.member;
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const startY = ERP.drawPdfLetterhead(
            doc,
            `Member Contribution Passbook — ${m.full_name}`,
            `Member ID: ${m.member_id} | Category: ${m.category || 'Member'} | Total Contributed: ${ERP.formatINR(data.total)}`
        );

        doc.autoTable({
            startY,
            head: [['Date', 'Receipt No.', 'FY', 'Particulars', 'Mode', 'Amount (INR)', 'Cumulative']],
            body: data.rows.map(r => [
                ERP.formatDateGB(r.receipt.voucher_date),
                r.receipt.voucher_no,
                r.receipt.fy_code,
                r.receipt.narration,
                r.receipt.payment_mode,
                ERP.formatINR(r.amount, false),
                ERP.formatINR(r.cumulative, false)
            ]),
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2.2 },
            headStyles: { fillColor: [5, 150, 105], textColor: 255 },
            columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right', fontStyle: 'bold' } }
        });

        const fname = `NHF_MemberPassbook_${m.member_id}.pdf`;
        doc.save(fname);
        ERP.logActivity('Member Passbook Export', `Downloaded ${fname}`);
    });

    document.getElementById('mp-email-btn')?.addEventListener('click', async () => {
        const data = getMemberPassbookData();
        if (!data.member || !data.member.email) return;
        const m = data.member;

        const btn = document.getElementById('mp-email-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending...';

        const recentLines = data.rows.slice(-10).map(r =>
            `• ${ERP.formatDateGB(r.receipt.voucher_date)} | ${r.receipt.voucher_no} | ${ERP.formatINR(r.amount)} (${r.receipt.payment_mode})`
        ).join('\n');

        const res = await ERP.sendEmailNotification({
            to_email: m.email,
            to_name: m.full_name,
            subject: `Member Contribution Passbook Summary (${m.member_id}) | New Horizons Foundation`,
            email_title: 'Member Contribution Passbook Statement',
            member_id: m.member_id,
            reference_number: `PB-${ERP.activeFy}`,
            status_label: (m.status || 'ACTIVE').toUpperCase(),
            expiry_date: m.date_of_expiry ? ERP.formatDateGB(m.date_of_expiry) : 'Lifetime',
            id_card_link: '',
            message_body:
                `Dear ${m.full_name},\n\n` +
                `Here is your official New Horizons Foundation Contribution Passbook summary (${data.scope === 'active_fy' ? `FY ${ERP.activeFy}` : 'All-Time'}):\n\n` +
                `Member ID: ${m.member_id}\n` +
                `Total Verified Contributions: ${ERP.formatINR(data.total)} across ${data.rows.length} receipt(s)\n\n` +
                (recentLines ? `Recent Transactions:\n${recentLines}\n\n` : '') +
                `Thank you for your continued support and dedication to New Horizons Foundation!\n\n` +
                `Warm regards,\nTreasurer, New Horizons Foundation\nwww.nhf.org.in`
        });

        btn.disabled = false;
        btn.innerHTML = orig;

        if (res.sent) {
            await ERP.logActivity('Member Passbook Emailed', `Emailed passbook summary to ${m.email} (${m.member_id}).`);
            ERP.toast(`Passbook statement emailed to ${m.email}!`, 'success');
        } else {
            ERP.toast('Failed to email member passbook. Check EmailJS settings.', 'error');
        }
    });

    document.getElementById('mp-excel-btn')?.addEventListener('click', () => {
        const data = getMemberPassbookData();
        if (!data.member) return;
        const rows = data.rows.map(r => ({
            'Member ID': data.member.member_id,
            'Member Name': data.member.full_name,
            'Date': ERP.formatDateGB(r.receipt.voucher_date),
            'Receipt No': r.receipt.voucher_no,
            'FY': r.receipt.fy_code,
            'Particulars': r.receipt.narration,
            'Payment Mode': r.receipt.payment_mode,
            'Ref No': r.receipt.instrument_no || '',
            'Contribution (INR)': r.amount,
            'Cumulative Total (INR)': r.cumulative
        }));
        ERP.exportToExcel(rows, 'Member_Passbook', `NHF_MemberPassbook_${data.member.member_id}.xlsx`);
    });

    // =========================================================================
    // INITIAL LOAD
    // =========================================================================
    await reloadAllPassbookData();
});