import express from 'express';
import { PrismaClient } from '@prisma/client';
import { body, validationResult } from 'express-validator';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import {
  OPENING_BANK_BALANCE,
  AGING_BUCKETS,
  agingBucket,
  daysSince,
  getOrderPartyName,
  getPaidAmountsByBillType,
  getPaidAmountsByOrderId,
  isSalesGoodsReturn,
  isPurchaseReturn,
  applyBillRoundOff,
  mapOrderToPendingBill,
  releaseBouncedBillOutstanding,
  mapPurchaseBillToPendingBill,
  mapWorkReceiptToPendingBill,
  isWorkReceiptBill,
  forEachUniqueBillAllocation,
  matchesPartyName,
  matchesSupplierName,
  roundMoney,
  sameAccountName
} from '../utils/orderBilling.js';
import { applyInterestFields } from '../utils/interestCalculation.js';
import {
  assertBankReconAccount,
  buildBankReconciliation,
  parseReconDay
} from '../utils/bankReconciliation.js';
import { buildCustomerLedger, buildSupplierLedger } from '../utils/accountLedger.js';
import {
  ERP_TRANSACTION_TYPES,
  normalizeTransactionType,
  DEFAULT_SALES_TRANSACTION_TYPE,
  DEFAULT_PURCHASE_TRANSACTION_TYPE,
  isExpensePurchaseType
} from '../constants/erpTransactionTypes.js';
import { getPostingRule, postingSaleOrPurchaseAccount } from '../constants/erpTransactionPostingRules.js';
import {
  bankCashEntryType,
  bankCashPaymentMode,
  chequeReturnedRemark,
  chequeReturnVoucherRemark,
  displayUnadjBillNumber,
  formatBillNosRemark,
  isBankCashSeries,
  isChequeReturnedEntry,
  unadjCopiesJournal,
  isUnadjAllocation,
  nextNumberFromVoucherList,
  normalizeBankCashSeries,
  slipNumberFromDate,
  UNADJ_BILL_TYPE,
  unadjAmountCreated
} from '../constants/bankCashSeries.js';
import { allocateNextTypeBillNumber } from '../utils/transactionBilling.js';
import { ensurePartyMaster } from '../utils/partyMaster.js';
import { getPendingCreditDebitNotes } from '../utils/creditDebitNotes.js';
import {
  countsOnBillOutstanding,
  getPaidAmountsByJournalId,
  getPendingJournalVouchers,
  mapJournalVoucherToPendingItem
} from '../utils/journalVouchers.js';

const router = express.Router();
const prisma = new PrismaClient();

const ENTRY_TYPES = ['payment', 'receipt'];
const PARTY_TYPES = ['customer', 'supplier', 'other'];
const LINKED_TYPES = ['sales_invoice', 'purchase_bill', 'order', 'none'];

const optionalString = (value) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
};

const optionalDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const optionalEntryDate = (value) => {
  if (!value) return new Date();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
};

function normalizePayload(body) {
  const amount = Number(body.amount);
  const billAllocations = Array.isArray(body.billAllocations) ? body.billAllocations : null;
  const series = isBankCashSeries(body.transactionType)
    ? normalizeBankCashSeries(body.transactionType)
    : optionalString(body.transactionType);
  const entryType = series && isBankCashSeries(series)
    ? bankCashEntryType(series)
    : (ENTRY_TYPES.includes(body.entryType) ? body.entryType : 'payment');
  const paymentMode = series && isBankCashSeries(series)
    ? bankCashPaymentMode(series)
    : (optionalString(body.paymentMode) || 'bank');
  const entryDate = optionalEntryDate(body.entryDate);
  const cashAccount = postingSaleOrPurchaseAccount(series) || 'CASH A/C';
  let bankName = optionalString(body.bankName);
  if (paymentMode === 'cash') {
    bankName = cashAccount;
  }
  const slipNumber = optionalString(body.slipNumber) || slipNumberFromDate(entryDate);
  const billNos = formatBillNosRemark(billAllocations);
  const billNumber = optionalString(body.billNumber)
    || (billNos ? billNos.replace(/^BILL NOS\.\s*/i, '') : null)
    || null;

  return {
    entryType,
    entryDate,
    voucherNumber: optionalString(body.voucherNumber),
    companyName: optionalString(body.companyName),
    bankName,
    accountName: optionalString(body.accountName),
    partyType: PARTY_TYPES.includes(body.partyType) ? body.partyType : 'other',
    partyName: optionalString(body.partyName),
    linkedType: LINKED_TYPES.includes(body.linkedType) ? body.linkedType : 'none',
    linkedId: optionalString(body.linkedId),
    amount: Number.isFinite(amount) ? roundMoney(amount) : 0,
    paymentMode,
    referenceNumber: optionalString(body.referenceNumber),
    chequeNumber: optionalString(body.chequeNumber),
    chequeDate: optionalDate(body.chequeDate),
    slipNumber,
    billNumber,
    transactionType: series,
    billAllocations,
    grossAmount: roundMoney(body.grossAmount),
    adjustPending: roundMoney(body.adjustPending),
    netBillAmount: roundMoney(body.netBillAmount),
    adjustAdd: roundMoney(body.adjustAdd),
    taxableValuePaidBills: roundMoney(body.taxableValuePaidBills),
    remarks: optionalString(body.remarks) || billNos || null
  };
}

async function getCompanyName(userId) {
  const [profile, user] = await Promise.all([
    prisma.businessProfile.findUnique({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { firmName: true, name: true } })
  ]);
  return profile?.tradeName || profile?.legalName || user?.firmName || user?.name || 'Company';
}

const roundMoneyLocal = roundMoney;

async function getBankBalance(userId, bankName) {
  const where = { userId };
  if (bankName) {
    where.bankName = { equals: bankName, mode: 'insensitive' };
  }
  const entries = await prisma.bankEntry.findMany({
    where,
    select: { entryType: true, amount: true }
  });
  const movement = entries.reduce((balance, entry) => {
    if (entry.entryType === 'receipt') return balance + entry.amount;
    if (entry.entryType === 'payment') return balance - entry.amount;
    return balance;
  }, 0);
  return roundMoneyLocal(OPENING_BANK_BALANCE + movement);
}

async function getCompletedOrders(userId, partyName = '') {
  const name = String(partyName || '').trim();
  return prisma.order.findMany({
    where: {
      userId,
      status: 'completed',
      ...(name ? {
        OR: [
          { buyerName: { contains: name, mode: 'insensitive' } },
          { customer: { is: { organizationName: { contains: name, mode: 'insensitive' } } } }
        ]
      } : {})
    },
    include: { customer: true },
    orderBy: [{ invoiceNumber: 'asc' }, { createdAt: 'asc' }]
  });
}

