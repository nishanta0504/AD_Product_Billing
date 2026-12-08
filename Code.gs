/******************************************************************************
 *  AKAI DISTRIBUTORS — DEALER BILLING  ·  Google Apps Script backend
 *  Paste this whole file into Extensions → Apps Script of a NEW Google Sheet.
 *  Then run  setup  once  (or use the ⚡ AKAI Billing menu → Setup).
 ******************************************************************************/

const CFG = {
  TZ: 'Asia/Kolkata',
  DEALER_FOLDER: 'AKAI Dealer Sheets',     // Drive folder for every dealer's personal sheet
  SHARE_DEALER_SHEETS: true,               // dealer sheet = "anyone with the link can VIEW" (so dealers can open it from the app)
  RECENT_ID_CHECK: 4000,                   // how many recent bills are checked for duplicates

  /* ---------------- PRODUCT DATA (what a scanned code looks up) ----------------
     Matches your headings:   A = EAN / UID (scanned)   B = Variant   C = Qty   D = MRP (UCP)   E = stock ucp   F = Brand
     Column numbers: A=1, B=2, C=3 …   Use 0 for "not used".
     SHEET_ID: leave '' to use the PRODUCTS tab of THIS sheet, or paste the ID of another Google Sheet
               (the long part of its link between /d/ and /edit) to read your existing product data directly. */
  PRODUCTS: {
    SHEET_ID: '',
    TAB: 'PRODUCTS',
    FIRST_ROW: 2,          // first data row (1 if your data has no header row)
    COL_CODE: 1,           // A  EAN / UID   → the code that is scanned
    COL_NAME: 2,           // B  Variant     → shown on the bill
    COL_VARIANT: 0,        // (extra detail line, not used)
    COL_MRP: 4,            // D  MRP (UCP)   → price on the bill
    COL_MRP_2: 0,          // (backup price column, not used — "stock ucp" is NOT used as MRP)
    COL_TYPE: 0,           // not used → Product / Spare comes from the scan button the dealer used
    COL_BRAND: 6,          // F  Brand       → shown on the bill
    COL_ACTIVE: 0          // optional column with Yes/No to hide items (0 = all items active)
  }
};

const SH = { DASH: 'DASHBOARD', BILLS: 'BILLS', ITEMS: 'BILL ITEMS', DEALERS: 'DEALERS', PRODUCTS: 'PRODUCTS' };

// BILLS  : A Received | B Bill Date | C Time | D Dealer Code | E Dealer Name | F Dealer Phone | G Bill No | H Customer | I Cust Phone
//          J Qty | K Items | L Variant | M Serial/Part | N MRP | O Discount | P Net | Q Disc Info | R E-Bill | S Bill ID
const BILL_HEAD = ['Received At', 'Bill Date', 'Bill Time', 'Dealer Code', 'Dealer Name', 'Dealer Phone', 'Bill No', 'Customer Name', 'Customer Phone',
  'Qty', 'Variant', 'Brand', 'EAN / UID', 'MRP Total', 'Discount', 'Net Amount', 'Discount Info', 'E-Bill', 'Bill ID'];
// BILL ITEMS: A Date | B Bill No | C Dealer Code | D Dealer | E Customer | F Cust Phone | G Type | H Code | I Item | J Variant | K Serial | L Qty | M MRP | N Disc | O Amount
const ITEM_HEAD = ['Bill Date', 'Bill No', 'Dealer Code', 'Dealer Name', 'Customer Name', 'Customer Phone', 'Type', 'EAN / UID', 'Variant', 'Brand', 'Serial No', 'Qty', 'MRP', 'Discount', 'Amount'];
// DEALERS: A Code | B Name | C Phone | D Registered | E Last Bill | F Bills | G Total | H Today | I Month | J Status | K Sheet | L Sheet ID | M Device
const DEALER_HEAD = ['Dealer Code', 'Dealer Name', 'Phone', 'Registered On', 'Last Bill', 'Bills', 'Total Sales', 'Today', 'This Month', 'Status', 'Dealer Sheet', 'Sheet ID', 'Device'];
const PRODUCT_HEAD = ['EAN / UID', 'Variant', 'Qty', 'MRP (UCP)', 'stock ucp', ' Brand'];
// Dealer personal sheet "MY SALES"
const DS_HEAD = ['Date', 'Time', 'Bill No', 'Customer Name', 'Customer Phone', 'Qty', 'Variant', 'Brand', 'EAN / UID', 'MRP Total', 'Discount', 'Net Amount', 'E-Bill'];

const INR = '[>=10000000]₹##\\,##\\,##\\,##0;[>=100000]₹##\\,##\\,##0;₹##,##0';
const C = { ink: '#0B1220', ink2: '#1E293B', red: '#D7192A', bg: '#F3F5F9', line: '#E2E8F0', muted: '#64748B', green: '#15803D', white: '#FFFFFF' };

