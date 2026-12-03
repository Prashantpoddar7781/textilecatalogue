import express from 'express';
import { PrismaClient } from '@prisma/client';
import { body, validationResult } from 'express-validator';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import { CREDIT_DEBIT_NOTE_TYPES, formatNoteNumber, parseNoteType } from '../constants/creditDebitNoteTypes.js';
import { getCurrentAccountingYear, parseAccountingYear } from '../utils/accountingYear.js';
import { postingSaleOrPurchaseAccount } from '../constants/erpTransactionPostingRules.js';
import { resolveCustomerForEntry, resolveSupplierForEntry } from '../utils/partyMaster.js';
import { calculateNoteTotals } from '../utils/gstCalculation.js';
import { postedBillRupee, roundMoney, roundTdsRupee } from '../utils/orderBilling.js';
import { bankAdjustmentBlock } from '../utils/voucherDelete.js';

const router = express.Router();
const prisma = new PrismaClient();

const optionalString = (value) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
};

const optionalNumber = (value) => {
  if (value === undefined || value === null || value === '') return 0;
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const optionalDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

async function getCompanyName(userId) {
  const [profile, user] = await Promise.all([
    prisma.businessProfile.findUnique({ where: { userId } }),
    prisma.user.findUnique({ where: { id: userId }, select: { firmName: true, name: true } })
  ]);
  return profile?.tradeName || profile?.legalName || user?.firmName || user?.name || 'Company';
}

async function getBusinessState(userId) {
  const profile = await prisma.businessProfile.findUnique({ where: { userId } });
  return profile?.state || '';
}

function liveNoteVoucher(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n >= 100000) return 0;
  return Math.trunc(n);
}

async function maxLiveVoucher(tx, where) {
  const rows = await tx.creditDebitNote.findMany({
    where,
    select: { voucherNumber: true }
  });
  return rows.reduce((best, row) => Math.max(best, liveNoteVoucher(row.voucherNumber)), 0);
}

async function allocateNextVoucherNumber(tx, userId, noteKind, noteSide) {
  const where = { userId, noteKind, noteSide };
  const year = parseAccountingYear(getCurrentAccountingYear());
  if (year) {
    const currentMax = await maxLiveVoucher(tx, {
      ...where,
      noteDate: { gte: year.startDate, lte: year.endDate }
    });
    if (currentMax > 0) return currentMax + 1;
  }
  return (await maxLiveVoucher(tx, where)) + 1;
}

async function resolveParty(userId, noteType, body) {
  if (noteType.partyType === 'customer') {
    if (body.customerId) {
      const customer = await prisma.customer.findFirst({
        where: { id: body.customerId, userId }
      });
      if (!customer) {
        const error = new Error('Customer not found');
        error.status = 400;
        throw error;
      }
      return {
        partyType: 'customer',
        partyName: customer.organizationName,
        customerId: customer.id,
        supplierId: null
      };
    }
    const name = optionalString(body.partyName);
    if (!name) {
      const error = new Error('Customer name is required');
      error.status = 400;
      throw error;
    }
    const customer = await resolveCustomerForEntry(prisma, userId, {
      customerId: body.customerId,
      partyName: name,
      state: optionalString(body.state),
      gstNumber: optionalString(body.partyGstin)
    });
    return {
      partyType: 'customer',
      partyName: customer?.organizationName || name,
      customerId: customer?.id || null,
      supplierId: null
    };
  }

  if (body.supplierId) {
    const supplier = await prisma.supplier.findFirst({
      where: { id: body.supplierId, userId }
    });
    if (!supplier) {
      const error = new Error('Supplier not found');
      error.status = 400;
      throw error;
    }
    return {
      partyType: 'supplier',
      partyName: supplier.name,
      customerId: null,
      supplierId: supplier.id
    };
  }
  const name = optionalString(body.partyName);
  if (!name) {
    const error = new Error('Supplier name is required');
    error.status = 400;
    throw error;
  }
  const supplier = await resolveSupplierForEntry(prisma, userId, {
    supplierId: body.supplierId,
    partyName: name,
    partyGstin: optionalString(body.partyGstin),
    placeOfSupply: optionalString(body.placeOfSupply)
  });
  return {
    partyType: 'supplier',
    partyName: supplier?.name || name,
    customerId: null,
    supplierId: supplier?.id || null
  };
}