async function getCompletedOrderParties(userId) {
  const [orders, paidByOrderId, paidByInvoiceId] = await Promise.all([
    getCompletedOrders(userId),
    getPaidAmountsByOrderId(prisma, userId),
    getPaidAmountsByBillType(prisma, userId, 'sales_invoice')
  ]);
  const partyMap = new Map();
  const orderIds = new Set(orders.map(order => order.id));

  for (const order of orders) {
    const name = getOrderPartyName(order);
    if (!name) continue;
    const current = partyMap.get(name.toLowerCase()) || {
      name,
      orderCount: 0,
      pendingAmount: 0
    };
    current.orderCount += 1;
    partyMap.set(name.toLowerCase(), current);
  }

  for (const order of orders) {
    const name = getOrderPartyName(order);
    if (!name) continue;
    const bill = mapOrderToPendingBill(order, paidByOrderId);
    const current = partyMap.get(name.toLowerCase());
    if (current) current.pendingAmount = roundMoneyLocal(current.pendingAmount + bill.pendingAmount);
  }

  const invoices = await prisma.salesInvoice.findMany({
    where: { userId },
    include: { customer: true }
  });

  for (const invoice of invoices) {
    if (orderIds.has(invoice.orderId)) continue;
    const buyerSnapshot = invoice.buyerSnapshot && typeof invoice.buyerSnapshot === 'object'
      ? invoice.buyerSnapshot
      : {};
    const name = String(invoice.customer?.organizationName || buyerSnapshot.name || '').trim();
    if (!name) continue;
    const pendingAmount = applyBillRoundOff(
      invoice.grandTotal,
      (invoice.amountPaid || 0) + (paidByInvoiceId.get(invoice.id) || 0)
    ).pendingAmount;
    const current = partyMap.get(name.toLowerCase()) || {
      name,
      orderCount: 0,
      pendingAmount: 0
    };
    current.orderCount += 1;
    current.pendingAmount = roundMoneyLocal(current.pendingAmount + pendingAmount);
    partyMap.set(name.toLowerCase(), current);
  }

  const [journals, paidByJournalId] = await Promise.all([
    prisma.journalVoucher.findMany({
      where: { userId, partyType: 'customer', status: { not: 'cancelled' } }
    }),
    getPaidAmountsByJournalId(prisma, userId)
  ]);
  for (const voucher of journals) {
    const name = String(voucher.partyName || '').trim();
    if (!name) continue;
    const pending = mapJournalVoucherToPendingItem(voucher, paidByJournalId, 'customer');
    const signed = pending.adjustDirection === 'deduct' ? -pending.pendingAmount : pending.pendingAmount;
    const current = partyMap.get(name.toLowerCase()) || { name, orderCount: 0, pendingAmount: 0 };
    current.orderCount += 1;
    current.pendingAmount = roundMoneyLocal(current.pendingAmount + signed);
    partyMap.set(name.toLowerCase(), current);
  }

  return Array.from(partyMap.values())
    .filter(party => party.orderCount > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function getPendingOrderBills(userId, partyName, transactionType, excludeEntryId = null) {
  const paidOpts = excludeEntryId ? { excludeEntryId } : {};
  const [orders, paidByOrderId, paidByInvoiceId] = await Promise.all([
    getCompletedOrders(userId, partyName),
    getPaidAmountsByOrderId(prisma, userId, paidOpts),
    getPaidAmountsByBillType(prisma, userId, 'sales_invoice', paidOpts)
  ]);

  const normalizedType = transactionType ? normalizeTransactionType(transactionType) : null;

  const orderBills = orders
    .filter(order => matchesPartyName(order, partyName))
    .filter(order => !isSalesGoodsReturn(order.transactionType))
    .filter(order => !normalizedType || normalizeTransactionType(order.transactionType, DEFAULT_SALES_TRANSACTION_TYPE) === normalizedType)
    .map(order => mapOrderToPendingBill(order, paidByOrderId))
    .filter(bill => bill.pendingAmount > 0);

  const coveredOrderIds = new Set(orders
    .filter(order => matchesPartyName(order, partyName))
    .map(order => order.id));

  const invoices = await prisma.salesInvoice.findMany({
    where: { userId },
    include: { customer: true, order: { select: { id: true, invoiceNumber: true, orderNumber: true } } },
    orderBy: [{ invoiceDate: 'asc' }, { createdAt: 'asc' }]
  });

  const invoiceBills = invoices
    .filter(invoice => {
      if (coveredOrderIds.has(invoice.orderId)) return false;
      const buyerSnapshot = invoice.buyerSnapshot && typeof invoice.buyerSnapshot === 'object'
        ? invoice.buyerSnapshot
        : {};
      const customerName = invoice.customer?.organizationName || buyerSnapshot.name || '';
      return matchesPartyName({ buyerName: customerName, customer: invoice.customer }, partyName);
    })
    .map(invoice => {
      const rounded = applyBillRoundOff(
        invoice.grandTotal,
        (invoice.amountPaid || 0) + (paidByInvoiceId.get(invoice.id) || 0)
      );
      const billDate = invoice.invoiceDate;
      return applyInterestFields({
        billId: invoice.id,
        billType: 'sales_invoice',
        billNumber: invoice.invoiceNumber,
        voucherNumber: invoice.order?.orderNumber || invoice.invoiceNumber,
        billDate,
        days: daysSince(billDate),
        grace: invoice.customer?.graceDays,
        adatDisc: roundMoney(invoice.discountAmount),
        billAmount: rounded.billAmount,
        pendingAmount: rounded.pendingAmount,
        taxableAmount: roundMoney(invoice.taxableAmount),
        adjustAmount: 0
      }, invoice.customer || {});
    })
    .filter(bill => bill.pendingAmount > 0);

  return [...orderBills, ...invoiceBills]
    .sort(compareOldestOutstanding);
}

async function getPurchaseBillRecords(userId, partyName = '') {
  const name = String(partyName || '').trim();
  return prisma.purchaseBill.findMany({
    where: {
      userId,
      status: 'posted',
      ...(name ? { supplier: { is: { name: { contains: name, mode: 'insensitive' } } } } : {})
    },
    include: { supplier: true },
    orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
  });
}

async function getPurchaseBillParties(userId) {
  const [bills, paidByBillId] = await Promise.all([
    getPurchaseBillRecords(userId),
    getPaidAmountsByBillType(prisma, userId, 'purchase_bill')
  ]);
  const partyMap = new Map();

  for (const bill of bills) {
    const name = bill.supplier?.name?.trim();
    if (!name) continue;
    const pendingBill = mapPurchaseBillToPendingBill(bill, paidByBillId);
    const signedPending = isPurchaseReturn(bill.transactionType)
      ? -roundMoneyLocal(pendingBill.billAmount)
      : pendingBill.pendingAmount;
    const current = partyMap.get(name.toLowerCase()) || {
      name,
      billCount: 0,
      pendingAmount: 0
    };
    current.billCount += 1;
    current.pendingAmount = roundMoneyLocal(current.pendingAmount + signedPending);
    partyMap.set(name.toLowerCase(), current);
  }

  const [journals, paidByJournalId] = await Promise.all([
    prisma.journalVoucher.findMany({
      where: { userId, partyType: 'supplier', status: { not: 'cancelled' } }
    }),
    getPaidAmountsByJournalId(prisma, userId)
  ]);
  for (const voucher of journals) {
    const name = String(voucher.partyName || '').trim();
    if (!name) continue;
    const pending = mapJournalVoucherToPendingItem(voucher, paidByJournalId, 'supplier');
    const signed = pending.adjustDirection === 'deduct' ? -pending.pendingAmount : pending.pendingAmount;
    const current = partyMap.get(name.toLowerCase()) || { name, billCount: 0, pendingAmount: 0 };
    current.billCount += 1;
    current.pendingAmount = roundMoneyLocal(current.pendingAmount + signed);
    partyMap.set(name.toLowerCase(), current);
  }

  return Array.from(partyMap.values())
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Prior bank entries for this party whose cash was not fully applied to bills.
 * Returned as UNADJ PAYMENT rows (Empire: type "U", bill no "4 B").
 */
function unadjLabel(value) {
  return String(value || '').replace(/\*/g, '').replace(/\s+/g, '').toLowerCase();
}

/** A receipt can settle an unadjusted voucher by its printed number when the stored id is a different row. */
function consumedUnadjByEntryId(entries) {
  const byId = new Map((entries || []).map(entry => [entry.id, entry]));
  const consumed = new Map();
  const add = (id, amount) => {
    if (!id || amount <= 0) return;
    consumed.set(id, roundMoney((consumed.get(id) || 0) + amount));
  };
  forEachUniqueBillAllocation(entries, (allocation, source) => {
    if (!isUnadjAllocation(allocation)) return;
    const amount = roundMoney(allocation.adjustAmount);
    if (amount <= 0) return;
    const direct = byId.get(allocation.billId);
    if (direct && unadjAmountCreated(direct) > 0) {
      add(direct.id, amount);
      return;
    }
    const label = unadjLabel(allocation.billNumber || allocation.voucherNumber);
    const party = String(source?.partyName || '').trim().toLowerCase();
    const match = (entries || []).find(entry =>
      unadjAmountCreated(entry) > 0
      && String(entry.partyName || '').trim().toLowerCase() === party
      && unadjLabel(displayUnadjBillNumber(entry)) === label
    );
    add(match?.id || allocation.billId, amount);
  });
  return consumed;
}

async function getPendingUnadjPayments(userId, partyName, partyType, excludeEntryId = null) {
  // Supplier part payments use payment vouchers; customer part receipts use receipt vouchers.
  const entryType = partyType === 'supplier' ? 'payment' : 'receipt';
  const [entries, excluded] = await Promise.all([
    prisma.bankEntry.findMany({
      where: {
        userId,
        entryType,
        ...(partyName ? { partyName: { contains: String(partyName).trim(), mode: 'insensitive' } } : {}),
        ...(excludeEntryId ? { id: { not: excludeEntryId } } : {})
      },
      select: {
        id: true,
        entryDate: true,
        voucherNumber: true,
        billNumber: true,
        amount: true,
        partyName: true,
        partyType: true,
        billAllocations: true,
        transactionType: true
      },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
    }),
    excludeEntryId
      ? prisma.bankEntry.findFirst({
        where: { id: excludeEntryId, userId },
        select: { transactionType: true, voucherNumber: true }
      })
      : null
  ]);

  const partyEntries = entries.filter(entry => {
    const nameOk = partyType === 'supplier'
      ? matchesSupplierName(entry.partyName, partyName)
      : (matchesPartyName(
        { buyerName: entry.partyName, customer: { organizationName: entry.partyName } },
        partyName
      ) || matchesSupplierName(entry.partyName, partyName));
    if (!nameOk) return false;
    if (
      excluded?.voucherNumber
      && entry.voucherNumber === excluded.voucherNumber
      && String(entry.transactionType || '') === String(excluded.transactionType || '')
    ) return false;
    // Prefer same partyType when stored; allow legacy rows with null/other.
    if (entry.partyType && entry.partyType !== 'other' && entry.partyType !== partyType) return false;
    return true;
  });

  const consumedByUnadjId = consumedUnadjByEntryId(partyEntries);
  const journalNos = partyEntries
    .map(entry => String(entry.billNumber || '').trim().match(/^(\d+)\s*J$/i)?.[1])
    .filter(Boolean);
  const copiedJournals = journalNos.length
    ? await prisma.journalVoucher.findMany({
      where: { userId, transactionType: 'JOURNAL', voucherNumber: { in: [...new Set(journalNos)] } },
      select: { transactionType: true, voucherNumber: true, amount: true, partyName: true, oppositeAccount: true }
    })
    : [];

  const rows = [];
  for (const entry of partyEntries) {
    if (unadjCopiesJournal(entry, copiedJournals)) continue;
    const created = unadjAmountCreated(entry);
    if (created <= 0) continue;
    const consumed = consumedByUnadjId.get(entry.id) || 0;
    const pendingAmount = roundMoney(Math.max(created - consumed, 0));
    if (pendingAmount <= 0) continue;
    const billNumber = displayUnadjBillNumber(entry);
    rows.push({
      billId: entry.id,
      billType: UNADJ_BILL_TYPE,
      billNumber,
      transactionType: 'UNADJ PAYMENT',
      voucherNumber: entry.voucherNumber || null,
      billDate: entry.entryDate,
      days: daysSince(entry.entryDate),
      grace: 0,
      adatDisc: 0,
      billAmount: created,
      pendingAmount,
      taxableAmount: 0,
      adjustAmount: 0,
      entryKind: UNADJ_BILL_TYPE,
      adjustDirection: 'deduct'
    });
  }

  return rows.sort(compareOldestOutstanding);
}

async function getPendingWorkReceiptBills(userId, partyName, excludeEntryId = null) {
  const [receipts, paidByReceiptId] = await Promise.all([
    prisma.workReceipt.findMany({
      where: {
        userId,
        status: { not: 'cancelled' },
        ...(partyName ? { partyName: { contains: String(partyName).trim(), mode: 'insensitive' } } : {})
      },
      select: {
        id: true,
        partyName: true,
        transactionType: true,
        billNo: true,
        voucherNo: true,
        receiptDate: true,
        createdAt: true,
        invoiceValue: true,
        taxableAmount: true,
        grossAmount: true,
        tdsPercent: true,
        tdsAmount: true,
        netAfterTds: true,
        discountAmount: true,
        brokerName: true
      }
    }),
    getPaidAmountsByBillType(prisma, userId, 'work_receipt', excludeEntryId ? { excludeEntryId } : {})
  ]);
  return receipts
    .filter(receipt => isWorkReceiptBill(receipt.transactionType))
    .filter(receipt => !partyName || matchesSupplierName(receipt.partyName, partyName))
    .map(receipt => mapWorkReceiptToPendingBill(receipt, paidByReceiptId))
    .filter(bill => bill.pendingAmount > 0)
    .sort(compareOldestOutstanding);
}

async function getPendingPurchaseBills(userId, partyName, transactionType, excludeEntryId = null) {
  const [bills, paidByBillId] = await Promise.all([
    getPurchaseBillRecords(userId, partyName),
    getPaidAmountsByBillType(prisma, userId, 'purchase_bill', excludeEntryId ? { excludeEntryId } : {})
  ]);

  const normalizedType = transactionType ? normalizeTransactionType(transactionType, DEFAULT_PURCHASE_TRANSACTION_TYPE) : null;

  return bills
    .filter(bill => matchesSupplierName(bill.supplier?.name, partyName))
    .filter(bill => !isPurchaseReturn(bill.transactionType))
    .filter(bill => !normalizedType || normalizeTransactionType(bill.transactionType, DEFAULT_PURCHASE_TRANSACTION_TYPE) === normalizedType)
    .map(bill => mapPurchaseBillToPendingBill(bill, paidByBillId))
    .filter(bill => bill.pendingAmount > 0)
    .sort(compareOldestOutstanding);
}

async function getPendingSalesReturns(userId, partyName, excludeEntryId = null) {
  const [orders, paidByOrderId] = await Promise.all([
    getCompletedOrders(userId, partyName),
    getPaidAmountsByOrderId(prisma, userId, excludeEntryId ? { excludeEntryId } : {})
  ]);
  return orders
    .filter(order => matchesPartyName(order, partyName))
    .filter(order => isSalesGoodsReturn(order.transactionType))
    .map(order => ({
      ...mapOrderToPendingBill(order, paidByOrderId),
      transactionType: order.transactionType || 'SALES GOODS RETURN',
      adjustDirection: 'deduct'
    }))
    .filter(bill => bill.pendingAmount > 0)
    .sort(compareOldestOutstanding);
}

async function getPendingPurchaseReturns(userId, partyName, excludeEntryId = null) {
  const [bills, paidByBillId] = await Promise.all([
    getPurchaseBillRecords(userId, partyName),
    getPaidAmountsByBillType(prisma, userId, 'purchase_bill', excludeEntryId ? { excludeEntryId } : {})
  ]);
  return bills
    .filter(bill => matchesSupplierName(bill.supplier?.name, partyName))
    .filter(bill => isPurchaseReturn(bill.transactionType))
    .map(bill => ({
      ...mapPurchaseBillToPendingBill(bill, paidByBillId),
      transactionType: bill.transactionType || 'FINISH PURCHASE RETURN',
      adjustDirection: 'deduct'
    }))
    .filter(item => item.pendingAmount > 0)
    .sort(compareOldestOutstanding);
}

/** Oldest outstanding bill first. Same date keeps the smaller bill number. */
function compareOldestOutstanding(a, b) {
  const dateA = new Date(a?.billDate || 0).getTime() || 0;
  const dateB = new Date(b?.billDate || 0).getTime() || 0;
  if (dateA !== dateB) return dateA - dateB;
  return String(a?.billNumber || '').localeCompare(String(b?.billNumber || ''), undefined, { numeric: true });
}

const partyBalanceInflight = new Map();

async function computePartyBalance(userId, partyName, partyType) {
  if (partyType === 'supplier' || partyType === 'other') {
    const supplier = await prisma.supplier.findFirst({
      where: { userId, name: { equals: partyName, mode: 'insensitive' } },
      select: { id: true }
    });
    if (supplier) {
      const ledger = await buildSupplierLedger(prisma, userId, supplier.id, { exactName: true });
      return roundMoneyLocal(Number(ledger?.runningBalance) || 0);
    }
    if (partyType === 'supplier') return 0;
  }
  const ledger = await buildCustomerLedger(prisma, userId, partyName, { exactName: true });
  return roundMoneyLocal(Number(ledger?.runningBalance) || 0);
}

async function getPartyBalance(userId, partyName, partyType) {
  const name = String(partyName || '').trim();
  if (!name) return 0;
  const key = `${userId}|${partyType}|${name.toLowerCase()}`;
  const existing = partyBalanceInflight.get(key);
  if (existing) return existing;
  const job = computePartyBalance(userId, name, partyType).finally(() => {
    partyBalanceInflight.delete(key);
  });
  partyBalanceInflight.set(key, job);
  return job;
}

router.get('/completed-order-parties', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const parties = await getCompletedOrderParties(req.user.userId);
    res.json({ parties });
  } catch (error) {
    next(error);
  }
});

router.get('/purchase-bill-parties', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const parties = await getPurchaseBillParties(req.user.userId);
    res.json({ parties });
  } catch (error) {
    next(error);
  }
});

