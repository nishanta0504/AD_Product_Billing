/******************************************************************************
 *  AKAI DISTRIBUTORS — DEALER BILLING (Watches) · Google Apps Script backend
 *
 *  Paste this whole file into Extensions → Apps Script of a NEW Google Sheet,
 *  run  setup  once, then Deploy → Web app (Execute as: Me · Access: Anyone).
 *
 *  Tabs (only these 5):
 *    DASHBOARD   live numbers + ⚙ BILL SETTINGS (GST, bill wording, terms …)
 *    DEALER LIST you fill: Dealer Code | Dealer Name | Phone Numbers | Status
 *    STOCK LIST  you fill: EAN / UID | Variant | Qty | MRP (UCP) | stock ucp | Brand
 *    LOGIN INFO  filled automatically at login — you can edit it (address, bill start no …)
 *    SALES       every watch sold, one row per item
 ******************************************************************************/

const CFG = {
  TZ: 'Asia/Kolkata',
  DEALER_FOLDER: 'AKAI Dealer Sheets',
  REPORT_FOLDER: 'AKAI Month End Reports',
  SHARE_DEALER_SHEETS: true,      // dealer's own sheet = "anyone with the link can VIEW"
  RECENT_ID_CHECK: 6000,          // recent SALES rows checked so a bill is never saved twice
  CATALOG_CACHE_SEC: 600
};

const SH = { DASH: 'DASHBOARD', DEALERS: 'DEALER LIST', STOCK: 'STOCK LIST', LOGIN: 'LOGIN INFO', SALES: 'SALES' };

/* STOCK LIST columns (your format). A=1, B=2 … */
const STOCK = { FIRST_ROW: 2, COL_CODE: 1, COL_NAME: 2, COL_MRP: 4, COL_BRAND: 6 };
const STOCK_HEAD = ['EAN / UID', 'Variant', 'Qty', 'MRP (UCP)', 'stock ucp', ' Brand'];

const DL_HEAD = ['Dealer Code', 'Dealer Name', 'Phone Numbers (comma separated)', 'Status', 'Remarks'];

const LI_HEAD = ['Dealer Code', 'Dealer Name', 'Address Line 1', 'Address Line 2', 'Pin Code', 'Phone (on bill)', 'Bill Start No', 'Last Bill No',
  'Logged-in Phones', 'First Login', 'Last Active', 'Bills', 'Total Sales', 'Last Bill Date', 'Dealer Sheet', 'Sheet ID'];
const LI = { CODE: 1, NAME: 2, A1: 3, A2: 4, PIN: 5, PHONE: 6, START: 7, LAST: 8, PHONES: 9, FIRST: 10, ACTIVE: 11, BILLS: 12, TOTAL: 13, LASTDATE: 14, LINK: 15, SHEETID: 16, W: 16 };

// SALES: A Received | B Date | C Time | D Code | E Dealer | F Bill No | G Customer | H Mobile | I EAN/UID | J Product | K Brand | L Qty
//        M MRP | N Price | O Discount | P Taxable | Q CGST | R SGST | S Line Total | T Bill Total (1st line only) | U Login Phone | V Bill ID
const SALES_HEAD = ['Received At', 'Bill Date', 'Bill Time', 'Dealer Code', 'Dealer Name', 'Bill No', 'Customer Name', 'Customer Phone', 'EAN / UID',
  'Product', 'Brand', 'Qty', 'MRP', 'Price', 'Discount', 'Taxable', 'CGST', 'SGST', 'Line Total', 'Bill Total', 'Login Phone', 'Bill ID'];
const SALES_W = SALES_HEAD.length;

// Dealer's own sheet "MY SALES": A Date … P Bill Total, Q data (hidden, used to re-open bills in the app)
const DS_HEAD = ['Date', 'Time', 'Bill No', 'Customer Name', 'Customer Phone', 'EAN / UID', 'Product', 'Brand', 'Qty', 'MRP', 'Discount',
  'Taxable', 'CGST', 'SGST', 'Line Total', 'Bill Total', 'data'];
const DS_W = DS_HEAD.length;

/* ⚙ BILL SETTINGS shown on the DASHBOARD (column O = name, P = value). Edit values in the sheet, not here. */
const SETTINGS_DEF = [
  ['CGST %', 9, null],
  ['SGST %', 9, null],
  ['GST calculation', 'Included in MRP', ['Included in MRP', 'Added on top of price']],
  ['Show GST on bill', 'Yes', ['Yes', 'No']],
  ['Bill title', 'BILL', null],
  ['Line under dealer name', 'Authorised Dealer', null],
  ['Show EAN / UID on bill', 'No', ['Yes', 'No']],
  ['Same code scanned again', 'Add quantity', ['Add quantity', 'Warn - already added']],
  ['Discount buttons (%)', '5, 10, 15, 20', null],
  ['Terms line 1', 'Goods once sold will not be taken back or exchanged.', null],
  ['Terms line 2', 'Warranty as per brand terms. Please keep this bill for warranty claims.', null],
  ['Terms line 3', 'Warranty does not cover physical damage, water damage or broken glass.', null],
  ['Terms line 4', '', null],
  ['Terms line 5', '', null],
  ['Thank-you line', 'Thank you for shopping with us!', null],
  ['WhatsApp message', 'Dear {customer}, thank you for shopping at {dealer}. Your bill no. {billno} for {amount} is attached.', null]
];
const SET_ROW = 5, SET_COL = 15;   // settings start at O5

const INR = '[>=10000000]₹##\\,##\\,##\\,##0;[>=100000]₹##\\,##\\,##0;₹##,##0';
const INR2 = '[>=10000000]₹##\\,##\\,##\\,##0.00;[>=100000]₹##\\,##\\,##0.00;₹##,##0.00';
const C = { ink: '#111827', ink2: '#1F2937', red: '#B91C1C', bg: '#F3F4F6', line: '#E5E7EB', muted: '#6B7280', green: '#15803D', white: '#FFFFFF', yellow: '#FFF8DC' };

/* =============================== WEB API =============================== */

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.action === 'catalog') return out_(catalog_(p.v));
    if (p.action === 'lookup') return out_(lookup_(p.code));
    return out_({ ok: true, app: 'AKAI Dealer Billing', time: now_() });
  } catch (err) { return out_({ ok: false, error: String(err.message || err) }); }
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'Bad request' }); }
  try {
    switch (b.action) {
      case 'login': return out_(login_(b));
      case 'init': return out_(init_(b));
      case 'sync': return out_(sync_(b));
      case 'history': return out_(historyApi_(b));
      case 'monthEnd': return out_(dealerMonthEnd_(b));
    }
    return out_({ ok: false, error: 'Unknown action' });
  } catch (err) { return out_({ ok: false, error: String(err.message || err) }); }
}

/* ------------------------------- helpers ------------------------------- */
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function now_() { return Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd HH:mm:ss'); }
function today_() { return Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'); }
function ss_() {
  if (ss_.c) return ss_.c;
  const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  ss_.c = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  return ss_.c;
}
function sheet_(name) { const s = ss_().getSheetByName(name); if (!s) throw new Error('Tab "' + name + '" is missing — run Setup from the ⚡ AKAI Billing menu.'); return s; }
function findRow_(sh, col, val) {
  const last = sh.getLastRow(); if (last < 2 || !String(val)) return 0;
  const f = sh.getRange(2, col, last - 1, 1).createTextFinder(String(val)).matchEntireCell(true).matchCase(false).findNext();
  return f ? f.getRow() : 0;
}
function normCode_(v) { return String(v == null ? '' : v).toUpperCase().replace(/[\s ​-‍⁠﻿]/g, '').replace(/^\*+|\*+$/g, ''); }
function zKey_(c) { return /^\d+$/.test(c) ? (c.replace(/^0+/, '') || '0') : null; }
function normName_(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function phone10_(v) { let d = String(v || '').replace(/\D/g, ''); if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2); if (d.length === 11 && d[0] === '0') d = d.slice(1); return d.length === 10 ? d : ''; }
function phonesIn_(s) {
  const out = [];
  String(s || '').split(/[,;\/|\n]+/).forEach(tok => {
    let d = tok.replace(/\D/g, '');
    if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2);
    if (d.length === 11 && d[0] === '0') d = d.slice(1);
    for (let i = 0; i + 10 <= d.length; i += 10) { const p = d.substr(i, 10); if (out.indexOf(p) < 0) out.push(p); }
  });
  return out;
}
function parseNo_(s) { const m = String(s == null ? '' : s).trim().match(/^(.*?)(\d+)$/); return m ? { p: m[1], n: Number(m[2]), w: m[2].length } : null; }
function laterNo_(a, b) {  // the higher of two bill numbers (same prefix), else b
  const A = parseNo_(a), B = parseNo_(b);
  if (!A) return b || ''; if (!B) return a || '';
  if (A.p !== B.p) return b;
  return A.n >= B.n ? a : b;
}
const num_ = v => Math.round((Number(v) || 0) * 100) / 100;
const esc_ = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sheetUrl_ = id => id ? 'https://docs.google.com/spreadsheets/d/' + id + '/edit' : '';
function ymdOf_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, CFG.TZ, 'yyyy-MM-dd');
  const s = String(v || '').trim(); let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0];
  m = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/); return m ? m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : '';
}
const dmy_ = ymd => ymd ? ymd.slice(8, 10) + '-' + ymd.slice(5, 7) + '-' + ymd.slice(0, 4) : '';
function money_(n) {                                   // ₹1,23,456.78 (Indian grouping)
  n = Number(n) || 0; const neg = n < 0, parts = Math.abs(n).toFixed(2).split('.'), i = parts[0];
  const g = i.length > 3 ? i.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + i.slice(-3) : i;
  return (neg ? '-' : '') + '₹' + g + '.' + parts[1];
}