function normalizePayload(body, businessState) {
  const totals = calculateNoteTotals({
    grossAmount: optionalNumber(body.grossAmount),
    discountPercent: optionalNumber(body.discountPercent),
    discountAmount: body.discountAmount != null ? optionalNumber(body.discountAmount) : undefined,
    otherLess: optionalNumber(body.otherLess),
    addAmount: optionalNumber(body.addAmount),
    returnGoods: optionalNumber(body.returnGoods),
    taxableAmount: body.taxableAmount,
    gstRate: optionalNumber(body.gstRate),
    tcsRate: optionalNumber(body.tcsRate),
    placeOfSupply: optionalString(body.placeOfSupply),
    gstType: optionalString(body.gstType),
    partyGstin: optionalString(body.partyGstin),
    businessState
  });

  return {
    companyName: optionalString(body.companyName),
    noteDate: optionalDate(body.noteDate) || new Date(),
    placeOfSupply: optionalString(body.placeOfSupply),
    gstType: totals.gstType,
    refBillNumber: optionalString(body.refBillNumber),
    refBillDate: optionalDate(body.refBillDate),
    challanNumber: optionalString(body.challanNumber),
    saleAccount: optionalString(body.saleAccount),
    purchaseType: optionalString(body.purchaseType),
    pieces: optionalNumber(body.pieces),
    quantity: optionalNumber(body.quantity),
    grossAmount: totals.grossAmount,
    discountPercent: optionalNumber(body.discountPercent),
    discountAmount: totals.discountAmount,
    otherLess: optionalNumber(body.otherLess),
    addAmount: optionalNumber(body.addAmount),
    returnGoods: optionalNumber(body.returnGoods),
    hsnSac: optionalString(body.hsnSac),
    taxableAmount: totals.taxableAmount,
    gstRate: totals.gstRate,
    cgstRate: totals.cgstRate,
    cgstAmount: totals.cgstAmount,
    sgstRate: totals.sgstRate,
    sgstAmount: totals.sgstAmount,
    igstRate: totals.igstRate,
    igstAmount: totals.igstAmount,
    totalTaxAmount: totals.totalTaxAmount,
    tcsRate: totals.tcsRate,
    tcsAmount: totals.tcsAmount,
    netAmount: totals.netAmount,
    netAmountAfterTds: postedBillRupee(
      optionalNumber(body.netAmountAfterTds) || totals.netAmountAfterTds,
      { remarks: body.remarks }
    ),
    paidAmount: optionalNumber(body.paidAmount),
    isPaid: Boolean(body.isPaid),
    adjustBillNumber: optionalString(body.adjustBillNumber),
    adjustBillId: optionalString(body.adjustBillId),
    remarks: optionalString(body.remarks),
    isTally: Boolean(body.isTally)
  };
}

const TDS_194Q_RATE = 0.1;

function stampTdsNote(payload, noteType) {
  if (noteType?.noteSide !== 'tds') return payload;
  const base = roundMoney(payload.grossAmount);
  const tds = roundTdsRupee(base * TDS_194Q_RATE / 100);
  const account = postingSaleOrPurchaseAccount(noteType.series);
  return {
    ...payload,
    grossAmount: base,
    discountPercent: TDS_194Q_RATE,
    discountAmount: 0,
    otherLess: 0,
    addAmount: 0,
    returnGoods: 0,
    taxableAmount: base,
    gstRate: 0,
    cgstRate: 0,
    cgstAmount: 0,
    sgstRate: 0,
    sgstAmount: 0,
    igstRate: 0,
    igstAmount: 0,
    totalTaxAmount: 0,
    tcsRate: 0,
    tcsAmount: 0,
    netAmount: tds,
    netAmountAfterTds: tds,
    saleAccount: account || payload.saleAccount,
    purchaseType: noteType.series,
    gstType: null
  };
}

