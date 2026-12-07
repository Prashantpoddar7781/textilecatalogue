/**
 * A work bill was stored at finalamt, after the cash discount, while that
 * discount is its own V1 on DISCOUNT A/C. Empire posts the full invoice and
 * the discount again on the discount date. RADHIKA SAREE bill 23 is 17,484;
 * V1 16 of 170 on 16/10/2026 stays.
 *
 *   node backend/scripts/repairWorkBillFullInvoice.mjs
 */
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { PrismaClient } from '@prisma/client';
import { sameAccountName } from '../utils/orderBilling.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env') });
const prisma = new PrismaClient();
const EMAIL = 'poonamcreation1012@gmail.com';

function roundRupee(value) {
  return Math.round((Number(value) || 0) + 1e-9);
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

const user = await prisma.user.findFirst({ where: { email: EMAIL }, select: { id: true } });
if (!user) throw new Error('Poonam user not found');

const [works, journals] = await Promise.all([
  prisma.workReceipt.findMany({
    where: { userId: user.id, status: { not: 'cancelled' } },
    select: {
      id: true, partyName: true, billNo: true, voucherNo: true,
      taxableAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true,
      gstRate: true, invoiceValue: true, tdsAmount: true, tdsPercent: true
    }
  }),
  prisma.journalVoucher.findMany({
    where: { userId: user.id, status: { not: 'cancelled' }, transactionType: 'VATAV' },
    select: { id: true, partyName: true, amount: true, voucherNumber: true, partySide: true, oppositeAccount: true }
  })
]);

const open = journals.filter(row => {
  const account = String(row.oppositeAccount || '').toUpperCase();
  return String(row.partySide || '').toLowerCase() === 'debit' && account.includes('DISCOUNT');
});
const used = new Set();
let updated = 0;

for (const bill of works) {
  const tax = (Number(bill.cgstAmount) || 0) + (Number(bill.sgstAmount) || 0) + (Number(bill.igstAmount) || 0);
  const fromParts = tax > 0
    ? (Number(bill.taxableAmount) || 0) + tax
    : (Number(bill.taxableAmount) || 0) * (1 + (Number(bill.gstRate) || 0) / 100);
  const full = roundRupee(fromParts);
  const stored = roundRupee(bill.invoiceValue);
  const gap = full - stored;
  if (gap < 1) continue;
  const journal = open.find(row => (
    !used.has(row.id)
    && sameAccountName(row.partyName, bill.partyName)
    && Math.abs(Number(row.amount) - gap) < 0.51
  ));
  if (!journal) continue;
  used.add(journal.id);
  const tds = roundRupee(bill.tdsAmount || ((Number(bill.taxableAmount) || 0) * (Number(bill.tdsPercent) || 0) / 100));
  await prisma.workReceipt.update({
    where: { id: bill.id },
    data: {
      invoiceValue: full,
      netAfterTds: roundMoney(full - tds)
    }
  });
  updated += 1;
  console.log(`${bill.partyName} bill ${bill.billNo} voucher ${bill.voucherNo}: ${stored} -> ${full} (V1 ${journal.voucherNumber} ${journal.amount})`);
}

console.log(`Updated ${updated} work bills.`);

const purchases = await prisma.purchaseBill.findMany({
  where: { userId: user.id },
  select: {
    id: true, billNumber: true, voucherNumber: true, grandTotal: true, taxableAmount: true,
    cgstAmount: true, sgstAmount: true, igstAmount: true,
    supplier: { select: { name: true } }
  }
});
let purchaseUpdated = 0;
for (const bill of purchases) {
  const full = roundRupee((bill.taxableAmount || 0) + (bill.cgstAmount || 0) + (bill.sgstAmount || 0) + (bill.igstAmount || 0));
  const stored = roundRupee(bill.grandTotal);
  const gap = full - stored;
  if (gap < 1) continue;
  const journal = open.find(row => (
    !used.has(row.id)
    && sameAccountName(row.partyName, bill.supplier?.name)
    && Math.abs(Number(row.amount) - gap) < 0.51
  ));
  if (!journal) continue;
  used.add(journal.id);
  await prisma.purchaseBill.update({ where: { id: bill.id }, data: { grandTotal: full } });
  purchaseUpdated += 1;
  console.log(`${bill.supplier?.name} purchase ${bill.billNumber} voucher ${bill.voucherNumber}: ${stored} -> ${full} (V1 ${journal.voucherNumber} ${journal.amount})`);
}
console.log(`Updated ${purchaseUpdated} purchase bills.`);

const greys = await prisma.greyPurchase.findMany({
  where: { userId: user.id, status: { not: 'cancelled' } },
  select: {
    id: true, partyName: true, billNo: true, srNo: true, netAmount: true, payableAmount: true,
    taxableAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true
  }
});
let greyUpdated = 0;
for (const bill of greys) {
  const full = roundRupee((bill.taxableAmount || 0) + (bill.cgstAmount || 0) + (bill.sgstAmount || 0) + (bill.igstAmount || 0));
  const stored = roundRupee(bill.netAmount || bill.payableAmount);
  const gap = full - stored;
  if (gap < 1) continue;
  const journal = open.find(row => (
    !used.has(row.id)
    && sameAccountName(row.partyName, bill.partyName)
    && Math.abs(Number(row.amount) - gap) < 0.51
  ));
  if (!journal) continue;
  used.add(journal.id);
  await prisma.greyPurchase.update({
    where: { id: bill.id },
    data: { netAmount: full, payableAmount: full }
  });
  greyUpdated += 1;
  console.log(`${bill.partyName} grey ${bill.billNo} sr ${bill.srNo}: ${stored} -> ${full} (V1 ${journal.voucherNumber} ${journal.amount})`);
}
console.log(`Updated ${greyUpdated} grey purchases.`);

await prisma.$disconnect();