/* ------------------------- dealer list & login ------------------------- */
function dealerList_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) { const hit = cache.get('dl'); if (hit) return JSON.parse(hit); }
  const sh = sheet_(SH.DEALERS), last = sh.getLastRow(), map = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, 4).getDisplayValues().forEach(r => {
    const code = normCode_(r[0]); if (!code) return;
    const m = map[code] || (map[code] = { name: '', phones: [], blocked: false });
    if (!m.name && r[1].trim()) m.name = r[1].trim();
    phonesIn_(r[2]).forEach(p => { if (m.phones.indexOf(p) < 0) m.phones.push(p); });
    if (/block|inactive|stop|disable/i.test(r[3])) m.blocked = true;
  });
  try { cache.put('dl', JSON.stringify(map), 120); } catch (err) {}
  return map;
}
function auth_(code, phone) {
  code = normCode_(code); phone = phone10_(phone);
  if (!code) return { ok: false, error: 'Enter your dealer code.' };
  if (!phone) return { ok: false, error: 'Enter a valid 10-digit mobile number.' };
  let d = dealerList_()[code];
  if (!d || d.phones.indexOf(phone) < 0) d = dealerList_(true)[code];        // re-check (you may have just added it)
  if (!d) return { ok: false, auth: false, error: 'Dealer code ' + code + ' is not registered. Please contact AKAI Distributors.' };
  if (d.phones.indexOf(phone) < 0) return { ok: false, auth: false, error: 'This mobile number is not registered for dealer code ' + code + '.' };
  if (d.blocked) return { ok: false, auth: false, blocked: true, error: 'Access for this dealer is paused. Please contact AKAI Distributors.' };
  return { ok: true, code: code, phone: phone, name: d.name };
}
function liFind_(code) {
  const sh = sheet_(SH.LOGIN), row = findRow_(sh, LI.CODE, code);
  return { sh: sh, row: row, v: row ? sh.getRange(row, 1, 1, LI.W).getValues()[0] : null };
}
function profileOf_(v) {
  return { code: String(v[0]), name: String(v[1]), addr1: String(v[2]), addr2: String(v[3]), pin: String(v[4]), phone: String(v[5]),
    startNo: String(v[6]), lastNo: String(v[7]), sheetUrl: sheetUrl_(v[15]) };
}

function login_(b) {
  const a = auth_(b.code, b.phone); if (!a.ok) return a;
  if (a.name && b.name && normName_(b.name) !== normName_(a.name)) return { ok: false, auth: false, error: 'Dealer name does not match our records for code ' + a.code + '.' };
  let f = liFind_(a.code);
  if (b.checkOnly) return { ok: true, name: a.name, profile: f.v ? profileOf_(f.v) : null };

  const addr1 = String(b.addr1 || '').trim(), addr2 = String(b.addr2 || '').trim(), pin = String(b.pin || '').replace(/\D/g, ''), start = String(b.startNo || '').trim();
  if (!f.v) {
    if (!addr1) return { ok: false, error: 'Enter address line 1.' };
    if (!/^\d{6}$/.test(pin)) return { ok: false, error: 'Enter a valid 6-digit pin code.' };
    if (!parseNo_(start)) return { ok: false, error: 'Enter the bill number to start from (e.g. 1001).' };
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(28000)) return { ok: false, error: 'Server busy, please try again.' };
  try {
    f = liFind_(a.code);
    const sh = f.sh, now = now_();
    if (!f.v) {
      const row = Math.max(2, sh.getLastRow() + 1);
      const name = a.name || String(b.name || '').trim();
      const file = createDealerSheet_({ code: a.code, name: name });
      sh.getRange(row, 1, 1, LI.W).setValues([[a.code, name, addr1, addr2, pin, a.phone, start, '', a.phone, now, now, 0, 0, '',
        '=HYPERLINK("' + sheetUrl_(file.getId()) + '","Open ↗")', file.getId()]]);
      f = { sh: sh, row: row, v: sh.getRange(row, 1, 1, LI.W).getValues()[0] };
    } else {
      const v = f.v, r = f.row;
      if (addr1) sh.getRange(r, LI.A1).setValue(addr1);
      if (addr1) sh.getRange(r, LI.A2).setValue(addr2);
      if (/^\d{6}$/.test(pin)) sh.getRange(r, LI.PIN).setValue(pin);
      if (start && parseNo_(start)) {
        const last = String(v[LI.LAST - 1]);
        const L = parseNo_(last), S = parseNo_(start);
        if (!L || L.p !== S.p || S.n > L.n) sh.getRange(r, LI.START).setValue(start);
      }
      const phones = phonesIn_(v[LI.PHONES - 1]); if (phones.indexOf(a.phone) < 0) { phones.push(a.phone); sh.getRange(r, LI.PHONES).setValue(phones.join(', ')); }
      sh.getRange(r, LI.ACTIVE).setValue(now);
      if (!String(v[LI.SHEETID - 1])) {
        const file = createDealerSheet_({ code: a.code, name: String(v[1]) });
        sh.getRange(r, LI.LINK, 1, 2).setValues([['=HYPERLINK("' + sheetUrl_(file.getId()) + '","Open ↗")', file.getId()]]);
      }
      f.v = sh.getRange(r, 1, 1, LI.W).getValues()[0];
    }
  } finally { lock.releaseLock(); }
  return { ok: true, profile: profileOf_(f.v), settings: settings_(), history: history_(String(f.v[LI.SHEETID - 1]), 300) };
}

function init_(b) {
  const a = auth_(b.code, b.phone); if (!a.ok) return a;
  const f = liFind_(a.code);
  if (!f.v) return { ok: true, needsProfile: true, settings: settings_() };
  try { f.sh.getRange(f.row, LI.ACTIVE).setValue(now_()); } catch (err) {}
  return { ok: true, profile: profileOf_(f.v), settings: settings_() };
}

function historyApi_(b) {
  const a = auth_(b.code, b.phone); if (!a.ok) return a;
  const f = liFind_(a.code); if (!f.v) return { ok: true, history: [] };
  return { ok: true, history: history_(String(f.v[LI.SHEETID - 1]), Math.min(Number(b.limit) || 300, 600)) };
}
function history_(sheetId, max) {
  if (!sheetId) return [];
  try {
    const sh = SpreadsheetApp.openById(sheetId).getSheetByName('MY SALES'); if (!sh) return [];
    const last = sh.getLastRow(); if (last < 2) return [];
    const n = Math.min(last - 1, 3000), vals = sh.getRange(last - n + 1, DS_W, n, 1).getValues(), out = [];
    for (let i = vals.length - 1; i >= 0 && out.length < max; i--) { const s = String(vals[i][0]); if (s.charAt(0) === '{') { try { const o = JSON.parse(s); o.synced = true; out.push(o); } catch (err) {} } }
    return out;
  } catch (err) { return []; }
}