router.get('/types', authenticateToken, requireActiveSubscription, async (req, res) => {
  res.json({ types: CREDIT_DEBIT_NOTE_TYPES });
});

router.get('/next-voucher', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const noteType = parseNoteType(req.query.noteType);
    if (!noteType) {
      return res.status(400).json({ error: 'Invalid note type' });
    }
    const userId = req.user.userId;
    const [voucherNumber, companyName, businessState] = await Promise.all([
      prisma.$transaction(tx => allocateNextVoucherNumber(tx, userId, noteType.noteKind, noteType.noteSide)),
      getCompanyName(userId),
      getBusinessState(userId)
    ]);
    res.json({ voucherNumber, companyName, businessState, noteType });
  } catch (error) {
    next(error);
  }
});

router.post('/calculate', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const businessState = await getBusinessState(req.user.userId);
    const totals = calculateNoteTotals({ ...req.body, businessState });
    res.json({ totals, businessState });
  } catch (error) {
    next(error);
  }
});

router.get('/', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const noteType = parseNoteType(req.query.noteType);
    const where = { userId };
    if (noteType) {
      where.noteKind = noteType.noteKind;
      where.noteSide = noteType.noteSide;
    }
    const notes = await prisma.creditDebitNote.findMany({
      where,
      orderBy: [{ noteDate: 'desc' }, { createdAt: 'desc' }]
    });
    res.json({ notes });
  } catch (error) {
    next(error);
  }
});

async function resolveAdjustBillLink(userId, noteSide, body) {
  const adjustBillNumber = optionalString(body.adjustBillNumber) || optionalString(body.refBillNumber);
  let adjustBillId = optionalString(body.adjustBillId);
  if (adjustBillId) {
    return { adjustBillId, adjustBillNumber };
  }
  if (!adjustBillNumber) {
    return { adjustBillId: null, adjustBillNumber: null };
  }

  const numeric = parseInt(adjustBillNumber, 10);
  if (noteSide === 'sales' && Number.isFinite(numeric)) {
    const order = await prisma.order.findFirst({
      where: {
        userId,
        OR: [{ typeBillNumber: numeric }, { invoiceNumber: numeric }]
      },
      select: { id: true }
    });
    if (order) {
      return { adjustBillId: order.id, adjustBillNumber };
    }
  }

  if (noteSide === 'purchase' || noteSide === 'tds') {
    const purchaseBill = await prisma.purchaseBill.findFirst({
      where: {
        userId,
        OR: [
          { billNumber: adjustBillNumber },
          ...(Number.isFinite(numeric) ? [{ typeBillNumber: numeric }] : [])
        ]
      },
      select: { id: true }
    });
    if (purchaseBill) {
      return { adjustBillId: purchaseBill.id, adjustBillNumber };
    }
  }

  return { adjustBillId: null, adjustBillNumber };
}

router.post('/', authenticateToken, requireActiveSubscription, [
  body('noteType').notEmpty(),
  body('partyName').optional().trim()
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const userId = req.user.userId;
    const noteType = parseNoteType(req.body.noteType);
    if (!noteType) {
      return res.status(400).json({ error: 'Invalid note type' });
    }

    const [party, businessState, companyName, billLink] = await Promise.all([
      resolveParty(userId, noteType, req.body),
      getBusinessState(userId),
      getCompanyName(userId),
      resolveAdjustBillLink(userId, noteType.noteSide, req.body)
    ]);

    const payload = stampTdsNote(normalizePayload({
      ...req.body,
      companyName: req.body.companyName || companyName,
      saleAccount: req.body.saleAccount || postingSaleOrPurchaseAccount(noteType.series)
    }, businessState), noteType);

    const note = await prisma.$transaction(async (tx) => {
      const voucherNumber = await allocateNextVoucherNumber(tx, userId, noteType.noteKind, noteType.noteSide);
      return tx.creditDebitNote.create({
        data: {
          userId,
          noteKind: noteType.noteKind,
          noteSide: noteType.noteSide,
          voucherNumber,
          noteNumber: optionalString(req.body.noteNumber) || formatNoteNumber(noteType.series, voucherNumber),
          ...party,
          ...payload,
          ...billLink
        }
      });
    });

    res.status(201).json({ note });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const note = await prisma.creditDebitNote.findFirst({
      where: { id: req.params.id, userId: req.user.userId }
    });
    if (!note) return res.status(404).json({ error: 'Note not found' });
    res.json({ note });
  } catch (error) {
    next(error);
  }
});