/* =============================== WEB API =============================== */

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.action === 'catalog') return out_({ ok: true, items: getCatalog_() });
    if (p.action === 'dealer') return out_(dealerInfo_(p.code));
    if (p.action === 'lookup') return out_(lookup_(p.code));
    return out_({ ok: true, app: 'AKAI Dealer Billing', time: now_() });
  } catch (err) { return out_({ ok: false, error: String(err) }); }
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'Bad request' }); }
  try {
    if (body.action === 'sync') return out_(sync_(body));
    return out_({ ok: false, error: 'Unknown action' });
  } catch (err) { return out_({ ok: false, error: String(err) }); }
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function now_() { return Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd HH:mm:ss'); }
function ss_() {
  if (ss_.c) return ss_.c;
  const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  ss_.c = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  return ss_.c;
}
function findRow_(sh, col, val) {
  const last = sh.getLastRow(); if (last < 2) return 0;
  const f = sh.getRange(2, col, last - 1, 1).createTextFinder(String(val)).matchEntireCell(true).matchCase(false).findNext();
  return f ? f.getRow() : 0;
}
const sheetUrl_ = id => id ? 'https://docs.google.com/spreadsheets/d/' + id + '/edit' : '';

/* --------------------------- product catalogue --------------------------- */
// Same clean-up as the website: ignore case, spaces, hidden characters and Code-39 '*'
function normCode_(v) { return String(v == null ? '' : v).toUpperCase().replace(/[\s ​-‍⁠﻿]/g, '').replace(/^\*+|\*+$/g, ''); }
function zKey_(c) { return /^\d+$/.test(c) ? (c.replace(/^0+/, '') || '0') : null; }

function productSheet_() {
  const P = CFG.PRODUCTS;
  const book = P.SHEET_ID ? SpreadsheetApp.openById(P.SHEET_ID) : ss_();
  const sh = book.getSheetByName(P.TAB);
  if (!sh) throw new Error('Product tab "' + P.TAB + '" not found');
  return sh;
}

/** Reads every product row → [EAN/UID, variant, extra, mrp, type, brand]. Repeated codes: first row wins. */
function readProducts_() {
  const P = CFG.PRODUCTS, sh = productSheet_(), last = sh.getLastRow();
  if (last < P.FIRST_ROW) return [];
  const width = Math.max(P.COL_CODE, P.COL_NAME, P.COL_VARIANT, P.COL_MRP, P.COL_MRP_2, P.COL_TYPE, P.COL_BRAND, P.COL_ACTIVE);
  const rg = sh.getRange(P.FIRST_ROW, 1, last - P.FIRST_ROW + 1, width);
  const disp = rg.getDisplayValues(), vals = rg.getValues();
  const g = (row, col) => col ? row[col - 1] : '';
  const out = [], seen = new Set();
  disp.forEach((d, i) => {
    const v = vals[i];
    const rawCode = g(v, P.COL_CODE), shown = String(g(d, P.COL_CODE)).trim();
    // numbers stored as numbers (e.g. 8901234567890) are read in full, never as 8.9E+12
    const code = (typeof rawCode === 'number' ? (/^\d+$/.test(shown) ? shown : rawCode.toFixed(0)) : String(rawCode)).replace(/[\u00A0\u200B-\u200D\u2060\uFEFF]/g, '').trim();
    if (!code) return;
    if (P.COL_ACTIVE && String(g(d, P.COL_ACTIVE)).trim().toLowerCase() === 'no') return;
    const mrp = money_(g(v, P.COL_MRP), g(d, P.COL_MRP)) || money_(g(v, P.COL_MRP_2), g(d, P.COL_MRP_2));
    if (!mrp && !/\d/.test(code)) return;                       // looks like a header row
    const key = normCode_(code); if (!key || seen.has(key)) return; seen.add(key);
    const name = String(g(d, P.COL_NAME)).trim() || code;
    out.push([code, name, String(g(d, P.COL_VARIANT)).trim(), mrp, String(g(d, P.COL_TYPE)).trim(), String(g(d, P.COL_BRAND)).trim()]);
  });
  return out;
}
function money_(v, shown) {
  if (typeof v === 'number') return Math.round(v * 100) / 100;
  const n = Number(String(shown || '').replace(/[^0-9.]/g, ''));
  return isFinite(n) ? n : 0;
}

function getCatalog_() {
  const cache = CacheService.getScriptCache();
  const n = cache.get('cat_n');
  if (n !== null) {
    const keys = []; for (let i = 0; i < +n; i++) keys.push('cat_' + i);
    const got = cache.getAll(keys);
    if (keys.every(k => got[k] != null)) return JSON.parse(keys.map(k => got[k]).join(''));
  }
  const rows = readProducts_();
  const s = JSON.stringify(rows), parts = {}; let k = 0;
  for (let i = 0; i < s.length; i += 90000) parts['cat_' + (k++)] = s.slice(i, i + 90000);
  parts.cat_n = String(k);
  try { cache.putAll(parts, 300); } catch (err) {}             // 5-minute cache
  return rows;
}

/** Live check of ONE code straight from the sheet (used when a phone's saved list doesn't have it yet). */
function lookup_(code) {
  const n = normCode_(code); if (!n) return { ok: false };
  const z = zKey_(n);
  const rows = readProducts_();
  const hit = rows.find(r => String(r[0]).split(/[,\n;]+/).map(normCode_).some(c => c === n || (z && zKey_(c) === z)));
  if (hit) CacheService.getScriptCache().remove('cat_n');       // list changed → refresh for everyone
  return { ok: true, item: hit || null };
}
function refreshProducts() { CacheService.getScriptCache().remove('cat_n'); toast_('Product list refreshed — dealers get it next time they open the app.'); }
function onEdit(e) { try { if (e && e.range.getSheet().getName() === CFG.PRODUCTS.TAB) CacheService.getScriptCache().remove('cat_n'); } catch (err) {} }

/* ------------------------------ dealer info ------------------------------ */
function dealerInfo_(code) {
  code = String(code || '').trim().toUpperCase(); if (!code) return { ok: false };
  const sh = ss_().getSheetByName(SH.DEALERS); const row = findRow_(sh, 1, code);
  if (!row) return { ok: true, notFound: true };
  const v = sh.getRange(row, 1, 1, 13).getValues()[0];
  return { ok: true, status: String(v[9] || 'Active'), sheetUrl: sheetUrl_(v[11]) };
}

/* ------------------------------ main sync ------------------------------ */
function sync_(body) {
  const d = body.dealer || {}; const code = String(d.code || '').trim().toUpperCase();
  if (!code) return { ok: false, error: 'Dealer code missing' };
  d.code = code; d.name = String(d.name || '').trim(); d.phone = String(d.phone || '').trim();
  const ops = Array.isArray(body.ops) ? body.ops : [];

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(28000)) return { ok: false, retry: true };
  try {
    const ss = ss_();
    const reg = ops.find(o => o.op === 'register');
    const dealer = upsertDealer_(ss, d, reg && reg.device);
    if (/block/i.test(dealer.status)) return { ok: false, blocked: true };

    const shB = ss.getSheetByName(SH.BILLS), shI = ss.getSheetByName(SH.ITEMS);
    const seen = recentIds_(shB);
    const received = now_();
    const billRows = [], itemRows = [], dsRows = [], done = [];

    ops.forEach(op => {
      if (op.op !== 'bill' || !op.bill) { done.push(op.id); return; }
      const b = op.bill;
      if (seen.has(b.id)) { done.push(op.id); return; }
      seen.add(b.id);
      const L = Array.isArray(b.lines) ? b.lines : [];
      const qty = L.reduce((a, l) => a + (Number(l.qty) || 0), 0);
      const items = L.map(l => l.name + (l.qty > 1 ? ' ×' + l.qty : '')).join(', ');
      const brands = uniq_(L.map(l => l.brand)).join(', ');
      const codes = L.map(l => (l.code || '') + (l.serial ? ' (S/N ' + l.serial + ')' : '')).filter(String).join(', ');
      const link = b.link ? '=HYPERLINK("' + String(b.link).replace(/"/g, '') + '","View e-bill")' : '';
      const cust = b.customer || {};
      billRows.push([received, b.date, b.time, code, d.name, d.phone, b.no, cust.name || 'Customer', cust.phone || '',
        qty, items, brands, codes, num_(b.gross), num_(b.disc), num_(b.net), b.discInfo || '', link, b.id]);
      L.forEach(l => itemRows.push([b.date, b.no, code, d.name, cust.name || 'Customer', cust.phone || '', l.type === 'S' ? 'Spare' : 'Product',
        l.code || '', l.name || '', l.brand || '', l.serial || '', Number(l.qty) || 1, num_(l.mrp), num_(l.disc), num_(l.amount)]));
      dsRows.push([b.date, b.time, b.no, cust.name || 'Customer', cust.phone || '', qty, items, brands, codes, num_(b.gross), num_(b.disc), num_(b.net), link]);
      done.push(op.id);
    });

    if (billRows.length) shB.getRange(Math.max(2, shB.getLastRow() + 1), 1, billRows.length, BILL_HEAD.length).setValues(billRows);
    if (itemRows.length) shI.getRange(Math.max(2, shI.getLastRow() + 1), 1, itemRows.length, ITEM_HEAD.length).setValues(itemRows);
    if (dsRows.length) appendDealerSheet_(ss, dealer, d, dsRows);

    return { ok: true, done: done, sheetUrl: sheetUrl_(dealer.sheetId), status: dealer.status };
  } finally {
    lock.releaseLock();
  }
}

