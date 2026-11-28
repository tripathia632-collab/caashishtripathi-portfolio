/**
 * Anonymized Multi-Company & Multi-Tower SAP Export Generator
 * Generates realistic synthetic 4-file SAP datasets (ZSD_UNIT, ZSALES,
 * ZSALES_OTHER_CHARGES, CAM) across 5 fictional engineering & realty
 * group subsidiaries and multiple towers, with zero real client data.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../vendor/xlsx.full.min.js'), require('./settlement-engine.js'));
  } else {
    root.SapSampleData = factory(root.XLSX, root.SettlementEngine);
  }
})(typeof self !== 'undefined' ? self : this, function (XLSX, Engine) {
  'use strict';

  const COMPANIES = [
    {
      name: 'Meridian Urban Realty Ltd.',
      projectCode: 'MU01',
      projectName: 'SKYLINE CREST',
      developerEntity: 'Meridian Promoters LLP',
      towers: ['Tower A', 'Tower B', 'Tower C']
    },
    {
      name: 'Crestline Infra Spaces Ltd.',
      projectCode: 'CI02',
      projectName: 'EMERALD HEIGHTS',
      developerEntity: 'Crestline Developers LLP',
      towers: ['Tower A', 'Tower B', 'Tower C']
    },
    {
      name: 'Horizon Tech Parks Ltd.',
      projectCode: 'HT03',
      projectName: 'HORIZON ARCADIA',
      developerEntity: 'Horizon Spaces Pvt. Ltd.',
      towers: ['Tower A', 'Tower B']
    },
    {
      name: 'Vanguard Metro Habitats Pvt. Ltd.',
      projectCode: 'VM04',
      projectName: 'VANGUARD SQUARE',
      developerEntity: 'Vanguard Buildcon LLP',
      towers: ['Tower A', 'Tower B']
    },
    {
      name: 'Pinnacle Coastal Estates Ltd.',
      projectCode: 'PC05',
      projectName: 'PINNACLE BAYSIDE',
      developerEntity: 'Pinnacle Holdings LLP',
      towers: ['Tower A', 'Tower B']
    }
  ];

  const FIRST_NAMES = [
    'Aarav', 'Rohan', 'Priya', 'Sneha', 'Vikram', 'Neha', 'Siddharth', 'Ananya',
    'Karan', 'Meera', 'Aditya', 'Pooja', 'Nikhil', 'Kavita', 'Rahul', 'Divya',
    'Manish', 'Swati', 'Arjun', 'Shruti', 'Deepak', 'Rashmi', 'Prashant', 'Sunita',
    'Gaurav', 'Nandini', 'Harsh', 'Komal', 'Varun', 'Pallavi', 'Sandeep', 'Ritu'
  ];

  const LAST_NAMES = [
    'Deshmukh', 'Kulkarni', 'Sharma', 'Patel', 'Nair', 'Menon', 'Iyer', 'Mehta',
    'Joshi', 'Verma', 'Bhatia', 'Agarwal', 'Kapoor', 'Rao', 'Gupta', 'Chaudhary',
    'Malhotra', 'Sawant', 'Bansal', 'Saxena', 'Desai', 'Shetty', 'Chavan', 'Jain'
  ];

  const UNIT_TEMPLATES = [
    { cfg: '3BHK Supreme', carpet: 1032.4, other: 44.5, saleable: 1680, amc: 98500, fed: 98500, sam: 600 },
    { cfg: '2BHK Premiere', carpet: 752.8, other: 0, saleable: 1160, amc: 68200, fed: 68200, sam: 600 },
    { cfg: '3BHK Grandio', carpet: 978.6, other: 31.5, saleable: 1550, amc: 91200, fed: 91200, sam: 600 },
    { cfg: '3BHK Imperio', carpet: 876.2, other: 30.0, saleable: 1395, amc: 82100, fed: 82100, sam: 600 },
    { cfg: '2BHK Classic', carpet: 612.4, other: 0, saleable: 955, amc: 55900, fed: 55900, sam: 600 },
    { cfg: '3.5 BHK Royale', carpet: 1268.0, other: 40.2, saleable: 2010, amc: 118400, fed: 118400, sam: 600 }
  ];

  // Simple deterministic PRNG so every Company+Tower produces distinct yet repeatable SAP sheets
  function seededRandom(seedStr) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seedStr.length; i++) {
      h ^= seedStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return function () {
      h += 0x6D2B79F5;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function ordinalFloor(n) {
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th Floor`;
    const last = n % 10;
    if (last === 1) return `${n}st Floor`;
    if (last === 2) return `${n}nd Floor`;
    if (last === 3) return `${n}rd Floor`;
    return `${n}th Floor`;
  }

  function formatDateYmd(year, month1To12, day) {
    return `${year}-${String(month1To12).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  /**
   * Generate 4 raw SAP table matrices (headers + rows) for a specific Company & Tower.
   */
  function generateSapTables(companyName, towerName) {
    const comp = COMPANIES.find((c) => c.name === companyName) || {
      name: companyName,
      projectCode: companyName.slice(0, 2).toUpperCase() + '09',
      projectName: companyName.split(' ')[0].toUpperCase(),
      developerEntity: `${companyName.split(' ')[0]} Promoters LLP`
    };
    const towerIdx = Math.max(1, (comp.towers ? comp.towers.indexOf(towerName) + 1 : 1));
    const towerNum = String(towerIdx).padStart(2, '0');
    const rand = seededRandom(`${comp.name}::${towerName}`);

    const floors = 8 + Math.floor(rand() * 5); // 8 to 12 floors x 6 units = 48 to 72 units per tower
    const custBase = 610000 + Math.floor(rand() * 40000);
    let custSeq = 1;

    const unitHeaders = [
      'Building', 'Project Code', 'Floor', 'Unit Code', 'Unit',
      'Status', 'Unit Type 1', 'Carpet Area', 'Other Usable Area', 'Saleable Area'
    ];
    const unitRows = [];

    const salesHeaders = [
      'SOrg.', 'Tower', 'Tow.', 'Unit No.', 'Material',
      'Customer', 'Customer Name', 'Booking Dt.', 'Poss. Date'
    ];
    const salesRows = [];

    const otherHeaders = [
      'SOrg.', 'Tow.', 'Material', 'Customer', 'Customer Name',
      'Booking Dt.', 'Poss. Date', 'Agreement Value'
    ];
    const otherRows = [];

    for (let fl = 1; fl <= floors; fl++) {
      const floorLabel = ordinalFloor(fl);
      for (let u = 1; u <= 6; u++) {
        const tpl = UNIT_TEMPLATES[(u - 1) % UNIT_TEMPLATES.length];
        const flatNo = `${String(fl).padStart(2, '0')}0${u}`;
        const unitCode = `${comp.projectCode.slice(0, 2)}T${towerNum}F${flatNo}`;
        const unitDesc = `${comp.projectName} T${towerNum} FLAT ${flatNo}`;
        const areaAdj = Number(((rand() - 0.5) * 14).toFixed(2));
        const carpet = Number((tpl.carpet + areaAdj).toFixed(2));
        const otherArea = tpl.other;

        // Status distribution: ~84% Possession Given, ~14% Sold (Unsold/Dev fallback if not handed over), ~2% Available
        const roll = rand();
        let status = 'Possession Given';
        let hasCustomer = true;
        if (fl === floors && u === 6) {
          status = 'Available';
          hasCustomer = false;
        } else if (roll > 0.87) {
          status = 'Sold';
          hasCustomer = false; // Developer bears cost until handover
        }

        unitRows.push([
          `Tower ${towerIdx}`,
          comp.projectCode,
          floorLabel,
          unitCode,
          unitDesc,
          status,
          tpl.cfg,
          carpet,
          otherArea,
          tpl.saleable
        ]);

        if (hasCustomer) {
          const custId = String(custBase + custSeq++);
          const fn = FIRST_NAMES[Math.floor(rand() * FIRST_NAMES.length)];
          const ln = LAST_NAMES[Math.floor(rand() * LAST_NAMES.length)];
          const custName = `${fn} ${ln}`;
          const bkYear = 2021 + Math.floor(rand() * 4);
          const bkMon = 1 + Math.floor(rand() * 12);
          const bkDay = 1 + Math.floor(rand() * 27);
          const posMon = 5 + Math.floor(rand() * 5);
          const posDay = 1 + Math.floor(rand() * 27);
          const bookingDt = formatDateYmd(bkYear, bkMon, bkDay);
          const possDt = formatDateYmd(2026, posMon, posDay);

          salesRows.push([
            comp.projectCode,
            `T${towerNum}`,
            `MN${towerNum}`,
            flatNo,
            unitCode,
            custId,
            custName,
            bookingDt,
            possDt
          ]);

          const feeScale = 0.96 + rand() * 0.1;
          const amcVal = Math.round(tpl.amc * feeScale);
          const fedVal = Math.round(tpl.fed * feeScale);

          otherRows.push([comp.projectCode, `MN${towerNum}`, 'ZOTHER_AMC', custId, custName, bookingDt, possDt, amcVal]);
          otherRows.push([comp.projectCode, `MN${towerNum}`, 'ZOTHER_SAM', custId, custName, bookingDt, possDt, tpl.sam]);
          otherRows.push([comp.projectCode, `MN${towerNum}`, 'ZOTHER_FED', custId, custName, bookingDt, possDt, fedVal]);
        }
      }
    }

    // CAM Export (Banner rows + Headers + Line items incl. 2 BMC Water rows)
    const scaleFactor = (unitRows.length / 538) * (0.9 + rand() * 0.25);
    const camBanner = [
      ['', `Location:- ${comp.projectName} (${towerName})`],
      ['', 'CAM Start Date :- 01.08.2026'],
      []
    ];
    const camHeaders = [
      'Sr. No.', 'Month', 'Vendor Code', 'GL', 'WBS', 'Vendor Name', 'Used ',
      'Bill no', 'Taxable Amount', 'GST', 'Amount', 'Common/ Tower',
      towerName, 'NTA', 'Club House', 'Total', 'Remarks', 'Diff.', 'Nature of Work'
    ];

    const camBills = [
      {
        dt: '2026-08-26', vc: '7001101', gl: '4680A/4680B', wbs: `MN/T${towerNum}-R01`,
        vendor: 'Sterling Facility Services Pvt. Ltd.', used: `Manpower - ${towerName}`,
        bill: `SFS-${towerNum}-081`, tax: Math.round(1420000 * scaleFactor), gstPct: 0.18,
        bucket: 'Tower', tPct: 1, ntaPct: 0, chPct: 0, rem: 'Actual'
      },
      {
        dt: '2026-08-26', vc: '7001101', gl: '4680A/4680B', wbs: `MN/T${towerNum}-R01`,
        vendor: 'Sterling Facility Services Pvt. Ltd.', used: 'Manpower - NTA Common',
        bill: `SFS-${towerNum}-082`, tax: Math.round(725000 * scaleFactor), gstPct: 0.18,
        bucket: 'Common', tPct: 0, ntaPct: 1, chPct: 0, rem: 'Actual'
      },
      {
        dt: '2026-08-26', vc: '7001101', gl: '4680A/4680B', wbs: `MN/T${towerNum}-R02`,
        vendor: 'Sterling Facility Services Pvt. Ltd.', used: 'Manpower - Club House',
        bill: `SFS-${towerNum}-083`, tax: Math.round(410000 * scaleFactor), gstPct: 0.18,
        bucket: 'Common', tPct: 0, ntaPct: 0, chPct: 1, rem: 'Actual'
      },
      {
        dt: '2026-09-26', vc: '1000009', gl: '4680H', wbs: `MN/T${towerNum}-R08`,
        vendor: 'BMC', used: 'Water charges-Tower (Aug-Sep 2026)',
        bill: `BMC-T${towerNum}-7319`, tax: Math.round(41500 * scaleFactor), gstPct: 0,
        bucket: 'Tower', tPct: 1, ntaPct: 0, chPct: 0, rem: 'Actual'
      },
      {
        dt: '2026-09-26', vc: '1000009', gl: '4680H', wbs: `MN/T${towerNum}-R08`,
        vendor: 'BMC', used: 'Water charges-Clubhouse (Aug-Sep 2026)',
        bill: `BMC-C${towerNum}-8273`, tax: Math.round(31200 * scaleFactor), gstPct: 0,
        bucket: 'Common', tPct: 1, ntaPct: 0, chPct: 0, rem: 'Actual'
      },
      {
        dt: '2026-09-26', vc: '1003723', gl: '4680H', wbs: `MN/T${towerNum}-R08`,
        vendor: 'Metro Power Distribution Ltd.', used: 'Electricity charges - Sep 2026',
        bill: `MPD-${towerNum}-09`, tax: Math.round(2680000 * scaleFactor), gstPct: 0,
        bucket: 'Common/Tower', tPct: 0.19, ntaPct: 0.81, chPct: 0, rem: 'Actual'
      },
      {
        dt: '2026-09-26', vc: '1004985', gl: '4680B', wbs: `MN/T${towerNum}-R02`,
        vendor: 'Vertex MEP & Safety Engineers', used: `Fire & HSE Equipments - ${towerName}`,
        bill: `VME-${towerNum}-070`, tax: Math.round(108000 * scaleFactor), gstPct: 0.18,
        bucket: 'Tower', tPct: 1, ntaPct: 0, chPct: 0, rem: 'Actual'
      },
      {
        dt: '2026-10-26', vc: '7001101', gl: '4680A/4680B', wbs: `MN/T${towerNum}-R01`,
        vendor: 'Sterling Facility Services Pvt. Ltd.', used: `Manpower - ${towerName}`,
        bill: '', tax: Math.round(1485000 * scaleFactor), gstPct: 0.18,
        bucket: 'Tower', tPct: 1, ntaPct: 0, chPct: 0, rem: 'Provision'
      },
      {
        dt: '2026-10-26', vc: '7001101', gl: '4680A/4680B', wbs: `MN/T${towerNum}-R01`,
        vendor: 'Sterling Facility Services Pvt. Ltd.', used: 'Manpower - NTA Common',
        bill: '', tax: Math.round(668000 * scaleFactor), gstPct: 0.18,
        bucket: 'Common', tPct: 0, ntaPct: 1, chPct: 0, rem: 'Provision'
      },
      {
        dt: '2026-10-26', vc: '1003723', gl: '4680H', wbs: `MN/T${towerNum}-R08`,
        vendor: 'Metro Power Distribution Ltd.', used: 'Electricity charges - Oct 2026',
        bill: `MPD-${towerNum}-10`, tax: Math.round(2590000 * scaleFactor), gstPct: 0,
        bucket: 'Common/Tower', tPct: 0.18, ntaPct: 0.82, chPct: 0, rem: 'Actual'
      },
      {
        dt: '2026-10-26', vc: '1007920', gl: '4680G', wbs: `MN/T${towerNum}-R07`,
        vendor: 'Aura Community Events', used: 'Festive & Society Safety Drive',
        bill: `ACE-${towerNum}-027`, tax: Math.round(135000 * scaleFactor), gstPct: 0.18,
        bucket: 'Common', tPct: 0, ntaPct: 1, chPct: 0, rem: 'Actual'
      }
    ];

    const camRows = camBills.map((b, i) => {
      const gst = Math.round(b.tax * b.gstPct);
      const amt = b.tax + gst;
      const tAmt = Math.round(b.tax * b.tPct);
      const nAmt = Math.round(b.tax * b.ntaPct);
      const cAmt = b.tax - tAmt - nAmt;
      return [
        i + 1, b.dt, b.vc, b.gl, b.wbs, b.vendor, b.used, b.bill,
        b.tax, gst, amt, b.bucket, tAmt, nAmt, cAmt, tAmt + nAmt + cAmt,
        b.rem, 0, b.used
      ];
    });

    return {
      company: comp,
      towerName,
      zsd_unit: { headers: unitHeaders, rows: unitRows },
      zsales: { headers: salesHeaders, rows: salesRows },
      zsales_other_charges: { headers: otherHeaders, rows: otherRows },
      cam: { banner: camBanner, headers: camHeaders, rows: camRows }
    };
  }

  function makeWorkbookBuffer(aoa) {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  }

  /**
   * Build 4 parsed SAP payloads in memory for one Company + Tower (for 1-click Demo Portfolio).
   */
  function buildParsedSampleTower(companyName, towerName) {
    const raw = generateSapTables(companyName, towerName);
    const safeComp = companyName.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
    const safeTower = towerName.replace(/[^a-z0-9]+/gi, '_');

    const unitBuf = makeWorkbookBuffer([raw.zsd_unit.headers, ...raw.zsd_unit.rows]);
    const salesBuf = makeWorkbookBuffer([raw.zsales.headers, ...raw.zsales.rows]);
    const otherBuf = makeWorkbookBuffer([raw.zsales_other_charges.headers, ...raw.zsales_other_charges.rows]);
    const camAoa = [...raw.cam.banner, raw.cam.headers, ...raw.cam.rows];
    const camBuf = makeWorkbookBuffer(camAoa);

    return {
      company: raw.company,
      files: {
        zsd_unit: Engine.parseUploadedWorkbook(unitBuf, `ZSD_UNIT_${safeComp}_${safeTower}.xlsx`, 'zsd_unit'),
        zsales: Engine.parseUploadedWorkbook(salesBuf, `ZSALES_${safeComp}_${safeTower}.xlsx`, 'zsales'),
        zsales_other_charges: Engine.parseUploadedWorkbook(otherBuf, `ZSALES_OTHER_CHARGES_${safeComp}_${safeTower}.xlsx`, 'zsales_other_charges'),
        cam: Engine.parseUploadedWorkbook(camBuf, `CAM_${safeComp}_${safeTower}.xlsx`, 'cam')
      }
    };
  }

  /**
   * Trigger download of a single SAP dummy Excel file for manual upload testing.
   */
  function downloadDummySapFile(companyName, towerName, slotKey) {
    const raw = generateSapTables(companyName, towerName);
    const safeComp = companyName.split(' ')[0].replace(/[^a-z0-9]/gi, '');
    const safeTower = towerName.replace(/[^a-z0-9]+/gi, '');
    let aoa;
    let fileName;
    if (slotKey === 'zsd_unit') {
      aoa = [raw.zsd_unit.headers, ...raw.zsd_unit.rows];
      fileName = `ZSD_UNIT_${safeComp}_${safeTower}.xlsx`;
    } else if (slotKey === 'zsales') {
      aoa = [raw.zsales.headers, ...raw.zsales.rows];
      fileName = `ZSALES_${safeComp}_${safeTower}.xlsx`;
    } else if (slotKey === 'zsales_other_charges') {
      aoa = [raw.zsales_other_charges.headers, ...raw.zsales_other_charges.rows];
      fileName = `ZSALES_OTHER_CHARGES_${safeComp}_${safeTower}.xlsx`;
    } else {
      aoa = [...raw.cam.banner, raw.cam.headers, ...raw.cam.rows];
      fileName = `CAM_${safeComp}_${safeTower}.xlsx`;
    }
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, fileName);
    return fileName;
  }

  return {
    COMPANIES,
    generateSapTables,
    buildParsedSampleTower,
    downloadDummySapFile
  };
});
