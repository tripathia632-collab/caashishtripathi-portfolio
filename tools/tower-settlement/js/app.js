/* Browser UI, per-tower draft state, explicit save, audit, Demo ZIP and Excel exports. */
(() => {
  'use strict';
  const E = window.SettlementEngine;
  const S = window.SapSampleData;
  const X = window.XLSX;
  const $ = id => document.getElementById(id);

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = v => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(v) < 0.005 ? 0 : v);
  const rupee = v => '₹' + money(v);
  const num = v => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(v);
  const pct = v => v == null ? 'N/A' : v.toFixed(2) + '%';
  const date = v => v ? new Date(v + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';

  const newSpace = () => ({
    companies: S.COMPANIES.map(c => ({ ...c, towers: [...c.towers] })),
    drafts: new Map(),
    company: S.COMPANIES[0].name,
    tower: 'Tower A'
  });

  const spaces = { production: newSpace(), demo: newSpace() };
  let mode = 'production';
  let tab = 'master';
  let query = '';
  let filter = 'all';
  let page = 1;
  let companyFilter = 'all';
  let dialogEpoch = 0;

  const space = () => spaces[mode];
  const key = (c, t) => JSON.stringify([c, t]);
  const company = () => space().companies.find(c => c.name === space().company);
  const current = () => {
    const a = space();
    const k = key(a.company, a.tower);
    if (!a.drafts.has(k)) {
      a.drafts.set(k, {
        companyName: a.company,
        towerName: a.tower,
        files: {},
        pending: {},
        version: 0,
        savedVersion: -1,
        result: null,
        config: {
          camStartDate: mode === 'demo' ? '2026-08-01' : '',
          cutOffDate: mode === 'demo' ? '2026-10-31' : '',
          developerEntity: company().developerEntity,
          ocDate: ''
        }
      });
    }
    return a.drafts.get(k);
  };

  const clean = d => d.result && d.version === d.savedVersion;
  const valid = d => E.KEYS.every(k => d.files[k]?.validation?.valid && !d.pending[k]);
  const results = () => [...space().drafts.values()].filter(clean).map(d => d.result);
  const dirty = d => d.version++;

  function notify(message, error = false) {
    $('notice').hidden = false;
    $('notice').textContent = message;
    $('notice').className = 'notice' + (error ? ' error' : '');
  }
  function clearNotice() {
    $('notice').hidden = true;
  }
  function modal(title, body) {
    dialogEpoch++;
    $('dialogTitle').textContent = title;
    $('dialogBody').innerHTML = body;
    if (!$('dialog').open) $('dialog').showModal();
    return dialogEpoch;
  }
  function option(value, label = value, selected = false) {
    return `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
  }

  function renderScopeBadges(companyName, towerName) {
    return `<span class="scope-chip scope-chip-company"><span class="scope-k">COMPANY</span><strong>${esc(companyName)}</strong></span><span class="scope-chip scope-chip-tower"><span class="scope-k">TOWER</span><strong>${esc(towerName)}</strong></span>`;
  }

  function renderScope() {
    const a = space();
    const d = current();
    $('mode').value = mode;
    $('company').innerHTML = a.companies.map(c => option(c.name, c.name, c.name === a.company)).join('');
    $('tower').innerHTML = company().towers.map(t => option(t, t, t === a.tower)).join('');
    $('scope').innerHTML = renderScopeBadges(a.company, a.tower);
    $('start').value = d.config.camStartDate;
    $('cutoff').value = d.config.cutOffDate;
    $('developer').value = d.config.developerEntity;
    $('oc').value = d.config.ocDate;
    $('modeHint').textContent = mode === 'demo' ? 'Separate synthetic workspace; exports are labelled DEMO.' : 'No sample records are preloaded.';
    $('demoActions').hidden = mode !== 'demo';
  }

  function renderSlots() {
    const d = current();
    const count = E.KEYS.filter(k => d.files[k]?.validation?.valid && !d.pending[k]).length;
    const hasErr = E.KEYS.some(k => d.files[k] && !d.files[k].validation.valid);
    const hasWarn = !hasErr && E.KEYS.some(k => d.files[k]?.validation?.warnings?.length);
    $('progress').value = count;
    $('progressText').textContent = `${count} of 4 valid reports`;
    const badge = $('uploadBadge');
    if (badge) {
      badge.textContent = `${count}/4`;
      badge.className = 'drawer-badge ' + (hasErr ? 'err' : hasWarn ? 'warn' : count === 4 ? 'ok' : '');
    }
    $('slots').innerHTML = E.KEYS.map(k => {
      const f = d.files[k];
      const v = f?.validation;
      const meta = E.SLOT_META[k];
      const status = d.pending[k] ? 'Reading…' : !f ? 'Not uploaded' : !v.valid ? 'Invalid' : v.warnings.length ? 'Review' : 'Validated';
      const cl = d.pending[k] || !f ? '' : !v.valid ? 'err' : v.warnings.length ? 'warn' : 'ok';
      const issues = f ? [...v.errors, ...v.warnings] : [];
      return `<div class="slot"><div class="label-line"><div><strong>${meta.label}</strong><small>${meta.description}</small></div><span class="slot-status ${cl}">${status}</span></div><input type="file" accept=".xlsx,.xls,.xlsm,.xlsb" data-upload="${k}" aria-label="Upload ${meta.label}"><div class="file-info">${f ? esc(f.fileName) + (v.valid ? ` · ${f.records.length} records` : '') : ''}</div>${issues.length ? `<details ${!v.valid ? 'open' : ''}><summary>${issues.length} validation message(s)</summary><ul>${issues.map(w => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}<div class="slot-buttons">${f || d.pending[k] ? `<button class="link danger" type="button" data-remove="${k}">Remove</button>` : '<span></span>'}${mode === 'demo' ? `<button class="link" type="button" data-download="${k}">Download dummy .xlsx</button>` : ''}</div></div>`;
    }).join('');
    renderControls();
  }

  function renderControls() {
    const d = current();
    $('process').disabled = !valid(d) || !d.config.camStartDate || !d.config.cutOffDate || !d.config.developerEntity.trim();
    $('exportTower').disabled = !clean(d);
    $('exportMaster').disabled = !results().length;
  }

  async function upload(k, file) {
    if (!file) return;
    const d = current();
    const targetMode = mode;
    const token = Symbol();
    dirty(d);
    delete d.files[k];
    d.pending[k] = token;
    renderAll(false);
    try {
      if (!/\.(xlsx|xls|xlsm|xlsb)$/i.test(file.name)) throw Error('Choose an Excel workbook.');
      if (file.size > 30 * 1024 * 1024) throw Error('File exceeds 30 MB; export a single tower.');
      const buf = await file.arrayBuffer();
      if (d.pending[k] !== token) return;
      const parsed = E.parseUploadedWorkbook(buf, file.name, k);
      d.files[k] = parsed;
      if (k === 'cam' && parsed.validation.valid && !d.config.camStartDate && parsed.detectedCamStart) d.config.camStartDate = parsed.detectedCamStart;
    } catch (e) {
      if (d.pending[k] !== token) return;
      d.files[k] = { fileName: file.name, records: [], validation: { valid: false, errors: [e.message], warnings: [] } };
    } finally {
      if (d.pending[k] === token) {
        delete d.pending[k];
        if (mode === targetMode && space().drafts.get(key(d.companyName, d.towerName)) === d) {
          renderAll();
          if (current() === d) notify(`${E.SLOT_META[k].label}: ${d.files[k].validation.valid ? 'report read successfully.' : 'validation failed. Check the slot.'}`, !d.files[k].validation.valid);
        }
      }
    }
  }

  function calculate(d) {
    return E.computeTowerSettlement({ companyName: d.companyName, towerName: d.towerName, files: d.files, config: d.config });
  }

  function save(d, r, version, spaceRef) {
    if (d.version !== version || spaceRef.drafts.get(key(d.companyName, d.towerName)) !== d || space() !== spaceRef || current() !== d) {
      notify('Inputs or workspace changed. Recalculate before saving.', true);
      return;
    }
    d.result = r;
    d.savedVersion = version;
    tab = 'summary';
    page = 1;
    renderAll();
    notify('Settlement calculated and saved to the master dashboard.');
  }

  function process() {
    const d = current();
    const version = d.version;
    const spaceRef = space();
    try {
      const r = calculate(d);
      const w = r.warnings;
      modal('Review settlement scope', `<div class="scope modal-scope">${renderScopeBadges(r.companyName, r.towerName)}</div><p>Period: ${date(r.config.camStartDate)} to ${date(r.config.cutOffDate)} · ${r.config.baseCamMonths} month(s)</p><p>SAP project: ${esc(r.sourceScope.project || 'Not supplied')} · Building: ${esc(r.sourceScope.building || 'Not supplied')} · Sales scope: ${esc(r.sourceScope.tower || 'Not supplied')} · CAM column: ${esc(r.sourceScope.camColumn)}</p><p>Units: ${r.aggregates.totalUnits} · Collections: ${rupee(r.aggregates.totalCollectedAll)} · CAM: ${rupee(r.aggregates.totalCostAllocated)}</p>${w.length ? `<div class="warnings"><h4>${w.length} source warning(s)</h4><ul>${w.map(v => `<li>${esc(v)}</li>`).join('')}</ul></div>` : ''}<p class="muted">Confirm that all four files belong to the selected subsidiary and tower. The tool cannot independently identify the real company from a display name.</p><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="ack"> I verified the SAP scope and reviewed all warnings.</label><div class="actions"><button id="cancelSave" class="secondary" type="button">Cancel</button><button id="confirmSave" class="primary" type="button" disabled>Confirm &amp; save</button></div>`);
      $('ack').onchange = () => { $('confirmSave').disabled = !$('ack').checked; };
      $('cancelSave').onclick = () => $('dialog').close();
      $('confirmSave').onclick = () => { $('dialog').close(); save(d, r, version, spaceRef); };
    } catch (e) {
      notify(e.message, true);
    }
  }

  function prefill(d) {
    d.pending = {};
    d.files = S.parsed(d.companyName, d.towerName);
    d.config = { camStartDate: '2026-08-01', cutOffDate: '2026-10-31', ocDate: '2026-03-30', developerEntity: company().developerEntity };
    dirty(d);
  }

  function fillDemo() {
    if (mode !== 'demo') return;
    const d = current();
    if ((Object.keys(d.files).length || d.result) && !confirm('Replace this demo tower’s draft files?')) return;
    prefill(d);
    renderAll();
    notify('Four demo Excel reports loaded through the same validation engine. Review and calculate.');
  }

  function loadPortfolioData(confirmIfDirty = true) {
    const a = spaces.demo;
    if (confirmIfDirty && a.drafts.size && [...a.drafts.values()].some(d => d.result || Object.keys(d.files).length) && !confirm('Replace demo workspace with the 12 standard synthetic towers?')) return;
    const fresh = newSpace();
    try {
      for (const c of S.COMPANIES) {
        for (const t of c.towers) {
          const d = {
            companyName: c.name,
            towerName: t,
            files: S.parsed(c.name, t),
            pending: {},
            version: 1,
            savedVersion: 1,
            config: { camStartDate: '2026-08-01', cutOffDate: '2026-10-31', ocDate: '2026-03-30', developerEntity: c.developerEntity }
          };
          d.result = calculate(d);
          fresh.drafts.set(key(c.name, t), d);
        }
      }
      spaces.demo = fresh;
      mode = 'demo';
      tab = 'master';
      companyFilter = 'all';
      renderAll();
      notify('Loaded 12 synthetic towers across five demo subsidiaries. Production workspace unchanged.');
    } catch (e) {
      notify(e.message, true);
    }
  }

  function portfolio() {
    if (mode !== 'demo') return;
    loadPortfolioData(true);
  }

  function tryDemoData() {
    if (mode !== 'demo' && spaces.demo.drafts.size > 0 && resultsForSpace(spaces.demo).length > 0) {
      mode = 'demo';
      tab = 'master';
      companyFilter = 'all';
      renderAll();
      notify('Switched to Synthetic demo workspace.');
      return;
    }
    loadPortfolioData(false);
  }

  function resultsForSpace(sp) {
    return [...sp.drafts.values()].filter(clean).map(d => d.result);
  }

  // Minimal IEEE CRC32 + uncompressed ZIP builder (no external deps).
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildZip(entries) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

    for (const item of entries) {
      const nameBytes = enc.encode(item.name);
      const data = item.data instanceof Uint8Array ? item.data : new Uint8Array(item.data);
      const crc = crc32(data);

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      parts.push(lh, data);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      central.push(ch);
      offset += lh.length + data.length;
    }

    const centralSize = central.reduce((s, a) => s + a.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...parts, ...central, eocd], { type: 'application/zip' });
  }

  function downloadDemoZip() {
    try {
      const entries = [];
      const readme = [
        'Tower Settlement Studio - Synthetic Demo Dataset (5 Companies, 12 Towers, 175 Units)',
        '=====================================================================================',
        'Every company/tower folder contains the 4 separate SAP Excel workbooks you can inspect or re-upload:',
        '  1. ZSD_UNIT: Unit Master (Carpet Area, Other Usable Area, Status, Configuration / Faucets)',
        '  2. ZSALES: Sold Customer mapping (Unit Code / Material -> Customer, Booking Dt., Poss. Date)',
        '  3. ZSALES_OTHER_CHARGES: Collections by Material (ZOTHER_AMC, ZOTHER_FED, ZOTHER_SAM)',
        '  4. CAM: Expense bills (Vendor BMC = Adhoc Water; remaining Tower = Adhoc Other; NTA + Club House = Federation Other)',
        '',
        'Default Demo Period Parameters:',
        '  CAM Start Date: 2026-08-01',
        '  Cut-Off Date:   2026-10-31  (Period = ROUND((91) / 30.4, 0) = 3 months)',
        '  OC Date:        2026-03-30  (Reference only)',
        '',
        'Verified 12-Tower Consolidated Benchmark Totals:',
        '  Total Units: 175 | Total Collections: 23,733,282.00 | Total CAM: 7,017,448.00 | Combined Profit: 16,715,834.00',
        'All names and billing figures in these demo files are synthetic.'
      ].join('\r\n');
      entries.push({ name: 'README_Back_Calculation.txt', data: new TextEncoder().encode(readme) });

      for (const c of S.COMPANIES) {
        const cDir = c.name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
        for (const t of c.towers) {
          const tDir = t.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
          const grids = S.generate(c.name, t);
          for (const k of E.KEYS) {
            const bytes = new Uint8Array(S.buffer(grids[k]));
            entries.push({
              name: `${cDir}/${tDir}/${S.fileName(c.name, t, k)}`,
              data: bytes
            });
          }
        }
      }

      const blob = buildZip(entries);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Tower_Settlement_Demo_Data_12_Towers.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      notify('Downloaded Tower_Settlement_Demo_Data_12_Towers.zip (48 SAP Excel workbooks + verification notes).');
    } catch (e) {
      notify('Could not build demo ZIP: ' + e.message, true);
    }
  }

  function showDemoInfo() {
    modal('What is inside the Demo Data?', `
      <p>The demo dataset simulates an entire real-estate group so you can test calculations or cross-check numbers offline in Excel before uploading real SAP exports:</p>
      <ul class="info-list">
        <li><strong>Scope:</strong> 5 synthetic subsidiaries, 12 towers, and 175 units total (fictional buyer, project, and vendor names).</li>
        <li><strong>4 SAP exports per tower:</strong> <code>ZSD_UNIT</code> (areas, statuses &amp; faucets), <code>ZSALES</code> (unit-to-customer mapping), <code>ZSALES_OTHER_CHARGES</code> (collections for <code>ZOTHER_AMC</code>, <code>ZOTHER_FED</code>, <code>ZOTHER_SAM</code>), and <code>CAM</code> (expense bills).</li>
        <li><strong>Verified logic inside demo CAM:</strong> 2 <code>BMC</code> water entries (split by faucets), non-BMC water vs other vendors (split by combined area), and <code>NTA + Club House</code> bills in Federation Other.</li>
        <li><strong>Default dates &amp; developer split:</strong> Period <code>01 Aug 2026</code> to <code>31 Oct 2026</code> (3 months). Each tower includes unsold/available inventory assigned to the tower’s synthetic Developer Entity so you can see Customer Share vs Developer Contribution.</li>
        <li><strong>Group benchmark:</strong> Collections <strong>₹2,37,33,282.00</strong>, CAM Expenses <strong>₹70,17,448.00</strong>, Combined Profit <strong>₹1,67,15,834.00</strong>.</li>
      </ul>
      <div class="actions">
        <button id="modalDownloadZip" class="secondary" type="button">Download Demo ZIP</button>
        <button id="modalLoadDemo" class="primary" type="button">Load 12-Tower Demo</button>
      </div>
    `);
    $('modalDownloadZip').onclick = () => { $('dialog').close(); downloadDemoZip(); };
    $('modalLoadDemo').onclick = () => { $('dialog').close(); tryDemoData(); };
  }

  const M = [
    ['collectedAdhoc', 'AMC collected'], ['collectedFed', 'Federation collected'], ['collectedSam', 'SAM collected'],
    ['totalCollectedAll', 'Total collections'], ['adhocWater', 'AMC water'], ['adhocOther', 'AMC other'],
    ['fedWater', 'Federation water'], ['fedOther', 'Federation other'], ['totalCostAllocated', 'Total CAM'],
    ['customerShare', 'Customer share'], ['developerContribution', 'Developer contribution'], ['balanceAmc', 'Balance AMC'],
    ['adhocProfit', 'AMC profit'], ['fedProfit', 'Federation profit'], ['samProfit', 'SAM profit'], ['combinedProfit', 'Combined profit']
  ];
  const MASTER = [
    ['companyName', 'Company name', 'text'], ['towerName', 'Tower', 'text'], ['totalUnits', 'Units', 'count'],
    ['possessionGiven', 'Possession given', 'count'], ['soldNotPossessed', 'Sold / no possession', 'count'],
    ['availableUnits', 'Available', 'count'], ['developerUnits', 'Developer units', 'count'],
    ...M.map(([k, l]) => [k, l, 'money']), ['profitMarginPct', 'Profit margin', 'pct']
  ];
  const UNITS = [
    ['serial', '#', 'count'], ['unitCode', 'Unit code', 'text'], ['unitNo', 'Unit no.', 'text'],
    ['customerRef', 'Customer ref.', 'text'], ['status', 'Status', 'text'], ['customerName', 'Customer / developer', 'text'],
    ['isDeveloperUnit', 'Developer unit', 'bool'], ['carpetArea', 'Carpet area', 'count'], ['otherArea', 'Other area', 'count'],
    ['totalArea', 'Combined area', 'count'], ['unitConfig', 'Configuration', 'text'], ['floor', 'Floor', 'text'],
    ['ocDate', 'OC date', 'date'], ['camStartDate', 'CAM start', 'date'], ['possessionDate', 'Possession date', 'date'],
    ['bookingDate', 'Booking date', 'date'], ['faucets', 'Faucets', 'count'], ['camMonths', 'CAM months', 'count'],
    ...M.map(([k, l]) => [k, l, 'money'])
  ];
  const CAM = [
    ['line', 'Source row', 'count'], ['vendor', 'Vendor name', 'text'], ['month', 'Month', 'date'],
    ['used', 'Description', 'text'], ['bill', 'Bill no.', 'text'], ['taxable', 'Taxable amount', 'money'],
    ['tower', 'Tower allocation', 'money'], ['nta', 'NTA', 'money'], ['club', 'Club house', 'money'],
    ['allocated', 'Total allocation', 'money'], ['isBmc', 'BMC water', 'bool'], ['remarks', 'Remarks', 'text']
  ];
  const CHECKS = [
    ['name', 'Control', 'text'], ['expected', 'Expected', 'money'], ['actual', 'Actual', 'money'],
    ['difference', 'Difference', 'money'], ['pass', 'Passed', 'bool']
  ];

  function format(v, t) {
    if (v === null || v === undefined || v === '') return '—';
    if (t === 'money') return money(v);
    if (t === 'count') return num(v);
    if (t === 'pct') return pct(v);
    if (t === 'date') return date(v);
    if (t === 'bool') return v ? 'Yes' : 'No';
    return String(v);
  }

  function table(cols, rows, classes = true) {
    return `<div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable data table"><table><thead><tr>${cols.map(([, l, t]) => `<th scope="col" class="${['money', 'count', 'pct'].includes(t) ? 'num' : ''}">${esc(l)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="${esc(r._class || '')}">${cols.map(([k, , t]) => `<td class="${['money', 'count', 'pct'].includes(t) ? 'num' : ''} ${k === 'companyName' ? 'col-company' : k === 'towerName' ? 'col-tower' : ''} ${classes && t === 'money' && r[k] < -0.005 ? 'negative' : ''}">${esc(format(r[k], t))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function kpis(a) {
    return `<div class="kpis">${[['Total collections', a.totalCollectedAll, 'All three streams'], ['Total CAM expenses', a.totalCostAllocated, 'Rounded workbook pools'], ['Combined profit', a.combinedProfit, 'Collections less CAM'], ['Balance AMC', a.balanceAmc, 'Excludes SAM; less customer share']].map(([l, v, s]) => `<div class="kpi"><p>${l}</p><strong class="${l === 'Combined profit' ? (v >= 0 ? 'positive' : 'negative') : ''}">${rupee(v)}</strong><small>${s}</small></div>`).join('')}</div>`;
  }

  function streamRows(a) {
    return [
      { name: 'Adhoc Maintenance', collections: a.collectedAdhoc, expenses: a.totalAdhocExpense, profit: a.adhocProfit },
      { name: 'Federation Charges', collections: a.collectedFed, expenses: a.totalFedExpense, profit: a.fedProfit },
      { name: 'Share Application Money', collections: a.collectedSam, expenses: 0, profit: a.samProfit },
      { name: 'Total', collections: a.totalCollectedAll, expenses: a.totalCostAllocated, profit: a.combinedProfit, _class: 'grand' }
    ];
  }
  const STREAM_COLS = [['name', 'Particulars', 'text'], ['collections', 'Collections', 'money'], ['expenses', 'Expenses', 'money'], ['profit', 'Profit', 'money']];

  function streams(a) {
    const rows = streamRows(a);
    const max = Math.max(1, ...rows.slice(0, 3).map(r => Math.abs(r.profit)));
    return `<section class="panel"><div class="section-title"><h3>Profit by stream</h3><span class="muted">Margin: ${pct(a.profitMarginPct)}</span></div>${table(STREAM_COLS, rows)}<div class="bars">${rows.slice(0, 3).map(r => `<div><div class="bar-label"><span>${r.name}</span><strong>${rupee(r.profit)}</strong></div><div class="bar-track"><div class="${r.profit < 0 ? 'loss' : ''}" style="width:${100 * Math.abs(r.profit) / max}%"></div></div></div>`).join('')}</div></section>`;
  }

  function empty(title, body) {
    return `<section class="panel empty"><div class="empty-icon" aria-hidden="true">▤</div><h3>${title}</h3><p>${body}</p></section>`;
  }

  function masterRows(m) {
    return [...m.companies.flatMap(c => [...c.towers.map(t => ({ companyName: t.companyName, towerName: t.towerName, ...t.aggregates })), { companyName: c.companyName, towerName: 'Company subtotal', ...c.aggregates, _class: 'subtotal' }]), { companyName: 'Group total', towerName: '', ...m.grand, _class: 'grand' }];
  }
  const MASTER_VIEW = ['companyName', 'towerName', 'totalCollectedAll', 'totalCostAllocated', 'combinedProfit', 'adhocProfit', 'fedProfit', 'samProfit', 'profitMarginPct', 'totalUnits', 'developerContribution', 'balanceAmc'].map(k => MASTER.find(c => c[0] === k));

  function renderMaster() {
    const all = results();
    if (!all.length) return empty('No processed towers yet', 'Select a company and tower, open "Upload / manage 4 SAP files" to load the four reports, then calculate a settlement — or click "Try Demo Data" above.');
    const allCompanies = [...new Set(all.map(t => t.companyName))].sort();
    if (companyFilter !== 'all' && !allCompanies.includes(companyFilter)) companyFilter = 'all';
    const list = all.filter(t => companyFilter === 'all' || t.companyName === companyFilter);
    const m = E.buildMasterDashboard(list);
    return `<div class="output-stack"><section class="panel"><div class="section-title"><div><h3>Portfolio scope</h3><p class="muted">${m.companies.length} companies · ${m.towers.length} towers · ${num(m.grand.totalUnits)} units. Master export always includes all current processed towers.</p></div></div><div class="filterbar"><label for="companyFilter">Company filter</label><select id="companyFilter">${option('all', 'All companies', companyFilter === 'all')}${allCompanies.map(c => option(c, c, c === companyFilter)).join('')}</select></div></section>${kpis(m.grand)}${streams(m.grand)}<section class="panel"><h3>Company &amp; tower consolidation</h3><p class="muted">Company and tower appear first. Scroll horizontally for stream profits and settlement balances. Full breakdown is in the Excel export. Amounts in ₹.</p>${table(MASTER_VIEW, masterRows(m))}</section></div>`;
  }

  function detailGrid(items) {
    return `<div class="details-grid">${items.map(([l, v]) => `<div><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`).join('')}</div>`;
  }

  function renderSummary(r) {
    const a = r.aggregates;
    return `<div class="output-stack">${kpis(a)}${streams(a)}<section class="panel"><h3>Settlement ownership &amp; inventory</h3>${detailGrid([['Units', num(a.totalUnits)], ['Possession given', num(a.possessionGiven)], ['Sold / possession not given', num(a.soldNotPossessed)], ['Available units', num(a.availableUnits)], ['Developer-funded units', num(a.developerUnits)], ['Total carpet + other area', num(a.totalArea) + ' sq. ft.'], ['Total faucets', num(a.totalFaucets)], ['CAM period', r.config.baseCamMonths + ' months'], ['Customer share', rupee(a.customerShare)], ['Developer contribution', rupee(a.developerContribution)], ['CAM start', date(r.config.camStartDate)], ['Cut-off', date(r.config.cutOffDate)]])}<p class="table-note">Customer share + developer contribution = allocated CAM expense. Developer-funded units may also be classified as sold in SAP.</p></section></div>`;
  }

  function renderUnits(r) {
    const q = query.trim().toLowerCase();
    const rows = r.rows.filter(v => (filter === 'all' || (filter === 'developer' ? v.isDeveloperUnit : filter === 'customer' ? !v.isDeveloperUnit : v.status === filter)) && (!q || [v.unitCode, v.unitNo, v.customerName, v.customerRef].some(x => String(x).toLowerCase().includes(q))));
    const pages = Math.max(1, Math.ceil(rows.length / 50));
    page = Math.min(page, pages);
    return `<section class="panel"><h3>Unit settlement ledger</h3><p class="muted">All monetary values displayed to 2 decimals; calculations retain precision. Search unit or customer.</p><div class="filterbar"><input id="unitSearch" type="search" placeholder="Search unit or customer" aria-label="Search unit or customer" value="${esc(query)}"><select id="unitFilter" aria-label="Unit filter">${[['all', 'All units'], ['developer', 'Developer-funded'], ['customer', 'Customer-funded'], ...[...new Set(r.rows.map(v => v.status))].map(x => [x, x])].map(([v, l]) => option(v, l, filter === v)).join('')}</select></div><div id="unitRows">${table(UNITS, rows.slice((page - 1) * 50, page * 50))}</div><div class="filterbar"><span class="muted">${rows.length} matching units · Page ${page} of ${pages}</span><button id="prevPage" class="secondary" type="button" ${page === 1 ? 'disabled' : ''}>Previous</button><button id="nextPage" class="secondary" type="button" ${page === pages ? 'disabled' : ''}>Next</button></div></section>`;
  }

  function renderCam(r) {
    const c = r.camSummary;
    return `<div class="output-stack"><section class="panel"><h3>CAM expense reconciliation</h3>${detailGrid([['Raw tower allocation', rupee(c.rawTower)], ['BMC water (raw)', rupee(c.rawBmc)], ['BMC row count', c.bmcCount], ['NTA allocation', rupee(c.rawNta)], ['Club House allocation', rupee(c.rawClub)], ['Raw allocated total', rupee(c.rawTotal)], ['Rounded settlement pools', rupee(c.poolTotal)], ['Rounding difference', rupee(c.roundingDifference)]])}${table([['name', 'Pool', 'text'], ['amount', 'Amount', 'money'], ['basis', 'Allocation basis', 'text']], [{ name: 'Adhoc water', amount: c.pools.adhocWater, basis: 'Faucets' }, { name: 'Adhoc other', amount: c.pools.adhocOther, basis: 'Carpet + other area' }, { name: 'Federation water', amount: c.pools.fedWater, basis: 'Zero under workbook rule' }, { name: 'Federation other', amount: c.pools.fedOther, basis: 'Carpet + other area' }])}</section><section class="panel"><h3>Expense source ledger</h3>${table(CAM, c.entries)}</section></div>`;
  }

  function renderChecks(r) {
    return `<div class="output-stack"><section class="panel"><h3>Reconciliation controls</h3><p class="pass">${r.checks.filter(x => x.pass).length}/${r.checks.length} checks passed</p>${table(CHECKS, r.checks)}<p class="table-note">Checks use full precision with a half-paisa tolerance; a passed check confirms internal arithmetic, not bank receipt verification.</p></section><section class="panel"><h3>Source scope &amp; audit trail</h3>${detailGrid([['SAP project / SOrg', r.sourceScope.project || 'Not supplied'], ['SAP building', r.sourceScope.building || 'Not supplied'], ['SAP Tow. code', r.sourceScope.tower || 'Not supplied'], ['CAM column', r.sourceScope.camColumn], ['Developer entity', r.config.developerEntity], ['Processed at', new Date(r.updatedAt).toLocaleString('en-IN')], ...E.KEYS.map(k => [E.SLOT_META[k].label, r.fileNames[k]])])}${r.warnings.length ? `<div class="warnings"><h4>Reviewed source warnings</h4><ul>${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : '<p class="pass">No source warnings.</p>'}</section></div>`;
  }

  function renderOutput() {
    const d = current();
    const r = d.result;
    document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    const names = { master: 'Master dashboard', summary: 'Tower summary', units: 'Unit settlement', cam: 'CAM expenses', checks: 'Checks & audit' };
    $('viewLabel').textContent = tab === 'master' ? 'GROUP OVERVIEW' : mode === 'demo' ? 'DEMO TOWER' : 'TOWER WORKSPACE';
    $('viewTitle').textContent = names[tab];
    $('viewDesc').innerHTML = tab === 'master'
      ? `${results().length} current processed towers · ${mode === 'demo' ? 'Synthetic demo' : 'Own files'}`
      : renderScopeBadges(d.companyName, d.towerName);
    $('output').innerHTML = tab === 'master'
      ? renderMaster()
      : !r
        ? empty('No settlement for this tower', 'Open "Upload / manage 4 SAP files" on the left, validate the four files, then calculate and confirm the result.')
        : !clean(d)
          ? empty('Settlement needs recalculation', 'Inputs changed after processing. Recalculate and confirm to restore this tower to master totals.')
          : ({ summary: renderSummary, units: renderUnits, cam: renderCam, checks: renderChecks }[tab](r));
    renderControls();
  }

  function renderSaved() {
    const list = [...space().drafts.values()].filter(d => d.result);
    const staleCount = list.filter(d => !clean(d)).length;
    const sc = $('savedCount');
    if (sc) {
      sc.textContent = staleCount ? `${list.length} (${staleCount} stale)` : String(list.length);
      sc.className = 'drawer-badge ' + (staleCount ? 'warn' : list.length ? 'ok' : '');
    }
    $('savedList').innerHTML = list.length
      ? `<div class="saved-list">${list.map((d, i) => `<div class="saved-row"><button class="open-result" type="button" data-open="${i}"><span class="saved-company">${esc(d.companyName)}</span><span class="saved-tower-pill">${esc(d.towerName)}</span> <small>${d.result.aggregates.totalUnits} units</small></button><span class="state ${clean(d) ? '' : 'stale'}">${clean(d) ? 'Current' : 'Stale'}</span><button class="link danger" type="button" data-delete="${i}">Delete</button></div>`).join('')}</div>`
      : '<p class="muted small">Processed towers will appear here once calculated.</p>';
  }

  function renderAll(scope = true) {
    if (scope) renderScope();
    renderSlots();
    renderOutput();
    renderSaved();
  }

  function selectScope(c, t) {
    space().company = c;
    space().tower = t;
    query = '';
    filter = 'all';
    page = 1;
    clearNotice();
    renderAll();
  }

  function addName(type) {
    const isCompany = type === 'company';
    modal(isCompany ? 'Add subsidiary' : 'Add tower', `<form id="addForm"><div class="field"><label for="newName">${isCompany ? 'Company' : 'Tower'} name</label><input id="newName" maxlength="100" required></div>${isCompany ? '<div class="field"><label for="newDev">Developer entity</label><input id="newDev" maxlength="100" required></div>' : ''}<p id="formError" class="negative" role="alert"></p><div class="actions"><button class="primary" type="submit">Add</button></div></form>`);
    $('newName').focus();
    $('addForm').onsubmit = e => {
      e.preventDefault();
      const n = $('newName').value.trim();
      const dev = isCompany ? $('newDev').value.trim() : '';
      if (!n || (isCompany && !dev)) { $('formError').textContent = 'Enter a non-blank name.'; return; }
      if (!isCompany && !/^Tower[ -]+[a-z0-9]+$/i.test(n)) { $('formError').textContent = 'Use Tower followed by a letter or number, e.g. Tower D or Tower 12.'; return; }
      if ((isCompany ? space().companies.map(c => c.name) : company().towers).some(x => x.toLowerCase() === n.toLowerCase())) { $('formError').textContent = 'This name already exists.'; return; }
      if (isCompany) {
        space().companies.push({ name: n, developerEntity: dev, towers: ['Tower A', 'Tower B', 'Tower C'] });
        space().company = n;
        space().tower = 'Tower A';
      } else {
        company().towers.push(n);
        space().tower = n;
      }
      $('dialog').close();
      selectScope(space().company, space().tower);
    };
  }

  function addSheet(w, name, cols, rows) {
    const grid = [cols.map(c => c[1]), ...rows.map(r => cols.map(([k, , t]) => t === 'pct' ? (r[k] == null ? '' : r[k] / 100) : t === 'bool' ? (r[k] ? 'Yes' : 'No') : r[k] ?? ''))];
    const ws = X.utils.aoa_to_sheet(grid);
    ws['!cols'] = cols.map(([, l, t]) => ({ wch: t === 'text' ? Math.min(42, Math.max(18, l.length + 4)) : Math.max(16, l.length + 3) }));
    for (let i = 1; i < grid.length; i++) {
      for (let j = 0; j < cols.length; j++) {
        const cell = ws[X.utils.encode_cell({ r: i, c: j })];
        if (cell && cell.t === 'n') cell.z = cols[j][2] === 'pct' ? '0.00%' : cols[j][2] === 'money' ? '#,##0.00;[Red](#,##0.00)' : cols[j][2] === 'count' ? '#,##0.##' : 'General';
      }
    }
    if (rows.length) ws['!autofilter'] = { ref: ws['!ref'] };
    X.utils.book_append_sheet(w, ws, name);
  }

  const SCOPE = [['companyName', 'Company name', 'text'], ['towerName', 'Tower', 'text']];
  function scopeRows(ts, fn) {
    return ts.flatMap(t => fn(t).map(r => ({ companyName: t.companyName, towerName: t.towerName, ...r })));
  }

  function exportWorkbook(master) {
    try {
      const d = current();
      const ts = master ? results() : clean(d) ? [d.result] : [];
      if (!ts.length) throw Error('No current result to export.');
      const w = X.utils.book_new();
      const m = E.buildMasterDashboard(ts);
      addSheet(w, master ? 'Master dashboard' : 'Tower summary', MASTER, masterRows(m));
      addSheet(w, 'Stream profits', [...SCOPE, ...STREAM_COLS], scopeRows(ts, t => streamRows(t.aggregates)));
      addSheet(w, 'Unit settlement', [...SCOPE, ...UNITS], scopeRows(ts, t => t.rows));
      addSheet(w, 'CAM source', [...SCOPE, ...CAM], scopeRows(ts, t => t.camSummary.entries));
      const poolCols = [
        ['rawTower', 'Raw Tower', 'money'], ['rawBmc', 'Raw BMC', 'money'], ['rawNta', 'Raw NTA', 'money'],
        ['rawClub', 'Raw club', 'money'], ['rawTotal', 'Raw allocation', 'money'], ['adhocWater', 'AMC water', 'money'],
        ['adhocOther', 'AMC other', 'money'], ['fedWater', 'Federation water', 'money'], ['fedOther', 'Federation other', 'money'],
        ['poolTotal', 'Rounded pools', 'money'], ['roundingDifference', 'Rounding difference', 'money']
      ];
      addSheet(w, 'CAM pools', [...SCOPE, ...poolCols], scopeRows(ts, t => [{ ...t.camSummary, ...t.camSummary.pools }]));
      addSheet(w, 'Reconciliation', [...SCOPE, ...CHECKS], scopeRows(ts, t => t.checks));
      addSheet(w, 'Audit', [...SCOPE, ['item', 'Item', 'text'], ['value', 'Value', 'text']], scopeRows(ts, t => [
        ...Object.entries(t.config),
        ...Object.entries(t.sourceScope),
        ...Object.entries(t.fileNames),
        ['processedAt', t.updatedAt],
        ['workspace', mode],
        ['collection basis', 'Agreement Value; not bank receipts'],
        ...t.warnings.map(v => ['warning', v])
      ].map(([item, value]) => ({ item, value: String(value) }))));
      const prefix = mode === 'demo' ? 'DEMO_' : '';
      X.writeFile(w, `${prefix}${master ? 'Master_Settlement' : (d.companyName + '_' + d.towerName).replace(/[^a-z0-9]+/gi, '_') + '_Settlement'}.xlsx`);
      notify('Excel export generated with summary, unit ledger, CAM and audit sheets.');
    } catch (e) {
      notify(e.message, true);
    }
  }

  $('mode').onchange = () => { mode = $('mode').value; tab = 'master'; companyFilter = 'all'; query = ''; filter = 'all'; page = 1; clearNotice(); renderAll(); };
  $('company').onchange = () => { const c = space().companies.find(x => x.name === $('company').value); selectScope(c.name, c.towers[0]); };
  $('tower').onchange = () => selectScope(space().company, $('tower').value);
  $('addCompany').onclick = () => addName('company');
  $('addTower').onclick = () => addName('tower');

  for (const [field, k] of [['start', 'camStartDate'], ['cutoff', 'cutOffDate'], ['developer', 'developerEntity'], ['oc', 'ocDate']]) {
    $(field).addEventListener('input', () => {
      const d = current();
      if (d.config[k] !== $(field).value) {
        d.config[k] = $(field).value;
        dirty(d);
        renderOutput();
        renderSaved();
      }
    });
  }

  $('slots').addEventListener('change', e => { const k = e.target.dataset.upload; if (k) upload(k, e.target.files[0]); });
  $('slots').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = current();
    if (b.dataset.remove) { delete d.pending[b.dataset.remove]; delete d.files[b.dataset.remove]; dirty(d); renderAll(); }
    if (b.dataset.download && mode === 'demo') S.download(d.companyName, d.towerName, b.dataset.download);
  });

  $('process').onclick = process;
  $('fillDemo').onclick = fillDemo;
  $('portfolio').onclick = portfolio;
  $('tryDemoBtn').onclick = tryDemoData;
  $('demoInfoBtn').onclick = showDemoInfo;
  $('downloadDemoZip').onclick = downloadDemoZip;
  $('downloadDemoZipInline').onclick = downloadDemoZip;

  $('reset').onclick = () => {
    const d = current();
    if (!confirm('Clear this tower’s uploaded files and mark any result stale?')) return;
    d.pending = {};
    d.files = {};
    dirty(d);
    renderAll();
  };

  $('clearResults').onclick = () => {
    if (!confirm('Clear all files and results in this workspace only? Export first if needed.')) return;
    for (const d of space().drafts.values()) d.pending = {};
    space().drafts.clear();
    tab = 'master';
    companyFilter = 'all';
    renderAll();
  };

  $('savedList').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    const list = [...space().drafts.values()].filter(d => d.result);
    if (b.dataset.open !== undefined) {
      const d = list[Number(b.dataset.open)];
      tab = 'summary';
      selectScope(d.companyName, d.towerName);
    }
    if (b.dataset.delete !== undefined) {
      const d = list[Number(b.dataset.delete)];
      if (confirm('Delete this saved result? Uploaded files will remain.')) {
        d.result = null;
        d.savedVersion = -1;
        renderAll();
      }
    }
  };

  document.querySelectorAll('[data-tab]').forEach(b => {
    b.onclick = () => { tab = b.dataset.tab; renderOutput(); };
  });

  $('output').addEventListener('change', e => {
    if (e.target.id === 'companyFilter') { companyFilter = e.target.value; renderOutput(); }
    if (e.target.id === 'unitFilter') { filter = e.target.value; page = 1; renderOutput(); }
  });

  $('output').addEventListener('input', e => {
    if (e.target.id === 'unitSearch') {
      const pos = e.target.selectionStart;
      query = e.target.value;
      page = 1;
      renderOutput();
      const i = $('unitSearch');
      i.focus();
      try { i.setSelectionRange(pos, pos); } catch {}
    }
  });

  $('output').addEventListener('click', e => {
    if (e.target.id === 'prevPage') { page--; renderOutput(); }
    if (e.target.id === 'nextPage') { page++; renderOutput(); }
  });

  $('exportMaster').onclick = () => exportWorkbook(true);
  $('exportTower').onclick = () => exportWorkbook(false);
  $('closeDialog').onclick = () => $('dialog').close();
  $('help').onclick = () => modal('Calculation guide', `<p><strong>1. Scope &amp; dates:</strong> Pick Company &amp; Tower. Enter CAM start date &amp; Cut-off date (drives CAM months = ROUND((Cut-off &minus; Start)/30.4, 0) and flags bills outside the period), plus Developer entity (bears proportionate CAM cost for unsold/unmapped flats). OC date is optional reference metadata.</p><p><strong>2. Collections:</strong> SUM by Customer and exact Material (<code>ZOTHER_AMC</code>, <code>ZOTHER_FED</code>, <code>ZOTHER_SAM</code>). Agreement Value is used as collections, not bank receipt evidence.</p><p><strong>3. CAM:</strong> ROUND(BMC Tower allocation, 0) by faucets; ROUND(Tower less raw BMC, 2) by combined area; ROUND(NTA + Club House, 0) by combined area. Federation water is zero.</p><p><strong>4. Profit &amp; Balance:</strong> Profit = collections less allocated CAM costs. Balance AMC = AMC + Federation collections &minus; customer share (SAM excluded).</p><p><strong>5. Controls:</strong> Duplicate unit keys or multi-unit customer assignments block processing. Unknown faucet configs require explicit counts. Export before refresh.</p>`);

  window.addEventListener('beforeunload', e => {
    if (Object.values(spaces).some(a => [...a.drafts.values()].some(d => d.result || Object.keys(d.files).length || Object.keys(d.pending).length))) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  renderAll();
})();
