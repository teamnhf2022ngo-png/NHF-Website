/* ============================================================================
   NHF GOVERNANCE & POLICY ENGINE (CHAIRMAN-ONLY)
   Controls Live Rupee Thresholds, Multi-Role Workflow Routing, Role Boundary
   Templates (Layer 1), Financial Year Locks & Statutory Receipt Policies
   ============================================================================ */

document.addEventListener('DOMContentLoaded', async () => {
    const ERP = window.NHFOffice;
    if (!ERP) return;

    const ok = await ERP.init({
        chairmanOnly: true,
        pageTitle: 'Governance & Policy Engine',
        pageSubtitle: 'Configure live approval thresholds, workflow rules, role boundaries, and Financial Year locks',
        pageIcon: 'fa-solid fa-scale-balanced',
        showFySelector: false
    });
    if (!ok) return;

    const CORE_ROLE_KEYS = ['treasurer', 'secretary', 'ceo', 'co-founder', 'it-head'];
    const ERP_MODULE_KEYS = ['mis', 'treasurer', 'ledger', 'passbooks', 'office_docs', 'datasheets', 'annual_reports'];
    const WEB_PERM_KEYS = [
        { key: 'content',       label: 'Content' },
        { key: 'announcements', label: 'Notices' },
        { key: 'media',         label: 'Media' },
        { key: 'popup',         label: 'Popup' },
        { key: 'members',       label: 'Members' }
    ];
    const PERM_LEVEL_OPTIONS = [
        { value: 'none',    label: 'None (Hidden)' },
        { value: 'view',    label: 'View Only' },
        { value: 'manage',  label: 'Draft / Manage' },
        { value: 'verify',  label: 'Verify (Checker)' },
        { value: 'approve', label: 'Approve / Full' }
    ];

    // =========================================================================
    // TAB SWITCHING
    // =========================================================================
    document.querySelectorAll('.erp-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.erp-tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.querySelectorAll('.gov-tab-panel').forEach(p => p.classList.add('hidden'));
            document.getElementById(btn.dataset.tab)?.classList.remove('hidden');
        });
    });

    // =========================================================================
    // HELPERS: ROLE LIST FOR CHECKBOX PILLS
    // =========================================================================
    function getAllRoutingRoles() {
        const list = [{ key: 'chairman', label: 'Chairman-Founder' }];
        (ERP.rolePolicies || []).forEach(p => {
            const k = String(p.role_key).toLowerCase();
            if (!list.some(item => item.key === k)) {
                list.push({ key: k, label: p.role_label || ERP.formatRoleLabel(k) });
            }
        });
        return list;
    }

    function renderRolePills(containerName, selectedRoles = []) {
        const selectedSet = new Set((selectedRoles || []).map(r => String(r).toLowerCase()));
        return getAllRoutingRoles().map(r => {
            const checked = selectedSet.has(r.key) ? 'checked' : '';
            return `
                <label class="checkbox-pill">
                    <input type="checkbox" name="${ERP.escapeHtml(containerName)}" value="${ERP.escapeHtml(r.key)}" ${checked}>
                    <span>${ERP.escapeHtml(r.label)}</span>
                </label>`;
        }).join('');
    }

    function getCheckedPillValues(containerName) {
        const vals = Array.from(document.querySelectorAll(`input[name="${containerName}"]:checked`))
            .map(el => el.value.toLowerCase());
        return Array.from(new Set(vals));
    }

    // =========================================================================
    // TAB 1: THRESHOLDS & WORKFLOW ROUTING
    // =========================================================================
    const tier1MaxInput = document.getElementById('tier1-max');
    const tier2MaxInput = document.getElementById('tier2-max');
    const tier3Display = document.getElementById('tier3-display');
    const tierLiveSummary = document.getElementById('tier-live-summary');
    const tier1RangeHint = document.getElementById('tier1-range-hint');
    const tier2RangeHint = document.getElementById('tier2-range-hint');
    const tierRoutingContainer = document.getElementById('tier-routing-container');

    function updateLiveTierPreview() {
        const t1 = Math.max(0, parseFloat(tier1MaxInput.value) || 0);
        const t2 = Math.max(t1, parseFloat(tier2MaxInput.value) || 0);

        if (tier1RangeHint) {
            tier1RangeHint.textContent = t1 === 0
                ? 'Tier 1 disabled (₹0) — all expenses start at Tier 2.'
                : `Applies to expenses up to ${ERP.formatINR(t1)}.`;
        }
        if (tier2RangeHint) {
            tier2RangeHint.textContent = `Applies above ${ERP.formatINR(t1)} up to ${ERP.formatINR(t2)}.`;
        }
        if (tier3Display) {
            tier3Display.value = `Above ${ERP.formatINR(t2)}`;
        }
        if (tierLiveSummary) {
            tierLiveSummary.textContent = `T1 ≤ ${ERP.formatINR(t1)} | T2 ≤ ${ERP.formatINR(t2)} | T3 > ${ERP.formatINR(t2)}`;
        }
    }

    tier1MaxInput?.addEventListener('input', updateLiveTierPreview);
    tier2MaxInput?.addEventListener('input', updateLiveTierPreview);

    function populateThresholdsUI() {
        const cfg = ERP.settings;
        if (!cfg) return;

        const lastUpd = document.getElementById('gov-last-updated');
        if (lastUpd) {
            lastUpd.textContent = cfg.updated_by
                ? `Last updated by ${cfg.updated_by} (${ERP.formatDateGB(cfg.updated_at)})`
                : 'Default Policy Active';
        }

        tier1MaxInput.value = Number(cfg.tier1_max_amount ?? 2000);
        tier2MaxInput.value = Number(cfg.tier2_max_amount ?? 15000);
        updateLiveTierPreview();

        document.getElementById('toggle-tier3-resolution').checked = !!cfg.tier3_require_resolution;
        document.getElementById('toggle-no-self-approval').checked = !!cfg.strict_no_self_approval;
        document.getElementById('toggle-chairman-override').checked = !!cfg.chairman_solo_override;

        const tiers = [
            {
                num: 1,
                badgeClass: 'tier-1',
                title: 'Tier 1 — Petty / Routine Expenses',
                maker: cfg.tier1_maker_roles,
                checker: cfg.tier1_checker_roles,
                approver: cfg.tier1_approver_roles
            },
            {
                num: 2,
                badgeClass: 'tier-2',
                title: 'Tier 2 — Operational / Event Expenses',
                maker: cfg.tier2_maker_roles,
                checker: cfg.tier2_checker_roles,
                approver: cfg.tier2_approver_roles
            },
            {
                num: 3,
                badgeClass: 'tier-3',
                title: 'Tier 3 — Major / Capital / Policy Expenses',
                maker: cfg.tier3_maker_roles,
                checker: cfg.tier3_checker_roles,
                approver: cfg.tier3_approver_roles
            }
        ];

        tierRoutingContainer.innerHTML = tiers.map(t => `
            <div style="border:1px solid var(--erp-border); border-radius:10px; padding:16px; background:#f8fafc;">
                <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
                    <span class="tier-badge ${t.badgeClass}">${ERP.escapeHtml(t.title)}</span>
                </div>
                <div class="erp-form-grid-3" style="margin-bottom:0;">
                    <div class="form-group">
                        <label>1. Maker Roles (Can Initiate / Draft)</label>
                        <div class="checkbox-pill-group">${renderRolePills(`t${t.num}_maker`, t.maker)}</div>
                    </div>
                    <div class="form-group">
                        <label>2. Checker Roles (Verify Bills &amp; Ledger)</label>
                        <div class="checkbox-pill-group">${renderRolePills(`t${t.num}_checker`, t.checker)}</div>
                    </div>
                    <div class="form-group">
                        <label>3. Final Approver Roles (Sanction Payout)</label>
                        <div class="checkbox-pill-group">${renderRolePills(`t${t.num}_approver`, t.approver)}</div>
                    </div>
                </div>
            </div>
        `).join('');
    }

    document.getElementById('reset-thresholds-btn')?.addEventListener('click', () => {
        populateThresholdsUI();
        ERP.toast('Reverted unsaved threshold changes.', 'info');
    });

    document.getElementById('thresholds-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const t1 = parseFloat(tier1MaxInput.value);
        const t2 = parseFloat(tier2MaxInput.value);

        if (isNaN(t1) || isNaN(t2) || t1 < 0 || t2 < t1) {
            ERP.toast('Tier 2 Ceiling must be greater than or equal to Tier 1 Ceiling.', 'error');
            return;
        }

        const t1Approvers = getCheckedPillValues('t1_approver');
        const t2Approvers = getCheckedPillValues('t2_approver');
        const t3Approvers = getCheckedPillValues('t3_approver');

        if (!t1Approvers.length || !t2Approvers.length || !t3Approvers.length) {
            ERP.toast('Every tier must have at least one Final Approver role selected.', 'error');
            return;
        }

        const btn = document.getElementById('save-thresholds-btn');
        const origHtml = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving Policy...';

        const prev = ERP.settings || {};
        const payload = {
            tier1_max_amount: t1,
            tier2_max_amount: t2,
            tier1_maker_roles: getCheckedPillValues('t1_maker'),
            tier1_checker_roles: getCheckedPillValues('t1_checker'),
            tier1_approver_roles: t1Approvers,
            tier2_maker_roles: getCheckedPillValues('t2_maker'),
            tier2_checker_roles: getCheckedPillValues('t2_checker'),
            tier2_approver_roles: t2Approvers,
            tier3_maker_roles: getCheckedPillValues('t3_maker'),
            tier3_checker_roles: getCheckedPillValues('t3_checker'),
            tier3_approver_roles: t3Approvers,
            tier3_require_resolution: document.getElementById('toggle-tier3-resolution').checked,
            strict_no_self_approval: document.getElementById('toggle-no-self-approval').checked,
            chairman_solo_override: document.getElementById('toggle-chairman-override').checked,
            updated_by: ERP.getDisplayName(),
            updated_at: new Date().toISOString()
        };

        try {
            const { error } = await ERP.supabase
                .from('governance_settings')
                .update(payload)
                .eq('id', 1);
            if (error) throw error;

            await ERP.logActivity(
                'Governance Policy Update',
                `Updated expense approval tiers: T1 ${ERP.formatINR(prev.tier1_max_amount)} → ${ERP.formatINR(t1)}, T2 ${ERP.formatINR(prev.tier2_max_amount)} → ${ERP.formatINR(t2)}. Strict No Self-Approval: ${payload.strict_no_self_approval ? 'ON' : 'OFF'}.`
            );

            await ERP.refreshCoreConfig();
            populateThresholdsUI();
            ERP.toast('Approval thresholds and workflow routing saved!', 'success');
        } catch (err) {
            console.error('Save thresholds error:', err);
            ERP.toast(err.message || 'Failed to save approval thresholds.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = origHtml;
        }
    });

    // =========================================================================
    // TAB 2: ROLE BOUNDARY TEMPLATES (LAYER 1)
    // =========================================================================
    const roleMatrixTbody = document.getElementById('role-matrix-tbody');

    function buildPermSelectHtml(roleKey, modKey, currentVal) {
        const val = String(currentVal || 'none').toLowerCase();
        const opts = PERM_LEVEL_OPTIONS.map(o =>
            `<option value="${o.value}" ${o.value === val ? 'selected' : ''}>${o.label}</option>`
        ).join('');
        return `<select class="perm-select" data-role="${ERP.escapeHtml(roleKey)}" data-mod="${ERP.escapeHtml(modKey)}">${opts}</select>`;
    }

    function renderRoleMatrix() {
        if (!roleMatrixTbody) return;
        const policies = ERP.rolePolicies || [];

        if (policies.length === 0) {
            roleMatrixTbody.innerHTML = '<tr><td colspan="10" class="text-center text-muted">No role templates found.</td></tr>';
            return;
        }

        roleMatrixTbody.innerHTML = policies.map(p => {
            const rk = String(p.role_key).toLowerCase();
            const erpPerms = p.erp_permissions || {};
            const webPerms = p.website_permissions || {};
            const isCore = CORE_ROLE_KEYS.includes(rk);

            const erpCells = ERP_MODULE_KEYS.map(mk =>
                `<td>${buildPermSelectHtml(rk, mk, erpPerms[mk])}</td>`
            ).join('');

            const webChecks = WEB_PERM_KEYS.map(w => `
                <label style="display:inline-flex; align-items:center; gap:4px; font-size:0.76rem; font-weight:600; margin-right:8px; white-space:nowrap;">
                    <input type="checkbox" class="web-perm-cb" data-role="${ERP.escapeHtml(rk)}" data-web="${w.key}" ${webPerms[w.key] ? 'checked' : ''}>
                    ${w.label}
                </label>`
            ).join('');

            return `
                <tr data-role-row="${ERP.escapeHtml(rk)}">
                    <td>
                        <div class="fw-700">${ERP.escapeHtml(p.role_label)}</div>
                        <small class="text-muted">${ERP.escapeHtml(rk)}</small>
                        ${p.description ? `<div style="font-size:0.74rem; color:var(--erp-text-muted); margin-top:3px; line-height:1.3;">${ERP.escapeHtml(p.description)}</div>` : ''}
                    </td>
                    ${erpCells}
                    <td><div style="display:flex; flex-wrap:wrap; gap:4px 2px;">${webChecks}</div></td>
                    <td>
                        <div class="action-group" style="flex-wrap:wrap;">
                            <button type="button" class="btn btn-primary btn-sm save-role-btn" data-role="${ERP.escapeHtml(rk)}" title="Save Role Template">
                                <i class="fa-solid fa-floppy-disk"></i> Save
                            </button>
                            <button type="button" class="btn btn-emerald btn-sm sync-role-btn" data-role="${ERP.escapeHtml(rk)}" title="Push this template to all officers holding this role">
                                <i class="fa-solid fa-arrows-rotate"></i> Sync
                            </button>
                            ${!isCore ? `<button type="button" class="btn btn-danger btn-sm del-role-btn" data-role="${ERP.escapeHtml(rk)}" title="Delete Custom Role Template"><i class="fa-solid fa-trash"></i></button>` : ''}
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    roleMatrixTbody?.addEventListener('click', async (e) => {
        const saveBtn = e.target.closest('.save-role-btn');
        const syncBtn = e.target.closest('.sync-role-btn');
        const delBtn  = e.target.closest('.del-role-btn');

        if (saveBtn) {
            const rk = saveBtn.dataset.role;
            const row = roleMatrixTbody.querySelector(`tr[data-role-row="${CSS.escape(rk)}"]`);
            if (!row) return;

            const erp_permissions = {};
            row.querySelectorAll('.perm-select').forEach(sel => {
                erp_permissions[sel.dataset.mod] = sel.value;
            });

            const website_permissions = {};
            row.querySelectorAll('.web-perm-cb').forEach(cb => {
                website_permissions[cb.dataset.web] = cb.checked;
            });

            const orig = saveBtn.innerHTML;
            saveBtn.disabled = true;
            saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';

            try {
                const { error } = await ERP.supabase
                    .from('role_policies')
                    .update({
                        erp_permissions,
                        website_permissions,
                        updated_by: ERP.getDisplayName(),
                        updated_at: new Date().toISOString()
                    })
                    .eq('role_key', rk);
                if (error) throw error;

                await ERP.logActivity('Role Boundary Update', `Updated default boundary template for role "${ERP.formatRoleLabel(rk)}".`);
                await ERP.refreshCoreConfig();
                ERP.toast(`Saved boundary template for ${ERP.formatRoleLabel(rk)}.`, 'success');
            } catch (err) {
                console.error('Save role policy error:', err);
                ERP.toast('Error saving role boundary template.', 'error');
            } finally {
                saveBtn.disabled = false;
                saveBtn.innerHTML = orig;
            }
        }

        if (syncBtn) {
            const rk = syncBtn.dataset.role;
            const label = ERP.formatRoleLabel(rk);
            if (!confirm(`Push the saved "${label}" boundary template to ALL officers currently assigned the "${label}" role?\n\nThis will overwrite their individual module overrides to match the template.`)) {
                return;
            }

            const orig = syncBtn.innerHTML;
            syncBtn.disabled = true;
            syncBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';

            try {
                const { data: updatedCount, error } = await ERP.supabase.rpc('nhf_sync_role_policy_to_users', {
                    p_role_key: rk
                });
                if (error) throw error;

                await ERP.logActivity('Role Policy Sync', `Synced "${label}" boundary template to ${updatedCount || 0} officer account(s).`);
                ERP.toast(`Synced "${label}" template to ${updatedCount || 0} officer(s).`, 'success');
            } catch (err) {
                console.error('Sync role policy error:', err);
                ERP.toast(err.message || 'Failed to sync role template to users.', 'error');
            } finally {
                syncBtn.disabled = false;
                syncBtn.innerHTML = orig;
            }
        }

        if (delBtn) {
            const rk = delBtn.dataset.role;
            if (!confirm(`Delete custom role boundary template "${ERP.formatRoleLabel(rk)}"?`)) return;

            try {
                const { error } = await ERP.supabase.from('role_policies').delete().eq('role_key', rk);
                if (error) throw error;

                await ERP.logActivity('Role Boundary Deleted', `Deleted custom role boundary template "${rk}".`);
                await ERP.refreshCoreConfig();
                renderRoleMatrix();
                populateThresholdsUI();
                populateStatutoryUI();
                ERP.toast('Custom role template deleted.', 'success');
            } catch (err) {
                console.error('Delete role policy error:', err);
                ERP.toast('Could not delete custom role template.', 'error');
            }
        }
    });

    // Auto-slugify Role Display Name into Role Key
    const newRoleLabelInput = document.getElementById('new-role-label');
    const newRoleKeyInput = document.getElementById('new-role-key');
    newRoleLabelInput?.addEventListener('input', () => {
        if (!newRoleKeyInput.dataset.manualEdit) {
            newRoleKeyInput.value = newRoleLabelInput.value
                .toLowerCase()
                .trim()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '');
        }
    });
    newRoleKeyInput?.addEventListener('input', () => {
        newRoleKeyInput.dataset.manualEdit = newRoleKeyInput.value.trim() ? '1' : '';
    });

    document.getElementById('add-role-policy-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const roleLabel = newRoleLabelInput.value.trim();
        const roleKey = newRoleKeyInput.value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
        const description = document.getElementById('new-role-desc').value.trim();

        if (!roleLabel || !roleKey) {
            ERP.toast('Please provide a valid Role Display Name and System Key.', 'error');
            return;
        }
        if (roleKey === 'chairman') {
            ERP.toast('The Chairman role is reserved and immutable.', 'error');
            return;
        }

        const btn = document.getElementById('create-role-policy-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Creating...';

        try {
            const { error } = await ERP.supabase.from('role_policies').insert([{
                role_key: roleKey,
                role_label: roleLabel,
                description: description,
                updated_by: ERP.getDisplayName()
            }]);
            if (error) throw error;

            await ERP.logActivity('Role Boundary Created', `Created custom role template "${roleLabel}" (${roleKey}).`);
            e.target.reset();
            delete newRoleKeyInput.dataset.manualEdit;

            await ERP.refreshCoreConfig();
            renderRoleMatrix();
            populateThresholdsUI();
            populateStatutoryUI();
            ERP.toast(`Custom role template "${roleLabel}" created!`, 'success');
        } catch (err) {
            console.error('Create role template error:', err);
            ERP.toast(err.message || 'Could not create custom role template (key may already exist).', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // =========================================================================
    // TAB 3: FINANCIAL YEARS & AUDIT LOCKS
    // =========================================================================
    const fyTableTbody = document.getElementById('fy-table-tbody');
    const fyEditModal = document.getElementById('fy-edit-modal');

    function renderFinancialYearsTable() {
        if (!fyTableTbody) return;
        const list = ERP.financialYears || [];

        if (list.length === 0) {
            fyTableTbody.innerHTML = '<tr><td colspan="7" class="text-center text-muted">No financial years configured.</td></tr>';
            return;
        }

        fyTableTbody.innerHTML = list.map(fy => {
            const activePill = fy.is_active
                ? '<span class="status-pill status-active"><i class="fa-solid fa-check"></i> Active FY</span>'
                : '<span class="status-pill status-draft">Inactive</span>';

            const lockPill = fy.is_locked
                ? `<span class="status-pill status-locked" title="Locked by ${ERP.escapeHtml(fy.locked_by || 'Chairman')}"><i class="fa-solid fa-lock"></i> Locked</span>`
                : '<span class="status-pill status-approved"><i class="fa-solid fa-lock-open"></i> Open</span>';

            return `
                <tr>
                    <td><span class="ref-badge">FY ${ERP.escapeHtml(fy.fy_code)}</span></td>
                    <td>${ERP.formatDateGB(fy.start_date)} &ndash; ${ERP.formatDateGB(fy.end_date)}</td>
                    <td class="num-col">${ERP.formatINR(fy.opening_cash)}</td>
                    <td class="num-col">${ERP.formatINR(fy.opening_bank)}</td>
                    <td>${activePill}</td>
                    <td>${lockPill}</td>
                    <td>
                        <div class="action-group" style="flex-wrap:wrap;">
                            ${!fy.is_active ? `<button type="button" class="btn btn-primary btn-sm set-active-fy-btn" data-fy="${ERP.escapeHtml(fy.fy_code)}"><i class="fa-solid fa-star"></i> Set Active</button>` : ''}
                            ${!fy.is_locked ? `<button type="button" class="btn btn-outline btn-sm edit-fy-btn" data-fy="${ERP.escapeHtml(fy.fy_code)}" data-cash="${fy.opening_cash}" data-bank="${fy.opening_bank}"><i class="fa-solid fa-pen"></i> Opening Bal</button>` : ''}
                            <button type="button" class="btn ${fy.is_locked ? 'btn-warning' : 'btn-danger'} btn-sm toggle-lock-fy-btn" data-fy="${ERP.escapeHtml(fy.fy_code)}" data-locked="${fy.is_locked ? '1' : '0'}">
                                <i class="fa-solid ${fy.is_locked ? 'fa-lock-open' : 'fa-lock'}"></i> ${fy.is_locked ? 'Unlock' : 'Lock FY'}
                            </button>
                        </div>
                    </td>
                </tr>`;
        }).join('');
    }

    fyTableTbody?.addEventListener('click', async (e) => {
        const setActiveBtn = e.target.closest('.set-active-fy-btn');
        const editBtn      = e.target.closest('.edit-fy-btn');
        const lockBtn      = e.target.closest('.toggle-lock-fy-btn');

        if (setActiveBtn) {
            const fyCode = setActiveBtn.dataset.fy;
            try {
                await ERP.supabase.from('financial_years').update({ is_active: false }).neq('fy_code', fyCode);
                const { error: e1 } = await ERP.supabase.from('financial_years').update({ is_active: true }).eq('fy_code', fyCode);
                if (e1) throw e1;
                const { error: e2 } = await ERP.supabase.from('governance_settings').update({ active_fy: fyCode, updated_by: ERP.getDisplayName(), updated_at: new Date().toISOString() }).eq('id', 1);
                if (e2) throw e2;

                sessionStorage.setItem('nhf_active_fy', fyCode);
                await ERP.logActivity('Financial Year Switched', `Set active working Financial Year to FY ${fyCode}.`);
                await ERP.refreshCoreConfig();
                renderFinancialYearsTable();

                const sideFy = document.getElementById('sidebar-fy-display');
                if (sideFy) sideFy.innerHTML = `<i class="fa-regular fa-calendar"></i> FY ${ERP.escapeHtml(fyCode)}`;
                ERP.toast(`Active Financial Year switched to FY ${fyCode}.`, 'success');
            } catch (err) {
                console.error('Set active FY error:', err);
                ERP.toast('Failed to switch active Financial Year.', 'error');
            }
        }

        if (editBtn) {
            const fyCode = editBtn.dataset.fy;
            document.getElementById('fy-edit-code').value = fyCode;
            document.getElementById('fy-edit-label').textContent = `Financial Year: FY ${fyCode}`;
            document.getElementById('fy-edit-cash').value = Number(editBtn.dataset.cash || 0);
            document.getElementById('fy-edit-bank').value = Number(editBtn.dataset.bank || 0);
            fyEditModal.classList.remove('hidden');
        }

        if (lockBtn) {
            const fyCode = lockBtn.dataset.fy;
            const currentlyLocked = lockBtn.dataset.locked === '1';
            const msg = currentlyLocked
                ? `Unlock FY ${fyCode}? This will allow authorized officers to post or reverse vouchers in this year again.`
                : `LOCK FY ${fyCode} for Audit?\n\nOnce locked, NO officer can create, edit, approve, or reverse financial vouchers in FY ${fyCode} until unlocked by the Chairman.`;

            if (!confirm(msg)) return;

            try {
                const { error } = await ERP.supabase
                    .from('financial_years')
                    .update({
                        is_locked: !currentlyLocked,
                        locked_by: !currentlyLocked ? ERP.getDisplayName() : null,
                        locked_at: !currentlyLocked ? new Date().toISOString() : null
                    })
                    .eq('fy_code', fyCode);
                if (error) throw error;

                await ERP.logActivity(
                    'Financial Year Lock',
                    `${!currentlyLocked ? 'Locked' : 'Unlocked'} Financial Year FY ${fyCode}.`
                );
                await ERP.refreshCoreConfig();
                renderFinancialYearsTable();
                ERP.toast(`FY ${fyCode} is now ${!currentlyLocked ? 'LOCKED' : 'OPEN'}.`, 'success');
            } catch (err) {
                console.error('FY lock error:', err);
                ERP.toast('Failed to update Financial Year lock status.', 'error');
            }
        }
    });

    // FY Opening Balance Modal Events
    const closeFyModal = () => fyEditModal.classList.add('hidden');
    document.getElementById('close-fy-modal')?.addEventListener('click', closeFyModal);
    document.getElementById('cancel-fy-modal')?.addEventListener('click', closeFyModal);

    document.getElementById('fy-edit-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fyCode = document.getElementById('fy-edit-code').value;
        const openingCash = parseFloat(document.getElementById('fy-edit-cash').value) || 0;
        const openingBank = parseFloat(document.getElementById('fy-edit-bank').value) || 0;

        try {
            const { error } = await ERP.supabase
                .from('financial_years')
                .update({ opening_cash: openingCash, opening_bank: openingBank })
                .eq('fy_code', fyCode);
            if (error) throw error;

            await ERP.logActivity('Opening Balance Updated', `Set FY ${fyCode} Opening Cash: ${ERP.formatINR(openingCash)}, Opening Bank: ${ERP.formatINR(openingBank)}.`);
            closeFyModal();
            await ERP.refreshCoreConfig();
            renderFinancialYearsTable();
            ERP.toast(`Updated opening balances for FY ${fyCode}.`, 'success');
        } catch (err) {
            console.error('Update FY balances error:', err);
            ERP.toast('Error updating opening balances.', 'error');
        }
    });

    // Auto-fill Start & End Dates when typing FY Code like "2027-28"
    document.getElementById('new-fy-code')?.addEventListener('input', (e) => {
        const match = e.target.value.trim().match(/^(\d{4})-(\d{2})$/);
        if (match) {
            const startYear = parseInt(match[1], 10);
            const endYear = startYear + 1;
            document.getElementById('new-fy-start').value = `${startYear}-04-01`;
            document.getElementById('new-fy-end').value = `${endYear}-03-31`;
        }
    });

    document.getElementById('add-fy-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fyCode = document.getElementById('new-fy-code').value.trim();
        const startDate = document.getElementById('new-fy-start').value;
        const endDate = document.getElementById('new-fy-end').value;
        const openingCash = parseFloat(document.getElementById('new-fy-cash').value) || 0;
        const openingBank = parseFloat(document.getElementById('new-fy-bank').value) || 0;

        if (!fyCode || !startDate || !endDate || endDate <= startDate) {
            ERP.toast('Please enter a valid Financial Year code and date range.', 'error');
            return;
        }

        const btn = document.getElementById('create-fy-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Creating...';

        try {
            const { error } = await ERP.supabase.from('financial_years').insert([{
                fy_code: fyCode,
                start_date: startDate,
                end_date: endDate,
                opening_cash: openingCash,
                opening_bank: openingBank,
                is_active: false,
                is_locked: false
            }]);
            if (error) throw error;

            await ERP.logActivity('Financial Year Created', `Opened new Financial Year FY ${fyCode} (${startDate} to ${endDate}).`);
            e.target.reset();
            await ERP.refreshCoreConfig();
            renderFinancialYearsTable();
            ERP.toast(`Financial Year FY ${fyCode} created!`, 'success');
        } catch (err) {
            console.error('Create FY error:', err);
            ERP.toast(err.message || 'Failed to create Financial Year (code may already exist).', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // =========================================================================
    // TAB 4: STATUTORY IDENTITIES, DONATION RECEIPTS & COMPLIANCE ALERTS
    // =========================================================================
    function populateStatutoryUI() {
        const cfg = ERP.settings;
        if (!cfg) return;

        document.getElementById('stat-pan').value = cfg.org_pan || '';
        document.getElementById('stat-12a').value = cfg.org_12a_reg || '';
        document.getElementById('stat-80g').value = cfg.org_80g_reg || '';
        document.getElementById('stat-csr1').value = cfg.org_csr1_reg || '';

        document.getElementById('toggle-80g').checked = !!cfg.enable_80g_receipt;
        document.getElementById('toggle-auto-email-receipt').checked = !!cfg.auto_email_receipts;
        document.getElementById('stat-pan-threshold').value = Number(cfg.pan_required_above ?? 2000);
        document.getElementById('stat-alert-days').value = Array.isArray(cfg.compliance_alert_days)
            ? cfg.compliance_alert_days.join(', ')
            : '30, 7';

        const alertPills = document.getElementById('compliance-alert-roles-pills');
        if (alertPills) {
            alertPills.innerHTML = renderRolePills('compliance_alert_role', cfg.compliance_alert_roles || ['secretary', 'treasurer', 'chairman']);
        }
    }

    document.getElementById('statutory-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();

        const rawDays = document.getElementById('stat-alert-days').value;
        const alertDays = rawDays
            .split(',')
            .map(s => parseInt(s.trim(), 10))
            .filter(n => !isNaN(n) && n > 0)
            .sort((a, b) => b - a);

        if (alertDays.length === 0) {
            ERP.toast('Enter at least one positive number for Compliance Reminder Lead Days (e.g., 30, 7).', 'error');
            return;
        }

        const btn = document.getElementById('save-statutory-btn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

        const payload = {
            org_pan: document.getElementById('stat-pan').value.trim().toUpperCase(),
            org_12a_reg: document.getElementById('stat-12a').value.trim(),
            org_80g_reg: document.getElementById('stat-80g').value.trim(),
            org_csr1_reg: document.getElementById('stat-csr1').value.trim(),
            enable_80g_receipt: document.getElementById('toggle-80g').checked,
            auto_email_receipts: document.getElementById('toggle-auto-email-receipt').checked,
            pan_required_above: Math.max(0, parseFloat(document.getElementById('stat-pan-threshold').value) || 0),
            compliance_alert_days: alertDays,
            compliance_alert_roles: getCheckedPillValues('compliance_alert_role'),
            updated_by: ERP.getDisplayName(),
            updated_at: new Date().toISOString()
        };

        try {
            const { error } = await ERP.supabase
                .from('governance_settings')
                .update(payload)
                .eq('id', 1);
            if (error) throw error;

            await ERP.logActivity(
                'Statutory Policy Update',
                `Updated statutory registrations, 80G Receipts (${payload.enable_80g_receipt ? 'ON' : 'OFF'}), and compliance alerts (${alertDays.join('/')} days).`
            );

            await ERP.refreshCoreConfig();
            populateStatutoryUI();
            ERP.toast('Statutory identities and alert rules saved!', 'success');
        } catch (err) {
            console.error('Save statutory settings error:', err);
            ERP.toast('Error saving statutory settings.', 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    });

    // =========================================================================
    // INITIALIZE ALL TABS
    // =========================================================================
    populateThresholdsUI();
    renderRoleMatrix();
    renderFinancialYearsTable();
    populateStatutoryUI();
});