/**
 * Real Estate Tower CAM & Settlement Engine
 * Processes 4 SAP exports per tower (ZSD_UNIT, ZSALES, ZSALES_OTHER_CHARGES, CAM),
 * validates schemas, reconciles water (BMC) & area-based expenses, computes
 * Customer vs Developer shares, calculates stream-wise & combined profits,
 * and aggregates a multi-company, multi-tower Master Dashboard.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../vendor/xlsx.full.min.js'));
  } else {
    root.SettlementEngine = factory(root.XLSX);
  }
})(typeof self !== 'undefined' ? self : this, function (XLSX) {
  'use strict';

  const SLOT_META = {
    zsd_unit: {
      key: 'zsd_unit',
      label: 'Unit Master (ZSD_UNIT)',
      short: 'ZSD_UNIT',
      requiredAny: [['unit code', 'unit'], ['carpet area']],
      optionalCols: ['building', 'floor', 'status', 'unit type 1', 'other usable area', 'saleable area']
    },
    zsales: {
      key: 'zsales',
      label: 'Sales Register (ZSALES)',
      short: 'ZSALES',
      requiredAny: [['material', 'unit code'], ['customer'], ['customer name']],
      optionalCols: ['unit no.', 'booking dt.', 'poss. date', 'tower', 'sorg.']
    },
    zsales_other_charges: {
      key: 'zsales_other_charges',
      label: 'Other Charges (ZSALES_OTHER_CHARGES)',
      short: 'ZSALES_OTHER_CHARGES',
      requiredAny: [['material'], ['customer'], ['agreement value', 'amount']],
      optionalCols: ['customer name', 'booking dt.', 'poss. date', 'sorg.', 'tow.']
    },
    cam: {
      key: 'cam',
      label: 'CAM Expense Sheet (CAM)',
      short: 'CAM',
      requiredAny: [['vendor name', 'vendor'], ['taxable amount', 'amount'], ['nta', 'club house', 'common/ tower']],
      optionalCols: ['sr. no.', 'month', 'gl', 'wbs', 'gst', 'remarks', 'nature of work']
    }
  };

  function normHeader(h) {
    return String(h == null ? '' : h)
      .replace(/\r?\n/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function toNumber(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    if (v == null || v === '') return 0;
    const cleaned = String(v).replace(/[₹,\s]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  function excelSerialToIso(serial) {
    // Excel 1900 date serial epoch (Dec 30, 1899)
    const utcDays = Math.floor(serial - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toISOString().slice(0, 10);
  }

  function parseDateValue(val) {
    if (val == null || val === '') return '';
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      // Shift +6 hours to absorb IST midnight offset from SheetJS UTC conversion
      const adj = new Date(val.getTime() + 6 * 3600 * 1000);
      return adj.toISOString().slice(0, 10);
    }
    if (typeof val === 'number' && val > 25000 && val < 80000) {
      return excelSerialToIso(val);
    }
    const s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
    if (dmy) {
      const dd = dmy[1].padStart(2, '0');
      const mm = dmy[2].padStart(2, '0');
      const yy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
      return `${yy}-${mm}-${dd}`;
    }
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
    return '';
  }

  function trimId(val) {
    if (val == null) return '';
    return String(val).trim();
  }

  /**
   * Find the best header row inside a raw 2D grid from SheetJS.
   * For SAP exports, ZSD_UNIT/ZSALES/ZSALES_OTHER_CHARGES start at row 0,
   * while CAM typically has banner metadata in rows 0-2 and headers at row 3.
   */
  function detectHeaderRow(grid, slotKey) {
    const scanLimit = Math.min(grid.length, 15);
    const camTokens = ['vendor name', 'taxable amount', 'sr. no', 'bill no', 'nta', 'club house'];
    const unitTokens = ['unit code', 'carpet area', 'other usable area', 'building', 'floor'];
    const salesTokens = ['material', 'customer', 'booking dt', 'poss. date', 'unit no'];
    const otherTokens = ['agreement value', 'material', 'customer'];
    const targets = {
      cam: camTokens,
      zsd_unit: unitTokens,
      zsales: salesTokens,
      zsales_other_charges: otherTokens
    }[slotKey] || [...unitTokens, ...salesTokens, ...otherTokens, ...camTokens];

    let bestIdx = 0;
    let bestScore = -1;
    for (let r = 0; r < scanLimit; r++) {
      const row = (grid[r] || []).map(normHeader).filter(Boolean);
      if (row.length < 3) continue;
      let score = 0;
      targets.forEach((tok) => {
        if (row.some((cell) => cell === tok || cell.includes(tok))) score += 2;
      });
      if (score > bestScore) {
        bestScore = score;
        bestIdx = r;
      }
    }
    return { headerIdx: bestIdx, score: bestScore };
  }

  function guessSapType(headers) {
    const set = headers.map(normHeader);
    const has = (tok) => set.some((h) => h === tok || h.includes(tok));
    if (has('agreement value')) return 'zsales_other_charges';
    if (has('vendor name') && (has('taxable amount') || has('nta') || has('club house'))) return 'cam';
    if (has('carpet area') && (has('unit code') || has('other usable area'))) return 'zsd_unit';
    if (has('material') && has('customer') && (has('booking dt') || has('poss. date') || has('unit no'))) return 'zsales';
    return null;
  }

  function validateSlotRows(slotKey, headers, rows) {
    const meta = SLOT_META[slotKey];
    const normList = headers.map(normHeader);
    const missing = [];
    const warnings = [];

    if (!rows.length) {
      return {
        valid: false,
        detectedAs: null,
        warnings: ['File contains no data rows after the header row.']
      };
    }

    meta.requiredAny.forEach((group) => {
      const matched = group.some((candidate) =>
        normList.some((h) => h === candidate || h.includes(candidate))
      );
      if (!matched) missing.push(group.join(' / '));
    });

    const detected = guessSapType(headers);
    if (missing.length > 0) {
      if (detected && detected !== slotKey) {
        warnings.push(
          `This looks like ${SLOT_META[detected].label} instead of ${meta.label}. Please upload it in the matching slot.`
        );
      } else {
        warnings.push(`Missing expected column(s): ${missing.join(', ')}.`);
      }
    }

    // Content-level sanity checks per slot
    if (missing.length === 0 && slotKey === 'zsales_other_charges') {
      const matIdx = findColIndex(normList, ['material']);
      const mats = new Set(rows.slice(0, 50).map((r) => String(r[matIdx] || '').trim().toUpperCase()).filter(Boolean));
      const hasKnown = ['ZOTHER_AMC', 'ZOTHER_FED', 'ZOTHER_SAM'].some((k) => mats.has(k));
      if (!hasKnown) {
        warnings.push('No ZOTHER_AMC / ZOTHER_FED / ZOTHER_SAM codes detected in top rows; check Material column.');
      }
    }

    if (missing.length === 0 && slotKey === 'cam') {
      const vendorIdx = findColIndex(normList, ['vendor name', 'vendor']);
      const hasAnyVendor = rows.some((r) => String(r[vendorIdx] || '').trim() !== '');
      if (!hasAnyVendor) warnings.push('Vendor Name column has no populated vendor entries.');
    }

    return {
      valid: missing.length === 0,
      detectedAs: detected,
      warnings
    };
  }

  function findColIndex(normHeaders, candidates) {
    for (const c of candidates) {
      const exact = normHeaders.findIndex((h) => h === c);
      if (exact !== -1) return exact;
    }
    for (const c of candidates) {
      const partial = normHeaders.findIndex((h) => h.includes(c));
      if (partial !== -1) return partial;
    }
    return -1;
  }

  /**
   * Read an ArrayBuffer or Uint8Array using SheetJS and extract normalized rows for a specific slot.
   * Does not depend on exact workbook tab names (reads sheet 1 by default unless multi-sheet combined file matches slot).
   */
  function parseUploadedWorkbook(buffer, fileName, slotKey) {
    const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
    if (!wb.SheetNames || !wb.SheetNames.length) {
      return {
        fileName,
        sheetName: '',
        headers: [],
        rows: [],
        metaRows: [],
        validation: { valid: false, detectedAs: null, warnings: ['Workbook has no sheets.'] }
      };
    }

    // Prefer first sheet; if workbook happens to contain exact SAP sheet tab, match it seamlessly
    let targetSheet = wb.SheetNames[0];
    if (wb.SheetNames.length > 1) {
      const aliasMap = {
        zsd_unit: ['zsd_unit', 'unit', 'unit master'],
        zsales: ['zsales', 'sales'],
        zsales_other_charges: ['zsales other charges', 'zsales_other_charges', 'other charges'],
        cam: ['cam', 'expenses']
      }[slotKey] || [];
      const found = wb.SheetNames.find((s) =>
        aliasMap.some((a) => normHeader(s) === a || normHeader(s).includes(a))
      );
      if (found) targetSheet = found;
    }

    const ws = wb.Sheets[targetSheet];
    const grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false });
    const { headerIdx } = detectHeaderRow(grid, slotKey);
    const metaRows = grid.slice(0, headerIdx);
    const rawHeaders = (grid[headerIdx] || []).map((h) => String(h == null ? '' : h).replace(/\r?\n/g, ' ').trim());
    const dataRows = grid.slice(headerIdx + 1).filter((r) => Array.isArray(r) && r.some((v) => String(v).trim() !== ''));

    const validation = validateSlotRows(slotKey, rawHeaders, dataRows);
    return {
      fileName,
      sheetName: targetSheet,
      headers: rawHeaders,
      rows: dataRows,
      metaRows,
      validation
    };
  }

  /**
   * Determine faucet count per apartment based on configuration (matching Excel workbook pattern)
   * unless explicitly present in ZSD_UNIT.
   */
  function inferFaucets(configStr, explicitVal) {
    const n = Number(explicitVal);
    if (Number.isFinite(n) && n > 0) return n;
    const cfg = String(configStr || '').toLowerCase();
    if (/3\.5|4\s*bhk|4\.5|duplex|penthouse/.test(cfg)) return 4;
    if (/3\s*bhk/.test(cfg) && !/imperio/.test(cfg)) return 3;
    return 2;
  }

  function extractUnitNumber(unitCode, explicitUnitNo) {
    if (explicitUnitNo != null && String(explicitUnitNo).trim() !== '') {
      return String(explicitUnitNo).trim();
    }
    const code = trimId(unitCode);
    if (!code) return '';
    // Match G401 / GX01 or trailing 3-4 chars
    const gMatch = code.match(/F(G[A-Z0-9]\d{2})$/i);
    if (gMatch) return gMatch[1].toUpperCase();
    return code.length >= 3 ? code.slice(-3) : code;
  }

  /**
   * Parse CAM expense sheet into normalized bills, BMC water split, Tower other, and NTA + Club House (Federation).
   */
  function parseCamSheet(parsedCam) {
    const normH = parsedCam.headers.map(normHeader);
    const idx = {
      srNo: findColIndex(normH, ['sr. no.', 'sr no', 'sr']),
      month: findColIndex(normH, ['month', 'date']),
      vendorCode: findColIndex(normH, ['vendor code']),
      gl: findColIndex(normH, ['gl']),
      wbs: findColIndex(normH, ['wbs']),
      vendor: findColIndex(normH, ['vendor name', 'vendor']),
      used: findColIndex(normH, ['used', 'description', 'particulars']),
      billNo: findColIndex(normH, ['bill no', 'invoice']),
      taxable: findColIndex(normH, ['taxable amount', 'taxable']),
      gst: findColIndex(normH, ['gst']),
      amount: findColIndex(normH, ['amount', 'gross amount']),
      commonOrTower: findColIndex(normH, ['common/ tower', 'common/tower', 'type']),
      tower: (() => {
        const specific = normH.findIndex((h) => !h.includes('common') && /^tower(\s*[- ]\s*[a-z0-9]+|\s+expense|\s+cost)?$/i.test(h));
        return specific !== -1 ? specific : normH.findIndex((h) => !h.includes('common') && h.includes('tower'));
      })(),
      nta: findColIndex(normH, ['nta']),
      clubHouse: findColIndex(normH, ['club house', 'clubhouse']),
      total: findColIndex(normH, ['total']),
      remarks: findColIndex(normH, ['remarks', 'status']),
      nature: findColIndex(normH, ['nature of work', 'nature'])
    };

    // Detect CAM Start Date from metaRows if present
    let detectedCamStart = '';
    for (const mr of parsedCam.metaRows || []) {
      const joined = mr.map((c) => String(c || '')).join(' ');
      const m = joined.match(/cam\s*start\s*date\s*[:\-]+\s*([0-9./-]+)/i);
      if (m) {
        detectedCamStart = parseDateValue(m[1]);
        break;
      }
    }

    const entries = [];
    let rawTowerTotal = 0;
    let rawWaterBmc = 0;
    let rawNtaTotal = 0;
    let rawClubTotal = 0;
    let totalTaxable = 0;
    let totalGst = 0;
    let totalGross = 0;

    for (const row of parsedCam.rows) {
      const vendor = idx.vendor !== -1 ? trimId(row[idx.vendor]) : '';
      const used = idx.used !== -1 ? trimId(row[idx.used]) : '';
      const srRaw = idx.srNo !== -1 ? trimId(row[idx.srNo]) : '';
      const taxable = idx.taxable !== -1 ? toNumber(row[idx.taxable]) : toNumber(row[idx.amount]);

      // Skip subtotal/total rows (no vendor name AND no used description, or explicitly says total)
      if (!vendor && !used) continue;
      if (/^(grand\s*)?total$/i.test(vendor) || /^(grand\s*)?total$/i.test(srRaw)) continue;

      const gst = idx.gst !== -1 ? toNumber(row[idx.gst]) : 0;
      const amount = idx.amount !== -1 ? toNumber(row[idx.amount]) : taxable + gst;
      const towerAmt = idx.tower !== -1 ? toNumber(row[idx.tower]) : 0;
      const ntaAmt = idx.nta !== -1 ? toNumber(row[idx.nta]) : 0;
      const clubAmt = idx.clubHouse !== -1 ? toNumber(row[idx.clubHouse]) : 0;
      const rowTotal = idx.total !== -1 && row[idx.total] !== '' ? toNumber(row[idx.total]) : (towerAmt + ntaAmt + clubAmt);

      const isBmcWater = /\bbmc\b/i.test(vendor) || /\bwater\s*charges?\b/i.test(used);

      rawTowerTotal += towerAmt;
      if (isBmcWater) rawWaterBmc += (towerAmt > 0 ? towerAmt : taxable);
      rawNtaTotal += ntaAmt;
      rawClubTotal += clubAmt;
      totalTaxable += taxable;
      totalGst += gst;
      totalGross += amount;

      entries.push({
        srNo: srRaw || String(entries.length + 1),
        month: idx.month !== -1 ? parseDateValue(row[idx.month]) : '',
        vendorCode: idx.vendorCode !== -1 ? trimId(row[idx.vendorCode]) : '',
        gl: idx.gl !== -1 ? trimId(row[idx.gl]) : '',
        wbs: idx.wbs !== -1 ? trimId(row[idx.wbs]) : '',
        vendorName: vendor,
        used: used || (idx.nature !== -1 ? trimId(row[idx.nature]) : ''),
        billNo: idx.billNo !== -1 ? trimId(row[idx.billNo]) : '',
        taxableAmount: taxable,
        gst,
        amount,
        commonOrTower: idx.commonOrTower !== -1 ? trimId(row[idx.commonOrTower]) : '',
        towerAmount: towerAmt,
        ntaAmount: ntaAmt,
        clubHouseAmount: clubAmt,
        totalAllocated: rowTotal,
        remarks: idx.remarks !== -1 ? trimId(row[idx.remarks]) : '',
        isBmcWater,
        categoryBucket: isBmcWater
          ? 'Adhoc Maint. · Water (BMC)'
          : (towerAmt > 0 && ntaAmt + clubAmt === 0
              ? 'Adhoc Maint. · Tower Other'
              : (towerAmt === 0 && ntaAmt + clubAmt > 0
                  ? 'Federation · NTA / Club'
                  : 'Split (Tower + Federation)'))
      });
    }

    // Reconcile exact workbook formula behavior:
    // Adhoc Water Expense (U6) = round(BMC total), Adhoc Other (V6) = round(Tower Total - BMC raw, 2),
    // Federation Water (W6) = 0, Federation Other (X6) = round(NTA + Club House)
    const adhocWaterTotal = Math.round(rawWaterBmc);
    const adhocOtherTotal = Number((rawTowerTotal - rawWaterBmc).toFixed(2));
    const fedWaterTotal = 0;
    const fedOtherTotal = Math.round(rawNtaTotal + rawClubTotal);

    return {
      detectedCamStart,
      entries,
      totals: {
        entryCount: entries.length,
        bmcCount: entries.filter((e) => e.isBmcWater).length,
        totalTaxable,
        totalGst,
        totalGross,
        rawTowerTotal,
        rawWaterBmc,
        rawNtaTotal,
        rawClubTotal,
        adhocWaterTotal,
        adhocOtherTotal,
        fedWaterTotal,
        fedOtherTotal,
        totalAdhocExpense: adhocWaterTotal + adhocOtherTotal,
        totalFedExpense: fedWaterTotal + fedOtherTotal,
        grandCamExpense: adhocWaterTotal + adhocOtherTotal + fedWaterTotal + fedOtherTotal
      }
    };
  }

  /**
   * Compute full settlement statement + summary + profit metrics for a single tower
   * from the 4 parsed SAP workbooks.
   */
  function computeTowerSettlement({ companyName, towerName, files, config = {} }) {
    const unitParsed = files.zsd_unit;
    const salesParsed = files.zsales;
    const otherParsed = files.zsales_other_charges;
    const camParsed = files.cam;

    if (!unitParsed || !salesParsed || !otherParsed || !camParsed) {
      throw new Error('All 4 SAP files (ZSD_UNIT, ZSALES, ZSALES_OTHER_CHARGES, CAM) are required.');
    }

    const camSummary = parseCamSheet(camParsed);

    const ocDate = config.ocDate || '2026-03-30';
    const camStartDate = config.camStartDate || camSummary.detectedCamStart || '2026-08-01';
    const cutOffDate = config.cutOffDate || '2026-10-31';
    const developerEntity = trimId(config.developerEntity) || 'Developer Unsold Inventory LLP';

    const startMs = new Date(`${camStartDate}T00:00:00Z`).getTime();
    const cutOffMs = new Date(`${cutOffDate}T00:00:00Z`).getTime();
    const baseCamMonths = Number.isFinite(startMs) && Number.isFinite(cutOffMs) && cutOffMs >= startMs
      ? Math.max(1, Math.round(((cutOffMs - startMs) / 86400000) / 30.4))
      : 3;

    // 1. Index ZSALES by Unit Code (Material) AND by Customer Ref
    const salesNorm = salesParsed.headers.map(normHeader);
    const sIdx = {
      material: findColIndex(salesNorm, ['material', 'unit code']),
      unitNo: findColIndex(salesNorm, ['unit no.', 'unit no']),
      customer: findColIndex(salesNorm, ['customer']),
      customerName: findColIndex(salesNorm, ['customer name', 'name']),
      bookingDt: findColIndex(salesNorm, ['booking dt.', 'booking date', 'booking dt']),
      possDate: findColIndex(salesNorm, ['poss. date', 'possession date', 'poss date'])
    };

    const salesByUnitCode = new Map();
    const salesByCustomer = new Map();
    for (const r of salesParsed.rows) {
      const unitCode = sIdx.material !== -1 ? trimId(r[sIdx.material]) : '';
      const custRef = sIdx.customer !== -1 ? trimId(r[sIdx.customer]) : '';
      const rec = {
        unitCode,
        unitNo: sIdx.unitNo !== -1 ? trimId(r[sIdx.unitNo]) : '',
        customerRef: custRef,
        customerName: sIdx.customerName !== -1 ? trimId(r[sIdx.customerName]) : '',
        bookingDate: sIdx.bookingDt !== -1 ? parseDateValue(r[sIdx.bookingDt]) : '',
        possessionDate: sIdx.possDate !== -1 ? parseDateValue(r[sIdx.possDate]) : ''
      };
      if (unitCode && !salesByUnitCode.has(unitCode)) salesByUnitCode.set(unitCode, rec);
      if (custRef && !salesByCustomer.has(custRef)) salesByCustomer.set(custRef, rec);
    }

    // 2. Aggregate ZSALES_OTHER_CHARGES by Customer Ref + Material (ZOTHER_AMC, ZOTHER_FED, ZOTHER_SAM)
    const ocNorm = otherParsed.headers.map(normHeader);
    const oIdx = {
      material: findColIndex(ocNorm, ['material']),
      customer: findColIndex(ocNorm, ['customer']),
      amount: findColIndex(ocNorm, ['agreement value', 'amount', 'value'])
    };

    const chargesByCustomer = new Map();
    for (const r of otherParsed.rows) {
      const custRef = oIdx.customer !== -1 ? trimId(r[oIdx.customer]) : '';
      const mat = oIdx.material !== -1 ? trimId(r[oIdx.material]).toUpperCase() : '';
      const val = oIdx.amount !== -1 ? toNumber(r[oIdx.amount]) : 0;
      if (!custRef) continue;
      if (!chargesByCustomer.has(custRef)) {
        chargesByCustomer.set(custRef, { amc: 0, fed: 0, sam: 0 });
      }
      const bucket = chargesByCustomer.get(custRef);
      if (mat.includes('AMC')) bucket.amc += val;
      else if (mat.includes('FED')) bucket.fed += val;
      else if (mat.includes('SAM')) bucket.sam += val;
    }

    // 3. Build base unit rows from ZSD_UNIT
    const uNorm = unitParsed.headers.map(normHeader);
    const uIdx = {
      building: findColIndex(uNorm, ['building']),
      floor: findColIndex(uNorm, ['floor']),
      unitCode: findColIndex(uNorm, ['unit code', 'unit']),
      unitDesc: findColIndex(uNorm, ['unit']),
      status: findColIndex(uNorm, ['status']),
      unitType: findColIndex(uNorm, ['unit type 1', 'unit type', 'configuration']),
      carpet: findColIndex(uNorm, ['carpet area']),
      otherArea: findColIndex(uNorm, ['other usable area', 'other area']),
      saleable: findColIndex(uNorm, ['saleable area']),
      faucets: findColIndex(uNorm, ['number of faucets', 'faucets'])
    };

    const rawUnits = [];
    let totalCarpet = 0;
    let totalOtherArea = 0;
    let totalFaucets = 0;
    let possessionCount = 0;
    let soldNotPossessedCount = 0;
    let availableCount = 0;

    for (const r of unitParsed.rows) {
      const unitCode = uIdx.unitCode !== -1 ? trimId(r[uIdx.unitCode]) : '';
      if (!unitCode) continue;

      const status = uIdx.status !== -1 ? trimId(r[uIdx.status]) : '';
      const configStr = uIdx.unitType !== -1 ? trimId(r[uIdx.unitType]) : '';
      const floor = uIdx.floor !== -1 ? trimId(r[uIdx.floor]) : '';
      const carpetArea = uIdx.carpet !== -1 ? toNumber(r[uIdx.carpet]) : 0;
      const otherArea = uIdx.otherArea !== -1 ? toNumber(r[uIdx.otherArea]) : 0;
      const faucets = inferFaucets(configStr, uIdx.faucets !== -1 ? r[uIdx.faucets] : null);

      const saleByCode = salesByUnitCode.get(unitCode);
      const custRef = saleByCode ? saleByCode.customerRef : '';
      const saleByCust = custRef ? salesByCustomer.get(custRef) : null;
      const resolvedCustName = (saleByCust && saleByCust.customerName) || developerEntity;
      const isDeveloperUnit = !custRef || resolvedCustName.toLowerCase() === developerEntity.toLowerCase();

      const ch = custRef ? (chargesByCustomer.get(custRef) || { amc: 0, fed: 0, sam: 0 }) : { amc: 0, fed: 0, sam: 0 };

      if (/possession/i.test(status)) possessionCount++;
      else if (/available|unsold|vacant/i.test(status)) availableCount++;
      else soldNotPossessedCount++;

      totalCarpet += carpetArea;
      totalOtherArea += otherArea;
      totalFaucets += faucets;

      rawUnits.push({
        serial: rawUnits.length + 1,
        unitCode,
        unitNo: extractUnitNumber(unitCode, saleByCode ? saleByCode.unitNo : ''),
        customerRef: custRef,
        status,
        customerName: resolvedCustName,
        isDeveloperUnit,
        carpetArea,
        otherArea,
        totalUnitArea: carpetArea + otherArea,
        unitConfig: configStr,
        floor,
        ocDate,
        camStartDate,
        possessionDate: saleByCust ? saleByCust.possessionDate : '',
        bookingDate: saleByCust ? saleByCust.bookingDate : '',
        faucets,
        camMonths: baseCamMonths,
        collectedAdhoc: ch.amc,
        collectedFed: ch.fed,
        collectedSam: ch.sam
      });
    }

    const totalCombinedArea = totalCarpet + totalOtherArea;
    const { adhocWaterTotal, adhocOtherTotal, fedWaterTotal, fedOtherTotal } = camSummary.totals;

    // 4. Allocate costs & calculate unit-level profits
    const agg = {
      totalUnits: rawUnits.length,
      possessionGiven: possessionCount,
      soldNotPossessed: soldNotPossessedCount,
      availableUnits: availableCount,
      collectedUnits: 0,
      totalCarpet,
      totalOtherArea,
      totalCombinedArea,
      totalFaucets,
      collectedAdhoc: 0,
      collectedFed: 0,
      collectedSam: 0,
      totalCollectedAll: 0,
      adhocWater: 0,
      adhocOther: 0,
      fedWater: 0,
      fedOther: 0,
      totalCostAllocated: 0,
      customerShare: 0,
      developerContribution: 0,
      adhocProfit: 0,
      fedProfit: 0,
      samProfit: 0,
      combinedProfit: 0,
      balanceAmc: 0
    };

    const rows = rawUnits.map((u) => {
      const adhocWater = totalFaucets > 0 ? (adhocWaterTotal / totalFaucets) * u.faucets : 0;
      const adhocOther = totalCombinedArea > 0 ? (adhocOtherTotal / totalCombinedArea) * u.totalUnitArea : 0;
      const fedWater = totalFaucets > 0 ? (fedWaterTotal / totalFaucets) * u.faucets : 0;
      const fedOther = totalCombinedArea > 0 ? (fedOtherTotal / totalCombinedArea) * u.totalUnitArea : 0;
      const totalCostAllocated = adhocWater + adhocOther + fedWater + fedOther;

      const customerShare = u.isDeveloperUnit
        ? 0
        : (baseCamMonths > 0 ? (totalCostAllocated / baseCamMonths) * u.camMonths : totalCostAllocated);
      const developerContribution = totalCostAllocated - customerShare;

      const totalCollectedUnit = u.collectedAdhoc + u.collectedFed + u.collectedSam;
      const adhocProfit = u.collectedAdhoc - (adhocWater + adhocOther);
      const fedProfit = u.collectedFed - (fedWater + fedOther);
      const samProfit = u.collectedSam;
      const combinedProfit = adhocProfit + fedProfit + samProfit;
      const balanceAmc = (u.collectedAdhoc + u.collectedFed) - customerShare;

      if (u.collectedAdhoc > 0 || u.collectedFed > 0) agg.collectedUnits++;
      agg.collectedAdhoc += u.collectedAdhoc;
      agg.collectedFed += u.collectedFed;
      agg.collectedSam += u.collectedSam;
      agg.totalCollectedAll += totalCollectedUnit;
      agg.adhocWater += adhocWater;
      agg.adhocOther += adhocOther;
      agg.fedWater += fedWater;
      agg.fedOther += fedOther;
      agg.totalCostAllocated += totalCostAllocated;
      agg.customerShare += customerShare;
      agg.developerContribution += developerContribution;
      agg.adhocProfit += adhocProfit;
      agg.fedProfit += fedProfit;
      agg.samProfit += samProfit;
      agg.combinedProfit += combinedProfit;
      agg.balanceAmc += balanceAmc;

      return {
        ...u,
        adhocWater,
        adhocOther,
        fedWater,
        fedOther,
        totalCostAllocated,
        customerShare,
        developerContribution,
        adhocProfit,
        fedProfit,
        samProfit,
        combinedProfit,
        balanceAmc
      };
    });

    const profitMarginPct = agg.totalCollectedAll > 0
      ? (agg.combinedProfit / agg.totalCollectedAll) * 100
      : 0;

    return {
      id: `${companyName}::${towerName}`,
      companyName,
      towerName,
      updatedAt: new Date().toISOString(),
      includedInMaster: true,
      config: {
        ocDate,
        camStartDate,
        cutOffDate,
        baseCamMonths,
        developerEntity
      },
      fileNames: {
        zsd_unit: unitParsed.fileName,
        zsales: salesParsed.fileName,
        zsales_other_charges: otherParsed.fileName,
        cam: camParsed.fileName
      },
      camSummary,
      aggregates: {
        ...agg,
        totalAdhocExpense: agg.adhocWater + agg.adhocOther,
        totalFedExpense: agg.fedWater + agg.fedOther,
        profitMarginPct
      },
      rows
    };
  }

  /**
   * Consolidate multiple computed tower settlements into one Master Dashboard table
   * stacked Company -> Tower one under another, plus company subtotals & grand totals.
   */
  function buildMasterDashboard(towers) {
    const activeTowers = (towers || []).filter((t) => t && t.includedInMaster !== false);
    const sorted = [...activeTowers].sort((a, b) =>
      a.companyName.localeCompare(b.companyName) || a.towerName.localeCompare(b.towerName)
    );

    const grand = {
      companyCount: new Set(sorted.map((t) => t.companyName)).size,
      towerCount: sorted.length,
      totalUnits: 0,
      possessionGiven: 0,
      soldNotPossessed: 0,
      availableUnits: 0,
      totalArea: 0,
      collectedAdhoc: 0,
      collectedFed: 0,
      collectedSam: 0,
      totalCollectedAll: 0,
      adhocWater: 0,
      adhocOther: 0,
      totalAdhocExpense: 0,
      fedExpense: 0,
      totalCamExpense: 0,
      customerShare: 0,
      developerContribution: 0,
      adhocProfit: 0,
      fedProfit: 0,
      samProfit: 0,
      combinedProfit: 0,
      balanceAmc: 0
    };

    const companyMap = new Map();

    const towerRows = sorted.map((t) => {
      const a = t.aggregates;
      const row = {
        id: t.id,
        companyName: t.companyName,
        towerName: t.towerName,
        totalUnits: a.totalUnits,
        possessionGiven: a.possessionGiven,
        soldNotPossessed: a.soldNotPossessed,
        availableUnits: a.availableUnits,
        totalArea: a.totalCombinedArea,
        collectedAdhoc: a.collectedAdhoc,
        collectedFed: a.collectedFed,
        collectedSam: a.collectedSam,
        totalCollectedAll: a.totalCollectedAll,
        adhocWater: a.adhocWater,
        adhocOther: a.adhocOther,
        totalAdhocExpense: a.totalAdhocExpense,
        fedExpense: a.totalFedExpense,
        totalCamExpense: a.totalCostAllocated,
        customerShare: a.customerShare,
        developerContribution: a.developerContribution,
        adhocProfit: a.adhocProfit,
        fedProfit: a.fedProfit,
        samProfit: a.samProfit,
        combinedProfit: a.combinedProfit,
        profitMarginPct: a.profitMarginPct,
        balanceAmc: a.balanceAmc
      };

      grand.totalUnits += row.totalUnits;
      grand.possessionGiven += row.possessionGiven;
      grand.soldNotPossessed += row.soldNotPossessed;
      grand.availableUnits += row.availableUnits;
      grand.totalArea += row.totalArea;
      grand.collectedAdhoc += row.collectedAdhoc;
      grand.collectedFed += row.collectedFed;
      grand.collectedSam += row.collectedSam;
      grand.totalCollectedAll += row.totalCollectedAll;
      grand.adhocWater += row.adhocWater;
      grand.adhocOther += row.adhocOther;
      grand.totalAdhocExpense += row.totalAdhocExpense;
      grand.fedExpense += row.fedExpense;
      grand.totalCamExpense += row.totalCamExpense;
      grand.customerShare += row.customerShare;
      grand.developerContribution += row.developerContribution;
      grand.adhocProfit += row.adhocProfit;
      grand.fedProfit += row.fedProfit;
      grand.samProfit += row.samProfit;
      grand.combinedProfit += row.combinedProfit;
      grand.balanceAmc += row.balanceAmc;

      if (!companyMap.has(t.companyName)) {
        companyMap.set(t.companyName, {
          companyName: t.companyName,
          towerCount: 0,
          totalUnits: 0,
          totalArea: 0,
          totalCollectedAll: 0,
          totalCamExpense: 0,
          adhocProfit: 0,
          fedProfit: 0,
          samProfit: 0,
          combinedProfit: 0,
          developerContribution: 0
        });
      }
      const cAgg = companyMap.get(t.companyName);
      cAgg.towerCount += 1;
      cAgg.totalUnits += row.totalUnits;
      cAgg.totalArea += row.totalArea;
      cAgg.totalCollectedAll += row.totalCollectedAll;
      cAgg.totalCamExpense += row.totalCamExpense;
      cAgg.adhocProfit += row.adhocProfit;
      cAgg.fedProfit += row.fedProfit;
      cAgg.samProfit += row.samProfit;
      cAgg.combinedProfit += row.combinedProfit;
      cAgg.developerContribution += row.developerContribution;

      return row;
    });

    grand.profitMarginPct = grand.totalCollectedAll > 0
      ? (grand.combinedProfit / grand.totalCollectedAll) * 100
      : 0;

    return {
      rows: towerRows,
      companySubtotals: Array.from(companyMap.values()),
      grand
    };
  }

  return {
    SLOT_META,
    parseUploadedWorkbook,
    parseCamSheet,
    computeTowerSettlement,
    buildMasterDashboard
  };
});