function recentIds_(sh) {
  const last = sh.getLastRow(); if (last < 2) return new Set();
  const from = Math.max(2, last - CFG.RECENT_ID_CHECK + 1);
  return new Set(sh.getRange(from, 19, last - from + 1, 1).getValues().map(r => String(r[0])));
}
const num_ = v => Math.round((Number(v) || 0) * 100) / 100;
const uniq_ = a => a.map(x => String(x || '').trim()).filter((x, i, arr) => x && arr.indexOf(x) === i);

/* --------------------------- dealer registration --------------------------- */
function upsertDealer_(ss, d, device) {
  const sh = ss.getSheetByName(SH.DEALERS);
  let row = findRow_(sh, 1, d.code);
  if (!row) {
    row = Math.max(2, sh.getLastRow() + 1);
    sh.getRange(row, 1, 1, 4).setValues([[d.code, d.name, d.phone, now_()]]);
    sh.getRange(row, 5, 1, 5).setFormulas([dealerFormulas_(row)]);
    sh.getRange(row, 10).setValue('Active');
    if (device) sh.getRange(row, 13).setValue(device);
    const id = createDealerSheet_(d).getId();
    sh.getRange(row, 11, 1, 2).setValues([['=HYPERLINK("' + sheetUrl_(id) + '","Open ↗")', id]]);
    return { row: row, sheetId: id, status: 'Active' };
  }
  const v = sh.getRange(row, 1, 1, 13).getValues()[0];
  if (d.name && d.name !== String(v[1])) sh.getRange(row, 2).setValue(d.name);
  if (d.phone && d.phone !== String(v[2])) sh.getRange(row, 3).setValue(d.phone);
  if (device) sh.getRange(row, 13).setValue(device);
  let id = String(v[11] || '');
  if (!id) {
    id = createDealerSheet_(d).getId();
    sh.getRange(row, 11, 1, 2).setValues([['=HYPERLINK("' + sheetUrl_(id) + '","Open ↗")', id]]);
  }
  return { row: row, sheetId: id, status: String(v[9] || 'Active') };
}

