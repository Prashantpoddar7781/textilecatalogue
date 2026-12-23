import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import { getItcEligibility, postingSaleOrPurchaseAccount } from '../constants/erpTransactionPostingRules.js';
import { formatNoteNumber } from '../constants/creditDebitNoteTypes.js';
import { getCurrentAccountingYear, parseAccountingYear } from '../utils/accountingYear.js';
import { isPurchaseReturn } from '../utils/erpLineItems.js';
import { roundMoney, roundRupee, roundTdsRupee } from '../utils/orderBilling.js';
import { resolveSupplierForEntry } from '../utils/partyMaster.js';

const router = express.Router();
const prisma = new PrismaClient();

const THRESHOLD = 5000000;
const TDS_RATE = 0.1;

function indiaDay(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function monthWindow(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const mon = Number(match[2]);
  if (mon < 1 || mon > 12) return null;
  const start = `${match[1]}-${match[2]}-01`;
  const last = new Date(year, mon, 0).getDate();
  const end = `${match[1]}-${match[2]}-${String(last).padStart(2, '0')}`;
  const fyYear = mon >= 4 ? year : year - 1;
  return { start, end, fyStart: `${fyYear}-04-01` };
}

/**
 * 194Q is every purchase of goods. Finish, grey, general goods, capital goods,
 * packing, box and value addition are in. Job work, services and commission stay out.
 * The master’s ITC column is Input Goods or Capital Goods. A blank ITC on an
 * inward invoice (BOX PURCHASES) is still goods.
 */
function isGoodsPurchase(transactionType) {
  const name = String(transactionType || '').trim().toUpperCase();
  if (!name) return false;
  if (name.includes('SALES')) return false;
  if (name.includes('JOB') || name.includes('WORK') || name.includes('SERVICE') || name.includes('COMMISSION')) return false;
  const itc = getItcEligibility(name);
  return itc === 'Input Goods' || itc === 'Capital Goods';
}

/** Taxable value GST was charged on. A stored taxable that still includes the discount is not that value. */
function goodsBase(row) {
  const taxable = Number(row.taxableAmount) || 0;
  const tax = (Number(row.cgstAmount) || 0) + (Number(row.sgstAmount) || 0) + (Number(row.igstAmount) || 0);
  const gross = Number(row.grandTotal || row.netAmount || row.payableAmount) || 0;
  if (taxable > 0.004 && gross > 0.004 && Math.abs(taxable + tax - gross) <= 1) return taxable;
  if (gross > tax && tax > 0.004) return roundMoney(gross - tax);
  if (Math.abs(taxable) > 0.004) return taxable;
  const net = gross - tax;
  return Math.abs(net) > 0.004 ? net : gross;
}

export async function buildPurchaseGoods194q(prismaClient, userId, { month, all }) {
  const window = monthWindow(month);
  if (!window) {
    const error = new Error('Choose a month');
    error.status = 400;
    throw error;
  }

  const [bills, grey, suppliers] = await Promise.all([
    prismaClient.purchaseBill.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        supplierId: true,
        billDate: true,
        createdAt: true,
        transactionType: true,
        taxableAmount: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        grandTotal: true,
        supplier: { select: { id: true, name: true, panNumber: true } }
      }
    }),
    prismaClient.greyPurchase.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        supplierId: true,
        partyName: true,
        billDate: true,
        createdAt: true,
        transactionType: true,
        taxableAmount: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        netAmount: true,
        payableAmount: true,
        supplier: { select: { id: true, name: true, panNumber: true } }
      }
    }),
    prismaClient.supplier.findMany({
      where: { userId },
      select: { id: true, name: true, panNumber: true }
    })
  ]);

  const byId = new Map(suppliers.map(row => [row.id, row]));
  const buckets = new Map();

  const bucketFor = (supplierId, name, pan) => {
    const partyName = String(name || '').trim();
    const key = supplierId || partyName.toUpperCase();
    if (!key || !partyName) return null;
    let row = buckets.get(key);
    if (!row) {
      const known = supplierId ? byId.get(supplierId) : null;
      row = {
        supplierId: supplierId || known?.id || null,
        partyName: known?.name || partyName,
        pan: known?.panNumber || pan || '',
        purchaseEarlier: 0,
        purchasePeriod: 0
      };
      buckets.set(key, row);
    }
    if (!row.pan && pan) row.pan = pan;
    return row;
  };

  const add = (supplierId, name, pan, day, amount, sign) => {
    if (!day || day < window.fyStart || day > window.end) return;
    const row = bucketFor(supplierId, name, pan);
    if (!row) return;
    const value = roundMoney(amount) * sign;
    if (day < window.start) row.purchaseEarlier = roundMoney(row.purchaseEarlier + value);
    else row.purchasePeriod = roundMoney(row.purchasePeriod + value);
  };

  for (const bill of bills) {
    if (!isGoodsPurchase(bill.transactionType)) continue;
    if (isPurchaseReturn(bill.transactionType)) continue;
    if (String(bill.transactionType || '').toUpperCase().includes('GREY')) continue;
    add(
      bill.supplierId,
      bill.supplier?.name,
      bill.supplier?.panNumber,
      indiaDay(bill.billDate || bill.createdAt),
      goodsBase(bill),
      1
    );
  }

  for (const bill of grey) {
    if (!isGoodsPurchase(bill.transactionType || 'GREY PURCHASE')) continue;
    add(
      bill.supplierId || bill.supplier?.id,
      bill.supplier?.name || bill.partyName,
      bill.supplier?.panNumber,
      indiaDay(bill.billDate || bill.createdAt),
      goodsBase(bill),
      1
    );
  }

  const rows = [];
  for (const row of buckets.values()) {
    if (Math.abs(row.purchasePeriod) < 0.005) continue;
    const total = roundMoney(row.purchaseEarlier + row.purchasePeriod);
    const excess = Math.max(
      0,
      Math.max(0, total - THRESHOLD) - Math.max(0, row.purchaseEarlier - THRESHOLD)
    );
    const tdsApplicable = roundRupee(excess);
    const tdsAmount = roundTdsRupee(tdsApplicable * TDS_RATE / 100);
    if (!all && tdsApplicable <= 0) continue;
    rows.push({
      ...row,
      purchaseEarlier: roundMoney(row.purchaseEarlier),
      purchasePeriod: roundMoney(row.purchasePeriod),
      totalPurchase: total,
      tdsApplicable,
      tdsPercent: TDS_RATE,
      tdsAmount
    });
  }

  rows.sort((a, b) => a.partyName.localeCompare(b.partyName));
  const totals = rows.reduce((sum, row) => ({
    purchaseEarlier: roundMoney(sum.purchaseEarlier + row.purchaseEarlier),
    purchasePeriod: roundMoney(sum.purchasePeriod + row.purchasePeriod),
    totalPurchase: roundMoney(sum.totalPurchase + row.totalPurchase),
    tdsApplicable: sum.tdsApplicable + row.tdsApplicable,
    tdsAmount: sum.tdsAmount + row.tdsAmount
  }), { purchaseEarlier: 0, purchasePeriod: 0, totalPurchase: 0, tdsApplicable: 0, tdsAmount: 0 });

  return {
    month,
    from: window.start,
    to: window.end,
    fyStart: window.fyStart,
    threshold: THRESHOLD,
    tdsPercent: TDS_RATE,
    all: Boolean(all),
    rows,
    totals
  };
}

