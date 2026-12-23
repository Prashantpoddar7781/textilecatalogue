import {
  resolvePostedSaleAmount,
  saleAccountCredit,
  receiptBillDiscounts,
  discountsNotCoveredByCredits,
  getOrderPartyName,
  isSalesGoodsReturn,
  matchesPartyName,
  matchesSupplierName,
  sameAccountName,
  forEachUniqueBillAllocation,
  normalizeBillAllocations,
  normalizeOrderLines,
  coversRoundedBill,
  postedBillRupee,
  postedNoteAmount,
  postedPurchaseAmount,
  roundMoney,
  roundTdsRupee
} from './orderBilling.js';
import { isPurchaseReturn } from './erpLineItems.js';
import { isExpensePurchaseType } from '../constants/erpTransactionTypes.js';
import { postingDiscountAccount, postingSaleOrPurchaseAccount, postingTdsAccount, resolveDiscountJournal, formatSeriesBillNumber, getPostingRule, ERP_POSTING_RULES } from '../constants/erpTransactionPostingRules.js';
import { printedNoteVoucher } from '../constants/creditDebitNoteTypes.js';
import {
  formatAdjustedOnRemark,
  formatBillNosRemark,
  formatPaidOnRemark,
  isChequeReturnedEntry,
  isUnadjAllocation,
  unadjAmountCreated,
  unadjCopiesJournal
} from '../constants/bankCashSeries.js';
import { matchesNoteParty, noteLedgerAccount, noteLedgerVoucher } from './creditDebitNotes.js';

/** A sales challan is not a purchase. An advance challan is adjusted on the bank receipt. */
function isSalesChallanVoucher(transactionType) {
  const type = String(transactionType || '').toUpperCase();
  return type.includes('SALES') && type.includes('CHALLAN');
}

/**
 * Series XX is Empire's memo of cash the bank receipt or bank payment already
 * posted. UNADJ PAYMENT rows (`[E:XX:]`, bill `589 B` / `28B`) are that memo.
 * Posting them again doubles a supplier payment and cancels a customer receipt.
 * The live B1/B2 voucher stays on the ledger.
 */
function isUnadjustedCopy(entry) {
  const type = String(entry?.transactionType || '').trim().toUpperCase();
  if (type === 'UNADJ PAYMENT' || type === 'UNADJ RECEIPT') return true;
  return /\[E:XX:/i.test(String(entry?.remarks || ''));
}
import { JOURNAL_TRANSACTION_TYPE } from './journalVouchers.js';
import { empireVoucherLabel } from './seriesVoucherNumbers.js';
import {
  COMMISSION_ACCOUNT,
  COMMISSION_TDS_ACCOUNT,
  commissionEditPath,
  commissionFigures,
  isCommissionPurchase,
  sameName
} from './commission.js';

function paidInfoByBillId(bankEntries) {
  const map = new Map();
  forEachUniqueBillAllocation(bankEntries, (allocation, entry) => {
    if (!allocation?.billId || allocation.billType === 'credit_debit_note') return;
    if (isUnadjAllocation(allocation)) return;
    const amount = roundMoney((Number(allocation.adjustAmount) || 0) + (Number(allocation.discountAmount) || 0));
    if (amount <= 0) return;
    const current = map.get(allocation.billId) || { amount: 0, date: null };
    current.amount = roundMoney(current.amount + amount);
    const entryDate = entry.entryDate ? new Date(entry.entryDate) : null;
    if (entryDate && (!current.date || entryDate > current.date)) {
      current.date = entryDate;
    }
    map.set(allocation.billId, current);
  });
  return map;
}

/** Map unadj bank-entry id → { amount consumed, latest settlement date }. */
function unadjSettlementInfo(bankEntries) {
  const map = new Map();
  forEachUniqueBillAllocation(bankEntries, (allocation, entry) => {
    if (!isUnadjAllocation(allocation) || !allocation?.billId) return;
    const amount = roundMoney(allocation.adjustAmount);
    if (amount <= 0) return;
    const current = map.get(allocation.billId) || { amount: 0, date: null };
    current.amount = roundMoney(current.amount + amount);
    const entryDate = entry.entryDate ? new Date(entry.entryDate) : null;
    if (entryDate && (!current.date || entryDate > current.date)) {
      current.date = entryDate;
    }
    map.set(allocation.billId, current);
  });
  return map;
}

function bankEntryLedgerRemark(entry, settlementByUnadjId) {
  if (isChequeReturnedEntry(entry)) {
    const visible = String(entry.remarks || '').replace(/^\[E:[^\]]+\]\s*/, '').trim();
    return visible || formatBillNosRemark(entry.billAllocations);
  }
  const billNos = formatBillNosRemark(entry.billAllocations);
  if (billNos) return billNos;
  const created = unadjAmountCreated(entry);
  if (created > 0 && settlementByUnadjId) {
    const settled = settlementByUnadjId.get(entry.id);
    if (settled && settled.amount + 0.001 >= created) {
      return formatAdjustedOnRemark(settled.date);
    }
  }
  return entry.remarks || '';
}

function bankEntryLedgerRow(entry, settlementByUnadjId = null) {
  const applied = roundMoney(entry.amount);
  const remark = bankEntryLedgerRemark(entry, settlementByUnadjId);
  const isReceipt = entry.entryType === 'receipt';
  return {
    id: `bank-${entry.id}`,
    sourceType: 'bank_entry',
    sourceId: entry.id,
    date: entry.entryDate,
    voucherNumber: entry.voucherNumber || '-',
    billNumber: entry.chequeNumber || entry.slipNumber || entry.billNumber || '-',
    account: entry.bankName || entry.transactionType || (isReceipt ? 'BANK RECEIPT' : 'BANK PAYMENT'),
    particulars: remark || `${entry.transactionType || (isReceipt ? 'Bank receipt' : 'Bank payment')} V.${entry.voucherNumber || '-'}`,
    remarks: remark,
    debitAmount: isReceipt ? 0 : applied,
    creditAmount: isReceipt ? applied : 0,
    reference: entry.referenceNumber || null,
    slipNumber: entry.slipNumber || null,
    transactionLabel: entry.transactionType || (isReceipt ? 'BANK RECEIPT' : 'BANK PAYMENT')
  };
}

/**
 * Receipt bill-discount that has no same-day journal. Imported Empire
 * discounts already sit on the V1 voucher, on the debit or the credit, so
 * only a discount typed on a receipt in this software is added here. The
 * bank-receipt series does not journal it; the party ledger still has to
 * credit it once.
 */
function pushUncoveredReceiptDiscounts(rawEntries, entries) {
  const account = postingDiscountAccount('FINISH SALES (GST)') || 'DISCOUNT A/C';
  const byDay = new Map();
  for (const entry of entries || []) {
    const amounts = receiptBillDiscounts(entry);
    if (!amounts.length) continue;
    const day = calendarDay(entry.entryDate || entry.createdAt);
    const list = byDay.get(day) || [];
    amounts.forEach(amount => list.push({ entry, amount }));
    byDay.set(day, list);
  }
  for (const [day, list] of byDay) {
    const covered = rawEntries
      .filter(row => row.sourceType === 'journal_voucher' && calendarDay(row.date) === day)
      .flatMap(row => [row.debitAmount, row.creditAmount])
      .map(amount => roundMoney(amount))
      .filter(amount => amount > 0);
    const open = discountsNotCoveredByCredits(list.map(item => item.amount), covered);
    const pending = [...list];
    for (const amount of open) {
      const index = pending.findIndex(item => Math.abs(item.amount - amount) <= 0.001);
      const item = index >= 0 ? pending.splice(index, 1)[0] : null;
      if (!item) continue;
      const entry = item.entry;
      rawEntries.push({
        id: `bank-discount-${entry.id}-${rawEntries.length}`,
        sourceType: 'bank_entry',
        sourceId: entry.id,
        date: entry.entryDate,
        voucherNumber: entry.voucherNumber || '-',
        billNumber: entry.voucherNumber || '-',
        account,
        particulars: `Discount on receipt V.${entry.voucherNumber || '-'}`,
        remarks: '',
        debitAmount: 0,
        creditAmount: amount
      });
    }
  }
}

function namesMatch(left, right) {
  return sameAccountName(left, right);
}

/** Imported work bills keep Empire's TDS. Recomputing from taxable can miss the discount already inside the bill. */
function workReceiptTds(receipt) {
  const stored = roundTdsRupee(receipt?.tdsAmount || 0);
  if (stored > 0) return stored;
  const tdsPercent = Number(receipt?.tdsPercent) || 0;
  if (!(tdsPercent > 0)) return 0;
  const taxable = roundMoney(receipt?.tdsOnAmt || receipt?.taxableAmount || receipt?.grossAmount || 0);
  return roundTdsRupee(taxable * tdsPercent / 100);
}

/** A journal stored at paise while its narration is a full bill. The expense bill replaced it. */
function journalReplacedByBill(voucher) {
  const amount = roundMoney(voucher?.amount);
  if (!(amount > 0) || amount >= 1) return false;
  const narration = String(voucher?.narration || '');
  return [...narration.matchAll(/Dr\s+([\d.]+)\s+Cr\s+([\d.]+)/gi)]
    .some(match => (Number(match[1]) || 0) >= 1 || (Number(match[2]) || 0) >= 1);
}

function journalBillNo(voucher) {
  return voucher.voucherNumber
    || formatSeriesBillNumber(JOURNAL_TRANSACTION_TYPE, voucher.typeBillNumber)
    || String(voucher.typeBillNumber || '-');
}

function pushJournalLedgerRows(rawEntries, vouchers, { partyName, paidByBill } = {}) {
  const target = String(partyName || '').trim();
  for (const voucher of vouchers || []) {
    const amount = roundMoney(voucher.amount);
    if (amount <= 0 || journalReplacedByBill(voucher)) continue;
    const billNo = journalBillNo(voucher);
    const partyCredit = String(voucher.partySide || '').toLowerCase() === 'credit';
    const asParty = namesMatch(voucher.partyName, target);
    const asOpposite = namesMatch(voucher.oppositeAccount, target);
    if (!asParty && !asOpposite) continue;
    const paidInfo = paidByBill?.get(voucher.id);
    const paidOn = paidInfo && coversRoundedBill(amount, paidInfo.amount) ? formatPaidOnRemark(paidInfo.date) : '';
    const narration = voucher.narration || voucher.remarks || '';
    const isOpeningBalance = String(voucher.transactionType || '').trim().toUpperCase() === 'OPENING BALANCE';
    if (asOpposite && isOpeningBalance) continue;
    if (asParty) {
      rawEntries.push({
        id: `journal-${voucher.id}`,
        sourceType: 'journal_voucher',
        sourceId: voucher.id,
        isOpeningBalance,
        date: voucher.voucherDate || voucher.createdAt,
        voucherNumber: billNo,
        billNumber: billNo,
        account: isOpeningBalance ? 'OPENING BALANCE' : (voucher.oppositeAccount || JOURNAL_TRANSACTION_TYPE),
        particulars: isOpeningBalance
          ? 'Opening balance'
          : (paidOn || `Journal ${billNo} · ${voucher.oppositeAccount || ''}${narration ? ` · ${narration}` : ''}`),
        remarks: paidOn || narration,
        debitAmount: partyCredit ? 0 : amount,
        creditAmount: partyCredit ? amount : 0,
        transactionType: voucher.transactionType || ''
      });
    } else {
      rawEntries.push({
        id: `journal-opp-${voucher.id}`,
        sourceType: 'journal_voucher',
        sourceId: voucher.id,
        date: voucher.voucherDate || voucher.createdAt,
        voucherNumber: billNo,
        billNumber: billNo,
        account: voucher.partyName,
        particulars: `Journal ${billNo} · ${voucher.partyName}${narration ? ` · ${narration}` : ''}`,
        remarks: narration,
        debitAmount: partyCredit ? amount : 0,
        creditAmount: partyCredit ? 0 : amount,
        transactionType: voucher.transactionType || ''
      });
    }
  }
}

const sortByDate = (a, b) => {
  const da = new Date(a.date).getTime();
  const db = new Date(b.date).getTime();
  if (da !== db) return da - db;
  return String(a.sourceType).localeCompare(String(b.sourceType));
};

function withRunningBalance(entries, balanceMode, initialRunning = 0) {
  let running = Number(initialRunning) || 0;
  return entries.map(entry => {
    if (balanceMode === 'customer') {
      running = roundMoney(running + entry.debitAmount - entry.creditAmount);
    } else {
      running = roundMoney(running + entry.creditAmount - entry.debitAmount);
    }
    return {
      ...entry,
      runningBalance: running,
      balanceType: balanceMode === 'customer'
        ? (running >= 0 ? 'DR' : 'CR')
        : (running >= 0 ? 'CR' : 'DR')
    };
  });
}

export async function getCustomerLedgerParties(prisma, userId) {
  const [orders, invoices, bankEntries, notes, customers] = await Promise.all([
    prisma.order.findMany({
      where: {
        userId,
        status: 'completed',
        OR: [{ transactionType: null }, { transactionType: { not: 'SALES ORDERS' } }]
      },
      include: { customer: true }
    }),
    prisma.salesInvoice.findMany({
      where: { userId },
      include: { customer: true, order: { select: { buyerName: true } } }
    }),
    prisma.bankEntry.findMany({
      where: { userId, partyType: 'customer' },
      select: { partyName: true, amount: true, entryType: true, adjustAdd: true }
    }),
    prisma.creditDebitNote.findMany({
      where: { userId, noteSide: 'sales', status: { not: 'cancelled' } },
      select: { partyName: true, partyType: true, customerId: true }
    }),
    prisma.customer.findMany({
      where: { userId },
      select: { id: true, organizationName: true }
    })
  ]);

  const partyMap = new Map();

  const addParty = (name, extra = {}) => {
    const key = String(name || '').trim();
    if (!key) return;
    const lower = key.toLowerCase();
    const current = partyMap.get(lower) || {
      partyType: 'customer',
      partyName: key,
      customerId: null,
      entryCount: 0,
      runningBalance: 0
    };
    partyMap.set(lower, { ...current, ...extra, partyName: key });
  };

  for (const customer of customers) {
    addParty(customer.organizationName, { customerId: customer.id });
  }

  for (const order of orders) {
    const name = getOrderPartyName(order);
    addParty(name, { customerId: order.customerId || undefined });
  }

  for (const invoice of invoices) {
    const buyerSnapshot = invoice.buyerSnapshot && typeof invoice.buyerSnapshot === 'object' ? invoice.buyerSnapshot : {};
    const name = String(invoice.customer?.organizationName || buyerSnapshot.name || '').trim();
    addParty(name, { customerId: invoice.customerId || undefined });
  }

  for (const entry of bankEntries) addParty(entry.partyName);
  for (const note of notes) addParty(note.partyName, { customerId: note.customerId || undefined });

  const journals = await prisma.journalVoucher.findMany({
    where: { userId, partyType: 'customer', status: { not: 'cancelled' } },
    select: { partyName: true, customerId: true }
  });
  for (const voucher of journals) addParty(voucher.partyName, { customerId: voucher.customerId || undefined });

  return Array.from(partyMap.values()).sort((a, b) => a.partyName.localeCompare(b.partyName));
}

export async function getSupplierLedgerParties(prisma, userId) {
  const [suppliers, greyPurchases, greyReturns, millReceipts, workReceipts] = await Promise.all([
    prisma.supplier.findMany({
      where: { userId },
      include: {
        purchaseBills: {
          where: { status: { not: 'cancelled' } },
          select: { grandTotal: true, discountAmount: true, transactionType: true, remarks: true }
        },
        _count: { select: { purchaseBills: true } }
      },
      orderBy: { name: 'asc' }
    }),
    prisma.greyPurchase.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: { supplierId: true, partyName: true, netAmount: true, discountAmount: true }
    }),
    prisma.greyPurchaseReturn.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        partyName: true,
        netAmount: true,
        discountAmount: true,
        greyPurchase: { select: { supplierId: true, partyName: true } }
      }
    }),
    prisma.millReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        millName: true,
        processType: true,
        entryType: true,
        voucherNo: true,
        receiptDate: true,
        createdAt: true,
        netAfterTds: true,
        invoiceValue: true,
        tdsAmount: true,
        tdsPercent: true,
        tdsOnAmt: true,
        taxableAmount: true,
        jobAmount: true,
        discountAmount: true
      }
    }),
    prisma.workReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        partyName: true,
        transactionType: true,
        voucherNo: true,
        receiptDate: true,
        createdAt: true,
        invoiceValue: true,
        taxableAmount: true,
        grossAmount: true,
        tdsPercent: true,
        tdsAmount: true,
        tdsOnAmt: true,
        netAfterTds: true,
        discountAmount: true
      }
    })
  ]);

  const jobBillCover = jobBillCoverSet(workReceipts);
  return suppliers.map(supplier => {
    let runningBalance = supplier.purchaseBills.reduce((sum, bill) => sum + postedPurchaseAmount(bill), 0);
    let entryCount = supplier._count.purchaseBills;

    for (const bill of supplier.purchaseBills) {
      if (resolveDiscountJournal(bill.transactionType, bill.discountAmount)) entryCount += 1;
    }

    for (const grey of greyPurchases) {
      if (grey.supplierId !== supplier.id && !matchesSupplierName(supplier.name, grey.partyName)) continue;
      runningBalance = roundMoney(runningBalance + postedBillRupee(grey.netAmount));
      entryCount += 1 + (resolveDiscountJournal('GREY PURCHASE', grey.discountAmount) ? 1 : 0);
    }

    for (const ret of greyReturns) {
      const linkedToSupplier = ret.greyPurchase?.supplierId === supplier.id
        || matchesSupplierName(supplier.name, ret.partyName)
        || matchesSupplierName(supplier.name, ret.greyPurchase?.partyName);
      if (!linkedToSupplier) continue;
      runningBalance = roundMoney(runningBalance - postedBillRupee(ret.netAmount));
      entryCount += 1 + (resolveDiscountJournal('GREY PURCHASE RETURN', ret.discountAmount) ? 1 : 0);
    }

    for (const receipt of millReceipts) {
      if (!matchesSupplierName(supplier.name, receipt.millName)) continue;
      if (String(receipt.processType || '').toUpperCase() === 'RETURN') continue;
      if (millDuplicatesJobBill(receipt, jobBillCover)) continue;
      const tdsPercent = Number(receipt.tdsPercent) || 0;
      let tdsAmount = roundTdsRupee(receipt.tdsAmount || 0);
      if (tdsAmount <= 0 && tdsPercent > 0) {
        const base = roundMoney(receipt.tdsOnAmt || receipt.taxableAmount || receipt.jobAmount || 0);
        tdsAmount = roundTdsRupee(base * tdsPercent / 100);
      }
      const invoiceValue = postedBillRupee(
        receipt.invoiceValue
        || (Number(receipt.netAfterTds || 0) + tdsAmount)
        || 0
      );
      // The bill discount is already inside the invoice. TDS is the only other line.
      runningBalance = roundMoney(runningBalance + invoiceValue - tdsAmount);
      entryCount += 1 + (tdsAmount > 0 ? 1 : 0);
    }

    for (const receipt of workReceipts) {
      if (!matchesSupplierName(supplier.name, receipt.partyName)) continue;
      const tdsAmount = workReceiptTds(receipt);
      const invoiceValue = postedBillRupee(receipt.invoiceValue || receipt.taxableAmount || 0);
      if (invoiceValue <= 0 && tdsAmount <= 0) continue;
      runningBalance = roundMoney(runningBalance + invoiceValue - tdsAmount);
      entryCount += 1 + (tdsAmount > 0 ? 1 : 0);
    }

    return {
      partyType: 'supplier',
      partyName: supplier.name,
      supplierId: supplier.id,
      gstNumber: supplier.gstNumber,
      mobileNumber: supplier.mobileNumber,
      entryCount,
      runningBalance
    };
  });
}

