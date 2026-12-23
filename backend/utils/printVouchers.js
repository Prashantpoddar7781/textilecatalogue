import { PrismaClient } from '@prisma/client';
import {
  ERP_GENERAL_POSTING_RULES,
  getPostingRule,
  sameSeriesNames
} from '../constants/erpTransactionPostingRules.js';
import { formatNoteNumber, parseNoteType, printedNoteVoucher } from '../constants/creditDebitNoteTypes.js';
import { isExpensePurchaseType } from '../constants/erpTransactionTypes.js';
import { getCurrentAccountingYear, parseAccountingYear } from './accountingYear.js';
import { empireVoucherLabel } from './seriesVoucherNumbers.js';

const prisma = new PrismaClient();

const SKIP_SERIES = new Set([
  'SALES',
  'PURCHASES (ALL)',
  'WORK DESP ALL',
  'EXPENSES',
  'STOCK TRANSFER',
  'CLOSING ENTRIES (TRADING)',
  'CLOSING ENTRIES (P & L)',
  'UNADJ PAYMENT',
  'COMMISSION JVS'
]);

const JOURNAL_SERIES = new Set(['JOURNAL', 'TDS', 'VATAV', 'VAT JV', 'OPENING BALANCE']);
const BANK_SERIES = new Set(['BANK RECEIPT', 'BANK PAYMENT', 'CASH RECEIPT', 'CASH PAYMENT']);
const SALES_SERIES = new Set([
  'FINISH SALES',
  'FINISH SALES (GST)',
  'GREY SALES',
  'CASH SALES',
  'FENT SALES',
  'SALES CHALLAN',
  'SALES GOODS RETURN',
  'REVERSE CHARGE SALES TO SELF',
  'ADVANCE RECEIPT VOUCHER',
  'ADVANCE REFUND VOUCHER'
]);

const text = (value) => String(value == null ? '' : value).trim();
const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (value) => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const roundRupee = (value) => {
  const n = round2(value);
  if (!n) return 0;
  return Math.round(n + Math.sign(n) * 1e-9);
};
const normName = (value) => text(value).replace(/\s+/g, ' ').toUpperCase();

function yearOf(label) {
  return parseAccountingYear(text(label)) || parseAccountingYear(getCurrentAccountingYear());
}

function inYear(date, year) {
  if (!year || !date) return true;
  const time = new Date(date).getTime();
  return time >= year.startDate.getTime() && time <= year.endDate.getTime();
}

function liveNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n >= 100000) return 0;
  return Math.trunc(n);
}

function challanNumber(value) {
  const raw = text(value);
  if (!raw || raw.includes('*')) return 0;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 100000 ? parsed : 0;
}

function storeFor(series) {
  const rule = getPostingRule(series);
  if (!rule || rule.companySpecific || SKIP_SERIES.has(rule.series)) return null;
  const name = rule.series;
  if (name === 'SALES ORDERS') return 'sales-order';
  if (SALES_SERIES.has(name)) return 'sales';
  if (name === 'GREY PURCHASE') return 'grey-purchase';
  if (name === 'GREY PURCHASE RETURN') return 'grey-return';
  if (name === 'MILL DESP. CHALLAN') return 'mill-dispatch';
  if (name === 'JOB WORK' || name === 'MILL REC.CHALLAN') return 'mill-receipt';
  if (name.startsWith('WORK DESP')) return 'work-despatch';
  if (name.startsWith('WORK REC')) return 'work-receipt';
  if (BANK_SERIES.has(name)) return 'bank';
  if (name.includes('NOTE')) return parseNoteType(name) ? 'note' : null;
  if (JOURNAL_SERIES.has(name)) return 'journal';
  if (rule.billingAllowed || rule.billingForm) return 'purchase';
  return null;
}

function printKind(rule) {
  const name = rule?.series || '';
  const gst = rule?.gstDocumentType || '';
  if (gst === 'Invoices for outward supply') return 'tax-invoice';
  if (name === 'SALES ORDERS' || name === 'SALES CHALLAN' || name === 'MILL DESP. CHALLAN' || name.startsWith('WORK DESP') || gst.startsWith('Delivery Challan')) {
    return 'challan';
  }
  if (name.includes('NOTE') || gst.includes('Note')) return name === 'SALES GOODS RETURN' || name.includes('PURCHASE RETURN') ? 'bill' : 'note';
  if (JOURNAL_SERIES.has(name)) return 'journal';
  if (BANK_SERIES.has(name)) return 'bank';
  if (name === 'JOB WORK' || rule?.billingForm === 'JOBBILL') return 'job';
  return 'bill';
}