router.get('/next-voucher', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const series = normalizeBankCashSeries(req.query.transactionType);
    const rows = await prisma.bankEntry.findMany({
      where: { userId, transactionType: series },
      select: { voucherNumber: true }
    });
    const companyName = await getCompanyName(userId);
    res.json({
      transactionType: series,
      voucherNumber: nextNumberFromVoucherList(rows.map(row => row.voucherNumber)),
      companyName
    });
  } catch (error) {
    next(error);
  }
});

router.get('/balances', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const bankName = optionalString(req.query.bankName);
    const partyName = optionalString(req.query.partyName);
    const partyType = PARTY_TYPES.includes(req.query.partyType) ? req.query.partyType : 'customer';

    const [bankBalance, partyBalance] = await Promise.all([
      getBankBalance(userId, bankName),
      getPartyBalance(userId, partyName, partyType)
    ]);

    res.json({
      bankBalance: roundMoney(bankBalance),
      partyBalance: roundMoney(partyBalance)
    });
  } catch (error) {
    next(error);
  }
});

router.get('/transaction-types', authenticateToken, requireActiveSubscription, async (req, res) => {
  res.json({ types: ERP_TRANSACTION_TYPES });
});

router.get('/next-type-bill-number', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const transactionType = normalizeTransactionType(
      req.query.transactionType,
      req.query.source === 'purchase_bill' ? DEFAULT_PURCHASE_TRANSACTION_TYPE : DEFAULT_SALES_TRANSACTION_TYPE
    );
    const source = req.query.source === 'purchase_bill' ? 'purchase_bill' : 'order';
    const nextNumber = await prisma.$transaction(async (tx) =>
      allocateNextTypeBillNumber(tx, userId, transactionType, source)
    );
    res.json({ transactionType, typeBillNumber: nextNumber });
  } catch (error) {
    next(error);
  }
});