function dealerFormulas_(r) {
  return [
    '=IFERROR(1/(1/MAXIFS(BILLS!B:B,BILLS!D:D,A' + r + ')),"")',
    '=COUNTIF(BILLS!D:D,A' + r + ')',
    '=SUMIF(BILLS!D:D,A' + r + ',BILLS!P:P)',
    '=SUMIFS(BILLS!P:P,BILLS!D:D,A' + r + ',BILLS!B:B,TODAY())',
    '=SUMIFS(BILLS!P:P,BILLS!D:D,A' + r + ',BILLS!B:B,">="&(EOMONTH(TODAY(),-1)+1))'
  ];
}

function appendDealerSheet_(ss, dealer, d, rows) {
  let file;
  try { file = SpreadsheetApp.openById(dealer.sheetId); }
  catch (err) {                                    // sheet was deleted → make a fresh one
    file = createDealerSheet_(d);
    dealer.sheetId = file.getId();
    ss.getSheetByName(SH.DEALERS).getRange(dealer.row, 11, 1, 2).setValues([['=HYPERLINK("' + sheetUrl_(file.getId()) + '","Open ↗")', file.getId()]]);
  }
  const sh = file.getSheetByName('MY SALES') || file.getSheets()[0];
  sh.getRange(Math.max(2, sh.getLastRow() + 1), 1, rows.length, DS_HEAD.length).setValues(rows);
}

function createDealerSheet_(d) {
  const file = SpreadsheetApp.create('AKAI · ' + d.name + ' (' + d.code + ') · Sales');
  file.setSpreadsheetTimeZone(CFG.TZ);
  const sales = file.getSheets()[0].setName('MY SALES');
  sales.getRange(1, 1, 1, DS_HEAD.length).setValues([DS_HEAD]);
  styleHeader_(sales, DS_HEAD.length);
  sales.getRange('A:A').setNumberFormat('dd-mmm-yyyy');
  sales.getRange('B:C').setNumberFormat('@'); sales.getRange('E:E').setNumberFormat('@'); sales.getRange('I:I').setNumberFormat('@');
  sales.getRange('J:L').setNumberFormat(INR);
  [100, 60, 150, 170, 110, 45, 300, 160, 190, 100, 90, 110, 100].forEach((w, i) => sales.setColumnWidth(i + 1, w));

  const sum = file.insertSheet('SUMMARY', 0);
  sum.setHiddenGridlines(true);
  sum.getRange('A1:F40').setBackground(C.bg).setFontFamily('Roboto');
  [20, 190, 190, 190, 190, 20].forEach((w, i) => sum.setColumnWidth(i + 1, w));
  sum.getRange('B2:E2').merge().setValue('AKAI DISTRIBUTORS').setBackground(C.ink).setFontColor(C.white).setFontSize(11).setFontWeight('bold').setHorizontalAlignment('left');
  sum.getRange('B3:E3').merge().setValue(d.name + '  ·  Dealer Code ' + d.code).setBackground(C.ink).setFontColor(C.white).setFontSize(18).setFontWeight('bold');
  sum.getRange('B4:E4').merge().setFormula('="Live summary · "&TEXT(NOW(),"dd mmm yyyy, hh:mm AM/PM")').setBackground(C.ink).setFontColor('#CBD5E1').setFontSize(9);
  sum.setRowHeight(2, 26); sum.setRowHeight(3, 36); sum.setRowHeight(4, 22);
  const S = "'MY SALES'!";
  const M = '">="&(EOMONTH(TODAY(),-1)+1)';
  const cards = [
    ['B', 6, "TODAY'S SALES", '=SUMIFS(' + S + 'L:L,' + S + 'A:A,TODAY())', INR],
    ['C', 6, "TODAY'S BILLS", '=COUNTIF(' + S + 'A:A,TODAY())', '0'],
    ['D', 6, 'THIS MONTH', '=SUMIFS(' + S + 'L:L,' + S + 'A:A,' + M + ')', INR],
    ['E', 6, 'BILLS THIS MONTH', '=COUNTIFS(' + S + 'A:A,' + M + ')', '0'],
    ['B', 10, 'TOTAL SALES', '=SUM(' + S + 'L2:L)', INR],
    ['C', 10, 'TOTAL BILLS', '=COUNTA(' + S + 'C2:C)', '0'],
    ['D', 10, 'CUSTOMERS', '=IFERROR(COUNTUNIQUE(FILTER(' + S + 'E2:E,' + S + 'E2:E<>"")),0)', '0'],
    ['E', 10, 'DISCOUNT GIVEN', '=SUM(' + S + 'K2:K)', INR]
  ];
  cards.forEach(c => card_(sum, c[0] + c[1] + ':' + c[0] + (c[1] + 2), c[2], c[3], c[4], ''));
  sum.getRange('B14:E14').merge().setValue('LATEST 15 BILLS').setFontWeight('bold').setFontColor(C.ink2).setFontSize(10);
  sum.getRange('B15:E15').setValues([['Date', 'Customer', 'Mobile', 'Amount']]).setBackground(C.ink).setFontColor(C.white).setFontWeight('bold').setFontSize(9);
  sum.getRange('B16').setFormula('=IFERROR(QUERY(' + S + 'A2:L,"select A, D, E, L where C is not null order by A desc, B desc limit 15",0),"No bills yet")');
  sum.getRange('B16:B30').setNumberFormat('dd-mmm-yyyy'); sum.getRange('E16:E30').setNumberFormat(INR);
  sum.getRange('B16:E30').setBackground(C.white).setFontSize(10);
  sales.setFrozenRows(1);

  const f = DriveApp.getFileById(file.getId());
  try { f.moveTo(folder_()); } catch (err) {}
  if (CFG.SHARE_DEALER_SHEETS) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {} }
  return file;
}