router.get('/purchase-goods-194q', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const report = await buildPurchaseGoods194q(prisma, req.user.userId, {
      month: req.query.month,
      all: req.query.all === '1' || req.query.all === 'true'
    });
    res.json(report);
  } catch (error) {
    next(error);
  }
});

function liveNoteVoucher(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n >= 100000) return 0;
  return Math.trunc(n);
}

async function nextTdsDebitVoucher(tx, userId) {
  const where = { userId, noteKind: 'debit', noteSide: 'tds' };
  const year = parseAccountingYear(getCurrentAccountingYear());
  const rows = await tx.creditDebitNote.findMany({
    where: year ? { ...where, noteDate: { gte: year.startDate, lte: year.endDate } } : where,
    select: { voucherNumber: true }
  });
  const currentMax = rows.reduce((best, row) => Math.max(best, liveNoteVoucher(row.voucherNumber)), 0);
  if (currentMax > 0) return currentMax + 1;
  const all = await tx.creditDebitNote.findMany({ where, select: { voucherNumber: true } });
  return all.reduce((best, row) => Math.max(best, liveNoteVoucher(row.voucherNumber)), 0) + 1;
}

function sameParty(left, right) {
  return String(left || '').replace(/\s+/g, ' ').trim().toUpperCase()
    === String(right || '').replace(/\s+/g, ' ').trim().toUpperCase();
}

