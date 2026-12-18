import { roundMoney } from './orderBilling.js';

const TRANSFER_MODE = /^(neft|rtgs|imps|upi|nft)$/i;

export function isBankOrNbfcType(accountType) {
  const type = String(accountType || '').trim().toUpperCase();
  return type === 'BANK' || type.includes('NBFC');
}

/** Calendar day in India, so a voucher dated 30 Nov stays 30 Nov. */
export function reconDay(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

export function parseReconDay(value) {
  const day = String(value || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function splitCheque(chequeNumber, referenceNumber) {
  const cheque = String(chequeNumber || '').trim();
  const reference = String(referenceNumber || '').trim();
  if (TRANSFER_MODE.test(cheque)) return { drawee: cheque.toLowerCase(), chequeNumber: '' };
  if (TRANSFER_MODE.test(reference)) return { drawee: reference.toLowerCase(), chequeNumber: cheque };
  return { drawee: '', chequeNumber: cheque };
}

function sides(entry) {
  const amount = roundMoney(Math.abs(Number(entry.amount) || 0));
  if (!(amount > 0)) return null;
  const payment = String(entry.entryType || '').toLowerCase() === 'payment';
  const flipped = Number(entry.amount) < 0;
  const moneyOut = payment ? !flipped : flipped;
  return moneyOut
    ? { receipt: 0, payment: amount }
    : { receipt: amount, payment: 0 };
}

async function bankAccount(prisma, userId, bankName) {
  const name = String(bankName || '').trim();
  if (!name) return null;
  const supplier = await prisma.supplier.findFirst({
    where: { userId, name: { equals: name, mode: 'insensitive' } },
    select: { name: true, accountType: true }
  });
  if (supplier) {
    return isBankOrNbfcType(supplier.accountType) ? supplier : null;
  }
  const customer = await prisma.customer.findFirst({
    where: { userId, organizationName: { equals: name, mode: 'insensitive' } },
    select: { organizationName: true, accountType: true }
  });
  if (customer && isBankOrNbfcType(customer.accountType)) {
    return { name: customer.organizationName, accountType: customer.accountType };
  }
  return null;
}

export async function assertBankReconAccount(prisma, userId, bankName) {
  const account = await bankAccount(prisma, userId, bankName);
  if (!account) {
    const error = new Error('Bank reconciliation opens for a bank or NBFC account.');
    error.status = 400;
    throw error;
  }
  return account;
}

export async function buildBankReconciliation(prisma, userId, { bankName, fromDate, toDate }) {
  const account = await assertBankReconAccount(prisma, userId, bankName);
  const fromDay = reconDay(fromDate) || '';
  const toDay = reconDay(toDate) || '';
  const [entries, openingJournals, profile, user] = await Promise.all([
    prisma.bankEntry.findMany({
      where: { userId, bankName: { equals: account.name, mode: 'insensitive' } },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
    }),
    prisma.journalVoucher.findMany({
      where: {
        userId,
        status: { not: 'cancelled' },
        transactionType: { equals: 'OPENING BALANCE', mode: 'insensitive' },
        partyName: { equals: account.name, mode: 'insensitive' }
      }
    }),
    prisma.businessProfile.findUnique({ where: { userId }, select: { tradeName: true, legalName: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { firmName: true, name: true } })
  ]);

  let broughtForward = 0;
  for (const voucher of openingJournals) {
    const amount = roundMoney(voucher.amount);
    if (!(amount > 0)) continue;
    const credit = String(voucher.partySide || '').toLowerCase() === 'credit';
    broughtForward = roundMoney(broughtForward + (credit ? -amount : amount));
  }

  const rows = [];
  let bookReceipt = 0;
  let bookPayment = 0;
  for (const entry of entries) {
    const money = sides(entry);
    if (!money) continue;
    const day = reconDay(entry.entryDate);
    if (fromDay && day < fromDay) {
      broughtForward = roundMoney(broughtForward + money.receipt - money.payment);
      continue;
    }
    if (toDay && day > toDay) continue;
    bookReceipt = roundMoney(bookReceipt + money.receipt);
    bookPayment = roundMoney(bookPayment + money.payment);
    const cheque = splitCheque(entry.chequeNumber, entry.referenceNumber);
    rows.push({
      id: entry.id,
      date: day,
      drawee: cheque.drawee,
      chequeNumber: cheque.chequeNumber,
      voucherNumber: entry.voucherNumber || '',
      referenceAccount: entry.partyName || '',
      receipt: money.receipt,
      payment: money.payment,
      chequeDate: entry.chequeDate ? reconDay(entry.chequeDate) : '',
      reconDate: entry.reconDate ? reconDay(entry.reconDate) : '',
      editPath: `/erp/bank?edit=${entry.id}`
    });
  }

  rows.sort((a, b) => a.date.localeCompare(b.date)
    || (Number(a.voucherNumber) || 0) - (Number(b.voucherNumber) || 0)
    || String(a.voucherNumber).localeCompare(String(b.voucherNumber)));

  const bookBalance = roundMoney(broughtForward + bookReceipt - bookPayment);
  return {
    companyName: profile?.tradeName || profile?.legalName || user?.firmName || user?.name || 'Company',
    bankName: account.name,
    accountType: account.accountType,
    fromDate: fromDay,
    toDate: toDay,
    broughtForward,
    rows,
    bookReceipt,
    bookPayment,
    bookBalance
  };
}