export async function getCompanyLedgerMeta(prisma, userId) {
  const [profile, user] = await Promise.all([
    prisma.businessProfile.findUnique({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { firmName: true, name: true } })
  ]);
  const partyName = String(
    profile?.tradeName || profile?.legalName || user?.firmName || user?.name || 'Company'
  ).trim() || 'Company';
  return {
    partyType: 'company',
    partyName,
    customerId: null,
    supplierId: null,
    gstNumber: profile?.gstNumber || null,
    mobileNumber: profile?.mobileNumber || null,
    entryCount: 0,
    runningBalance: 0
  };
}

/** Single-account list: company first, then customers + suppliers merged by name. */
export async function getAllLedgerParties(prisma, userId) {
  const [customers, suppliers, bankNames, company] = await Promise.all([
    getCustomerLedgerParties(prisma, userId),
    getSupplierLedgerParties(prisma, userId),
    prisma.bankEntry.findMany({
      where: { userId, bankName: { not: null } },
      select: { bankName: true, amount: true, entryType: true }
    }),
    getCompanyLedgerMeta(prisma, userId)
  ]);
  const map = new Map();
  for (const party of customers) {
    const key = String(party.partyName || '').trim().toLowerCase();
    if (!key) continue;
    map.set(key, {
      partyType: 'customer',
      partyName: party.partyName,
      customerId: party.customerId || null,
      supplierId: null,
      gstNumber: party.gstNumber || null,
      mobileNumber: party.mobileNumber || null,
      entryCount: party.entryCount || 0,
      runningBalance: party.runningBalance || 0
    });
  }
  for (const party of suppliers) {
    const key = String(party.partyName || '').trim().toLowerCase();
    if (!key) continue;
    const existing = map.get(key);
    if (existing) {
      map.set(key, {
        ...existing,
        partyType: 'both',
        supplierId: party.supplierId || existing.supplierId,
        customerId: existing.customerId,
        gstNumber: party.gstNumber || existing.gstNumber,
        mobileNumber: party.mobileNumber || existing.mobileNumber,
        entryCount: (existing.entryCount || 0) + (party.entryCount || 0),
        runningBalance: roundMoney((existing.runningBalance || 0) + (party.runningBalance || 0))
      });
    } else {
      map.set(key, {
        partyType: 'supplier',
        partyName: party.partyName,
        customerId: null,
        supplierId: party.supplierId || null,
        gstNumber: party.gstNumber || null,
        mobileNumber: party.mobileNumber || null,
        entryCount: party.entryCount || 0,
        runningBalance: party.runningBalance || 0
      });
    }
  }
  const bankBalances = new Map();
  for (const entry of bankNames) {
    const key = String(entry.bankName || '').trim();
    if (!key) continue;
    const lower = key.toLowerCase();
    const current = bankBalances.get(lower) || { name: key, count: 0, balance: 0 };
    current.count += 1;
    current.balance = roundMoney(
      current.balance + (entry.entryType === 'receipt' ? entry.amount : -entry.amount)
    );
    bankBalances.set(lower, current);
  }
  for (const [lower, info] of bankBalances) {
    if (map.has(lower)) continue;
    map.set(lower, {
      partyType: 'bank',
      partyName: info.name,
      customerId: null,
      supplierId: null,
      gstNumber: null,
      mobileNumber: null,
      entryCount: info.count,
      runningBalance: info.balance
    });
  }
  const commissionBills = await prisma.purchaseBill.findMany({
    where: { userId, transactionType: 'PURCHASE (COMM)', status: { not: 'cancelled' } },
    select: { purchaseAccount: true, igstAmount: true, cgstAmount: true, sgstAmount: true }
  });
  if (commissionBills.length) {
    const nominalNames = new Set([COMMISSION_ACCOUNT, COMMISSION_TDS_ACCOUNT, 'GST PAYABLE A/C']);
    for (const bill of commissionBills) {
      if (bill.purchaseAccount) nominalNames.add(bill.purchaseAccount);
      if ((bill.igstAmount || 0) > 0) nominalNames.add('IGST');
      if ((bill.cgstAmount || 0) > 0 || (bill.sgstAmount || 0) > 0) nominalNames.add('CGST/SGST');
    }
    for (const accountName of nominalNames) {
      const key = accountName.trim().toLowerCase();
      if (!key || map.has(key)) continue;
      map.set(key, {
        partyType: 'customer',
        partyName: accountName,
        customerId: null,
        supplierId: null,
        gstNumber: null,
        mobileNumber: null,
        entryCount: commissionBills.length,
        runningBalance: 0
      });
    }
  }
  const journals = await prisma.journalVoucher.findMany({
    where: { userId, status: { not: 'cancelled' } },
    select: { partyName: true, partyType: true, oppositeAccount: true, customerId: true, supplierId: true }
  });
  for (const voucher of journals) {
    const partyKey = String(voucher.partyName || '').trim().toLowerCase();
    if (partyKey && !map.has(partyKey)) {
      map.set(partyKey, {
        partyType: voucher.partyType === 'customer' ? 'customer' : 'supplier',
        partyName: voucher.partyName,
        customerId: voucher.customerId || null,
        supplierId: voucher.supplierId || null,
        gstNumber: null,
        mobileNumber: null,
        entryCount: 1,
        runningBalance: 0
      });
    }
    const oppName = String(voucher.oppositeAccount || '').trim();
    const oppKey = oppName.toLowerCase();
    if (oppName && !map.has(oppKey)) {
      map.set(oppKey, {
        partyType: 'supplier',
        partyName: oppName,
        customerId: null,
        supplierId: null,
        gstNumber: null,
        mobileNumber: null,
        entryCount: 1,
        runningBalance: 0
      });
    }
  }
  const parties = Array.from(map.values()).sort((a, b) => a.partyName.localeCompare(b.partyName));
  return [company, ...parties];
}

function finalizeLedgerRows(rawEntries, partyType, partyName, extra = {}, opening = null) {
  const mode = partyType === 'supplier' || partyType === 'both' ? 'supplier' : 'customer';
  let openingRunning = 0;
  let openingDebit = 0;
  let openingCredit = 0;
  if (opening) {
    openingDebit = roundMoney(opening.debit || 0);
    openingCredit = roundMoney(opening.credit || 0);
    openingRunning = mode === 'customer'
      ? roundMoney(openingDebit - openingCredit)
      : roundMoney(openingCredit - openingDebit);
  }

  const sorted = [...rawEntries].sort(sortByDate);
  const ledger = withRunningBalance(sorted, mode, openingRunning).map(entry => ({
    ...entry,
    date: entry.date instanceof Date ? entry.date.toISOString() : entry.date,
    runningBalance: Math.abs(entry.runningBalance),
  }));
  const last = ledger[ledger.length - 1];

  return {
    partyType,
    partyName,
    ...extra,
    openingDebit,
    openingCredit,
    openingBalance: Math.abs(openingRunning),
    openingBalanceType: mode === 'customer'
      ? (openingRunning >= 0 ? 'DR' : 'CR')
      : (openingRunning >= 0 ? 'CR' : 'DR'),
    ledger,
    runningBalance: last ? last.runningBalance : Math.abs(openingRunning),
    balanceType: last
      ? last.balanceType
      : (mode === 'customer'
        ? (openingRunning >= 0 ? 'DR' : 'CR')
        : (openingRunning >= 0 ? 'CR' : 'DR')),
    totalDebit: roundMoney(ledger.reduce((s, r) => s + (r.debitAmount || 0), 0)),
    totalCredit: roundMoney(ledger.reduce((s, r) => s + (r.creditAmount || 0), 0))
  };
}

function toDayStart(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
}

function toDayEnd(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(23, 59, 59, 999);
  return d;
}

/** Party name used to match a mill receipt with the job bill of the same voucher. */
function partyKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Empire keeps the mill process (MILLREC) and the job bill (JOB WORK) under one
 * voucher. The bill is what the ledger posts. A mill receipt with the same
 * party, voucher and day is that process row and must not be posted again.
 */
function jobBillCoverKey(name, voucherNo) {
  const voucher = Number(voucherNo) || 0;
  if (!voucher) return '';
  return `${partyKey(name)}|${voucher}`;
}

function jobBillCoverSet(workReceipts) {
  const keys = new Set();
  for (const receipt of workReceipts || []) {
    const key = jobBillCoverKey(receipt.partyName, receipt.voucherNo);
    if (key) keys.add(key);
  }
  return keys;
}

function millDuplicatesJobBill(receipt, cover) {
  const key = jobBillCoverKey(receipt.millName, receipt.voucherNo);
  return Boolean(key && cover && cover.has(key));
}

/** Sale/Pur account on a work bill. JOB WORK is JOB CHARGES A/C; a lace bill stays embroidery. */
function workChargeAccount(transactionType) {
  return nominalHead(transactionType, 'EMB JOB CHARGES') || 'EMB JOB CHARGES';
}

/**
 * TDS already deducted on a mill or job bill. An imported TDS journal of the
 * same party, day and rupees is that deduction and is not posted again.
 */
function billTdsBag() {
  const left = new Map();
  const keyOf = (name, date, amount) => {
    const tds = roundTdsRupee(amount);
    if (!(tds > 0)) return '';
    return `${partyKey(name)}|${calendarDay(date)}|${tds}`;
  };
  return {
    add(name, date, amount) {
      const key = keyOf(name, date, amount);
      if (!key) return;
      left.set(key, (left.get(key) || 0) + 1);
    },
    take(name, date, amount) {
      const key = keyOf(name, date, amount);
      if (!key) return false;
      const count = left.get(key) || 0;
      if (count <= 0) return false;
      left.set(key, count - 1);
      return true;
    }
  };
}

function isImportedTdsJournal(voucher) {
  return String(voucher?.transactionType || '').trim().toUpperCase() === 'TDS';
}