/* ------------------------------ save bills ------------------------------ */
function sync_(b) {
  const a = auth_(b.code, b.phone); if (!a.ok) return a;
  const ops = Array.isArray(b.ops) ? b.ops : [];
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(28000)) return { ok: false, retry: true };
  try {
    const f = liFind_(a.code);
    if (!f.v) return { ok: false, needsProfile: true, error: 'Please log in again.' };
    const shS = sheet_(SH.SALES), seen = recentIds_(shS), recv = now_();
    const dealerName = String(f.v[LI.NAME - 1]);
    const sales = [], mine = [], done = [];
    let lastNo = String(f.v[LI.LAST - 1]), lastDate = ymdOf_(f.v[LI.LASTDATE - 1]), nBills = 0, total = 0;
    ops.forEach(op => {
      const bill = op && op.bill;
      if (!bill || !bill.id) { if (op && op.id) done.push(op.id); return; }
      if (seen.has(String(bill.id))) { done.push(op.id); return; }
      seen.add(String(bill.id));
      const L = Array.isArray(bill.lines) ? bill.lines : [], cust = bill.customer || {};
      const json = JSON.stringify(bill.data || {});
      L.forEach((l, i) => {
        sales.push([recv, bill.date, bill.time, a.code, dealerName, bill.no, cust.name || '', cust.phone || '', l.code || '', l.name || '', l.brand || '',
          Number(l.qty) || 1, num_(l.mrp), num_(l.gross), num_(l.disc), num_(l.taxable), num_(l.cg), num_(l.sg), num_(l.total),
          i === 0 ? num_(bill.payable) : '', a.phone, bill.id]);
        mine.push([bill.date, bill.time, bill.no, cust.name || '', cust.phone || '', l.code || '', l.name || '', l.brand || '', Number(l.qty) || 1,
          num_(l.mrp), num_(l.disc), num_(l.taxable), num_(l.cg), num_(l.sg), num_(l.total), i === 0 ? num_(bill.payable) : '', i === 0 ? json : '']);
      });
      lastNo = laterNo_(lastNo, String(bill.no));
      if (String(bill.date) > lastDate) lastDate = String(bill.date);
      nBills++; total += Number(bill.payable) || 0;
      done.push(op.id);
    });
    if (sales.length) shS.getRange(Math.max(2, shS.getLastRow() + 1), 1, sales.length, SALES_W).setValues(sales);
    if (mine.length) appendDealerSheet_(f, mine);
    const r = f.row, sh = f.sh;
    if (nBills) {
      const st = sh.getRange(r, LI.LAST, 1, 1); st.setValue(lastNo);
      sh.getRange(r, LI.BILLS, 1, 3).setValues([[(Number(f.v[LI.BILLS - 1]) || 0) + nBills, num_((Number(f.v[LI.TOTAL - 1]) || 0) + total), lastDate]]);
    }
    sh.getRange(r, LI.ACTIVE).setValue(recv);
    return { ok: true, done: done, lastNo: lastNo };
  } finally { lock.releaseLock(); }
}
function recentIds_(sh) {
  const last = sh.getLastRow(); if (last < 2) return new Set();
  const from = Math.max(2, last - CFG.RECENT_ID_CHECK + 1);
  return new Set(sh.getRange(from, SALES_W, last - from + 1, 1).getValues().map(r => String(r[0])));
}
function appendDealerSheet_(f, rows) {
  let id = String(f.v[LI.SHEETID - 1]), file = null;
  try { if (id) file = SpreadsheetApp.openById(id); } catch (err) { file = null; }
  if (!file) {
    file = createDealerSheet_({ code: String(f.v[0]), name: String(f.v[1]) });
    f.sh.getRange(f.row, LI.LINK, 1, 2).setValues([['=HYPERLINK("' + sheetUrl_(file.getId()) + '","Open ↗")', file.getId()]]);
  }
  const sh = file.getSheetByName('MY SALES') || file.getSheets()[0];
  sh.getRange(Math.max(2, sh.getLastRow() + 1), 1, rows.length, DS_W).setValues(rows);
}

/* ------------------------------ dealer sheet ------------------------------ */
function createDealerSheet_(d) {
  const file = SpreadsheetApp.create(d.name + ' (' + d.code + ') · Sales');
  file.setSpreadsheetTimeZone(CFG.TZ);
  const s = file.getSheets()[0].setName('MY SALES');
  s.getRange(1, 1, 1, DS_W).setValues([DS_HEAD]);
  headStyle_(s, DS_W);
  s.getRange('A:A').setNumberFormat('dd-mmm-yyyy');
  ['B:F', 'Q:Q'].forEach(a => s.getRange(a).setNumberFormat('@'));
  s.getRange('J:P').setNumberFormat(INR2);
  [100, 60, 90, 160, 110, 150, 220, 110, 45, 95, 90, 100, 85, 85, 100, 105, 60].forEach((w, i) => s.setColumnWidth(i + 1, w));
  s.setFrozenRows(1); s.hideColumns(DS_W);

  const sum = file.insertSheet('SUMMARY', 0);
  sum.setHiddenGridlines(true);
  sum.getRange('A1:F32').setBackground(C.bg);
  [20, 200, 200, 200, 200, 20].forEach((w, i) => sum.setColumnWidth(i + 1, w));
  sum.getRange('B2:E2').merge().setValue(d.name).setBackground(C.ink).setFontColor(C.white).setFontSize(18).setFontWeight('bold');
  sum.getRange('B3:E3').merge().setFormula('="Dealer Code ' + d.code + '  ·  Live summary  ·  "&TEXT(NOW(),"dd mmm yyyy, hh:mm AM/PM")').setBackground(C.ink).setFontColor('#D1D5DB').setFontSize(9);
  sum.setRowHeight(2, 40); sum.setRowHeight(3, 22);
  const S = "'MY SALES'!", M = '">="&(EOMONTH(TODAY(),-1)+1)';
  [['B6:B8', "TODAY'S SALES", '=SUMIFS(' + S + 'P:P,' + S + 'A:A,TODAY())', INR],
   ['C6:C8', "TODAY'S BILLS", '=COUNTIFS(' + S + 'A:A,TODAY(),' + S + 'P:P,"<>")', '0'],
   ['D6:D8', 'THIS MONTH', '=SUMIFS(' + S + 'P:P,' + S + 'A:A,' + M + ')', INR],
   ['E6:E8', 'WATCHES · MONTH', '=SUMIFS(' + S + 'I:I,' + S + 'A:A,' + M + ')', '0'],
   ['B10:B12', 'TOTAL SALES', '=SUM(' + S + 'P2:P)', INR],
   ['C10:C12', 'TOTAL BILLS', '=COUNT(' + S + 'P2:P)', '0'],
   ['D10:D12', 'GST (CGST+SGST)', '=SUM(' + S + 'M2:N)', INR],
   ['E10:E12', 'DISCOUNT GIVEN', '=SUM(' + S + 'K2:K)', INR]].forEach(c => card_(sum, c[0], c[1], c[2], c[3], ''));
  sum.getRange('B14:E14').merge().setValue('LATEST BILLS').setFontWeight('bold').setFontColor(C.ink2);
  sum.getRange('B15:E15').setValues([['Date', 'Bill No', 'Customer', 'Amount']]).setBackground(C.ink).setFontColor(C.white).setFontWeight('bold').setFontSize(9);
  sum.getRange('B16').setFormula('=IFERROR(QUERY(' + S + 'A2:P,"select A, C, D, P where P is not null order by A desc, B desc limit 15",0),"No bills yet")');
  sum.getRange('B16:B30').setNumberFormat('dd-mmm-yyyy'); sum.getRange('E16:E30').setNumberFormat(INR2);
  sum.getRange('B16:E30').setBackground(C.white);

  const fl = DriveApp.getFileById(file.getId());
  try { fl.moveTo(folder_(CFG.DEALER_FOLDER, 'FOLDER_ID')); } catch (err) {}
  if (CFG.SHARE_DEALER_SHEETS) { try { fl.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {} }
  return file;
}
function folder_(name, key) {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty(key);
  if (id) { try { return DriveApp.getFolderById(id); } catch (err) {} }
  const it = DriveApp.getFoldersByName(name), folder = it.hasNext() ? it.next() : DriveApp.createFolder(name);
  props.setProperty(key, folder.getId());
  return folder;
}

/* ------------------------------ stock list ------------------------------ */
function readStock_() {
  const sh = sheet_(SH.STOCK), last = sh.getLastRow();
  if (last < STOCK.FIRST_ROW) return [];
  const width = Math.max(STOCK.COL_CODE, STOCK.COL_NAME, STOCK.COL_MRP, STOCK.COL_BRAND);
  const rg = sh.getRange(STOCK.FIRST_ROW, 1, last - STOCK.FIRST_ROW + 1, width), disp = rg.getDisplayValues(), vals = rg.getValues();
  const out = [], seen = {};
  for (let i = 0; i < disp.length; i++) {
    const raw = vals[i][STOCK.COL_CODE - 1], shown = String(disp[i][STOCK.COL_CODE - 1]).trim();
    const code = (typeof raw === 'number' ? (/^\d+$/.test(shown) ? shown : raw.toFixed(0)) : String(raw)).replace(/[ ​-‍⁠﻿]/g, '').trim();
    if (!code) continue;
    const key = normCode_(code); if (!key || seen[key]) continue;        // repeated code → first row wins
    const mv = vals[i][STOCK.COL_MRP - 1];
    const mrp = typeof mv === 'number' ? num_(mv) : (Number(String(disp[i][STOCK.COL_MRP - 1]).replace(/[^0-9.]/g, '')) || 0);
    if (!mrp && !/\d/.test(code)) continue;                              // header-like row
    seen[key] = 1;
    out.push([code, String(disp[i][STOCK.COL_NAME - 1]).trim() || code, mrp, String(disp[i][STOCK.COL_BRAND - 1]).trim()]);
  }
  return out;
}
function catalog_(v) {
  const cache = CacheService.getScriptCache();
  let ver = cache.get('cat_v'), items = null;
  if (ver) { if (v && v === ver) return { ok: true, same: true, v: ver }; items = bigGet_('cat'); }
  if (!items) {
    items = readStock_();
    ver = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(items))).slice(0, 16);
    bigPut_('cat', items, CFG.CATALOG_CACHE_SEC); cache.put('cat_v', ver, CFG.CATALOG_CACHE_SEC);
    if (v && v === ver) return { ok: true, same: true, v: ver };
  }
  return { ok: true, v: ver, items: items };
}
function lookup_(code) {
  const n = normCode_(code); if (!n) return { ok: false };
  const sh = sheet_(SH.STOCK), last = sh.getLastRow();
  if (last >= STOCK.FIRST_ROW) {                       // fast path: exact cell search
    const hit = sh.getRange(STOCK.FIRST_ROW, STOCK.COL_CODE, last - STOCK.FIRST_ROW + 1, 1).createTextFinder(String(code).trim()).matchEntireCell(true).matchCase(false).findNext();
    if (hit) {
      const r = hit.getRow(), w = Math.max(STOCK.COL_CODE, STOCK.COL_NAME, STOCK.COL_MRP, STOCK.COL_BRAND);
      const d = sh.getRange(r, 1, 1, w).getDisplayValues()[0], vv = sh.getRange(r, 1, 1, w).getValues()[0];
      const mv = vv[STOCK.COL_MRP - 1];
      return { ok: true, item: [d[STOCK.COL_CODE - 1].trim(), d[STOCK.COL_NAME - 1].trim() || d[STOCK.COL_CODE - 1].trim(),
        typeof mv === 'number' ? num_(mv) : (Number(String(d[STOCK.COL_MRP - 1]).replace(/[^0-9.]/g, '')) || 0), d[STOCK.COL_BRAND - 1].trim()] };
    }
  }
  const z = zKey_(n);                                   // slow path: cleaned-up comparison
  const item = readStock_().find(r => { const c = normCode_(r[0]); return c === n || (z && zKey_(c) === z); });
  return { ok: true, item: item || null };
}
function bigPut_(key, obj, sec) {
  const s = JSON.stringify(obj), parts = {}; let k = 0;
  for (let i = 0; i < s.length; i += 90000) parts[key + '_' + (k++)] = s.slice(i, i + 90000);
  parts[key + '_n'] = String(k);
  try { CacheService.getScriptCache().putAll(parts, sec); } catch (err) {}
}
function bigGet_(key) {
  const c = CacheService.getScriptCache(), n = c.get(key + '_n'); if (n === null) return null;
  const keys = []; for (let i = 0; i < +n; i++) keys.push(key + '_' + i);
  const got = c.getAll(keys); if (!keys.every(k => got[k] != null)) return null;
  try { return JSON.parse(keys.map(k => got[k]).join('')); } catch (err) { return null; }
}

