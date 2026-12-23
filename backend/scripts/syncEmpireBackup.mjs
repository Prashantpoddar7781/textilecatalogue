/**
 * Bring the live Poonam books up to an Empire export without wiping the company.
 * Inserts vouchers the backup has and the books do not, and rewrites a voucher
 * that was typed with the wrong date, party, or lines so it matches the backup.
 * A prior-year copy stays prior-year, except a return already dated this year
 * (SALES GOODS RETURN 112) which is this year's voucher.
 *
 *   $env:EMPIRE_EXPORT_DIR = "$env:TEMP\poonam-empire-22dec"
 *   node backend/scripts/syncEmpireBackup.mjs
 *   node backend/scripts/syncEmpireBackup.mjs --apply
 */
import dotenv from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { PrismaClient } from '@prisma/client';
import { getStateCodeFromName, getStateFromGstin } from '../utils/gstCalculation.js';
import { postingSaleOrPurchaseAccount } from '../constants/erpTransactionPostingRules.js';
import { applyEmpireEinvoice } from '../utils/empireEinvoice.js';
import { applyEmpireMasters } from '../utils/empireMasters.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env') });

const APPLY = process.argv.includes('--apply');
const EMAIL = 'poonamcreation1012@gmail.com';
const EXPORT_DIR = process.env.EMPIRE_EXPORT_DIR || path.join(os.tmpdir(), 'poonam-empire-22dec');
const FY = '2026-04-01';
const SERIES_TSV = path.join(here, '..', 'constants', 'data', 'transactionTypes.tsv');

const SALES_INVOICE = new Set(['S1', 'S51']);
const SALES_CHALLAN = new Set(['O57', 'O59']);
const SALES_RETURN = new Set(['P3']);
const GREY_PURCHASE = new Set(['P1']);
const WORK_DESP = new Set(['O5', 'O7', 'O11', 'O12', 'O15', 'O45', 'O41']);
const WORK_REC = new Set(['P5', 'P7', 'P9', 'P11', 'P13', 'P15', 'P31', 'P45', 'J1']);
const NOTE = {
  P91: ['credit', 'sales'],
  S91: ['debit', 'sales'],
  S66: ['debit', 'tds'],
  P66: ['credit', 'tds'],
  S92: ['debit', 'purchase'],
  P92: ['credit', 'purchase']
};
const PURCHASE = new Set(['P2', 'S3', 'P95', 'P94', 'P93', 'P4', 'P6', 'P8', 'P10']);
const FAS_BANK = new Set(['B1', 'B2', 'C1', 'C2']);
const FAS_JOURNAL = new Set(['J2', 'T1', 'V1']);

const LIVE_SALES_TYPE = {
  S1: 'FINISH SALES',
  S51: 'FINISH SALES (GST)',
  O57: 'SALES CHALLAN',
  O59: 'SALES CHALLAN (NEW)',
  P3: 'SALES GOODS RETURN'
};

const prisma = new PrismaClient();
const round = (value) => Math.round((Number(value) || 0) * 100) / 100;
const num = (value) => {
  const n = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const int = (value) => Math.round(num(value));
const text = (value, max = 180) => {
  const clean = String(value || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return max ? clean.slice(0, max) : clean;
};
const norm = (value) => text(value, 0).toUpperCase();
const accountKey = (value) => norm(value).replace(/\s*\.\s*/g, '.').replace(/\s+/g, ' ');
const sameParty = (left, right) => accountKey(left) === accountKey(right);
const ymd = (value) => {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(value));
};
const parseDate = (value) => {
  const raw = text(value, 40);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return new Date(`${raw.slice(0, 10)}T12:00:00+05:30`);
  return new Date('2026-04-01T12:00:00+05:30');
};
const tag = (type, vno, remark) => {
  const note = text(remark, 500);
  return `[E:${type}:${vno}]${note ? ` ${note}` : ''}`;
};
const tagOf = (value) => {
  const match = String(value || '').match(/\[E:([A-Z0-9]+):(\d+)\]/);
  return match ? { type: match[1], vno: Number(match[2]) } : null;
};
const remarkBody = (value) => String(value || '').replace(/^\[E:[A-Z0-9]+:\d+\]\s*/, '').replace(/\s+/g, ' ').trim().toUpperCase();

function readTsv(name) {
  const file = path.join(EXPORT_DIR, `${name}.tsv`);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.length);
  const headers = lines[0].split('\t');
  return lines.slice(1).map(line => {
    const cols = line.split('\t');
    const row = {};
    headers.forEach((header, index) => { row[header] = cols[index] ?? ''; });
    return row;
  });
}

function loadSeriesNames() {
  const map = new Map();
  if (!fs.existsSync(SERIES_TSV)) return map;
  for (const line of fs.readFileSync(SERIES_TSV, 'utf8').split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue;
    const [name, code] = line.split('\t');
    if (code && name) map.set(code.trim(), name.trim());
  }
  return map;
}

function gstOf(row) {
  const vatRate = num(row.VATRATE);
  const addRate = num(row.ADD_VATRATE);
  const vatAmt = num(row.VATAMT);
  const addAmt = num(row.ADD_VATAMT);
  if (addRate > 0 || addAmt > 0) {
    return {
      gstRate: round(vatRate + addRate), cgstRate: vatRate, sgstRate: addRate, igstRate: 0,
      cgstAmount: round(vatAmt), sgstAmount: round(addAmt), igstAmount: 0, totalTax: round(vatAmt + addAmt)
    };
  }
  return {
    gstRate: vatRate, cgstRate: 0, sgstRate: 0, igstRate: vatRate,
    cgstAmount: 0, sgstAmount: 0, igstAmount: round(vatAmt), totalTax: round(vatAmt)
  };
}

function billAmounts(row, lineSum) {
  const billAmt = num(row.BILLAMT);
  const gross = num(row.grossamt);
  const finalAmt = num(row.finalamt);
  const tax = num(row.VATAMT) + num(row.ADD_VATAMT);
  const taxable = lineSum || billAmt || gross || Math.max(0, finalAmt - tax);
  const net = finalAmt || round(taxable + tax) || taxable;
  return { taxable: round(taxable), tax: round(tax), net: round(net), gross: round(gross || taxable) };
}