/** Calendar day in India, so an opening dated 1 Apr is the same day as the FY start. */
function calendarDay(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function financialYearStart(day) {
  const text = String(day || '');
  if (!/^\d{4}-\d{2}-\d{2}/.test(text)) return '';
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  if (!year || !month) return '';
  return `${month >= 4 ? year : year - 1}-04-01`;
}

/**
 * Series 00 OPENING BALANCE is the brought-forward figure.
 * Bills dated before that day are the previous year and already sit inside it,
 * so they must not be added again. An account with no opening still starts on
 * 1 April: VISHWA SAGAR PRINT 940* and 1058*, and INDIAN RAILWAYS bills from
 * 2018–2021, are last year and stay off this year's ledger.
 */
function partitionLedgerRows(rawEntries, { fromDate, toDate } = {}) {
  const rows = Array.isArray(rawEntries) ? rawEntries : [];
  const openings = rows.filter(row => row?.isOpeningBalance);
  const openingDay = openings.map(row => calendarDay(row.date)).filter(Boolean).sort()[0] || '';
  const fromDay = fromDate ? calendarDay(fromDate) : '';
  const toDay = toDate ? calendarDay(toDate) : '';
  const latestDay = rows.map(row => calendarDay(row.date)).filter(Boolean).sort().at(-1) || '';
  const fyStart = openingDay || financialYearStart(fromDay || toDay || latestDay);
  const activity = rows.filter(row => {
    if (row?.isOpeningBalance) return false;
    const day = calendarDay(row.date);
    if (fyStart && day && day < fyStart) return false;
    if (openingDay && day < openingDay) return false;
    return true;
  });
  let openingDebit = 0;
  let openingCredit = 0;
  const addOpening = (row) => {
    openingDebit = roundMoney(openingDebit + (row.debitAmount || 0));
    openingCredit = roundMoney(openingCredit + (row.creditAmount || 0));
  };
  const body = [];
  for (const row of openings) {
    const day = calendarDay(row.date);
    if (!fromDay || day <= fromDay) addOpening(row);
    else body.push(row);
  }
  for (const row of activity) {
    const day = calendarDay(row.date);
    if (fromDay && day < fromDay) addOpening(row);
    else if (!toDay || day <= toDay) body.push(row);
  }
  return { rows: body, openingDebit, openingCredit };
}

/** Ledger for our bank / cash A/C (deposit = debit, withdraw = credit). */
export async function buildBankAccountLedger(prisma, userId, bankName, { includeContra = false } = {}) {
  const name = String(bankName || '').trim();
  if (!name) return null;
  const [entries, contraEntries, openingJournals] = await Promise.all([
    prisma.bankEntry.findMany({
      where: { userId, bankName: { equals: name, mode: 'insensitive' } },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
    }),
    includeContra
      ? prisma.bankEntry.findMany({
        where: {
          userId,
          partyName: { equals: name, mode: 'insensitive' },
          NOT: { bankName: { equals: name, mode: 'insensitive' } }
        },
        orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
      })
      : Promise.resolve([]),
    prisma.journalVoucher.findMany({
      where: {
        userId,
        status: { not: 'cancelled' },
        transactionType: { equals: 'OPENING BALANCE', mode: 'insensitive' },
        partyName: { equals: name, mode: 'insensitive' }
      }
    })
  ]);
  if (!entries.length && !contraEntries.length && !openingJournals.length) return null;

  const settlementByUnadjId = unadjSettlementInfo(entries);
  const rawEntries = entries.map(entry => {
    const applied = roundMoney(entry.amount);
    const remark = bankEntryLedgerRemark(entry, settlementByUnadjId);
    const isReceipt = entry.entryType === 'receipt';
    return {
      id: `bank-book-${entry.id}`,
      sourceType: 'bank_entry',
      sourceId: entry.id,
      date: entry.entryDate,
      voucherNumber: entry.voucherNumber || '-',
      billNumber: entry.chequeNumber || entry.slipNumber || '-',
      account: entry.partyName,
      particulars: remark,
      remarks: remark,
      // Asset A/C: receipt deposits (Dr), payment withdraws (Cr)
      debitAmount: isReceipt ? applied : 0,
      creditAmount: isReceipt ? 0 : applied
    };
  }).filter(row => (row.debitAmount || 0) + (row.creditAmount || 0) > 0);

  // Cash withdrawn from the bank is a bank payment to CASH A/C, and cash paid
  // into the bank is a cash payment to the bank. The other book has to show
  // the opposite side, or cash misses the withdrawal and the bank misses the deposit.
  for (const entry of contraEntries) {
    if (isUnadjustedCopy(entry)) continue;
    const applied = roundMoney(entry.amount);
    if (!(applied > 0)) continue;
    const isReceipt = entry.entryType === 'receipt';
    rawEntries.push({
      id: `bank-contra-${entry.id}`,
      sourceType: 'bank_entry',
      sourceId: entry.id,
      date: entry.entryDate,
      voucherNumber: entry.voucherNumber || '-',
      billNumber: entry.chequeNumber || entry.slipNumber || '-',
      account: entry.bankName,
      particulars: entry.remarks || '',
      remarks: entry.remarks || '',
      debitAmount: isReceipt ? 0 : applied,
      creditAmount: isReceipt ? applied : 0
    });
  }

  for (const voucher of openingJournals) {
    const amount = roundMoney(voucher.amount);
    if (amount <= 0) continue;
    const credit = String(voucher.partySide || '').toLowerCase() === 'credit';
    rawEntries.push({
      id: `journal-${voucher.id}`,
      sourceType: 'journal_voucher',
      sourceId: voucher.id,
      isOpeningBalance: true,
      date: voucher.voucherDate || voucher.createdAt,
      voucherNumber: voucher.voucherNumber || '-',
      billNumber: voucher.voucherNumber || '-',
      account: 'OPENING BALANCE',
      particulars: 'Opening balance',
      remarks: '',
      debitAmount: credit ? 0 : amount,
      creditAmount: credit ? amount : 0
    });
  }

  if (!rawEntries.length) return null;
  const partitioned = partitionLedgerRows(rawEntries);
  const openingRunning = roundMoney(partitioned.openingDebit - partitioned.openingCredit);
  const ledger = withRunningBalance(partitioned.rows, 'customer', openingRunning);
  const last = ledger[ledger.length - 1];
  return {
    partyType: 'bank',
    partyName: name,
    ledger,
    sourceRows: rawEntries,
    openingDebit: partitioned.openingDebit,
    openingCredit: partitioned.openingCredit,
    runningBalance: last ? last.runningBalance : Math.abs(openingRunning),
    balanceType: last ? last.balanceType : (openingRunning >= 0 ? 'DR' : 'CR'),
    totalDebit: roundMoney(ledger.reduce((sum, row) => sum + row.debitAmount, 0)),
    totalCredit: roundMoney(ledger.reduce((sum, row) => sum + row.creditAmount, 0))
  };
}

/** Unified single-account ledger (customer and/or supplier activity for one A/C name). */
async function buildCommissionNominalLedger(prisma, userId, accountName) {
  const name = String(accountName || '').trim();
  if (!name) return { ledger: [] };
  const bills = await prisma.purchaseBill.findMany({
    where: { userId, transactionType: 'PURCHASE (COMM)', status: { not: 'cancelled' } },
    include: { supplier: true },
    orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
  });
  const rows = [];
  for (const bill of bills) {
    const comm = commissionFigures(bill);
    if (!comm) continue;
    const billNo = bill.billNumber || String(bill.typeBillNumber || '-');
    const broker = bill.supplier?.name || '';
    const base = {
      sourceId: bill.id,
      date: bill.billDate || bill.createdAt,
      voucherNumber: bill.voucherNumber || '-',
      billNumber: billNo
    };
    if (sameName(name, comm.purchaseAccount) || sameName(name, COMMISSION_ACCOUNT)) {
      rows.push({
        ...base,
        id: `comm-payable-${bill.id}`,
        sourceType: 'purchase_bill',
        account: broker,
        particulars: `Commission #${billNo}`,
        remarks: '',
        debitAmount: comm.invoiceValue,
        creditAmount: 0
      });
      if (comm.gst > 0) {
        rows.push({
          ...base,
          id: `comm-gst-${bill.id}`,
          sourceType: 'purchase_bill',
          account: comm.gstLabel || 'IGST',
          particulars: `GST on commission #${billNo}`,
          remarks: '',
          debitAmount: 0,
          creditAmount: comm.gst
        });
      }
    }
    if (comm.tdsAmount > 0 && (sameName(name, comm.tdsAccount) || sameName(name, COMMISSION_TDS_ACCOUNT))) {
      rows.push({
        ...base,
        id: `comm-tds-ac-${bill.id}`,
        sourceType: 'purchase_bill_tds',
        account: broker,
        particulars: `TDS on commission #${billNo}`,
        remarks: '',
        debitAmount: 0,
        creditAmount: comm.tdsAmount
      });
    }
    if (comm.gst > 0 && (sameName(name, comm.gstLabel) || sameName(name, 'GST PAYABLE A/C') || sameName(name, 'IGST'))) {
      rows.push({
        ...base,
        id: `comm-gst-ac-${bill.id}`,
        sourceType: 'purchase_bill',
        account: comm.purchaseAccount,
        particulars: `GST on commission #${billNo}`,
        remarks: '',
        debitAmount: comm.gst,
        creditAmount: 0
      });
    }
  }
  return { partyType: 'customer', partyName: name, ledger: rows };
}

function salesSeriesForAccount(accountName) {
  const target = String(accountName || '').trim().toLowerCase();
  if (!target) return [];
  return ERP_POSTING_RULES.filter(row => {
    const account = String(row.saleOrPurchaseAccount || '').trim().toLowerCase();
    return account && account === target && String(row.series || '').toUpperCase().includes('SALES');
  });
}

function printedSaleBill(order) {
  const rule = getPostingRule(order?.transactionType);
  const number = empireVoucherLabel(order?.typeBillNumber);
  if (!number) return order?.orderNumber || '-';
  return rule?.billSuffix ? `${number}/${rule.billSuffix}` : number;
}

function saleLineGst(order) {
  const lines = normalizeOrderLines(order?.orderLines);
  let igst = 0;
  let cgst = 0;
  let sgst = 0;
  let tax = 0;
  for (const line of lines) {
    igst = roundMoney(igst + (Number(line.igstAmount) || 0));
    cgst = roundMoney(cgst + (Number(line.cgstAmount) || 0));
    sgst = roundMoney(sgst + (Number(line.sgstAmount) || 0));
    tax = roundMoney(tax + (Number(line.taxAmount) || 0));
  }
  if (igst + cgst + sgst <= 0.001 && tax > 0.001) {
    if (String(order?.gstType || '').toLowerCase() === 'cgst') {
      cgst = roundMoney(tax / 2);
      sgst = roundMoney(tax - cgst);
    } else {
      igst = tax;
    }
  }
  return { igst, cgst, sgst };
}

/**
 * Sale/Pur A/C for a finish sale. Empire credits this account with the invoice
 * and debits the GST back out (the VAT JV). The bill is the source, so a sale
 * that has no VAT JV still shows both sides. GST stays in paise.
 */
async function buildSaleNominalLedger(prisma, userId, accountName, { fromDate, toDate } = {}) {
  const series = salesSeriesForAccount(accountName);
  if (!series.length) return { ledger: [] };
  const fromDay = fromDate ? calendarDay(fromDate) : '';
  const toDay = toDate ? calendarDay(toDate) : '';
  const orders = await prisma.order.findMany({
    where: {
      userId,
      status: 'completed',
      transactionType: { in: series.map(row => row.series) }
    },
    include: { customer: true },
    orderBy: [{ orderDate: 'asc' }, { createdAt: 'asc' }]
  });
  const rows = [];
  for (const order of orders) {
    const amount = saleAccountCredit(order);
    if (!(amount > 0)) continue;
    const party = getOrderPartyName(order) || 'Customer';
    const billNo = printedSaleBill(order);
    const isReturn = isSalesGoodsReturn(order.transactionType);
    const date = order.orderDate || order.createdAt;
    const day = calendarDay(date);
    if (fromDay && day < fromDay) continue;
    if (toDay && day > toDay) continue;
    const remark = `${party} - BN${billNo}`;
    rows.push({
      id: `sale-ac-${order.id}`,
      sourceType: 'order',
      sourceId: order.id,
      date,
      voucherNumber: empireVoucherLabel(order.typeBillNumber) || '-',
      billNumber: billNo,
      account: party,
      particulars: remark,
      remarks: remark,
      debitAmount: isReturn ? amount : 0,
      creditAmount: isReturn ? 0 : amount
    });
    const gst = saleLineGst(order);
    const gstDebit = !isReturn;
    for (const [label, amount] of [['IGST A/C', gst.igst], ['CGST A/C', gst.cgst], ['SGST A/C', gst.sgst]]) {
      if (!(amount > 0.001)) continue;
      rows.push({
        id: `sale-gst-${label}-${order.id}`,
        sourceType: 'order',
        sourceId: order.id,
        date,
        voucherNumber: empireVoucherLabel(order.typeBillNumber) || '-',
        billNumber: billNo,
        account: label,
        particulars: remark,
        remarks: remark,
        debitAmount: gstDebit ? amount : 0,
        creditAmount: gstDebit ? 0 : amount
      });
    }
  }
  return { partyType: 'supplier', partyName: accountName, ledger: rows };
}

function challanSeries(seriesName) {
  return String(seriesName || '').toUpperCase().includes('CHALLAN');
}

/** Sale/Pur account for a bill series. A challan does not post to that head. */
function nominalHead(seriesName, fallback = '') {
  if (challanSeries(seriesName)) return '';
  return String(postingSaleOrPurchaseAccount(seriesName) || fallback || '').trim();
}

function takePooledGst(pool, date, side, amount) {
  const key = `${calendarDay(date)}|${side}|${roundMoney(amount).toFixed(2)}`;
  const left = pool.get(key) || 0;
  if (left <= 0) return false;
  pool.set(key, left - 1);
  return true;
}

function gstBillToken(value) {
  const text = String(value || '').toUpperCase();
  const match = text.match(/BN(?=[\s./:-]*[0-9])[\s./:-]*([0-9A-Z][0-9A-Z*/.-]*)/);
  if (match) return match[1].replace(/[^0-9A-Z*/.-]/g, '');
  const tail = text.match(/([0-9]{1,8})\s*$/);
  if (tail) return tail[1];
  const plain = text.replace(/\s+/g, '');
  return plain && plain !== '-' ? plain : '';
}

/** FINISH SALES 18 prints as 18, and the VAT JV names BN18/ADV. Both are the same bill. */
function gstBillTokens(value) {
  const token = gstBillToken(value);
  if (!token) return [];
  const keys = [token];
  const digits = token.match(/^(\d{1,8})/);
  if (digits && digits[1] !== token) keys.push(digits[1]);
  return keys;
}

/** Series name stored on the bill is not the purchase head. FINISH PURCHASE RETURN posts to FINISH PURCHASE RETURN A/C. */
function purchaseBillHead(bill) {
  const stored = String(bill?.purchaseAccount || '').trim();
  const seriesHead = String(postingSaleOrPurchaseAccount(bill?.transactionType) || '').trim();
  if (!stored) return seriesHead;
  if (seriesHead && namesMatch(stored, bill?.transactionType)) return seriesHead;
  return stored;
}

function inNominalRange(date, fromDay, toDay) {
  const day = calendarDay(date);
  if (fromDay && day < fromDay) return false;
  if (toDay && day > toDay) return false;
  return true;
}

function pushNominalInvoice(rows, entry, gst, creditGst) {
  rows.push(entry);
  const igst = Number(gst?.igst ?? gst?.igstAmount) || 0;
  const cgst = Number(gst?.cgst ?? gst?.cgstAmount) || 0;
  const sgst = Number(gst?.sgst ?? gst?.sgstAmount) || 0;
  for (const [label, gstAmount] of [
    ['IGST A/C', igst],
    ['CGST A/C', cgst],
    ['SGST A/C', sgst]
  ]) {
    if (!(gstAmount > 0.001)) continue;
    rows.push({
      ...entry,
      id: `${entry.id}-gst-${label}`,
      account: label,
      debitAmount: creditGst ? 0 : gstAmount,
      creditAmount: creditGst ? gstAmount : 0
    });
  }
}

/**
 * Purchase / expense head named on the bill. Empire debits this account with
 * the invoice and credits the GST back out. The bill is the source, so a
 * purchase that has no VAT JV still shows both sides. The head on the bill
 * wins; a blank head uses the series Sale/Pur account. Grey, mill job work,
 * and work bills post to the same kind of head.
 */
async function buildPurchaseNominalLedger(prisma, userId, accountName, { fromDate, toDate } = {}) {
  const name = String(accountName || '').trim();
  if (!name) return { ledger: [] };
  const target = name.toLowerCase();
  const defaultSeries = ERP_POSTING_RULES
    .filter(row => String(row.saleOrPurchaseAccount || '').trim().toLowerCase() === target)
    .map(row => row.series)
    .filter(series => !String(series || '').toUpperCase().includes('SALES'));
  const or = [{ purchaseAccount: { equals: name, mode: 'insensitive' } }];
  if (defaultSeries.length) {
    or.push({ transactionType: { in: defaultSeries } });
  }
  const fromDay = fromDate ? calendarDay(fromDate) : '';
  const toDay = toDate ? calendarDay(toDate) : '';
  const bills = await prisma.purchaseBill.findMany({
    where: { userId, status: { not: 'cancelled' }, OR: or },
    include: { supplier: { select: { name: true } } },
    orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
  });
  const needsVatFill = bills.some(bill => {
    const tax = (Number(bill.cgstAmount) || 0) + (Number(bill.sgstAmount) || 0) + (Number(bill.igstAmount) || 0);
    return tax <= 0.001 && String(bill.billNumber || '').replace(/\*/g, '').trim().length >= 6;
  });
  const vatByBill = new Map();
  if (needsVatFill) {
    const vouchers = await prisma.journalVoucher.findMany({
      where: { userId, transactionType: 'VAT JV', status: { not: 'cancelled' } },
      select: { partyName: true, amount: true, remarks: true, narration: true }
    });
    for (const voucher of vouchers) {
      const text = `${voucher.remarks || ''} ${voucher.narration || ''}`;
      const match = text.match(/TI\/[\d\-]+\/\d+/i);
      if (!match) continue;
      const key = match[0].replace(/\*/g, '').toUpperCase();
      const row = vatByBill.get(key) || { cgst: 0, sgst: 0, igst: 0 };
      const party = String(voucher.partyName || '').toUpperCase();
      const amount = Number(voucher.amount) || 0;
      if (party.includes('CGST')) row.cgst = roundMoney(row.cgst + amount);
      else if (party.includes('SGST')) row.sgst = roundMoney(row.sgst + amount);
      else if (party.includes('IGST')) row.igst = roundMoney(row.igst + amount);
      vatByBill.set(key, row);
    }
  }
  const rows = [];
  for (const bill of bills) {
    if (isCommissionPurchase(bill.transactionType)) continue;
    if (isSalesChallanVoucher(bill.transactionType)) continue;
    let cgst = Number(bill.cgstAmount) || 0;
    let sgst = Number(bill.sgstAmount) || 0;
    let igst = Number(bill.igstAmount) || 0;
    const billNo = bill.billNumber || String(bill.typeBillNumber || '-');
    if (cgst + sgst + igst <= 0.001) {
      const key = String(billNo).replace(/\*/g, '').trim().toUpperCase();
      const filled = vatByBill.get(key);
      if (filled) {
        cgst = filled.cgst;
        sgst = filled.sgst;
        igst = filled.igst;
      }
    }
    const head = purchaseBillHead(bill);
    if (!namesMatch(head, name)) continue;
    const amount = postedPurchaseAmount(bill);
    const invoice = amount;
    if (!(invoice > 0)) continue;
    const date = bill.billDate || bill.createdAt;
    const day = calendarDay(date);
    if (fromDay && day < fromDay) continue;
    if (toDay && day > toDay) continue;
    const party = bill.supplier?.name || 'Supplier';
    const isReturn = isPurchaseReturn(bill.transactionType);
    const remark = `${party} - ${billNo}`;
    pushNominalInvoice(rows, {
      id: `pur-ac-${bill.id}`,
      sourceType: 'purchase_bill',
      sourceId: bill.id,
      date,
      voucherNumber: String(bill.typeBillNumber || bill.voucherNumber || '-'),
      billNumber: billNo,
      account: party,
      particulars: remark,
      remarks: remark,
      debitAmount: isReturn ? 0 : invoice,
      creditAmount: isReturn ? invoice : 0
    }, { igst, cgst, sgst }, !isReturn);
  }

  const related = ERP_POSTING_RULES.filter(row => namesMatch(row.saleOrPurchaseAccount, name));
  const wantsGrey = related.some(row => String(row.series || '').toUpperCase().includes('GREY'));
  const wantsMill = related.some(row => String(row.series || '').toUpperCase() === 'JOB WORK');
  const wantsWork = related.some(row => {
    const series = String(row.series || '').toUpperCase();
    return series.startsWith('WORK REC') || series === 'JOB WORK';
  });

  if (wantsGrey) {
    const greys = await prisma.greyPurchase.findMany({
      where: { userId, status: { not: 'cancelled' } },
      orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
    });
    for (const grey of greys) {
      const head = nominalHead(grey.transactionType, 'GREY PURCHASE');
      if (!namesMatch(head, name)) continue;
      const amount = postedBillRupee(grey.netAmount);
      if (!(amount > 0)) continue;
      const date = grey.billDate || grey.createdAt;
      if (!inNominalRange(date, fromDay, toDay)) continue;
      const disc = resolveDiscountJournal(grey.transactionType || 'GREY PURCHASE', grey.discountAmount);
      const mainAmount = disc ? roundMoney(amount + disc.amount) : amount;
      const party = grey.partyName || 'Supplier';
      const billNo = grey.billNo || String(grey.srNo || '-');
      const remark = `${party} - ${billNo}`;
      pushNominalInvoice(rows, {
        id: `grey-ac-${grey.id}`,
        sourceType: 'grey_purchase',
        sourceId: grey.id,
        date,
        voucherNumber: String(grey.typeBillNumber || grey.srNo || '-'),
        billNumber: billNo,
        account: party,
        particulars: remark,
        remarks: remark,
        debitAmount: mainAmount,
        creditAmount: 0
      }, grey, true);
    }
    const greyReturns = await prisma.greyPurchaseReturn.findMany({
      where: { userId, status: { not: 'cancelled' } },
      orderBy: [{ returnDate: 'asc' }, { createdAt: 'asc' }]
    });
    for (const ret of greyReturns) {
      const head = String(ret.saleAccount || nominalHead('GREY PURCHASE RETURN', 'GREY PURCHASE RETURN') || '').trim();
      if (!namesMatch(head, name)) continue;
      const amount = postedBillRupee(ret.netAmount);
      if (!(amount > 0)) continue;
      const date = ret.returnDate || ret.createdAt;
      if (!inNominalRange(date, fromDay, toDay)) continue;
      const disc = resolveDiscountJournal('GREY PURCHASE RETURN', ret.discountAmount);
      const mainAmount = disc ? roundMoney(amount + disc.amount) : amount;
      const party = ret.partyName || 'Supplier';
      const billNo = ret.billNo || ret.refBillNo || String(ret.voucherNo || '-');
      const remark = `${party} - ${billNo}`;
      pushNominalInvoice(rows, {
        id: `grey-ret-${ret.id}`,
        sourceType: 'grey_purchase_return',
        sourceId: ret.id,
        date,
        voucherNumber: String(ret.voucherNo || ret.challanNo || '-'),
        billNumber: billNo,
        account: party,
        particulars: remark,
        remarks: remark,
        debitAmount: 0,
        creditAmount: mainAmount
      }, ret, false);
    }
  }

  if (wantsMill) {
    const [millReceipts, coverRows] = await Promise.all([
      prisma.millReceipt.findMany({
        where: { userId, status: { not: 'cancelled' } },
        orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }]
      }),
      prisma.workReceipt.findMany({
        where: { userId, status: { not: 'cancelled' } },
        select: { partyName: true, voucherNo: true, receiptDate: true, createdAt: true }
      })
    ]);
    const jobBillCover = jobBillCoverSet(coverRows);
    for (const receipt of millReceipts) {
      if (String(receipt.processType || '').toUpperCase() === 'RETURN') continue;
      if (millDuplicatesJobBill(receipt, jobBillCover)) continue;
      const head = nominalHead(receipt.entryType, 'JOB CHARGES A/C');
      if (!namesMatch(head, name)) continue;
      const date = receipt.receiptDate || receipt.createdAt;
      if (!inNominalRange(date, fromDay, toDay)) continue;
      const tdsPercent = Number(receipt.tdsPercent) || 0;
      let tdsAmount = roundTdsRupee(receipt.tdsAmount || 0);
      if (tdsAmount <= 0 && tdsPercent > 0) {
        const base = roundMoney(receipt.tdsOnAmt || receipt.taxableAmount || receipt.jobAmount || 0);
        tdsAmount = roundTdsRupee(base * tdsPercent / 100);
      }
      const invoiceValue = postedBillRupee(
        receipt.invoiceValue || (Number(receipt.netAfterTds || 0) + tdsAmount) || 0
      );
      if (!(invoiceValue > 0)) continue;
      const party = receipt.millName || 'Mill';
      const billNo = receipt.billNo || String(receipt.voucherNo || '-');
      const remark = `${party} - ${billNo}`;
      pushNominalInvoice(rows, {
        id: `mill-ac-${receipt.id}`,
        sourceType: 'mill_receipt',
        sourceId: receipt.id,
        date,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: billNo,
        account: party,
        particulars: remark,
        remarks: remark,
        debitAmount: invoiceValue,
        creditAmount: 0
      }, receipt, true);
    }
  }

  if (wantsWork) {
    const workReceipts = await prisma.workReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }]
    });
    for (const receipt of workReceipts) {
      const head = nominalHead(receipt.transactionType, '');
      if (!namesMatch(head, name)) continue;
      const date = receipt.receiptDate || receipt.createdAt;
      if (!inNominalRange(date, fromDay, toDay)) continue;
      const tdsAmount = workReceiptTds(receipt);
      const invoiceValue = postedBillRupee(
        receipt.invoiceValue
        || (Number(receipt.netAfterTds || 0) + tdsAmount)
        || receipt.taxableAmount
        || 0
      );
      if (!(invoiceValue > 0)) continue;
      const party = receipt.partyName || 'Job worker';
      const billNo = receipt.billNo || receipt.challanNo || String(receipt.voucherNo || '-');
      const remark = `${party} - ${billNo}`;
      pushNominalInvoice(rows, {
        id: `work-ac-${receipt.id}`,
        sourceType: 'work_receipt',
        sourceId: receipt.id,
        date,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: billNo,
        account: party,
        particulars: remark,
        remarks: remark,
        debitAmount: invoiceValue,
        creditAmount: 0
      }, receipt, true);
    }
  }

  return { partyType: 'supplier', partyName: name, ledger: rows };
}