/* ------------------------------ settings ------------------------------ */
function settings_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('st');
  if (hit) return JSON.parse(hit);
  const map = readSettingsMap_();
  const g = (label) => map[label] !== undefined ? map[label] : SETTINGS_DEF.find(d => d[0] === label)[1];
  const yes = v => /^y/i.test(String(v).trim());
  const st = {
    cg: Number(String(g('CGST %')).replace(/[^0-9.]/g, '')) || 0,
    sg: Number(String(g('SGST %')).replace(/[^0-9.]/g, '')) || 0,
    mode: /top|add|extra|excl/i.test(String(g('GST calculation'))) ? 'excl' : 'incl',
    showGst: yes(g('Show GST on bill')),
    title: String(g('Bill title')).trim() || 'BILL',
    sub: String(g('Line under dealer name')).trim(),
    showUid: yes(g('Show EAN / UID on bill')),
    repeat: /warn/i.test(String(g('Same code scanned again'))) ? 'warn' : 'add',
    chips: String(g('Discount buttons (%)')).split(/[,\s]+/).map(Number).filter(x => x > 0 && x <= 100).slice(0, 8),
    terms: [1, 2, 3, 4, 5].map(i => String(g('Terms line ' + i)).trim()).filter(Boolean),
    thanks: String(g('Thank-you line')).trim(),
    wa: String(g('WhatsApp message')).trim()
  };
  try { cache.put('st', JSON.stringify(st), 120); } catch (err) {}
  return st;
}
function readSettingsMap_() {
  const sh = ss_().getSheetByName(SH.DASH), map = {};
  if (!sh) return map;
  sh.getRange(SET_ROW, SET_COL, 40, 2).getDisplayValues().forEach(r => { const k = String(r[0]).trim(); if (k) map[k] = r[1]; });
  return map;
}

function onEdit(e) {
  try {
    const n = e.range.getSheet().getName(), c = CacheService.getScriptCache();
    if (n === SH.DEALERS) c.remove('dl');
    if (n === SH.STOCK) c.remove('cat_v');
    if (n === SH.DASH) c.remove('st');
  } catch (err) {}
}

/* =============================== MONTH END =============================== */
/** Dealer (from the app): PDF of the period + clear those rows from the dealer's own sheet. SALES is never touched. */
function dealerMonthEnd_(b) {
  const a = auth_(b.code, b.phone); if (!a.ok) return a;
  const from = ymdOf_(b.from), to = ymdOf_(b.to);
  if (!from || !to || from > to) return { ok: false, error: 'Choose a valid From and To date.' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(28000)) return { ok: false, error: 'Server busy, please try again.' };
  try {
    const f = liFind_(a.code); if (!f.v) return { ok: false, error: 'Profile not found.' };
    const r = monthEndCore_(f.v, from, to, true);
    if (!r.ok || !r.blob) return r;
    return { ok: true, name: r.name, bills: r.bills, lines: r.lines, total: r.total, url: r.url, pdf: Utilities.base64Encode(r.blob.getBytes()) };
  } finally { lock.releaseLock(); }
}

function monthEndCore_(v, from, to, clear) {
  const p = profileOf_(v), id = String(v[LI.SHEETID - 1]);
  if (!id) return { ok: false, error: 'No sheet for this dealer yet.' };
  const sh = SpreadsheetApp.openById(id).getSheetByName('MY SALES'), last = sh.getLastRow();
  if (last < 2) return { ok: false, error: 'No bills found from ' + dmy_(from) + ' to ' + dmy_(to) + '.' };
  const data = sh.getRange(2, 1, last - 1, DS_W).getValues(), sel = [], keep = [];
  data.forEach(r => { const d = ymdOf_(r[0]); if (!String(r[2]) && !d) return; (d >= from && d <= to ? sel : keep).push(r); });
  if (!sel.length) return { ok: false, error: 'No bills found from ' + dmy_(from) + ' to ' + dmy_(to) + '.' };
  const name = 'Month End ' + p.code + ' ' + dmy_(from) + ' to ' + dmy_(to) + '.pdf';
  const blob = Utilities.newBlob(reportHtml_(p, from, to, sel), 'text/html', 'report.html').getAs('application/pdf').setName(name);
  const file = folder_(CFG.REPORT_FOLDER, 'REPORT_FOLDER_ID').createFile(blob);
  if (clear) {
    sh.getRange(2, 1, last - 1, DS_W).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, DS_W).setValues(keep);
  }
  const bills = sel.filter(r => r[15] !== '' && r[15] !== null).length;
  const total = sel.reduce((s, r) => s + (Number(r[15]) || 0), 0);
  return { ok: true, name: name, blob: blob, url: file.getUrl(), bills: bills, lines: sel.length, total: num_(total) };
}