router.get('/pending-bills', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const partyName = optionalString(req.query.partyName);
    const partyType = PARTY_TYPES.includes(req.query.partyType) ? req.query.partyType : 'customer';
    const excludeEntryId = optionalString(req.query.excludeEntryId);

    if (!partyName) {
      return res.json({ bills: [], unadjusted: [], notes: [], noteCount: 0, billCount: 0, unadjCount: 0 });
    }

    const [bills, unadjusted, notes, returns, journals, workBills] = await Promise.all([
      partyType === 'supplier'
        ? getPendingPurchaseBills(userId, partyName, null, excludeEntryId)
        : getPendingOrderBills(userId, partyName, null, excludeEntryId),
      getPendingUnadjPayments(userId, partyName, partyType, excludeEntryId),
      getPendingCreditDebitNotes(prisma, userId, partyName, partyType, excludeEntryId),
      partyType === 'supplier'
        ? getPendingPurchaseReturns(userId, partyName, excludeEntryId)
        : getPendingSalesReturns(userId, partyName, excludeEntryId),
      getPendingJournalVouchers(prisma, userId, partyName, partyType, excludeEntryId),
      partyType === 'supplier'
        ? getPendingWorkReceiptBills(userId, partyName, excludeEntryId)
        : []
    ]);

    res.json({
      bills: [...bills, ...returns, ...unadjusted, ...notes, ...journals, ...workBills].sort(compareOldestOutstanding),
      unadjusted,
      notes,
      journals,
      noteCount: notes.length,
      billCount: bills.length + returns.length + workBills.length,
      unadjCount: unadjusted.length,
      journalCount: journals.length
    });
  } catch (error) {
    next(error);
  }
});