function folder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (err) {} }
  const it = DriveApp.getFoldersByName(CFG.DEALER_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(CFG.DEALER_FOLDER);
  props.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

/* =============================== SETUP =============================== */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('⚡ AKAI Billing')
    .addItem('🚀 Setup / Repair sheets', 'setup')
    .addItem('📊 Rebuild Dashboard', 'buildDashboard')
    .addItem('🔄 Refresh product list (after editing PRODUCTS)', 'refreshProducts')
    .addSeparator()
    .addItem('⛔ Block a dealer', 'blockDealer')
    .addItem('✅ Unblock a dealer', 'unblockDealer')
    .addItem('📁 Open dealer sheets folder', 'openFolder')
    .addToUi();
}

function setup() {
  const ss = SpreadsheetApp.getActive();
  PropertiesService.getScriptProperties().setProperty('SS_ID', ss.getId());
  ss.setSpreadsheetTimeZone(CFG.TZ);

  const bills = ensureSheet_(ss, SH.BILLS, BILL_HEAD);
  bills.getRange('A:A').setNumberFormat('dd-mmm-yyyy hh:mm');
  bills.getRange('B:B').setNumberFormat('dd-mmm-yyyy');
  ['C:D', 'F:G', 'I:I', 'M:M', 'S:S'].forEach(a => bills.getRange(a).setNumberFormat('@'));
  bills.getRange('N:P').setNumberFormat(INR);
  [140, 100, 60, 90, 170, 105, 150, 160, 110, 45, 300, 160, 190, 100, 90, 105, 110, 90, 150].forEach((w, i) => bills.setColumnWidth(i + 1, w));
  bills.getRange('P:P').setFontWeight('bold');

  const items = ensureSheet_(ss, SH.ITEMS, ITEM_HEAD);
  items.getRange('A:A').setNumberFormat('dd-mmm-yyyy');
  ['B:C', 'F:F', 'H:H', 'K:K'].forEach(a => items.getRange(a).setNumberFormat('@'));
  items.getRange('M:O').setNumberFormat(INR);
  [100, 150, 90, 170, 160, 110, 75, 120, 250, 150, 170, 45, 95, 90, 100].forEach((w, i) => items.setColumnWidth(i + 1, w));

  const dealers = ensureSheet_(ss, SH.DEALERS, DEALER_HEAD);
  ['A:A', 'C:C', 'L:L'].forEach(a => dealers.getRange(a).setNumberFormat('@'));
  dealers.getRange('D:D').setNumberFormat('dd-mmm-yyyy hh:mm');
  dealers.getRange('E:E').setNumberFormat('dd-mmm-yyyy');
  dealers.getRange('G:I').setNumberFormat(INR);
  [95, 200, 110, 140, 100, 60, 110, 100, 110, 85, 90, 120, 200].forEach((w, i) => dealers.setColumnWidth(i + 1, w));
  dealers.getRange('J2:J1000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Active', 'Blocked'], true).build());
  const rules = [];
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('Blocked').setBackground('#FDECEE').setFontColor(C.red).setRanges([dealers.getRange('J2:J1000')]).build());
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('Active').setBackground('#E8F6EE').setFontColor(C.green).setRanges([dealers.getRange('J2:J1000')]).build());
  dealers.setConditionalFormatRules(rules);
  dealers.hideColumns(12);
  // repair formulas for any existing dealer rows
  const dl = dealers.getLastRow();
  if (dl >= 2) { const f = []; for (let r = 2; r <= dl; r++) f.push(dealerFormulas_(r)); dealers.getRange(2, 5, f.length, 5).setFormulas(f); }

  if (!CFG.PRODUCTS.SHEET_ID) {
    let products = ss.getSheetByName(SH.PRODUCTS);
    if (!products || products.getLastRow() < 1) products = ensureSheet_(ss, SH.PRODUCTS, PRODUCT_HEAD);
    products.getRange('A:B').setNumberFormat('@');                // codes stay exactly as typed (no lost zeros / 8.9E+12)
    products.getRange('D:E').setNumberFormat(INR);
    [190, 230, 60, 100, 100, 90].forEach((w, i) => products.setColumnWidth(i + 1, w));
    if (products.getLastRow() < 2) products.getRange(2, 1, SAMPLE_PRODUCTS.length, 6).setValues(SAMPLE_PRODUCTS);
    products.getRange('A1').setNote('Column A (EAN / UID) = the code that is scanned.\nColumn B (Variant) and F (Brand) show on the bill.\nColumn D (MRP UCP) = the price.\nA code repeated twice turns RED — keep each code only once.');
    products.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND($A2<>"",COUNTIF($A:$A,$A2)>1)').setBackground('#FDECEE').setFontColor(C.red)
      .setRanges([products.getRange('A2:F5000')]).build()]);
  }

  folder_();
  buildDashboard();
  ['Sheet1', 'Sheet 1'].forEach(n => { const s = ss.getSheetByName(n); if (s && ss.getSheets().length > 1 && s.getLastRow() === 0) ss.deleteSheet(s); });
  refreshProducts();
  SpreadsheetApp.getUi().alert('✅ AKAI Billing is set up',
    'Next:\n1. Paste your product data in PRODUCTS (A = EAN / UID, B = Variant, D = MRP (UCP), F = Brand), or set CFG.PRODUCTS.SHEET_ID to read your existing sheet.\n2. Deploy → New deployment → Web app\n     • Execute as: Me\n     • Who has access: Anyone\n3. Copy the Web app URL and paste it in index.html → CONFIG.API_URL',
    SpreadsheetApp.getUi().ButtonSet.OK);
}