function reportHtml_(p, from, to, rows) {
  let qty = 0, price = 0, disc = 0, tax = 0, cg = 0, sg = 0, net = 0, bills = 0;
  rows.forEach(r => { qty += Number(r[8]) || 0; price += (Number(r[9]) || 0) * (Number(r[8]) || 1); disc += Number(r[10]) || 0; tax += Number(r[11]) || 0; cg += Number(r[12]) || 0; sg += Number(r[13]) || 0; if (r[15] !== '') { bills++; net += Number(r[15]) || 0; } });
  rows.sort((x, y) => (ymdOf_(x[0]) + String(x[1])).localeCompare(ymdOf_(y[0]) + String(y[1])));
  const td = 'style="border-bottom:1px solid #e5e7eb;padding:5px 6px;font-size:9.5px"';
  const tdr = 'style="border-bottom:1px solid #e5e7eb;padding:5px 6px;font-size:9.5px;text-align:right"';
  const lines = rows.map(r => '<tr><td ' + td + '>' + dmy_(ymdOf_(r[0])) + '</td><td ' + td + '>' + esc_(r[2]) + '</td><td ' + td + '>' + esc_(r[3]) + '</td><td ' + td + '>' + esc_(r[4]) + '</td><td ' + td + '>' + esc_(r[6]) +
    '</td><td ' + td + '>' + esc_(r[7]) + '</td><td ' + tdr + '>' + esc_(r[8]) + '</td><td ' + tdr + '>' + money_(r[14]) + '</td><td ' + tdr + '><b>' + (r[15] !== '' ? money_(r[15]) : '') + '</b></td></tr>').join('');
  const th = 'style="background:#111827;color:#fff;padding:6px;font-size:9.5px;text-align:left"', thr = 'style="background:#111827;color:#fff;padding:6px;font-size:9.5px;text-align:right"';
  const box = (l, v) => '<td style="border:1px solid #e5e7eb;padding:8px 10px;width:25%"><div style="font-size:8.5px;color:#6b7280;font-weight:bold">' + l + '</div><div style="font-size:14px;font-weight:bold;margin-top:2px">' + v + '</div></td>';
  return '<html><body style="font-family:Arial,Helvetica,sans-serif;color:#111827">' +
    '<div style="text-align:center"><div style="font-size:22px;font-weight:bold">' + esc_(p.name) + '</div><div style="font-size:10px;letter-spacing:2px;color:#6b7280;margin-top:2px">AUTHORISED DEALER</div>' +
    '<div style="font-size:10px;color:#374151;margin-top:6px">' + esc_([p.addr1, p.addr2].filter(String).join(', ')) + (p.pin ? ' – ' + esc_(p.pin) : '') + (p.phone ? ' · Ph: ' + esc_(p.phone) : '') + ' · Code: ' + esc_(p.code) + '</div></div>' +
    '<div style="margin:14px 0 8px;padding:8px 10px;background:#f3f4f6;font-size:12px;font-weight:bold">MONTH-END SALES REPORT · ' + dmy_(from) + ' to ' + dmy_(to) + '</div>' +
    '<table style="width:100%;border-collapse:collapse;margin-bottom:10px"><tr>' + box('BILLS', bills) + box('WATCHES SOLD', qty) + box('TOTAL MRP', money_(price)) + box('DISCOUNT', money_(disc)) + '</tr><tr>' +
    box('TAXABLE VALUE', money_(tax)) + box('CGST', money_(cg)) + box('SGST', money_(sg)) + box('NET SALES', money_(net)) + '</tr></table>' +
    '<table style="width:100%;border-collapse:collapse"><tr><th ' + th + '>Date</th><th ' + th + '>Bill No</th><th ' + th + '>Customer</th><th ' + th + '>Mobile</th><th ' + th + '>Product</th><th ' + th + '>Brand</th><th ' + thr + '>Qty</th><th ' + thr + '>Amount</th><th ' + thr + '>Bill Total</th></tr>' + lines + '</table>' +
    '<div style="margin-top:12px;font-size:8.5px;color:#6b7280">Generated on ' + Utilities.formatDate(new Date(), CFG.TZ, 'dd-MM-yyyy HH:mm') + '</div></body></html>';
}

/* --- Admin month end (menu) --- */
function openMonthEnd() {
  const sh = sheet_(SH.LOGIN), last = sh.getLastRow();
  const dealers = last >= 2 ? sh.getRange(2, 1, last - 1, 2).getDisplayValues().filter(r => r[0]) : [];
  const t = new Date(), first = Utilities.formatDate(new Date(t.getFullYear(), t.getMonth(), 1), CFG.TZ, 'yyyy-MM-dd'), today = today_();
  const opts = '<option value="ALL">All dealers — summary report</option>' + dealers.map(r => '<option value="' + esc_(r[0]) + '">' + esc_(r[1] + ' (' + r[0] + ')') + '</option>').join('');
  const html = '<div style="font-family:Arial;font-size:13px;padding:4px">' +
    '<label>From<br><input type="date" id="f" value="' + first + '" style="width:100%;padding:6px;margin:4px 0 10px"></label>' +
    '<label>To<br><input type="date" id="t" value="' + today + '" style="width:100%;padding:6px;margin:4px 0 10px"></label>' +
    '<label>Dealer<br><select id="d" style="width:100%;padding:6px;margin:4px 0 10px">' + opts + '</select></label>' +
    '<label><input type="checkbox" id="c"> Also clear these bills from the dealer sheet(s) <small>(SALES is never cleared)</small></label>' +
    '<button id="b" style="margin-top:14px;width:100%;padding:10px;background:#111827;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer">Create Month-End PDF</button>' +
    '<div id="o" style="margin-top:12px;line-height:1.6"></div></div>' +
    '<script>document.getElementById("b").onclick=function(){var b=this;b.disabled=true;b.textContent="Working… please wait";' +
    'google.script.run.withSuccessHandler(function(h){document.getElementById("o").innerHTML=h;b.disabled=false;b.textContent="Create Month-End PDF";})' +
    '.withFailureHandler(function(e){document.getElementById("o").textContent="Error: "+e.message;b.disabled=false;b.textContent="Create Month-End PDF";})' +
    '.adminMonthEnd(document.getElementById("f").value,document.getElementById("t").value,document.getElementById("d").value,document.getElementById("c").checked);};</script>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(380).setHeight(430), '📅 Month End');
}
function adminMonthEnd(from, to, code, clear) {
  from = ymdOf_(from); to = ymdOf_(to);
  if (!from || !to || from > to) return 'Choose a valid date range.';
  const link = (u, t) => '<a href="' + u + '" target="_blank">' + esc_(t) + '</a>';
  const lock = LockService.getScriptLock(); lock.waitLock(28000);
  try {
    if (code !== 'ALL') {
      const f = liFind_(normCode_(code)); if (!f.v) return 'Dealer not found.';
      const r = monthEndCore_(f.v, from, to, !!clear);
      return r.ok ? '✅ ' + r.bills + ' bills · ' + money_(r.total) + '<br>' + link(r.url, r.name) + (clear ? '<br>Cleared from dealer sheet.' : '') : '⚠️ ' + esc_(r.error);
    }
    const out = [summaryReport_(from, to, link)];
    if (clear) {
      const sh = sheet_(SH.LOGIN), last = sh.getLastRow(), t0 = Date.now(); let doneN = 0, skipped = 0;
      if (last >= 2) {
        const rows = sh.getRange(2, 1, last - 1, LI.W).getValues();
        for (let i = 0; i < rows.length; i++) {
          if (!rows[i][0] || !rows[i][LI.SHEETID - 1]) continue;
          if (Date.now() - t0 > 270000) { skipped = rows.length - i; break; }
          try { const r = monthEndCore_(rows[i], from, to, true); if (r.ok) { doneN++; out.push(link(r.url, r.name)); } } catch (err) {}
        }
      }
      out.push('Cleared ' + doneN + ' dealer sheet(s).' + (skipped ? ' ⏳ Time limit reached — run again to finish the remaining dealers.' : ''));
    }
    return out.join('<br>');
  } finally { lock.releaseLock(); }
}
function summaryReport_(from, to, link) {
  const sh = sheet_(SH.SALES), last = sh.getLastRow(), agg = {};
  if (last >= 2) {
    const v = sh.getRange(2, 1, last - 1, SALES_W).getValues();
    v.forEach(r => {
      const d = ymdOf_(r[1]); if (d < from || d > to) return;
      const k = String(r[3]); const a = agg[k] || (agg[k] = { name: String(r[4]), bills: 0, qty: 0, disc: 0, gst: 0, net: 0 });
      a.qty += Number(r[11]) || 0; a.disc += Number(r[14]) || 0; a.gst += (Number(r[16]) || 0) + (Number(r[17]) || 0);
      if (r[19] !== '') { a.bills++; a.net += Number(r[19]) || 0; }
    });
  }
  const keys = Object.keys(agg).sort((x, y) => agg[y].net - agg[x].net);
  if (!keys.length) return '⚠️ No sales from ' + dmy_(from) + ' to ' + dmy_(to) + '.';
  const T = { bills: 0, qty: 0, disc: 0, gst: 0, net: 0 };
  const td = 'style="border-bottom:1px solid #e5e7eb;padding:6px;font-size:10px"', tdr = 'style="border-bottom:1px solid #e5e7eb;padding:6px;font-size:10px;text-align:right"';
  const rows = keys.map(k => { const a = agg[k]; ['bills', 'qty', 'disc', 'gst', 'net'].forEach(x => T[x] += a[x]);
    return '<tr><td ' + td + '>' + esc_(k) + '</td><td ' + td + '>' + esc_(a.name) + '</td><td ' + tdr + '>' + a.bills + '</td><td ' + tdr + '>' + a.qty + '</td><td ' + tdr + '>' + money_(a.disc) + '</td><td ' + tdr + '>' + money_(a.gst) + '</td><td ' + tdr + '><b>' + money_(a.net) + '</b></td></tr>'; }).join('');
  const th = 'style="background:#111827;color:#fff;padding:6px;font-size:10px;text-align:left"';
  const html = '<html><body style="font-family:Arial;color:#111827"><div style="font-size:18px;font-weight:bold">Dealer Sales Summary</div><div style="font-size:11px;color:#6b7280;margin:4px 0 12px">' + dmy_(from) + ' to ' + dmy_(to) + '</div>' +
    '<table style="width:100%;border-collapse:collapse"><tr><th ' + th + '>Code</th><th ' + th + '>Dealer</th><th ' + th + '>Bills</th><th ' + th + '>Watches</th><th ' + th + '>Discount</th><th ' + th + '>GST</th><th ' + th + '>Net Sales</th></tr>' + rows +
    '<tr><td ' + td + '></td><td ' + td + '><b>TOTAL</b></td><td ' + tdr + '><b>' + T.bills + '</b></td><td ' + tdr + '><b>' + T.qty + '</b></td><td ' + tdr + '><b>' + money_(T.disc) + '</b></td><td ' + tdr + '><b>' + money_(T.gst) + '</b></td><td ' + tdr + '><b>' + money_(T.net) + '</b></td></tr></table></body></html>';
  const name = 'Dealer Summary ' + dmy_(from) + ' to ' + dmy_(to) + '.pdf';
  const file = folder_(CFG.REPORT_FOLDER, 'REPORT_FOLDER_ID').createFile(Utilities.newBlob(html, 'text/html', 'r.html').getAs('application/pdf').setName(name));
  return '✅ ' + keys.length + ' dealers · ' + T.bills + ' bills · ' + money_(T.net) + '<br>' + link(file.getUrl(), name);
}

