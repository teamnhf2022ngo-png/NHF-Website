/* ============================================================================
   NHF GENERAL LEDGER & FINANCIAL STATEMENTS (office/ledger.js)
   Handles: Account-Wise General Ledger with Running Balance, Cash Book,
   Bank Book, Trial Balance, Income & Expenditure Account, Event-Wise Summary,
   Chart of Accounts CRUD, A4 Print, Vector PDF (AutoTable) & CA Excel Pack
   ============================================================================ */

document.addEventListener('DOMContentLoaded', async () => {
    const ERP = window.NHFOffice;
    if (!ERP) return;

    const ok = await ERP.init({
        moduleKey: 'ledger',
        requiredLevel: 'view',
        pageTitle: 'General Ledger & Statements',
        pageSubtitle: 'Double-entry books, Cash & Bank registers, Trial Balance, Income & Expenditure & CA Audit exports',
        pageIcon: 'fa-solid fa-book',
        onFyChange: () => reloadAllLedgerData()
    });
    if (!ok) return;

    // =========================================================================
    // STATE & PERMISSIONS
    // =========================================================================
    const permLevel = ERP.getPermLevel('ledger');
    const canManageCoa = ERP.hasPerm('ledger', 'manage');

    const ACCOUNT_TYPE_LABELS = {
        asset: 'Asset',
        liability: 'Liability',
        corpus: 'Corpus / Fund',
        income: 'Income',
        program_expense: 'Program Expense',
        admin_expense: 'Admin Expense'
    };

    let coaList = [];
    let coaMap = {};
    let bankList = [];
    let bankMap = {};
    let ledgerEntries = [];

    const permBadge = document.getElementById('ledger-perm-badge');
    if (permBadge) permBadge.textContent = `Access: ${permLevel.toUpperCase()}`;

    const coaFormEl = document.getElementById('coa-form');
    if (coaFormEl) coaFormEl.classList.toggle('hidden', !canManageCoa);

    // =========================================================================
    // TAB SWITCHING
    // =========================================================================
    document.querySelectorAll('.erp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.erp-tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.querySelectorAll('.lg-tab-panel').forEach(p => p.classList.add('hidden'));
            document.getElementById(btn.dataset.tab)?.classList.remove('hidden');
        });
    });

    // =========================================================================
    // ACCOUNTING HELPERS
    // =========================================================================
    function isDebitNormal(accountType) {
        return ['asset', 'program_expense', 'admin_expense'].includes(accountType);
    }

    function getCashCoa() {
        return coaList.find(c => c.code === '1001') || null;
    }

    function getBankCoaIds() {
        const ids = new Set();
        const primaryBankCoa = coaList.find(c => c.code === '1002');
        if (primaryBankCoa) ids.add(primaryBankCoa.id);
        bankList.forEach(b => {
            if (b.coa_id) ids.add(b.coa_id);
        });
        return ids;
    }

    function getAccountOpeningBalance(coa) {
        if (!coa) return 0;
        if (coa.code === '1001') {
            return Number(ERP.activeFyObj?.opening_cash ?? coa.opening_balance ?? 0);
        }
        if (coa.code === '1002') {
            return Number(ERP.activeFyObj?.opening_bank ?? coa.opening_balance ?? 0);
        }
        return Number(coa.opening_balance || 0);
    }

    function formatSignedBalance(amount, debitNormal) {
        const abs = Math.abs(amount);
        if (abs < 0.005) return `${ERP.formatINR(0)}`;
        const side = debitNormal
            ? (amount >= 0 ? 'Dr' : 'Cr')
            : (amount >= 0 ? 'Cr' : 'Dr');
        return `${ERP.formatINR(abs)} ${side}`;
    }

    // =========================================================================
    // LOAD DATA FROM SUPABASE
    // =========================================================================
    async function reloadAllLedgerData() {
        const glTbody = document.getElementById('gl-tbody');
        if (glTbody) {
            glTbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted"><i class="fa-solid fa-spinner fa-spin"></i> Loading double-entry ledger...</td></tr>';
        }

        try {
            const [
                { data: coas, error: coaErr },
                { data: banks, error: bankErr },
                { data: entries, error: entryErr }
            ] = await Promise.all([
                ERP.supabase.from('chart_of_accounts').select('*').order('code', { ascending: true }),
                ERP.supabase.from('bank_accounts').select('*').eq('is_active', true).order('account_name', { ascending: true }),
                ERP.supabase
                    .from('ledger_entries')
                    .select('*')
                    .eq('fy_code', ERP.activeFy)
                    .order('entry_date', { ascending: true })
                    .order('created_at', { ascending: true })
            ]);

            if (coaErr) throw coaErr;
            if (bankErr) throw bankErr;
            if (entryErr) throw entryErr;

            coaList = coas || [];
            coaMap = {};
            coaList.forEach(c => { coaMap[c.id] = c; });

            bankList = banks || [];
            bankMap = {};
            bankList.forEach(b => { bankMap[b.id] = b; });

            ledgerEntries = entries || [];

            populateDropdowns();
            updateOverviewKPIsAndIntegrity();
            renderGeneralLedger();
            renderCashBankBook();
            renderFinancialStatements();
            renderCoaTable();
        } catch (err) {
            console.error('Ledger load error:', err);
            ERP.toast('Failed to load ledger entries.', 'error');
            if (glTbody) {
                glTbody.innerHTML = '<tr><td colspan="7" class="text-center text-danger">Error loading ledger data.</td></tr>';
            }
        }
    }

    function populateDropdowns() {
        const glSel = document.getElementById('gl-coa-select');
        if (glSel) {
            const prev = glSel.value || 'all';
            glSel.innerHTML = '<option value="all">All Accounts (Full Journal Register)</option>' +
                coaList.map(c => `<option value="${c.id}">[${ERP.escapeHtml(c.code)}] ${ERP.escapeHtml(c.name)} (${ERP.escapeHtml(ACCOUNT_TYPE_LABELS[c.account_type] || c.account_type)})</option>`).join('');
            glSel.value = (prev === 'all' || coaMap[prev]) ? prev : 'all';
        }

        const bankSel = document.getElementById('cb-bank-select');
        if (bankSel) {
            const prev = bankSel.value || 'all';
            bankSel.innerHTML = '<option value="all">All Organization Bank Accounts</option>' +
                bankList.map(b => `<option value="${b.id}">${ERP.escapeHtml(b.account_name)} — ${ERP.escapeHtml(b.bank_name)} (${ERP.escapeHtml(b.account_number.slice(-4))})</option>`).join('');
            bankSel.value = (prev === 'all' || bankMap[prev]) ? prev : 'all';
        }

        const stmtFy = document.getElementById('stmt-fy-label');
        if (stmtFy) stmtFy.textContent = ERP.activeFy;
    }

    // =========================================================================
    // OVERVIEW KPIs & DOUBLE-ENTRY INTEGRITY CHECK
    // =========================================================================
    function updateOverviewKPIsAndIntegrity() {
        let totalDr = 0;
        let totalCr = 0;
        let totalIncome = 0;
        let totalExpense = 0;
        let cashDr = 0;
        let cashCr = 0;
        let bankDr = 0;
        let bankCr = 0;

        const cashCoa = getCashCoa();
        const bankCoaIds = getBankCoaIds();

        ledgerEntries.forEach(e => {
            const dr = Number(e.debit || 0);
            const cr = Number(e.credit || 0);
            totalDr += dr;
            totalCr += cr;

            const coa = coaMap[e.coa_id];
            if (cashCoa && e.coa_id === cashCoa.id) {
                cashDr += dr;
                cashCr += cr;
            }
            if (bankCoaIds.has(e.coa_id)) {
                bankDr += dr;
                bankCr += cr;
            }
            if (coa) {
                if (coa.account_type === 'income') {
                    totalIncome += (cr - dr);
                } else if (coa.account_type === 'program_expense' || coa.account_type === 'admin_expense') {
                    totalExpense += (dr - cr);
                }
            }
        });

        const openCash = Number(ERP.activeFyObj?.opening_cash || 0);
        const openBank = Number(ERP.activeFyObj?.opening_bank || 0);
        const closeCash = openCash + cashDr - cashCr;
        const closeBank = openBank + bankDr - bankCr;
        const netSurplus = totalIncome - totalExpense;

        document.getElementById('kpi-cash-balance').textContent = ERP.formatINR(closeCash);
        document.getElementById('kpi-cash-opening').textContent = `Opening: ${ERP.formatINR(openCash)}`;

        document.getElementById('kpi-bank-balance').textContent = ERP.formatINR(closeBank);
        document.getElementById('kpi-bank-opening').textContent = `Opening: ${ERP.formatINR(openBank)}`;

        const surplusEl = document.getElementById('kpi-net-surplus');
        surplusEl.textContent = ERP.formatINR(netSurplus);
        surplusEl.className = `kpi-value ${netSurplus >= 0 ? 'cr-col' : 'dr-col'}`;
        document.getElementById('kpi-income-expense-ratio').textContent = `Income ${ERP.formatINR(totalIncome)} vs Exp ${ERP.formatINR(totalExpense)}`;

        document.getElementById('kpi-entry-count').textContent = String(ledgerEntries.length);
        document.getElementById('kpi-coa-count').textContent = `${coaList.filter(c => c.is_active).length} active account heads`;

        // Double-Entry Balance Verification
        const diff = Math.abs(totalDr - totalCr);
        const balanced = diff < 0.01;
        const banner = document.getElementById('ledger-integrity-banner');
        const txt = document.getElementById('ledger-balance-check-text');
        if (banner && txt) {
            banner.className = `erp-banner ${balanced ? 'erp-banner-success' : 'erp-banner-danger'}`;
            txt.textContent = balanced
                ? `FY ${ERP.activeFy} Books Balanced — Total Debits (${ERP.formatINR(totalDr)}) = Total Credits (${ERP.formatINR(totalCr)}) across ${ledgerEntries.length} posted lines.`
                : `ALERT: Ledger Out of Balance by ${ERP.formatINR(diff)}! Total Dr: ${ERP.formatINR(totalDr)} vs Total Cr: ${ERP.formatINR(totalCr)}.`;
        }
    }

    // =========================================================================
    // TAB 1: GENERAL LEDGER (ACCOUNT-WISE & FULL JOURNAL)
    // =========================================================================
    function getFilteredGeneralLedger() {
        const selectedCoaId = document.getElementById('gl-coa-select')?.value || 'all';
        const fromDate = document.getElementById('gl-from-date')?.value || '';
        const toDate = document.getElementById('gl-to-date')?.value || '';
        const q = (document.getElementById('gl-search')?.value || '').trim().toLowerCase();

        const isSingleAccount = selectedCoaId !== 'all' && !!coaMap[selectedCoaId];
        const coa = isSingleAccount ? coaMap[selectedCoaId] : null;
        const debitNormal = coa ? isDebitNormal(coa.account_type) : true;

        // Compute Opening Balance Brought Forward (FY opening + any entries prior to fromDate)
        let broughtForward = coa ? getAccountOpeningBalance(coa) : 0;

        const matching = [];
        ledgerEntries.forEach(e => {
            if (isSingleAccount && e.coa_id !== selectedCoaId) return;

            if (isSingleAccount && fromDate && e.entry_date < fromDate) {
                const dr = Number(e.debit || 0);
                const cr = Number(e.credit || 0);
                broughtForward += debitNormal ? (dr - cr) : (cr - dr);
                return;
            }

            if (fromDate && e.entry_date < fromDate) return;
            if (toDate && e.entry_date > toDate) return;

            if (q) {
                const cObj = coaMap[e.coa_id];
                const hay = [
                    e.voucher_no, e.narration, e.event_tag,
                    cObj ? `${cObj.code} ${cObj.name}` : ''
                ].join(' ').toLowerCase();
                if (!hay.includes(q)) return;
            }

            matching.push(e);
        });

        let running = broughtForward;
        let periodDr = 0;
        let periodCr = 0;

        const computedRows = matching.map(e => {
            const dr = Number(e.debit || 0);
            const cr = Number(e.credit || 0);
            periodDr += dr;
            periodCr += cr;
            if (isSingleAccount) {
                running += debitNormal ? (dr - cr) : (cr - dr);
            }
            return {
                entry: e,
                coa: coaMap[e.coa_id] || null,
                dr,
                cr,
                runningBal: isSingleAccount ? running : null
            };
        });

        return {
            isSingleAccount,
            coa,
            debitNormal,
            broughtForward,
            periodDr,
            periodCr,
            closingBal: running,
            rows: computedRows
        };
    }

    function renderGeneralLedger() {
        const tbody = document.getElementById('gl-tbody');
        const tfoot = document.getElementById('gl-tfoot');
        const summaryStrip = document.getElementById('gl-account-summary');
        const runHdr = document.getElementById('gl-running-col-hdr');
        if (!tbody) return;

        const gl = getFilteredGeneralLedger();

        if (gl.isSingleAccount && gl.coa) {
            summaryStrip?.classList.remove('hidden');
            runHdr?.classList.remove('hidden');
            document.getElementById('gl-selected-title').textContent = `[${gl.coa.code}] ${gl.coa.name}`;
            document.getElementById('gl-selected-meta').textContent = `(${ACCOUNT_TYPE_LABELS[gl.coa.account_type] || gl.coa.account_type} • Opening/B/F: ${formatSignedBalance(gl.broughtForward, gl.debitNormal)})`;
            document.getElementById('gl-sum-dr').textContent = `Dr: ${ERP.formatINR(gl.periodDr)}`;
            document.getElementById('gl-sum-cr').textContent = `Cr: ${ERP.formatINR(gl.periodCr)}`;
            document.getElementById('gl-sum-close').textContent = `Closing: ${formatSignedBalance(gl.closingBal, gl.debitNormal)}`;
        } else {
            summaryStrip?.classList.add('hidden');
            runHdr?.classList.add('hidden');
        }

        const colSpan = gl.isSingleAccount ? 7 : 6;

        if (gl.rows.length === 0 && !gl.isSingleAccount) {
            tbody.innerHTML = `<tr><td colspan="${colSpan}"><div class="empty-state"><i class="fa-solid fa-book-open"></i>No ledger entries posted yet for FY ${ERP.escapeHtml(ERP.activeFy)}. Approve vouchers in the Treasurer module to auto-post entries.</div></td></tr>`;
            if (tfoot) tfoot.innerHTML = '';
            return;
        }

        let html = '';

        if (gl.isSingleAccount) {
            html += `
                <tr style="background:#f8fafc; font-weight:700;">
                    <td>—</td>
                    <td><span class="ref-badge">OPENING B/F</span></td>
                    <td>${ERP.escapeHtml(gl.coa.name)}</td>
                    <td>Opening Balance Brought Forward</td>
                    <td class="num-col">—</td>
                    <td class="num-col">—</td>
                    <td class="num-col">${ERP.escapeHtml(formatSignedBalance(gl.broughtForward, gl.debitNormal))}</td>
                </tr>`;
        }

        gl.rows.forEach(r => {
            const e = r.entry;
            html += `
                <tr>
                    <td style="white-space:nowrap;">${ERP.formatDateGB(e.entry_date)}</td>
                    <td><span class="ref-badge">${ERP.escapeHtml(e.voucher_no)}</span></td>
                    <td>
                        <div class="fw-700">${r.coa ? `[${ERP.escapeHtml(r.coa.code)}] ${ERP.escapeHtml(r.coa.name)}` : 'Account'}</div>
                        ${e.event_tag ? `<small class="text-muted"><i class="fa-solid fa-tag"></i> ${ERP.escapeHtml(e.event_tag)}</small>` : ''}
                    </td>
                    <td>${ERP.escapeHtml(e.narration)}</td>
                    <td class="num-col dr-col">${r.dr > 0 ? ERP.formatINR(r.dr) : '—'}</td>
                    <td class="num-col cr-col">${r.cr > 0 ? ERP.formatINR(r.cr) : '—'}</td>
                    ${gl.isSingleAccount ? `<td class="num-col">${ERP.escapeHtml(formatSignedBalance(r.runningBal, gl.debitNormal))}</td>` : ''}
                </tr>`;
        });

        tbody.innerHTML = html;

        if (tfoot) {
            tfoot.innerHTML = `
                <tr style="background:#f1f5f9; font-weight:800;">
                    <td colspan="4" class="text-right">PERIOD TOTALS</td>
                    <td class="num-col dr-col">${ERP.formatINR(gl.periodDr)}</td>
                    <td class="num-col cr-col">${ERP.formatINR(gl.periodCr)}</td>
                    ${gl.isSingleAccount ? `<td class="num-col text-primary">${ERP.escapeHtml(formatSignedBalance(gl.closingBal, gl.debitNormal))}</td>` : ''}
                </tr>`;
        }
    }

    ['gl-coa-select', 'gl-from-date', 'gl-to-date', 'gl-search'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(id === 'gl-search' ? 'input' : 'change', renderGeneralLedger);
    });

    // General Ledger Exports (Print A4, Vector PDF, Excel)
    document.getElementById('gl-print-btn')?.addEventListener('click', async () => {
        const gl = getFilteredGeneralLedger();
        const title = gl.isSingleAccount && gl.coa
            ? `GENERAL LEDGER — [${gl.coa.code}] ${gl.coa.name}`
            : `GENERAL LEDGER JOURNAL REGISTER`;

        const rowsHtml = (gl.isSingleAccount
            ? `<tr><td>—</td><td>OPENING B/F</td><td colspan="2">Opening Balance Brought Forward</td><td class="num">—</td><td class="num">—</td><td class="num"><strong>${ERP.escapeHtml(formatSignedBalance(gl.broughtForward, gl.debitNormal))}</strong></td></tr>`
            : '') +
            gl.rows.map(r => `
                <tr>
                    <td>${ERP.formatDateGB(r.entry.entry_date)}</td>
                    <td>${ERP.escapeHtml(r.entry.voucher_no)}</td>
                    <td>${r.coa ? `[${ERP.escapeHtml(r.coa.code)}] ${ERP.escapeHtml(r.coa.name)}` : '—'}</td>
                    <td>${ERP.escapeHtml(r.entry.narration)}${r.entry.event_tag ? ` [${ERP.escapeHtml(r.entry.event_tag)}]` : ''}</td>
                    <td class="num">${r.dr > 0 ? ERP.formatINR(r.dr) : '—'}</td>
                    <td class="num">${r.cr > 0 ? ERP.formatINR(r.cr) : '—'}</td>
                    ${gl.isSingleAccount ? `<td class="num">${ERP.escapeHtml(formatSignedBalance(r.runningBal, gl.debitNormal))}</td>` : ''}
                </tr>`).join('');

        const bodyHtml = `
            <table>
                <thead>
                    <tr>
                        <th>Date</th><th>Voucher No.</th><th>Account Head</th><th>Particulars</th>
                        <th class="num">Debit (₹)</th><th class="num">Credit (₹)</th>
                        ${gl.isSingleAccount ? '<th class="num">Balance (₹)</th>' : ''}
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
                <tfoot>
                    <tr>
                        <th colspan="4" class="num">TOTALS</th>
                        <th class="num">${ERP.formatINR(gl.periodDr)}</th>
                        <th class="num">${ERP.formatINR(gl.periodCr)}</th>
                        ${gl.isSingleAccount ? `<th class="num">${ERP.escapeHtml(formatSignedBalance(gl.closingBal, gl.debitNormal))}</th>` : ''}
                    </tr>
                </tfoot>
            </table>`;

        await ERP.openOfficialPrintWindow({
            title,
            docCode: `GL-FY${ERP.activeFy}`,
            subtitle: `Financial Year ${ERP.activeFy} • Double-Entry Official Register`,
            bodyHtml,
            qrText: `NHF|GL|FY${ERP.activeFy}|Dr:${gl.periodDr.toFixed(2)}|Cr:${gl.periodCr.toFixed(2)}`,
            signatures: ['Prepared By (Treasurer)', 'Verified By (Secretary)', 'Approved By (Chairman)']
        });
    });

    document.getElementById('gl-pdf-btn')?.addEventListener('click', () => {
        if (!window.jspdf || !window.jspdf.jsPDF) {
            ERP.toast('PDF library not loaded.', 'error');
            return;
        }
        const gl = getFilteredGeneralLedger();
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const title = gl.isSingleAccount && gl.coa
            ? `General Ledger: [${gl.coa.code}] ${gl.coa.name}`
            : `Full General Ledger Journal Register`;
        const startY = ERP.drawPdfLetterhead(doc, title, `Financial Year: FY ${ERP.activeFy} | Generated: ${new Date().toLocaleDateString('en-IN')}`);

        const head = gl.isSingleAccount
            ? [['Date', 'Voucher No.', 'Particulars / Event', 'Debit (INR)', 'Credit (INR)', 'Balance']]
            : [['Date', 'Voucher No.', 'Account Head', 'Particulars', 'Debit (INR)', 'Credit (INR)']];

        const body = [];
        if (gl.isSingleAccount) {
            body.push(['—', 'OPENING B/F', 'Opening Balance Brought Forward', '—', '—', formatSignedBalance(gl.broughtForward, gl.debitNormal)]);
        }
        gl.rows.forEach(r => {
            if (gl.isSingleAccount) {
                body.push([
                    ERP.formatDateGB(r.entry.entry_date),
                    r.entry.voucher_no,
                    `${r.entry.narration}${r.entry.event_tag ? ` (${r.entry.event_tag})` : ''}`,
                    r.dr > 0 ? ERP.formatINR(r.dr, false) : '',
                    r.cr > 0 ? ERP.formatINR(r.cr, false) : '',
                    formatSignedBalance(r.runningBal, gl.debitNormal)
                ]);
            } else {
                body.push([
                    ERP.formatDateGB(r.entry.entry_date),
                    r.entry.voucher_no,
                    r.coa ? `${r.coa.code} ${r.coa.name}` : '',
                    r.entry.narration,
                    r.dr > 0 ? ERP.formatINR(r.dr, false) : '',
                    r.cr > 0 ? ERP.formatINR(r.cr, false) : ''
                ]);
            }
        });

        body.push(gl.isSingleAccount
            ? ['', '', 'PERIOD TOTALS / CLOSING', ERP.formatINR(gl.periodDr, false), ERP.formatINR(gl.periodCr, false), formatSignedBalance(gl.closingBal, gl.debitNormal)]
            : ['', '', '', 'PERIOD TOTALS', ERP.formatINR(gl.periodDr, false), ERP.formatINR(gl.periodCr, false)]
        );

        doc.autoTable({
            startY,
            head,
            body,
            theme: 'grid',
            styles: { fontSize: 7.5, cellPadding: 2.2 },
            headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
            columnStyles: gl.isSingleAccount
                ? { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } }
                : { 4: { halign: 'right' }, 5: { halign: 'right' } }
        });

        const safeName = gl.isSingleAccount && gl.coa ? `NHF_Ledger_${gl.coa.code}_FY${ERP.activeFy}.pdf` : `NHF_GeneralLedger_FY${ERP.activeFy}.pdf`;
        doc.save(safeName);
        ERP.logActivity('Ledger PDF Export', `Downloaded ${safeName}`);
    });

    document.getElementById('gl-excel-btn')?.addEventListener('click', () => {
        const gl = getFilteredGeneralLedger();
        const rows = gl.rows.map(r => ({
            'Date': ERP.formatDateGB(r.entry.entry_date),
            'Voucher No': r.entry.voucher_no,
            'Account Code': r.coa?.code || '',
            'Account Name': r.coa?.name || '',
            'Narration': r.entry.narration,
            'Event / Project': r.entry.event_tag || '',
            'Debit (INR)': r.dr,
            'Credit (INR)': r.cr,
            ...(gl.isSingleAccount ? { 'Running Balance': formatSignedBalance(r.runningBal, gl.debitNormal) } : {})
        }));
        ERP.exportToExcel(rows, 'General_Ledger', `NHF_Ledger_FY${ERP.activeFy}.xlsx`);
    });

    // =========================================================================
    // TAB 2: CASH BOOK & BANK BOOK REGISTER
    // =========================================================================
    const cbBookType = document.getElementById('cb-book-type');
    const cbBankWrap = document.getElementById('cb-bank-select-wrap');
    const cbBankSelect = document.getElementById('cb-bank-select');

    function getCashBankData(overrideBookType = null, overrideBankId = 'all') {
        const bookType = overrideBookType || cbBookType?.value || 'cash';
        const selectedBankId = overrideBookType ? overrideBankId : (cbBankSelect?.value || 'all');
        const fromDate = overrideBookType ? '' : (document.getElementById('cb-from-date')?.value || '');
        const toDate = overrideBookType ? '' : (document.getElementById('cb-to-date')?.value || '');

        const cashCoa = getCashCoa();
        const bankCoaIds = getBankCoaIds();

        let openingBal = 0;
        if (bookType === 'cash') {
            openingBal = Number(ERP.activeFyObj?.opening_cash || 0);
        } else if (selectedBankId !== 'all' && bankMap[selectedBankId]) {
            openingBal = Number(bankMap[selectedBankId].opening_balance || 0);
        } else {
            openingBal = Number(ERP.activeFyObj?.opening_bank || 0);
        }

        let broughtForward = openingBal;
        const matched = [];

        ledgerEntries.forEach(e => {
            if (bookType === 'cash') {
                if (!cashCoa || e.coa_id !== cashCoa.id) return;
            } else {
                if (!bankCoaIds.has(e.coa_id)) return;
                if (selectedBankId !== 'all' && e.bank_account_id !== selectedBankId) return;
            }

            const dr = Number(e.debit || 0);
            const cr = Number(e.credit || 0);

            if (fromDate && e.entry_date < fromDate) {
                broughtForward += (dr - cr);
                return;
            }
            if (toDate && e.entry_date > toDate) return;

            matched.push(e);
        });

        let running = broughtForward;
        let totalIn = 0;
        let totalOut = 0;

        const rows = matched.map(e => {
            const inflow = Number(e.debit || 0);
            const outflow = Number(e.credit || 0);
            totalIn += inflow;
            totalOut += outflow;
            running += (inflow - outflow);
            return { entry: e, inflow, outflow, running };
        });

        return {
            bookType,
            bookTitle: bookType === 'cash'
                ? 'Office Cash Book (1001 — Petty Cash)'
                : (selectedBankId !== 'all' && bankMap[selectedBankId]
                    ? `Bank Book — ${bankMap[selectedBankId].account_name} (${bankMap[selectedBankId].bank_name})`
                    : 'Organization Bank Book (All Bank Accounts)'),
            broughtForward,
            totalIn,
            totalOut,
            closingBal: running,
            rows
        };
    }

    function renderCashBankBook() {
        const bookType = cbBookType?.value || 'cash';
        cbBankWrap?.classList.toggle('hidden', bookType !== 'bank');

        const data = getCashBankData();

        document.getElementById('cb-kpi-open').textContent = ERP.formatINR(data.broughtForward);
        document.getElementById('cb-kpi-in').textContent = ERP.formatINR(data.totalIn);
        document.getElementById('cb-kpi-out').textContent = ERP.formatINR(data.totalOut);
        document.getElementById('cb-kpi-close').textContent = ERP.formatINR(data.closingBal);

        const tbody = document.getElementById('cb-tbody');
        if (!tbody) return;

        let html = `
            <tr style="background:#f8fafc; font-weight:700;">
                <td>—</td>
                <td><span class="ref-badge">OPENING B/F</span></td>
                <td>Opening Balance Brought Forward</td>
                <td class="num-col">—</td>
                <td class="num-col">—</td>
                <td class="num-col">${ERP.formatINR(data.broughtForward)}</td>
            </tr>`;

        if (data.rows.length === 0) {
            html += `<tr><td colspan="6" class="text-center text-muted" style="padding:22px;">No transactions recorded in this book for the selected period.</td></tr>`;
        } else {
            data.rows.forEach(r => {
                const bankName = r.entry.bank_account_id && bankMap[r.entry.bank_account_id]
                    ? ` • ${bankMap[r.entry.bank_account_id].account_name}`
                    : '';
                html += `
                    <tr>
                        <td style="white-space:nowrap;">${ERP.formatDateGB(r.entry.entry_date)}</td>
                        <td><span class="ref-badge">${ERP.escapeHtml(r.entry.voucher_no)}</span></td>
                        <td>
                            <div>${ERP.escapeHtml(r.entry.narration)}</div>
                            ${r.entry.event_tag || bankName ? `<small class="text-muted">${ERP.escapeHtml(r.entry.event_tag || '')}${ERP.escapeHtml(bankName)}</small>` : ''}
                        </td>
                        <td class="num-col cr-col">${r.inflow > 0 ? ERP.formatINR(r.inflow) : '—'}</td>
                        <td class="num-col dr-col">${r.outflow > 0 ? ERP.formatINR(r.outflow) : '—'}</td>
                        <td class="num-col fw-700">${ERP.formatINR(r.running)}</td>
                    </tr>`;
            });
        }

        html += `
            <tr style="background:#f1f5f9; font-weight:800;">
                <td colspan="3" class="text-right">CLOSING BALANCE / TOTALS</td>
                <td class="num-col cr-col">${ERP.formatINR(data.totalIn)}</td>
                <td class="num-col dr-col">${ERP.formatINR(data.totalOut)}</td>
                <td class="num-col text-primary">${ERP.formatINR(data.closingBal)}</td>
            </tr>`;

        tbody.innerHTML = html;
    }

    ['cb-book-type', 'cb-bank-select', 'cb-from-date', 'cb-to-date'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', renderCashBankBook);
    });

    // Cash / Bank Book Exports
    document.getElementById('cb-print-btn')?.addEventListener('click', async () => {
        const data = getCashBankData();
        const rowsHtml = `
            <tr><td>—</td><td>OPENING B/F</td><td>Opening Balance Brought Forward</td><td class="num">—</td><td class="num">—</td><td class="num"><strong>${ERP.formatINR(data.broughtForward)}</strong></td></tr>
            ${data.rows.map(r => `
                <tr>
                    <td>${ERP.formatDateGB(r.entry.entry_date)}</td>
                    <td>${ERP.escapeHtml(r.entry.voucher_no)}</td>
                    <td>${ERP.escapeHtml(r.entry.narration)}</td>
                    <td class="num">${r.inflow > 0 ? ERP.formatINR(r.inflow) : '—'}</td>
                    <td class="num">${r.outflow > 0 ? ERP.formatINR(r.outflow) : '—'}</td>
                    <td class="num">${ERP.formatINR(r.running)}</td>
                </tr>`).join('')}
            <tr>
                <th colspan="3" class="num">TOTALS &amp; CLOSING BALANCE</th>
                <th class="num">${ERP.formatINR(data.totalIn)}</th>
                <th class="num">${ERP.formatINR(data.totalOut)}</th>
                <th class="num">${ERP.formatINR(data.closingBal)}</th>
            </tr>`;

        await ERP.openOfficialPrintWindow({
            title: data.bookTitle.toUpperCase(),
            docCode: `${data.bookType.toUpperCase()}-FY${ERP.activeFy}`,
            subtitle: `Financial Year ${ERP.activeFy} • Official Day Book`,
            bodyHtml: `<table><thead><tr><th>Date</th><th>Voucher No.</th><th>Particulars</th><th class="num">Receipt (Dr ₹)</th><th class="num">Payment (Cr ₹)</th><th class="num">Balance (₹)</th></tr></thead><tbody>${rowsHtml}</tbody></table>`,
            qrText: `NHF|${data.bookType.toUpperCase()}BOOK|FY${ERP.activeFy}|CLOSE:${data.closingBal.toFixed(2)}`,
            signatures: ['Cashier / Treasurer', 'Verified By (Secretary)', 'Approved By (Chairman)']
        });
    });

    document.getElementById('cb-pdf-btn')?.addEventListener('click', () => {
        if (!window.jspdf || !window.jspdf.jsPDF) return;
        const data = getCashBankData();
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const startY = ERP.drawPdfLetterhead(doc, data.bookTitle, `Financial Year: FY ${ERP.activeFy}`);

        const body = [
            ['—', 'OPENING B/F', 'Opening Balance Brought Forward', '', '', ERP.formatINR(data.broughtForward, false)],
            ...data.rows.map(r => [
                ERP.formatDateGB(r.entry.entry_date),
                r.entry.voucher_no,
                r.entry.narration,
                r.inflow > 0 ? ERP.formatINR(r.inflow, false) : '',
                r.outflow > 0 ? ERP.formatINR(r.outflow, false) : '',
                ERP.formatINR(r.running, false)
            ]),
            ['', '', 'TOTALS & CLOSING BALANCE', ERP.formatINR(data.totalIn, false), ERP.formatINR(data.totalOut, false), ERP.formatINR(data.closingBal, false)]
        ];

        doc.autoTable({
            startY,
            head: [['Date', 'Voucher No.', 'Particulars', 'Receipt (Dr)', 'Payment (Cr)', 'Balance (INR)']],
            body,
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2.4 },
            headStyles: { fillColor: [15, 23, 42], textColor: 255 },
            columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } }
        });

        const file = `NHF_${data.bookType === 'cash' ? 'CashBook' : 'BankBook'}_FY${ERP.activeFy}.pdf`;
        doc.save(file);
        ERP.logActivity('Register PDF Export', `Downloaded ${file}`);
    });

    document.getElementById('cb-excel-btn')?.addEventListener('click', () => {
        const data = getCashBankData();
        const rows = [
            { Date: '—', 'Voucher No': 'OPENING B/F', Particulars: 'Opening Balance Brought Forward', 'Receipt (Dr INR)': 0, 'Payment (Cr INR)': 0, 'Running Balance (INR)': data.broughtForward },
            ...data.rows.map(r => ({
                Date: ERP.formatDateGB(r.entry.entry_date),
                'Voucher No': r.entry.voucher_no,
                Particulars: r.entry.narration,
                'Receipt (Dr INR)': r.inflow,
                'Payment (Cr INR)': r.outflow,
                'Running Balance (INR)': r.running
            }))
        ];
        ERP.exportToExcel(rows, data.bookType === 'cash' ? 'Cash_Book' : 'Bank_Book', `NHF_${data.bookType === 'cash' ? 'CashBook' : 'BankBook'}_FY${ERP.activeFy}.xlsx`);
    });

    // =========================================================================
    // TAB 3: TRIAL BALANCE, INCOME & EXPENDITURE & EVENT SUMMARY
    // =========================================================================
    function computeStatements() {
        const sumsByCoa = {};
        coaList.forEach(c => {
            sumsByCoa[c.id] = { coa: c, dr: 0, cr: 0 };
        });

        const eventBuckets = {};

        ledgerEntries.forEach(e => {
            const dr = Number(e.debit || 0);
            const cr = Number(e.credit || 0);
            if (!sumsByCoa[e.coa_id]) {
                sumsByCoa[e.coa_id] = { coa: coaMap[e.coa_id] || { code: '—', name: 'Unknown', account_type: 'asset' }, dr: 0, cr: 0 };
            }
            sumsByCoa[e.coa_id].dr += dr;
            sumsByCoa[e.coa_id].cr += cr;

            const coa = coaMap[e.coa_id];
            if (coa && ['income', 'program_expense', 'admin_expense'].includes(coa.account_type)) {
                const tag = (e.event_tag || '').trim() || 'General / Untagged';
                if (!eventBuckets[tag]) eventBuckets[tag] = { tag, income: 0, expense: 0 };
                if (coa.account_type === 'income') eventBuckets[tag].income += (cr - dr);
                else eventBuckets[tag].expense += (dr - cr);
            }
        });

        const tbRows = Object.values(sumsByCoa)
            .filter(x => x.dr > 0 || x.cr > 0)
            .sort((a, b) => String(a.coa.code).localeCompare(String(b.coa.code)));

        const totalTbDr = tbRows.reduce((s, r) => s + r.dr, 0);
        const totalTbCr = tbRows.reduce((s, r) => s + r.cr, 0);

        const incomeRows = [];
        const expenseRows = [];
        let totalProgramExp = 0;
        let totalAdminExp = 0;

        tbRows.forEach(r => {
            if (r.coa.account_type === 'income') {
                const net = r.cr - r.dr;
                if (Math.abs(net) > 0.005) incomeRows.push({ coa: r.coa, amount: net });
            } else if (r.coa.account_type === 'program_expense' || r.coa.account_type === 'admin_expense') {
                const net = r.dr - r.cr;
                if (Math.abs(net) > 0.005) {
                    expenseRows.push({ coa: r.coa, amount: net });
                    if (r.coa.account_type === 'program_expense') totalProgramExp += net;
                    else totalAdminExp += net;
                }
            }
        });

        const totalIncome = incomeRows.reduce((s, r) => s + r.amount, 0);
        const totalExpense = expenseRows.reduce((s, r) => s + r.amount, 0);
        const netSurplus = totalIncome - totalExpense;
        const programRatioPct = totalExpense > 0 ? ((totalProgramExp / totalExpense) * 100) : 0;

        const eventRows = Object.values(eventBuckets).sort((a, b) => (b.income + b.expense) - (a.income + a.expense));

        return {
            sumsByCoa,
            tbRows,
            totalTbDr,
            totalTbCr,
            balanced: Math.abs(totalTbDr - totalTbCr) < 0.01,
            incomeRows,
            expenseRows,
            totalIncome,
            totalExpense,
            totalProgramExp,
            totalAdminExp,
            netSurplus,
            programRatioPct,
            eventRows
        };
    }

    function renderFinancialStatements() {
        const s = computeStatements();

        // 1. Trial Balance
        const tbPill = document.getElementById('tb-status-pill');
        if (tbPill) {
            tbPill.className = `status-pill ${s.balanced ? 'status-approved' : 'status-overdue'}`;
            tbPill.textContent = s.balanced ? 'Balanced (Dr = Cr)' : 'Mismatch Detected';
        }

        const tbTbody = document.getElementById('tb-tbody');
        const tbTfoot = document.getElementById('tb-tfoot');
        if (tbTbody) {
            if (s.tbRows.length === 0) {
                tbTbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted" style="padding:20px;">No posted transactions in this Financial Year yet.</td></tr>';
                if (tbTfoot) tbTfoot.innerHTML = '';
            } else {
                tbTbody.innerHTML = s.tbRows.map(r => {
                    const drNorm = isDebitNormal(r.coa.account_type);
                    const net = drNorm ? (r.dr - r.cr) : (r.cr - r.dr);
                    return `
                        <tr>
                            <td><span class="ref-badge">${ERP.escapeHtml(r.coa.code)}</span></td>
                            <td class="fw-700">${ERP.escapeHtml(r.coa.name)}</td>
                            <td>${ERP.escapeHtml(ACCOUNT_TYPE_LABELS[r.coa.account_type] || r.coa.account_type)}</td>
                            <td class="num-col dr-col">${ERP.formatINR(r.dr)}</td>
                            <td class="num-col cr-col">${ERP.formatINR(r.cr)}</td>
                            <td class="num-col">${ERP.escapeHtml(formatSignedBalance(net, drNorm))}</td>
                        </tr>`;
                }).join('');

                if (tbTfoot) {
                    tbTfoot.innerHTML = `
                        <tr style="background:#f1f5f9; font-weight:800;">
                            <td colspan="3" class="text-right">TRIAL BALANCE TOTALS</td>
                            <td class="num-col dr-col">${ERP.formatINR(s.totalTbDr)}</td>
                            <td class="num-col cr-col">${ERP.formatINR(s.totalTbCr)}</td>
                            <td class="num-col">${s.balanced ? '₹0.00 Diff' : ERP.formatINR(Math.abs(s.totalTbDr - s.totalTbCr))}</td>
                        </tr>`;
                }
            }
        }

        // 2. Income & Expenditure
        const ratioPill = document.getElementById('ie-program-ratio-pill');
        if (ratioPill) {
            ratioPill.textContent = s.totalExpense > 0
                ? `Program Spend: ${s.programRatioPct.toFixed(1)}% | Admin: ${(100 - s.programRatioPct).toFixed(1)}%`
                : 'Program Ratio: No expenses yet';
        }

        const expTbody = document.getElementById('ie-expense-tbody');
        const incTbody = document.getElementById('ie-income-tbody');
        const grandSideTotal = Math.max(s.totalIncome, s.totalExpense);

        if (expTbody) {
            let expHtml = s.expenseRows.length > 0
                ? s.expenseRows.map(r => `
                    <tr>
                        <td>[${ERP.escapeHtml(r.coa.code)}] ${ERP.escapeHtml(r.coa.name)} <small class="text-muted">(${r.coa.account_type === 'program_expense' ? 'Program' : 'Admin'})</small></td>
                        <td class="num-col dr-col">${ERP.formatINR(r.amount)}</td>
                    </tr>`).join('')
                : '<tr><td colspan="2" class="text-muted text-center">No expenses posted</td></tr>';

            if (s.netSurplus > 0.005) {
                expHtml += `<tr style="background:#ecfdf5; font-weight:700;"><td>Excess of Income over Expenditure (Net Surplus)</td><td class="num-col cr-col">${ERP.formatINR(s.netSurplus)}</td></tr>`;
            }
            expHtml += `<tr style="background:#f1f5f9; font-weight:800;"><td>TOTAL</td><td class="num-col">${ERP.formatINR(grandSideTotal)}</td></tr>`;
            expTbody.innerHTML = expHtml;
        }

        if (incTbody) {
            let incHtml = s.incomeRows.length > 0
                ? s.incomeRows.map(r => `
                    <tr>
                        <td>[${ERP.escapeHtml(r.coa.code)}] ${ERP.escapeHtml(r.coa.name)}</td>
                        <td class="num-col cr-col">${ERP.formatINR(r.amount)}</td>
                    </tr>`).join('')
                : '<tr><td colspan="2" class="text-muted text-center">No income posted</td></tr>';

            if (s.netSurplus < -0.005) {
                incHtml += `<tr style="background:#fef2f2; font-weight:700;"><td>Excess of Expenditure over Income (Net Deficit)</td><td class="num-col dr-col">${ERP.formatINR(Math.abs(s.netSurplus))}</td></tr>`;
            }
            incHtml += `<tr style="background:#f1f5f9; font-weight:800;"><td>TOTAL</td><td class="num-col">${ERP.formatINR(grandSideTotal)}</td></tr>`;
            incTbody.innerHTML = incHtml;
        }

        // 3. Event / Project Summary
        const evTbody = document.getElementById('event-summary-tbody');
        if (evTbody) {
            if (s.eventRows.length === 0) {
                evTbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted" style="padding:18px;">No event/project tagged entries yet.</td></tr>';
            } else {
                evTbody.innerHTML = s.eventRows.map(ev => {
                    const net = ev.income - ev.expense;
                    return `
                        <tr>
                            <td class="fw-700">${ERP.escapeHtml(ev.tag)}</td>
                            <td class="num-col cr-col">${ERP.formatINR(ev.income)}</td>
                            <td class="num-col dr-col">${ERP.formatINR(ev.expense)}</td>
                            <td class="num-col ${net >= 0 ? 'cr-col' : 'dr-col'}">${ERP.formatINR(net)}</td>
                        </tr>`;
                }).join('');
            }
        }
    }

    // Statements Print A4
    document.getElementById('stmt-print-btn')?.addEventListener('click', async () => {
        const s = computeStatements();
        const tbHtml = s.tbRows.map(r => `
            <tr>
                <td>${ERP.escapeHtml(r.coa.code)}</td>
                <td>${ERP.escapeHtml(r.coa.name)}</td>
                <td>${ERP.escapeHtml(ACCOUNT_TYPE_LABELS[r.coa.account_type] || r.coa.account_type)}</td>
                <td class="num">${ERP.formatINR(r.dr)}</td>
                <td class="num">${ERP.formatINR(r.cr)}</td>
            </tr>`).join('');

        const ieHtml = `
            <tr><th colspan="2">INCOME &amp; RECEIPTS</th></tr>
            ${s.incomeRows.map(r => `<tr><td>[${ERP.escapeHtml(r.coa.code)}] ${ERP.escapeHtml(r.coa.name)}</td><td class="num">${ERP.formatINR(r.amount)}</td></tr>`).join('') || '<tr><td colspan="2">None</td></tr>'}
            <tr><th>TOTAL INCOME</th><th class="num">${ERP.formatINR(s.totalIncome)}</th></tr>
            <tr><th colspan="2">EXPENDITURE</th></tr>
            ${s.expenseRows.map(r => `<tr><td>[${ERP.escapeHtml(r.coa.code)}] ${ERP.escapeHtml(r.coa.name)}</td><td class="num">${ERP.formatINR(r.amount)}</td></tr>`).join('') || '<tr><td colspan="2">None</td></tr>'}
            <tr><th>TOTAL EXPENDITURE</th><th class="num">${ERP.formatINR(s.totalExpense)}</th></tr>
            <tr><th>NET ${s.netSurplus >= 0 ? 'SURPLUS' : 'DEFICIT'}</th><th class="num">${ERP.formatINR(Math.abs(s.netSurplus))}</th></tr>`;

        const bodyHtml = `
            <h3 style="margin:6px 0;">1. Trial Balance</h3>
            <table>
                <thead><tr><th>Code</th><th>Account Head</th><th>Category</th><th class="num">Debit (₹)</th><th class="num">Credit (₹)</th></tr></thead>
                <tbody>${tbHtml}</tbody>
                <tfoot><tr><th colspan="3" class="num">TOTALS</th><th class="num">${ERP.formatINR(s.totalTbDr)}</th><th class="num">${ERP.formatINR(s.totalTbCr)}</th></tr></tfoot>
            </table>
            <h3 style="margin:18px 0 6px;">2. Income &amp; Expenditure Account</h3>
            <table><tbody>${ieHtml}</tbody></table>`;

        await ERP.openOfficialPrintWindow({
            title: `FINANCIAL STATEMENTS — TRIAL BALANCE & INCOME-EXPENDITURE`,
            docCode: `FS-FY${ERP.activeFy}`,
            subtitle: `Financial Year ${ERP.activeFy} • Prepared for Board & Statutory Audit`,
            bodyHtml,
            qrText: `NHF|STATEMENTS|FY${ERP.activeFy}|INC:${s.totalIncome.toFixed(2)}|EXP:${s.totalExpense.toFixed(2)}`,
            signatures: ['Treasurer', 'Secretary', 'Chairman-Founder', 'Chartered Accountant (Audit Seal)']
        });
    });

    // Statements Vector Audit PDF
    document.getElementById('stmt-pdf-btn')?.addEventListener('click', () => {
        if (!window.jspdf || !window.jspdf.jsPDF) return;
        const s = computeStatements();
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        let y = ERP.drawPdfLetterhead(doc, `Financial Statements — FY ${ERP.activeFy}`, 'Trial Balance, Income & Expenditure Account & Project Summary');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.text('1. Trial Balance', 12, y);

        doc.autoTable({
            startY: y + 3,
            head: [['Code', 'Account Head', 'Category', 'Debit (INR)', 'Credit (INR)']],
            body: [
                ...s.tbRows.map(r => [r.coa.code, r.coa.name, ACCOUNT_TYPE_LABELS[r.coa.account_type] || r.coa.account_type, ERP.formatINR(r.dr, false), ERP.formatINR(r.cr, false)]),
                ['', 'TRIAL BALANCE TOTALS', '', ERP.formatINR(s.totalTbDr, false), ERP.formatINR(s.totalTbCr, false)]
            ],
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2.2 },
            headStyles: { fillColor: [15, 23, 42], textColor: 255 },
            columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' } }
        });

        y = doc.lastAutoTable.finalY + 10;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.text('2. Income & Expenditure Summary', 12, y);

        doc.autoTable({
            startY: y + 3,
            head: [['Section', 'Account Head', 'Amount (INR)']],
            body: [
                ...s.incomeRows.map(r => ['Income', `[${r.coa.code}] ${r.coa.name}`, ERP.formatINR(r.amount, false)]),
                ['TOTAL', 'Total Income / Receipts', ERP.formatINR(s.totalIncome, false)],
                ...s.expenseRows.map(r => ['Expense', `[${r.coa.code}] ${r.coa.name}`, ERP.formatINR(r.amount, false)]),
                ['TOTAL', 'Total Expenditure', ERP.formatINR(s.totalExpense, false)],
                ['NET', s.netSurplus >= 0 ? 'Net Surplus (Excess of Income)' : 'Net Deficit (Excess of Expenditure)', ERP.formatINR(Math.abs(s.netSurplus), false)]
            ],
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2.2 },
            headStyles: { fillColor: [5, 150, 105], textColor: 255 },
            columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } }
        });

        const filename = `NHF_Financial_Statements_FY${ERP.activeFy}.pdf`;
        doc.save(filename);
        ERP.logActivity('Audit PDF Export', `Downloaded ${filename}`);
    });

    // Multi-Sheet CA Audit Excel Pack (5 Worksheets in One Workbook)
    document.getElementById('stmt-ca-excel-btn')?.addEventListener('click', () => {
        if (typeof XLSX === 'undefined') {
            ERP.toast('SheetJS library not loaded.', 'error');
            return;
        }
        const s = computeStatements();
        const cashData = getCashBankData('cash');
        const bankData = getCashBankData('bank', 'all');

        const wb = XLSX.utils.book_new();

        const wsTB = XLSX.utils.json_to_sheet(s.tbRows.map(r => ({
            Code: r.coa.code,
            'Account Head': r.coa.name,
            Category: ACCOUNT_TYPE_LABELS[r.coa.account_type] || r.coa.account_type,
            'Total Debit (INR)': r.dr,
            'Total Credit (INR)': r.cr
        })));
        XLSX.utils.book_append_sheet(wb, wsTB, '1_Trial_Balance');

        const wsIE = XLSX.utils.json_to_sheet([
            ...s.incomeRows.map(r => ({ Type: 'Income', Code: r.coa.code, 'Account Head': r.coa.name, 'Amount (INR)': r.amount })),
            { Type: 'SUBTOTAL', Code: '', 'Account Head': 'Total Income', 'Amount (INR)': s.totalIncome },
            ...s.expenseRows.map(r => ({ Type: r.coa.account_type === 'program_expense' ? 'Program Expense' : 'Admin Expense', Code: r.coa.code, 'Account Head': r.coa.name, 'Amount (INR)': r.amount })),
            { Type: 'SUBTOTAL', Code: '', 'Account Head': 'Total Expenditure', 'Amount (INR)': s.totalExpense },
            { Type: 'RESULT', Code: '', 'Account Head': s.netSurplus >= 0 ? 'Net Surplus' : 'Net Deficit', 'Amount (INR)': s.netSurplus }
        ]);
        XLSX.utils.book_append_sheet(wb, wsIE, '2_Income_Expenditure');

        const wsCash = XLSX.utils.json_to_sheet([
            { Date: '—', 'Voucher No': 'OPENING B/F', Particulars: 'Opening Cash Balance', 'Receipt (Dr)': 0, 'Payment (Cr)': 0, Balance: cashData.broughtForward },
            ...cashData.rows.map(r => ({ Date: ERP.formatDateGB(r.entry.entry_date), 'Voucher No': r.entry.voucher_no, Particulars: r.entry.narration, 'Receipt (Dr)': r.inflow, 'Payment (Cr)': r.outflow, Balance: r.running }))
        ]);
        XLSX.utils.book_append_sheet(wb, wsCash, '3_Cash_Book');

        const wsBank = XLSX.utils.json_to_sheet([
            { Date: '—', 'Voucher No': 'OPENING B/F', Particulars: 'Opening Bank Balance', 'Deposit (Dr)': 0, 'Withdrawal (Cr)': 0, Balance: bankData.broughtForward },
            ...bankData.rows.map(r => ({ Date: ERP.formatDateGB(r.entry.entry_date), 'Voucher No': r.entry.voucher_no, Particulars: r.entry.narration, 'Deposit (Dr)': r.inflow, 'Withdrawal (Cr)': r.outflow, Balance: r.running }))
        ]);
        XLSX.utils.book_append_sheet(wb, wsBank, '4_Bank_Book');

        const wsFull = XLSX.utils.json_to_sheet(ledgerEntries.map(e => ({
            Date: ERP.formatDateGB(e.entry_date),
            'Voucher No': e.voucher_no,
            'Account Code': coaMap[e.coa_id]?.code || '',
            'Account Name': coaMap[e.coa_id]?.name || '',
            Narration: e.narration,
            'Event / Project': e.event_tag || '',
            'Debit (INR)': Number(e.debit || 0),
            'Credit (INR)': Number(e.credit || 0)
        })));
        XLSX.utils.book_append_sheet(wb, wsFull, '5_Full_General_Ledger');

        const fname = `NHF_CA_Audit_Pack_FY${ERP.activeFy}.xlsx`;
        XLSX.writeFile(wb, fname);
        ERP.logActivity('CA Audit Pack Export', `Exported 5-sheet CA Audit Pack: ${fname}`);
        ERP.toast(`Downloaded 5-sheet CA Audit Pack (${fname})!`, 'success');
    });

    // =========================================================================
    // TAB 4: CHART OF ACCOUNTS CRUD
    // =========================================================================
    function renderCoaTable() {
        const tbody = document.getElementById('coa-tbody');
        if (!tbody) return;
        const s = computeStatements();

        if (coaList.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">No accounts configured.</td></tr>';
            return;
        }

        tbody.innerHTML = coaList.map(c => {
            const totals = s.sumsByCoa[c.id] || { dr: 0, cr: 0 };
            return `
                <tr>
                    <td><span class="ref-badge">${ERP.escapeHtml(c.code)}</span></td>
                    <td>
                        <div class="fw-700">${ERP.escapeHtml(c.name)}</div>
                        ${c.is_system ? '<small class="text-muted"><i class="fa-solid fa-lock"></i> Core System Head</small>' : ''}
                    </td>
                    <td>${ERP.escapeHtml(ACCOUNT_TYPE_LABELS[c.account_type] || c.account_type)}</td>
                    <td>${ERP.escapeHtml(c.parent_group)}</td>
                    <td class="num-col dr-col">${ERP.formatINR(totals.dr)}</td>
                    <td class="num-col cr-col">${ERP.formatINR(totals.cr)}</td>
                    <td><span class="status-pill ${c.is_active ? 'status-active' : 'status-draft'}">${c.is_active ? 'Active' : 'Inactive'}</span></td>
                    <td>
                        ${canManageCoa ? `
                            <div class="action-group">
                                <button type="button" class="btn btn-outline btn-sm edit-coa-btn" data-id="${c.id}"><i class="fa-solid fa-pen"></i></button>
                                ${!c.is_system ? `<button type="button" class="btn ${c.is_active ? 'btn-warning' : 'btn-emerald'} btn-sm toggle-coa-btn" data-id="${c.id}" title="${c.is_active ? 'Deactivate' : 'Activate'}"><i class="fa-solid ${c.is_active ? 'fa-ban' : 'fa-check'}"></i></button>` : ''}
                            </div>
                        ` : '<span class="text-muted">View Only</span>'}
                    </td>
                </tr>`;
        }).join('');
    }

    function resetCoaForm() {
        coaFormEl?.reset();
        document.getElementById('coa-edit-id').value = '';
        document.getElementById('coa-code').readOnly = false;
        document.getElementById('coa-type').disabled = false;
        document.getElementById('coa-form-title').innerHTML = '<i class="fa-solid fa-plus-circle text-emerald"></i> Add / Edit Account Head';
        document.getElementById('cancel-coa-edit-btn')?.classList.add('hidden');
    }

    document.getElementById('cancel-coa-edit-btn')?.addEventListener('click', resetCoaForm);

    coaFormEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!canManageCoa) return;

        const editId = document.getElementById('coa-edit-id').value;
        const payload = {
            code: document.getElementById('coa-code').value.trim(),
            name: document.getElementById('coa-name').value.trim(),
            account_type: document.getElementById('coa-type').value,
            parent_group: document.getElementById('coa-group').value.trim(),
            opening_balance: parseFloat(document.getElementById('coa-opening').value) || 0
        };

        const btn = document.getElementById('save-coa-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        try {
            if (editId) {
                const { error } = await ERP.supabase.from('chart_of_accounts').update(payload).eq('id', editId);
                if (error) throw error;
                await ERP.logActivity('COA Updated', `Updated account head [${payload.code}] ${payload.name}`);
            } else {
                const { error } = await ERP.supabase.from('chart_of_accounts').insert([payload]);
                if (error) throw error;
                await ERP.logActivity('COA Added', `Created new account head [${payload.code}] ${payload.name}`);
            }

            ERP.toast('Chart of Accounts updated!', 'success');
            resetCoaForm();
            await reloadAllLedgerData();
        } catch (err) {
            console.error('COA save error:', err);
            ERP.toast(err.message || 'Could not save account head (check duplicate code).', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    document.getElementById('coa-tbody')?.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.edit-coa-btn');
        const toggleBtn = e.target.closest('.toggle-coa-btn');

        if (editBtn) {
            const c = coaMap[editBtn.dataset.id];
            if (!c) return;
            document.getElementById('coa-edit-id').value = c.id;
            document.getElementById('coa-code').value = c.code;
            document.getElementById('coa-code').readOnly = !!c.is_system;
            document.getElementById('coa-name').value = c.name;
            document.getElementById('coa-type').value = c.account_type;
            document.getElementById('coa-type').disabled = !!c.is_system;
            document.getElementById('coa-group').value = c.parent_group;
            document.getElementById('coa-opening').value = Number(c.opening_balance || 0);
            document.getElementById('coa-form-title').innerHTML = `<i class="fa-solid fa-pen text-primary"></i> Edit Account Head — [${ERP.escapeHtml(c.code)}]`;
            document.getElementById('cancel-coa-edit-btn')?.classList.remove('hidden');
            coaFormEl?.scrollIntoView({ behavior: 'smooth' });
            return;
        }

        if (toggleBtn) {
            const c = coaMap[toggleBtn.dataset.id];
            if (!c || c.is_system) return;
            try {
                const { error } = await ERP.supabase
                    .from('chart_of_accounts')
                    .update({ is_active: !c.is_active })
                    .eq('id', c.id);
                if (error) throw error;
                await ERP.logActivity('COA Status Changed', `${!c.is_active ? 'Activated' : 'Deactivated'} account [${c.code}] ${c.name}`);
                ERP.toast(`Account [${c.code}] ${!c.is_active ? 'activated' : 'deactivated'}.`, 'success');
                await reloadAllLedgerData();
            } catch (err) {
                ERP.toast('Failed to change account status.', 'error');
            }
        }
    });

    // =========================================================================
    // INITIAL LOAD
    // =========================================================================
    await reloadAllLedgerData();
});