router.post('/purchase-goods-194q/generate', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const month = String(req.body?.month || req.query.month || '').trim();
    const all = req.body?.all === true || req.body?.all === '1' || req.query.all === '1';
    const report = await buildPurchaseGoods194q(prisma, userId, { month, all });
    const window = monthWindow(month);
    const noteDate = new Date(`${window.end}T00:00:00+05:30`);
    const existing = await prisma.creditDebitNote.findMany({
      where: {
        userId,
        noteKind: 'debit',
        noteSide: 'tds',
        status: { not: 'cancelled' },
        noteDate: { gte: new Date(`${window.start}T00:00:00+05:30`), lte: new Date(`${window.end}T23:59:59+05:30`) }
      },
      select: { id: true, partyName: true, voucherNumber: true, noteNumber: true, netAmount: true }
    });
    const profile = await prisma.businessProfile.findUnique({ where: { userId } });
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { firmName: true, name: true } });
    const companyName = profile?.tradeName || profile?.legalName || user?.firmName || user?.name || 'Company';
    const account = postingSaleOrPurchaseAccount('DEBIT NOTE (TDS)') || 'TDS PAYABLE A/C (194Q)';

    const created = [];
    const skipped = [];
    for (const row of report.rows) {
      if (!(row.tdsAmount > 0) || !(row.tdsApplicable > 0)) continue;
      const already = existing.find(note => sameParty(note.partyName, row.partyName));
      if (already) {
        skipped.push({ partyName: row.partyName, noteNumber: already.noteNumber, reason: 'already has a debit note this month' });
        continue;
      }
      const supplier = await resolveSupplierForEntry(prisma, userId, {
        supplierId: row.supplierId,
        partyName: row.partyName
      });
      const note = await prisma.$transaction(async (tx) => {
        const voucherNumber = await nextTdsDebitVoucher(tx, userId);
        return tx.creditDebitNote.create({
          data: {
            userId,
            noteKind: 'debit',
            noteSide: 'tds',
            voucherNumber,
            noteNumber: formatNoteNumber('DEBIT NOTE (TDS)', voucherNumber),
            partyType: 'supplier',
            partyName: supplier?.name || row.partyName,
            supplierId: supplier?.id || row.supplierId || null,
            companyName,
            noteDate,
            purchaseType: 'DEBIT NOTE (TDS)',
            saleAccount: account,
            grossAmount: row.tdsApplicable,
            discountPercent: TDS_RATE,
            taxableAmount: row.tdsApplicable,
            gstRate: 0,
            netAmount: row.tdsAmount,
            netAmountAfterTds: row.tdsAmount,
            remarks: `194Q ${month}`,
            status: 'posted'
          }
        });
      });
      existing.push(note);
      created.push({
        id: note.id,
        partyName: note.partyName,
        noteNumber: note.noteNumber,
        tdsApplicable: row.tdsApplicable,
        tdsAmount: row.tdsAmount,
        editPath: `/erp/notes/tds?edit=${note.id}`
      });
    }
    res.json({ month, created, skipped, createdCount: created.length, skippedCount: skipped.length });
  } catch (error) {
    next(error);
  }
});

export default router;
