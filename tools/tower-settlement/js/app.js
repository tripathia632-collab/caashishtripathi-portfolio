/**
 * Tower CAM & Settlement Studio — Interactive Application Controller
 */
(function () {
  'use strict';

  const Engine = window.SettlementEngine;
  const Samples = window.SapSampleData;
  const XLSX = window.XLSX;

  const state = {
    companies: Samples.COMPANIES.map((c) => ({
      name: c.name,
      developerEntity: c.developerEntity,
      towers: [...c.towers]
    })),
    selectedCompany: Samples.COMPANIES[0].name,
    selectedTower: Samples.COMPANIES[0].towers[0],
    // Per-slot temporary upload state for active Company+Tower
    slots: {
      zsd_unit: null,
      zsales: null,
      zsales_other_charges: null,
      cam: null
    },
    // Processed towers keyed by id (`company::tower`)
    processedMap: new Map(),
    activeTowerId: null,
    overviewScope: 'master', // 'master' | 'tower'
    activeTab: 'master',     // 'master' | 'summary' | 'units' | 'cam'
    masterFilterCompany: 'ALL',
    masterSearch: '',
    groupByCompany: false,
    unitStatusFilter: 'all',
    unitSort: 'serial',
    unitSearch: '',
    unitPage: 1,
    unitPageSize: 50,
    customModalMode: null    // 'company' | 'tower'
  };

  const $ = (id) => document.getElementById(id);
  const els = {};

  function cacheElements() {
    [
      'companySelect', 'towerSelect', 'addCompanyBtn', 'addTowerBtn',
      'camStartInput', 'cutOffInput', 'devEntityInput', 'targetTowerHint',
      'uploadSlots', 'validationBox', 'processTowerBtn', 'loadActiveSampleBtn',
      'loadPortfolioBtn', 'emptyLoadPortfolioBtn', 'towerCountBadge',
      'clearTowersBtn', 'towerQueueList', 'overviewScopePill',
      'scopeMasterBtn', 'scopeTowerBtn', 'kpiUnits', 'kpiUnitsSub',
      'kpiCollections', 'kpiCollectionsSub', 'kpiExpenses', 'kpiExpensesSub',
      'kpiProfit', 'kpiProfitSub', 'devContributionNote', 'streamProfitBody',
      'workspaceStatLine', 'exportTowerBtn', 'exportMasterBtn',
      'tabMasterBadge', 'tabUnitsBadge', 'tabCamBadge', 'emptyState',
      'view_master', 'view_summary', 'view_units', 'view_cam',
      'masterCompanyFilter', 'groupByCompanyCheck', 'masterSearchInput',
      'masterThead', 'masterTbody', 'towerSummaryHeader', 'towerSummaryTbody',
      'unitStatusFilter', 'unitSortSelect', 'unitSearchInput',
      'unitsThead', 'unitsTbody', 'unitsPagerInfo', 'unitsPageSize',
      'unitsPrevBtn', 'unitsNextBtn', 'unitsPageNum',
      'camSummaryBanner', 'camThead', 'camTbody',
      'helpPopover', 'helpPopTitle', 'helpPopBody', 'helpPopClose',
      'privacyBtn', 'privacyModal', 'privacyCloseBtn',
      'customNameModal', 'customNameTitle', 'customNameLabel',
      'customNameInput', 'customNameCloseBtn', 'customNameCancelBtn',
      'customNameSaveBtn', 'toast'
    ].forEach((id) => { els[id] = $(id); });
  }

  const fmtInr = (n, decimals = 0) => {
    const val = Number(n || 0);
    return new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    }).format(val);
  };

  const fmtCurr = (n, decimals = 0) => `₹${fmtInr(n, decimals)}`;

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
  }

  function getActiveCompanyObj() {
    return state.companies.find((c) => c.name === state.selectedCompany) || state.companies[0];
  }

  function renderSelectors() {
    const compObj = getActiveCompanyObj();
    state.selectedCompany = compObj.name;
    if (!compObj.towers.includes(state.selectedTower)) {
      state.selectedTower = compObj.towers[0] || 'Tower A';
    }

    els.companySelect.innerHTML = state.companies.map((c) => {
      const doneCount = c.towers.filter((t) => state.processedMap.has(`${c.name}::${t}`)).length;
      const suffix = doneCount > 0 ? ` (${doneCount} ready)` : '';
      return `<option value="${esc(c.name)}"${c.name === state.selectedCompany ? ' selected' : ''}>${esc(c.name + suffix)}</option>`;
    }).join('');

    els.towerSelect.innerHTML = compObj.towers.map((t) => {
      const isReady = state.processedMap.has(`${compObj.name}::${t}`);
      const suffix = isReady ? ' ✓' : '';
      return `<option value="${esc(t)}"${t === state.selectedTower ? ' selected' : ''}>${esc(t + suffix)}</option>`;
    }).join('');

    els.targetTowerHint.textContent = `Target: ${state.selectedCompany} → ${state.selectedTower}`;
    if (!els.devEntityInput.dataset.userEdited) {
      els.devEntityInput.value = compObj.developerEntity || `${compObj.name.split(' ')[0]} Promoters LLP`;
    }
  }

  function renderSlots() {
    const keys = ['zsd_unit', 'zsales', 'zsales_other_charges', 'cam'];
    const allWarnings = [];
    let validCount = 0;

    keys.forEach((key) => {
      const slotEl = els.uploadSlots.querySelector(`[data-slot="${key}"]`);
      const badgeEl = $(`badge_${key}`);
      const metaEl = $(`meta_${key}`);
      const parsed = state.slots[key];

      slotEl.classList.remove('is-valid', 'is-warn');
      badgeEl.classList.remove('pending', 'ok', 'bad');

      if (!parsed) {
        badgeEl.classList.add('pending');
        badgeEl.textContent = 'Waiting';
        const hints = {
          zsd_unit: 'Unit Code, Status, Config, Carpet & Other Area',
          zsales: 'Material/Unit, Customer Ref, Name, Booking & Poss. Date',
          zsales_other_charges: 'ZOTHER_AMC, ZOTHER_FED, ZOTHER_SAM & Values',
          cam: 'Vendor (BMC Water), Taxable, Tower, NTA & Club House'
        };
        metaEl.textContent = hints[key];
      } else if (parsed.validation.valid) {
        validCount++;
        slotEl.classList.add('is-valid');
        badgeEl.classList.add('ok');
        badgeEl.textContent = 'Valid';
        metaEl.textContent = `${parsed.fileName} · ${parsed.rows.length} rows`;
        if (parsed.validation.warnings.length) {
          parsed.validation.warnings.forEach((w) => allWarnings.push(`${Engine.SLOT_META[key].short}: ${w}`));
        }
      } else {
        slotEl.classList.add('is-warn');
        badgeEl.classList.add('bad');
        badgeEl.textContent = 'Check file';
        metaEl.textContent = `${parsed.fileName} — invalid format`;
        parsed.validation.warnings.forEach((w) => allWarnings.push(`${Engine.SLOT_META[key].short}: ${w}`));
      }
    });

    if (allWarnings.length) {
      els.validationBox.classList.remove('hidden');
      els.validationBox.innerHTML = `<strong>Validation warning</strong>${allWarnings.map((w) => `<div>• ${esc(w)}</div>`).join('')}`;
    } else {
      els.validationBox.classList.add('hidden');
      els.validationBox.innerHTML = '';
    }

    els.processTowerBtn.disabled = validCount < 4;
  }

  function handleSlotFile(slotKey, file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const buf = new Uint8Array(e.target.result);
        const parsed = Engine.parseUploadedWorkbook(buf, file.name, slotKey);
        state.slots[slotKey] = parsed;
        renderSlots();

        if (!parsed.validation.valid) {
          showToast(`Warning in ${Engine.SLOT_META[slotKey].short}: check uploaded file`);
        } else {
          const allValid = Object.values(state.slots).every((s) => s && s.validation.valid);
          if (allValid) {
            processCurrentTower(true);
          } else {
            showToast(`${Engine.SLOT_META[slotKey].short} loaded (${parsed.rows.length} rows)`);
          }
        }
      } catch (err) {
        showToast(`Could not read ${file.name}: ${err.message}`);
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function processCurrentTower(silentAuto) {
    try {
      const compObj = getActiveCompanyObj();
      const result = Engine.computeTowerSettlement({
        companyName: state.selectedCompany,
        towerName: state.selectedTower,
        files: state.slots,
        config: {
          camStartDate: els.camStartInput.value || '2026-08-01',
          cutOffDate: els.cutOffInput.value || '2026-10-31',
          developerEntity: (els.devEntityInput.value || '').trim() || compObj.developerEntity
        }
      });

      const prev = state.processedMap.get(result.id);
      if (prev) result.includedInMaster = prev.includedInMaster;

      state.processedMap.set(result.id, result);
      state.activeTowerId = result.id;
      state.unitPage = 1;
      if (state.processedMap.size === 1) {
        state.overviewScope = 'tower';
        state.activeTab = 'summary';
      }

      renderAll();
      showToast(
        silentAuto
          ? `All 4 files valid — ${result.companyName} (${result.towerName}) calculated!`
          : `Processed ${result.companyName} · ${result.towerName} (${result.aggregates.totalUnits} units)`
      );
    } catch (err) {
      showToast(`Calculation error: ${err.message}`);
    }
  }

  function loadSingleTowerSample(companyName, towerName, quiet) {
    const sample = Samples.buildParsedSampleTower(companyName, towerName);
    const result = Engine.computeTowerSettlement({
      companyName,
      towerName,
      files: sample.files,
      config: {
        camStartDate: '2026-08-01',
        cutOffDate: '2026-10-31',
        developerEntity: sample.company.developerEntity
      }
    });
    state.processedMap.set(result.id, result);
    if (!quiet) {
      state.slots = sample.files;
      state.activeTowerId = result.id;
      state.unitPage = 1;
    }
    return result;
  }

  function loadFullDemoPortfolio() {
    state.processedMap.clear();
    let firstId = null;
    for (const comp of Samples.COMPANIES) {
      for (const tower of comp.towers) {
        const res = loadSingleTowerSample(comp.name, tower, true);
        if (!firstId) {
          firstId = res.id;
          state.selectedCompany = comp.name;
          state.selectedTower = tower;
          const sample = Samples.buildParsedSampleTower(comp.name, tower);
          state.slots = sample.files;
          delete els.devEntityInput.dataset.userEdited;
        }
      }
    }
    state.activeTowerId = firstId;
    state.overviewScope = 'master';
    state.activeTab = 'master';
    state.masterFilterCompany = 'ALL';
    state.unitPage = 1;
    renderAll();
    showToast(`Loaded 5 companies · ${state.processedMap.size} towers into Master Dashboard`);
  }

  function renderQueue() {
    const towers = Array.from(state.processedMap.values());
    els.towerCountBadge.textContent = `(${towers.length})`;
    if (!towers.length) {
      els.towerQueueList.innerHTML = '<div class="queue-empty">No towers processed yet. Upload 4 files or load the 5-company sample portfolio.</div>';
      return;
    }

    els.towerQueueList.innerHTML = towers.map((t) => {
      const selected = t.id === state.activeTowerId ? ' is-selected' : '';
      return `
        <div class="queue-item${selected}" data-id="${esc(t.id)}">
          <input type="checkbox" class="queue-chk" data-chk="${esc(t.id)}"${t.includedInMaster ? ' checked' : ''} title="Include in Master Dashboard">
          <div class="queue-info">
            <div class="queue-comp">${esc(t.companyName)}</div>
            <div class="queue-tower">
              <span>${esc(t.towerName)} · ${t.aggregates.totalUnits} units</span>
              <span class="queue-profit">${fmtCurr(t.aggregates.combinedProfit)}</span>
            </div>
          </div>
          <button type="button" class="queue-del" data-del="${esc(t.id)}" title="Remove tower">&times;</button>
        </div>`;
    }).join('');
  }

  function renderOverview() {
    const towers = Array.from(state.processedMap.values());
    const activeTower = state.processedMap.get(state.activeTowerId) || towers[0] || null;
    const masterData = Engine.buildMasterDashboard(towers);

    els.scopeMasterBtn.classList.toggle('active', state.overviewScope === 'master');
    els.scopeTowerBtn.classList.toggle('active', state.overviewScope === 'tower');
    els.scopeTowerBtn.disabled = !activeTower;

    if (!towers.length) {
      els.overviewScopePill.textContent = 'No data loaded';
      els.kpiUnits.textContent = '—';
      els.kpiUnitsSub.textContent = 'Possession · Sold · Available';
      els.kpiCollections.textContent = '—';
      els.kpiCollectionsSub.textContent = 'AMC + Federation + Share App.';
      els.kpiExpenses.textContent = '—';
      els.kpiExpensesSub.textContent = 'BMC Water + Tower + NTA/Club';
      els.kpiProfit.textContent = '—';
      els.kpiProfitSub.textContent = 'Collections minus total CAM expenses';
      els.devContributionNote.textContent = 'Developer Unsold Share & Customer Split reconciled below';
      els.streamProfitBody.innerHTML = '<tr><td colspan="5" class="muted-cell">Load sample portfolio or upload 4 SAP files to view stream-wise profits.</td></tr>';
      return;
    }

    const useMaster = state.overviewScope === 'master' || !activeTower;
    const d = useMaster ? masterData.grand : activeTower.aggregates;

    els.overviewScopePill.textContent = useMaster
      ? `Master Portfolio (${masterData.grand.companyCount} Companies · ${masterData.grand.towerCount} Towers)`
      : `${activeTower.companyName} — ${activeTower.towerName}`;

    els.kpiUnits.textContent = fmtInr(d.totalUnits);
    els.kpiUnitsSub.textContent = `${fmtInr(d.possessionGiven)} Possession · ${fmtInr(d.soldNotPossessed)} Sold · ${fmtInr(d.availableUnits)} Avail.`;

    els.kpiCollections.textContent = fmtCurr(d.totalCollectedAll);
    els.kpiCollectionsSub.textContent = `AMC ${fmtCurr(d.collectedAdhoc)} · Fed ${fmtCurr(d.collectedFed)} · SAM ${fmtCurr(d.collectedSam)}`;

    const totalExp = useMaster ? d.totalCamExpense : d.totalCostAllocated;
    els.kpiExpenses.textContent = fmtCurr(totalExp);
    els.kpiExpensesSub.textContent = `Water ${fmtCurr(d.adhocWater)} · Other ${fmtCurr(d.adhocOther)} · Fed ${fmtCurr(useMaster ? d.fedExpense : d.totalFedExpense)}`;

    const marginPct = d.totalCollectedAll > 0 ? (d.combinedProfit / d.totalCollectedAll) * 100 : 0;
    els.kpiProfit.textContent = fmtCurr(d.combinedProfit);
    els.kpiProfitSub.textContent = `${marginPct.toFixed(1)}% net margin · Dev Share ${fmtCurr(d.developerContribution)}`;

    els.devContributionNote.textContent = `Customer Share: ${fmtCurr(d.customerShare)} | Developer Unsold Share: ${fmtCurr(d.developerContribution)} | Balance AMC: ${fmtCurr(d.balanceAmc)}`;

    const fedExpVal = useMaster ? d.fedExpense : d.totalFedExpense;
    const adhocExpVal = useMaster ? d.totalAdhocExpense : d.totalAdhocExpense;
    const rows = [
      {
        name: '1. Adhoc Maintenance Charges (ZOTHER_AMC)',
        rev: d.collectedAdhoc,
        exp: adhocExpVal,
        profit: d.adhocProfit,
        sub: `Deducted: BMC Water ${fmtCurr(d.adhocWater)} + Tower Other ${fmtCurr(d.adhocOther)}`
      },
      {
        name: '2. Federation Charges (ZOTHER_FED)',
        rev: d.collectedFed,
        exp: fedExpVal,
        profit: d.fedProfit,
        sub: `Deducted: NTA + Club House ${fmtCurr(fedExpVal)}`
      },
      {
        name: '3. Share Application Money (ZOTHER_SAM)',
        rev: d.collectedSam,
        exp: 0,
        profit: d.samProfit,
        sub: '100% net profit (zero CAM expense)'
      },
      {
        name: 'Combined Total Profit (All Revenue Streams)',
        rev: d.totalCollectedAll,
        exp: totalExp,
        profit: d.combinedProfit,
        isTotal: true
      }
    ];

    els.streamProfitBody.innerHTML = rows.map((r) => {
      const pct = r.rev > 0 ? (r.profit / r.rev) * 100 : 0;
      const pCls = r.profit >= 0 ? 'profit-pos' : 'profit-neg';
      return `
        <tr class="${r.isTotal ? 'total-row' : ''}">
          <td>
            <div>${esc(r.name)}</div>
            ${r.sub ? `<div style="font-size:11px;color:var(--muted);">${esc(r.sub)}</div>` : ''}
          </td>
          <td class="num">${fmtCurr(r.rev)}</td>
          <td class="num">${fmtCurr(r.exp)}</td>
          <td class="num ${r.isTotal ? '' : pCls}">${fmtCurr(r.profit)}</td>
          <td class="num">${pct.toFixed(1)}%</td>
        </tr>`;
    }).join('');
  }

  function renderTabsAndWorkspace() {
    const towers = Array.from(state.processedMap.values());
    const activeTower = state.processedMap.get(state.activeTowerId) || towers[0] || null;
    const masterData = Engine.buildMasterDashboard(towers);

    els.tabMasterBadge.textContent = String(masterData.rows.length);
    els.tabUnitsBadge.textContent = activeTower ? String(activeTower.rows.length) : '0';
    els.tabCamBadge.textContent = activeTower ? String(activeTower.camSummary.entries.length) : '0';

    els.exportTowerBtn.disabled = !activeTower;
    els.exportMasterBtn.disabled = masterData.rows.length === 0;

    document.querySelectorAll('.tab').forEach((b) => {
      const isAct = b.dataset.tab === state.activeTab;
      b.classList.toggle('active', isAct);
      b.setAttribute('aria-selected', String(isAct));
    });

    const panes = { master: els.view_master, summary: els.view_summary, units: els.view_units, cam: els.view_cam };
    if (!towers.length) {
      els.emptyState.classList.remove('hidden');
      Object.values(panes).forEach((p) => p.classList.add('hidden'));
      els.workspaceStatLine.textContent = 'Select a company portfolio or upload SAP files on the left.';
      return;
    }

    els.emptyState.classList.add('hidden');
    Object.entries(panes).forEach(([k, el]) => el.classList.toggle('hidden', k !== state.activeTab));

    els.workspaceStatLine.textContent = activeTower
      ? `Active: ${activeTower.companyName} · ${activeTower.towerName} (${activeTower.aggregates.totalUnits} units) | Master Queue: ${masterData.rows.length} tower(s)`
      : `Master Queue: ${masterData.rows.length} tower(s)`;

    if (state.activeTab === 'master') renderMasterTab(masterData);
    else if (state.activeTab === 'summary' && activeTower) renderSummaryTab(activeTower);
    else if (state.activeTab === 'units' && activeTower) renderUnitsTab(activeTower);
    else if (state.activeTab === 'cam' && activeTower) renderCamTab(activeTower);
  }

  function renderMasterTab(masterData) {
    const uniqueCompanies = Array.from(new Set(masterData.rows.map((r) => r.companyName)));
    els.masterCompanyFilter.innerHTML = `<option value="ALL">All Companies (${uniqueCompanies.length})</option>` +
      uniqueCompanies.map((c) => `<option value="${esc(c)}"${state.masterFilterCompany === c ? ' selected' : ''}>${esc(c)}</option>`).join('');

    const q = state.masterSearch.trim().toLowerCase();
    const filtered = masterData.rows.filter((r) => {
      if (state.masterFilterCompany !== 'ALL' && r.companyName !== state.masterFilterCompany) return false;
      if (q && !`${r.companyName} ${r.towerName}`.toLowerCase().includes(q)) return false;
      return true;
    });

    els.masterThead.innerHTML = `
      <tr>
        <th>Company Name</th>
        <th>Tower</th>
        <th class="num">Units</th>
        <th class="num">Area (Sq Ft)</th>
        <th class="num">Collected Adhoc</th>
        <th class="num">Collected Fed.</th>
        <th class="num">Collected SAM</th>
        <th class="num">Total Revenue</th>
        <th class="num">Water (BMC)</th>
        <th class="num">Tower Other</th>
        <th class="num">Fed. Expense</th>
        <th class="num">Total CAM Exp.</th>
        <th class="num">Dev. Share</th>
        <th class="num">Adhoc Profit</th>
        <th class="num">Fed. Profit</th>
        <th class="num">SAM Profit</th>
        <th class="num">Combined Profit</th>
        <th class="num">Margin</th>
      </tr>`;

    if (!filtered.length) {
      els.masterTbody.innerHTML = '<tr><td colspan="18" class="muted-cell">No towers match the current company filter / search.</td></tr>';
      return;
    }

    const bodyRows = [];
    const totals = {
      units: 0, area: 0, colA: 0, colF: 0, colS: 0, colT: 0,
      wat: 0, oth: 0, fedE: 0, totE: 0, dev: 0, pA: 0, pF: 0, pS: 0, pTot: 0
    };

    let currentComp = null;
    let compSub = null;
    const flushSub = () => {
      if (!state.groupByCompany || !compSub) return;
      const pct = compSub.colT > 0 ? (compSub.pTot / compSub.colT) * 100 : 0;
      bodyRows.push(`
        <tr class="subtotal-row">
          <td>${esc(currentComp)} — Subtotal</td>
          <td>${compSub.count} towers</td>
          <td class="num">${fmtInr(compSub.units)}</td>
          <td class="num">${fmtInr(compSub.area, 1)}</td>
          <td class="num">${fmtInr(compSub.colA)}</td>
          <td class="num">${fmtInr(compSub.colF)}</td>
          <td class="num">${fmtInr(compSub.colS)}</td>
          <td class="num">${fmtInr(compSub.colT)}</td>
          <td class="num">${fmtInr(compSub.wat)}</td>
          <td class="num">${fmtInr(compSub.oth)}</td>
          <td class="num">${fmtInr(compSub.fedE)}</td>
          <td class="num">${fmtInr(compSub.totE)}</td>
          <td class="num">${fmtInr(compSub.dev)}</td>
          <td class="num">${fmtInr(compSub.pA)}</td>
          <td class="num">${fmtInr(compSub.pF)}</td>
          <td class="num">${fmtInr(compSub.pS)}</td>
          <td class="num">${fmtInr(compSub.pTot)}</td>
          <td class="num">${pct.toFixed(1)}%</td>
        </tr>`);
    };

    filtered.forEach((r) => {
      if (currentComp && currentComp !== r.companyName) flushSub();
      if (currentComp !== r.companyName) {
        currentComp = r.companyName;
        compSub = { count: 0, units: 0, area: 0, colA: 0, colF: 0, colS: 0, colT: 0, wat: 0, oth: 0, fedE: 0, totE: 0, dev: 0, pA: 0, pF: 0, pS: 0, pTot: 0 };
      }
      compSub.count++;
      compSub.units += r.totalUnits; compSub.area += r.totalArea;
      compSub.colA += r.collectedAdhoc; compSub.colF += r.collectedFed; compSub.colS += r.collectedSam; compSub.colT += r.totalCollectedAll;
      compSub.wat += r.adhocWater; compSub.oth += r.adhocOther; compSub.fedE += r.fedExpense; compSub.totE += r.totalCamExpense;
      compSub.dev += r.developerContribution;
      compSub.pA += r.adhocProfit; compSub.pF += r.fedProfit; compSub.pS += r.samProfit; compSub.pTot += r.combinedProfit;

      totals.units += r.totalUnits; totals.area += r.totalArea;
      totals.colA += r.collectedAdhoc; totals.colF += r.collectedFed; totals.colS += r.collectedSam; totals.colT += r.totalCollectedAll;
      totals.wat += r.adhocWater; totals.oth += r.adhocOther; totals.fedE += r.fedExpense; totals.totE += r.totalCamExpense;
      totals.dev += r.developerContribution;
      totals.pA += r.adhocProfit; totals.pF += r.fedProfit; totals.pS += r.samProfit; totals.pTot += r.combinedProfit;

      const isActive = r.id === state.activeTowerId ? ' style="background:#F0FDFA;"' : '';
      bodyRows.push(`
        <tr data-master-id="${esc(r.id)}"${isActive} title="Click to inspect ${esc(r.companyName)} · ${esc(r.towerName)}" style="cursor:pointer;">
          <td class="col-sticky-1">${esc(r.companyName)}</td>
          <td class="col-sticky-2">${esc(r.towerName)}</td>
          <td class="num">${fmtInr(r.totalUnits)}</td>
          <td class="num">${fmtInr(r.totalArea, 1)}</td>
          <td class="num">${fmtInr(r.collectedAdhoc)}</td>
          <td class="num">${fmtInr(r.collectedFed)}</td>
          <td class="num">${fmtInr(r.collectedSam)}</td>
          <td class="num"><strong>${fmtInr(r.totalCollectedAll)}</strong></td>
          <td class="num">${fmtInr(r.adhocWater)}</td>
          <td class="num">${fmtInr(r.adhocOther)}</td>
          <td class="num">${fmtInr(r.fedExpense)}</td>
          <td class="num">${fmtInr(r.totalCamExpense)}</td>
          <td class="num">${fmtInr(r.developerContribution)}</td>
          <td class="num profit-pos">${fmtInr(r.adhocProfit)}</td>
          <td class="num profit-pos">${fmtInr(r.fedProfit)}</td>
          <td class="num profit-pos">${fmtInr(r.samProfit)}</td>
          <td class="num profit-pos"><strong>${fmtInr(r.combinedProfit)}</strong></td>
          <td class="num">${r.profitMarginPct.toFixed(1)}%</td>
        </tr>`);
    });
    flushSub();

    const gMargin = totals.colT > 0 ? (totals.pTot / totals.colT) * 100 : 0;
    bodyRows.push(`
      <tr class="grand-row">
        <td>GRAND TOTAL</td>
        <td>${filtered.length} tower(s)</td>
        <td class="num">${fmtInr(totals.units)}</td>
        <td class="num">${fmtInr(totals.area, 1)}</td>
        <td class="num">${fmtInr(totals.colA)}</td>
        <td class="num">${fmtInr(totals.colF)}</td>
        <td class="num">${fmtInr(totals.colS)}</td>
        <td class="num">${fmtInr(totals.colT)}</td>
        <td class="num">${fmtInr(totals.wat)}</td>
        <td class="num">${fmtInr(totals.oth)}</td>
        <td class="num">${fmtInr(totals.fedE)}</td>
        <td class="num">${fmtInr(totals.totE)}</td>
        <td class="num">${fmtInr(totals.dev)}</td>
        <td class="num">${fmtInr(totals.pA)}</td>
        <td class="num">${fmtInr(totals.pF)}</td>
        <td class="num">${fmtInr(totals.pS)}</td>
        <td class="num">${fmtInr(totals.pTot)}</td>
        <td class="num">${gMargin.toFixed(1)}%</td>
      </tr>`);

    els.masterTbody.innerHTML = bodyRows.join('');
  }

  function renderSummaryTab(tower) {
    const a = tower.aggregates;
    els.towerSummaryHeader.innerHTML = `
      <div><strong>${esc(tower.companyName)} &mdash; ${esc(tower.towerName)}</strong> · Final Settlement Summary (CAM Period: ${tower.config.baseCamMonths} months)</div>
      <div style="color:var(--muted);">Cut-off: ${esc(tower.config.cutOffDate)} · Developer Entity: ${esc(tower.config.developerEntity)}</div>
    `;

    const summaryRows = [
      { type: 'section', code: 'A', label: 'Basic Inventory Metrics' },
      { code: 'A1', label: 'Total Units in Tower', uom: 'Nos', cust: a.totalUnits, dev: 0, tot: a.totalUnits, dec: 0 },
      { code: 'A2', label: 'Total Carpet Area + Other Area', uom: 'Sq Ft', cust: a.totalCombinedArea, dev: 0, tot: a.totalCombinedArea, dec: 2 },
      { code: 'A3', label: 'Possession Given', uom: 'Nos', cust: a.possessionGiven, dev: 0, tot: a.possessionGiven, dec: 0 },
      { code: 'A4', label: 'Sold But Possession Not Given', uom: 'Nos', cust: a.soldNotPossessed, dev: 0, tot: a.soldNotPossessed, dec: 0 },
      { code: 'A5', label: 'Available Units', uom: 'Nos', cust: a.availableUnits, dev: 0, tot: a.availableUnits, dec: 0 },

      { type: 'section', code: 'B', label: `Collections (${a.collectedUnits} Billed Units)` },
      { code: 'B1', label: 'Collected Adhoc Maintenance Charges (ZOTHER_AMC)', uom: 'Rs', cust: a.collectedAdhoc, dev: 0, tot: a.collectedAdhoc, dec: 0 },
      { code: 'B2', label: 'Collected Federation Charges (ZOTHER_FED)', uom: 'Rs', cust: a.collectedFed, dev: 0, tot: a.collectedFed, dec: 0 },
      { code: 'B3', label: 'Collected Share Application Money (ZOTHER_SAM)', uom: 'Rs', cust: a.collectedSam, dev: 0, tot: a.collectedSam, dec: 0 },
      { code: 'B4', label: 'Total Collections', uom: 'Rs', cust: a.totalCollectedAll, dev: 0, tot: a.totalCollectedAll, dec: 0, bold: true },

      { type: 'section', code: 'C', label: 'CAM Expenses & Allocation (BMC Water + Area Basis)' },
      { code: 'C1', label: 'Adhoc Maintenance — Water Expense (BMC Water · Faucet Basis)', uom: 'Rs', cust: null, dev: null, tot: a.adhocWater, dec: 2 },
      { code: 'C2', label: 'Adhoc Maintenance — Tower Other Expenses (Area Basis)', uom: 'Rs', cust: null, dev: null, tot: a.adhocOther, dec: 2 },
      { code: 'C3', label: 'Federation Charges — NTA + Club House Expenses (Area Basis)', uom: 'Rs', cust: null, dev: null, tot: a.totalFedExpense, dec: 2 },
      { code: 'C4', label: 'Total CAM Cost Allocated (Customer vs Developer Share)', uom: 'Rs', cust: a.customerShare, dev: a.developerContribution, tot: a.totalCostAllocated, dec: 2, bold: true },

      { type: 'section', code: 'D=B-C', label: 'Net Settlement Balance (AMC + Federation minus Customer Cost)' },
      { code: 'D1', label: 'Balance AMC + Federation Liability / Fund', uom: 'Rs', cust: a.balanceAmc, dev: a.developerContribution, tot: a.balanceAmc, dec: 2, bold: true },

      { type: 'section', code: 'E', label: 'Stream-Wise Profit & Net Surplus Statement' },
      { code: 'E1', label: 'Adhoc Maintenance Profit (B1 Collected − [C1 + C2 Expenses])', uom: 'Rs', cust: a.adhocProfit, dev: 0, tot: a.adhocProfit, dec: 2 },
      { code: 'E2', label: 'Federation Charges Profit (B2 Collected − C3 Expenses)', uom: 'Rs', cust: a.fedProfit, dev: 0, tot: a.fedProfit, dec: 2 },
      { code: 'E3', label: 'Share Application Money Profit (B3 Collected − 0 Expense)', uom: 'Rs', cust: a.samProfit, dev: 0, tot: a.samProfit, dec: 2 },
      { code: 'E4', label: 'Combined Total Profit (E1 + E2 + E3)', uom: 'Rs', cust: a.combinedProfit, dev: 0, tot: a.combinedProfit, dec: 2, isGrand: true }
    ];

    els.towerSummaryTbody.innerHTML = summaryRows.map((r) => {
      if (r.type === 'section') {
        return `<tr class="section-banner"><td>${esc(r.code)}</td><td colspan="5">${esc(r.label)}</td></tr>`;
      }
      const cls = r.isGrand ? 'grand-row' : (r.bold ? 'subtotal-row' : '');
      const f = (v) => (v == null ? '—' : fmtInr(v, r.dec));
      return `
        <tr class="${cls}">
          <td>${esc(r.code)}</td>
          <td>${esc(r.label)}</td>
          <td>${esc(r.uom)}</td>
          <td class="num">${f(r.cust)}</td>
          <td class="num">${f(r.dev)}</td>
          <td class="num">${f(r.tot)}</td>
        </tr>`;
    }).join('');
  }

  function renderUnitsTab(tower) {
    let list = [...tower.rows];
    if (state.unitStatusFilter === 'possession') list = list.filter((r) => !r.isDeveloperUnit);
    else if (state.unitStatusFilter === 'developer') list = list.filter((r) => r.isDeveloperUnit);

    const q = state.unitSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((r) =>
        `${r.unitCode} ${r.unitNo} ${r.customerRef} ${r.customerName} ${r.unitConfig} ${r.floor}`.toLowerCase().includes(q)
      );
    }

    if (state.unitSort === 'profit_desc') list.sort((a, b) => b.combinedProfit - a.combinedProfit);
    else if (state.unitSort === 'cost_desc') list.sort((a, b) => b.totalCostAllocated - a.totalCostAllocated);
    else if (state.unitSort === 'collected_desc') list.sort((a, b) => b.collectedAdhoc - a.collectedAdhoc);

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / state.unitPageSize));
    state.unitPage = Math.min(Math.max(1, state.unitPage), totalPages);
    const start = (state.unitPage - 1) * state.unitPageSize;
    const slice = list.slice(start, start + state.unitPageSize);

    els.unitsThead.innerHTML = `
      <tr>
        <th class="num">#</th>
        <th>Unit Code</th>
        <th>Unit No.</th>
        <th>Cust. Ref</th>
        <th>Status</th>
        <th>Customer / Holder</th>
        <th class="num">Carpet</th>
        <th class="num">Other</th>
        <th>Config</th>
        <th class="num">Faucets</th>
        <th class="num">Mo.</th>
        <th class="num">Collected AMC</th>
        <th class="num">Collected Fed.</th>
        <th class="num">Collected SAM</th>
        <th class="num">Water Exp.</th>
        <th class="num">Adhoc Other</th>
        <th class="num">Fed. Other</th>
        <th class="num">Total Cost</th>
        <th class="num">Cust. Share</th>
        <th class="num">Dev. Share</th>
        <th class="num">Adhoc Profit</th>
        <th class="num">Fed. Profit</th>
        <th class="num">SAM Profit</th>
        <th class="num">Combined Profit</th>
        <th class="num">Balance AMC</th>
      </tr>`;

    if (!slice.length) {
      els.unitsTbody.innerHTML = '<tr><td colspan="25" class="muted-cell">No units match the current filter/search.</td></tr>';
    } else {
      els.unitsTbody.innerHTML = slice.map((r) => {
        const tagCls = r.isDeveloperUnit
          ? (/avail/i.test(r.status) ? 'avail' : 'dev')
          : 'ok';
        return `
          <tr class="${r.isDeveloperUnit ? 'dev-row' : ''}">
            <td class="num">${r.serial}</td>
            <td><code>${esc(r.unitCode)}</code></td>
            <td>${esc(r.unitNo)}</td>
            <td>${esc(r.customerRef || '—')}</td>
            <td><span class="tag-status ${tagCls}">${esc(r.status)}</span></td>
            <td>${esc(r.customerName)}</td>
            <td class="num">${fmtInr(r.carpetArea, 2)}</td>
            <td class="num">${fmtInr(r.otherArea, 2)}</td>
            <td>${esc(r.unitConfig)}</td>
            <td class="num">${r.faucets}</td>
            <td class="num">${r.camMonths}</td>
            <td class="num">${fmtInr(r.collectedAdhoc)}</td>
            <td class="num">${fmtInr(r.collectedFed)}</td>
            <td class="num">${fmtInr(r.collectedSam)}</td>
            <td class="num">${fmtInr(r.adhocWater, 2)}</td>
            <td class="num">${fmtInr(r.adhocOther, 2)}</td>
            <td class="num">${fmtInr(r.fedOther, 2)}</td>
            <td class="num"><strong>${fmtInr(r.totalCostAllocated, 2)}</strong></td>
            <td class="num">${fmtInr(r.customerShare, 2)}</td>
            <td class="num">${fmtInr(r.developerContribution, 2)}</td>
            <td class="num ${r.adhocProfit >= 0 ? 'profit-pos' : 'profit-neg'}">${fmtInr(r.adhocProfit, 0)}</td>
            <td class="num ${r.fedProfit >= 0 ? 'profit-pos' : 'profit-neg'}">${fmtInr(r.fedProfit, 0)}</td>
            <td class="num profit-pos">${fmtInr(r.samProfit, 0)}</td>
            <td class="num ${r.combinedProfit >= 0 ? 'profit-pos' : 'profit-neg'}"><strong>${fmtInr(r.combinedProfit, 0)}</strong></td>
            <td class="num">${fmtInr(r.balanceAmc, 2)}</td>
          </tr>`;
      }).join('');
    }

    const from = total === 0 ? 0 : start + 1;
    const to = start + slice.length;
    els.unitsPagerInfo.textContent = `Showing ${from}–${to} of ${total} unit(s)`;
    els.unitsPageNum.textContent = `${state.unitPage} / ${totalPages}`;
    els.unitsPrevBtn.disabled = state.unitPage <= 1;
    els.unitsNextBtn.disabled = state.unitPage >= totalPages;
  }

  function renderCamTab(tower) {
    const t = tower.camSummary.totals;
    els.camSummaryBanner.innerHTML = `
      <div><strong>${esc(tower.companyName)} · ${esc(tower.towerName)}</strong> (${t.entryCount} bills, ${t.bmcCount} BMC Water rows detected)</div>
      <div>BMC Water: <strong>${fmtCurr(t.adhocWaterTotal)}</strong> · Tower Other: <strong>${fmtCurr(t.adhocOtherTotal, 2)}</strong> · NTA+Club (Federation): <strong>${fmtCurr(t.fedOtherTotal)}</strong></div>
    `;

    els.camThead.innerHTML = `
      <tr>
        <th class="num">#</th>
        <th>Date</th>
        <th>Vendor Name</th>
        <th>Expense Classification</th>
        <th>Description / Used For</th>
        <th>Bill No</th>
        <th class="num">Taxable Amt</th>
        <th class="num">GST</th>
        <th class="num">Gross Amt</th>
        <th class="num">Tower</th>
        <th class="num">NTA</th>
        <th class="num">Club House</th>
        <th>Remarks</th>
      </tr>`;

    els.camTbody.innerHTML = tower.camSummary.entries.map((e) => `
      <tr class="${e.isBmcWater ? 'bmc-row' : ''}">
        <td class="num">${esc(e.srNo)}</td>
        <td>${esc(e.month)}</td>
        <td><strong>${esc(e.vendorName)}</strong> ${e.isBmcWater ? '<span class="tag-bmc">BMC Water</span>' : ''}</td>
        <td>${esc(e.categoryBucket)}</td>
        <td>${esc(e.used)}</td>
        <td>${esc(e.billNo || '—')}</td>
        <td class="num">${fmtInr(e.taxableAmount, 2)}</td>
        <td class="num">${fmtInr(e.gst, 0)}</td>
        <td class="num">${fmtInr(e.amount, 2)}</td>
        <td class="num">${fmtInr(e.towerAmount, 2)}</td>
        <td class="num">${fmtInr(e.ntaAmount, 2)}</td>
        <td class="num">${fmtInr(e.clubHouseAmount, 2)}</td>
        <td>${esc(e.remarks)}</td>
      </tr>`).join('') + `
      <tr class="grand-row">
        <td></td>
        <td></td>
        <td>TOTAL CAM</td>
        <td></td>
        <td>${t.entryCount} entries</td>
        <td></td>
        <td class="num">${fmtInr(t.totalTaxable, 2)}</td>
        <td class="num">${fmtInr(t.totalGst, 0)}</td>
        <td class="num">${fmtInr(t.totalGross, 2)}</td>
        <td class="num">${fmtInr(t.rawTowerTotal, 2)}</td>
        <td class="num">${fmtInr(t.rawNtaTotal, 2)}</td>
        <td class="num">${fmtInr(t.rawClubTotal, 2)}</td>
        <td></td>
      </tr>`;
  }

  function renderAll() {
    renderSelectors();
    renderSlots();
    renderQueue();
    renderOverview();
    renderTabsAndWorkspace();
  }

  /* ================= EXCEL EXPORTS ================= */

  function buildTowerSummaryAoa(tower) {
    const a = tower.aggregates;
    return [
      [`${tower.companyName} — ${tower.towerName}`],
      [`Settlement Cut-Off: ${tower.config.cutOffDate} | CAM Period: ${tower.config.baseCamMonths} Months`],
      [],
      ['#', 'Particulars', 'UoM', 'Customer Contribution', 'Developer Contribution', 'Total'],
      ['A', 'Basic', '', '', '', ''],
      ['A1', 'Total Units in Tower', 'Nos', a.totalUnits, 0, a.totalUnits],
      ['A2', 'Total Carpet Area + Other Area', 'Sq Ft', Number(a.totalCombinedArea.toFixed(2)), 0, Number(a.totalCombinedArea.toFixed(2))],
      ['A3', 'Possession Given', 'Nos', a.possessionGiven, 0, a.possessionGiven],
      ['A4', 'Sold But Possession Not Given', 'Nos', a.soldNotPossessed, 0, a.soldNotPossessed],
      ['A5', 'Available Units', 'Nos', a.availableUnits, 0, a.availableUnits],
      [],
      ['B', 'Collections', '', '', '', ''],
      ['B1', 'Adhoc Maintenance Charges', 'Rs', a.collectedAdhoc, 0, a.collectedAdhoc],
      ['B2', 'Federation Charges', 'Rs', a.collectedFed, 0, a.collectedFed],
      ['B3', 'Share Application Money', 'Rs', a.collectedSam, 0, a.collectedSam],
      ['B4', 'Total Collections', 'Rs', a.totalCollectedAll, 0, a.totalCollectedAll],
      [],
      ['C', 'CAM Expenses', 'Rs', Number(a.customerShare.toFixed(2)), Number(a.developerContribution.toFixed(2)), Number(a.totalCostAllocated.toFixed(2))],
      ['D=B-C', 'Settlement Balance (AMC + Fed minus Customer Share)', 'Rs', Number(a.balanceAmc.toFixed(2)), Number(a.developerContribution.toFixed(2)), Number(a.balanceAmc.toFixed(2))],
      [],
      ['E', 'Stream-Wise Profit Statement', '', '', '', ''],
      ['E1', 'Adhoc Maintenance Profit (Revenue - BMC Water & Tower Other)', 'Rs', Number(a.adhocProfit.toFixed(2)), 0, Number(a.adhocProfit.toFixed(2))],
      ['E2', 'Federation Charges Profit (Revenue - NTA & Club Expenses)', 'Rs', Number(a.fedProfit.toFixed(2)), 0, Number(a.fedProfit.toFixed(2))],
      ['E3', 'Share Application Money Profit (Zero Expense)', 'Rs', Number(a.samProfit.toFixed(2)), 0, Number(a.samProfit.toFixed(2))],
      ['E4', 'Combined Total Profit', 'Rs', Number(a.combinedProfit.toFixed(2)), 0, Number(a.combinedProfit.toFixed(2))]
    ];
  }

  function buildUnitLedgerAoa(tower) {
    const a = tower.aggregates;
    const headers = [
      '#', 'Unit Code', 'Unit No.', 'Customer Ref. no.', 'Status', 'Customer Name',
      'Carpet Area', 'Other Area', 'Unit Configuration', 'Floor', 'OC Date',
      'CAM Start Date', 'Possession Date', 'Booking Dt.', 'Number of Faucets',
      'CAM Period (Months)', 'Collected Adhoc Maintenance Charges', 'Collected Federation Charges',
      'Collected Share Application Money', 'Total Cost Allocated', 'Adhoc Water Expense (BMC)',
      'Adhoc Other Expense', 'Federation Water Charges', 'Federation Other Expense',
      'Customer Share', 'Contribution by Developer', 'Adhoc Maint. Profit',
      'Federation Profit', 'Share App. Profit', 'Combined Total Profit', 'Balance AMC Amount'
    ];
    const totalsRow = [
      '', 'TOTAL', a.totalUnits, '', '', '',
      Number(a.totalCarpet.toFixed(2)), Number(a.totalOtherArea.toFixed(2)), '', '', '',
      tower.config.cutOffDate, '', '', a.totalFaucets, tower.config.baseCamMonths,
      a.collectedAdhoc, a.collectedFed, a.collectedSam, Number(a.totalCostAllocated.toFixed(2)),
      Number(a.adhocWater.toFixed(2)), Number(a.adhocOther.toFixed(2)), Number(a.fedWater.toFixed(2)),
      Number(a.fedOther.toFixed(2)), Number(a.customerShare.toFixed(2)), Number(a.developerContribution.toFixed(2)),
      Number(a.adhocProfit.toFixed(2)), Number(a.fedProfit.toFixed(2)), Number(a.samProfit.toFixed(2)),
      Number(a.combinedProfit.toFixed(2)), Number(a.balanceAmc.toFixed(2))
    ];
    const unitRows = tower.rows.map((r) => [
      r.serial, r.unitCode, r.unitNo, r.customerRef, r.status, r.customerName,
      r.carpetArea, r.otherArea, r.unitConfig, r.floor, r.ocDate, r.camStartDate,
      r.possessionDate, r.bookingDate, r.faucets, r.camMonths, r.collectedAdhoc,
      r.collectedFed, r.collectedSam, Number(r.totalCostAllocated.toFixed(2)),
      Number(r.adhocWater.toFixed(2)), Number(r.adhocOther.toFixed(2)),
      Number(r.fedWater.toFixed(2)), Number(r.fedOther.toFixed(2)),
      Number(r.customerShare.toFixed(2)), Number(r.developerContribution.toFixed(2)),
      Number(r.adhocProfit.toFixed(2)), Number(r.fedProfit.toFixed(2)),
      Number(r.samProfit.toFixed(2)), Number(r.combinedProfit.toFixed(2)),
      Number(r.balanceAmc.toFixed(2))
    ]);
    return [
      [tower.companyName],
      [tower.towerName],
      ['Final Settlement Statement with Profit Breakdown'],
      [],
      totalsRow,
      headers,
      ...unitRows
    ];
  }

  function exportCurrentTowerWorkbook() {
    const tower = state.processedMap.get(state.activeTowerId);
    if (!tower) return;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildTowerSummaryAoa(tower)), 'Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildUnitLedgerAoa(tower)), tower.towerName.slice(0, 31));

    const camHeaders = ['Sr. No.', 'Date', 'Vendor Name', 'Bucket', 'Used For', 'Bill No', 'Taxable', 'GST', 'Amount', 'Tower', 'NTA', 'Club House', 'Remarks'];
    const camRows = tower.camSummary.entries.map((e) => [
      e.srNo, e.month, e.vendorName, e.categoryBucket, e.used, e.billNo,
      e.taxableAmount, e.gst, e.amount, e.towerAmount, e.ntaAmount, e.clubHouseAmount, e.remarks
    ]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([camHeaders, ...camRows]), 'CAM_Ledger');

    const safe = `${tower.companyName}_${tower.towerName}`.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
    XLSX.writeFile(wb, `${safe}_Settlement.xlsx`);
    showToast(`Exported ${safe}_Settlement.xlsx`);
  }

  function exportMasterWorkbook() {
    const towers = Array.from(state.processedMap.values());
    const master = Engine.buildMasterDashboard(towers);
    if (!master.rows.length) return;

    const wb = XLSX.utils.book_new();
    const mHeaders = [
      'Company Name', 'Tower', 'Total Units', 'Possession Given', 'Sold / Available',
      'Total Area (Sq Ft)', 'Collected Adhoc Maint.', 'Collected Federation', 'Collected Share App.',
      'Total Collected Revenue', 'Adhoc Water Exp. (BMC)', 'Adhoc Other Exp.', 'Federation Expense (NTA+Club)',
      'Total CAM Expense', 'Customer Share', 'Developer Contribution',
      'Adhoc Maint. Profit', 'Federation Profit', 'Share App. Profit', 'Combined Profit', 'Profit Margin %'
    ];
    const mRows = master.rows.map((r) => [
      r.companyName, r.towerName, r.totalUnits, r.possessionGiven, r.soldNotPossessed + r.availableUnits,
      Number(r.totalArea.toFixed(2)), r.collectedAdhoc, r.collectedFed, r.collectedSam,
      r.totalCollectedAll, Number(r.adhocWater.toFixed(2)), Number(r.adhocOther.toFixed(2)),
      Number(r.fedExpense.toFixed(2)), Number(r.totalCamExpense.toFixed(2)),
      Number(r.customerShare.toFixed(2)), Number(r.developerContribution.toFixed(2)),
      Number(r.adhocProfit.toFixed(2)), Number(r.fedProfit.toFixed(2)), Number(r.samProfit.toFixed(2)),
      Number(r.combinedProfit.toFixed(2)), Number(r.profitMarginPct.toFixed(2))
    ]);
    const g = master.grand;
    const grandRow = [
      'GRAND TOTAL', `${g.towerCount} Towers`, g.totalUnits, g.possessionGiven, g.soldNotPossessed + g.availableUnits,
      Number(g.totalArea.toFixed(2)), g.collectedAdhoc, g.collectedFed, g.collectedSam,
      g.totalCollectedAll, Number(g.adhocWater.toFixed(2)), Number(g.adhocOther.toFixed(2)),
      Number(g.fedExpense.toFixed(2)), Number(g.totalCamExpense.toFixed(2)),
      Number(g.customerShare.toFixed(2)), Number(g.developerContribution.toFixed(2)),
      Number(g.adhocProfit.toFixed(2)), Number(g.fedProfit.toFixed(2)), Number(g.samProfit.toFixed(2)),
      Number(g.combinedProfit.toFixed(2)), Number(g.profitMarginPct.toFixed(2))
    ];

    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Master Consolidated CAM & Profit Dashboard (All Companies & Towers)'],
        [`Generated: ${new Date().toISOString().slice(0, 10)} | Companies: ${g.companyCount} | Towers: ${g.towerCount}`],
        [],
        mHeaders,
        ...mRows,
        grandRow
      ]),
      'Master_Dashboard'
    );

    const cHeaders = ['Company Name', 'Towers', 'Total Units', 'Total Area (Sq Ft)', 'Total Revenue', 'Total CAM Expense', 'Developer Contribution', 'Adhoc Profit', 'Federation Profit', 'Share App. Profit', 'Combined Profit'];
    const cRows = master.companySubtotals.map((c) => [
      c.companyName, c.towerCount, c.totalUnits, Number(c.totalArea.toFixed(2)),
      c.totalCollectedAll, Number(c.totalCamExpense.toFixed(2)), Number(c.developerContribution.toFixed(2)),
      Number(c.adhocProfit.toFixed(2)), Number(c.fedProfit.toFixed(2)), Number(c.samProfit.toFixed(2)),
      Number(c.combinedProfit.toFixed(2))
    ]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cHeaders, ...cRows]), 'Company_Summary');

    // Append individual tower sheets (unique safe tab names <= 31 chars)
    const usedNames = new Set(['Master_Dashboard', 'Company_Summary']);
    towers.filter((t) => t.includedInMaster !== false).forEach((t, i) => {
      let base = `${t.companyName.split(' ')[0]}_${t.towerName}`.replace(/[^a-z0-9_]/gi, '');
      let tab = base.slice(0, 31);
      if (usedNames.has(tab)) tab = `${base.slice(0, 26)}_${i + 1}`;
      usedNames.add(tab);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildUnitLedgerAoa(t)), tab);
    });

    XLSX.writeFile(wb, 'Group_Master_CAM_Dashboard.xlsx');
    showToast('Exported Group_Master_CAM_Dashboard.xlsx');
  }

  /* ================= EVENTS ================= */

  function bindEvents() {
    els.companySelect.addEventListener('change', () => {
      state.selectedCompany = els.companySelect.value;
      const compObj = getActiveCompanyObj();
      state.selectedTower = compObj.towers[0] || 'Tower A';
      delete els.devEntityInput.dataset.userEdited;
      const existing = state.processedMap.get(`${state.selectedCompany}::${state.selectedTower}`);
      if (existing) state.activeTowerId = existing.id;
      else state.slots = { zsd_unit: null, zsales: null, zsales_other_charges: null, cam: null };
      renderAll();
    });

    els.towerSelect.addEventListener('change', () => {
      state.selectedTower = els.towerSelect.value;
      const existing = state.processedMap.get(`${state.selectedCompany}::${state.selectedTower}`);
      if (existing) {
        state.activeTowerId = existing.id;
        state.unitPage = 1;
      } else {
        state.slots = { zsd_unit: null, zsales: null, zsales_other_charges: null, cam: null };
      }
      renderAll();
    });

    els.devEntityInput.addEventListener('input', () => {
      els.devEntityInput.dataset.userEdited = '1';
    });

    // 4 Upload slots click + drag/drop + change
    ['zsd_unit', 'zsales', 'zsales_other_charges', 'cam'].forEach((key) => {
      const slotEl = els.uploadSlots.querySelector(`[data-slot="${key}"]`);
      const inputEl = $(`input_${key}`);
      const pickBtn = els.uploadSlots.querySelector(`[data-pick="${key}"]`);

      pickBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        inputEl.click();
      });
      slotEl.addEventListener('click', () => inputEl.click());
      inputEl.addEventListener('change', (e) => {
        if (e.target.files[0]) handleSlotFile(key, e.target.files[0]);
        inputEl.value = '';
      });
      slotEl.addEventListener('dragover', (e) => {
        e.preventDefault();
        slotEl.classList.add('dragover');
      });
      slotEl.addEventListener('dragleave', () => slotEl.classList.remove('dragover'));
      slotEl.addEventListener('drop', (e) => {
        e.preventDefault();
        slotEl.classList.remove('dragover');
        if (e.dataTransfer.files[0]) handleSlotFile(key, e.dataTransfer.files[0]);
      });
    });

    els.processTowerBtn.addEventListener('click', () => processCurrentTower(false));
    els.loadPortfolioBtn.addEventListener('click', loadFullDemoPortfolio);
    els.emptyLoadPortfolioBtn.addEventListener('click', loadFullDemoPortfolio);

    els.loadActiveSampleBtn.addEventListener('click', () => {
      loadSingleTowerSample(state.selectedCompany, state.selectedTower, false);
      renderAll();
      showToast(`Auto-filled & calculated 4 SAP files for ${state.selectedCompany} · ${state.selectedTower}`);
    });

    document.querySelectorAll('[data-dl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fname = Samples.downloadDummySapFile(state.selectedCompany, state.selectedTower, btn.dataset.dl);
        showToast(`Downloaded ${fname}`);
      });
    });

    els.clearTowersBtn.addEventListener('click', () => {
      state.processedMap.clear();
      state.activeTowerId = null;
      state.slots = { zsd_unit: null, zsales: null, zsales_other_charges: null, cam: null };
      renderAll();
      showToast('Cleared all processed towers');
    });

    els.towerQueueList.addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-del]');
      if (delBtn) {
        e.stopPropagation();
        const id = delBtn.dataset.del;
        state.processedMap.delete(id);
        if (state.activeTowerId === id) {
          const next = Array.from(state.processedMap.keys())[0] || null;
          state.activeTowerId = next;
        }
        renderAll();
        return;
      }
      const chk = e.target.closest('[data-chk]');
      if (chk) {
        e.stopPropagation();
        const t = state.processedMap.get(chk.dataset.chk);
        if (t) {
          t.includedInMaster = chk.checked;
          renderOverview();
          renderTabsAndWorkspace();
        }
        return;
      }
      const item = e.target.closest('.queue-item');
      if (item) {
        const t = state.processedMap.get(item.dataset.id);
        if (t) {
          state.selectedCompany = t.companyName;
          state.selectedTower = t.towerName;
          state.activeTowerId = t.id;
          state.overviewScope = 'tower';
          state.unitPage = 1;
          renderAll();
        }
      }
    });

    els.scopeMasterBtn.addEventListener('click', () => {
      state.overviewScope = 'master';
      renderOverview();
    });
    els.scopeTowerBtn.addEventListener('click', () => {
      if (!state.activeTowerId) return;
      state.overviewScope = 'tower';
      renderOverview();
    });

    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.activeTab = tab.dataset.tab;
        if (state.activeTab === 'master') state.overviewScope = 'master';
        else if (state.activeTowerId) state.overviewScope = 'tower';
        renderOverview();
        renderTabsAndWorkspace();
      });
    });

    els.masterCompanyFilter.addEventListener('change', () => {
      state.masterFilterCompany = els.masterCompanyFilter.value;
      renderTabsAndWorkspace();
    });
    els.groupByCompanyCheck.addEventListener('change', () => {
      state.groupByCompany = els.groupByCompanyCheck.checked;
      renderTabsAndWorkspace();
    });
    els.masterSearchInput.addEventListener('input', () => {
      state.masterSearch = els.masterSearchInput.value;
      renderTabsAndWorkspace();
    });

    els.masterTbody.addEventListener('click', (e) => {
      const tr = e.target.closest('[data-master-id]');
      if (!tr) return;
      const t = state.processedMap.get(tr.dataset.masterId);
      if (t) {
        state.selectedCompany = t.companyName;
        state.selectedTower = t.towerName;
        state.activeTowerId = t.id;
        state.unitPage = 1;
        state.overviewScope = 'tower';
        renderAll();
        showToast(`Selected ${t.companyName} · ${t.towerName}`);
      }
    });

    els.unitStatusFilter.addEventListener('change', () => {
      state.unitStatusFilter = els.unitStatusFilter.value;
      state.unitPage = 1;
      renderTabsAndWorkspace();
    });
    els.unitSortSelect.addEventListener('change', () => {
      state.unitSort = els.unitSortSelect.value;
      state.unitPage = 1;
      renderTabsAndWorkspace();
    });
    els.unitSearchInput.addEventListener('input', () => {
      state.unitSearch = els.unitSearchInput.value;
      state.unitPage = 1;
      renderTabsAndWorkspace();
    });
    els.unitsPageSize.addEventListener('change', () => {
      state.unitPageSize = Number(els.unitsPageSize.value) || 50;
      state.unitPage = 1;
      renderTabsAndWorkspace();
    });
    els.unitsPrevBtn.addEventListener('click', () => {
      if (state.unitPage > 1) {
        state.unitPage--;
        renderTabsAndWorkspace();
      }
    });
    els.unitsNextBtn.addEventListener('click', () => {
      state.unitPage++;
      renderTabsAndWorkspace();
    });

    els.exportTowerBtn.addEventListener('click', exportCurrentTowerWorkbook);
    els.exportMasterBtn.addEventListener('click', exportMasterWorkbook);

    // Custom Company / Tower modal
    const openCustomModal = (mode) => {
      state.customModalMode = mode;
      els.customNameTitle.textContent = mode === 'company' ? 'Add New Company' : `Add Tower to ${state.selectedCompany}`;
      els.customNameLabel.textContent = mode === 'company' ? 'Company Name' : 'Tower Name';
      els.customNameInput.value = '';
      els.customNameInput.placeholder = mode === 'company' ? 'e.g. Summit Realty Ventures Ltd.' : 'e.g. Tower D';
      els.customNameModal.classList.remove('hidden');
      setTimeout(() => els.customNameInput.focus(), 40);
    };
    const closeCustomModal = () => els.customNameModal.classList.add('hidden');

    els.addCompanyBtn.addEventListener('click', () => openCustomModal('company'));
    els.addTowerBtn.addEventListener('click', () => openCustomModal('tower'));
    els.customNameCloseBtn.addEventListener('click', closeCustomModal);
    els.customNameCancelBtn.addEventListener('click', closeCustomModal);
    els.customNameSaveBtn.addEventListener('click', () => {
      const val = els.customNameInput.value.trim();
      if (!val) return;
      if (state.customModalMode === 'company') {
        if (!state.companies.some((c) => c.name.toLowerCase() === val.toLowerCase())) {
          state.companies.push({
            name: val,
            developerEntity: `${val.split(' ')[0]} Promoters LLP`,
            towers: ['Tower A', 'Tower B', 'Tower C']
          });
        }
        state.selectedCompany = val;
        state.selectedTower = 'Tower A';
        delete els.devEntityInput.dataset.userEdited;
      } else {
        const compObj = getActiveCompanyObj();
        if (!compObj.towers.includes(val)) compObj.towers.push(val);
        state.selectedTower = val;
      }
      state.slots = { zsd_unit: null, zsales: null, zsales_other_charges: null, cam: null };
      closeCustomModal();
      renderAll();
    });

    // Help Popover & Privacy Modal
    document.querySelectorAll('[data-help]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        els.helpPopTitle.textContent = '4 SAP Export Slots & Validation';
        els.helpPopBody.textContent = 'Select your Company and Tower, then upload the 4 separate SAP Excel/CSV exports one by one: (1) ZSD_UNIT (unit area & config), (2) ZSALES (customer mapping), (3) ZSALES_OTHER_CHARGES (AMC, Federation & Share App. receipts), and (4) CAM (vendor expenses where BMC entries are mapped to Water Supply & NTA/Club House mapped to Federation). Swapped files trigger automatic schema warnings.';
        const r = btn.getBoundingClientRect();
        els.helpPopover.style.top = `${Math.min(window.innerHeight - 170, r.bottom + 8)}px`;
        els.helpPopover.style.left = `${Math.min(window.innerWidth - 325, Math.max(12, r.left - 120))}px`;
        els.helpPopover.classList.remove('hidden');
      });
    });
    els.helpPopClose.addEventListener('click', () => els.helpPopover.classList.add('hidden'));
    document.addEventListener('click', (e) => {
      if (!els.helpPopover.classList.contains('hidden') && !e.target.closest('#helpPopover') && !e.target.closest('[data-help]')) {
        els.helpPopover.classList.add('hidden');
      }
    });

    els.privacyBtn.addEventListener('click', () => els.privacyModal.classList.remove('hidden'));
    els.privacyCloseBtn.addEventListener('click', () => els.privacyModal.classList.add('hidden'));
    els.privacyModal.addEventListener('click', (e) => {
      if (e.target === els.privacyModal) els.privacyModal.classList.add('hidden');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        els.helpPopover.classList.add('hidden');
        els.privacyModal.classList.add('hidden');
        closeCustomModal();
      }
    });
  }

  function init() {
    cacheElements();
    bindEvents();
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