function outstandingBillNo(transactionType, billNumber) {
  const text = String(billNumber || '').trim();
  if (!text || text.includes('/')) return text;
  const suffix = getPostingRule(transactionType)?.billSuffix;
  return suffix ? `${text}/${suffix}` : text;
}

async function outstandingUnadjRows(userId, partyType, asOf) {
  const entryType = partyType === 'supplier' ? 'payment' : 'receipt';
  const entries = await prisma.bankEntry.findMany({
    where: { userId, entryType },
    orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
  });
  const partyEntries = entries.filter(entry => {
    if (entry.partyType && entry.partyType !== 'other' && entry.partyType !== partyType) return false;
    return true;
  });
  const consumed = consumedUnadjByEntryId(partyEntries);
  const journalNos = partyEntries
    .map(entry => String(entry.billNumber || '').trim().match(/^(\d+)\s*J$/i)?.[1])
    .filter(Boolean);
  const copiedJournals = journalNos.length
    ? await prisma.journalVoucher.findMany({
      where: { userId, transactionType: 'JOURNAL', voucherNumber: { in: [...new Set(journalNos)] } },
      select: { transactionType: true, voucherNumber: true, amount: true, partyName: true, oppositeAccount: true }
    })
    : [];
  const rows = [];
  for (const entry of partyEntries) {
    if (entry.entryDate && new Date(entry.entryDate) > asOf) continue;
    if (unadjCopiesJournal(entry, copiedJournals)) continue;
    const created = unadjAmountCreated(entry);
    if (created <= 0) continue;
    const pending = roundMoney(Math.max(created - (consumed.get(entry.id) || 0), 0));
    if (pending <= 0.001) continue;
    const cheque = String(entry.chequeNumber || '').trim();
    const billNumber = cheque
      ? `CHQ ${cheque}`
      : (/cheque|chq/i.test(String(entry.paymentMode || '')) ? 'CHQ' : displayUnadjBillNumber(entry));
    const days = daysSince(entry.entryDate, asOf);
    rows.push(applyInterestFields({
      billId: entry.id,
      billType: UNADJ_BILL_TYPE,
      billNumber,
      voucherNumber: entry.voucherNumber || null,
      billDate: entry.entryDate,
      days,
      agingBucket: agingBucket(days),
      grace: 0,
      billAmount: 0,
      paidAmount: pending,
      pendingAmount: -pending,
      goodsReturnAmount: 0,
      rowKind: 'unadj',
      taxableAmount: 0,
      partyName: entry.partyName,
      brokerName: '',
      station: '',
      haste: '',
      transportName: '',
      transactionType: 'UNADJ PAYMENT',
      editPath: `/erp/bank?edit=${entry.id}`
    }, {}));
  }
  return rows;
}