function printTitle(rule) {
  const gst = rule?.gstDocumentType || '';
  if (gst === 'Invoices for outward supply') return 'TAX INVOICE';
  if (rule?.series === 'SALES ORDERS') return 'SALES ORDER';
  if (gst.startsWith('Delivery Challan') || rule?.series === 'SALES CHALLAN' || rule?.series === 'MILL DESP. CHALLAN') return 'DELIVERY CHALLAN';
  if (gst.includes('Credit Note')) return 'CREDIT NOTE';
  if (gst.includes('Debit Note')) return 'DEBIT NOTE';
  if (rule?.series === 'JOB WORK') return 'JOB BILL';
  if (rule?.series === 'JOURNAL') return 'JOURNAL VOUCHER';
  if (rule?.series === 'BANK RECEIPT' || rule?.series === 'CASH RECEIPT') return rule.series;
  if (rule?.series === 'BANK PAYMENT' || rule?.series === 'CASH PAYMENT') return rule.series;
  if (rule?.billingForm === 'PURBILL') return 'PURCHASE BILL';
  return rule?.series || 'VOUCHER';
}

export function listPrintSeries() {
  return ERP_GENERAL_POSTING_RULES
    .filter(rule => storeFor(rule.series))
    .map(rule => ({
      series: rule.series,
      seriesCode: rule.seriesCode,
      billingForm: rule.billingForm,
      gstDocumentType: rule.gstDocumentType,
      billSuffix: rule.billSuffix,
      kind: printKind(rule),
      title: printTitle(rule)
    }));
}

async function companyOf(userId) {
  const [profile, user] = await Promise.all([
    prisma.businessProfile.findUnique({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { firmName: true, name: true } })
  ]);
  return {
    companyName: profile?.tradeName || profile?.legalName || user?.firmName || user?.name || '',
    companyAddress: [profile?.addressLine1, profile?.addressLine2, profile?.city, profile?.pincode].filter(Boolean).join(', '),
    companyPhone: [profile?.phone, profile?.mobileNumber].filter(Boolean).join(', '),
    companyGstin: profile?.gstNumber || '',
    companyPan: profile?.panNumber || '',
    companyUdyam: profile?.udyamNumber || '',
    bankName: profile?.bankName || '',
    bankAccount: profile?.bankAccount || '',
    bankIfsc: profile?.bankIfsc || '',
    terms: profile?.terms || ''
  };
}

async function partyBook(userId) {
  const [customers, suppliers] = await Promise.all([
    prisma.customer.findMany({ where: { userId } }),
    prisma.supplier.findMany({ where: { userId } })
  ]);
  const book = new Map();
  for (const row of customers) {
    book.set(normName(row.organizationName), {
      name: row.organizationName,
      gstin: row.gstNumber || '',
      address1: row.address || '',
      address2: row.addressLine2 || '',
      city: row.city || '',
      state: row.state || '',
      pincode: row.pincode || '',
      phone: row.mobileNumber || '',
      broker: row.agentName || '',
      transport: row.transportName || ''
    });
  }
  for (const row of suppliers) {
    const key = normName(row.name);
    if (book.has(key)) continue;
    book.set(key, {
      name: row.name,
      gstin: row.gstNumber || '',
      address1: row.address || '',
      address2: row.addressLine2 || '',
      city: row.city || '',
      state: row.state || '',
      pincode: row.pincode || '',
      phone: row.mobileNumber || '',
      broker: row.brokerName || '',
      transport: row.transportName || ''
    });
  }
  return book;
}

function partyOf(book, name, extra = {}) {
  const found = book.get(normName(name)) || {};
  return {
    partyName: text(name) || found.name || '',
    partyGstin: extra.partyGstin || found.gstin || '',
    address1: extra.address1 || found.address1 || '',
    address2: extra.address2 || found.address2 || '',
    city: extra.city || found.city || '',
    state: extra.state || found.state || '',
    pincode: extra.pincode || found.pincode || '',
    phone: extra.phone || found.phone || '',
    broker: extra.broker || found.broker || '',
    transport: extra.transport || found.transport || ''
  };
}

function readLines(raw) {
  const rows = Array.isArray(raw) ? raw : [];
  return rows.map((line, index) => {
    const itemName = text(line.itemName || line.quality || line.description || line.designName || line.mainScreen);
    return {
      sr: index + 1,
      itemName,
      category: text(line.category || line.mainScreen || line.designNo || line.design),
      pack: text(line.packing || line.pack),
      cloth: text(line.screenName && line.screenName !== itemName ? line.screenName : (line.cloth || '')),
      pcs: num(line.pcs ?? line.quantity ?? line.bundles),
      cut: num(line.cut),
      lessFold: num(line.lessFold),
      mts: num(line.mtsQty ?? line.mts ?? line.metres),
      rate: num(line.rate),
      unit: text(line.unit) || (num(line.mtsQty ?? line.mts) && !num(line.pcs ?? line.quantity) ? 'MTS' : 'PCS'),
      amount: num(line.amount ?? line.taxableAmount ?? line.totalAmount),
      gstRate: num(line.gstRate),
      hsn: text(line.hsnCode || line.hsn || line.hsnSac),
      challan: text(line.challanNo || line.challan || line.sourceChallan),
      remark: text(line.addRemark || line.remark)
    };
  }).filter(line => line.itemName || line.pcs || line.mts || line.amount);
}