/** Party invoice is BILLAMT, to the rupee. finalamt is after a cash discount that is its own voucher. */
function billInvoice(row, amounts) {
  const amt = Math.round(num(row.BILLAMT));
  return amt > 0 ? amt : Math.round(amounts?.net || 0);
}

function saleBookRaw(bill, code, existing) {
  const raw = existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...existing } : {};
  if (text(bill.paid, 4).toUpperCase() === 'Y') raw.empirePaid = true;
  else delete raw.empirePaid;
  const saleCredit = SALES_CHALLAN.has(code) ? 0 : Math.round(num(bill.BILLAMT));
  if (saleCredit > 0) raw.saleCredit = saleCredit;
  return Object.keys(raw).length ? raw : undefined;
}

function priceBasis(pcs, mts, rate, amount, unit) {
  const piece = pcs * rate;
  const metre = mts * rate;
  const near = (base) => base > 0 && Math.abs(base - amount) <= 1;
  const discOf = (base) => {
    if (!(base > amount + 0.05) || base <= 0) return null;
    const pct = (base - amount) / base * 100;
    if (pct > 35) return null;
    return Math.round(pct * 10000) / 10000;
  };
  if (near(piece) && !near(metre)) return { unit: unit || 'PCS', discountPercent: 0 };
  if (near(metre)) return { unit: 'MTS', discountPercent: 0 };
  const metreDisc = discOf(metre);
  const pieceDisc = discOf(piece);
  if (metreDisc != null && pieceDisc == null) return { unit: 'MTS', discountPercent: metreDisc };
  if (pieceDisc != null && metreDisc == null) return { unit: unit || 'PCS', discountPercent: pieceDisc };
  if (metreDisc != null && pieceDisc != null) {
    return metreDisc <= pieceDisc ? { unit: 'MTS', discountPercent: metreDisc } : { unit: unit || 'PCS', discountPercent: pieceDisc };
  }
  if (/MTS|MTR|METRE|METER/i.test(unit) && mts > 0) return { unit: 'MTS', discountPercent: 0 };
  return { unit: unit || 'PCS', discountPercent: 0 };
}

function lessAdds(bill) {
  return [1, 2, 3].map(index => ({
    rate: num(bill[`LESSADD${index}RATE`]),
    amount: round(num(bill[`LESSADD${index}AMT`])),
    remark: text(bill[`LESSADD${index}RMK`], 40)
  })).filter(row => row.remark || row.amount || row.rate);
}

function applySaleAdjustments(bill, lines, gst) {
  const rows = lessAdds(bill);
  const discount = rows.find(row => /^D$/i.test(row.remark) && row.rate < 0);
  const adds = rows.filter(row => row !== discount && Math.abs(row.amount) > 0.001);
  const pct = discount ? Math.abs(discount.rate) : 0;
  const next = lines.map(line => {
    const discountAmount = pct > 0 ? round(line.amount * pct / 100) : (Number(line.discountAmount) || 0);
    return {
      ...line,
      discountPercent: pct > 0 ? pct : line.discountPercent,
      discountAmount,
      manualAddLess: 0,
      addRemark: ''
    };
  });
  if (adds.length && next.length) {
    const last = next[next.length - 1];
    last.manualAddLess = round(adds.reduce((sum, row) => sum + row.amount, 0));
    last.addRemark = adds.map(row => row.remark || 'Add / Less').join(', ');
  }
  const taxable = round(next.reduce((sum, line) => sum + line.amount - (Number(line.discountAmount) || 0) + (Number(line.manualAddLess) || 0), 0));
  const tax = gst.totalTax;
  return { lines: next, taxable, tax };
}

function saleLinesMatch(liveLines, nextLines) {
  const live = Array.isArray(liveLines) ? liveLines : [];
  const next = Array.isArray(nextLines) ? nextLines : [];
  if (live.length !== next.length) return false;
  return next.every((line, index) => {
    const row = live[index] || {};
    return Math.abs((Number(row.discountAmount) || 0) - (Number(line.discountAmount) || 0)) < 0.02
      && Math.abs((Number(row.manualAddLess) || 0) - (Number(line.manualAddLess) || 0)) < 0.02
      && Math.abs((Number(row.amount) || 0) - (Number(line.amount) || 0)) < 0.05;
  });
}

const stats = { insert: 0, update: 0, skip: 0, party: 0, journalDrop: 0, retag: 0 };
const planned = [];