router.get('/outstanding-report', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const partyType = PARTY_TYPES.includes(req.query.partyType) ? req.query.partyType : 'customer';
    const view = (optionalString(req.query.view) || 'party-ageing').toLowerCase();
    const partyName = optionalString(req.query.partyName);
    const brokerName = optionalString(req.query.brokerName);
    const station = optionalString(req.query.station);
    const haste = optionalString(req.query.haste);
    const transportName = optionalString(req.query.transportName);
    const transactionType = optionalString(req.query.transactionType);
    const agingFilter = optionalString(req.query.agingBucket);
    const fromDate = optionalDate(req.query.fromDate);
    const toDateValue = optionalDate(req.query.toDate);
    const asOf = optionalDate(req.query.asOnDate) || new Date();
    asOf.setHours(23, 59, 59, 999);
    const includeSettled = String(req.query.includeSettled || '').toLowerCase() === 'true';

    const contains = (source, needle) => {
      if (!needle) return true;
      return String(source || '').toLowerCase().includes(needle.toLowerCase());
    };

    const emptyBucketTotals = () => Object.fromEntries(AGING_BUCKETS.map(key => [key, 0]));
    const bumpBucket = (target, bucket, amount) => {
      target[bucket] = roundMoneyLocal((target[bucket] || 0) + amount);
    };

    let rows = [];

    if (partyType === 'supplier') {
      const [bills, paidByBillId] = await Promise.all([
        getPurchaseBillRecords(userId),
        getPaidAmountsByBillType(prisma, userId, 'purchase_bill')
      ]);
      const purchaseRows = bills
        .filter(bill => !isPurchaseReturn(bill.transactionType))
        .map(bill => mapPurchaseBillToPendingBill(bill, paidByBillId, asOf))
        .filter(bill => includeSettled || bill.pendingAmount > 0.001);

      // Purchase returns debit the supplier — include as negative outstanding rows.
      const purchaseReturnRows = bills
        .filter(bill => isPurchaseReturn(bill.transactionType))
        .map(bill => {
          const mapped = mapPurchaseBillToPendingBill(bill, paidByBillId, asOf);
          const open = roundMoney(mapped.pendingAmount);
          if (open <= 0.05) return null;
          return {
            ...mapped,
            billAmount: -roundMoney(mapped.billAmount),
            paidAmount: roundMoney(mapped.paidAmount),
            pendingAmount: -open,
            goodsReturnAmount: -open,
            rowKind: 'return',
            transactionType: bill.transactionType || 'FINISH PURCHASE RETURN'
          };
        })
        .filter(Boolean);

      const [workReceipts, paidByWorkReceipt] = await Promise.all([
        prisma.workReceipt.findMany({
          where: { userId, status: { not: 'cancelled' } },
          select: {
            id: true,
            partyName: true,
            transactionType: true,
            billNo: true,
            voucherNo: true,
            receiptDate: true,
            createdAt: true,
            invoiceValue: true,
            taxableAmount: true,
            grossAmount: true,
            tdsPercent: true,
            tdsAmount: true,
            netAfterTds: true,
            discountAmount: true,
            brokerName: true
          }
        }),
        getPaidAmountsByBillType(prisma, userId, 'work_receipt')
      ]);
      const workRows = workReceipts
        .filter(receipt => isWorkReceiptBill(receipt.transactionType))
        .map(receipt => mapWorkReceiptToPendingBill(receipt, paidByWorkReceipt, asOf))
        .filter(bill => includeSettled || bill.pendingAmount > 0.001);

      rows = [...purchaseRows, ...purchaseReturnRows, ...workRows];
    } else {
      const [orders, paidByOrderId, paidByInvoiceId] = await Promise.all([
        getCompletedOrders(userId),
        getPaidAmountsByOrderId(prisma, userId),
        getPaidAmountsByBillType(prisma, userId, 'sales_invoice')
      ]);
      const normalizedType = transactionType ? normalizeTransactionType(transactionType) : null;
      const orderRows = orders
        .filter(order => !isSalesGoodsReturn(order.transactionType))
        .filter(order => !normalizedType
          || normalizeTransactionType(order.transactionType, DEFAULT_SALES_TRANSACTION_TYPE) === normalizedType)
        .map(order => mapOrderToPendingBill(order, paidByOrderId, asOf))
        .filter(bill => includeSettled || bill.pendingAmount > 0.001);

      // Goods returns credit the party — include as negative outstanding rows.
      const returnRows = orders
        .filter(order => isSalesGoodsReturn(order.transactionType))
        .map(order => {
          const mapped = mapOrderToPendingBill(order, paidByOrderId, asOf);
          const open = roundMoney(mapped.pendingAmount);
          if (open <= 0.05) return null;
          return {
            ...mapped,
            billAmount: -roundMoney(mapped.billAmount),
            paidAmount: roundMoney(mapped.paidAmount),
            pendingAmount: -open,
            goodsReturnAmount: -open,
            rowKind: 'return',
            transactionType: 'SALES GOODS RETURN'
          };
        })
        .filter(Boolean);

      const coveredOrderIds = new Set(orders.map(order => order.id));
      const invoices = await prisma.salesInvoice.findMany({
        where: { userId },
        include: { customer: true, order: { select: { id: true, orderNumber: true } } },
        orderBy: [{ invoiceDate: 'asc' }, { createdAt: 'asc' }]
      });
      const invoiceRows = invoices
        .filter(invoice => !coveredOrderIds.has(invoice.orderId))
        .map(invoice => {
          const rounded = applyBillRoundOff(
            invoice.grandTotal,
            (invoice.amountPaid || 0) + (paidByInvoiceId.get(invoice.id) || 0)
          );
          const billDate = invoice.invoiceDate || invoice.createdAt;
          const days = daysSince(billDate, asOf);
          const buyerSnapshot = invoice.buyerSnapshot && typeof invoice.buyerSnapshot === 'object'
            ? invoice.buyerSnapshot
            : {};
          return applyInterestFields({
            billId: invoice.id,
            billType: 'sales_invoice',
            billNumber: invoice.invoiceNumber,
            voucherNumber: invoice.order?.orderNumber || invoice.invoiceNumber,
            billDate,
            days,
            agingBucket: agingBucket(days),
            grace: invoice.customer?.graceDays,
            billAmount: rounded.billAmount,
            paidAmount: rounded.paidAmount,
            pendingAmount: rounded.pendingAmount,
            taxableAmount: roundMoney(invoice.taxableAmount),
            partyName: invoice.customer?.organizationName || buyerSnapshot.name || '',
            brokerName: buyerSnapshot.agentName || '',
            station: buyerSnapshot.city || buyerSnapshot.station || '',
            haste: '',
            transportName: '',
            transactionType: 'SALES INVOICE',
            editPath: undefined
          }, invoice.customer || {});
        })
        .filter(bill => includeSettled || bill.pendingAmount > 0.001);

      rows = [...orderRows, ...returnRows, ...invoiceRows];
    }

    const [journals, paidByJournalId] = await Promise.all([
      prisma.journalVoucher.findMany({
        where: { userId, partyType, status: { not: 'cancelled' } }
      }),
      getPaidAmountsByJournalId(prisma, userId)
    ]);
    const journalRows = journals
      .filter(voucher => countsOnBillOutstanding(voucher))
      .map(voucher => mapJournalVoucherToPendingItem(voucher, paidByJournalId, partyType, asOf))
      .filter(row => includeSettled || Math.abs(row.pendingAmount) > 0.001)
      .map(row => ({
        ...row,
        billAmount: row.adjustDirection === 'deduct' ? -row.billAmount : row.billAmount,
        pendingAmount: row.adjustDirection === 'deduct' ? -row.pendingAmount : row.pendingAmount,
        rowKind: row.adjustDirection === 'deduct' ? 'credit' : 'bill'
      }));
    const unadjRows = await outstandingUnadjRows(userId, partyType, asOf);
    rows = [...rows, ...journalRows, ...unadjRows];

    rows = rows.filter(row => {
      if (partyName && !sameAccountName(partyName, row.partyName)) return false;
      if (brokerName && !contains(row.brokerName, brokerName)) return false;
      if (station && !contains(row.station, station)) return false;
      if (haste && !contains(row.haste, haste)) return false;
      if (transportName && !contains(row.transportName, transportName)) return false;
      if (agingFilter && row.agingBucket !== agingFilter) return false;
      if (fromDate || toDateValue) {
        const date = new Date(row.billDate);
        if (Number.isNaN(date.getTime())) return false;
        if (fromDate && date < fromDate) return false;
        if (toDateValue) {
          const end = new Date(toDateValue);
          end.setHours(23, 59, 59, 999);
          if (date > end) return false;
        }
      }
      return true;
    });

    rows.sort((a, b) => {
      const dateA = new Date(a.billDate).getTime() || 0;
      const dateB = new Date(b.billDate).getTime() || 0;
      // Date-wise / bill-wise: latest bill on top.
      if (view === 'date-wise' || view === 'bill-wise') {
        if (dateB !== dateA) return dateB - dateA;
        return String(b.billNumber || '').localeCompare(String(a.billNumber || ''), undefined, { numeric: true });
      }
      const partyCmp = String(a.partyName || '').localeCompare(String(b.partyName || ''));
      if (partyCmp !== 0) return partyCmp;
      // Within a party, still show newest bills first.
      if (dateB !== dateA) return dateB - dateA;
      return String(b.billNumber || '').localeCompare(String(a.billNumber || ''), undefined, { numeric: true });
    });

    const [customers, suppliers] = await Promise.all([
      prisma.customer.findMany({
        where: { userId },
        select: {
          organizationName: true,
          mobileNumber: true,
          address: true,
          addressLine2: true,
          city: true,
          state: true,
          agentName: true
        }
      }),
      prisma.supplier.findMany({
        where: { userId },
        select: {
          name: true,
          mobileNumber: true,
          address: true,
          addressLine2: true,
          city: true,
          state: true,
          brokerName: true
        }
      })
    ]);
    const contactByName = new Map();
    const rememberContact = (name, contact) => {
      const key = String(name || '').trim().toLowerCase();
      if (!key || contactByName.has(key)) return;
      contactByName.set(key, contact);
    };
    for (const row of customers) {
      rememberContact(row.organizationName, {
        phone: row.mobileNumber || '',
        address: [row.address, row.addressLine2, row.city, row.state].filter(Boolean).join(', '),
        broker: row.agentName || ''
      });
    }
    for (const row of suppliers) {
      rememberContact(row.name, {
        phone: row.mobileNumber || '',
        address: [row.address, row.addressLine2, row.city, row.state].filter(Boolean).join(', '),
        broker: row.brokerName || ''
      });
    }

    const enriched = rows.map(row => {
      const pending = roundMoneyLocal(row.pendingAmount);
      const buckets = emptyBucketTotals();
      buckets[row.agingBucket] = pending;
      const contact = contactByName.get(String(row.partyName || '').trim().toLowerCase()) || {};
      return {
        ...row,
        id: `${row.billType}-${row.billId}`,
        buckets,
        displayBillNumber: outstandingBillNo(row.transactionType, row.billNumber),
        goodsReturnAmount: roundMoneyLocal(row.goodsReturnAmount || 0),
        rowKind: row.rowKind || (pending < 0 ? 'credit' : 'bill'),
        partyPhone: contact.phone || '',
        partyAddress: contact.address || '',
        brokerName: row.brokerName || contact.broker || '',
        editPath: row.editPath
          || (row.billType === 'order' ? `/erp/sales?edit=${row.billId}&kind=bill` : undefined)
      };
    });

    const totals = {
      billAmount: 0,
      paidAmount: 0,
      pendingAmount: 0,
      interestAmount: 0,
      ...emptyBucketTotals()
    };
    for (const row of enriched) {
      totals.billAmount = roundMoneyLocal(totals.billAmount + (Number(row.billAmount) || 0));
      totals.paidAmount = roundMoneyLocal(totals.paidAmount + (Number(row.paidAmount) || 0));
      totals.pendingAmount = roundMoneyLocal(totals.pendingAmount + (Number(row.pendingAmount) || 0));
      totals.interestAmount = roundMoneyLocal(totals.interestAmount + (Number(row.interestAmount) || 0));
      bumpBucket(totals, row.agingBucket, Number(row.pendingAmount) || 0);
    }

    const partyMap = new Map();
    for (const row of enriched) {
      const key = (row.partyName || 'Unknown').trim() || 'Unknown';
      const current = partyMap.get(key) || {
        partyName: key,
        billCount: 0,
        billAmount: 0,
        paidAmount: 0,
        pendingAmount: 0,
        interestAmount: 0,
        ...emptyBucketTotals(),
        rows: []
      };
      current.billCount += 1;
      current.billAmount = roundMoneyLocal(current.billAmount + (Number(row.billAmount) || 0));
      current.paidAmount = roundMoneyLocal(current.paidAmount + (Number(row.paidAmount) || 0));
      current.pendingAmount = roundMoneyLocal(current.pendingAmount + (Number(row.pendingAmount) || 0));
      current.interestAmount = roundMoneyLocal(current.interestAmount + (Number(row.interestAmount) || 0));
      bumpBucket(current, row.agingBucket, Number(row.pendingAmount) || 0);
      current.rows.push(row);
      partyMap.set(key, current);
    }
    for (const party of partyMap.values()) {
      party.rows.sort((a, b) => {
        const dateA = new Date(a.billDate).getTime() || 0;
        const dateB = new Date(b.billDate).getTime() || 0;
        if (dateB !== dateA) return dateB - dateA;
        return String(b.billNumber || '').localeCompare(String(a.billNumber || ''), undefined, { numeric: true });
      });
    }
    const parties = Array.from(partyMap.values()).sort((a, b) => a.partyName.localeCompare(b.partyName));

    res.json({
      view,
      partyType,
      asOnDate: asOf.toISOString(),
      agingBuckets: AGING_BUCKETS,
      rows: enriched,
      parties,
      totals
    });
  } catch (error) {
    next(error);
  }
});