function saleDiscount(bill, lines) {
  const taxable = lines.reduce((sum, line) => sum + num(line.amount), 0);
  const tax = (Array.isArray(bill.orderLines) ? bill.orderLines : []).reduce((sum, line) => sum + num(line?.taxAmount), 0);
  const ship = num(bill.shippingCharge);
  if (!(ship > 0.5) || ship + 0.5 >= tax) return 0;
  const invoice = (Array.isArray(bill.orderLines) ? bill.orderLines : []).reduce((sum, line) => sum + num(line?.totalAmount), 0);
  const roundedInvoice = roundRupee(invoice);
  const finalAmt = round2(taxable + ship);
  const gap = round2(roundedInvoice - finalAmt);
  return gap > 0.5 ? gap : 0;
}

function saleTotals(bill) {
  const raw = Array.isArray(bill.orderLines) ? bill.orderLines : [];
  const lines = readLines(raw);
  const gross = round2(raw.reduce((sum, line) => sum + num(line?.amount), 0));
  const lineDiscount = round2(raw.reduce((sum, line) => sum + num(line?.discountAmount), 0));
  const taxable = round2(raw.reduce((sum, line) => sum + num(line?.taxableAmount || line?.amount), 0));
  let cgst = round2(raw.reduce((sum, line) => sum + num(line?.cgstAmount), 0));
  let sgst = round2(raw.reduce((sum, line) => sum + num(line?.sgstAmount), 0));
  let igst = round2(raw.reduce((sum, line) => sum + num(line?.igstAmount), 0));
  const tax = round2(raw.reduce((sum, line) => sum + num(line?.taxAmount), 0));
  if (!(cgst || sgst || igst) && tax) {
    if (text(bill.gstType).toLowerCase().includes('inter')) igst = tax;
    else {
      cgst = round2(tax / 2);
      sgst = round2(tax - cgst);
    }
  }
  const invoice = round2(raw.reduce((sum, line) => sum + num(line?.totalAmount), 0)) || round2(taxable + cgst + sgst + igst);
  const net = roundRupee(invoice);
  const billDiscount = lineDiscount > 0.5 ? 0 : saleDiscount(bill, raw);
  return {
    lines,
    totals: {
      pcs: round2(lines.reduce((sum, line) => sum + line.pcs, 0)),
      mts: round2(lines.reduce((sum, line) => sum + line.mts, 0)),
      gross,
      discount: lineDiscount > 0.5 ? lineDiscount : billDiscount,
      discountAlreadyInNet: lineDiscount > 0.5,
      taxable,
      cgst,
      sgst,
      igst,
      net,
      tds: 0,
      roundOff: round2(net - invoice)
    },
    adjustments: raw
      .filter(line => Math.abs(num(line?.manualAddLess)) > 0.05)
      .map(line => ({ remark: text(line.addRemark) || 'Add / Less', amount: num(line.manualAddLess) }))
  };
}

function moneyTotals(row, lines) {
  const gross = num(row.grossAmount) || round2(lines.reduce((sum, line) => sum + line.amount, 0));
  const taxable = num(row.taxableAmount) || gross;
  const cgst = num(row.cgstAmount);
  const sgst = num(row.sgstAmount);
  const igst = num(row.igstAmount);
  const net = num(row.netAmount ?? row.invoiceValue ?? row.grandTotal ?? row.payableAmount);
  return {
    pcs: num(row.totalPcs) || round2(lines.reduce((sum, line) => sum + line.pcs, 0)),
    mts: num(row.totalMts ?? row.recMts ?? row.despMts) || round2(lines.reduce((sum, line) => sum + line.mts, 0)),
    gross,
    discount: num(row.discountAmount),
    discountAlreadyInNet: true,
    taxable,
    cgst,
    sgst,
    igst,
    net: net || roundRupee(taxable + cgst + sgst + igst),
    tds: num(row.tdsAmount),
    roundOff: 0
  };
}

function printedSaleNo(bill, rule) {
  const plain = empireVoucherLabel(bill.typeBillNumber || bill.invoiceNumber);
  return rule?.billSuffix ? `${plain}/${rule.billSuffix}` : plain;
}