/* =============================== SETUP =============================== */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('⚡ AKAI Billing')
    .addItem('🚀 Setup / Repair', 'setup')
    .addItem('📊 Rebuild Dashboard (keeps settings)', 'buildDashboard')
    .addItem('📅 Month End…', 'openMonthEnd')
    .addItem('🔄 Refresh stock list now', 'refreshStock')
    .addItem('📁 Open dealer sheets folder', 'openFolder')
    .addToUi();
}
function refreshStock() { CacheService.getScriptCache().removeAll(['cat_v', 'dl', 'st']); toast_('Stock list, dealer list and settings refreshed.'); }

function setup() {
  const ss = SpreadsheetApp.getActive();
  PropertiesService.getScriptProperties().setProperty('SS_ID', ss.getId());
  ss.setSpreadsheetTimeZone(CFG.TZ);

  // DEALER LIST (you fill)
  const dl = ensureSheet_(ss, SH.DEALERS, DL_HEAD);
  ['A:A', 'C:C'].forEach(a => dl.getRange(a).setNumberFormat('@'));
  [110, 240, 320, 100, 220].forEach((w, i) => dl.setColumnWidth(i + 1, w));
  dl.getRange('D2:D2000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Active', 'Blocked'], true).build());
  if (dl.getLastRow() < 2) dl.getRange(2, 1, 1, 5).setValues([['D101', 'Sample Watch Store', '9800000000, 9800000001', 'Active', 'Sample row — replace with your dealers']]);
  dl.getRange('C1').setNote('Put one or more 10-digit mobile numbers, separated by commas.\nEvery number listed can log in to this dealer account.\nYou can also add the same dealer code again on a new row with another number.');
  dl.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('Blocked').setBackground('#FEE2E2').setFontColor(C.red).setRanges([dl.getRange('D2:D2000')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('Active').setBackground('#DCFCE7').setFontColor(C.green).setRanges([dl.getRange('D2:D2000')]).build()]);

  // STOCK LIST (you fill)
  const st = ensureSheet_(ss, SH.STOCK, STOCK_HEAD);
  st.getRange('A:B').setNumberFormat('@'); st.getRange('D:E').setNumberFormat(INR2);
  [190, 260, 60, 110, 110, 120].forEach((w, i) => st.setColumnWidth(i + 1, w));
  if (st.getLastRow() < 2) st.getRange(2, 1, 3, 6).setValues([
    ['1001581824S/P', '1001581824S/P', 1, 1275, 1275, 'AP'], ['1001715022SQ/P', '1001715022SQ/P', 1, 1295, 1295, 'AP'], ['1001715122SQ/P', '1001715122SQ/P', 1, 1295, 1295, 'AP']]);
  st.getRange('A1').setNote('A = EAN / UID (scanned) · B = Variant (on bill) · D = MRP (UCP) (price) · F = Brand (on bill).\nA code repeated twice turns RED — keep each code once.');
  st.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($A2<>"",COUNTIF($A:$A,$A2)>1)')
    .setBackground('#FEE2E2').setFontColor(C.red).setRanges([st.getRange('A2:F20000')]).build()]);

  // LOGIN INFO (automatic, editable)
  const li = ensureSheet_(ss, SH.LOGIN, LI_HEAD);
  li.getRange('A:I').setNumberFormat('@'); li.getRange('P:P').setNumberFormat('@');
  li.getRange('J:K').setNumberFormat('dd-mmm-yyyy hh:mm'); li.getRange('L:L').setNumberFormat('0'); li.getRange('M:M').setNumberFormat(INR); li.getRange('N:N').setNumberFormat('dd-mmm-yyyy');
  [95, 200, 220, 200, 80, 110, 100, 100, 230, 130, 130, 60, 110, 100, 90, 120].forEach((w, i) => li.setColumnWidth(i + 1, w));
  li.hideColumns(LI.SHEETID);
  li.getRange('A1').setNote('Filled automatically when a dealer logs in.\nYou may edit Name, Address, Pin, Phone (on bill) and Bill Start No — the app picks up changes next time it opens.\nDo not edit Dealer Code or the hidden Sheet ID.');

  // SALES
  const sa = ensureSheet_(ss, SH.SALES, SALES_HEAD);
  sa.getRange('A:A').setNumberFormat('dd-mmm-yyyy hh:mm:ss'); sa.getRange('B:B').setNumberFormat('dd-mmm-yyyy');
  ['C:D', 'F:F', 'H:I', 'U:V'].forEach(a => sa.getRange(a).setNumberFormat('@'));
  sa.getRange('L:L').setNumberFormat('0'); sa.getRange('M:T').setNumberFormat(INR2);
  [140, 95, 55, 80, 170, 85, 150, 105, 150, 220, 100, 40, 95, 95, 85, 95, 80, 80, 95, 105, 100, 150].forEach((w, i) => sa.setColumnWidth(i + 1, w));
  sa.getRange('T:T').setFontWeight('bold');

  // remove the default empty tab
  ['Sheet1', 'Sheet 1'].forEach(n => { const s = ss.getSheetByName(n); if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s); });
  folder_(CFG.DEALER_FOLDER, 'FOLDER_ID'); folder_(CFG.REPORT_FOLDER, 'REPORT_FOLDER_ID');
  buildDashboard();
  [SH.DASH, SH.DEALERS, SH.STOCK, SH.LOGIN, SH.SALES].forEach((n, i) => { ss.setActiveSheet(ss.getSheetByName(n)); ss.moveActiveSheet(i + 1); });
  ss.setActiveSheet(ss.getSheetByName(SH.DASH));
  refreshStock();
  SpreadsheetApp.getUi().alert('✅ AKAI Billing is ready',
    '1. DEALER LIST → add dealer code, name and mobile numbers.\n2. STOCK LIST → paste your stock (A = EAN / UID, B = Variant, D = MRP (UCP), F = Brand).\n3. DASHBOARD → yellow cells on the right = bill settings (GST %, terms…).\n4. Deploy → New deployment → Web app · Execute as: Me · Access: Anyone → paste the URL into index.html (API_URL).',
    SpreadsheetApp.getUi().ButtonSet.OK);
}
function ensureSheet_(ss, name, head) {
  let sh = ss.getSheetByName(name); if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  headStyle_(sh, head.length); sh.setFrozenRows(1);
  return sh;
}
function headStyle_(sh, n) {
  sh.getRange(1, 1, 1, n).setBackground(C.ink).setFontColor(C.white).setFontWeight('bold').setFontSize(10).setVerticalAlignment('middle').setWrap(true);
  sh.setRowHeight(1, 34);
}