function ensureSheet_(ss, name, head) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  styleHeader_(sh, head.length);
  sh.setFrozenRows(1);
  return sh;
}
function styleHeader_(sh, n) {
  sh.getRange(1, 1, 1, n).setBackground(C.ink).setFontColor(C.white).setFontWeight('bold').setFontSize(10).setVerticalAlignment('middle').setWrap(true);
  sh.setRowHeight(1, 34);
}

const SAMPLE_PRODUCTS = [
  ['1001581824S/P', '1001581824S/P', 1, 1275, 1275, 'AP'],
  ['1001715022SQ/P', '1001715022SQ/P', 1, 1295, 1295, 'AP'],
  ['1001715122SQ/P', '1001715122SQ/P', 1, 1295, 1295, 'AP']
];

/* =============================== DASHBOARD =============================== */
/*  Pure formulas → updates live the moment a dealer's bill arrives.  */
function buildDashboard() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SH.DASH);
  if (sh) { sh.getCharts().forEach(c => sh.removeChart(c)); sh.clear(); sh.clearConditionalFormatRules(); sh.getRange('A1:N80').breakApart(); }
  else sh = ss.insertSheet(SH.DASH, 0);
  ss.setActiveSheet(sh); ss.moveActiveSheet(1);
  sh.setHiddenGridlines(true);
  if (sh.getMaxColumns() > 14) sh.deleteColumns(15, sh.getMaxColumns() - 14);
  if (sh.getMaxRows() < 70) sh.insertRowsAfter(sh.getMaxRows(), 70 - sh.getMaxRows());
  // column grid: pairs (B+C)(D+E)(F+G)(H+I)(J+K)(L+M) are equal width → equal KPI cards
  [18, 175, 60, 118, 117, 150, 85, 175, 60, 118, 117, 118, 117, 18].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.getRange('A1:N70').setBackground(C.bg).setFontFamily('Roboto').setFontSize(10).setVerticalAlignment('middle').setFontColor(C.ink);

  // title
  sh.setRowHeight(1, 12);
  sh.getRange('B2:M2').merge().setValue('AKAI DISTRIBUTORS  ·  DEALER BILLING DASHBOARD')
    .setBackground(C.ink).setFontColor(C.white).setFontSize(16).setFontWeight('bold').setHorizontalAlignment('left');
  sh.getRange('B3:M3').merge().setFormula('="Live  ·  "&COUNTA(DEALERS!A2:A)&" dealers  ·  updated "&TEXT(NOW(),"dd mmm yyyy, hh:mm AM/PM")')
    .setBackground(C.ink).setFontColor('#CBD5E1').setFontSize(9);
  sh.setRowHeight(2, 44); sh.setRowHeight(3, 22); sh.setRowHeight(4, 10);

  const M = '">="&(EOMONTH(TODAY(),-1)+1)';
  const kpi = [
    ['B5:C7', "TODAY'S SALES", '=SUMIFS(BILLS!P:P,BILLS!B:B,TODAY())', INR, '=COUNTIF(BILLS!B:B,TODAY())&" bills today"'],
    ['D5:E7', 'THIS MONTH SALES', '=SUMIFS(BILLS!P:P,BILLS!B:B,' + M + ')', INR, '=COUNTIFS(BILLS!B:B,' + M + ')&" bills this month"'],
    ['F5:G7', 'TOTAL SALES', '=SUM(BILLS!P2:P)', INR, '=COUNTA(BILLS!G2:G)&" bills overall"'],
    ['H5:I7', 'DEALERS', '=COUNTA(DEALERS!A2:A)', '0', '=COUNTIF(DEALERS!J2:J,"Blocked")&" blocked"'],
    ['J5:K7', 'ACTIVE TODAY', '=IFERROR(COUNTUNIQUE(FILTER(BILLS!D2:D,BILLS!B2:B=TODAY())),0)', '0', '="dealers billed today"'],
    ['L5:M7', 'AVG BILL VALUE', '=IFERROR(SUM(BILLS!P2:P)/COUNTA(BILLS!G2:G),0)', INR, '="per bill (all time)"'],
    ['B9:C11', 'DISCOUNT · MONTH', '=SUMIFS(BILLS!O:O,BILLS!B:B,' + M + ')', INR, '=IFERROR(TEXT(SUMIFS(BILLS!O:O,BILLS!B:B,' + M + ')/SUMIFS(BILLS!N:N,BILLS!B:B,' + M + '),"0.0%"),"0%")&" of MRP"'],
    ['D9:E11', 'PRODUCTS SOLD · MONTH', '=SUMIFS(\'BILL ITEMS\'!L:L,\'BILL ITEMS\'!A:A,' + M + ',\'BILL ITEMS\'!G:G,"Product")', '0', '="TVs & appliances"'],
    ['F9:G11', 'SPARES SOLD · MONTH', '=SUMIFS(\'BILL ITEMS\'!L:L,\'BILL ITEMS\'!A:A,' + M + ',\'BILL ITEMS\'!G:G,"Spare")', '0', '="spare parts"'],
    ['H9:I11', 'CUSTOMERS', '=IFERROR(COUNTUNIQUE(FILTER(BILLS!I2:I,BILLS!I2:I<>"")),0)', '0', '="unique mobile numbers"'],
    ['J9:K11', 'YESTERDAY', '=SUMIFS(BILLS!P:P,BILLS!B:B,TODAY()-1)', INR, '=COUNTIF(BILLS!B:B,TODAY()-1)&" bills"'],
    ['L9:M11', 'LAST MONTH', '=SUMIFS(BILLS!P:P,BILLS!B:B,">="&(EOMONTH(TODAY(),-2)+1),BILLS!B:B,"<="&EOMONTH(TODAY(),-1))', INR, '="previous month total"']
  ];
  kpi.forEach(k => card_(sh, k[0], k[1], k[2], k[3], k[4]));
  [5, 9].forEach(r => { sh.setRowHeight(r, 24); sh.setRowHeight(r + 1, 38); sh.setRowHeight(r + 2, 22); });
  sh.setRowHeight(8, 10); sh.setRowHeight(12, 14);

  // ---- last 14 days + chart
  section_(sh, 'B13:D13', 'LAST 14 DAYS'); section_(sh, 'E13:M13', 'DAILY SALES TREND');
  tableHead_(sh, 'B14:D14', ['Date', 'Bills', 'Sales']);
  sh.getRange('B15').setFormula('=ARRAYFORMULA(TODAY()-SEQUENCE(14,1,13,-1))');
  sh.getRange('C15').setFormula('=ARRAYFORMULA(COUNTIF(BILLS!B:B,B15:B28))');
  sh.getRange('D15').setFormula('=ARRAYFORMULA(SUMIF(BILLS!B:B,B15:B28,BILLS!P:P))');
  sh.getRange('B15:B28').setNumberFormat('ddd, dd mmm'); sh.getRange('C15:C28').setHorizontalAlignment('center'); sh.getRange('D15:D28').setNumberFormat(INR);
  body_(sh, 'B15:D28');
  const chart = sh.newChart().setChartType(Charts.ChartType.COLUMN)
    .addRange(sh.getRange('B14:B28')).addRange(sh.getRange('D14:D28'))
    .setNumHeaders(1).setPosition(14, 5, 6, 2)
    .setOption('legend', { position: 'none' }).setOption('colors', [C.red])
    .setOption('backgroundColor', C.white).setOption('chartArea', { left: 70, top: 20, width: '88%', height: '72%' })
    .setOption('vAxis', { format: '₹#,##0', gridlines: { color: '#EEF1F5' }, textStyle: { color: C.muted, fontSize: 10 } })
    .setOption('hAxis', { textStyle: { color: C.muted, fontSize: 10 }, format: 'dd MMM' })
    .setOption('width', 1015).setOption('height', 322).build();
  sh.insertChart(chart);
  for (let r = 14; r <= 28; r++) sh.setRowHeight(r, 21);
  sh.setRowHeight(29, 14);

  // ---- top dealers / top items (this month)
  const MD = 'date \'"&TEXT(EOMONTH(TODAY(),-1)+1,"yyyy-mm-dd")&"\'';
  section_(sh, 'B30:E30', 'TOP DEALERS · THIS MONTH'); section_(sh, 'H30:M30', 'TOP SELLING ITEMS · THIS MONTH');
  tableHead_(sh, 'B31:E31', ['Dealer', 'Bills', 'Sales', 'Share']);
  tableHead_(sh, 'H31:K31', ['Variant', 'Qty', 'Sales', '']);
  sh.getRange('L31:M31').merge().setValue('Type').setBackground(C.ink).setFontColor(C.white).setFontWeight('bold').setFontSize(9);
  sh.getRange('B32').setFormula('=IFERROR(QUERY(BILLS!A2:S,"select E, count(G), sum(P) where B >= ' + MD + ' group by E order by sum(P) desc limit 10 label count(G) \'\', sum(P) \'\'",0),"No sales yet this month")');
  sh.getRange('H32').setFormula('=IFERROR(QUERY(\'BILL ITEMS\'!A2:O,"select I, sum(L), sum(O) where A >= ' + MD + ' group by I order by sum(L) desc limit 10 label sum(L) \'\', sum(O) \'\'",0),"No sales yet this month")');
  for (let r = 32; r <= 41; r++) {
    sh.getRange('E' + r).setFormula('=IF(D' + r + '="","",SPARKLINE(D' + r + ',{"charttype","bar";"max",MAX($D$32:$D$41);"color1","' + C.red + '"}))');
    sh.getRange('K' + r).setFormula('=IF(J' + r + '="","",SPARKLINE(J' + r + ',{"charttype","bar";"max",MAX($J$32:$J$41);"color1","' + C.ink2 + '"}))');
    sh.getRange('L' + r + ':M' + r).merge().setFormula('=IF(H' + r + '="","",IFERROR(INDEX(\'BILL ITEMS\'!G:G,MATCH(H' + r + ',\'BILL ITEMS\'!I:I,0)),""))');
    sh.setRowHeight(r, 22);
  }
  sh.getRange('C32:C41').setHorizontalAlignment('center'); sh.getRange('I32:I41').setHorizontalAlignment('center');
  sh.getRange('D32:D41').setNumberFormat(INR); sh.getRange('J32:J41').setNumberFormat(INR);
  sh.getRange('L32:M41').setHorizontalAlignment('center').setFontColor(C.muted);
  body_(sh, 'B32:E41'); body_(sh, 'H32:M41');
  sh.setRowHeight(42, 14);

  // ---- inactive dealers / latest bills
  section_(sh, 'B43:F43', 'DEALERS — NO BILL IN 7+ DAYS'); section_(sh, 'H43:M43', 'LATEST BILLS');
  tableHead_(sh, 'B44:F44', ['Dealer', 'Code', 'Phone', 'Last Bill', '']);
  tableHead_(sh, 'H44:M44', ['Customer', 'Qty', 'Amount', 'Dealer', 'Mobile', 'Received']);
  sh.getRange('B45').setFormula('=IFERROR(FILTER({DEALERS!B2:B,DEALERS!A2:A,DEALERS!C2:C,DEALERS!E2:E},DEALERS!A2:A<>"",IFERROR(DEALERS!E2:E*1,0)<TODAY()-7),"All dealers active 👍")');
  sh.getRange('H45').setFormula('=IFERROR(QUERY(BILLS!A2:S,"select H, J, P, E, I, A where G is not null order by A desc limit 15",0),"No bills yet")');
  sh.getRange('E45:E59').setNumberFormat('dd-mmm-yyyy'); sh.getRange('J45:J59').setNumberFormat(INR); sh.getRange('M45:M59').setNumberFormat('dd-mmm hh:mm');
  sh.getRange('I45:I59').setHorizontalAlignment('center'); sh.getRange('C45:C59').setHorizontalAlignment('center');
  body_(sh, 'B45:F59'); body_(sh, 'H45:M59');
  for (let r = 45; r <= 59; r++) sh.setRowHeight(r, 22);
  sh.setFrozenRows(3);
}