function editPathFor(store, row, series) {
  if (store === 'sales') return `/erp/sales?edit=${row.id}&kind=bill`;
  if (store === 'sales-order') return `/erp/sales?edit=${row.id}&kind=order`;
  if (store === 'purchase') {
    return isExpensePurchaseType(row.transactionType) ? `/erp/expenses?edit=${row.id}` : `/erp/purchase?edit=${row.id}`;
  }
  if (store === 'grey-purchase') return `/erp/grey-purchase?edit=${row.id}`;
  if (store === 'grey-return') return `/erp/grey-purchase-return?edit=${row.id}`;
  if (store === 'mill-dispatch') return `/erp/grey-dispatch?edit=${row.id}`;
  if (store === 'mill-receipt') return `/erp/mill-receipt?edit=${row.id}`;
  if (store === 'work-despatch') return `/erp/work-despatch?edit=${row.id}`;
  if (store === 'work-receipt') return `/erp/work-receipt?edit=${row.id}`;
  if (store === 'bank') return `/erp/bank?edit=${row.id}`;
  if (store === 'journal') return `/erp/journal?edit=${row.id}`;
  if (store === 'note') {
    if (row.noteSide === 'tds') return `/erp/notes/tds?edit=${row.id}`;
    const type = parseNoteType(series);
    return `/erp/notes/${row.noteKind}-note-${row.noteSide}?edit=${row.id}&type=${encodeURIComponent(type?.value || series)}`;
  }
  return '';
}

function listRow(store, rule, row, printedNo, date, partyName, amount) {
  return {
    id: row.id,
    series: rule.series,
    printedNo: String(printedNo || ''),
    date: date ? new Date(date).toISOString() : '',
    partyName: text(partyName),
    amount: round2(amount),
    editPath: editPathFor(store, row, rule.series)
  };
}

async function loadStore(userId, store, rule, year) {
  const names = sameSeriesNames(rule.series);
  const dateFilter = year ? { gte: year.startDate, lte: year.endDate } : undefined;
  if (store === 'sales') {
    return prisma.order.findMany({
      where: {
        userId,
        manualType: 'erp_sales',
        status: { notIn: ['cancelled', 'deleted'] },
        transactionType: { in: names },
        ...(dateFilter ? { OR: [{ orderDate: dateFilter }, { orderDate: null, createdAt: dateFilter }] } : {})
      },
      include: { customer: true, sourceSalesOrder: { select: { orderNo: true } } },
      orderBy: [{ typeBillNumber: 'asc' }, { createdAt: 'asc' }]
    });
  }
  if (store === 'sales-order') {
    return prisma.salesOrder.findMany({
      where: { userId, status: { not: 'cancelled' }, ...(dateFilter ? { orderDate: dateFilter } : {}) },
      include: { customer: true },
      orderBy: { orderNo: 'asc' }
    });
  }
  if (store === 'purchase') {
    return prisma.purchaseBill.findMany({
      where: {
        userId,
        status: { not: 'cancelled' },
        transactionType: { in: names },
        ...(dateFilter ? { OR: [{ billDate: dateFilter }, { billDate: null, createdAt: dateFilter }] } : {})
      },
      include: { supplier: true },
      orderBy: [{ typeBillNumber: 'asc' }, { createdAt: 'asc' }]
    });
  }
  if (store === 'grey-purchase') {
    return prisma.greyPurchase.findMany({
      where: { userId, status: { not: 'cancelled' }, ...(dateFilter ? { billDate: dateFilter } : {}) },
      include: { supplier: true },
      orderBy: [{ typeBillNumber: 'asc' }, { srNo: 'asc' }]
    });
  }
  if (store === 'grey-return') {
    return prisma.greyPurchaseReturn.findMany({
      where: { userId, status: { not: 'cancelled' }, ...(dateFilter ? { returnDate: dateFilter } : {}) },
      orderBy: { voucherNo: 'asc' }
    });
  }
  if (store === 'mill-dispatch') {
    return prisma.greyDispatch.findMany({
      where: { userId, status: { not: 'cancelled' }, ...(dateFilter ? { dispatchDate: dateFilter } : {}) },
      orderBy: [{ srNo: 'asc' }, { createdAt: 'asc' }]
    });
  }
  if (store === 'mill-receipt') {
    const millRec = rule.series === 'MILL REC.CHALLAN';
    return prisma.millReceipt.findMany({
      where: {
        userId,
        status: { not: 'cancelled' },
        ...(millRec ? { entryType: 'MILL REC.CHALLAN' } : { NOT: { entryType: 'MILL REC.CHALLAN' } }),
        ...(dateFilter ? { receiptDate: dateFilter } : {})
      },
      orderBy: { voucherNo: 'asc' }
    });
  }
  if (store === 'work-despatch') {
    return prisma.workDespatch.findMany({
      where: {
        userId,
        status: { not: 'cancelled' },
        transactionType: { in: names },
        ...(dateFilter ? { despatchDate: dateFilter } : {})
      },
      orderBy: { despatchDate: 'asc' }
    });
  }
  if (store === 'work-receipt') {
    return prisma.workReceipt.findMany({
      where: {
        userId,
        status: { not: 'cancelled' },
        transactionType: { in: names },
        ...(dateFilter ? { receiptDate: dateFilter } : {})
      },
      orderBy: { voucherNo: 'asc' }
    });
  }
  if (store === 'bank') {
    return prisma.bankEntry.findMany({
      where: {
        userId,
        transactionType: { in: names },
        ...(dateFilter ? { entryDate: dateFilter } : {})
      },
      orderBy: { entryDate: 'asc' }
    });
  }
  if (store === 'journal') {
    return prisma.journalVoucher.findMany({
      where: {
        userId,
        transactionType: rule.series,
        status: { not: 'cancelled' },
        ...(dateFilter ? { voucherDate: dateFilter } : {})
      },
      orderBy: { typeBillNumber: 'asc' }
    });
  }
  if (store === 'note') {
    const type = parseNoteType(rule.series);
    if (!type) return [];
    return prisma.creditDebitNote.findMany({
      where: {
        userId,
        status: { not: 'cancelled' },
        noteKind: type.noteKind,
        noteSide: type.noteSide,
        ...(dateFilter ? { noteDate: dateFilter } : {})
      },
      orderBy: { voucherNumber: 'asc' }
    });
  }
  return [];
}

