import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import { isExpensePurchaseType } from '../constants/erpTransactionTypes.js';
import { parseNoteType } from '../constants/creditDebitNoteTypes.js';
import { parseVoucherNumber, parseVoucherText } from '../utils/parseVoucherNumber.js';
import { storedVoucherNumber } from '../utils/seriesVoucherNumbers.js';
import { sameSeriesNames } from '../constants/erpTransactionPostingRules.js';
import { getCurrentAccountingYear, parseAccountingYear } from '../utils/accountingYear.js';

const router = express.Router();
const prisma = new PrismaClient();

const text = (value) => String(value == null ? '' : value).trim();

function hit(id, editPath, extra = {}) {
  return { id, editPath, ...extra };
}

/**
 * Look up a saved voucher by the number the user typed in the voucher field.
 * Returns the document id and the same edit URL the reports already use.
 */
router.get('/lookup', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const module = text(req.query.module).toLowerCase();
    const transactionType = text(req.query.transactionType);
    const raw = text(req.query.voucher);
    const numeric = parseVoucherNumber(raw);
    const asText = parseVoucherText(raw);

    if (!module || (!numeric && !asText)) {
      return res.status(400).json({ error: 'Type a voucher number.' });
    }

    let found = null;

    if (module === 'sales') {
      if (!numeric) return res.status(404).json({ error: 'No sales bill with that voucher number.' });
      const stored = storedVoucherNumber(raw);
      if (!stored) return res.status(404).json({ error: 'No sales bill with that voucher number.' });
      const where = {
        userId,
        manualType: 'erp_sales',
        typeBillNumber: stored,
        ...(transactionType ? { transactionType } : {})
      };
      const bill = await prisma.order.findFirst({
        where,
        select: { id: true, transactionType: true, typeBillNumber: true },
        orderBy: [{ orderDate: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]
      });
      if (bill) found = hit(bill.id, `/erp/sales?edit=${bill.id}&kind=bill`, { kind: 'bill' });
    } else if (module === 'sales-order') {
      if (!numeric) return res.status(404).json({ error: 'No sales order with that number.' });
      const order = await prisma.salesOrder.findFirst({
        where: { userId, orderNo: numeric },
        select: { id: true, orderNo: true },
        orderBy: { createdAt: 'desc' }
      });
      if (order) found = hit(order.id, `/erp/sales?edit=${order.id}&kind=order`, { kind: 'order' });
    } else if (module === 'purchase' || module === 'expenses') {
      if (!numeric) return res.status(404).json({ error: 'No purchase voucher with that number.' });
      const bills = await prisma.purchaseBill.findMany({
        where: {
          userId,
          typeBillNumber: numeric,
          ...(transactionType ? { transactionType } : {})
        },
        select: { id: true, transactionType: true },
        orderBy: { createdAt: 'desc' }
      });
      const bill = bills.find((row) => {
        const expense = isExpensePurchaseType(row.transactionType);
        return module === 'expenses' ? expense : !expense;
      }) || (!transactionType ? bills[0] : null);
      if (bill) {
        const path = isExpensePurchaseType(bill.transactionType)
          ? `/erp/expenses?edit=${bill.id}`
          : `/erp/purchase?edit=${bill.id}`;
        found = hit(bill.id, path);
      }
    } else if (module === 'grey-purchase') {
      if (!numeric) return res.status(404).json({ error: 'No grey purchase with that voucher number.' });
      let entry = await prisma.greyPurchase.findFirst({
        where: {
          userId,
          typeBillNumber: numeric,
          status: { not: 'cancelled' }
        },
        select: { id: true },
        orderBy: { createdAt: 'desc' }
      });
      if (!entry) {
        entry = await prisma.greyPurchase.findFirst({
          where: {
            userId,
            srNo: numeric,
            typeBillNumber: null,
            status: { not: 'cancelled' }
          },
          select: { id: true },
          orderBy: { createdAt: 'desc' }
        });
      }
      if (entry) found = hit(entry.id, `/erp/grey-purchase?edit=${entry.id}`);
    } else if (module === 'grey-purchase-return') {
      if (!numeric) return res.status(404).json({ error: 'No grey purchase return with that voucher number.' });
      const entry = await prisma.greyPurchaseReturn.findFirst({
        where: { userId, voucherNo: numeric },
        select: { id: true },
        orderBy: { createdAt: 'desc' }
      });
      if (entry) found = hit(entry.id, `/erp/grey-purchase-return?edit=${entry.id}`);
    } else if (module === 'grey-dispatch') {
      const dispatches = await prisma.greyDispatch.findMany({
        where: { userId, status: { not: 'cancelled' } },
        select: { id: true, challanNo: true },
        orderBy: { createdAt: 'desc' }
      });
      const entry = dispatches.find((row) => {
        const challan = text(row.challanNo);
        if (!challan) return false;
        if (asText && challan.toUpperCase() === asText.toUpperCase()) return true;
        return numeric != null && Number(challan) === numeric;
      });
      if (entry) found = hit(entry.id, `/erp/grey-dispatch?edit=${entry.id}`);
    } else if (module === 'mill-receipt') {
      if (!numeric) return res.status(404).json({ error: 'No mill receipt with that voucher number.' });
      const entry = await prisma.millReceipt.findFirst({
        where: { userId, voucherNo: numeric },
        select: { id: true },
        orderBy: { createdAt: 'desc' }
      });
      if (entry) found = hit(entry.id, `/erp/mill-receipt?edit=${entry.id}`);
    } else if (module === 'work-receipt') {
      if (!numeric) return res.status(404).json({ error: 'No work receipt with that voucher number.' });
      const names = sameSeriesNames(transactionType);
      const entry = await prisma.workReceipt.findFirst({
        where: {
          userId,
          voucherNo: numeric,
          status: { not: 'cancelled' },
          ...(names.length ? { transactionType: { in: names } } : {})
        },
        select: { id: true },
        orderBy: { receiptDate: 'desc' }
      });
      if (entry) found = hit(entry.id, `/erp/work-receipt?edit=${entry.id}`);
    } else if (module === 'work-despatch') {
      const names = sameSeriesNames(transactionType);
      const rows = await prisma.workDespatch.findMany({
        where: {
          userId,
          status: { not: 'cancelled' },
          ...(names.length ? { transactionType: { in: names } } : {}),
          OR: [
            ...(asText ? [{ challanNo: asText }] : []),
            ...(numeric ? [{ challanNo: String(numeric) }, { srNo: numeric }] : [])
          ]
        },
        select: { id: true, challanNo: true, srNo: true },
        orderBy: { despatchDate: 'desc' },
        take: 20
      });
      const wanted = asText.toUpperCase();
      const challanNumber = (value) => {
        const rawChallan = text(value);
        if (!rawChallan || rawChallan.includes('*')) return null;
        const parsed = parseInt(rawChallan, 10);
        return Number.isFinite(parsed) ? parsed : null;
      };
      const entry = rows.find(row => text(row.challanNo).toUpperCase() === wanted)
        || rows.find(row => numeric != null && challanNumber(row.challanNo) === numeric)
        || rows.find(row => numeric != null && row.srNo === numeric)
        || null;
      if (entry) found = hit(entry.id, `/erp/work-despatch?edit=${entry.id}`);
    } else if (module === 'bank') {
      const entry = await prisma.bankEntry.findFirst({
        where: {
          userId,
          ...(transactionType ? { transactionType } : {}),
          OR: [
            ...(asText ? [{ voucherNumber: asText }] : []),
            ...(numeric ? [{ voucherNumber: String(numeric) }] : [])
          ]
        },
        select: { id: true },
        orderBy: { createdAt: 'desc' }
      });
      if (entry) found = hit(entry.id, `/erp/bank?edit=${entry.id}`);
    } else if (module === 'note') {
      if (!numeric) return res.status(404).json({ error: 'No note with that voucher number.' });
      const type = parseNoteType(transactionType);
      const entry = await prisma.creditDebitNote.findFirst({
        where: {
          userId,
          voucherNumber: numeric,
          ...(type ? { noteKind: type.noteKind, noteSide: type.noteSide } : {})
        },
        select: { id: true, noteKind: true, noteSide: true },
        orderBy: { createdAt: 'desc' }
      });
      if (entry) {
        const editPath = entry.noteSide === 'tds'
          ? `/erp/notes/tds?edit=${entry.id}`
          : `/erp/notes/${entry.noteKind}-note-${entry.noteSide}?edit=${entry.id}&type=${encodeURIComponent(type?.value || transactionType)}`;
        found = hit(entry.id, editPath);
      }
    } else if (module === 'journal') {
      if (!numeric) return res.status(404).json({ error: 'No journal voucher with that number.' });
      const stored = storedVoucherNumber(raw);
      if (!stored) return res.status(404).json({ error: 'No journal voucher with that number.' });
      const year = parseAccountingYear(text(req.query.year)) || parseAccountingYear(getCurrentAccountingYear());
      const series = transactionType || 'JOURNAL';
      const entry = await prisma.journalVoucher.findFirst({
        where: {
          userId,
          transactionType: series,
          typeBillNumber: stored,
          ...(year ? { voucherDate: { gte: year.startDate, lte: year.endDate } } : {})
        },
        select: { id: true },
        orderBy: { createdAt: 'desc' }
      });
      if (entry) found = hit(entry.id, `/erp/journal?edit=${entry.id}`);
    } else {
      return res.status(400).json({ error: `Unknown module "${module}".` });
    }

    if (!found) {
      return res.status(404).json({
        error: `No voucher ${raw} found${transactionType ? ` for ${transactionType}` : ''}.`
      });
    }

    res.json(found);
  } catch (error) {
    next(error);
  }
});

export default router;