function isTaxAccountName(accountName) {
  return /^(IGST|CGST|SGST) A\/C$/i.test(String(accountName || '').trim());
}

function taxSlice(gst, accountName) {
  const key = String(accountName || '').trim().toUpperCase();
  if (key.startsWith('IGST')) return roundMoney(gst?.igst || gst?.igstAmount || 0);
  if (key.startsWith('CGST')) return roundMoney(gst?.cgst || gst?.cgstAmount || 0);
  if (key.startsWith('SGST')) return roundMoney(gst?.sgst || gst?.sgstAmount || 0);
  return 0;
}

/**
 * IGST, CGST and SGST are the bill's own tax. A VAT JV of the same day and
 * rupees is that tax already, and the merge drops it.
 * A sale credits the tax account. A purchase debits it.
 */
async function buildTaxNominalLedger(prisma, userId, accountName, { fromDate, toDate } = {}) {
  if (!isTaxAccountName(accountName)) return { ledger: [] };
  const fromDay = fromDate ? calendarDay(fromDate) : '';
  const toDay = toDate ? calendarDay(toDate) : '';
  const [orders, bills, notes, works, greys] = await Promise.all([
    prisma.order.findMany({
      where: {
        userId,
        status: 'completed',
        AND: [{ OR: [{ transactionType: null }, { transactionType: { not: 'SALES ORDERS' } }] }]
      },
      orderBy: [{ orderDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.purchaseBill.findMany({
      where: { userId, status: { not: 'cancelled' } },
      include: { supplier: { select: { name: true } } },
      orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.creditDebitNote.findMany({
      where: { userId, status: { not: 'cancelled' }, noteSide: { in: ['sales', 'purchase'] } },
      orderBy: [{ noteDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.workReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.greyPurchase.findMany({
      where: { userId, status: { not: 'cancelled' } },
      orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
    })
  ]);
  const rows = [];
  const push = (row, gst, creditTax) => {
    const amount = taxSlice(gst, accountName);
    if (!(amount > 0.001)) return;
    rows.push({
      ...row,
      id: `${row.id}-tax`,
      sourceType: 'tax_account',
      debitAmount: creditTax ? 0 : amount,
      creditAmount: creditTax ? amount : 0
    });
  };
  for (const order of orders) {
    if (isSalesChallanVoucher(order.transactionType)) continue;
    const date = order.orderDate || order.createdAt;
    if (!inNominalRange(date, fromDay, toDay)) continue;
    const isReturn = isSalesGoodsReturn(order.transactionType);
    const party = getOrderPartyName(order) || 'Customer';
    const billNo = printedSaleBill(order);
    push({
      id: `tax-sale-${order.id}`,
      sourceId: order.id,
      date,
      voucherNumber: empireVoucherLabel(order.typeBillNumber) || '-',
      billNumber: billNo,
      account: 'SALES A/C',
      particulars: `${party} - ${billNo}`,
      remarks: `${party} - ${billNo}`
    }, saleLineGst(order), !isReturn);
  }
  for (const bill of bills) {
    if (isSalesChallanVoucher(bill.transactionType)) continue;
    const date = bill.billDate || bill.createdAt;
    if (!inNominalRange(date, fromDay, toDay)) continue;
    const isReturn = isPurchaseReturn(bill.transactionType);
    const party = bill.supplier?.name || 'Supplier';
    const billNo = bill.billNumber || String(bill.typeBillNumber || '-');
    push({
      id: `tax-pur-${bill.id}`,
      sourceId: bill.id,
      date,
      voucherNumber: String(bill.typeBillNumber || bill.voucherNumber || '-'),
      billNumber: billNo,
      account: bill.purchaseAccount || bill.transactionType || 'PURCHASE',
      particulars: `${party} - ${billNo}`,
      remarks: `${party} - ${billNo}`
    }, bill, isReturn);
  }
  for (const note of notes) {
    const date = note.noteDate || note.createdAt;
    if (!inNominalRange(date, fromDay, toDay)) continue;
    const creditNote = note.noteKind === 'credit';
    // A debit note credits the tax account. A credit note debits it.
    const creditTax = !creditNote;
    push({
      id: `tax-note-${note.id}`,
      sourceId: note.id,
      date,
      voucherNumber: noteLedgerVoucher(note),
      billNumber: note.noteNumber || String(note.voucherNumber || '-'),
      account: noteLedgerAccount(note),
      particulars: `${note.partyName || ''} - ${note.noteNumber || ''}`,
      remarks: note.remarks || ''
    }, note, creditTax);
  }
  for (const work of works) {
    if (String(work.transactionType || '').toUpperCase().includes('CHALLAN')) continue;
    const date = work.receiptDate || work.createdAt;
    if (!inNominalRange(date, fromDay, toDay)) continue;
    const billNo = work.billNo || String(work.voucherNo || '-');
    push({
      id: `tax-work-${work.id}`,
      sourceId: work.id,
      date,
      voucherNumber: String(work.voucherNo || '-'),
      billNumber: billNo,
      account: 'EMBROIDERY JOB CHARGES',
      particulars: `${work.partyName || ''} - ${billNo}`,
      remarks: `${work.partyName || ''} - ${billNo}`
    }, work, false);
  }
  for (const grey of greys) {
    const date = grey.billDate || grey.createdAt;
    if (!inNominalRange(date, fromDay, toDay)) continue;
    const billNo = grey.billNo || String(grey.typeBillNumber || '-');
    push({
      id: `tax-grey-${grey.id}`,
      sourceId: grey.id,
      date,
      voucherNumber: String(grey.typeBillNumber || '-'),
      billNumber: billNo,
      account: 'GREY PURCHASE',
      particulars: `${grey.partyName || ''} - ${billNo}`,
      remarks: `${grey.partyName || ''} - ${billNo}`
    }, grey, false);
  }
  return { ledger: rows };
}

/** A purchase debit note credits this account. A sales credit note debits it. */
function noteNominalSide(note) {
  const purchase = note.noteSide === 'purchase';
  const creditNote = note.noteKind === 'credit';
  return (purchase && !creditNote) || (!purchase && !creditNote) ? 'credit' : 'debit';
}

async function buildNoteNominalLedger(prisma, userId, accountName, { fromDate, toDate } = {}) {
  const name = String(accountName || '').trim();
  if (!/^DISCOUNT A\/C/i.test(name)) return { ledger: [] };
  const fromDay = fromDate ? calendarDay(fromDate) : '';
  const toDay = toDate ? calendarDay(toDate) : '';
  const notes = await prisma.creditDebitNote.findMany({
    where: { userId, status: { not: 'cancelled' }, noteSide: { in: ['sales', 'purchase'] } },
    orderBy: [{ noteDate: 'asc' }, { createdAt: 'asc' }]
  });
  const rows = [];
  for (const note of notes) {
    const head = String(note.saleAccount || '').trim() || noteLedgerAccount(note);
    if (!namesMatch(head, name)) continue;
    const date = note.noteDate || note.createdAt;
    if (!inNominalRange(date, fromDay, toDay)) continue;
    const amount = postedNoteAmount(note);
    if (!(amount > 0)) continue;
    const credit = noteNominalSide(note) === 'credit';
    const billNo = note.noteNumber || String(note.voucherNumber || '-');
    rows.push({
      id: `note-ac-${note.id}`,
      sourceType: 'credit_debit_note',
      sourceId: note.id,
      date,
      voucherNumber: noteLedgerVoucher(note),
      billNumber: billNo,
      account: note.partyName || '',
      particulars: `${note.partyName || ''} ${billNo}`,
      remarks: note.remarks || '',
      debitAmount: credit ? 0 : amount,
      creditAmount: credit ? amount : 0
    });
    for (const [label, gstAmount] of [
      ['CGST A/C', note.cgstAmount],
      ['SGST A/C', note.sgstAmount],
      ['IGST A/C', note.igstAmount]
    ]) {
      if (!(Number(gstAmount) > 0.001)) continue;
      rows.push({
        id: `note-gst-${label}-${note.id}`,
        sourceType: 'note_gst',
        sourceId: note.id,
        date,
        voucherNumber: noteLedgerVoucher(note),
        billNumber: billNo,
        account: label,
        particulars: `${note.partyName || ''} - ${billNo}`,
        remarks: note.remarks || '',
        debitAmount: credit ? roundMoney(gstAmount) : 0,
        creditAmount: credit ? 0 : roundMoney(gstAmount)
      });
    }
  }
  return { ledger: rows };
}

/** A 194Q debit note credits TDS PAYABLE A/C (194Q). A 194Q credit note debits TDS RECEIVABLE A/C (194Q). */
async function buildTdsNominalLedger(prisma, userId, accountName, { fromDate, toDate } = {}) {
  const name = String(accountName || '').trim();
  const payable194 = namesMatch(name, 'TDS PAYABLE A/C (194Q)');
  const receivable194 = namesMatch(name, 'TDS RECEIVABLE A/C (194Q)');
  if (!payable194 && !receivable194) return { ledger: [] };
  const fromDay = fromDate ? calendarDay(fromDate) : '';
  const toDay = toDate ? calendarDay(toDate) : '';
  const rows = [];
  if (payable194 || receivable194) {
    const notes = await prisma.creditDebitNote.findMany({
      where: { userId, status: { not: 'cancelled' }, noteSide: 'tds' },
      orderBy: [{ noteDate: 'asc' }, { createdAt: 'asc' }]
    });
    for (const note of notes) {
      const head = noteLedgerAccount(note);
      if (!namesMatch(head, name)) continue;
      const date = note.noteDate || note.createdAt;
      if (!inNominalRange(date, fromDay, toDay)) continue;
      const amount = postedNoteAmount(note);
      if (!(amount > 0)) continue;
      const credit = note.noteKind === 'debit';
      const billNo = note.noteNumber || String(note.voucherNumber || '-');
      rows.push({
        id: `tds-note-${note.id}`,
        sourceType: 'credit_debit_note',
        sourceId: note.id,
        date,
        voucherNumber: noteLedgerVoucher(note),
        billNumber: billNo,
        account: note.partyName || '',
        particulars: `${note.partyName || ''} ${billNo}`,
        remarks: note.remarks || '',
        debitAmount: credit ? 0 : amount,
        creditAmount: credit ? amount : 0
      });
    }
  }
  return { ledger: rows };
}

export async function buildUnifiedPartyLedger(prisma, userId, { partyName, supplierId, customerId, fromDate, toDate }) {
  const name = String(partyName || '').trim();
  if (!name) return null;

  let resolvedSupplierId = supplierId || null;
  let supplierAccountType = null;
  if (!resolvedSupplierId) {
    const supplier = await prisma.supplier.findFirst({
      where: { userId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true, accountType: true }
    });
    resolvedSupplierId = supplier?.id || null;
    supplierAccountType = supplier?.accountType || null;
  } else {
    const supplier = await prisma.supplier.findFirst({
      where: { id: resolvedSupplierId, userId },
      select: { accountType: true }
    });
    supplierAccountType = supplier?.accountType || null;
  }

  const accountTypeUpper = String(supplierAccountType || '').trim().toUpperCase();
  const namedBank = await prisma.bankEntry.findFirst({
    where: { userId, bankName: { equals: name, mode: 'insensitive' } },
    select: { id: true }
  });
  const isBankCashAccount = accountTypeUpper === 'BANK'
    || accountTypeUpper === 'CASH'
    || accountTypeUpper === 'NBFC'
    || name.toUpperCase() === 'CASH A/C'
    || Boolean(namedBank);
  const bankBook = await buildBankAccountLedger(prisma, userId, name, { includeContra: isBankCashAccount });

  const chunks = [];
  if (bankBook?.ledger?.length || bankBook?.sourceRows?.length) {
    chunks.push(bankBook);
  }

  // Bank/cash books are deposit/withdraw only — skip trade ledgers for those A/Cs.
  if (!isBankCashAccount) {
    if (resolvedSupplierId) {
      const supplierLedger = await buildSupplierLedger(prisma, userId, resolvedSupplierId);
      if (supplierLedger?.ledger?.length || supplierLedger?.sourceRows?.length) chunks.push(supplierLedger);
    }
    const customerLedger = await buildCustomerLedger(prisma, userId, name);
    if (customerLedger?.ledger?.length || customerLedger?.sourceRows?.length) chunks.push(customerLedger);
  }

  const nominal = await buildCommissionNominalLedger(prisma, userId, name);
  if (nominal?.ledger?.length) chunks.push(nominal);

  const saleNominal = await buildSaleNominalLedger(prisma, userId, name, { fromDate, toDate });
  if (saleNominal?.ledger?.length) chunks.push(saleNominal);

  const purchaseNominal = await buildPurchaseNominalLedger(prisma, userId, name, { fromDate, toDate });
  if (purchaseNominal?.ledger?.length) chunks.push(purchaseNominal);

  const noteNominal = await buildNoteNominalLedger(prisma, userId, name, { fromDate, toDate });
  if (noteNominal?.ledger?.length) chunks.push(noteNominal);

  const taxNominal = await buildTaxNominalLedger(prisma, userId, name, { fromDate, toDate });
  if (taxNominal?.ledger?.length) chunks.push(taxNominal);

  const tdsNominal = await buildTdsNominalLedger(prisma, userId, name, { fromDate, toDate });
  if (tdsNominal?.ledger?.length) chunks.push(tdsNominal);

  const emptyResult = {
    partyType: bankBook ? 'bank' : (resolvedSupplierId ? 'supplier' : 'customer'),
    partyName: name,
    supplierId: resolvedSupplierId,
    customerId: customerId || null,
    fromDate: fromDate || null,
    toDate: toDate || null,
    ledger: [],
    openingDebit: 0,
    openingCredit: 0,
    openingBalance: 0,
    openingBalanceType: bankBook || !resolvedSupplierId ? 'DR' : 'CR',
    runningBalance: 0,
    balanceType: bankBook || !resolvedSupplierId ? 'DR' : 'CR',
    totalDebit: 0,
    totalCredit: 0
  };

  if (!chunks.length) {
    return emptyResult;
  }

  const byId = new Map();
  const saleCarriesGst = Boolean(saleNominal?.ledger?.length);
  const purchaseGstPool = new Map();
  const droppedVatIds = new Set();
  const billTds = billTdsBag();
  const mergedRows = [];
  const gstBillKeys = new Set();
  const poolGst = (row) => {
    const credit = Number(row.creditAmount) || 0;
    const debit = Number(row.debitAmount) || 0;
    const side = credit > 0 ? 'C' : 'D';
    const amount = credit > 0 ? credit : debit;
    const key = `${calendarDay(row.date)}|${side}|${roundMoney(amount).toFixed(2)}`;
    purchaseGstPool.set(key, (purchaseGstPool.get(key) || 0) + 1);
    const tokens = gstBillTokens(row.billNumber);
    if (!tokens.length) tokens.push(...gstBillTokens(row.particulars));
    for (const token of tokens) gstBillKeys.add(`${side}|${token}`);
  };
  for (const row of purchaseNominal?.ledger || []) {
    if (!String(row.id || '').includes('-gst-')) continue;
    poolGst(row);
  }
  for (const row of noteNominal?.ledger || []) {
    if (row.sourceType === 'note_gst') poolGst(row);
  }
  for (const row of taxNominal?.ledger || []) poolGst(row);
  for (const chunk of chunks) {
    for (const row of chunk.sourceRows || chunk.ledger || []) {
      mergedRows.push(row);
      if (row.sourceType === 'work_receipt_tds' || row.sourceType === 'mill_receipt_tds' || row.sourceType === 'purchase_bill_tds') {
        billTds.add(name, row.date, row.debitAmount || row.creditAmount);
      }
    }
  }
  for (const row of mergedRows) {
    // The bill already posts its TDS. The imported TDS journal of the same
    // day and rupees is that deduction. The supplier book drops it; the
    // customer book was still adding it, so the screen counted it twice.
    if (
      String(row.transactionType || '').trim().toUpperCase() === 'TDS'
      && billTds.take(name, row.date, row.debitAmount || row.creditAmount)
    ) continue;
    // The bill now carries the GST. Drop the imported VAT JV only when this
    // account already has that GST from the bill (same day, same amount).
    // A journal the bill does not carry stays. A sales account still drops
    // every VAT JV once the sale itself is on the account.
    // The same head can arrive twice (supplier + customer chunks); once a
    // VAT JV is dropped against the bill GST, do not put it back.
    if (String(row.transactionType || '').trim().toUpperCase() === 'VAT JV') {
      if (saleCarriesGst || droppedVatIds.has(row.id)) {
        droppedVatIds.add(row.id);
        continue;
      }
      const credit = Number(row.creditAmount) || 0;
      const debit = Number(row.debitAmount) || 0;
      const side = credit > 0 ? 'C' : 'D';
      const amount = credit > 0 ? credit : debit;
      if (takePooledGst(purchaseGstPool, row.date, side, amount)) {
        droppedVatIds.add(row.id);
        continue;
      }
      // The bill posts its own GST. The VAT JV names that bill (BN23/F) and
      // can be a paise away, so the amount key does not catch it.
      const tokens = [
        ...gstBillTokens(row.remarks),
        ...gstBillTokens(row.particulars),
        ...gstBillTokens(row.billNumber)
      ];
      if (tokens.some(token => gstBillKeys.has(`${side}|${token}`))) {
        droppedVatIds.add(row.id);
        continue;
      }
    }
    // A note already carries its GST. The journal that names the tax account
    // on the same day and rupees is that GST.
    if (
      row.sourceType === 'journal_voucher'
      && /^(IGST|CGST|SGST) A\/C$/i.test(String(row.account || '').trim())
    ) {
      const credit = Number(row.creditAmount) || 0;
      const debit = Number(row.debitAmount) || 0;
      const side = credit > 0 ? 'C' : 'D';
      const amount = credit > 0 ? credit : debit;
      if (takePooledGst(purchaseGstPool, row.date, side, amount)) continue;
    }
    byId.set(row.id, {
      id: row.id,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      isOpeningBalance: Boolean(row.isOpeningBalance),
      date: row.date,
      voucherNumber: row.voucherNumber,
      billNumber: row.billNumber,
      account: row.account,
      particulars: row.particulars,
      remarks: row.remarks,
      debitAmount: row.debitAmount || 0,
      creditAmount: row.creditAmount || 0
    });
  }

  const partitioned = partitionLedgerRows(Array.from(byId.values()), { fromDate, toDate });
  const filtered = partitioned.rows;
  const openingDebit = partitioned.openingDebit;
  const openingCredit = partitioned.openingCredit;

  const partyType = isBankCashAccount
    ? 'bank'
    : (resolvedSupplierId && (customerId || chunks.length > 1)
      ? 'both'
      : (resolvedSupplierId ? 'supplier' : 'customer'));

  return finalizeLedgerRows(
    filtered,
    partyType,
    name,
    {
      supplierId: resolvedSupplierId,
      customerId: customerId || null,
      fromDate: fromDate || null,
      toDate: toDate || null
    },
    { debit: openingDebit, credit: openingCredit }
  );
}

function companyRow(row, partyName) {
  const name = String(partyName || '').trim();
  if (!name) return row;
  return { ...row, account: name };
}

function pushCommissionBillRows(rawEntries, bill, paidByBill, partyName, { asCompany = false } = {}) {
  const comm = commissionFigures(bill);
  if (!comm) return false;
  const billNo = bill.billNumber || String(bill.typeBillNumber || '-');
  const paidInfo = paidByBill.get(bill.id);
  const paidOn = paidInfo && coversRoundedBill(comm.netPayable, paidInfo.amount)
    ? formatPaidOnRemark(paidInfo.date)
    : '';
  const creditRow = {
    id: `bill-${bill.id}`,
    sourceType: 'purchase_bill',
    sourceId: bill.id,
    date: bill.billDate || bill.createdAt,
    voucherNumber: bill.voucherNumber || '-',
    billNumber: billNo,
    account: comm.purchaseAccount,
    particulars: paidOn || `Commission #${billNo}`,
    remarks: paidOn,
    debitAmount: 0,
    creditAmount: comm.invoiceValue,
    lineCount: 1
  };
  rawEntries.push(asCompany ? companyRow(creditRow, partyName) : creditRow);
  if (comm.tdsAmount > 0) {
    const tdsRow = {
      id: `bill-tds-${bill.id}`,
      sourceType: 'purchase_bill_tds',
      sourceId: bill.id,
      date: bill.billDate || bill.createdAt,
      voucherNumber: bill.voucherNumber || '-',
      billNumber: billNo,
      account: comm.tdsAccount || COMMISSION_TDS_ACCOUNT,
      particulars: 'TDS',
      remarks: '',
      debitAmount: comm.tdsAmount,
      creditAmount: 0
    };
    rawEntries.push(asCompany ? companyRow(tdsRow, partyName) : tdsRow);
  }
  return true;
}

/** Full books of our company — every party voucher in one ledger. */
export async function buildCompanySelfLedger(prisma, userId, { fromDate, toDate } = {}) {
  const company = await getCompanyLedgerMeta(prisma, userId);
  const [
    orders,
    invoices,
    purchaseBills,
    bankEntries,
    salesNotes,
    purchaseNotes,
    greyPurchases,
    greyReturns,
    millReceipts,
    workReceipts
  ] = await Promise.all([
    prisma.order.findMany({
      where: {
        userId,
        status: 'completed',
        OR: [{ transactionType: null }, { transactionType: { not: 'SALES ORDERS' } }]
      },
      include: { customer: true },
      orderBy: [{ orderDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.salesInvoice.findMany({
      where: { userId },
      include: { customer: true, order: { select: { id: true, buyerName: true, typeBillNumber: true, transactionType: true } } },
      orderBy: [{ invoiceDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.purchaseBill.findMany({
      where: { userId, status: 'posted' },
      include: { supplier: true },
      orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.bankEntry.findMany({
      where: { userId },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.creditDebitNote.findMany({
      where: { userId, noteSide: 'sales', status: { not: 'cancelled' } },
      orderBy: [{ noteDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.creditDebitNote.findMany({
      where: { userId, noteSide: { in: ['purchase', 'tds'] }, status: { not: 'cancelled' } },
      orderBy: [{ noteDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.greyPurchase.findMany({
      where: { userId, status: { not: 'cancelled' } },
      orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.greyPurchaseReturn.findMany({
      where: { userId, status: { not: 'cancelled' } },
      include: { greyPurchase: { select: { billNo: true, partyName: true } } },
      orderBy: [{ returnDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.millReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.workReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }]
    })
  ]);

  const invoicedOrderIds = new Set(invoices.map(inv => inv.orderId));
  const paidByBill = paidInfoByBillId(bankEntries);
  const settlementByUnadjId = unadjSettlementInfo(bankEntries);
  const rawEntries = [];

  for (const order of orders) {
    if (invoicedOrderIds.has(order.id)) continue;
    const posted = resolvePostedSaleAmount(order);
    if (posted.amount <= 0) continue;
    const billNo = empireVoucherLabel(order.typeBillNumber) || order.orderNumber || order.invoiceNumber || order.id.slice(-6);
    const goodsReturn = isSalesGoodsReturn(order.transactionType);
    const disc = resolveDiscountJournal(order.transactionType, posted.discount);
    const mainAmount = posted.amount;
    const paidInfo = paidByBill.get(order.id);
    const settled = roundMoney((paidInfo?.amount || 0) + (disc?.amount || 0));
    const paidOn = paidInfo && coversRoundedBill(mainAmount, settled) ? formatPaidOnRemark(paidInfo.date) : '';
    const party = getOrderPartyName(order);
    rawEntries.push(companyRow({
      id: `order-${order.id}`,
      sourceType: 'order',
      sourceId: order.id,
      date: order.orderDate || order.createdAt,
      voucherNumber: order.orderNumber || String(order.invoiceNumber || '-'),
      billNumber: billNo,
      account: order.transactionType || 'SALES',
      particulars: paidOn || (goodsReturn ? `Sales goods return #${billNo}` : `Sales bill / order #${billNo}`),
      remarks: paidOn,
      debitAmount: goodsReturn ? 0 : mainAmount,
      creditAmount: goodsReturn ? mainAmount : 0
    }, party));
  }

  for (const invoice of invoices) {
    const buyerSnapshot = invoice.buyerSnapshot && typeof invoice.buyerSnapshot === 'object' ? invoice.buyerSnapshot : {};
    const customerName = invoice.customer?.organizationName || buyerSnapshot.name || '';
    const amount = postedBillRupee(invoice.grandTotal);
    if (amount <= 0) continue;
    const paidInfo = paidByBill.get(invoice.id) || (invoice.orderId ? paidByBill.get(invoice.orderId) : null);
    const paidOn = paidInfo && coversRoundedBill(amount, paidInfo.amount) ? formatPaidOnRemark(paidInfo.date) : '';
    rawEntries.push(companyRow({
      id: `invoice-${invoice.id}`,
      sourceType: 'sales_invoice',
      sourceId: invoice.id,
      date: invoice.invoiceDate,
      voucherNumber: invoice.order?.orderNumber || invoice.invoiceNumber,
      billNumber: invoice.invoiceNumber,
      account: invoice.order?.transactionType || 'SALES INVOICE',
      particulars: paidOn || `Sales invoice #${invoice.invoiceNumber}`,
      remarks: paidOn,
      debitAmount: amount,
      creditAmount: 0
    }, customerName));
  }

  for (const bill of purchaseBills) {
    if (isSalesChallanVoucher(bill.transactionType)) continue;
    if (pushCommissionBillRows(rawEntries, bill, paidByBill, bill.supplier?.name || '', { asCompany: true })) continue;
    const amount = postedPurchaseAmount(bill);
    if (amount <= 0) continue;
    const purchaseReturn = isPurchaseReturn(bill.transactionType);
    const paidInfo = paidByBill.get(bill.id);
    const paidOn = !purchaseReturn && paidInfo && coversRoundedBill(amount, paidInfo.amount)
      ? formatPaidOnRemark(paidInfo.date)
      : '';
    rawEntries.push(companyRow({
      id: `bill-${bill.id}`,
      sourceType: 'purchase_bill',
      sourceId: bill.id,
      date: bill.billDate || bill.createdAt,
      voucherNumber: bill.voucherNumber || '-',
      billNumber: bill.billNumber || String(bill.typeBillNumber || '-'),
      account: bill.purchaseAccount || bill.transactionType || 'FINISH PURCHASE',
      particulars: paidOn || (purchaseReturn
        ? `Purchase return #${bill.billNumber || bill.typeBillNumber || '-'}`
        : `Purchase bill #${bill.billNumber || bill.typeBillNumber || '-'}`),
      remarks: paidOn,
      debitAmount: purchaseReturn ? amount : 0,
      creditAmount: purchaseReturn ? 0 : amount
    }, bill.supplier?.name || bill.supplierName));
  }

  for (const note of salesNotes) {
    const amount = postedNoteAmount(note);
    if (amount <= 0) continue;
    const isCredit = note.noteKind === 'credit';
    rawEntries.push(companyRow({
      id: `note-${note.id}`,
      sourceType: 'credit_debit_note',
      sourceId: note.id,
      date: note.noteDate,
      voucherNumber: noteLedgerVoucher(note),
      billNumber: note.noteNumber || String(note.voucherNumber || '-'),
      account: noteLedgerAccount(note),
      remarks: note.remarks || undefined,
      particulars: `${note.noteKind === 'credit' ? 'Credit' : 'Debit'} note #${note.noteNumber || note.voucherNumber}`,
      debitAmount: isCredit ? 0 : amount,
      creditAmount: isCredit ? amount : 0
    }, note.partyName));
  }

  for (const note of purchaseNotes) {
    const amount = postedNoteAmount(note);
    if (amount <= 0) continue;
    const isCredit = note.noteKind === 'credit';
    rawEntries.push(companyRow({
      id: `note-${note.id}`,
      sourceType: 'credit_debit_note',
      sourceId: note.id,
      date: note.noteDate,
      voucherNumber: noteLedgerVoucher(note),
      billNumber: note.noteNumber || String(note.voucherNumber || '-'),
      account: noteLedgerAccount(note),
      remarks: note.remarks || undefined,
      particulars: `${note.noteKind === 'credit' ? 'Credit' : 'Debit'} note #${note.noteNumber || note.voucherNumber}`,
      debitAmount: isCredit ? 0 : amount,
      creditAmount: isCredit ? amount : 0
    }, note.partyName));
  }

  const journals = await prisma.journalVoucher.findMany({
    where: { userId, status: { not: 'cancelled' } },
    orderBy: [{ voucherDate: 'asc' }, { createdAt: 'asc' }]
  });
  const companyJobCover = jobBillCoverSet(workReceipts);
  const companyBillTds = billTdsBag();
  for (const receipt of millReceipts) {
    if (String(receipt.processType || '').toUpperCase() === 'RETURN') continue;
    if (millDuplicatesJobBill(receipt, companyJobCover)) continue;
    const tdsPercent = Number(receipt.tdsPercent) || 0;
    let tdsAmount = roundTdsRupee(receipt.tdsAmount || 0);
    if (tdsAmount <= 0 && tdsPercent > 0) {
      const base = roundMoney(receipt.tdsOnAmt || receipt.taxableAmount || receipt.jobAmount || 0);
      tdsAmount = roundTdsRupee(base * tdsPercent / 100);
    }
    companyBillTds.add(receipt.millName, receipt.receiptDate || receipt.createdAt, tdsAmount);
  }
  for (const receipt of workReceipts) {
    const tdsAmount = workReceiptTds(receipt);
    companyBillTds.add(receipt.partyName, receipt.receiptDate || receipt.createdAt, tdsAmount);
  }
  for (const voucher of journals) {
    const amount = roundMoney(voucher.amount);
    if (amount <= 0 || journalReplacedByBill(voucher)) continue;
    if (isImportedTdsJournal(voucher) && companyBillTds.take(voucher.partyName, voucher.voucherDate || voucher.createdAt, amount)) continue;
    const billNo = journalBillNo(voucher);
    const partyCredit = String(voucher.partySide || '').toLowerCase() === 'credit';
    const narration = voucher.narration || voucher.remarks || '';
    rawEntries.push(companyRow({
      id: `journal-${voucher.id}`,
      sourceType: 'journal_voucher',
      sourceId: voucher.id,
      date: voucher.voucherDate || voucher.createdAt,
      voucherNumber: billNo,
      billNumber: billNo,
      account: voucher.oppositeAccount || JOURNAL_TRANSACTION_TYPE,
      particulars: `Journal ${billNo} · ${voucher.oppositeAccount || ''}${narration ? ` · ${narration}` : ''}`,
      remarks: narration,
      debitAmount: partyCredit ? 0 : amount,
      creditAmount: partyCredit ? amount : 0
    }, voucher.partyName));
    rawEntries.push({
      id: `journal-opp-${voucher.id}`,
      sourceType: 'journal_voucher',
      sourceId: voucher.id,
      date: voucher.voucherDate || voucher.createdAt,
      voucherNumber: billNo,
      billNumber: billNo,
      account: voucher.oppositeAccount || JOURNAL_TRANSACTION_TYPE,
      particulars: `Journal ${billNo} · ${voucher.partyName}${narration ? ` · ${narration}` : ''}`,
      remarks: narration,
      debitAmount: partyCredit ? amount : 0,
      creditAmount: partyCredit ? 0 : amount
    });
  }

  for (const grey of greyPurchases) {
    const amount = postedBillRupee(grey.netAmount);
    if (amount <= 0) continue;
    rawEntries.push(companyRow({
      id: `grey-${grey.id}`,
      sourceType: 'grey_purchase',
      sourceId: grey.id,
      date: grey.billDate || grey.createdAt,
      voucherNumber: String(grey.srNo || '-'),
      billNumber: grey.billNo || String(grey.srNo || '-'),
      account: 'GREY PURCHASE',
      particulars: grey.quality ? String(grey.quality) : '',
      remarks: grey.remarks || '',
      debitAmount: 0,
      creditAmount: amount
    }, grey.partyName));
  }

  for (const ret of greyReturns) {
    const amount = postedBillRupee(ret.netAmount);
    if (amount <= 0) continue;
    rawEntries.push(companyRow({
      id: `grey-return-${ret.id}`,
      sourceType: 'grey_purchase_return',
      sourceId: ret.id,
      date: ret.returnDate || ret.createdAt,
      voucherNumber: String(ret.voucherNo || ret.challanNo || '-'),
      billNumber: ret.billNo || ret.refBillNo || String(ret.voucherNo || '-'),
      account: ret.saleAccount || 'GREY PURCHASE RETURN',
      particulars: ret.quality ? String(ret.quality) : '',
      remarks: ret.remarks || '',
      debitAmount: amount,
      creditAmount: 0
    }, ret.partyName || ret.greyPurchase?.partyName));
  }

  for (const receipt of millReceipts) {
    if (String(receipt.processType || '').toUpperCase() === 'RETURN') continue;
    if (millDuplicatesJobBill(receipt, companyJobCover)) continue;
    const tdsPercent = Number(receipt.tdsPercent) || 0;
    let tdsAmount = roundTdsRupee(receipt.tdsAmount || 0);
    if (tdsAmount <= 0 && tdsPercent > 0) {
      const base = roundMoney(receipt.tdsOnAmt || receipt.taxableAmount || receipt.jobAmount || 0);
      tdsAmount = roundTdsRupee(base * tdsPercent / 100);
    }
    const invoiceValue = postedBillRupee(
      receipt.invoiceValue || (Number(receipt.netAfterTds || 0) + tdsAmount) || 0
    );
    if (invoiceValue <= 0 && tdsAmount <= 0) continue;
    if (invoiceValue > 0) {
      rawEntries.push(companyRow({
        id: `mill-receipt-${receipt.id}`,
        sourceType: 'mill_receipt',
        sourceId: receipt.id,
        date: receipt.receiptDate || receipt.createdAt,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: receipt.billNo || String(receipt.voucherNo || '-'),
        account: 'JOB CHARGES',
        particulars: receipt.quality || receipt.lotNo || '',
        remarks: receipt.remarks || '',
        debitAmount: 0,
        creditAmount: invoiceValue
      }, receipt.millName));
    }
    if (tdsAmount > 0) {
      rawEntries.push(companyRow({
        id: `mill-receipt-tds-${receipt.id}`,
        sourceType: 'mill_receipt_tds',
        sourceId: receipt.id,
        date: receipt.receiptDate || receipt.createdAt,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: receipt.billNo || String(receipt.voucherNo || '-'),
        account: postingTdsAccount(receipt.entryType) || 'TDS PAYABLE A/C',
        particulars: `TDS ${roundMoney(tdsPercent)}%`,
        debitAmount: tdsAmount,
        creditAmount: 0
      }, receipt.millName));
    }
  }

  for (const receipt of workReceipts) {
    const tdsPercent = Number(receipt.tdsPercent) || 0;
    const tdsAmount = workReceiptTds(receipt);
    const invoiceValue = postedBillRupee(
      receipt.invoiceValue || (Number(receipt.netAfterTds || 0) + tdsAmount) || receipt.taxableAmount || 0
    );
    if (invoiceValue <= 0 && tdsAmount <= 0) continue;
    if (invoiceValue > 0) {
      rawEntries.push(companyRow({
        id: `work-receipt-${receipt.id}`,
        sourceType: 'work_receipt',
        sourceId: receipt.id,
        date: receipt.receiptDate || receipt.createdAt,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: receipt.billNo || receipt.challanNo || String(receipt.voucherNo || '-'),
        account: workChargeAccount(receipt.transactionType),
        particulars: receipt.workType || '',
        remarks: receipt.remarks || '',
        debitAmount: 0,
        creditAmount: invoiceValue
      }, receipt.partyName));
    }
    if (tdsAmount > 0) {
      rawEntries.push(companyRow({
        id: `work-receipt-tds-${receipt.id}`,
        sourceType: 'work_receipt_tds',
        sourceId: receipt.id,
        date: receipt.receiptDate || receipt.createdAt,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: receipt.billNo || receipt.challanNo || String(receipt.voucherNo || '-'),
        account: postingTdsAccount(receipt.transactionType) || 'TDS PAYABLE A/C',
        particulars: `TDS ${roundMoney(tdsPercent)}%`,
        debitAmount: tdsAmount,
        creditAmount: 0
      }, receipt.partyName));
    }
  }

  for (const entry of bankEntries) {
    if (isUnadjustedCopy(entry) || unadjCopiesJournal(entry, journals)) continue;
    const row = bankEntryLedgerRow(entry, settlementByUnadjId);
    if ((row.debitAmount || 0) + (row.creditAmount || 0) <= 0) continue;
    rawEntries.push(companyRow(row, entry.partyName));
  }

  const from = toDayStart(fromDate);
  const to = toDayEnd(toDate);
  let openingDebit = 0;
  let openingCredit = 0;
  if (from) {
    for (const row of rawEntries) {
      const d = new Date(row.date);
      if (d < from) {
        openingDebit = roundMoney(openingDebit + (row.debitAmount || 0));
        openingCredit = roundMoney(openingCredit + (row.creditAmount || 0));
      }
    }
  }
  const filtered = rawEntries.filter(row => {
    const d = new Date(row.date);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });

  return finalizeLedgerRows(
    filtered,
    'company',
    company.partyName,
    {
      supplierId: null,
      customerId: null,
      fromDate: fromDate || null,
      toDate: toDate || null
    },
    { debit: openingDebit, credit: openingCredit }
  );
}

export async function buildCustomerLedger(prisma, userId, partyName, options = {}) {
  const scope = options.exactName ? String(partyName || '').trim() : '';
  const [orders, invoices, bankEntries, notes] = await Promise.all([
    prisma.order.findMany({
      where: {
        userId,
        status: 'completed',
        AND: [
          { OR: [{ transactionType: null }, { transactionType: { not: 'SALES ORDERS' } }] },
          ...(scope ? [{
            OR: [
              { buyerName: { equals: scope, mode: 'insensitive' } },
              { customer: { is: { organizationName: { equals: scope, mode: 'insensitive' } } } }
            ]
          }] : [])
        ]
      },
      include: { customer: true },
      orderBy: [{ orderDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.salesInvoice.findMany({
      where: scope
        ? { userId, customer: { is: { organizationName: { equals: scope, mode: 'insensitive' } } } }
        : { userId },
      include: { customer: true, order: { select: { id: true, buyerName: true, typeBillNumber: true, transactionType: true } } },
      orderBy: [{ invoiceDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.bankEntry.findMany({
      where: {
        userId,
        partyType: 'customer',
        ...(scope ? { partyName: { equals: scope, mode: 'insensitive' } } : {})
      },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.creditDebitNote.findMany({
      where: {
        userId,
        noteSide: 'sales',
        status: { not: 'cancelled' },
        ...(scope ? { partyName: { equals: scope, mode: 'insensitive' } } : {})
      },
      orderBy: [{ noteDate: 'asc' }, { createdAt: 'asc' }]
    })
  ]);

  const invoicedOrderIds = new Set(invoices.map(inv => inv.orderId));
  const paidByBill = paidInfoByBillId(bankEntries);
  const rawEntries = [];

  for (const order of orders) {
    if (!matchesPartyName(order, partyName)) continue;
    if (invoicedOrderIds.has(order.id)) continue;
    const posted = resolvePostedSaleAmount(order);
    if (posted.amount <= 0) continue;
    const billNo = empireVoucherLabel(order.typeBillNumber) || order.orderNumber || order.invoiceNumber || order.id.slice(-6);
    const goodsReturn = isSalesGoodsReturn(order.transactionType);
    const disc = resolveDiscountJournal(order.transactionType, posted.discount);
    const mainAmount = posted.amount;
    const paidInfo = paidByBill.get(order.id);
    const settled = roundMoney((paidInfo?.amount || 0) + (disc?.amount || 0));
    const paidOn = paidInfo && coversRoundedBill(mainAmount, settled) ? formatPaidOnRemark(paidInfo.date) : '';
    rawEntries.push({
      id: `order-${order.id}`,
      sourceType: 'order',
      sourceId: order.id,
      date: order.orderDate || order.createdAt,
      voucherNumber: order.orderNumber || String(order.invoiceNumber || '-'),
      billNumber: billNo,
      account: order.transactionType || 'SALES',
      particulars: paidOn || (goodsReturn ? `Sales goods return #${billNo}` : `Sales bill / order #${billNo}`),
      remarks: paidOn,
      debitAmount: goodsReturn ? 0 : mainAmount,
      creditAmount: goodsReturn ? mainAmount : 0
    });
    if (disc) {
      rawEntries.push({
        id: `order-discount-${order.id}`,
        sourceType: 'order_discount',
        sourceId: order.id,
        date: order.orderDate || order.createdAt,
        voucherNumber: order.orderNumber || String(order.invoiceNumber || '-'),
        billNumber: billNo,
        account: disc.account,
        particulars: `Discount on ${goodsReturn ? 'return' : 'bill'} #${billNo}`,
        debitAmount: goodsReturn ? disc.amount : 0,
        creditAmount: goodsReturn ? 0 : disc.amount
      });
    }
  }

  for (const invoice of invoices) {
    const buyerSnapshot = invoice.buyerSnapshot && typeof invoice.buyerSnapshot === 'object' ? invoice.buyerSnapshot : {};
    const customerName = invoice.customer?.organizationName || buyerSnapshot.name || '';
    if (!matchesPartyName({ buyerName: customerName, customer: invoice.customer }, partyName)) continue;
    const exact = roundMoney(invoice.grandTotal);
    if (exact <= 0) continue;
    const disc = resolveDiscountJournal(invoice.order?.transactionType, invoice.discountAmount);
    const mainAmount = postedBillRupee(disc ? roundMoney(exact + disc.amount) : exact);
    const paidInfo = paidByBill.get(invoice.id) || (invoice.orderId ? paidByBill.get(invoice.orderId) : null);
    const paidOn = paidInfo && coversRoundedBill(mainAmount, paidInfo.amount) ? formatPaidOnRemark(paidInfo.date) : '';
    rawEntries.push({
      id: `invoice-${invoice.id}`,
      sourceType: 'sales_invoice',
      sourceId: invoice.id,
      date: invoice.invoiceDate,
      voucherNumber: invoice.order?.orderNumber || invoice.invoiceNumber,
      billNumber: invoice.invoiceNumber,
      account: invoice.order?.transactionType || 'SALES INVOICE',
      particulars: paidOn || `Sales invoice #${invoice.invoiceNumber}`,
      remarks: paidOn,
      debitAmount: mainAmount,
      creditAmount: 0
    });
    if (disc) {
      rawEntries.push({
        id: `invoice-discount-${invoice.id}`,
        sourceType: 'sales_invoice_discount',
        sourceId: invoice.id,
        date: invoice.invoiceDate,
        voucherNumber: invoice.order?.orderNumber || invoice.invoiceNumber,
        billNumber: invoice.invoiceNumber,
        account: disc.account,
        particulars: `Discount on invoice #${invoice.invoiceNumber}`,
        debitAmount: 0,
        creditAmount: disc.amount
      });
    }
  }

  for (const note of notes) {
    if (!matchesNoteParty(note, partyName, 'customer')) continue;
    const amount = postedNoteAmount(note);
    if (amount <= 0) continue;
    const isCredit = note.noteKind === 'credit';
    rawEntries.push({
      id: `note-${note.id}`,
      sourceType: 'credit_debit_note',
      sourceId: note.id,
      date: note.noteDate,
      voucherNumber: noteLedgerVoucher(note),
      billNumber: note.noteNumber || String(note.voucherNumber || '-'),
      account: noteLedgerAccount(note),
      remarks: note.remarks || undefined,
      particulars: `${note.noteKind === 'credit' ? 'Credit' : 'Debit'} note #${note.noteNumber || note.voucherNumber}${note.adjustBillNumber ? ` · Bill ${note.adjustBillNumber}` : ''}`,
      debitAmount: isCredit ? 0 : amount,
      creditAmount: isCredit ? amount : 0
    });
  }

  const customerJournals = await prisma.journalVoucher.findMany({
    where: {
      userId,
      status: { not: 'cancelled' },
      ...(scope ? {
        OR: [
          { partyName: { equals: scope, mode: 'insensitive' } },
          { oppositeAccount: { equals: scope, mode: 'insensitive' } }
        ]
      } : {})
    },
    orderBy: [{ voucherDate: 'asc' }, { createdAt: 'asc' }]
  });
  pushJournalLedgerRows(rawEntries, customerJournals, { partyName, paidByBill });

  const settlementByUnadjId = unadjSettlementInfo(bankEntries);
  const partyReceipts = [];
  for (const entry of bankEntries) {
    if (!matchesPartyName({ buyerName: entry.partyName, customer: null }, partyName)) continue;
    if (isUnadjustedCopy(entry) || unadjCopiesJournal(entry, customerJournals)) continue;
    const row = bankEntryLedgerRow(entry, settlementByUnadjId);
    if ((row.debitAmount || 0) + (row.creditAmount || 0) <= 0) continue;
    rawEntries.push(row);
    partyReceipts.push(entry);
  }
  pushUncoveredReceiptDiscounts(rawEntries, partyReceipts);

  rawEntries.sort(sortByDate);
  const partitioned = partitionLedgerRows(rawEntries);
  const openingRunning = roundMoney(partitioned.openingDebit - partitioned.openingCredit);
  const ledger = withRunningBalance(partitioned.rows, 'customer', openingRunning);
  const runningBalance = ledger.length ? ledger[ledger.length - 1].runningBalance : openingRunning;
  const balanceType = ledger.length ? ledger[ledger.length - 1].balanceType : (openingRunning >= 0 ? 'DR' : 'CR');

  return {
    partyType: 'customer',
    partyName,
    ledger,
    sourceRows: rawEntries,
    openingDebit: partitioned.openingDebit,
    openingCredit: partitioned.openingCredit,
    runningBalance,
    balanceType,
    totalDebit: roundMoney(ledger.reduce((sum, row) => sum + row.debitAmount, 0)),
    totalCredit: roundMoney(ledger.reduce((sum, row) => sum + row.creditAmount, 0))
  };
}

export async function buildSupplierLedger(prisma, userId, supplierId, options = {}) {
  const supplier = await prisma.supplier.findFirst({
    where: { id: supplierId, userId },
    include: {
      purchaseBills: {
        where: { status: { not: 'cancelled' } },
        orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
      }
    }
  });

  if (!supplier) return null;
  const scope = options.exactName ? String(supplier.name || '').trim() : '';

  const [bankEntries, notes] = await Promise.all([
    prisma.bankEntry.findMany({
      where: {
        userId,
        partyType: 'supplier',
        ...(scope ? { partyName: { equals: scope, mode: 'insensitive' } } : {})
      },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.creditDebitNote.findMany({
      where: {
        userId,
        noteSide: { in: ['purchase', 'tds'] },
        status: { not: 'cancelled' },
        ...(scope ? { partyName: { equals: scope, mode: 'insensitive' } } : {})
      },
      orderBy: [{ noteDate: 'asc' }, { createdAt: 'asc' }]
    })
  ]);

  const paidByBill = paidInfoByBillId(bankEntries);
  const rawEntries = [];

  for (const bill of supplier.purchaseBills) {
    if (isSalesChallanVoucher(bill.transactionType)) continue;
    if (pushCommissionBillRows(rawEntries, bill, paidByBill, supplier.name)) continue;
    const amount = postedPurchaseAmount(bill);
    if (amount <= 0) continue;
    const purchaseReturn = isPurchaseReturn(bill.transactionType);
    const paidInfo = paidByBill.get(bill.id);
    const paidOn = !purchaseReturn && paidInfo && coversRoundedBill(amount, paidInfo.amount)
      ? formatPaidOnRemark(paidInfo.date)
      : '';
    rawEntries.push({
      id: `bill-${bill.id}`,
      sourceType: 'purchase_bill',
      sourceId: bill.id,
      date: bill.billDate || bill.createdAt,
      voucherNumber: bill.voucherNumber || '-',
      billNumber: bill.billNumber || String(bill.typeBillNumber || '-'),
      account: bill.purchaseAccount || bill.transactionType || 'FINISH PURCHASE',
      particulars: paidOn || (purchaseReturn
        ? `Purchase return #${bill.billNumber || bill.typeBillNumber || '-'}`
        : isExpensePurchaseType(bill.transactionType)
          ? `Expense ${bill.transactionType || ''} #${bill.billNumber || bill.typeBillNumber || '-'}${bill.purchaseAccount ? ` · ${bill.purchaseAccount}` : ''}`
          : `Purchase bill #${bill.billNumber || bill.typeBillNumber || '-'}`),
      remarks: paidOn,
      debitAmount: purchaseReturn ? amount : 0,
      creditAmount: purchaseReturn ? 0 : amount,
      lineCount: Array.isArray(bill.lineItems) ? bill.lineItems.length : 0
    });
  }

  const greyPurchases = await prisma.greyPurchase.findMany({
    where: {
      userId,
      status: { not: 'cancelled' },
      OR: [
        { supplierId: supplier.id },
        { partyName: supplier.name }
      ]
    },
    orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }]
  });

  for (const grey of greyPurchases) {
    const amount = postedBillRupee(grey.netAmount);
    if (amount <= 0) continue;
    const disc = resolveDiscountJournal('GREY PURCHASE', grey.discountAmount);
    const mainAmount = disc ? roundMoney(amount + disc.amount) : amount;
    rawEntries.push({
      id: `grey-${grey.id}`,
      sourceType: 'grey_purchase',
      sourceId: grey.id,
      date: grey.billDate || grey.createdAt,
      voucherNumber: String(grey.srNo || '-'),
      billNumber: grey.billNo || String(grey.srNo || '-'),
      account: 'GREY PURCHASE',
      particulars: grey.quality ? String(grey.quality) : '',
      remarks: grey.remarks || '',
      debitAmount: 0,
      creditAmount: mainAmount
    });
    if (disc) {
      rawEntries.push({
        id: `grey-discount-${grey.id}`,
        sourceType: 'grey_purchase_discount',
        sourceId: grey.id,
        date: grey.billDate || grey.createdAt,
        voucherNumber: String(grey.srNo || '-'),
        billNumber: grey.billNo || String(grey.srNo || '-'),
        account: disc.account,
        particulars: `Discount on grey purchase #${grey.srNo || '-'}`,
        remarks: '',
        debitAmount: disc.amount,
        creditAmount: 0
      });
    }
  }

  const greyReturns = await prisma.greyPurchaseReturn.findMany({
    where: {
      userId,
      status: { not: 'cancelled' },
      OR: [
        { partyName: supplier.name },
        { greyPurchase: { supplierId: supplier.id } },
        { greyPurchase: { partyName: supplier.name } }
      ]
    },
    include: {
      greyPurchase: { select: { srNo: true, billNo: true, partyName: true, supplierId: true } }
    },
    orderBy: [{ returnDate: 'asc' }, { createdAt: 'asc' }]
  });

  for (const ret of greyReturns) {
    const linkedToSupplier = ret.greyPurchase?.supplierId === supplier.id
      || matchesSupplierName(supplier.name, ret.partyName)
      || matchesSupplierName(supplier.name, ret.greyPurchase?.partyName);
    if (!linkedToSupplier) continue;

    const amount = postedBillRupee(ret.netAmount);
    if (amount <= 0) continue;
    const adjustBill = ret.adjustBillNo || ret.refBillNo || ret.greyPurchase?.billNo;
    const disc = resolveDiscountJournal('GREY PURCHASE RETURN', ret.discountAmount);
    const mainAmount = disc ? roundMoney(amount + disc.amount) : amount;
    rawEntries.push({
      id: `grey-return-${ret.id}`,
      sourceType: 'grey_purchase_return',
      sourceId: ret.id,
      date: ret.returnDate || ret.createdAt,
      voucherNumber: String(ret.voucherNo || ret.challanNo || '-'),
      billNumber: ret.billNo || ret.refBillNo || String(ret.voucherNo || '-'),
      account: ret.saleAccount || 'GREY PURCHASE RETURN',
      particulars: ret.quality ? String(ret.quality) : '',
      remarks: adjustBill
        ? `ADJUSTED AGAINST BILL NO. ${adjustBill}`
        : (ret.remarks || ''),
      debitAmount: mainAmount,
      creditAmount: 0
    });
    if (disc) {
      rawEntries.push({
        id: `grey-return-discount-${ret.id}`,
        sourceType: 'grey_purchase_return_discount',
        sourceId: ret.id,
        date: ret.returnDate || ret.createdAt,
        voucherNumber: String(ret.voucherNo || ret.challanNo || '-'),
        billNumber: ret.billNo || ret.refBillNo || String(ret.voucherNo || '-'),
        account: disc.account,
        particulars: `Discount on grey return #${ret.voucherNo || '-'}`,
        remarks: '',
        debitAmount: 0,
        creditAmount: disc.amount
      });
    }
  }

  const millReceipts = await prisma.millReceipt.findMany({
    where: {
      userId,
      status: { not: 'cancelled' },
      ...(scope ? { millName: { equals: scope, mode: 'insensitive' } } : {})
    },
    orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }]
  });
  const supplierJobCover = jobBillCoverSet(await prisma.workReceipt.findMany({
    where: {
      userId,
      status: { not: 'cancelled' },
      ...(scope ? { partyName: { equals: scope, mode: 'insensitive' } } : {})
    },
    select: { partyName: true, voucherNo: true, receiptDate: true, createdAt: true }
  }));
  const supplierBillTds = billTdsBag();

  for (const receipt of millReceipts) {
    if (!matchesSupplierName(supplier.name, receipt.millName)) continue;
    // RETURN / reprocess: mill sent grey back unfinished — no ledger posting
    if (String(receipt.processType || '').toUpperCase() === 'RETURN') continue;
    if (millDuplicatesJobBill(receipt, supplierJobCover)) continue;
    const tdsPercent = Number(receipt.tdsPercent) || 0;
    let tdsAmount = roundTdsRupee(receipt.tdsAmount || 0);
    // Repair older rows saved with TDS % but tdsOnAmt/tdsAmount stuck at 0
    if (tdsAmount <= 0 && tdsPercent > 0) {
      const base = roundMoney(receipt.tdsOnAmt || receipt.taxableAmount || receipt.jobAmount || 0);
      tdsAmount = roundTdsRupee(base * tdsPercent / 100);
    }
    const invoiceValue = postedBillRupee(
      receipt.invoiceValue
      || (Number(receipt.netAfterTds || 0) + tdsAmount)
      || 0
    );
    if (invoiceValue <= 0 && tdsAmount <= 0) continue;

    // The 3% (or whatever is on the bill) is already inside the invoice. Empire does not journal it.
    if (invoiceValue > 0) {
      rawEntries.push({
        id: `mill-receipt-${receipt.id}`,
        sourceType: 'mill_receipt',
        sourceId: receipt.id,
        date: receipt.receiptDate || receipt.createdAt,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: receipt.billNo || String(receipt.voucherNo || '-'),
        account: 'JOB CHARGES',
        particulars: receipt.quality || receipt.lotNo || '',
        remarks: receipt.remarks || '',
        debitAmount: 0,
        creditAmount: invoiceValue
      });
    }

    // Legacy image-031: TDS PAYABLE A/C as debit reducing mill payable
    if (tdsAmount > 0) {
      supplierBillTds.add(receipt.millName, receipt.receiptDate || receipt.createdAt, tdsAmount);
      rawEntries.push({
        id: `mill-receipt-tds-${receipt.id}`,
        sourceType: 'mill_receipt_tds',
        sourceId: receipt.id,
        date: receipt.receiptDate || receipt.createdAt,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: receipt.billNo || String(receipt.voucherNo || '-'),
        account: postingTdsAccount(receipt.entryType) || 'TDS PAYABLE A/C',
        particulars: `TDS ${roundMoney(tdsPercent)}%`,
        remarks: '',
        debitAmount: tdsAmount,
        creditAmount: 0
      });
    }
  }

  const workReceipts = await prisma.workReceipt.findMany({
    where: {
      userId,
      status: { not: 'cancelled' },
      ...(scope ? { partyName: { equals: scope, mode: 'insensitive' } } : {})
    },
    orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }]
  });

  for (const receipt of workReceipts) {
    if (!matchesSupplierName(supplier.name, receipt.partyName)) continue;
    const tdsPercent = Number(receipt.tdsPercent) || 0;
    const taxable = roundMoney(receipt.taxableAmount || receipt.grossAmount || 0);
    const tdsAmount = workReceiptTds(receipt);
    const invoiceValue = postedBillRupee(
      receipt.invoiceValue
      || (Number(receipt.netAfterTds || 0) + tdsAmount)
      || receipt.taxableAmount
      || 0
    );
    if (invoiceValue <= 0 && tdsAmount <= 0) continue;

    if (invoiceValue > 0) {
      rawEntries.push({
        id: `work-receipt-${receipt.id}`,
        sourceType: 'work_receipt',
        sourceId: receipt.id,
        date: receipt.receiptDate || receipt.createdAt,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: receipt.billNo || receipt.challanNo || String(receipt.voucherNo || '-'),
        account: workChargeAccount(receipt.transactionType),
        particulars: receipt.workType || '',
        remarks: receipt.remarks || '',
        debitAmount: 0,
        creditAmount: invoiceValue
      });
    }

    if (tdsAmount > 0) {
      supplierBillTds.add(receipt.partyName, receipt.receiptDate || receipt.createdAt, tdsAmount);
      rawEntries.push({
        id: `work-receipt-tds-${receipt.id}`,
        sourceType: 'work_receipt_tds',
        sourceId: receipt.id,
        date: receipt.receiptDate || receipt.createdAt,
        voucherNumber: String(receipt.voucherNo || '-'),
        billNumber: receipt.billNo || receipt.challanNo || String(receipt.voucherNo || '-'),
        account: postingTdsAccount(receipt.transactionType) || 'TDS PAYABLE A/C',
        particulars: `TDS ${roundMoney(tdsPercent)}%`,
        remarks: `TDS ${roundMoney(tdsPercent)}% on ${taxable.toFixed(2)}`,
        debitAmount: tdsAmount,
        creditAmount: 0
      });
    }
  }

  for (const note of notes) {
    if (!matchesNoteParty(note, supplier.name, 'supplier')) continue;
    const amount = postedNoteAmount(note);
    if (amount <= 0) continue;
    const isCredit = note.noteKind === 'credit';
    rawEntries.push({
      id: `note-${note.id}`,
      sourceType: 'credit_debit_note',
      sourceId: note.id,
      date: note.noteDate,
      voucherNumber: noteLedgerVoucher(note),
      billNumber: note.noteNumber || String(note.voucherNumber || '-'),
      account: noteLedgerAccount(note),
      remarks: note.remarks || undefined,
      particulars: `${note.noteKind === 'credit' ? 'Credit' : 'Debit'} note #${note.noteNumber || note.voucherNumber}${note.adjustBillNumber ? ` · Bill ${note.adjustBillNumber}` : ''}`,
      debitAmount: isCredit ? 0 : amount,
      creditAmount: isCredit ? amount : 0
    });
  }

  const supplierJournals = await prisma.journalVoucher.findMany({
    where: {
      userId,
      status: { not: 'cancelled' },
      ...(scope ? {
        OR: [
          { partyName: { equals: scope, mode: 'insensitive' } },
          { oppositeAccount: { equals: scope, mode: 'insensitive' } }
        ]
      } : {})
    },
    orderBy: [{ voucherDate: 'asc' }, { createdAt: 'asc' }]
  });
  pushJournalLedgerRows(
    rawEntries,
    supplierJournals.filter(voucher => !(
      isImportedTdsJournal(voucher)
      && supplierBillTds.take(voucher.partyName, voucher.voucherDate || voucher.createdAt, voucher.amount)
    )),
    { partyName: supplier.name, paidByBill }
  );

  const settlementByUnadjId = unadjSettlementInfo(bankEntries);
  for (const entry of bankEntries) {
    if (!matchesSupplierName(entry.partyName, supplier.name)) continue;
    if (isUnadjustedCopy(entry) || unadjCopiesJournal(entry, supplierJournals)) continue;
    const row = bankEntryLedgerRow(entry, settlementByUnadjId);
    if ((row.debitAmount || 0) + (row.creditAmount || 0) <= 0) continue;
    // Supplier party ledger: payment debits the party (clears CR), receipt credits.
    rawEntries.push(row);
  }

  rawEntries.sort(sortByDate);
  const partitioned = partitionLedgerRows(rawEntries);
  const openingRunning = roundMoney(partitioned.openingCredit - partitioned.openingDebit);
  const ledger = withRunningBalance(partitioned.rows, 'supplier', openingRunning);
  const runningBalance = ledger.length ? ledger[ledger.length - 1].runningBalance : openingRunning;
  const balanceType = ledger.length ? ledger[ledger.length - 1].balanceType : (openingRunning >= 0 ? 'CR' : 'DR');

  return {
    partyType: 'supplier',
    partyName: supplier.name,
    supplierId: supplier.id,
    supplier,
    ledger,
    sourceRows: rawEntries,
    openingDebit: partitioned.openingDebit,
    openingCredit: partitioned.openingCredit,
    runningBalance,
    balanceType,
    totalDebit: roundMoney(ledger.reduce((sum, row) => sum + row.debitAmount, 0)),
    totalCredit: roundMoney(ledger.reduce((sum, row) => sum + row.creditAmount, 0))
  };
}

const VALID_SOURCE_TYPES = new Set([
  'order',
  'order_discount',
  'sales_invoice',
  'sales_invoice_discount',
  'purchase_bill',
  'purchase_bill_discount',
  'bank_entry',
  'credit_debit_note',
  'journal_voucher',
  'grey_purchase',
  'grey_purchase_discount',
  'grey_purchase_return',
  'grey_purchase_return_discount',
  'mill_receipt',
  'mill_receipt_tds',
  'mill_receipt_discount',
  'work_receipt',
  'work_receipt_tds',
  'work_receipt_discount'
]);

function buildDetailFields(items) {
  return items.filter(item => item && item.value !== undefined && item.value !== null && item.value !== '');
}

function toIsoDate(value) {
  if (!value) return '';
  return new Date(value).toISOString();
}

async function resolveBillNumbers(prisma, userId, allocations) {
  const orderIds = allocations.filter(item => item.billType === 'order').map(item => item.billId);
  const purchaseIds = allocations.filter(item => item.billType === 'purchase_bill').map(item => item.billId);
  const noteIds = allocations.filter(item => item.billType === 'credit_debit_note').map(item => item.billId);
  const journalIds = allocations.filter(item => item.billType === 'journal_voucher').map(item => item.billId);

  const [orders, bills, notes, journals] = await Promise.all([
    orderIds.length
      ? prisma.order.findMany({
        where: { userId, id: { in: orderIds } },
        select: { id: true, typeBillNumber: true, orderNumber: true, invoiceNumber: true }
      })
      : [],
    purchaseIds.length
      ? prisma.purchaseBill.findMany({
        where: { userId, id: { in: purchaseIds } },
        select: { id: true, typeBillNumber: true, billNumber: true, voucherNumber: true }
      })
      : [],
    noteIds.length
      ? prisma.creditDebitNote.findMany({
        where: { userId, id: { in: noteIds } },
        select: { id: true, noteNumber: true, voucherNumber: true }
      })
      : [],
    journalIds.length
      ? prisma.journalVoucher.findMany({
        where: { userId, id: { in: journalIds } },
        select: { id: true, voucherNumber: true, typeBillNumber: true }
      })
      : []
  ]);

  const orderMap = new Map(orders.map(order => [
    order.id,
    empireVoucherLabel(order.typeBillNumber)
      || order.orderNumber || String(order.invoiceNumber || order.id.slice(-6))
  ]));
  const billMap = new Map(bills.map(bill => [
    bill.id,
    bill.typeBillNumber != null
      ? String(bill.typeBillNumber)
      : (bill.billNumber || bill.voucherNumber || bill.id.slice(-6))
  ]));
  const noteMap = new Map(notes.map(note => [
    note.id,
    note.noteNumber || String(note.voucherNumber || note.id.slice(-6))
  ]));
  const journalMap = new Map(journals.map(voucher => [
    voucher.id,
    voucher.voucherNumber || formatSeriesBillNumber(JOURNAL_TRANSACTION_TYPE, voucher.typeBillNumber) || String(voucher.typeBillNumber || voucher.id.slice(-6))
  ]));

  return allocations.map(allocation => {
    const billNumber = allocation.billType === 'order'
      ? orderMap.get(allocation.billId)
      : allocation.billType === 'purchase_bill'
        ? billMap.get(allocation.billId)
        : allocation.billType === 'credit_debit_note'
          ? noteMap.get(allocation.billId)
          : allocation.billType === 'journal_voucher'
            ? journalMap.get(allocation.billId)
            : allocation.billNumber || allocation.billId?.slice(-6);
    return {
      billType: allocation.billType || '-',
      billNumber: billNumber || allocation.billId?.slice(-6) || '-',
      adjustAmount: roundMoney(allocation.adjustAmount)
    };
  });
}

export async function getLedgerEntryDetail(prisma, userId, sourceType, sourceId) {
  if (!VALID_SOURCE_TYPES.has(sourceType)) return null;

  if (sourceType === 'order' || sourceType === 'order_discount') {
    const order = await prisma.order.findFirst({
      where: { id: sourceId, userId },
      include: { customer: true, design: true }
    });
    if (!order) return null;

    const lines = normalizeOrderLines(order.orderLines);
    const posted = resolvePostedSaleAmount(order);
    const grandTotal = posted.amount;
    const discountAmount = posted.discount;
    const billNo = empireVoucherLabel(order.typeBillNumber)
      || order.orderNumber || order.invoiceNumber || order.id.slice(-6);

    const goodsReturn = isSalesGoodsReturn(order.transactionType);
    const isDiscountLine = sourceType === 'order_discount';
    return {
      title: isDiscountLine
        ? `Discount on ${goodsReturn ? 'Sales Return' : 'Sales Bill'} #${billNo}`
        : goodsReturn ? `Sales Goods Return #${billNo}` : `Sales Bill #${billNo}`,
      subtitle: getOrderPartyName(order),
      sourceType,
      sourceId,
      canEdit: order.manualType === 'erp_sales',
      editPath: order.manualType === 'erp_sales' ? `/erp/sales?edit=${order.id}&kind=bill` : undefined,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(order.orderDate || order.createdAt) },
        { label: 'Order No.', value: order.orderNumber || '-' },
        { label: 'Invoice No.', value: order.invoiceNumber != null ? String(order.invoiceNumber) : '' },
        { label: 'Status', value: order.status },
        { label: 'Transaction Type', value: order.transactionType },
        { label: 'Agent', value: order.agentName },
        { label: 'Transport', value: order.transportName },
        { label: 'Discount %', value: order.discountRate != null ? String(order.discountRate) : '' },
        { label: 'Disc Amt', value: discountAmount, isMoney: true },
        { label: 'Disc A/C', value: postingDiscountAccount(order.transactionType) },
        { label: 'Shipping', value: order.shippingCharge, isMoney: true },
        { label: 'Grand Total', value: grandTotal, isMoney: true },
        { label: 'Remarks', value: order.remarks }
      ]),
      lineColumns: [
        { key: 'description', label: 'Item' },
        { key: 'quantity', label: 'Qty', align: 'right' },
        { key: 'rate', label: 'Rate', align: 'right', isMoney: true },
        { key: 'amount', label: 'Amount', align: 'right', isMoney: true }
      ],
      lineItems: lines.map(line => {
        const qty = Number(line.pcs ?? line.quantity) || 0;
        const rate = Number(line.rate ?? line.retailPrice ?? line.basePrice) || 0;
        const amount = Number(line.amount) || roundMoney(rate * qty);
        return {
          description: line.itemName || line.description || line.designName || line.screenName || line.title || 'Item',
          quantity: qty,
          rate: roundMoney(rate),
          amount: roundMoney(amount)
        };
      })
    };
  }

  if (sourceType === 'sales_invoice' || sourceType === 'sales_invoice_discount') {
    const invoice = await prisma.salesInvoice.findFirst({
      where: { id: sourceId, userId },
      include: { customer: true, order: { select: { orderNumber: true, transactionType: true } } }
    });
    if (!invoice) return null;

    const buyerSnapshot = invoice.buyerSnapshot && typeof invoice.buyerSnapshot === 'object'
      ? invoice.buyerSnapshot
      : {};
    const lineItems = Array.isArray(invoice.lineItems) ? invoice.lineItems : [];
    const isDiscountLine = sourceType === 'sales_invoice_discount';

    return {
      title: isDiscountLine
        ? `Discount on Sales Invoice #${invoice.invoiceNumber}`
        : `Sales Invoice #${invoice.invoiceNumber}`,
      subtitle: invoice.customer?.organizationName || buyerSnapshot.name || '',
      sourceType,
      sourceId,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(invoice.invoiceDate) },
        { label: 'Order No.', value: invoice.order?.orderNumber || '-' },
        { label: 'Status', value: invoice.status },
        { label: 'Place of Supply', value: invoice.placeOfSupply },
        { label: 'Taxable', value: invoice.taxableAmount, isMoney: true },
        { label: 'Discount', value: invoice.discountAmount, isMoney: true },
        { label: 'Disc A/C', value: postingDiscountAccount(invoice.order?.transactionType) },
        { label: 'CGST', value: invoice.cgstAmount, isMoney: true },
        { label: 'SGST', value: invoice.sgstAmount, isMoney: true },
        { label: 'IGST', value: invoice.igstAmount, isMoney: true },
        { label: 'Grand Total', value: invoice.grandTotal, isMoney: true },
        { label: 'Paid', value: invoice.amountPaid, isMoney: true },
        { label: 'Due', value: invoice.amountDue, isMoney: true },
        { label: 'Notes', value: invoice.notes }
      ]),
      lineColumns: [
        { key: 'description', label: 'Item' },
        { key: 'quantity', label: 'Qty', align: 'right' },
        { key: 'rate', label: 'Rate', align: 'right', isMoney: true },
        { key: 'taxableAmount', label: 'Taxable', align: 'right', isMoney: true }
      ],
      lineItems: lineItems.map(line => ({
        description: line.description || line.designName || line.designCode || 'Item',
        quantity: line.quantity,
        rate: roundMoney(line.rate),
        taxableAmount: roundMoney(line.taxableAmount ?? line.grossAmount ?? 0)
      }))
    };
  }

  if (sourceType === 'purchase_bill' || sourceType === 'purchase_bill_discount' || sourceType === 'purchase_bill_tds') {
    const bill = await prisma.purchaseBill.findFirst({
      where: { id: sourceId, userId },
      include: { supplier: true }
    });
    if (!bill) return null;

    const billNo = bill.typeBillNumber != null
      ? String(bill.typeBillNumber)
      : (bill.billNumber || bill.voucherNumber || bill.id.slice(-6));
    const lineItems = Array.isArray(bill.lineItems) ? bill.lineItems : [];
    const isDiscountLine = sourceType === 'purchase_bill_discount';

    return {
      title: isDiscountLine
        ? `Discount on ${isPurchaseReturn(bill.transactionType) ? 'Purchase Return' : isExpensePurchaseType(bill.transactionType) ? 'Expense' : 'Purchase Bill'} #${billNo}`
        : isCommissionPurchase(bill.transactionType)
          ? `Commission #${billNo}`
          : isPurchaseReturn(bill.transactionType)
            ? `Purchase Return #${billNo}`
            : isExpensePurchaseType(bill.transactionType)
              ? `Expense #${billNo}`
              : `Purchase Bill #${billNo}`,
      subtitle: bill.supplier?.name || '',
      sourceType,
      sourceId,
      canEdit: true,
      editPath: isCommissionPurchase(bill.transactionType)
        ? commissionEditPath(bill.id)
        : isExpensePurchaseType(bill.transactionType)
          ? `/erp/expenses?edit=${bill.id}`
          : `/erp/purchase?edit=${bill.id}`,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(bill.billDate || bill.createdAt) },
        { label: 'Voucher', value: bill.voucherNumber },
        { label: 'Transaction Type', value: bill.transactionType },
        { label: 'Pur A/C', value: bill.purchaseAccount },
        { label: 'Broker', value: bill.agentName },
        { label: 'Station', value: bill.station },
        { label: 'Status', value: bill.status },
        { label: 'Taxable', value: bill.taxableAmount, isMoney: true },
        { label: 'Discount', value: bill.discountAmount, isMoney: true },
        { label: 'Disc A/C', value: postingDiscountAccount(bill.transactionType) },
        { label: 'CGST', value: bill.cgstAmount, isMoney: true },
        { label: 'SGST', value: bill.sgstAmount, isMoney: true },
        { label: 'IGST', value: bill.igstAmount, isMoney: true },
        { label: 'Grand Total', value: postedPurchaseAmount(bill), isMoney: true }
      ]),
      lineColumns: [
        { key: 'description', label: 'Item' },
        { key: 'hsnCode', label: 'HSN' },
        { key: 'quantity', label: 'Qty', align: 'right' },
        { key: 'cut', label: 'Cut', align: 'right' },
        { key: 'pcs', label: 'Pcs', align: 'right' },
        { key: 'unit', label: 'Unit' },
        { key: 'rate', label: 'Rate', align: 'right', isMoney: true },
        { key: 'amount', label: 'Amount', align: 'right', isMoney: true }
      ],
      lineItems: lineItems.map(line => ({
        description: line.description || 'Item',
        hsnCode: line.hsnCode || '-',
        quantity: line.quantity ?? '-',
        cut: line.cut ?? '-',
        pcs: line.pcs ?? '-',
        unit: line.unit || '-',
        rate: line.rate != null ? roundMoney(line.rate) : '-',
        amount: roundMoney(line.amount ?? 0)
      }))
    };
  }

  if (sourceType === 'mill_receipt' || sourceType === 'mill_receipt_tds' || sourceType === 'mill_receipt_discount') {
    const receipt = await prisma.millReceipt.findFirst({
      where: { id: sourceId, userId },
      include: { greyDispatch: true }
    });
    if (!receipt) return null;

    const takaDetails = Array.isArray(receipt.takaDetails) ? receipt.takaDetails : [];
    const isTdsLine = sourceType === 'mill_receipt_tds';
    const isDiscountLine = sourceType === 'mill_receipt_discount';
    const tdsPercent = Number(receipt.tdsPercent) || 0;
    let tdsOnAmt = roundMoney(receipt.tdsOnAmt || 0);
    let tdsAmount = roundTdsRupee(receipt.tdsAmount || 0);
    if (tdsPercent > 0 && (tdsOnAmt <= 0 || tdsAmount <= 0)) {
      if (tdsOnAmt <= 0) {
        tdsOnAmt = roundMoney(receipt.taxableAmount || receipt.jobAmount || 0);
      }
      if (tdsAmount <= 0) {
        tdsAmount = roundTdsRupee(tdsOnAmt * tdsPercent / 100);
      }
    }
    const invoiceValue = postedBillRupee(receipt.invoiceValue || 0);
    const netAfterTds = tdsAmount > 0
      ? roundMoney(invoiceValue - tdsAmount)
      : postedBillRupee(receipt.netAfterTds || invoiceValue);

    return {
      title: isTdsLine
        ? `TDS on Mill Receipt #${receipt.voucherNo ?? '-'}`
        : isDiscountLine
          ? `Discount on Mill Receipt #${receipt.voucherNo ?? '-'}`
          : `Mill Receipt #${receipt.voucherNo ?? '-'}`,
      subtitle: receipt.millName,
      sourceType,
      sourceId,
      canEdit: true,
      editPath: `/erp/mill-receipt?edit=${receipt.id}`,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(receipt.receiptDate) },
        { label: 'Lot No.', value: receipt.lotNo },
        { label: 'Desp. No.', value: receipt.despNo },
        { label: 'Bill No.', value: receipt.billNo },
        { label: 'Quality', value: receipt.quality },
        { label: 'Process', value: receipt.processType || 'FINISH' },
        { label: 'Rec. Taka', value: receipt.recTaka },
        { label: 'Grey Mts', value: receipt.greyMts, isMoney: true },
        { label: 'Rec. Mts', value: receipt.recMts, isMoney: true },
        { label: 'Short Mts', value: receipt.shortMts, isMoney: true },
        { label: 'Job Rate', value: receipt.jobRate, isMoney: true },
        { label: 'Job Amt', value: receipt.jobAmount, isMoney: true },
        { label: 'Disc Amt', value: receipt.discountAmount, isMoney: true },
        { label: 'Disc A/C', value: postingDiscountAccount(receipt.entryType) },
        { label: 'Taxable', value: receipt.taxableAmount, isMoney: true },
        { label: 'CGST', value: receipt.cgstAmount, isMoney: true },
        { label: 'SGST', value: receipt.sgstAmount, isMoney: true },
        { label: 'IGST', value: receipt.igstAmount, isMoney: true },
        { label: 'Invoice Value', value: invoiceValue, isMoney: true },
        { label: 'TDS On Amt', value: tdsOnAmt, isMoney: true },
        { label: 'TDS %', value: tdsPercent },
        { label: 'TDS A/C', value: postingTdsAccount(receipt.entryType) || 'TDS PAYABLE A/C' },
        { label: 'TDS Amt', value: tdsAmount, isMoney: true },
        { label: 'Net After TDS', value: netAfterTds, isMoney: true },
        { label: 'Remarks', value: receipt.remarks }
      ]),
      lineColumns: takaDetails.length
        ? [
          { key: 'srNo', label: 'Taka Sr.' },
          { key: 'greyMts', label: 'Grey Mts', align: 'right', isMoney: true },
          { key: 'recMts', label: 'Rec Mts', align: 'right', isMoney: true },
          { key: 'shortPct', label: 'Short %', align: 'right' }
        ]
        : undefined,
      lineItems: takaDetails.length
        ? takaDetails.map(row => ({
          srNo: row.srNo,
          greyMts: roundMoney(row.greyMts),
          recMts: roundMoney(row.recMts),
          shortPct: roundMoney(row.shortPct)
        }))
        : undefined
    };
  }

  if (sourceType === 'work_receipt' || sourceType === 'work_receipt_tds' || sourceType === 'work_receipt_discount') {
    const receipt = await prisma.workReceipt.findFirst({
      where: { id: sourceId, userId },
      include: { workDespatch: true }
    });
    if (!receipt) return null;
    const lineItems = Array.isArray(receipt.lineItems) ? receipt.lineItems : [];
    const isTdsLine = sourceType === 'work_receipt_tds';
    const isDiscountLine = sourceType === 'work_receipt_discount';
    const tdsPercent = Number(receipt.tdsPercent) || 0;
    const taxable = roundMoney(receipt.taxableAmount || receipt.grossAmount || 0);
    const tdsOnAmt = taxable;
    const tdsAmount = workReceiptTds(receipt);
    const invoiceValue = postedBillRupee(receipt.invoiceValue || 0);
    const netAfterTds = roundMoney(invoiceValue - tdsAmount);

    return {
      title: isTdsLine
        ? `TDS on Work Receipt #${receipt.voucherNo ?? '-'}`
        : isDiscountLine
          ? `Discount on Work Receipt #${receipt.voucherNo ?? '-'}`
          : `Work Receipt #${receipt.voucherNo ?? '-'}`,
      subtitle: receipt.partyName,
      sourceType,
      sourceId,
      canEdit: true,
      editPath: `/erp/work-receipt?edit=${receipt.id}`,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(receipt.receiptDate) },
        { label: 'Challan', value: receipt.challanNo },
        { label: 'Desp. Challan', value: receipt.workDespatch?.challanNo },
        { label: 'Work Type', value: receipt.workType },
        { label: 'Rec. Pcs', value: receipt.totalPcs },
        { label: 'Fresh', value: receipt.totalFresh },
        { label: 'Rec. Mts', value: receipt.totalMts, isMoney: true },
        { label: 'Gross', value: receipt.grossAmount, isMoney: true },
        { label: 'Disc Amt', value: receipt.discountAmount, isMoney: true },
        { label: 'Disc A/C', value: postingDiscountAccount(receipt.transactionType) },
        { label: 'Taxable', value: receipt.taxableAmount, isMoney: true },
        { label: 'CGST', value: receipt.cgstAmount, isMoney: true },
        { label: 'SGST', value: receipt.sgstAmount, isMoney: true },
        { label: 'IGST', value: receipt.igstAmount, isMoney: true },
        { label: 'Invoice Value', value: invoiceValue, isMoney: true },
        { label: 'TDS On Amt', value: tdsOnAmt, isMoney: true },
        { label: 'TDS %', value: tdsPercent },
        { label: 'TDS A/C', value: postingTdsAccount(receipt.transactionType) || 'TDS PAYABLE A/C' },
        { label: 'TDS Amt', value: tdsAmount, isMoney: true },
        { label: 'Net After TDS', value: netAfterTds, isMoney: true },
        { label: 'Remarks', value: receipt.remarks }
      ]),
      lineColumns: !isTdsLine && !isDiscountLine && lineItems.length
        ? [
          { key: 'itemName', label: 'Item' },
          { key: 'jobType', label: 'Job Type' },
          { key: 'pcs', label: 'Pcs', align: 'right' },
          { key: 'plain', label: 'Plain', align: 'right' },
          { key: 'sec', label: 'Sec', align: 'right' },
          { key: 'lost', label: 'Lost', align: 'right' },
          { key: 'lace', label: 'Lace', align: 'right' },
          { key: 'fresh', label: 'Fresh', align: 'right' },
          { key: 'rate', label: 'Rate', align: 'right', isMoney: true },
          { key: 'amount', label: 'Amount', align: 'right', isMoney: true }
        ]
        : undefined,
      lineItems: !isTdsLine && !isDiscountLine && lineItems.length
        ? lineItems.map(row => ({
          itemName: row.itemName,
          jobType: row.jobType,
          pcs: roundMoney(row.pcs),
          plain: roundMoney(row.plain),
          sec: roundMoney(row.sec),
          lost: roundMoney(row.lost),
          lace: roundMoney(row.lace),
          fresh: roundMoney(row.fresh),
          rate: roundMoney(row.rate),
          amount: roundMoney(row.amount)
        }))
        : undefined
    };
  }

  if (sourceType === 'grey_purchase_return' || sourceType === 'grey_purchase_return_discount') {
    const ret = await prisma.greyPurchaseReturn.findFirst({
      where: { id: sourceId, userId },
      include: { greyPurchase: true }
    });
    if (!ret) return null;

    const takaDetails = Array.isArray(ret.takaDetails) ? ret.takaDetails : [];

    const isDiscountLine = sourceType === 'grey_purchase_return_discount';

    return {
      title: isDiscountLine
        ? `Discount on Grey Purchase Return #${ret.voucherNo ?? '-'}`
        : `Grey Purchase Return #${ret.voucherNo ?? '-'}`,
      subtitle: ret.partyName,
      sourceType,
      sourceId,
      canEdit: true,
      editPath: `/erp/grey-purchase-return?edit=${ret.id}`,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(ret.returnDate) },
        { label: 'Voucher', value: ret.voucherNo != null ? String(ret.voucherNo) : '' },
        { label: 'Challan', value: ret.challanNo },
        { label: 'Ref. Bill', value: ret.refBillNo },
        { label: 'Pur Sr.', value: ret.purSr != null ? String(ret.purSr) : '' },
        { label: 'Quality', value: ret.quality },
        { label: 'Broker', value: ret.brokerName },
        { label: 'Pcs', value: ret.pcs },
        { label: 'Mts', value: ret.mts, isMoney: true },
        { label: 'Rate', value: ret.rate, isMoney: true },
        { label: 'Gross Amt', value: ret.grossAmount, isMoney: true },
        { label: 'Disc Amt', value: ret.discountAmount, isMoney: true },
        { label: 'Disc A/C', value: postingDiscountAccount('GREY PURCHASE RETURN') },
        { label: 'Taxable', value: ret.taxableAmount, isMoney: true },
        { label: 'CGST', value: ret.cgstAmount, isMoney: true },
        { label: 'SGST', value: ret.sgstAmount, isMoney: true },
        { label: 'IGST', value: ret.igstAmount, isMoney: true },
        { label: 'Net Amount', value: postedBillRupee(ret.netAmount), isMoney: true },
        { label: 'Paid', value: ret.paid ? 'Y' : 'N' },
        { label: 'Remarks', value: ret.remarks }
      ]),
      lineColumns: takaDetails.length
        ? [
          { key: 'srNo', label: 'Sr. No.' },
          { key: 'mts', label: 'Mtrs', align: 'right', isMoney: true }
        ]
        : undefined,
      lineItems: takaDetails.length
        ? takaDetails.map(row => ({
          srNo: row.srNo,
          mts: roundMoney(row.mts)
        }))
        : undefined
    };
  }

  if (sourceType === 'grey_purchase' || sourceType === 'grey_purchase_discount') {
    const grey = await prisma.greyPurchase.findFirst({
      where: { id: sourceId, userId },
      include: { supplier: true }
    });
    if (!grey) return null;

    const lineItems = Array.isArray(grey.lineItems) ? grey.lineItems : [];
    const takaDetails = Array.isArray(grey.takaDetails) ? grey.takaDetails : [];

    const isDiscountLine = sourceType === 'grey_purchase_discount';

    return {
      title: isDiscountLine
        ? `Discount on Grey Purchase #${grey.srNo ?? '-'}`
        : `Grey Purchase #${grey.srNo ?? '-'}`,
      subtitle: grey.partyName,
      sourceType,
      sourceId,
      canEdit: true,
      editPath: `/erp/grey-purchase?edit=${grey.id}`,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(grey.billDate) },
        { label: 'Bill No.', value: grey.billNo },
        { label: 'Quality', value: grey.quality },
        { label: 'Broker', value: grey.brokerName },
        { label: 'Rec. Taka', value: grey.recTaka },
        { label: 'Rec. Mts', value: grey.recMts, isMoney: true },
        { label: 'Pur Rate', value: grey.purRate, isMoney: true },
        { label: 'Gross Amt', value: grey.grossAmount, isMoney: true },
        { label: 'Disc Amt', value: grey.discountAmount, isMoney: true },
        { label: 'Disc A/C', value: postingDiscountAccount('GREY PURCHASE') },
        { label: 'Taxable', value: grey.taxableAmount, isMoney: true },
        { label: 'CGST', value: grey.cgstAmount, isMoney: true },
        { label: 'SGST', value: grey.sgstAmount, isMoney: true },
        { label: 'IGST', value: grey.igstAmount, isMoney: true },
        { label: 'Payable', value: grey.payableAmount, isMoney: true },
        { label: 'Net Amount', value: postedBillRupee(grey.netAmount), isMoney: true },
        { label: 'Despatch Mts', value: grey.despatchMts, isMoney: true },
        { label: 'Paid', value: grey.paid ? 'Y' : 'N' },
        { label: 'Remarks', value: grey.remarks }
      ]),
      lineColumns: takaDetails.length > 0
        ? [
          { key: 'srNo', label: 'Sr. No.' },
          { key: 'mts', label: 'Mtrs', align: 'right', isMoney: true }
        ]
        : [
          { key: 'quality', label: 'Quality' },
          { key: 'taka', label: 'Taka', align: 'right' },
          { key: 'mts', label: 'Mtrs', align: 'right', isMoney: true },
          { key: 'grossAmount', label: 'Gross', align: 'right', isMoney: true },
          { key: 'netAmount', label: 'Net', align: 'right', isMoney: true }
        ],
      lineItems: takaDetails.length > 0
        ? takaDetails.map(row => ({
          srNo: row.srNo,
          mts: roundMoney(row.mts)
        }))
        : lineItems.map(line => ({
          quality: line.quality || '-',
          taka: line.taka ?? '-',
          mts: roundMoney(line.mts ?? 0),
          grossAmount: roundMoney(line.grossAmount ?? 0),
          netAmount: roundMoney(line.netAmount ?? 0)
        }))
    };
  }

  if (sourceType === 'bank_entry') {
    const entry = await prisma.bankEntry.findFirst({
      where: { id: sourceId, userId }
    });
    if (!entry) return null;

    const allocations = await resolveBillNumbers(
      prisma,
      userId,
      normalizeBillAllocations(entry.billAllocations)
    );
    const entryLabel = entry.entryType === 'receipt' ? 'Bank Receipt' : 'Bank Payment';
    const relatedBankEntries = await prisma.bankEntry.findMany({
      where: { userId, partyName: entry.partyName, entryType: entry.entryType },
      select: { id: true, entryDate: true, billAllocations: true, amount: true }
    });
    const remark = bankEntryLedgerRemark(entry, unadjSettlementInfo(relatedBankEntries));

    return {
      title: `${entry.transactionType || entryLabel} V.${entry.voucherNumber || '-'}`,
      subtitle: entry.partyName,
      sourceType,
      sourceId,
      canEdit: true,
      editPath: `/erp/bank?edit=${entry.id}`,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(entry.entryDate) },
        { label: 'Type', value: entry.transactionType || entry.entryType },
        { label: 'Party Type', value: entry.partyType },
        { label: 'Bank / Cash', value: entry.bankName },
        { label: 'Draw / Cheque', value: entry.referenceNumber },
        { label: 'Cheque No.', value: entry.chequeNumber },
        { label: 'Cheque Date', value: entry.chequeDate ? toIsoDate(entry.chequeDate) : '' },
        { label: 'Slip No.', value: entry.slipNumber },
        { label: 'Bill Nos.', value: formatBillNosRemark(entry.billAllocations) || entry.billNumber },
        { label: 'Gross Amount', value: entry.grossAmount, isMoney: true },
        { label: 'Adjust Pending', value: entry.adjustPending, isMoney: true },
        { label: 'Net Bill Amount', value: entry.netBillAmount, isMoney: true },
        { label: 'Amount', value: entry.amount, isMoney: true },
        { label: 'Remarks', value: remark || entry.remarks }
      ]),
      lineColumns: allocations.length
        ? [
          { key: 'billType', label: 'Bill Type' },
          { key: 'billNumber', label: 'Bill No.' },
          { key: 'adjustAmount', label: 'Adjusted', align: 'right', isMoney: true }
        ]
        : undefined,
      lineItems: allocations.length ? allocations : undefined
    };
  }

  if (sourceType === 'credit_debit_note') {
    const note = await prisma.creditDebitNote.findFirst({
      where: { id: sourceId, userId }
    });
    if (!note) return null;

    const noteLabel = note.noteSide === 'tds'
      ? (note.purchaseType || `${note.noteKind === 'credit' ? 'Credit' : 'Debit'} Note (TDS)`)
      : `${note.noteKind === 'credit' ? 'Credit' : 'Debit'} Note (${note.noteSide})`;

    return {
      title: `${noteLabel} #${note.noteNumber || note.voucherNumber || '-'}`,
      subtitle: note.partyName,
      sourceType,
      sourceId,
      canEdit: true,
      editPath: note.noteSide === 'tds' ? `/erp/notes/tds?edit=${note.id}` : `/erp/notes?edit=${note.id}`,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(note.noteDate) },
        { label: 'Voucher', value: printedNoteVoucher(note.voucherNumber) ? String(printedNoteVoucher(note.voucherNumber)) : '' },
        { label: 'Party Type', value: note.partyType },
        { label: 'Place of Supply', value: note.placeOfSupply },
        { label: 'Ref. Bill', value: note.adjustBillNumber || note.refBillNumber },
        { label: 'Gross', value: note.grossAmount, isMoney: true },
        { label: 'Discount', value: note.discountAmount, isMoney: true },
        { label: 'Taxable', value: note.taxableAmount, isMoney: true },
        { label: 'CGST', value: note.cgstAmount, isMoney: true },
        { label: 'SGST', value: note.sgstAmount, isMoney: true },
        { label: 'IGST', value: note.igstAmount, isMoney: true },
        { label: 'Net Amount', value: postedBillRupee(note.netAmount, note), isMoney: true },
        { label: 'Net After TDS', value: postedNoteAmount(note), isMoney: true },
        { label: 'Paid', value: note.paidAmount, isMoney: true },
        { label: 'Remarks', value: note.remarks }
      ])
    };
  }

  if (sourceType === 'journal_voucher') {
    const voucher = await prisma.journalVoucher.findFirst({
      where: { id: sourceId, userId }
    });
    if (!voucher) return null;
    const billNo = journalBillNo(voucher);
    const partyCredit = String(voucher.partySide || '').toLowerCase() === 'credit';
    return {
      title: `Journal Voucher ${billNo}`,
      subtitle: voucher.partyName,
      sourceType,
      sourceId,
      canEdit: true,
      editPath: `/erp/journal?edit=${voucher.id}`,
      fields: buildDetailFields([
        { label: 'Date', value: toIsoDate(voucher.voucherDate || voucher.createdAt) },
        { label: 'Type', value: voucher.transactionType || JOURNAL_TRANSACTION_TYPE },
        { label: 'Voucher', value: billNo },
        { label: 'Party Type', value: voucher.partyType },
        { label: 'Party', value: voucher.partyName },
        { label: 'Party side', value: partyCredit ? 'Credit' : 'Debit' },
        { label: 'Opposite A/C', value: voucher.oppositeAccount },
        { label: 'Amount', value: voucher.amount, isMoney: true },
        { label: 'Narration', value: voucher.narration || voucher.remarks }
      ])
    };
  }

  return null;
}