function serialOf(store, rule, row) {
  if (store === 'sales') return liveNumber(row.typeBillNumber || row.invoiceNumber);
  if (store === 'sales-order') return liveNumber(row.orderNo);
  if (store === 'purchase') return liveNumber(row.typeBillNumber);
  if (store === 'grey-purchase') return liveNumber(row.typeBillNumber || row.srNo);
  if (store === 'grey-return') return liveNumber(row.voucherNo);
  if (store === 'mill-dispatch') return challanNumber(row.challanNo) || liveNumber(row.srNo);
  if (store === 'mill-receipt') return liveNumber(row.voucherNo);
  if (store === 'work-despatch') return challanNumber(row.challanNo) || liveNumber(row.srNo);
  if (store === 'work-receipt') return liveNumber(row.voucherNo);
  if (store === 'bank') return challanNumber(row.voucherNumber) || liveNumber(row.voucherNumber);
  if (store === 'journal') return liveNumber(row.typeBillNumber);
  if (store === 'note') return liveNumber(printedNoteVoucher(row.voucherNumber));
  return 0;
}

function printedOf(store, rule, row) {
  if (store === 'sales') return printedSaleNo(row, rule);
  if (store === 'note') return formatNoteNumber(rule.series, row.voucherNumber) || String(serialOf(store, rule, row) || '');
  if (store === 'work-despatch') {
    const challan = text(row.challanNo);
    const suffix = rule.billSuffix;
    if (challan) return suffix && !challan.toUpperCase().endsWith(`/${suffix}`) ? `${challan}/${suffix}` : challan;
  }
  if (store === 'mill-dispatch') {
    const challan = text(row.challanNo) || String(serialOf(store, rule, row) || '');
    return rule.billSuffix && challan && !challan.toUpperCase().endsWith(`/${rule.billSuffix}`) ? `${challan}/${rule.billSuffix}` : challan;
  }
  const serial = serialOf(store, rule, row);
  const plain = serial ? String(serial) : '';
  return rule.billSuffix && plain ? `${plain}/${rule.billSuffix}` : plain;
}

function dateOf(store, row) {
  if (store === 'sales') return row.orderDate || row.createdAt;
  if (store === 'sales-order') return row.orderDate;
  if (store === 'purchase') return row.billDate || row.createdAt;
  if (store === 'grey-purchase') return row.billDate;
  if (store === 'grey-return') return row.returnDate;
  if (store === 'mill-dispatch') return row.dispatchDate;
  if (store === 'mill-receipt') return row.receiptDate;
  if (store === 'work-despatch') return row.despatchDate;
  if (store === 'work-receipt') return row.receiptDate;
  if (store === 'bank') return row.entryDate;
  if (store === 'journal') return row.voucherDate;
  if (store === 'note') return row.noteDate;
  return row.createdAt;
}

function partyNameOf(store, row) {
  if (store === 'sales') return row.buyerName;
  if (store === 'purchase') return row.supplier?.name || '';
  if (store === 'mill-dispatch') return row.millName;
  if (store === 'mill-receipt') return row.millName;
  if (store === 'journal' || store === 'bank' || store === 'note' || store === 'sales-order' || store === 'grey-purchase' || store === 'grey-return' || store === 'work-despatch' || store === 'work-receipt') {
    return row.partyName;
  }
  return row.partyName || row.millName || '';
}

function amountOf(store, row) {
  if (store === 'sales') return saleTotals(row).totals.net;
  if (store === 'sales-order') return num(row.netAmount);
  if (store === 'purchase') return num(row.grandTotal);
  if (store === 'grey-purchase' || store === 'grey-return' || store === 'note') return num(row.netAmount);
  if (store === 'mill-dispatch') return round2(num(row.despMts) * num(row.rate));
  if (store === 'mill-receipt' || store === 'work-receipt') return num(row.invoiceValue || row.netAfterTds);
  if (store === 'work-despatch') return num(row.totalAmount);
  if (store === 'bank' || store === 'journal') return num(row.amount);
  return 0;
}

function inRange(serial, from, to) {
  return serial >= from && serial <= to;
}