/* =============================== DASHBOARD =============================== */
function buildDashboard() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SH.DASH);
  const keep = sh ? readSettingsMap_() : {};
  if (sh) { sh.getCharts().forEach(c => sh.removeChart(c)); sh.clear(); sh.clearConditionalFormatRules(); sh.getDataRange().breakApart(); sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).clearDataValidations(); }
  else sh = ss.insertSheet(SH.DASH, 0);
  sh.setHiddenGridlines(true);
  if (sh.getMaxColumns() < 17) sh.insertColumnsAfter(sh.getMaxColumns(), 17 - sh.getMaxColumns());
  if (sh.getMaxColumns() > 17) sh.deleteColumns(18, sh.getMaxColumns() - 17);
  if (sh.getMaxRows() < 70) sh.insertRowsAfter(sh.getMaxRows(), 70 - sh.getMaxRows());
  [18, 150, 85, 118, 117, 150, 85, 150, 85, 118, 117, 118, 117, 24, 220, 270, 18].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  sh.getRange('A1:Q70').setBackground(C.bg).setFontFamily('Roboto').setFontSize(10).setVerticalAlignment('middle').setFontColor(C.ink);

  sh.setRowHeight(1, 12);
  sh.getRange('B2:M2').merge().setValue('AKAI DISTRIBUTORS  ·  DEALER BILLING DASHBOARD').setBackground(C.ink).setFontColor(C.white).setFontSize(16).setFontWeight('bold');
  sh.getRange('B3:M3').merge().setFormula('="Live  ·  "&COUNTA(\'LOGIN INFO\'!A2:A)&" dealers logged in  ·  updated "&TEXT(NOW(),"dd mmm yyyy, hh:mm AM/PM")').setBackground(C.ink).setFontColor('#D1D5DB').setFontSize(9);
  sh.setRowHeight(2, 44); sh.setRowHeight(3, 22); sh.setRowHeight(4, 10);

  const M = '">="&(EOMONTH(TODAY(),-1)+1)';
  [['B5:C7', "TODAY'S SALES", '=SUMIFS(SALES!T:T,SALES!B:B,TODAY())', INR, '=COUNTIFS(SALES!B:B,TODAY(),SALES!T:T,"<>")&" bills today"'],
   ['D5:E7', 'THIS MONTH SALES', '=SUMIFS(SALES!T:T,SALES!B:B,' + M + ')', INR, '=COUNTIFS(SALES!B:B,' + M + ',SALES!T:T,"<>")&" bills this month"'],
   ['F5:G7', 'TOTAL SALES', '=SUM(SALES!T2:T)', INR, '=COUNT(SALES!T2:T)&" bills overall"'],
   ['H5:I7', 'WATCHES SOLD · MONTH', '=SUMIFS(SALES!L:L,SALES!B:B,' + M + ')', '0', '=SUMIFS(SALES!L:L,SALES!B:B,TODAY())&" sold today"'],
   ['J5:K7', 'DEALERS', '=COUNTUNIQUE(\'DEALER LIST\'!A2:A)', '0', '=COUNTA(\'LOGIN INFO\'!A2:A)&" logged in"'],
   ['L5:M7', 'ACTIVE TODAY', '=IFERROR(COUNTUNIQUE(FILTER(SALES!D2:D,SALES!B2:B=TODAY())),0)', '0', '="dealers billed today"'],
   ['B9:C11', 'GST · MONTH', '=SUMIFS(SALES!Q:Q,SALES!B:B,' + M + ')+SUMIFS(SALES!R:R,SALES!B:B,' + M + ')', INR, '="CGST + SGST collected"'],
   ['D9:E11', 'DISCOUNT · MONTH', '=SUMIFS(SALES!O:O,SALES!B:B,' + M + ')', INR, '=IFERROR(TEXT(SUMIFS(SALES!O:O,SALES!B:B,' + M + ')/SUMIFS(SALES!N:N,SALES!B:B,' + M + '),"0.0%"),"0%")&" of MRP"'],
   ['F9:G11', 'AVG BILL VALUE', '=IFERROR(SUM(SALES!T2:T)/COUNT(SALES!T2:T),0)', INR, '="per bill"'],
   ['H9:I11', 'CUSTOMERS', '=IFERROR(COUNTUNIQUE(FILTER(SALES!H2:H,SALES!H2:H<>"")),0)', '0', '="unique mobile numbers"'],
   ['J9:K11', 'YESTERDAY', '=SUMIFS(SALES!T:T,SALES!B:B,TODAY()-1)', INR, '=COUNTIFS(SALES!B:B,TODAY()-1,SALES!T:T,"<>")&" bills"'],
   ['L9:M11', 'LAST MONTH', '=SUMIFS(SALES!T:T,SALES!B:B,">="&(EOMONTH(TODAY(),-2)+1),SALES!B:B,"<="&EOMONTH(TODAY(),-1))', INR, '="previous month total"']
  ].forEach(k => card_(sh, k[0], k[1], k[2], k[3], k[4]));
  [5, 9].forEach(r => { sh.setRowHeight(r, 24); sh.setRowHeight(r + 1, 38); sh.setRowHeight(r + 2, 22); });
  sh.setRowHeight(8, 10); sh.setRowHeight(12, 14);

  section_(sh, 'B13:D13', 'LAST 14 DAYS'); section_(sh, 'E13:M13', 'DAILY SALES TREND');
  tableHead_(sh, 'B14:D14', ['Date', 'Bills', 'Sales']);
  sh.getRange('B15').setFormula('=ARRAYFORMULA(TODAY()-SEQUENCE(14,1,13,-1))');
  sh.getRange('C15').setFormula('=ARRAYFORMULA(COUNTIFS(SALES!B:B,B15:B28,SALES!T:T,"<>"))');
  sh.getRange('D15').setFormula('=ARRAYFORMULA(SUMIF(SALES!B:B,B15:B28,SALES!T:T))');
  sh.getRange('B15:B28').setNumberFormat('ddd, dd mmm'); sh.getRange('C15:C28').setHorizontalAlignment('center'); sh.getRange('D15:D28').setNumberFormat(INR);
  body_(sh, 'B15:D28');
  sh.insertChart(sh.newChart().setChartType(Charts.ChartType.COLUMN).addRange(sh.getRange('B14:B28')).addRange(sh.getRange('D14:D28'))
    .setNumHeaders(1).setPosition(14, 5, 6, 2).setOption('legend', { position: 'none' }).setOption('colors', [C.ink2])
    .setOption('backgroundColor', C.white).setOption('chartArea', { left: 70, top: 20, width: '88%', height: '72%' })
    .setOption('vAxis', { format: '₹#,##0', gridlines: { color: '#EEF0F3' }, textStyle: { color: C.muted, fontSize: 10 } })
    .setOption('hAxis', { textStyle: { color: C.muted, fontSize: 10 }, format: 'dd MMM' }).setOption('width', 1000).setOption('height', 322).build());
  for (let r = 14; r <= 28; r++) sh.setRowHeight(r, 21);
  sh.setRowHeight(29, 14);

  const MD = 'date \'"&TEXT(EOMONTH(TODAY(),-1)+1,"yyyy-mm-dd")&"\'';
  section_(sh, 'B30:E30', 'TOP DEALERS · THIS MONTH'); section_(sh, 'H30:M30', 'TOP SELLING WATCHES · THIS MONTH');
  tableHead_(sh, 'B31:E31', ['Dealer', 'Bills', 'Sales', 'Share']);
  tableHead_(sh, 'H31:K31', ['Product', 'Qty', 'Sales', '']);
  sh.getRange('L31:M31').merge().setValue('Brand').setBackground(C.ink).setFontColor(C.white).setFontWeight('bold').setFontSize(9);
  sh.getRange('B32').setFormula('=IFERROR(QUERY(SALES!A2:V,"select E, count(T), sum(T) where B >= ' + MD + ' and T is not null group by E order by sum(T) desc limit 10 label count(T) \'\', sum(T) \'\'",0),"No sales yet this month")');
  sh.getRange('H32').setFormula('=IFERROR(QUERY(SALES!A2:V,"select J, sum(L), sum(S) where B >= ' + MD + ' and J is not null group by J order by sum(L) desc limit 10 label sum(L) \'\', sum(S) \'\'",0),"No sales yet this month")');
  for (let r = 32; r <= 41; r++) {
    sh.getRange('E' + r).setFormula('=IF(D' + r + '="","",SPARKLINE(D' + r + ',{"charttype","bar";"max",MAX($D$32:$D$41);"color1","' + C.red + '"}))');
    sh.getRange('K' + r).setFormula('=IF(J' + r + '="","",SPARKLINE(J' + r + ',{"charttype","bar";"max",MAX($J$32:$J$41);"color1","' + C.ink2 + '"}))');
    sh.getRange('L' + r + ':M' + r).merge().setFormula('=IF(H' + r + '="","",IFERROR(INDEX(SALES!K:K,MATCH(H' + r + ',SALES!J:J,0)),""))');
    sh.setRowHeight(r, 22);
  }
  sh.getRange('C32:C41').setHorizontalAlignment('center'); sh.getRange('I32:I41').setHorizontalAlignment('center');
  sh.getRange('D32:D41').setNumberFormat(INR); sh.getRange('J32:J41').setNumberFormat(INR); sh.getRange('L32:M41').setHorizontalAlignment('center').setFontColor(C.muted);
  body_(sh, 'B32:E41'); body_(sh, 'H32:M41');
  sh.setRowHeight(42, 14);

  section_(sh, 'B43:F43', 'DEALERS — NO BILL IN 7+ DAYS'); section_(sh, 'H43:M43', 'LATEST BILLS');
  tableHead_(sh, 'B44:F44', ['Dealer', 'Code', 'Phone', 'Last Bill', '']);
  tableHead_(sh, 'H44:M44', ['Customer', 'Bill No', 'Amount', 'Dealer', 'Mobile', 'Received']);
  sh.getRange('B45').setFormula('=IFERROR(FILTER({\'LOGIN INFO\'!B2:B,\'LOGIN INFO\'!A2:A,\'LOGIN INFO\'!F2:F,\'LOGIN INFO\'!N2:N},\'LOGIN INFO\'!A2:A<>"",IFERROR(\'LOGIN INFO\'!N2:N*1,0)<TODAY()-7),"All dealers active 👍")');
  sh.getRange('H45').setFormula('=IFERROR(QUERY(SALES!A2:V,"select G, F, T, E, H, A where T is not null order by A desc limit 15",0),"No bills yet")');
  sh.getRange('E45:E59').setNumberFormat('dd-mmm-yyyy'); sh.getRange('J45:J59').setNumberFormat(INR2); sh.getRange('M45:M59').setNumberFormat('dd-mmm hh:mm');
  sh.getRange('C45:C59').setHorizontalAlignment('center'); sh.getRange('I45:I59').setHorizontalAlignment('center');
  body_(sh, 'B45:F59'); body_(sh, 'H45:M59');
  for (let r = 45; r <= 59; r++) sh.setRowHeight(r, 22);

  /* ---- ⚙ BILL SETTINGS (O:P) ---- */
  sh.getRange('O2:P2').merge().setValue('⚙  BILL SETTINGS').setBackground(C.red).setFontColor(C.white).setFontSize(13).setFontWeight('bold');
  sh.getRange('O3:P3').merge().setValue('Edit the yellow cells — every dealer\'s app updates within 2 minutes.').setBackground(C.red).setFontColor('#FECACA').setFontSize(9);
  const n = SETTINGS_DEF.length, vals = SETTINGS_DEF.map(d => [d[0], Object.prototype.hasOwnProperty.call(keep, d[0]) ? keep[d[0]] : d[1]]);
  const setRg = sh.getRange(SET_ROW, SET_COL, n, 2);
  setRg.setValues(vals).setBackground(C.white).setFontSize(10).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, C.line, SpreadsheetApp.BorderStyle.SOLID);
  sh.getRange(SET_ROW, SET_COL, n, 1).setFontWeight('bold').setFontColor(C.ink2);
  sh.getRange(SET_ROW, SET_COL + 1, n, 1).setBackground(C.yellow).setHorizontalAlignment('left');
  SETTINGS_DEF.forEach((d, i) => { if (d[2]) sh.getRange(SET_ROW + i, SET_COL + 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(d[2], true).build()); });

  // GST check (shows exactly how the app calculates)
  const g0 = SET_ROW + n + 1, cg = 'P' + SET_ROW, sg = 'P' + (SET_ROW + 1), mode = 'P' + (SET_ROW + 2), incl = 'NOT(REGEXMATCH(LOWER(' + mode + '),"top|add|extra|excl"))';
  sh.getRange(g0, 15, 1, 2).merge().setValue('🧮  GST CALCULATION CHECK (example)').setBackground(C.ink).setFontColor(C.white).setFontWeight('bold');
  const calc = [
    ['Example MRP', 1295],
    ['Example discount %', 10],
    ['Price after discount', '=ROUND(P' + (g0 + 1) + '*(1-P' + (g0 + 2) + '/100),2)'],
    ['Taxable value', '=IF(' + incl + ',ROUND(P' + (g0 + 3) + '/(1+(' + cg + '+' + sg + ')/100),2),P' + (g0 + 3) + ')'],
    ['CGST', '=ROUND(P' + (g0 + 4) + '*' + cg + '/100,2)'],
    ['SGST', '=IF(' + incl + ',ROUND(P' + (g0 + 3) + '-P' + (g0 + 4) + '-P' + (g0 + 5) + ',2),ROUND(P' + (g0 + 4) + '*' + sg + '/100,2))'],
    ['Bill total', '=IF(' + incl + ',P' + (g0 + 3) + ',ROUND(P' + (g0 + 4) + '+P' + (g0 + 5) + '+P' + (g0 + 6) + ',2))'],
    ['Net payable (rounded)', '=ROUND(P' + (g0 + 7) + ',0)']
  ];
  const cr = sh.getRange(g0 + 1, 15, calc.length, 2);
  cr.setValues(calc.map(c => [c[0], typeof c[1] === 'string' ? '' : c[1]])).setBackground(C.white).setBorder(true, true, true, true, true, true, C.line, SpreadsheetApp.BorderStyle.SOLID);
  calc.forEach((c, i) => { if (typeof c[1] === 'string') sh.getRange(g0 + 1 + i, 16).setFormula(c[1]); });
  sh.getRange(g0 + 1, 16, 2, 1).setBackground(C.yellow);
  sh.getRange(g0 + 1, 16, calc.length, 1).setNumberFormat(INR2).setHorizontalAlignment('right');
  sh.getRange(g0 + 2, 16).setNumberFormat('0"%"');
  sh.getRange(g0 + calc.length, 15, 1, 2).setFontWeight('bold');
  sh.getRange(g0 + calc.length + 1, 15, 1, 2).merge().setValue('Included in MRP: GST is taken out of the price.  Added on top: GST is added to the price.')
    .setFontSize(8).setFontColor(C.muted).setWrap(true);
  sh.setRowHeight(g0 + calc.length + 1, 30);
  for (let r = SET_ROW; r <= g0 + calc.length + 1; r++) if (sh.getRowHeight(r) < 21) sh.setRowHeight(r, 21);   // settings rows always readable
  sh.setFrozenRows(3);

  CacheService.getScriptCache().remove('st');
  try { recalcLoginStats_(); } catch (err) {}
}

