/* ============================================================================
   NHF V3.1 NEO-GLASS TIRANGA — CHART.JS DARK-GLASS THEME ENGINE
   Automatically styles axes, grid lines, legends, tooltips & slice borders
   ============================================================================ */
(function applyNhfTirangaChartTheme() {
    if (typeof Chart === 'undefined') return;

    const TIRANGA_COLORS = {
        textBright: '#F8FAFC',
        textMuted: '#CBD5E1',
        gridLine: 'rgba(255, 255, 255, 0.08)',
        axisBorder: 'rgba(255, 255, 255, 0.16)',
        tooltipBg: 'rgba(7, 14, 34, 0.96)',
        tooltipBorder: 'rgba(255, 122, 0, 0.55)',
        arcDivider: '#070E22',
        palette: ['#FF7A00', '#10B981', '#38BDF8', '#A78BFA', '#FFA94D', '#34D399', '#F43F5E']
    };

    // 1. Global Chart.js Defaults for Dark Obsidian Glass
    Chart.defaults.color = TIRANGA_COLORS.textMuted;
    Chart.defaults.borderColor = TIRANGA_COLORS.gridLine;
    Chart.defaults.font.family = "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    Chart.defaults.font.size = 12;
    Chart.defaults.font.weight = '600';

    if (Chart.defaults.plugins && Chart.defaults.plugins.legend && Chart.defaults.plugins.legend.labels) {
        Chart.defaults.plugins.legend.labels.color = TIRANGA_COLORS.textBright;
        Chart.defaults.plugins.legend.labels.usePointStyle = true;
        Chart.defaults.plugins.legend.labels.padding = 16;
    }

    if (Chart.defaults.plugins && Chart.defaults.plugins.title) {
        Chart.defaults.plugins.title.color = TIRANGA_COLORS.textBright;
    }

    if (Chart.defaults.plugins && Chart.defaults.plugins.tooltip) {
        Object.assign(Chart.defaults.plugins.tooltip, {
            backgroundColor: TIRANGA_COLORS.tooltipBg,
            titleColor: TIRANGA_COLORS.textBright,
            bodyColor: '#E2E8F0',
            borderColor: TIRANGA_COLORS.tooltipBorder,
            borderWidth: 1,
            padding: 12,
            cornerRadius: 10,
            displayColors: true,
            boxPadding: 5
        });
    }

    if (Chart.defaults.elements && Chart.defaults.elements.arc) {
        Chart.defaults.elements.arc.borderColor = TIRANGA_COLORS.arcDivider;
        Chart.defaults.elements.arc.borderWidth = 2;
    }

    if (Chart.defaults.elements && Chart.defaults.elements.bar) {
        Chart.defaults.elements.bar.borderRadius = 7;
    }

    // 2. Auto-Upgrade Plugin (Overrides Any Legacy Hardcoded Light-Mode Colors)
    const DARK_TEXT_REGEX = /^#(0f172a|1e293b|334155|475569|64748b|0b2c59|000000|000)$/i;
    const LIGHT_GRID_REGEX = /^#(e2e8f0|cbd5e1|f1f5f9|ffffff|fff)$/i;

    Chart.register({
        id: 'nhfTirangaDarkGlass',
        beforeInit(chart) {
            const opts = chart.config.options || {};
            const chartType = chart.config.type;

            // Upgrade Scales (X/Y Axis Ticks, Titles & Grid Lines)
            if (opts.scales) {
                Object.values(opts.scales).forEach((scale) => {
                    if (!scale || typeof scale !== 'object') return;

                    scale.ticks = scale.ticks || {};
                    if (!scale.ticks.color || DARK_TEXT_REGEX.test(String(scale.ticks.color).trim())) {
                        scale.ticks.color = TIRANGA_COLORS.textMuted;
                    }

                    scale.grid = scale.grid || {};
                    if (!scale.grid.color || LIGHT_GRID_REGEX.test(String(scale.grid.color).trim())) {
                        scale.grid.color = TIRANGA_COLORS.gridLine;
                    }

                    scale.border = scale.border || {};
                    scale.border.color = TIRANGA_COLORS.axisBorder;

                    if (scale.title && (!scale.title.color || DARK_TEXT_REGEX.test(String(scale.title.color).trim()))) {
                        scale.title.color = TIRANGA_COLORS.textBright;
                    }
                });
            }

            // Upgrade Legend & Chart Title Text
            if (opts.plugins && opts.plugins.legend) {
                opts.plugins.legend.labels = opts.plugins.legend.labels || {};
                if (!opts.plugins.legend.labels.color || DARK_TEXT_REGEX.test(String(opts.plugins.legend.labels.color).trim())) {
                    opts.plugins.legend.labels.color = TIRANGA_COLORS.textBright;
                }
            }

            if (opts.plugins && opts.plugins.title) {
                if (!opts.plugins.title.color || DARK_TEXT_REGEX.test(String(opts.plugins.title.color).trim())) {
                    opts.plugins.title.color = TIRANGA_COLORS.textBright;
                }
            }

            // Upgrade Doughnut / Pie Slice Dividers & Bar/Line Colors
            const datasets = (chart.config.data && chart.config.data.datasets) || [];
            datasets.forEach((ds) => {
                if ((chartType === 'doughnut' || chartType === 'pie') && (!ds.borderColor || LIGHT_GRID_REGEX.test(String(ds.borderColor).trim()))) {
                    ds.borderColor = TIRANGA_COLORS.arcDivider;
                    ds.borderWidth = 2;
                }
            });
        }
    });

    // Expose palette if you want to reference it inside mis.js datasets
    window.NHF_TIRANGA_CHART_PALETTE = TIRANGA_COLORS.palette;
})();

/* ============================================================================
   NHF EXECUTIVE MIS & BOARD ANALYTICS ENGINE (office/mis.js)
   Handles: Cross-Module KPI Aggregation (Finance + Members + Impact + Vault),
   Role-Tailored Pending Action Inbox, Period Filtering (FY / Quarter / Month /
   Custom), 4 Interactive Chart.js Visualizations, Program ROI Matrix,
   Governance Readiness Scorecards & 1-Click Board Meeting MIS Pack (PDF/Print/Excel)
   ============================================================================ */