export async function listPrintRange(userId, { series, from, to, year }) {
  const rule = getPostingRule(series);
  const store = storeFor(series);
  if (!rule || !store) {
    const error = new Error('That series cannot be printed.');
    error.status = 400;
    throw error;
  }
  const start = liveNumber(from) || challanNumber(from);
  const end = liveNumber(to) || challanNumber(to) || start;
  if (!start) {
    const error = new Error('Type the serial number to print.');
    error.status = 400;
    throw error;
  }
  const fromNo = Math.min(start, end);
  const toNo = Math.max(start, end);
  if (toNo - fromNo > 199) {
    const error = new Error('Print up to 200 serial numbers at a time.');
    error.status = 400;
    throw error;
  }
  const fy = yearOf(year);
  const rows = await loadStore(userId, store, rule, fy);
  const found = [];
  const seen = new Set();
  for (const row of rows) {
    if (!inYear(dateOf(store, row), fy)) continue;
    const serial = serialOf(store, rule, row);
    if (!inRange(serial, fromNo, toNo) || seen.has(serial)) continue;
    seen.add(serial);
    found.push(listRow(store, rule, row, printedOf(store, rule, row), dateOf(store, row), partyNameOf(store, row), amountOf(store, row)));
  }
  found.sort((a, b) => liveNumber(a.printedNo) - liveNumber(b.printedNo) || a.printedNo.localeCompare(b.printedNo));
  const missing = [];
  for (let n = fromNo; n <= toNo; n += 1) {
    if (!seen.has(n)) missing.push(n);
  }
  return {
    series: rule.series,
    seriesCode: rule.seriesCode,
    billingForm: rule.billingForm,
    kind: printKind(rule),
    title: printTitle(rule),
    from: fromNo,
    to: toNo,
    year: fy.label,
    rows: found,
    missing
  };
}

function baseDoc(rule, company, party, extra) {
  return {
    series: rule.series,
    seriesCode: rule.seriesCode,
    billingForm: rule.billingForm,
    gstDocumentType: rule.gstDocumentType,
    kind: printKind(rule),
    title: printTitle(rule),
    company,
    ...party,
    ...extra
  };
}

function saleBillInput(company, bill, rule, party, sale) {
  const printedNo = printedSaleNo(bill, rule);
  return {
    companyName: company.companyName,
    companyAddress: company.companyAddress,
    companyPhone: company.companyPhone,
    companyGstin: company.companyGstin,
    companyPan: company.companyPan,
    companyUdyam: company.companyUdyam,
    billNo: printedNo,
    billDate: bill.orderDate || bill.createdAt,
    partyName: party.partyName,
    partyGstin: party.partyGstin,
    address1: party.address1,
    address2: party.address2,
    city: party.city || bill.station || '',
    state: party.state,
    pincode: party.pincode,
    phone: party.phone || bill.buyerPhone || '',
    broker: bill.agentName || party.broker,
    haste: bill.haste || '',
    station: bill.station || party.city || '',
    transport: bill.transportName || party.transport,
    lrNo: bill.lrNo || '',
    lrDate: bill.lrDate || '',
    orderNo: bill.sourceSalesOrder?.orderNo ? String(bill.sourceSalesOrder.orderNo) : (bill.orderNumber || ''),
    hsn: sale.lines.find(line => line.hsn)?.hsn || '',
    dueDays: num(bill.grace),
    remarks: bill.remarks || '',
    terms: company.terms,
    lines: sale.lines.map(line => ({
      itemName: line.itemName,
      category: line.category,
      pack: line.pack,
      cloth: line.cloth,
      pcs: line.pcs,
      cut: line.cut,
      lessFold: line.lessFold,
      mts: line.mts,
      rate: line.rate,
      unit: line.unit,
      amount: line.amount,
      gstRate: line.gstRate
    })),
    totalPcs: sale.totals.pcs,
    totalMts: sale.totals.mts,
    grossAmount: sale.totals.gross,
    taxable: sale.totals.taxable,
    cgst: sale.totals.cgst,
    sgst: sale.totals.sgst,
    igst: sale.totals.igst,
    netAmount: sale.totals.discountAlreadyInNet || !(sale.totals.discount > 0.5)
      ? sale.totals.net
      : sale.totals.net,
    discount: sale.totals.discount,
    discountAlreadyInNet: sale.totals.discountAlreadyInNet,
    adjustments: sale.adjustments,
    bankName: company.bankName,
    bankAccount: company.bankAccount,
    bankIfsc: company.bankIfsc,
    irn: bill.einvoiceStatus === 'cancelled' ? '' : (bill.einvoiceIrn || ''),
    ackNo: bill.einvoiceStatus === 'cancelled' ? '' : (bill.einvoiceAckNo || ''),
    ewayBillNo: bill.ewayBillNo || '',
    transporterId: bill.ewayBillTransporterId || ''
  };
}