router.put('/:id', authenticateToken, requireActiveSubscription, [
  body('noteType').optional().notEmpty(),
  body('partyName').optional().trim()
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const existing = await prisma.creditDebitNote.findFirst({
      where: { id: req.params.id, userId: req.user.userId }
    });
    if (!existing) return res.status(404).json({ error: 'Note not found' });
    if (existing.einvoiceIrn && existing.einvoiceStatus !== 'cancelled') {
      const sameDay = (left, right) => new Date(left).toISOString().slice(0, 10) === new Date(right || left).toISOString().slice(0, 10);
      const moneyMoved = (left, right) => Math.abs(Number(left) - Number(right)) > 0.05;
      const changed = existing.partyName !== (req.body.partyName || existing.partyName)
        || !sameDay(existing.noteDate, req.body.noteDate)
        || moneyMoved(existing.taxableAmount, req.body.taxableAmount ?? existing.taxableAmount)
        || moneyMoved(existing.netAmount, req.body.netAmount ?? existing.netAmount)
        || String(existing.hsnSac || '') !== String(req.body.hsnSac != null ? req.body.hsnSac : (existing.hsnSac || ''));
      if (changed) {
        return res.status(409).json({
          error: `This note has IRN ${existing.einvoiceIrn}. Party, date, HSN and amounts stay locked until that IRN is cancelled.`
        });
      }
    }

    const noteType = parseNoteType(req.body.noteType || `${existing.noteKind}_note_${existing.noteSide}`);
    if (!noteType) {
      return res.status(400).json({ error: 'Invalid note type' });
    }

    const [party, businessState, companyName, billLink] = await Promise.all([
      resolveParty(req.user.userId, noteType, req.body),
      getBusinessState(req.user.userId),
      getCompanyName(req.user.userId),
      resolveAdjustBillLink(req.user.userId, noteType.noteSide, req.body)
    ]);

    const payload = stampTdsNote(normalizePayload({
      ...req.body,
      companyName: req.body.companyName || existing.companyName || companyName,
      saleAccount: req.body.saleAccount || existing.saleAccount || postingSaleOrPurchaseAccount(noteType.series)
    }, businessState), noteType);

    const note = await prisma.creditDebitNote.update({
      where: { id: existing.id },
      data: {
        noteKind: noteType.noteKind,
        noteSide: noteType.noteSide,
        noteNumber: optionalString(req.body.noteNumber) || existing.noteNumber || formatNoteNumber(noteType.series, existing.voucherNumber),
        ...party,
        ...payload,
        ...billLink
      }
    });

    res.json({ note });
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const existing = await prisma.creditDebitNote.findFirst({
      where: { id: req.params.id, userId: req.user.userId }
    });
    if (!existing) return res.status(404).json({ error: 'Note not found' });
    if (existing.einvoiceIrn && existing.einvoiceStatus !== 'cancelled') {
      return res.status(409).json({ error: `This note has IRN ${existing.einvoiceIrn}. Cancel that IRN before deleting the note.` });
    }
    const block = await bankAdjustmentBlock(prisma, req.user.userId, existing.id);
    if (block) return res.status(409).json({ error: block });
    await prisma.creditDebitNote.delete({ where: { id: existing.id } });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