function card_(sh, a1, label, formula, fmt, sub) {
  const rg = sh.getRange(a1), r = rg.getRow(), c = rg.getColumn(), w = rg.getNumColumns();
  rg.setBackground(C.white).setBorder(true, true, true, true, false, false, C.bg, SpreadsheetApp.BorderStyle.SOLID_THICK);
  sh.getRange(r, c, 1, w).merge().setValue('   ' + label).setFontSize(8).setFontWeight('bold').setFontColor(C.muted).setVerticalAlignment('bottom');
  sh.getRange(r + 1, c, 1, w).merge().setFormula(formula).setNumberFormat(fmt).setFontSize(20).setFontWeight('bold').setFontColor(C.ink).setHorizontalAlignment('left').setVerticalAlignment('middle');
  const sr = sh.getRange(r + 2, c, 1, w).merge().setFontSize(9).setFontColor(C.green).setVerticalAlignment('top');
  if (sub) sr.setFormula(sub);
  sh.getRange(r, c, 1, w).setBorder(true, null, null, null, null, null, C.red, SpreadsheetApp.BorderStyle.SOLID_THICK);   // red accent on top
}
function section_(sh, a1, text) { sh.getRange(a1).merge().setValue(text).setFontWeight('bold').setFontSize(10).setFontColor(C.ink2).setVerticalAlignment('bottom'); }
function tableHead_(sh, a1, heads) { sh.getRange(a1).setValues([heads]).setBackground(C.ink).setFontColor(C.white).setFontWeight('bold').setFontSize(9); }
function body_(sh, a1) {
  sh.getRange(a1).setBackground(C.white).setFontSize(10)
    .setBorder(null, null, true, null, null, true, '#EEF1F5', SpreadsheetApp.BorderStyle.SOLID);
}

/* =============================== ADMIN =============================== */
function setDealerStatus_(status) {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt((status === 'Blocked' ? '⛔ Block' : '✅ Unblock') + ' dealer', 'Enter the Dealer Code:', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const code = res.getResponseText().trim().toUpperCase();
  const sh = SpreadsheetApp.getActive().getSheetByName(SH.DEALERS); const row = findRow_(sh, 1, code);
  if (!row) return ui.alert('Dealer code ' + code + ' not found.');
  sh.getRange(row, 10).setValue(status);
  ui.alert(sh.getRange(row, 2).getValue() + ' (' + code + ') is now ' + status + '.');
}
function blockDealer() { setDealerStatus_('Blocked'); }
function unblockDealer() { setDealerStatus_('Active'); }
function openFolder() {
  const url = folder_().getUrl();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput('<div style="font-family:Arial;padding:10px"><a href="' + url + '" target="_blank" style="font-size:15px;font-weight:bold;color:#D7192A">Open “' + CFG.DEALER_FOLDER + '” folder ↗</a></div>').setWidth(340).setHeight(80), 'Dealer sheets');
}
function toast_(msg) { try { SpreadsheetApp.getActive().toast(msg, 'AKAI Billing', 5); } catch (err) {} }