router.get('/bank-accounts', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const [entries, bankParties, cashParties] = await Promise.all([
      prisma.bankEntry.findMany({
        where: { userId, bankName: { not: null } },
        select: { bankName: true, entryType: true, amount: true }
      }),
      prisma.supplier.findMany({
        where: { userId, accountType: { equals: 'BANK', mode: 'insensitive' } },
        select: { name: true }
      }),
      prisma.supplier.findMany({
        where: { userId, accountType: { equals: 'CASH', mode: 'insensitive' } },
        select: { name: true }
      })
    ]);
    const map = new Map();
    map.set('Default Bank', OPENING_BANK_BALANCE);
    map.set('CASH A/C', OPENING_BANK_BALANCE);

    const bankUse = new Map();
    for (const party of bankParties) {
      if (party.name) map.set(party.name, map.get(party.name) ?? OPENING_BANK_BALANCE);
    }
    for (const party of cashParties) {
      if (party.name) map.set(party.name, map.get(party.name) ?? OPENING_BANK_BALANCE);
    }

    for (const entry of entries) {
      if (!entry.bankName) continue;
      const current = map.get(entry.bankName) ?? OPENING_BANK_BALANCE;
      const next = entry.entryType === 'receipt' ? current + entry.amount : current - entry.amount;
      map.set(entry.bankName, next);
      if (!/cash/i.test(entry.bankName)) {
        bankUse.set(entry.bankName, (bankUse.get(entry.bankName) || 0) + 1);
      }
    }
    let defaultBankName = '';
    let mostUsed = 0;
    for (const [name, count] of bankUse) {
      if (count > mostUsed) {
        mostUsed = count;
        defaultBankName = name;
      }
    }

    const accounts = Array.from(map.entries())
      .map(([name, balance]) => ({
        name,
        balance: roundMoneyLocal(balance),
        accountType: String(name).toUpperCase().includes('CASH') ? 'CASH' : 'BANK'
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json({ accounts, defaultBankName });
  } catch (error) {
    next(error);
  }
});

router.get('/', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const search = optionalString(req.query.search);
    const entryType = optionalString(req.query.entryType);
    const where = { userId };

    if (entryType && entryType !== 'all') {
      where.entryType = entryType;
    }

    if (search) {
      where.OR = [
        { partyName: { contains: search, mode: 'insensitive' } },
        { voucherNumber: { contains: search, mode: 'insensitive' } },
        { referenceNumber: { contains: search, mode: 'insensitive' } },
        { bankName: { contains: search, mode: 'insensitive' } },
        { remarks: { contains: search, mode: 'insensitive' } },
        { chequeNumber: { contains: search, mode: 'insensitive' } },
        { slipNumber: { contains: search, mode: 'insensitive' } },
        { transactionType: { contains: search, mode: 'insensitive' } }
      ];
    }

    const entries = await prisma.bankEntry.findMany({
      where,
      orderBy: [
        { entryDate: 'desc' },
        { createdAt: 'desc' }
      ]
    });

    res.json({ entries });
  } catch (error) {
    next(error);
  }
});