function allocationsOf(raw) {
  const rows = Array.isArray(raw) ? raw : [];
  return rows.map(row => ({
    bill: text(row.billNumber || row.billNo || row.voucherNumber || row.ref),
    type: text(row.billType || row.transactionType || row.type),
    amount: num(row.amount ?? row.adjust ?? row.allocated)
  })).filter(row => row.bill || row.amount);
}

export async function loadPrintDocuments(userId, { series, from, to, year, ids }) {
  const range = await listPrintRange(userId, { series, from, to, year });
  const wanted = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
  const rows = wanted ? range.rows.filter(row => wanted.has(row.id)) : range.rows;
  const rule = getPostingRule(series);
  const store = storeFor(series);
  const fy = yearOf(year);
  const [company, book, loaded] = await Promise.all([
    companyOf(userId),
    partyBook(userId),
    loadStore(userId, store, rule, fy)
  ]);
  const byId = new Map(loaded.map(row => [row.id, row]));
  const documents = [];
  for (const item of rows) {
    const row = byId.get(item.id);
    if (!row) continue;
    documents.push(toDocument(store, rule, row, company, book, item));
  }
  return { ...range, company, documents };
}

function toDocument(store, rule, row, company, book, item) {
  const printedNo = item.printedNo;
  const date = item.date;
  if (store === 'sales') {
    const party = partyOf(book, row.buyerName, {
      partyGstin: row.customer?.gstNumber,
      address1: row.customer?.address,
      address2: row.customer?.addressLine2,
      city: row.customer?.city,
      state: row.customer?.state,
      pincode: row.customer?.pincode,
      phone: row.customer?.mobileNumber || row.buyerPhone,
      broker: row.agentName,
      transport: row.transportName
    });
    const sale = saleTotals(row);
    const saleBill = printKind(rule) === 'tax-invoice' ? saleBillInput(company, row, rule, party, sale) : null;
    return baseDoc(rule, company, party, {
      id: row.id,
      printedNo,
      date,
      editPath: item.editPath,
      station: row.station || '',
      haste: row.haste || '',
      lrNo: row.lrNo || '',
      lrDate: row.lrDate || '',
      orderNo: saleBill?.orderNo || row.orderNumber || '',
      remarks: row.remarks || '',
      hsn: sale.lines.find(line => line.hsn)?.hsn || '',
      dueDays: num(row.grace),
      lines: sale.lines,
      totals: sale.totals,
      adjustments: sale.adjustments,
      saleBill,
      signedQr: row.einvoiceStatus === 'cancelled' ? '' : (row.einvoiceSignedQr || ''),
      irn: row.einvoiceStatus === 'cancelled' ? '' : (row.einvoiceIrn || '')
    });
  }
  if (store === 'sales-order') {
    const party = partyOf(book, row.partyName, {
      partyGstin: row.partyGstin || row.customer?.gstNumber,
      address1: row.customer?.address,
      city: row.customer?.city,
      state: row.state || row.customer?.state,
      phone: row.customer?.mobileNumber,
      broker: row.brokerName,
      transport: row.transportName
    });
    const lines = readLines(row.lineItems);
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      station: row.station || '', haste: row.haste || '', remarks: row.remarks || '',
      hsn: row.hsnCode || '', lines, totals: moneyTotals(row, lines)
    });
  }
  if (store === 'purchase') {
    const party = partyOf(book, row.supplier?.name, {
      partyGstin: row.partyGstin || row.supplier?.gstNumber,
      address1: row.supplier?.address,
      address2: row.supplier?.addressLine2,
      city: row.supplier?.city,
      state: row.supplier?.state,
      pincode: row.supplier?.pincode,
      phone: row.supplier?.mobileNumber,
      broker: row.agentName,
      transport: row.transportName
    });
    const lines = readLines(row.lineItems);
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      station: row.station || '', haste: row.haste || '', remarks: row.remarks || '',
      lrNo: row.lrNo || '', orderNo: row.supplierBillNo || row.billNumber || '',
      purchaseAccount: row.purchaseAccount || rule.saleOrPurchaseAccount || '',
      lines, totals: moneyTotals({ ...row, netAmount: row.grandTotal }, lines)
    });
  }
  if (store === 'grey-purchase') {
    const party = partyOf(book, row.partyName, { partyGstin: row.partyGstin, broker: row.brokerName });
    const lines = readLines(row.lineItems);
    if (!lines.length) {
      lines.push({
        sr: 1, itemName: row.quality || 'GREY', category: '', pack: '', cloth: '',
        pcs: num(row.recTaka), cut: 0, lessFold: 0, mts: num(row.recMts), rate: num(row.purRate),
        unit: 'MTS', amount: num(row.grossAmount), gstRate: num(row.gstRate), hsn: row.hsnCode || '', challan: '', remark: ''
      });
    }
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      remarks: row.remarks || '', hsn: row.hsnCode || '', orderNo: row.billNo || '',
      lines, totals: moneyTotals(row, lines)
    });
  }
  if (store === 'grey-return') {
    const party = partyOf(book, row.partyName, { partyGstin: row.partyGstin, broker: row.brokerName, transport: row.transport });
    const lines = [{
      sr: 1, itemName: row.quality || 'GREY', category: '', pack: '', cloth: '',
      pcs: num(row.pcs), cut: 0, lessFold: 0, mts: num(row.mts), rate: num(row.rate),
      unit: 'MTS', amount: num(row.grossAmount), gstRate: num(row.gstRate), hsn: row.hsnCode || '', challan: row.challanNo || '', remark: ''
    }];
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      station: row.station || '', remarks: row.remarks || '', hsn: row.hsnCode || '',
      lrNo: row.lrNo || '', lines, totals: moneyTotals(row, lines)
    });
  }
  if (store === 'mill-dispatch') {
    const party = partyOf(book, row.millName, { broker: row.brokerName });
    const lines = [{
      sr: 1, itemName: row.quality || 'GREY', category: row.printStyle || '', pack: '', cloth: '',
      pcs: num(row.despTaka), cut: num(row.cut), lessFold: 0, mts: num(row.despMts), rate: num(row.rate),
      unit: 'MTS', amount: round2(num(row.despMts) * num(row.rate)), gstRate: 0, hsn: '', challan: row.challanNo || '', remark: ''
    }];
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      remarks: row.remark || '', orderNo: row.purBillNo || '',
      lines, totals: moneyTotals({ grossAmount: lines[0].amount, netAmount: lines[0].amount, totalMts: row.despMts }, lines)
    });
  }
  if (store === 'mill-receipt') {
    const party = partyOf(book, row.millName, { partyGstin: row.millGstin });
    const lines = [{
      sr: 1, itemName: row.quality || 'FINISH', category: row.printStyle || '', pack: '', cloth: '',
      pcs: num(row.recTaka), cut: 0, lessFold: 0, mts: num(row.recMts), rate: num(row.jobRate),
      unit: 'MTS', amount: num(row.jobAmount || row.grossAmount), gstRate: num(row.gstRate), hsn: row.hsnCode || '', challan: row.despNo || row.recChallan || '', remark: ''
    }];
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      remarks: row.remarks || '', hsn: row.hsnCode || '', orderNo: row.billNo || '',
      lotNo: row.lotNo || '', greyMts: num(row.greyMts), shortMts: num(row.shortMts),
      lines, totals: moneyTotals(row, lines)
    });
  }
  if (store === 'work-despatch' || store === 'work-receipt') {
    const party = partyOf(book, row.partyName, { partyGstin: row.partyGstin, broker: row.brokerName });
    const lines = readLines(row.lineItems);
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      remarks: row.remarks || '', hsn: row.hsnCode || '', lrNo: row.lrNo || '',
      orderNo: row.challanNo || row.billNo || '',
      lines, totals: moneyTotals(store === 'work-despatch' ? { ...row, grossAmount: row.totalAmount, netAmount: row.totalAmount } : row, lines)
    });
  }
  if (store === 'note') {
    const party = partyOf(book, row.partyName);
    const lines = [{
      sr: 1, itemName: row.remarks || rule.series, category: '', pack: '', cloth: '',
      pcs: num(row.pieces), cut: 0, lessFold: 0, mts: num(row.quantity), rate: 0,
      unit: '', amount: num(row.grossAmount), gstRate: num(row.gstRate), hsn: row.hsnSac || '', challan: row.challanNumber || '', remark: row.remarks || ''
    }];
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      remarks: row.remarks || '', hsn: row.hsnSac || '', orderNo: row.refBillNumber || '',
      noteNumber: row.noteNumber || printedNo,
      lines, totals: moneyTotals(row, lines)
    });
  }
  if (store === 'journal') {
    const party = partyOf(book, row.partyName);
    const debit = row.partySide === 'debit' ? row.partyName : row.oppositeAccount;
    const credit = row.partySide === 'debit' ? row.oppositeAccount : row.partyName;
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      remarks: row.remarks || row.narration || '',
      journal: { debitAccount: debit, creditAccount: credit, amount: num(row.amount), narration: row.narration || '' },
      lines: [],
      totals: moneyTotals({ netAmount: row.amount, grossAmount: row.amount }, [])
    });
  }
  if (store === 'bank') {
    const party = partyOf(book, row.partyName);
    return baseDoc(rule, company, party, {
      id: row.id, printedNo, date, editPath: item.editPath,
      remarks: row.remarks || '',
      bank: {
        entryType: row.entryType,
        bankName: row.bankName || '',
        chequeNumber: row.chequeNumber || row.referenceNumber || '',
        chequeDate: row.chequeDate || '',
        allocations: allocationsOf(row.billAllocations)
      },
      lines: [],
      totals: moneyTotals({ netAmount: row.amount, grossAmount: row.grossAmount || row.amount }, [])
    });
  }
  return baseDoc(rule, company, partyOf(book, item.partyName), {
    id: row.id, printedNo, date, editPath: item.editPath, lines: [], totals: moneyTotals({}, [])
  });
}