function recalcLoginStats_() {
  const ss = ss_(), sa = ss.getSheetByName(SH.SALES), li = ss.getSheetByName(SH.LOGIN);
  if (!sa || !li || li.getLastRow() < 2) return;
  const agg = {}, last = sa.getLastRow();
  if (last >= 2) {
    const B = sa.getRange(2, 2, last - 1, 1).getValues(), D = sa.getRange(2, 4, last - 1, 1).getValues(), T = sa.getRange(2, 20, last - 1, 1).getValues();
    for (let i = 0; i < T.length; i++) {
      if (T[i][0] === '' || T[i][0] === null) continue;
      const k = String(D[i][0]), a = agg[k] || (agg[k] = { n: 0, t: 0, d: '' });
      a.n++; a.t += Number(T[i][0]) || 0; const d = ymdOf_(B[i][0]); if (d > a.d) a.d = d;
    }
  }
  const codes = li.getRange(2, 1, li.getLastRow() - 1, 1).getValues();
  li.getRange(2, LI.BILLS, codes.length, 3).setValues(codes.map(c => { const a = agg[String(c[0])]; return a ? [a.n, num_(a.t), a.d] : [0, 0, '']; }));
}

function card_(sh, a1, label, formula, fmt, sub) {
  const rg = sh.getRange(a1), r = rg.getRow(), c = rg.getColumn(), w = rg.getNumColumns();
  rg.setBackground(C.white).setBorder(true, true, true, true, false, false, C.bg, SpreadsheetApp.BorderStyle.SOLID_THICK);
  sh.getRange(r, c, 1, w).merge().setValue('   ' + label).setFontSize(8).setFontWeight('bold').setFontColor(C.muted).setVerticalAlignment('bottom');
  sh.getRange(r + 1, c, 1, w).merge().setFormula(formula).setNumberFormat(fmt).setFontSize(20).setFontWeight('bold').setFontColor(C.ink).setHorizontalAlignment('left');
  const s = sh.getRange(r + 2, c, 1, w).merge().setFontSize(9).setFontColor(C.green).setVerticalAlignment('top');
  if (sub) s.setFormula(sub);
  sh.getRange(r, c, 1, w).setBorder(true, null, null, null, null, null, C.red, SpreadsheetApp.BorderStyle.SOLID_THICK);
}
function section_(sh, a1, t) { sh.getRange(a1).merge().setValue(t).setFontWeight('bold').setFontSize(10).setFontColor(C.ink2).setVerticalAlignment('bottom'); }
function tableHead_(sh, a1, h) { sh.getRange(a1).setValues([h]).setBackground(C.ink).setFontColor(C.white).setFontWeight('bold').setFontSize(9); }
function body_(sh, a1) { sh.getRange(a1).setBackground(C.white).setBorder(null, null, true, null, null, true, '#EEF0F3', SpreadsheetApp.BorderStyle.SOLID); }

function openFolder() {
  const u1 = folder_(CFG.DEALER_FOLDER, 'FOLDER_ID').getUrl(), u2 = folder_(CFG.REPORT_FOLDER, 'REPORT_FOLDER_ID').getUrl();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput('<div style="font-family:Arial;padding:8px;line-height:2"><a href="' + u1 + '" target="_blank">📁 ' + CFG.DEALER_FOLDER + '</a><br><a href="' + u2 + '" target="_blank">📁 ' + CFG.REPORT_FOLDER + '</a></div>').setWidth(340).setHeight(110), 'Folders');
}
function toast_(m) { try { SpreadsheetApp.getActive().toast(m, 'AKAI Billing', 5); } catch (err) {} }