document.addEventListener('DOMContentLoaded', async () => {
    const ERP = window.NHFOffice;
    if (!ERP) return;

    const ok = await ERP.init({
        moduleKey: 'mis',
        requiredLevel: 'view',
        pageTitle: 'Executive MIS Dashboard',
        pageSubtitle: 'Live financial position, program impact ROI, membership health, compliance radar & Board Pack exports',
        pageIcon: 'fa-solid fa-chart-pie',
        onFyChange: () => reloadAllMisData()
    });
    if (!ok) return;

    // =========================================================================
    // STATE & CONSTANTS
    // =========================================================================
    const FINAL_VOUCHER_STATUSES = ['approved', 'disbursed', 'physically_archived'];
    const FY_MONTH_ORDER = [
        { monthNum: 4,  label: 'Apr' },
        { monthNum: 5,  label: 'May' },
        { monthNum: 6,  label: 'Jun' },
        { monthNum: 7,  label: 'Jul' },
        { monthNum: 8,  label: 'Aug' },
        { monthNum: 9,  label: 'Sep' },
        { monthNum: 10, label: 'Oct' },
        { monthNum: 11, label: 'Nov' },
        { monthNum: 12, label: 'Dec' },
        { monthNum: 1,  label: 'Jan' },
        { monthNum: 2,  label: 'Feb' },
        { monthNum: 3,  label: 'Mar' }
    ];

    const currentRole = ERP.getRole();
    const currentEmail = String(ERP.user?.email || '').trim().toLowerCase();

    // Raw datasets (for current active FY & global registers)
    let coaList = [];
    let coaMap = {};
    let fyVouchers = [];
    let fyLedger = [];
    let fyPassbookRows = [];
    let officeDocs = [];
    let fyMinutes = [];
    let fyDak = [];
    let assetsList = [];
    let fySheets = [];
    let fySheetRows = [];
    let membersList = [];
    let pendingAppsCount = 0;
    let recentLogs = [];

    // Chart.js instances (destroyed cleanly on re-render)
    const charts = {
        cashflow: null,
        expenseSplit: null,
        eventFinance: null,
        memberCats: null
    };

    // Latest computed snapshot (reused by Board PDF / A4 Print / Excel)
    let misSnapshot = null;

    // Role Badge in Inbox Header
    const roleBadge = document.getElementById('mis-role-view-badge');
    if (roleBadge) {
        roleBadge.textContent = `${ERP.formatRoleLabel(currentRole)} View`;
    }

    // =========================================================================
    // REPORTING PERIOD DATE RANGE HELPERS
    // =========================================================================
    function getFyStartYear() {
        const match = String(ERP.activeFy || '2026-27').match(/^(\d{4})/);
        return match ? parseInt(match[1], 10) : new Date().getFullYear();
    }

    function getActivePeriodRange() {
        const mode = document.getElementById('mis-period-select')?.value || 'full_fy';
        const sy = getFyStartYear();
        const ey = sy + 1;

        switch (mode) {
            case 'q1':
                return { start: `${sy}-04-01`, end: `${sy}-06-30`, label: `Q1 FY ${ERP.activeFy} (Apr – Jun ${sy})` };
            case 'q2':
                return { start: `${sy}-07-01`, end: `${sy}-09-30`, label: `Q2 FY ${ERP.activeFy} (Jul – Sep ${sy})` };
            case 'q3':
                return { start: `${sy}-10-01`, end: `${sy}-12-31`, label: `Q3 FY ${ERP.activeFy} (Oct – Dec ${sy})` };
            case 'q4':
                return { start: `${ey}-01-01`, end: `${ey}-03-31`, label: `Q4 FY ${ERP.activeFy} (Jan – Mar ${ey})` };
            case 'current_month': {
                const now = new Date();
                const y = now.getFullYear();
                const m = String(now.getMonth() + 1).padStart(2, '0');
                const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
                return {
                    start: `${y}-${m}-01`,
                    end: `${y}-${m}-${String(lastDay).padStart(2, '0')}`,
                    label: `${now.toLocaleString('en-IN', { month: 'long', year: 'numeric' })}`
                };
            }
            case 'custom': {
                const from = document.getElementById('mis-from-date')?.value || `${sy}-04-01`;
                const to = document.getElementById('mis-to-date')?.value || `${ey}-03-31`;
                return { start: from, end: to, label: `${ERP.formatDateGB(from)} to ${ERP.formatDateGB(to)}` };
            }
            default:
                return {
                    start: ERP.activeFyObj?.start_date || `${sy}-04-01`,
                    end: ERP.activeFyObj?.end_date || `${ey}-03-31`,
                    label: `Full Financial Year ${ERP.activeFy}`
                };
        }
    }

    function inRange(dateStr, range) {
        if (!dateStr) return false;
        const iso = String(dateStr).slice(0, 10);
        return (!range.start || iso >= range.start) && (!range.end || iso <= range.end);
    }

    function getDaysUntil(dateIso) {
        if (!dateIso) return null;
        const today = new Date(ERP.getTodayISO() + 'T00:00:00');
        const target = new Date(String(dateIso).slice(0, 10) + 'T00:00:00');
        if (isNaN(target.getTime())) return null;
        return Math.round((target - today) / (1000 * 60 * 60 * 24));
    }

    // Safe query helper so restricted modules degrade cleanly without breaking MIS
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
    // MASTER DATA LOADER (CONCURRENT ACROSS ALL MODULES)
    // =========================================================================
    async function reloadAllMisData() {
        const refreshBtn = document.getElementById('mis-refresh-btn');
        if (refreshBtn) {
            refreshBtn.disabled = true;
            refreshBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Syncing...';
        }

        const fyCode = ERP.activeFy;

        // Update FY Policy Status Pill
        const fyPill = document.getElementById('mis-fy-status-pill');
        if (fyPill) {
            const locked = ERP.isActiveFyLocked();
            const cfg = ERP.settings || {};
            fyPill.innerHTML = locked
                ? `<i class="fa-solid fa-lock text-danger"></i><span>FY ${ERP.escapeHtml(fyCode)} LOCKED (Audited)</span>`
                : `<i class="fa-solid fa-circle-check text-emerald"></i><span>FY ${ERP.escapeHtml(fyCode)} Open &bull; T1 ≤ ${ERP.formatINR(cfg.tier1_max_amount ?? 2000)}</span>`;
        }

        try {
            const [
                coas,
                vouchers,
                ledger,
                passbook,
                docs,
                minutes,
                dak,
                assets,
                sheets,
                members,
                appsPending,
                logs
            ] = await Promise.all([
                safeQuery(ERP.supabase.from('chart_of_accounts').select('id, code, name, account_type, parent_group')),
                safeQuery(ERP.supabase.from('vouchers').select('*').eq('fy_code', fyCode)),
                safeQuery(ERP.supabase.from('ledger_entries').select('*').eq('fy_code', fyCode)),
                safeQuery(ERP.supabase.from('bank_passbook_entries').select('id, is_reconciled, is_month_locked').eq('fy_code', fyCode)),
                safeQuery(ERP.supabase.from('office_documents').select('id, doc_ref_no, title, category, expiry_date, physical_location')),
                safeQuery(ERP.supabase.from('meeting_minutes').select('id, meeting_no, meeting_type, meeting_date, status, signed_pdf_path').eq('fy_code', fyCode)),
                safeQuery(ERP.supabase.from('dak_register').select('id, dak_no, direction, status').eq('fy_code', fyCode)),
                safeQuery(ERP.supabase.from('asset_inventory').select('id, record_type, total_value, quantity, unit_value, status')),
                safeQuery(ERP.supabase.from('data_sheets').select('id, sheet_code, title, sheet_type, event_tag, event_date, verified_by, signed_sheet_path').eq('fy_code', fyCode)),
                safeQuery(ERP.supabase.from('members').select('id, member_id, category, status, date_of_expiry')),
                safeQuery(ERP.supabase.from('applications').select('id').eq('status', 'pending')),
                safeQuery(ERP.supabase.from('activity_log').select('created_at, user_name, role, action, details').order('created_at', { ascending: false }).limit(12))
            ]);

            coaList = coas;
            coaMap = {};
            coaList.forEach(c => { coaMap[c.id] = c; });

            fyVouchers = vouchers;
            fyLedger = ledger;
            fyPassbookRows = passbook;
            officeDocs = docs;
            fyMinutes = minutes;
            fyDak = dak;
            assetsList = assets;
            fySheets = sheets;
            membersList = members;
            pendingAppsCount = Array.isArray(appsPending) ? appsPending.length : 0;
            recentLogs = logs;

            // Load row counts for FY data sheets
            fySheetRows = [];
            if (fySheets.length > 0) {
                fySheetRows = await safeQuery(
                    ERP.supabase.from('data_sheet_rows').select('sheet_id').in('sheet_id', fySheets.map(s => s.id))
                );
            }

            computeAndRenderDashboard();
        } catch (err) {
            console.error('MIS aggregation error:', err);
            ERP.toast('Error aggregating MIS metrics.', 'error');
        } finally {
            if (refreshBtn) {
                refreshBtn.disabled = false;
                refreshBtn.innerHTML = '<i class="fa-solid fa-arrows-rotate"></i> Refresh';
            }
        }
    }

    // =========================================================================
    // COMPUTE SNAPSHOT & RENDER ALL SECTIONS
    // =========================================================================
    function computeMisSnapshot() {
        const range = getActivePeriodRange();

        // 1. Liquidity (Always calculated up to range.end across the FY from Opening Balance)
        const cashCoa = coaList.find(c => c.code === '1001');
        const bankCoaIds = new Set(coaList.filter(c => c.code === '1002' || c.parent_group === 'Cash & Bank').map(c => c.id));
        if (cashCoa) bankCoaIds.delete(cashCoa.id);

        const openingCash = Number(ERP.activeFyObj?.opening_cash || 0);
        const openingBank = Number(ERP.activeFyObj?.opening_bank || 0);
        let cashDelta = 0;
        let bankDelta = 0;

        // Period Income & Expense + Monthly Series (Apr -> Mar)
        const monthlySeries = FY_MONTH_ORDER.map(m => ({ ...m, income: 0, expense: 0 }));
        const monthIdxByNum = {};
        monthlySeries.forEach((m, idx) => { monthIdxByNum[m.monthNum] = idx; });

        let periodReceipts = 0;
        let periodProgramExp = 0;
        let periodAdminExp = 0;
        const eventMap = {};

        fyLedger.forEach(le => {
            const dr = Number(le.debit || 0);
            const cr = Number(le.credit || 0);
            const coa = coaMap[le.coa_id];
            const iso = String(le.entry_date || '').slice(0, 10);

            // Cumulative liquidity through end of selected period
            if (!range.end || iso <= range.end) {
                if (cashCoa && le.coa_id === cashCoa.id) cashDelta += (dr - cr);
                else if (bankCoaIds.has(le.coa_id)) bankDelta += (dr - cr);
            }

            // Full-FY monthly cashflow chart (always shows full FY Apr-Mar trajectory)
            if (coa) {
                const mNum = parseInt(iso.slice(5, 7), 10);
                const mIdx = monthIdxByNum[mNum];
                if (mIdx !== undefined) {
                    if (coa.account_type === 'income') monthlySeries[mIdx].income += (cr - dr);
                    else if (coa.account_type === 'program_expense' || coa.account_type === 'admin_expense') {
                        monthlySeries[mIdx].expense += (dr - cr);
                    }
                }
            }

            // Period-filtered financials
            if (inRange(iso, range) && coa) {
                const tag = (le.event_tag || '').trim() || 'General / Untagged';
                if (coa.account_type === 'income') {
                    const netInc = cr - dr;
                    periodReceipts += netInc;
                    if (!eventMap[tag]) eventMap[tag] = { tag, receipts: 0, expense: 0, entries: 0 };
                    eventMap[tag].receipts += netInc;
                } else if (coa.account_type === 'program_expense') {
                    const netExp = dr - cr;
                    periodProgramExp += netExp;
                    if (!eventMap[tag]) eventMap[tag] = { tag, receipts: 0, expense: 0, entries: 0 };
                    eventMap[tag].expense += netExp;
                } else if (coa.account_type === 'admin_expense') {
                    const netExp = dr - cr;
                    periodAdminExp += netExp;
                    if (!eventMap[tag]) eventMap[tag] = { tag, receipts: 0, expense: 0, entries: 0 };
                    eventMap[tag].expense += netExp;
                }
            }
        });

        const closingCash = openingCash + cashDelta;
        const closingBank = openingBank + bankDelta;
        const totalLiquidity = closingCash + closingBank;
        const periodTotalExp = periodProgramExp + periodAdminExp;
        const periodSurplus = periodReceipts - periodTotalExp;
        const programRatioPct = periodTotalExp > 0 ? (periodProgramExp / periodTotalExp) * 100 : 0;

        // 2. Vouchers & Physical Archive Metrics
        const periodConfirmedReceiptsCount = fyVouchers.filter(v =>
            v.voucher_type === 'receipt' && FINAL_VOUCHER_STATUSES.includes(v.status) && inRange(v.voucher_date, range)
        ).length;

        const finalizedVouchers = fyVouchers.filter(v => FINAL_VOUCHER_STATUSES.includes(v.status));
        const archivedVouchers = finalizedVouchers.filter(v => v.status === 'physically_archived');
        const voucherArchivePct = finalizedVouchers.length > 0
            ? Math.round((archivedVouchers.length / finalizedVouchers.length) * 100)
            : 100;

        // Pending vouchers awaiting current officer's action vs total pending
        const cfg = ERP.settings || {};
        const pendingVouchersAll = fyVouchers.filter(v => ['pending_checker', 'pending_approver'].includes(v.status));
        const pendingMyVouchers = pendingVouchersAll.filter(v => {
            const isCreator = String(v.created_by_email || '').toLowerCase() === currentEmail;
            if (cfg.strict_no_self_approval && isCreator && !(ERP.isChairman() && cfg.chairman_solo_override)) {
                return false;
            }
            if (v.status === 'pending_checker') {
                return ERP.isChairman() || (Array.isArray(v.required_checker_roles) && v.required_checker_roles.map(r => r.toLowerCase()).includes(currentRole));
            }
            if (v.status === 'pending_approver') {
                return ERP.isChairman() || (Array.isArray(v.required_approver_roles) && v.required_approver_roles.map(r => r.toLowerCase()).includes(currentRole));
            }
            return false;
        });

        const approvedUndisbursed = fyVouchers.filter(v => v.voucher_type === 'payment' && v.status === 'approved');

        // 3. Passbooks / BRS Reconciliation Health
        const totalPb = fyPassbookRows.length;
        const reconciledPb = fyPassbookRows.filter(p => p.is_reconciled).length;
        const unreconciledPb = totalPb - reconciledPb;
        const brsPct = totalPb > 0 ? Math.round((reconciledPb / totalPb) * 100) : 100;

        // 4. Data Sheets & Impact Aggregation
        const rowCountsBySheet = {};
        fySheetRows.forEach(r => {
            rowCountsBySheet[r.sheet_id] = (rowCountsBySheet[r.sheet_id] || 0) + 1;
        });

        let beneficiariesCount = 0;
        let bloodDonorsCount = 0;
        let volunteersCount = 0;
        let verifiedSheetsCount = 0;
        let scannedSheetsCount = 0;

        const periodSheets = fySheets.filter(s => inRange(s.event_date, range));
        periodSheets.forEach(s => {
            const cnt = rowCountsBySheet[s.id] || 0;
            if (s.sheet_type === 'beneficiary') beneficiariesCount += cnt;
            else if (s.sheet_type === 'blood_donor') bloodDonorsCount += cnt;
            else if (s.sheet_type === 'volunteer') volunteersCount += cnt;

            if (s.verified_by) verifiedSheetsCount++;
            if (s.signed_sheet_path) scannedSheetsCount++;

            const tag = (s.event_tag || '').trim();
            if (tag) {
                const matchKey = Object.keys(eventMap).find(k => k.toLowerCase() === tag.toLowerCase()) || tag;
                if (!eventMap[matchKey]) eventMap[matchKey] = { tag: matchKey, receipts: 0, expense: 0, entries: 0 };
                eventMap[matchKey].entries += cnt;
            }
        });

        const sheetVerifyPct = periodSheets.length > 0 ? Math.round((verifiedSheetsCount / periodSheets.length) * 100) : 100;
        const unverifiedSheetsCount = fySheets.filter(s => !s.verified_by).length;

        const roiRows = Object.values(eventMap)
            .sort((a, b) => (b.expense + b.receipts) - (a.expense + a.receipts));

        // 5. Membership Health
        const todayIso = ERP.getTodayISO();
        const activeMembers = membersList.filter(m => m.status === 'active' && (!m.date_of_expiry || m.date_of_expiry >= todayIso));
        const expiringMembers = activeMembers.filter(m => {
            const d = getDaysUntil(m.date_of_expiry);
            return d !== null && d >= 0 && d <= 7;
        });
        const memberCategoryCounts = {};
        activeMembers.forEach(m => {
            const cat = m.category || 'Member';
            memberCategoryCounts[cat] = (memberCategoryCounts[cat] || 0) + 1;
        });

        // 6. Statutory Compliance Radar & Assets
        let overdueDocs = 0;
        let expiringDocs = 0;
        officeDocs.forEach(d => {
            if (!d.expiry_date) return;
            const days = getDaysUntil(d.expiry_date);
            if (days < 0) overdueDocs++;
            else if (days <= 30) expiringDocs++;
        });

        const complianceScore = officeDocs.length > 0
            ? Math.max(0, Math.round(((officeDocs.length - overdueDocs - (expiringDocs * 0.5)) / officeDocs.length) * 100))
            : 100;

        const pendingMinutesCount = fyMinutes.filter(m => m.status === 'pending_approval').length;
        const archivedMinutesCount = fyMinutes.filter(m => m.status === 'physically_archived').length;
        const minutesArchivePct = fyMinutes.length > 0 ? Math.round((archivedMinutesCount / fyMinutes.length) * 100) : 100;

        const openDakCount = fyDak.filter(k => k.status !== 'closed').length;
        const activeAssets = assetsList.filter(a => a.status === 'active');
        const pendingWriteoffs = assetsList.filter(a => a.status === 'pending_writeoff').length;
        const totalAssetValue = activeAssets.reduce((s, a) => s + Number(a.total_value ?? (Number(a.quantity || 0) * Number(a.unit_value || 0))), 0);

        return {
            range,
            openingCash,
            openingBank,
            closingCash,
            closingBank,
            totalLiquidity,
            periodReceipts,
            periodConfirmedReceiptsCount,
            periodProgramExp,
            periodAdminExp,
            periodTotalExp,
            periodSurplus,
            programRatioPct,
            monthlySeries,
            roiRows,
            finalizedVouchersCount: finalizedVouchers.length,
            archivedVouchersCount: archivedVouchers.length,
            voucherArchivePct,
            pendingVouchersAllCount: pendingVouchersAll.length,
            pendingMyVouchersCount: pendingMyVouchers.length,
            approvedUndisbursedCount: approvedUndisbursed.length,
            totalPb,
            reconciledPb,
            unreconciledPb,
            brsPct,
            beneficiariesCount,
            bloodDonorsCount,
            volunteersCount,
            periodSheetsCount: periodSheets.length,
            verifiedSheetsCount,
            scannedSheetsCount,
            unverifiedSheetsCount,
            sheetVerifyPct,
            activeMembersCount: activeMembers.length,
            expiringMembersCount: expiringMembers.length,
            pendingAppsCount,
            memberCategoryCounts,
            totalDocsCount: officeDocs.length,
            overdueDocs,
            expiringDocs,
            complianceScore,
            fyMinutesCount: fyMinutes.length,
            pendingMinutesCount,
            minutesArchivePct,
            openDakCount,
            activeAssetsCount: activeAssets.length,
            pendingWriteoffs,
            totalAssetValue
        };
    }

    function computeAndRenderDashboard() {
        misSnapshot = computeMisSnapshot();
        const s = misSnapshot;

        // Render KPI Row 1 (Financial)
        document.getElementById('mis-kpi-liquidity').textContent = ERP.formatINR(s.totalLiquidity);
        document.getElementById('mis-kpi-liquidity-split').textContent = `Cash: ${ERP.formatINR(s.closingCash)} | Bank: ${ERP.formatINR(s.closingBank)}`;

        document.getElementById('mis-kpi-receipts').textContent = ERP.formatINR(s.periodReceipts);
        document.getElementById('mis-kpi-receipts-meta').textContent = `${s.periodConfirmedReceiptsCount} confirmed receipt(s)`;

        document.getElementById('mis-kpi-expenses').textContent = ERP.formatINR(s.periodTotalExp);
        document.getElementById('mis-kpi-program-ratio').textContent = s.periodTotalExp > 0
            ? `Program: ${s.programRatioPct.toFixed(1)}% | Admin: ${(100 - s.programRatioPct).toFixed(1)}%`
            : 'No expenses posted in period';

        const surplusEl = document.getElementById('mis-kpi-surplus');
        surplusEl.textContent = ERP.formatINR(s.periodSurplus);
        surplusEl.className = `kpi-value ${s.periodSurplus >= 0 ? 'cr-col' : 'dr-col'}`;
        document.getElementById('mis-kpi-opening-meta').textContent = `FY Opening Liquidity: ${ERP.formatINR(s.openingCash + s.openingBank)}`;

        // Render KPI Row 2 (Impact, Members & Compliance)
        document.getElementById('mis-kpi-members').textContent = String(s.activeMembersCount);
        document.getElementById('mis-kpi-members-meta').textContent = `${s.pendingAppsCount} pending app(s) • ${s.expiringMembersCount} expiring ≤7d`;

        document.getElementById('mis-kpi-beneficiaries').textContent = String(s.beneficiariesCount);
        document.getElementById('mis-kpi-impact-meta').textContent = `${s.bloodDonorsCount} blood donor(s) • ${s.volunteersCount} volunteer(s)`;

        const compEl = document.getElementById('mis-kpi-compliance');
        compEl.textContent = `${s.complianceScore}%`;
        compEl.className = `kpi-value ${s.overdueDocs > 0 ? 'dr-col' : (s.expiringDocs > 0 ? '' : 'cr-col')}`;
        document.getElementById('mis-kpi-compliance-meta').textContent = `${s.overdueDocs} overdue • ${s.expiringDocs} due ≤30d`;

        document.getElementById('mis-kpi-archive-pct').textContent = `${s.voucherArchivePct}%`;
        document.getElementById('mis-kpi-assets-meta').textContent = `Assets & Stock: ${ERP.formatINR(s.totalAssetValue)}`;

        renderActionInbox(s);
        renderCharts(s);
        renderRoiTable(s);
        renderGovernanceChecklist(s);
        renderActivityFeed();
    }

    // =========================================================================
    // ROLE-TAILORED PENDING ACTION INBOX
    // =========================================================================
    function renderActionInbox(s) {
        const container = document.getElementById('mis-action-inbox');
        if (!container) return;

        const items = [];

        if (ERP.hasPerm('treasurer', 'view')) {
            if (s.pendingMyVouchersCount > 0) {
                items.push({
                    href: 'treasurer.html',
                    cls: 'urgent',
                    icon: 'fa-solid fa-file-signature text-danger',
                    title: 'Vouchers Awaiting Your Action',
                    sub: 'Verify or approve per Chairman thresholds',
                    count: s.pendingMyVouchersCount
                });
            } else if (s.pendingVouchersAllCount > 0) {
                items.push({
                    href: 'treasurer.html',
                    cls: 'warn',
                    icon: 'fa-solid fa-hourglass-half',
                    title: 'Vouchers in Approval Queue',
                    sub: 'Pending Checker / Approver review',
                    count: s.pendingVouchersAllCount
                });
            }

            if (s.approvedUndisbursedCount > 0 && (ERP.hasPerm('treasurer', 'verify') || ERP.isChairman())) {
                items.push({
                    href: 'treasurer.html',
                    cls: 'warn',
                    icon: 'fa-solid fa-money-bill-transfer',
                    title: 'Approved Vouchers Pending Payout',
                    sub: 'Ready for Treasurer disbursement & UTR entry',
                    count: s.approvedUndisbursedCount
                });
            }
        }

        if (ERP.hasPerm('passbooks', 'view') && s.unreconciledPb > 0) {
            items.push({
                href: 'passbooks.html',
                cls: 'warn',
                icon: 'fa-solid fa-code-compare',
                title: 'Unreconciled Bank Entries (BRS)',
                sub: 'Match bank passbook entries to vouchers',
                count: s.unreconciledPb
            });
        }

        if (ERP.hasPerm('office_docs', 'view')) {
            if (s.overdueDocs > 0 || s.expiringDocs > 0) {
                items.push({
                    href: 'vault.html',
                    cls: s.overdueDocs > 0 ? 'urgent' : 'warn',
                    icon: 'fa-solid fa-shield-halved text-danger',
                    title: 'Statutory Renewal Alerts',
                    sub: `${s.overdueDocs} overdue • ${s.expiringDocs} due within 30 days`,
                    count: s.overdueDocs + s.expiringDocs
                });
            }
            if (s.pendingMinutesCount > 0 && (ERP.isChairman() || ERP.hasPerm('office_docs', 'approve'))) {
                items.push({
                    href: 'vault.html',
                    cls: 'warn',
                    icon: 'fa-solid fa-gavel',
                    title: 'Board Minutes Awaiting Sign-Off',
                    sub: 'Chairman approval required to lock minutes',
                    count: s.pendingMinutesCount
                });
            }
            if (s.openDakCount > 0) {
                items.push({
                    href: 'vault.html',
                    cls: '',
                    icon: 'fa-solid fa-envelope-open-text text-primary',
                    title: 'Open Dak Correspondence',
                    sub: 'Inward/outward letters pending closure',
                    count: s.openDakCount
                });
            }
            if (s.pendingWriteoffs > 0 && ERP.isChairman()) {
                items.push({
                    href: 'vault.html',
                    cls: 'warn',
                    icon: 'fa-solid fa-boxes-stacked',
                    title: 'Asset Write-Off Requests',
                    sub: 'Awaiting Chairman disposal approval',
                    count: s.pendingWriteoffs
                });
            }
        }

        if (ERP.hasPerm('datasheets', 'verify') && s.unverifiedSheetsCount > 0) {
            items.push({
                href: 'datasheets.html',
                cls: '',
                icon: 'fa-solid fa-table-cells text-primary',
                title: 'Field Data Sheets Pending Audit',
                sub: 'Verify beneficiary & camp rosters',
                count: s.unverifiedSheetsCount
            });
        }

        if (s.pendingAppsCount > 0 && (ERP.isChairman() || ERP.user?.permissions?.members)) {
            items.push({
                href: '../admin.html',
                cls: '',
                icon: 'fa-solid fa-user-plus text-primary',
                title: 'Pending Member Applications',
                sub: 'Review KYC applications in Member Admin',
                count: s.pendingAppsCount
            });
        }

        if (items.length === 0) {
            container.innerHTML = `
                <div class="inbox-item ok" style="grid-column: 1 / -1;">
                    <div style="display:flex; align-items:center; gap:12px;">
                        <i class="fa-solid fa-circle-check text-emerald" style="font-size:1.35rem;"></i>
                        <div>
                            <div class="fw-700">All Clear — Zero Pending Action Items!</div>
                            <div class="text-muted" style="font-size:0.82rem;">Vouchers, BRS, statutory renewals, minutes, and field registers are up to date for FY ${ERP.escapeHtml(ERP.activeFy)}.</div>
                        </div>
                    </div>
                    <span class="status-pill status-approved">Up to Date</span>
                </div>`;
            return;
        }

        container.innerHTML = items.map(it => `
            <a href="${it.href}" class="inbox-item ${it.cls}">
                <div style="min-width:0;">
                    <div class="fw-700" style="font-size:0.88rem; display:flex; align-items:center; gap:7px;">
                        <i class="${it.icon}"></i>
                        <span>${ERP.escapeHtml(it.title)}</span>
                    </div>
                    <div class="text-muted" style="font-size:0.78rem; margin-top:2px;">${ERP.escapeHtml(it.sub)}</div>
                </div>
                <div class="inbox-count">${it.count}</div>
            </a>`).join('');
    }

    // =========================================================================
    // INTERACTIVE CHART.JS VISUALIZATIONS (4 CHARTS)
    // =========================================================================
    function destroyCharts() {
        Object.keys(charts).forEach(k => {
            if (charts[k]) {
                charts[k].destroy();
                charts[k] = null;
            }
        });
    }

    function renderCharts(s) {
        if (typeof window.Chart === 'undefined') return;
        destroyCharts();

        // 1. Monthly Receipts vs Expenditure (Bar)
        const ctxCash = document.getElementById('chart-monthly-cashflow')?.getContext('2d');
        if (ctxCash) {
            charts.cashflow = new Chart(ctxCash, {
                type: 'bar',
                data: {
                    labels: s.monthlySeries.map(m => m.label),
                    datasets: [
                        {
                            label: 'Receipts (₹)',
                            data: s.monthlySeries.map(m => Number(m.income.toFixed(2))),
                            backgroundColor: 'rgba(5, 150, 105, 0.82)',
                            borderRadius: 5
                        },
                        {
                            label: 'Expenditure (₹)',
                            data: s.monthlySeries.map(m => Number(m.expense.toFixed(2))),
                            backgroundColor: 'rgba(220, 38, 38, 0.78)',
                            borderRadius: 5
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { position: 'top' } },
                    scales: {
                        y: {
                            beginAtZero: true,
                            ticks: { callback: v => '₹' + Number(v).toLocaleString('en-IN') }
                        }
                    }
                }
            });
        }

        // 2. Program vs Admin Spend (Doughnut)
        const ctxSplit = document.getElementById('chart-expense-split')?.getContext('2d');
        if (ctxSplit) {
            const hasExp = s.periodTotalExp > 0;
            charts.expenseSplit = new Chart(ctxSplit, {
                type: 'doughnut',
                data: {
                    labels: hasExp ? ['Direct Program Welfare (₹)', 'Administrative Overhead (₹)'] : ['No Expenses Yet'],
                    datasets: [{
                        data: hasExp ? [Number(s.periodProgramExp.toFixed(2)), Number(s.periodAdminExp.toFixed(2))] : [1],
                        backgroundColor: hasExp ? ['#059669', '#f59e0b'] : ['#e2e8f0'],
                        borderWidth: 2
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: '62%',
                    plugins: {
                        legend: { position: 'bottom' }
                    }
                }
            });
        }

        // 3. Top Campaigns / Events by Spend & Funds (Horizontal Bar)
        const ctxEvent = document.getElementById('chart-event-finance')?.getContext('2d');
        if (ctxEvent) {
            const topEvents = s.roiRows.slice(0, 6);
            charts.eventFinance = new Chart(ctxEvent, {
                type: 'bar',
                data: {
                    labels: topEvents.length > 0 ? topEvents.map(e => e.tag.slice(0, 24)) : ['No Events Tagged'],
                    datasets: [
                        {
                            label: 'Funds / Receipts (₹)',
                            data: topEvents.length > 0 ? topEvents.map(e => Number(e.receipts.toFixed(2))) : [0],
                            backgroundColor: 'rgba(37, 99, 235, 0.8)',
                            borderRadius: 4
                        },
                        {
                            label: 'Expenses (₹)',
                            data: topEvents.length > 0 ? topEvents.map(e => Number(e.expense.toFixed(2))) : [0],
                            backgroundColor: 'rgba(124, 58, 237, 0.8)',
                            borderRadius: 4
                        }
                    ]
                },
                options: {
                    indexAxis: 'y',
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { position: 'top' } },
                    scales: {
                        x: {
                            beginAtZero: true,
                            ticks: { callback: v => '₹' + Number(v).toLocaleString('en-IN') }
                        }
                    }
                }
            });
        }

        // 4. Active Membership by Category (Doughnut)
        const ctxMem = document.getElementById('chart-member-categories')?.getContext('2d');
        if (ctxMem) {
            const labels = Object.keys(s.memberCategoryCounts);
            const values = Object.values(s.memberCategoryCounts);
            const palette = ['#2563eb', '#059669', '#7c3aed', '#0891b2', '#f59e0b', '#ec4899', '#64748b'];
            charts.memberCats = new Chart(ctxMem, {
                type: 'doughnut',
                data: {
                    labels: labels.length > 0 ? labels : ['No Active Members'],
                    datasets: [{
                        data: values.length > 0 ? values : [1],
                        backgroundColor: labels.length > 0 ? labels.map((_, i) => palette[i % palette.length]) : ['#e2e8f0'],
                        borderWidth: 2
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: '58%',
                    plugins: { legend: { position: 'bottom' } }
                }
            });
        }
    }

    // =========================================================================
    // CAMPAIGN ROI TABLE, GOVERNANCE READINESS & ACTIVITY FEED
    // =========================================================================
    function renderRoiTable(s) {
        const tbody = document.getElementById('mis-roi-tbody');
        if (!tbody) return;

        if (s.roiRows.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6"><div class="empty-state"><i class="fa-solid fa-bullseye"></i>Tag Treasurer vouchers and Field Data Sheets with the same Event Tag (e.g. <em>Food Campaign</em>) to unlock automated Cost-per-Beneficiary analytics.</div></td></tr>';
            return;
        }

        tbody.innerHTML = s.roiRows.map(r => {
            const net = r.receipts - r.expense;
            const costPer = r.entries > 0 && r.expense > 0 ? ERP.formatINR(r.expense / r.entries) : '—';
            return `
                <tr>
                    <td class="fw-700">${ERP.escapeHtml(r.tag)}</td>
                    <td class="num-col cr-col">${ERP.formatINR(r.receipts)}</td>
                    <td class="num-col dr-col">${ERP.formatINR(r.expense)}</td>
                    <td class="num-col ${net >= 0 ? 'cr-col' : 'dr-col'}">${ERP.formatINR(net)}</td>
                    <td class="num-col">${r.entries > 0 ? `<strong>${r.entries}</strong>` : '<span class="text-muted">—</span>'}</td>
                    <td class="num-col text-primary">${costPer}</td>
                </tr>`;
        }).join('');
    }

    function renderGovernanceChecklist(s) {
        const el = document.getElementById('mis-governance-checklist');
        if (!el) return;

        const bars = [
            {
                label: 'Statutory Compliance Radar',
                pct: s.complianceScore,
                detail: `${s.totalDocsCount} vault docs (${s.overdueDocs} overdue, ${s.expiringDocs} due ≤30d)`,
                color: s.overdueDocs > 0 ? 'var(--erp-danger)' : 'var(--erp-emerald)'
            },
            {
                label: 'Bank Reconciliation (BRS) Coverage',
                pct: s.brsPct,
                detail: `${s.reconciledPb} of ${s.totalPb} passbook entries matched`,
                color: s.brsPct >= 90 ? 'var(--erp-emerald)' : 'var(--erp-warning)'
            },
            {
                label: 'Wet-Signed Voucher Physical Archival',
                pct: s.voucherArchivePct,
                detail: `${s.archivedVouchersCount} of ${s.finalizedVouchersCount} finalized vouchers archived`,
                color: s.voucherArchivePct >= 80 ? 'var(--erp-emerald)' : 'var(--erp-primary)'
            },
            {
                label: 'Field Data Sheets Audit Verification',
                pct: s.sheetVerifyPct,
                detail: `${s.verifiedSheetsCount} of ${s.periodSheetsCount} period sheets verified (${s.scannedSheetsCount} signed scans)`,
                color: 'var(--erp-purple)'
            },
            {
                label: 'Signed Board Minutes Book Archival',
                pct: s.minutesArchivePct,
                detail: `${s.fyMinutesCount} FY meetings (${s.pendingMinutesCount} pending Chair sign-off)`,
                color: '#0891b2'
            }
        ];

        el.innerHTML = bars.map(b => `
            <div>
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; font-size:0.86rem;">
                    <strong>${ERP.escapeHtml(b.label)}</strong>
                    <span class="fw-700" style="color:${b.color};">${b.pct}%</span>
                </div>
                <div class="health-bar-track">
                    <div class="health-bar-fill" style="width:${Math.min(100, Math.max(0, b.pct))}%; background:${b.color};"></div>
                </div>
                <div class="text-muted" style="font-size:0.76rem; margin-top:3px;">${ERP.escapeHtml(b.detail)}</div>
            </div>`).join('');
    }

    function renderActivityFeed() {
        const tbody = document.getElementById('mis-activity-tbody');
        if (!tbody) return;

        if (!recentLogs || recentLogs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="3" class="text-center text-muted" style="padding:20px;">No recent audit activity visible.</td></tr>';
            return;
        }

        tbody.innerHTML = recentLogs.map(l => `
            <tr>
                <td style="white-space:nowrap; font-size:0.78rem; color:var(--erp-text-muted);">${ERP.formatDateGB(l.created_at)}</td>
                <td>
                    <div class="fw-700" style="font-size:0.82rem;">${ERP.escapeHtml(l.user_name || ERP.formatRoleLabel(l.role))}</div>
                    <small class="text-muted">${ERP.escapeHtml(ERP.formatRoleLabel(l.role))}</small>
                </td>
                <td>
                    <span class="ref-badge" style="font-size:0.7rem; margin-bottom:2px;">${ERP.escapeHtml(l.action)}</span>
                    <div style="font-size:0.8rem; color:#334155;">${ERP.escapeHtml(l.details)}</div>
                </td>
            </tr>`).join('');
    }

    // =========================================================================
    // PERIOD FILTER EVENTS
    // =========================================================================
    const periodSelect = document.getElementById('mis-period-select');
    periodSelect?.addEventListener('change', () => {
        const isCustom = periodSelect.value === 'custom';
        document.getElementById('mis-from-wrap')?.classList.toggle('hidden', !isCustom);
        document.getElementById('mis-to-wrap')?.classList.toggle('hidden', !isCustom);
        if (isCustom) {
            const sy = getFyStartYear();
            if (!document.getElementById('mis-from-date').value) document.getElementById('mis-from-date').value = `${sy}-04-01`;
            if (!document.getElementById('mis-to-date').value) document.getElementById('mis-to-date').value = ERP.getTodayISO();
        }
        computeAndRenderDashboard();
    });
    document.getElementById('mis-from-date')?.addEventListener('change', computeAndRenderDashboard);
    document.getElementById('mis-to-date')?.addEventListener('change', computeAndRenderDashboard);
    document.getElementById('mis-refresh-btn')?.addEventListener('click', reloadAllMisData);

    // =========================================================================
    // 1-CLICK BOARD MEETING MIS PACK EXPORTS (A4 PRINT, VECTOR PDF & EXCEL)
    // =========================================================================
    document.getElementById('mis-print-pack-btn')?.addEventListener('click', async () => {
        if (!misSnapshot) return;
        const s = misSnapshot;

        const bodyHtml = `
            <h3 style="margin:4px 0 8px;">1. Executive Financial &amp; Operational Snapshot</h3>
            <table>
                <tbody>
                    <tr><th>Total Closing Liquidity</th><td class="num"><strong>${ERP.formatINR(s.totalLiquidity)}</strong></td><th>Cash / Bank Split</th><td class="num">${ERP.formatINR(s.closingCash)} / ${ERP.formatINR(s.closingBank)}</td></tr>
                    <tr><th>Period Receipts / Income</th><td class="num"><strong>${ERP.formatINR(s.periodReceipts)}</strong></td><th>Period Expenditure</th><td class="num"><strong>${ERP.formatINR(s.periodTotalExp)}</strong></td></tr>
                    <tr><th>Net Surplus / (Deficit)</th><td class="num"><strong>${ERP.formatINR(s.periodSurplus)}</strong></td><th>Program Efficiency Ratio</th><td class="num">${s.programRatioPct.toFixed(1)}% Program / ${(100 - s.programRatioPct).toFixed(1)}% Admin</td></tr>
                    <tr><th>Active Verified Members</th><td class="num">${s.activeMembersCount}</td><th>Beneficiaries / Blood Donors</th><td class="num">${s.beneficiariesCount} / ${s.bloodDonorsCount}</td></tr>
                    <tr><th>Compliance Health Score</th><td class="num">${s.complianceScore}% (${s.overdueDocs} overdue)</td><th>BRS &amp; Physical Archive</th><td class="num">BRS ${s.brsPct}% | Vouchers ${s.voucherArchivePct}%</td></tr>
                    <tr><th>Fixed Assets &amp; Relief Stock</th><td class="num">${ERP.formatINR(s.totalAssetValue)} (${s.activeAssetsCount} items)</td><th>Pending Vouchers Queue</th><td class="num">${s.pendingVouchersAllCount} pending</td></tr>
                </tbody>
            </table>

            <h3 style="margin:16px 0 8px;">2. Campaign &amp; Program ROI Matrix</h3>
            <table>
                <thead><tr><th>Program / Event</th><th class="num">Receipts (₹)</th><th class="num">Expenses (₹)</th><th class="num">Net (₹)</th><th class="num">Beneficiaries</th><th class="num">Cost / Unit (₹)</th></tr></thead>
                <tbody>
                    ${s.roiRows.map(r => `
                        <tr>
                            <td><strong>${ERP.escapeHtml(r.tag)}</strong></td>
                            <td class="num">${ERP.formatINR(r.receipts)}</td>
                            <td class="num">${ERP.formatINR(r.expense)}</td>
                            <td class="num">${ERP.formatINR(r.receipts - r.expense)}</td>
                            <td class="num">${r.entries || '—'}</td>
                            <td class="num">${r.entries > 0 && r.expense > 0 ? ERP.formatINR(r.expense / r.entries) : '—'}</td>
                        </tr>`).join('') || '<tr><td colspan="6" style="text-align:center;">No tagged events in period</td></tr>'}
                </tbody>
            </table>

            <h3 style="margin:16px 0 8px;">3. Monthly Financial Trajectory (FY ${ERP.escapeHtml(ERP.activeFy)})</h3>
            <table>
                <thead><tr><th>Month</th><th class="num">Receipts (₹)</th><th class="num">Expenditure (₹)</th><th class="num">Monthly Net (₹)</th></tr></thead>
                <tbody>
                    ${s.monthlySeries.map(m => `
                        <tr>
                            <td>${m.label}</td>
                            <td class="num">${ERP.formatINR(m.income)}</td>
                            <td class="num">${ERP.formatINR(m.expense)}</td>
                            <td class="num">${ERP.formatINR(m.income - m.expense)}</td>
                        </tr>`).join('')}
                </tbody>
            </table>`;

        await ERP.openOfficialPrintWindow({
            title: 'BOARD MEETING EXECUTIVE MIS PACK',
            docCode: `MIS-FY${ERP.activeFy}`,
            subtitle: `Reporting Period: ${s.range.label}`,
            bodyHtml,
            qrText: `NHF|MIS|FY${ERP.activeFy}|LIQ:${s.totalLiquidity.toFixed(2)}|BEN:${s.beneficiariesCount}`,
            signatures: ['Operations (CEO)', 'Finance (Treasurer)', 'Governance (Secretary)', 'Chairman-Founder']
        });
    });

    document.getElementById('mis-pdf-pack-btn')?.addEventListener('click', () => {
        if (!misSnapshot || !window.jspdf || !window.jspdf.jsPDF) return;
        const s = misSnapshot;
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        let y = ERP.drawPdfLetterhead(doc, `Board Meeting Executive MIS Pack — FY ${ERP.activeFy}`, `Reporting Period: ${s.range.label} | Prepared by ${ERP.getDisplayName()}`);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.text('1. Executive KPI Scorecard', 12, y);

        doc.autoTable({
            startY: y + 3,
            head: [['Metric', 'Value', 'Key Context']],
            body: [
                ['Total Closing Liquidity', ERP.formatINR(s.totalLiquidity, false) + ' INR', `Cash: ${ERP.formatINR(s.closingCash, false)} | Bank: ${ERP.formatINR(s.closingBank, false)}`],
                ['Period Total Receipts', ERP.formatINR(s.periodReceipts, false) + ' INR', `${s.periodConfirmedReceiptsCount} confirmed receipts`],
                ['Period Total Expenditure', ERP.formatINR(s.periodTotalExp, false) + ' INR', `Program: ${s.programRatioPct.toFixed(1)}% | Admin: ${(100 - s.programRatioPct).toFixed(1)}%`],
                ['Net Surplus / Deficit', ERP.formatINR(s.periodSurplus, false) + ' INR', `FY Opening Liquidity: ${ERP.formatINR(s.openingCash + s.openingBank, false)}`],
                ['Active Verified Members', String(s.activeMembersCount), `${s.pendingAppsCount} pending applications`],
                ['Grassroots Impact (Period)', `${s.beneficiariesCount} Beneficiaries`, `${s.bloodDonorsCount} Blood Donors | ${s.volunteersCount} Volunteers`],
                ['Compliance & BRS Health', `${s.complianceScore}% / ${s.brsPct}%`, `${s.overdueDocs} overdue docs | ${s.unreconciledPb} unreconciled bank entries`],
                ['Fixed Assets & Relief Stock', ERP.formatINR(s.totalAssetValue, false) + ' INR', `${s.activeAssetsCount} active items | ${s.voucherArchivePct}% vouchers archived`]
            ],
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2.2 },
            headStyles: { fillColor: [15, 23, 42], textColor: 255 }
        });

        y = doc.lastAutoTable.finalY + 9;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.text('2. Campaign & Program ROI Matrix', 12, y);

        doc.autoTable({
            startY: y + 3,
            head: [['Program / Event Tag', 'Receipts (INR)', 'Expenses (INR)', 'Net (INR)', 'Entries', 'Cost/Unit']],
            body: s.roiRows.length > 0
                ? s.roiRows.map(r => [
                    r.tag,
                    ERP.formatINR(r.receipts, false),
                    ERP.formatINR(r.expense, false),
                    ERP.formatINR(r.receipts - r.expense, false),
                    r.entries || '—',
                    r.entries > 0 && r.expense > 0 ? ERP.formatINR(r.expense / r.entries, false) : '—'
                ])
                : [['No event-tagged transactions in selected period', '', '', '', '', '']],
            theme: 'grid',
            styles: { fontSize: 7.8, cellPadding: 2.1 },
            headStyles: { fillColor: [5, 150, 105], textColor: 255 },
            columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } }
        });

        const fname = `NHF_Board_MIS_Pack_FY${ERP.activeFy}.pdf`;
        doc.save(fname);
        ERP.logActivity('MIS Board Pack Export', `Downloaded ${fname} (${s.range.label})`);
    });

    document.getElementById('mis-excel-btn')?.addEventListener('click', () => {
        if (!misSnapshot || typeof XLSX === 'undefined') return;
        const s = misSnapshot;
        const wb = XLSX.utils.book_new();

        const wsKpi = XLSX.utils.json_to_sheet([
            { Metric: 'Reporting Period', Value: s.range.label },
            { Metric: 'Closing Cash (INR)', Value: s.closingCash },
            { Metric: 'Closing Bank (INR)', Value: s.closingBank },
            { Metric: 'Total Liquidity (INR)', Value: s.totalLiquidity },
            { Metric: 'Period Receipts (INR)', Value: s.periodReceipts },
            { Metric: 'Period Program Expenditure (INR)', Value: s.periodProgramExp },
            { Metric: 'Period Admin Expenditure (INR)', Value: s.periodAdminExp },
            { Metric: 'Net Surplus / Deficit (INR)', Value: s.periodSurplus },
            { Metric: 'Program Efficiency (%)', Value: Number(s.programRatioPct.toFixed(2)) },
            { Metric: 'Active Members', Value: s.activeMembersCount },
            { Metric: 'Beneficiaries Served', Value: s.beneficiariesCount },
            { Metric: 'Blood Donors Logged', Value: s.bloodDonorsCount },
            { Metric: 'Volunteers Logged', Value: s.volunteersCount },
            { Metric: 'Compliance Score (%)', Value: s.complianceScore },
            { Metric: 'BRS Reconciled (%)', Value: s.brsPct },
            { Metric: 'Vouchers Physically Archived (%)', Value: s.voucherArchivePct },
            { Metric: 'Fixed Assets & Relief Stock Value (INR)', Value: s.totalAssetValue }
        ]);
        XLSX.utils.book_append_sheet(wb, wsKpi, '1_Executive_KPIs');

        const wsMonthly = XLSX.utils.json_to_sheet(s.monthlySeries.map(m => ({
            Month: m.label,
            'Receipts (INR)': m.income,
            'Expenditure (INR)': m.expense,
            'Net Cashflow (INR)': m.income - m.expense
        })));
        XLSX.utils.book_append_sheet(wb, wsMonthly, '2_Monthly_Cashflow');

        const wsRoi = XLSX.utils.json_to_sheet(s.roiRows.map(r => ({
            'Program / Event': r.tag,
            'Receipts (INR)': r.receipts,
            'Expenditure (INR)': r.expense,
            'Net Balance (INR)': r.receipts - r.expense,
            'Field Entries / Beneficiaries': r.entries,
            'Avg Cost per Unit (INR)': r.entries > 0 && r.expense > 0 ? Number((r.expense / r.entries).toFixed(2)) : 0
        })));
        XLSX.utils.book_append_sheet(wb, wsRoi, '3_Program_ROI');

        const fname = `NHF_MIS_Summary_FY${ERP.activeFy}.xlsx`;
        XLSX.writeFile(wb, fname);
        ERP.logActivity('MIS Excel Export', `Exported ${fname}`);
        ERP.toast(`Downloaded ${fname}!`, 'success');
    });

    // =========================================================================
    // INITIAL LOAD
    // =========================================================================
    await reloadAllMisData();
});