async function main() {
  if (!fs.existsSync(path.join(EXPORT_DIR, 'bills.tsv'))) throw new Error(`Export not found in ${EXPORT_DIR}`);
  const user = await prisma.user.findFirst({ where: { email: EMAIL }, select: { id: true } });
  if (!user) throw new Error('Poonam company was not found');
  const userId = user.id;
  const companyName = 'POONAM CREATION';

  const seriesNames = loadSeriesNames();
  const empireSeries = new Map(readTsv('series').map(row => [text(row.SERIESCODE, 12), text(row.SERIES, 80)]));
  const seriesLabel = (code) => LIVE_SALES_TYPE[code] || seriesNames.get(code) || empireSeries.get(code) || code;

  const masters = readTsv('master');
  const bills = readTsv('bills');
  const billdet = readTsv('billdet');
  const fas = readTsv('fas');
  const recpay = readTsv('recpay');
  const typeNames = new Map(readTsv('atype').map(row => [String(int(row.ATYPE)), text(row.NAME, 80)]));

  const linesByBill = new Map();
  for (const line of billdet) {
    const key = `${text(line.TYPE, 12)}|${int(line.VNO)}`;
    const list = linesByBill.get(key) || [];
    list.push(line);
    linesByBill.set(key, list);
  }

  const masterByName = new Map();
  for (const row of masters) {
    const name = text(row.NAME || row.code, 180);
    if (name && !masterByName.has(accountKey(name))) masterByName.set(accountKey(name), row);
  }

  const customers = await prisma.customer.findMany({ where: { userId }, select: { id: true, organizationName: true, gstNumber: true, state: true, mobileNumber: true, email: true } });
  const suppliers = await prisma.supplier.findMany({ where: { userId }, select: { id: true, name: true, gstNumber: true, state: true, accountType: true, email: true } });
  const customerByName = new Map(customers.map(row => [accountKey(row.organizationName), row]));
  const supplierByName = new Map(suppliers.map(row => [accountKey(row.name), row]));
  for (const row of customers) {
    const email = text(masterByName.get(accountKey(row.organizationName))?.EMAIL, 120);
    if (!email || row.email || !APPLY) continue;
    await prisma.customer.update({ where: { id: row.id }, data: { email } });
    row.email = email;
  }
  for (const row of suppliers) {
    const email = text(masterByName.get(accountKey(row.name))?.EMAIL, 120);
    if (!email || row.email || !APPLY) continue;
    await prisma.supplier.update({ where: { id: row.id }, data: { email } });
    row.email = email;
  }
  const liveName = (name) => {
    const raw = text(name, 180);
    if (!raw) return '';
    const key = accountKey(raw);
    return customerByName.get(key)?.organizationName || supplierByName.get(key)?.name || raw;
  };

  async function ensureCustomer(name) {
    const key = accountKey(name);
    if (!key) return null;
    if (customerByName.has(key)) return customerByName.get(key);
    const master = masterByName.get(key);
    const gst = text(master?.gstin || master?.GSTNO, 15) || null;
    const data = {
      userId,
      organizationName: text(name, 180),
      gstNumber: gst,
      mobileNumber: text(master?.MOBILE || master?.PHONE1, 20) || null,
      email: text(master?.EMAIL, 120) || null,
      address: text([master?.ADDRESS1, master?.ADDRESS2, master?.ADDRESS3].filter(Boolean).join(', '), 240) || null,
      city: text(master?.CITY1, 80) || null,
      state: (master && (getStateCodeFromName(master.STATE1) ? master.STATE1 : getStateFromGstin(gst).stateName)) || null,
      accountType: 'SUNDRY DEBTORS',
      agentName: text(master?.ADATIYA, 80) || null,
      transportName: text(master?.TRANSPORT, 80) || null
    };
    stats.party += 1;
    if (!APPLY) {
      const fake = { id: `new-c-${key}`, ...data };
      customerByName.set(key, fake);
      return fake;
    }
    const created = await prisma.customer.create({ data, select: { id: true, organizationName: true, gstNumber: true, state: true, mobileNumber: true } });
    customerByName.set(key, created);
    return created;
  }

  async function ensureSupplier(name) {
    const key = accountKey(name);
    if (!key) return null;
    if (supplierByName.has(key)) return supplierByName.get(key);
    const master = masterByName.get(key);
    const gst = text(master?.gstin || master?.GSTNO, 15) || null;
    const typeName = typeNames.get(String(int(master?.ATYPE))) || 'OTHER';
    stats.party += 1;
    if (!APPLY) {
      const fake = { id: `new-s-${key}`, name: text(name, 180), gstNumber: gst, state: null, accountType: typeName };
      supplierByName.set(key, fake);
      return fake;
    }
    const created = await prisma.supplier.create({
      data: {
        userId,
        name: text(name, 180),
        gstNumber: gst,
        mobileNumber: text(master?.MOBILE || master?.PHONE1, 20) || null,
        email: text(master?.EMAIL, 120) || null,
        accountType: typeName,
        brokerName: text(master?.ADATIYA, 80) || null,
        transportName: text(master?.TRANSPORT, 80) || null
      },
      select: { id: true, name: true, gstNumber: true, state: true, accountType: true }
    });
    supplierByName.set(key, created);
    return created;
  }

  function saleLines(bill) {
    const key = `${text(bill.TYPE, 12)}|${int(bill.VNO)}`;
    const rawLines = linesByBill.get(key) || [];
    const gst = gstOf(bill);
    const built = (rawLines.length ? rawLines : [{
      qual: bill.QUAL || 'Item', PCS: bill.TOTPCS, MTS: bill.TOTMTS, CUT: 0, RATE: bill.RATE,
      AMT: num(bill.BILLAMT) || num(bill.grossamt) || num(bill.finalamt), PACK: '', UNIT: 'PCS',
      hsn_code: bill.BILLS_HSN_CODE, DETAILS: ''
    }]).map((line, index) => {
      let amount = round(num(line.AMT) || (num(line.PCS) * num(line.RATE)));
      const pcs = num(line.PCS);
      const mts = num(line.MTS);
      let rate = num(line.RATE);
      const headerTax = index === 0 ? gst.totalTax : 0;
      if (!(rate > 0) && amount > 0) {
        let taxable = amount;
        if (gst.gstRate > 0 && headerTax > 0 && headerTax < amount) {
          const included = round((amount - headerTax) * gst.gstRate / 100);
          const extra = round(amount * gst.gstRate / 100);
          if (Math.abs(included - headerTax) <= 1 && Math.abs(extra - headerTax) > 1) taxable = round(amount - headerTax);
        }
        const unitGuess = text(line.UNIT, 20) || 'PCS';
        const metre = /MTS|MTR|METRE|METER/i.test(unitGuess);
        const qty = metre ? (mts || pcs) : (pcs || mts);
        if (qty > 0) {
          rate = round(taxable / qty);
          amount = round(qty * rate);
        }
      }
      const quantity = pcs > 0 ? Math.max(1, Math.round(pcs)) : (amount !== 0 ? 1 : 0);
      const itemName = text(line.qual || line.DETAILS || bill.QUAL || 'Item', 160);
      const priced = priceBasis(pcs, mts, rate, amount, text(line.UNIT, 20) || 'PCS');
      return {
        lineNo: index + 1, itemName, category: text(line.CATEGORY, 80) || null, description: itemName,
        designName: itemName, screenName: itemName, mainScreen: itemName, packing: text(line.PACK, 40) || 'NAKED',
        unit: priced.unit, pcs: round(pcs), cut: round(num(line.CUT)), lessFold: round(num(line.LESSFOLD)),
        mtsQty: round(mts), rate: round(rate), amount, discountPercent: priced.discountPercent, discountAmount: 0,
        quantity, retailPrice: quantity ? round(amount / quantity) : 0, basePrice: quantity ? round(amount / quantity) : 0,
        taxableAmount: amount, gstRate: gst.gstRate,
        cgstRate: index === 0 ? gst.cgstRate : 0, sgstRate: index === 0 ? gst.sgstRate : 0, igstRate: index === 0 ? gst.igstRate : 0,
        cgstAmount: index === 0 ? gst.cgstAmount : 0, sgstAmount: index === 0 ? gst.sgstAmount : 0, igstAmount: index === 0 ? gst.igstAmount : 0,
        taxAmount: index === 0 ? gst.totalTax : 0, totalAmount: round(amount + (index === 0 ? gst.totalTax : 0)),
        hsnCode: text(line.hsn_code || bill.BILLS_HSN_CODE, 20) || '5407',
        empirePickBill: text(line.ORDBILL, 40) || null, empirePickType: text(line.ORDTYPE, 12) || null,
        empirePickVno: int(line.orderno) || null, completed: true, completedAt: new Date().toISOString()
      };
    }).filter(line => line.itemName);
    const codeNow = text(bill.TYPE, 12);
    const adjusted = (SALES_INVOICE.has(codeNow) || SALES_RETURN.has(codeNow)) ? applySaleAdjustments(bill, built, gst) : { lines: built };
    const lines = adjusted.lines;
    const lineSum = round(lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0));
    return { lines, amounts: billAmounts(bill, lineSum), gst, lineSum };
  }

  const standIns = await prisma.journalVoucher.findMany({
    where: { userId, remarks: { contains: '[backup:08-12]' } },
    select: { id: true }
  });
  for (const row of standIns) {
    stats.journalDrop += 1;
    if (APPLY) await prisma.journalVoucher.delete({ where: { id: row.id } });
  }

  const [orders, purchases, greys, despatches, receipts, notes, banks, journals] = await Promise.all([
    prisma.order.findMany({ where: { userId, manualType: 'erp_sales' }, select: { id: true, remarks: true, orderDate: true, buyerName: true, transactionType: true, typeBillNumber: true, einvoiceRaw: true, orderLines: true } }),
    prisma.purchaseBill.findMany({ where: { userId, status: { not: 'cancelled' } }, select: { id: true, remarks: true, billDate: true, transactionType: true, typeBillNumber: true, grandTotal: true, totalTaxAmount: true, purchaseAccount: true, supplier: { select: { name: true } } } }),
    prisma.greyPurchase.findMany({ where: { userId }, select: { id: true, remarks: true, billDate: true, partyName: true, typeBillNumber: true } }),
    prisma.workDespatch.findMany({ where: { userId }, select: { id: true, remarks: true, despatchDate: true, partyName: true, srNo: true, transactionType: true } }),
    prisma.workReceipt.findMany({ where: { userId }, select: { id: true, remarks: true, receiptDate: true, partyName: true, voucherNo: true, transactionType: true, invoiceValue: true, tdsAmount: true } }),
    prisma.creditDebitNote.findMany({ where: { userId }, select: { id: true, remarks: true, noteDate: true, partyName: true, voucherNumber: true, noteKind: true, noteSide: true } }),
    prisma.bankEntry.findMany({ where: { userId }, select: { id: true, remarks: true, entryDate: true, partyName: true, voucherNumber: true, transactionType: true, amount: true, reconDate: true, billAllocations: true } }),
    prisma.journalVoucher.findMany({ where: { userId }, select: { id: true, remarks: true, voucherDate: true, partyName: true, typeBillNumber: true, transactionType: true, amount: true, oppositeAccount: true } })
  ]);

  const salesTypeCode = Object.fromEntries(Object.entries(LIVE_SALES_TYPE).map(([code, name]) => [name, code]));
  const purchaseCode = {
    'FINISH PURCHASE': 'P2', 'FINISH PURCHASE RETURN': 'S3', 'PURCHASE (GST GENERAL GOODS)': 'P95',
    'PURCHASE (GST CAPITAL GOODS)': 'P94', 'PURCHASE (GST INPUT SERVICES)': 'P93'
  };
  const workDCode = {
    'WORK DESP LACE CHALLAN': 'O11', 'WORK DESP CHALLAN': 'O5', 'WORK DESP.SUIT CHALLAN': 'O7',
    'WORK DESP POONAM CHALLAN': 'O45', 'WORK DESP POONAM LACE CHALLAN': 'O12'
  };
  const workRCode = {
    'WORK REC. LACE BILLS': 'P31', 'WORK REC. BILLS': 'P7', 'WORK REC BILL': 'P7', 'WORK REC. SUIT BILLS': 'P9',
    'JOB WORK': 'J1', 'WORK REC LACE CHALLAN': 'P11', 'WORK REC. POONAM BILLS': 'P45'
  };
  const bankCode = { 'BANK RECEIPT': 'B1', 'BANK PAYMENT': 'B2', 'CASH RECEIPT': 'C1', 'CASH PAYMENT': 'C2', 'UNADJ PAYMENT': 'XX' };
  const journalCode = { JOURNAL: 'J2', TDS: 'T1', VATAV: 'V1' };

  function liveVno(tagged, printed, date) {
    if (!tagged) return Number(printed) || 0;
    if (tagged.vno < 100000) return tagged.vno;
    if (ymd(date) >= FY) return tagged.vno % 100000;
    return 0;
  }

  function indexRows(rows, codeOf, vnoOf, dateOf, partyOf) {
    const map = new Map();
    for (const row of rows) {
      const tagged = tagOf(row.remarks);
      const code = tagged?.type || codeOf(row);
      const vno = liveVno(tagged, vnoOf(row), dateOf(row));
      if (!code || !vno) continue;
      if (!tagged && ymd(dateOf(row)) < FY) continue;
      const key = `${code}:${vno}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ ...row, party: partyOf(row), date: ymd(dateOf(row)), tagged: Boolean(tagged) });
    }
    return map;
  }

  const salesIx = indexRows(orders, row => salesTypeCode[row.transactionType], row => row.typeBillNumber, row => row.orderDate, row => row.buyerName);
  const purchIx = indexRows(purchases, row => purchaseCode[row.transactionType] || row.transactionType, row => row.typeBillNumber, row => row.billDate, row => row.supplier?.name);
  const greyIx = indexRows(greys, () => 'P1', row => row.typeBillNumber, row => row.billDate, row => row.partyName);
  const despIx = indexRows(despatches, row => workDCode[row.transactionType], row => row.srNo, row => row.despatchDate, row => row.partyName);
  const recIx = indexRows(receipts, row => workRCode[row.transactionType] || row.transactionType, row => row.voucherNo, row => row.receiptDate, row => row.partyName);
  const bankIx = indexRows(banks, row => bankCode[row.transactionType], row => row.voucherNumber, row => row.entryDate, row => row.partyName);
  const journalIx = indexRows(
    journals.filter(row => !String(row.remarks || '').includes('[backup:08-12]')),
    row => journalCode[row.transactionType],
    row => row.typeBillNumber,
    row => row.voucherDate,
    row => row.partyName
  );

  const pick = (map, code, vno) => {
    const rows = map.get(`${code}:${Number(vno)}`) || [];
    return rows.find(row => row.tagged && tagOf(row.remarks)?.vno === Number(vno)) || rows[0] || null;
  };

  const purchaseRows = purchases.map(row => ({
    ...row,
    party: row.supplier?.name || '',
    date: ymd(row.billDate),
    code: tagOf(row.remarks)?.type || purchaseCode[row.transactionType] || row.transactionType
  }));
  const usedPurchase = new Set();
  function pickPurchase(code, vno, date, partyName, amount) {
    const numbered = pick(purchIx, code, vno);
    if (numbered && !usedPurchase.has(numbered.id)) return numbered;
    const hits = purchaseRows.filter(row => (
      !usedPurchase.has(row.id)
      && row.code === code
      && row.date === date
      && sameParty(row.party, partyName)
      && (!tagOf(row.remarks) || (tagOf(row.remarks).vno >= 100000 && ymd(row.billDate) >= FY))
    ));
    if (hits.length === 1) return hits[0];
    const byAmount = hits.filter(row => Math.abs(round(row.grandTotal) - round(amount)) < 1);
    return byAmount.length === 1 ? byAmount[0] : (hits[0] || null);
  }

  async function write(existing, create, update, label = '') {
    if (!existing) {
      stats.insert += 1;
      if (!APPLY && planned.length < 160) planned.push(`INS ${label}`);
      if (APPLY) await create();
      return;
    }
    stats.update += 1;
    if (!APPLY && planned.length < 160) planned.push(`UPD ${label}`);
    if (APPLY) await update(existing.id);
  }

  const noteKey = (kind, side, vno) => `${kind}|${side}|${vno}`;
  const notesByKey = new Map();
  for (const row of notes) {
    const tagged = tagOf(row.remarks);
    const vno = liveVno(tagged, row.voucherNumber, row.noteDate);
    if (!vno) continue;
    if (tagged && NOTE[tagged.type]) {
      const [kind, side] = NOTE[tagged.type];
      notesByKey.set(noteKey(kind, side, tagged.vno < 100000 ? tagged.vno : vno), row);
    } else if (!tagged && ymd(row.noteDate) >= FY) {
      const key = noteKey(row.noteKind, row.noteSide, vno);
      if (!notesByKey.has(key)) notesByKey.set(key, row);
    }
  }

  for (const bill of bills) {
    const code = text(bill.TYPE, 12);
    const vno = int(bill.VNO);
    const date = text(bill.DATE, 10);
    if (!code || !vno || vno >= 100000 || date < FY) continue;
    if (code === 'O1') continue;
    const rawParty = text(bill.code, 180) || 'UNSPECIFIED';
    const partyName = customerByName.get(accountKey(rawParty))?.organizationName
      || supplierByName.get(accountKey(rawParty))?.name
      || rawParty;
    const { lines, amounts, gst, lineSum } = saleLines(bill);
    const when = parseDate(date);
    const billNo = text(bill.BILL, 40) || String(vno);
    const remarks = tag(code, vno, bill.RMK);

    if (code === 'XX') {
      const existing = (bankIx.get(`XX:${vno}`) || [])[0];
      if (existing && existing.tagged && existing.date === date && sameParty(existing.party, partyName)) { stats.skip += 1; continue; }
      const customer = customerByName.get(accountKey(partyName));
      if (!customer) await ensureSupplier(partyName);
      const data = {
        userId, entryType: customer ? 'receipt' : 'payment', transactionType: 'UNADJ PAYMENT',
        entryDate: when, voucherNumber: String(vno), companyName, partyType: customer ? 'customer' : 'supplier',
        partyName, amount: amounts.net || amounts.taxable, paymentMode: 'bank', billNumber: billNo, remarks
      };
      await write(existing, () => prisma.bankEntry.create({ data }), (id) => prisma.bankEntry.update({ where: { id }, data }), `XX ${vno}`);
      continue;
    }

    if (SALES_INVOICE.has(code) || SALES_CHALLAN.has(code) || SALES_RETURN.has(code)) {
      const customer = await ensureCustomer(partyName);
      const existing = pick(salesIx, code, vno);
      const taggedNow = existing && tagOf(existing.remarks);
      const wantCredit = SALES_CHALLAN.has(code) ? 0 : Math.round(num(bill.BILLAMT));
      const same = existing && existing.date === date && sameParty(existing.party, partyName) && taggedNow && taggedNow.vno === vno
        && Number(existing.einvoiceRaw?.saleCredit || 0) === wantCredit
        && saleLinesMatch(existing.orderLines, lines);
      if (same) { stats.skip += 1; continue; }
      if (existing && existing.date === date && sameParty(existing.party, partyName) && taggedNow && taggedNow.vno >= 100000) {
        stats.retag += 1;
        if (APPLY) await prisma.order.update({ where: { id: existing.id }, data: { remarks, typeBillNumber: vno } });
        continue;
      }
      const data = {
        customerId: customer?.id && !String(customer.id).startsWith('new-') ? customer.id : null,
        buyerName: partyName,
        buyerPhone: customer?.mobileNumber || '-',
        quantity: Math.max(1, int(bill.TOTPCS) || 1),
        orderLines: lines,
        status: SALES_CHALLAN.has(code) ? 'posted' : 'completed',
        remarks,
        transactionType: seriesLabel(code),
        typeBillNumber: vno,
        agentName: text(bill.BCODE, 80) || null,
        transportName: text(bill.TRANSPORT, 80) || null,
        shippingCharge: round(amounts.net - lineSum),
        orderDate: when,
        haste: text(bill.haste, 80) || null,
        station: text(bill.PLACE, 80) || null,
        challanNo: text(bill.CHALLAN, 40) || null,
        gstType: gst.igstAmount > 0 ? 'igst' : 'cgst',
        einvoiceRaw: saleBookRaw(bill, code, existing?.einvoiceRaw)
      };
    await write(existing,
      () => prisma.order.create({ data: { ...data, userId, manualType: 'erp_sales' } }),
      (id) => prisma.order.update({ where: { id }, data }),
      `${code} ${vno}`);
      continue;
    }

    if (GREY_PURCHASE.has(code)) {
      const existing = pick(greyIx, code, vno);
      if (existing && existing.date === date && sameParty(existing.party, partyName) && existing.tagged) { stats.skip += 1; continue; }
      const supplier = await ensureSupplier(partyName);
      const data = {
        supplierId: supplier?.id && !String(supplier.id).startsWith('new-') ? supplier.id : null,
        partyName, billNo, billDate: when, transactionType: seriesLabel(code), typeBillNumber: vno,
        lineItems: lines, taxableAmount: amounts.taxable, netAmount: amounts.net,
        gstRate: gst.gstRate, cgstAmount: gst.cgstAmount, sgstAmount: gst.sgstAmount, igstAmount: gst.igstAmount,
        totalTaxAmount: gst.totalTax, remarks, status: 'posted'
      };
      await write(existing,
        () => prisma.greyPurchase.create({ data: { ...data, userId, companyName } }),
        (id) => prisma.greyPurchase.update({ where: { id }, data }),
        `${code} ${vno}`);
      continue;
    }

    if (WORK_DESP.has(code)) {
      const existing = pick(despIx, code, vno);
      const same = existing && existing.date === date && sameParty(existing.party, partyName) && existing.tagged;
      if (same) { stats.skip += 1; continue; }
      const data = {
        transactionType: seriesLabel(code), partyName, challanNo: billNo, despatchDate: when,
        remarks, srNo: vno, lineItems: lines,
        totalPcs: round(num(bill.TOTPCS)), totalMts: round(num(bill.TOTMTS)), totalAmount: amounts.net, status: 'posted'
      };
      await write(existing,
        () => prisma.workDespatch.create({ data: { ...data, userId, companyName } }),
        (id) => prisma.workDespatch.update({ where: { id }, data }),
        `${code} ${vno}`);
      continue;
    }

    if (WORK_REC.has(code)) {
      const existing = pick(recIx, code, vno);
      const invoice = billInvoice(bill, amounts);
      const tdsAmount = round(num(bill.TDSAMT));
      const same = existing && existing.date === date && sameParty(existing.party, partyName) && existing.tagged
        && Math.abs(round(existing.invoiceValue) - invoice) < 1
        && Math.abs(round(existing.tdsAmount) - tdsAmount) < 0.05;
      if (same) { stats.skip += 1; continue; }
      await ensureSupplier(partyName);
      const data = {
        transactionType: seriesLabel(code), partyName, challanNo: text(bill.CHALLAN, 40) || null,
        voucherNo: vno, receiptDate: when, remarks, billNo, lineItems: lines,
        totalPcs: round(num(bill.TOTPCS)), totalMts: round(num(bill.TOTMTS)),
        grossAmount: amounts.gross, taxableAmount: amounts.taxable, gstRate: gst.gstRate,
        cgstAmount: gst.cgstAmount, sgstAmount: gst.sgstAmount, igstAmount: gst.igstAmount,
        invoiceValue: invoice, tdsPercent: num(bill.TDSRATE), tdsAmount,
        netAfterTds: round(invoice - tdsAmount), status: 'posted', sourceDespatchIds: []
      };
      await write(existing,
        () => prisma.workReceipt.create({ data: { ...data, userId, companyName } }),
        (id) => prisma.workReceipt.update({ where: { id }, data }),
        `${code} ${vno}`);
      continue;
    }

    if (NOTE[code]) {
      const [noteKind, noteSide] = NOTE[code];
      const hit = notes.find(row => {
        const tagged = tagOf(row.remarks);
        return tagged && tagged.type === code && tagged.vno === vno;
      }) || notesByKey.get(noteKey(noteKind, noteSide, vno)) || null;
      const same = hit && ymd(hit.noteDate) === date && sameParty(hit.partyName, partyName) && tagOf(hit.remarks)?.vno === vno;
      if (same) { stats.skip += 1; continue; }
      const customer = noteSide === 'sales' ? await ensureCustomer(partyName) : null;
      const supplier = await ensureSupplier(partyName);
      const tdsSeries = code === 'S66' ? 'DEBIT NOTE (TDS)' : code === 'P66' ? 'CREDIT NOTE (TDS)' : '';
      const data = {
        noteKind, noteSide, voucherNumber: vno, noteNumber: billNo, noteDate: when,
        partyType: noteSide === 'sales' ? 'customer' : 'supplier', partyName,
        customerId: customer?.id && !String(customer.id).startsWith('new-') ? customer.id : null,
        supplierId: supplier?.id && !String(supplier.id).startsWith('new-') ? supplier.id : null,
        purchaseType: tdsSeries || null,
        saleAccount: tdsSeries ? (postingSaleOrPurchaseAccount(tdsSeries) || null) : null,
        grossAmount: amounts.gross, taxableAmount: amounts.taxable, gstRate: gst.gstRate,
        cgstAmount: gst.cgstAmount, sgstAmount: gst.sgstAmount, igstAmount: gst.igstAmount,
        totalTaxAmount: gst.totalTax, netAmount: amounts.net, netAmountAfterTds: amounts.net,
        remarks, status: 'posted'
      };
      await write(hit,
        () => prisma.creditDebitNote.create({ data: { ...data, userId, companyName } }),
        (id) => prisma.creditDebitNote.update({ where: { id }, data }),
        `${code} ${vno}`);
      continue;
    }

    if (!PURCHASE.has(code)) continue;
    const invoice = billInvoice(bill, amounts);
    const existing = pickPurchase(code, vno, date, partyName, invoice);
    if (existing) usedPurchase.add(existing.id);
    const purchaseHead = (['P93', 'P94', 'P95'].includes(code) && text(bill.cCODE, 180)) || postingSaleOrPurchaseAccount(seriesLabel(code)) || seriesLabel(code);
    const same = existing && existing.date === date && sameParty(existing.party || existing.supplier?.name, partyName) && existing.tagged && tagOf(existing.remarks)?.vno === vno
      && Math.abs(round(existing.grandTotal) - invoice) < 1
      && Math.abs(round(existing.totalTaxAmount) - gst.totalTax) < 0.05
      && sameParty(existing.purchaseAccount, purchaseHead);
    if (same) { stats.skip += 1; continue; }
    const supplier = await ensureSupplier(partyName);
    if (!supplier || String(supplier.id).startsWith('new-')) {
      if (!APPLY) await write(existing, async () => {}, async () => {}, `${code} ${vno}`);
      continue;
    }
    const data = {
      supplierId: supplier.id,
      billNumber: billNo, billDate: when, voucherNumber: String(vno), lineItems: lines,
      taxableAmount: amounts.taxable, cgstAmount: gst.cgstAmount, sgstAmount: gst.sgstAmount,
      igstAmount: gst.igstAmount, totalTaxAmount: gst.totalTax, grandTotal: invoice,
      transactionType: seriesLabel(code), typeBillNumber: vno, supplierBillNo: billNo,
      purchaseAccount: purchaseHead,
      agentName: text(bill.BCODE, 80) || null,
      transportName: text(bill.TRANSPORT, 80) || null,
      remarks: tag(code, vno, [bill.RMK, num(bill.TDSAMT) ? `TDS ${round(num(bill.TDSAMT))}` : ''].filter(Boolean).join(' ')),
      status: 'posted'
    };
    await write(existing,
      () => prisma.purchaseBill.create({ data: { ...data, userId, companyName } }),
      (id) => prisma.purchaseBill.update({ where: { id }, data }),
      `${code} ${vno} ${date} ${partyName}`);
  }

  const fasGroups = new Map();
  for (const row of fas) {
    const code = text(row.TYPE, 12);
    if (!FAS_BANK.has(code) && !FAS_JOURNAL.has(code) && code !== 'V4') continue;
    if (text(row.DATE, 10) < FY) continue;
    const key = `${code}|${int(row.VNO)}`;
    const list = fasGroups.get(key) || [];
    list.push(row);
    fasGroups.set(key, list);
  }

  const allocByVoucher = new Map();
  for (const row of recpay) {
    const key = `${text(row.RECTYPE, 12)}|${int(row.RECVNO)}`;
    const list = allocByVoucher.get(key) || [];
    list.push({ billType: text(row.BILLTYPE, 12), billNo: text(row.BILLVNO, 40), amount: round(num(row.AMT)) });
    allocByVoucher.set(key, list);
  }

  const liveVat = journals.filter(row => row.transactionType === 'VAT JV');
  const usedVatIds = new Set();
  const usedVatNos = new Set(liveVat.map(row => Number(row.typeBillNumber) || 0));

  for (const [key, rows] of fasGroups) {
    const [code, vnoText] = key.split('|');
    const vno = Number(vnoText);
    const when = parseDate(rows.find(row => row.DATE)?.DATE);
    const date = ymd(when);
    if (FAS_BANK.has(code)) {
      const bankLine = rows.find(row => /BANK|CASH/i.test(row.code)) || rows[0];
      const targets = rows.filter(row => row !== bankLine);
      const lines = targets.length ? targets : rows;
      const existing = bankIx.get(`${code}:${vno}`) || [];
      const expected = [];
      for (const line of lines) {
        const amount = round(Math.max(num(line.DRAMT), num(line.CRAMT)));
        if (amount <= 0) continue;
        const partyName = liveName(line.code) || 'UNSPECIFIED';
        const master = masterByName.get(accountKey(partyName));
        const typeName = typeNames.get(String(int(master?.ATYPE))) || '';
        if (customerByName.has(accountKey(partyName)) || /DEBTOR/i.test(typeName)) await ensureCustomer(partyName);
        else await ensureSupplier(partyName);
        const previous = existing.find(row => sameParty(row.partyName, partyName) && Math.abs(round(row.amount) - amount) < 0.02);
        expected.push({
          userId, entryType: code === 'B1' || code === 'C1' ? 'receipt' : 'payment',
          transactionType: seriesLabel(code), entryDate: when, voucherNumber: String(vno), companyName,
          bankName: text(bankLine.code, 120) || null, accountName: text(bankLine.code, 120) || null,
          partyType: customerByName.has(accountKey(partyName)) ? 'customer' : 'supplier',
          partyName, amount, paymentMode: code.startsWith('C') ? 'cash' : 'bank',
          billAllocations: allocByVoucher.get(`${code}|${vno}`) || undefined,
          reconDate: previous?.reconDate || null,
          remarks: tag(code, vno, line.RMK)
        });
      }
      const same = existing.length === expected.length
        && existing.every(row => row.tagged && row.date === date)
        && expected.every(row => existing.some(live => sameParty(live.partyName, row.partyName) && Math.abs(round(live.amount) - row.amount) < 0.02))
        && expected.every(row => {
          const live = existing.find(item => sameParty(item.partyName, row.partyName) && Math.abs(round(item.amount) - row.amount) < 0.02);
          const want = Array.isArray(row.billAllocations) ? row.billAllocations.length : 0;
          const have = Array.isArray(live?.billAllocations) ? live.billAllocations.length : 0;
          return !want || have > 0;
        });
      if (same) { stats.skip += expected.length; continue; }
      if (APPLY) {
        for (const row of existing) await prisma.bankEntry.delete({ where: { id: row.id } });
        if (expected.length) await prisma.bankEntry.createMany({ data: expected });
      }
      if (existing.length) stats.update += expected.length;
      else stats.insert += expected.length;
      if (!APPLY && planned.length < 120) planned.push(`${existing.length ? 'UPD' : 'INS'} ${code} ${vno}`);
      continue;
    }

    const debits = rows.filter(row => num(row.DRAMT) > 0);
    const credits = rows.filter(row => num(row.CRAMT) > 0);
    const amount = round(debits.reduce((sum, row) => sum + num(row.DRAMT), 0) || credits.reduce((sum, row) => sum + num(row.CRAMT), 0));
    if (amount <= 0) continue;
    const partyLine = debits[0] || credits[0] || rows[0];
    const oppositeLine = credits.find(row => row !== partyLine) || debits.find(row => row !== partyLine) || rows.find(row => row !== partyLine);
    const partyName = liveName(partyLine.code) || 'UNSPECIFIED';
    const remark = rows[0]?.RMK;

    if (code === 'V4') {
      const oppositeAccount = liveName(oppositeLine?.code) || 'SUSPENSE';
      const sameVat = (row) => !usedVatIds.has(row.id)
        && ymd(row.voucherDate) === date
        && remarkBody(row.remarks) === remarkBody(remark)
        && sameParty(row.partyName, partyName);
      const hit = liveVat.find(row => sameVat(row) && sameParty(row.oppositeAccount, oppositeAccount))
        || liveVat.find(row => sameVat(row));
      const customer = customerByName.get(accountKey(partyName));
      const data = {
        transactionType: 'VAT JV', voucherDate: when,
        companyName, partyType: customer ? 'customer' : 'supplier', partyName,
        oppositeAccount,
        partySide: debits.length ? 'debit' : 'credit', amount,
        narration: rows.map(row => `${text(row.code, 60)} Dr ${round(num(row.DRAMT))} Cr ${round(num(row.CRAMT))} ${text(row.RMK, 80)}`).join(' | ').slice(0, 4000),
        remarks: tag('V4', vno, remark), status: 'posted'
      };
      if (hit) {
        usedVatIds.add(hit.id);
        const same = Math.abs(round(hit.amount) - amount) < 0.02 && sameParty(hit.oppositeAccount, oppositeAccount);
        if (same) { stats.skip += 1; continue; }
        stats.update += 1;
        if (!APPLY && planned.length < 160) planned.push(`UPD V4 ${vno} ${remarkBody(remark)}`);
        if (APPLY) await prisma.journalVoucher.update({ where: { id: hit.id }, data });
        continue;
      }
      const number = usedVatNos.has(vno) ? null : vno;
      if (number) usedVatNos.add(number);
      stats.insert += 1;
      if (!APPLY && planned.length < 160) planned.push(`INS V4 ${vno} ${remarkBody(remark)}`);
      if (APPLY) await prisma.journalVoucher.create({ data: { ...data, typeBillNumber: number || vno, voucherNumber: String(number || vno), userId } });
      continue;
    }

    const existing = pick(journalIx, code, vno);
    const oppositeAccount = liveName(oppositeLine?.code) || (code === 'V1' ? 'DISCOUNT A/C' : 'SUSPENSE');
    const same = existing && existing.date === date && existing.tagged && sameParty(existing.party, partyName)
      && Math.abs(round(existing.amount) - amount) < 0.02
      && sameParty(existing.oppositeAccount, oppositeAccount);
    if (same) { stats.skip += 1; continue; }
    const customer = customerByName.get(accountKey(partyName));
    const data = {
      transactionType: seriesLabel(code), typeBillNumber: vno, voucherNumber: String(vno), voucherDate: when,
      companyName, partyType: customer ? 'customer' : 'supplier', partyName,
      oppositeAccount,
      partySide: debits.length ? 'debit' : 'credit', amount,
      narration: rows.map(row => `${text(row.code, 60)} Dr ${round(num(row.DRAMT))} Cr ${round(num(row.CRAMT))} ${text(row.RMK, 80)}`).join(' | ').slice(0, 4000),
      remarks: tag(code, vno, remark), status: 'posted'
    };
    await write(existing,
      () => prisma.journalVoucher.create({ data: { ...data, userId } }),
      (id) => prisma.journalVoucher.update({ where: { id }, data }),
      `${code} ${vno}`);
  }

  console.log(APPLY ? 'APPLIED' : 'DRY RUN', stats);
  if (!APPLY) console.log(planned.join('\n'));

  const readOptional = (name) => (fs.existsSync(path.join(EXPORT_DIR, `${name}.tsv`)) ? readTsv(name) : []);
  if (APPLY) {
    const irnStats = await applyEmpireEinvoice(prisma, userId, readOptional('bills_einv'), bills);
    const masterStats = await applyEmpireMasters(prisma, userId, {
      haste: readOptional('haste'),
      transports: readOptional('transports'),
      labels: readOptional('labels'),
      qopstock: readOptional('qopstock')
    });
    console.log(`IRN stamped: ${irnStats.orders} bills, ${irnStats.notes} notes`);
    console.log(`Masters: haste ${masterStats.haste}, transport ${masterStats.transports}, labels ${masterStats.labels}, opening stock ${masterStats.opening}`);
  }
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
}).then(async () => {
  await prisma.$disconnect();
});