router.get('/reconciliation', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const statement = await buildBankReconciliation(prisma, req.user.userId, {
      bankName: req.query.bankName,
      fromDate: req.query.fromDate,
      toDate: req.query.toDate
    });
    res.json(statement);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.patch('/:id/reconciliation', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const entry = await prisma.bankEntry.findFirst({
      where: { id: req.params.id, userId: req.user.userId }
    });
    if (!entry) return res.status(404).json({ error: 'Bank entry not found' });
    await assertBankReconAccount(prisma, req.user.userId, entry.bankName);
    const raw = req.body?.reconDate;
    const reconDate = raw ? parseReconDay(raw) : null;
    if (raw && !reconDate) return res.status(400).json({ error: 'Type the statement date.' });
    const updated = await prisma.bankEntry.update({
      where: { id: entry.id },
      data: { reconDate }
    });
    res.json({ id: updated.id, reconDate: updated.reconDate ? String(req.body.reconDate).slice(0, 10) : '' });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.get('/:id', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const entry = await prisma.bankEntry.findFirst({
      where: { id: req.params.id, userId: req.user.userId }
    });
    if (!entry) {
      return res.status(404).json({ error: 'Bank entry not found' });
    }
    res.json({ entry });
  } catch (error) {
    next(error);
  }
});

async function ensureOwnBankAccount(userId, bankName, paymentMode) {
  const name = String(bankName || '').trim();
  if (!name) return null;
  const accountType = paymentMode === 'cash' || name.toUpperCase().includes('CASH') ? 'CASH' : 'BANK';
  return ensurePartyMaster(prisma, userId, {
    partyType: 'supplier',
    partyName: name,
    accountType
  });
}

router.post('/', authenticateToken, requireActiveSubscription, [
  body('entryType').optional().isIn(ENTRY_TYPES),
  body('partyName').trim().notEmpty(),
  body('amount').isFloat({ min: 0.01 })
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const payload = normalizePayload(req.body);
    const [party] = await Promise.all([
      ensurePartyMaster(prisma, req.user.userId, {
        partyType: payload.partyType,
        partyName: payload.partyName
      }),
      ensureOwnBankAccount(req.user.userId, payload.bankName, payload.paymentMode)
    ]);
    const entry = await prisma.bankEntry.create({
      data: {
        userId: req.user.userId,
        ...payload,
        partyName: party.partyName || payload.partyName
      }
    });

    res.status(201).json({ entry });
  } catch (error) {
    next(error);
  }
});

router.put('/:id', authenticateToken, requireActiveSubscription, [
  body('entryType').optional().isIn(ENTRY_TYPES),
  body('partyName').optional().trim().notEmpty(),
  body('amount').optional().isFloat({ min: 0.01 })
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const existing = await prisma.bankEntry.findFirst({
      where: {
        id: req.params.id,
        userId: req.user.userId
      }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Bank entry not found' });
    }

    const payload = normalizePayload({ ...existing, ...req.body });
    const [party] = await Promise.all([
      ensurePartyMaster(prisma, req.user.userId, {
        partyType: payload.partyType,
        partyName: payload.partyName
      }),
      ensureOwnBankAccount(req.user.userId, payload.bankName, payload.paymentMode)
    ]);
    const entry = await prisma.bankEntry.update({
      where: { id: existing.id },
      data: {
        ...payload,
        partyName: party.partyName || payload.partyName
      }
    });

    res.json({ entry });
  } catch (error) {
    next(error);
  }
});

router.post('/:id/cheque-return', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const existing = await prisma.bankEntry.findFirst({
      where: { id: req.params.id, userId }
    });
    if (!existing) return res.status(404).json({ error: 'Bank entry not found' });
    if (existing.entryType !== 'receipt' || bankCashPaymentMode(existing.transactionType) !== 'bank') {
      return res.status(400).json({ error: 'Cheque return is for a bank receipt.' });
    }
    if (isChequeReturnedEntry(existing)) {
      return res.status(400).json({ error: 'This cheque is already returned.' });
    }

    const returnDate = optionalEntryDate(req.body.returnDate);
    const represent = Boolean(req.body.represent);
    const billNos = formatBillNosRemark(existing.billAllocations);
    const returnedRemark = chequeReturnedRemark(returnDate, billNos);
    const paymentRemark = chequeReturnVoucherRemark(billNos);

    const nextVoucher = async (tx, series) => {
      const rows = await tx.bankEntry.findMany({
        where: { userId, transactionType: series },
        select: { voucherNumber: true }
      });
      return nextNumberFromVoucherList(rows.map(row => row.voucherNumber));
    };

    const result = await prisma.$transaction(async (tx) => {
      const entry = await tx.bankEntry.update({
        where: { id: existing.id },
        data: { remarks: returnedRemark }
      });
      const payment = await tx.bankEntry.create({
        data: {
          userId,
          entryType: 'payment',
          transactionType: 'BANK PAYMENT',
          entryDate: returnDate,
          voucherNumber: await nextVoucher(tx, 'BANK PAYMENT'),
          companyName: existing.companyName,
          bankName: existing.bankName,
          accountName: existing.accountName,
          partyType: existing.partyType,
          partyName: existing.partyName,
          amount: existing.amount,
          paymentMode: 'bank',
          chequeNumber: existing.chequeNumber,
          chequeDate: existing.chequeDate,
          slipNumber: slipNumberFromDate(returnDate),
          remarks: paymentRemark,
          billAllocations: []
        }
      });
      let deposit = null;
      if (represent) {
        deposit = await tx.bankEntry.create({
          data: {
            userId,
            entryType: 'receipt',
            transactionType: 'BANK RECEIPT',
            entryDate: returnDate,
            voucherNumber: await nextVoucher(tx, 'BANK RECEIPT'),
            companyName: existing.companyName,
            bankName: existing.bankName,
            accountName: existing.accountName,
            partyType: existing.partyType,
            partyName: existing.partyName,
            amount: existing.amount,
            paymentMode: 'bank',
            chequeNumber: existing.chequeNumber,
            chequeDate: existing.chequeDate,
            slipNumber: slipNumberFromDate(returnDate),
            billNumber: existing.billNumber,
            billAllocations: existing.billAllocations || [],
            grossAmount: existing.grossAmount,
            adjustPending: existing.adjustPending,
            netBillAmount: existing.netBillAmount,
            adjustAdd: existing.adjustAdd,
            taxableValuePaidBills: existing.taxableValuePaidBills,
            remarks: billNos || null
          }
        });
      }
      return { entry, payment, deposit };
    });

    await releaseBouncedBillOutstanding(prisma, userId, existing.billAllocations);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const existing = await prisma.bankEntry.findFirst({
      where: {
        id: req.params.id,
        userId: req.user.userId
      }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Bank entry not found' });
    }

    await prisma.bankEntry.delete({ where: { id: existing.id } });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

export default router;
