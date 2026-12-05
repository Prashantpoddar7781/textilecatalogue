import express from 'express';
import { PrismaClient } from '@prisma/client';
import { body, validationResult } from 'express-validator';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import {
  calculateGreyPurchaseTotals,
  getStateCodeFromName,
  getStateFromGstin,
  knownStateCode,
  INDIAN_STATES
} from '../utils/gstCalculation.js';
import { ensureMillParty, resolveSupplierForEntry } from '../utils/partyMaster.js';
import { bankAdjustmentBlock } from '../utils/voucherDelete.js';
import { postedBillRupee, roundMoney, roundRupee, roundTdsRupee } from '../utils/orderBilling.js';
import { resolvePartyPan, suggestTdsPercentFromPan } from '../utils/tds.js';
import { normalizeWorkLines } from './workDespatches.js';
import { getGstDefaultsForTransactionType } from '../constants/erpTransactionTypes.js';
import {
  attributeLinesToSources,
  linkBehaviour,
  listPendingSources,
  loadSourcesByIds,
  seedLinesFromSources
} from '../services/documentLinkEngine.js';
import { nextNumberByType } from '../utils/seriesVoucherNumbers.js';

const router = express.Router();
const prisma = new PrismaClient();

const REC_TYPES = [
  'WORK REC. BILL',
  'WORK REC. CHALLAN',
  'WORK REC. BILLS',
  'WORK REC LACE CHALLAN',
  'WORK REC. LACE BILLS',
  'WORK REC. LACE SUIT BILLS',
  'WORK REC. SUIT BILLS'
];

const optionalString = (value) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
};

const optionalNumber = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

async function getCompanyContext(userId) {
  const [user, profile] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true, firmName: true } }),
    prisma.businessProfile.findUnique({ where: { userId } })
  ]);
  return {
    companyName: profile?.tradeName || profile?.legalName || user?.firmName || user?.name || '',
    businessState: profile?.state || null,
    companyGstRate: Number(profile?.defaultGstRate) || 5,
    companyHsnCode: profile?.defaultHsnCode || null
  };
}

/** GST % and HSN/SAC for a receipt series, from the Transaction Types master. */
function typeGstDefaults(transactionType, ctx) {
  return getGstDefaultsForTransactionType(
    transactionType || REC_TYPES[0],
    ctx.companyGstRate,
    ctx.companyHsnCode
  );
}

function resolvePlaceOfSupply({ partyGstin, placeOfSupply, stateCode }) {
  const fromPlace = knownStateCode(placeOfSupply);
  if (fromPlace) return getStateFromGstin(fromPlace).stateName;
  const fromCode = knownStateCode(stateCode);
  if (fromCode) return getStateFromGstin(fromCode).stateName;
  const fromGst = getStateFromGstin(partyGstin);
  if (fromGst.stateName) return fromGst.stateName;
  return optionalString(placeOfSupply);
}

function resolveTdsFields({ tdsOnAmtInput, tdsPercentInput, taxableAmount, invoiceValue }) {
  const tdsPercent = optionalNumber(tdsPercentInput) || 0;
  const rawOnAmt = optionalNumber(tdsOnAmtInput);
  const tdsOnAmt = (rawOnAmt != null && rawOnAmt > 0)
    ? rawOnAmt
    : roundMoney(taxableAmount || 0);
  const tdsAmount = roundTdsRupee(tdsOnAmt * tdsPercent / 100);
  const netAfterTds = roundMoney((optionalNumber(invoiceValue) || 0) - tdsAmount);
  return { tdsOnAmt, tdsPercent, tdsAmount, netAfterTds };
}

function computeReceiptTotals(reqBody, lineItems, ctx, despatch = null) {
  const grossAmount = roundMoney(
    optionalNumber(reqBody.grossAmount)
    ?? lineItems.reduce((s, r) => s + (Number(r.amount) || 0), 0)
  );
  const placeOfSupply = resolvePlaceOfSupply({
    partyGstin: optionalString(reqBody.partyGstin) || despatch?.partyGstin,
    placeOfSupply: reqBody.placeOfSupply || despatch?.placeOfSupply,
    stateCode: reqBody.stateCode || despatch?.stateCode
  });
  const partyGstin = optionalString(reqBody.partyGstin) || despatch?.partyGstin;
  const totals = calculateGreyPurchaseTotals({
    grossAmount,
    discountPercent: optionalNumber(reqBody.discountPercent) ?? 0,
    discountAmount: optionalNumber(reqBody.discountAmount),
    otherAddBefore: optionalNumber(reqBody.otherAdd) ?? 0,
    otherLessBefore: optionalNumber(reqBody.otherLess) ?? 0,
    otherAddAfter: 0,
    otherLessAfter: 0,
    gstRate: reqBody.gstRate ?? typeGstDefaults(optionalString(reqBody.transactionType), ctx).gstRate,
    gstType: reqBody.gstType,
    placeOfSupply,
    businessState: ctx.businessState,
    partyGstin,
    stateCode: reqBody.stateCode || despatch?.stateCode
  });

  const invoiceValue = roundRupee(totals.netAmount);
  const { tdsOnAmt, tdsPercent, tdsAmount, netAfterTds } = resolveTdsFields({
    tdsOnAmtInput: reqBody.tdsOnAmt,
    tdsPercentInput: reqBody.tdsPercent,
    taxableAmount: totals.taxableAmount,
    invoiceValue
  });

  return {
    ...totals,
    grossAmount,
    placeOfSupply: totals.placeOfSupply || placeOfSupply,
    partyGstin,
    tdsOnAmt,
    tdsPercent,
    tdsAmount,
    invoiceValue,
    netAfterTds
  };
}

function lineAgg(lineItems) {
  return {
    totalPcs: roundMoney(lineItems.reduce((s, r) => s + (Number(r.pcs) || 0), 0)),
    totalMts: roundMoney(lineItems.reduce((s, r) => s + (Number(r.mtsQty) || 0), 0)),
    totalFresh: roundMoney(lineItems.reduce((s, r) => s + (Number(r.fresh) || 0), 0))
  };
}

router.get('/meta', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const ctx = await getCompanyContext(userId);
    const numberRows = await prisma.workReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: { transactionType: true, voucherNo: true }
    });
    const nextByType = nextNumberByType(numberRows, REC_TYPES, row => row.voucherNo);
    const [customers, suppliers] = await Promise.all([
      prisma.customer.findMany({
        where: { userId },
        orderBy: { organizationName: 'asc' },
        select: {
          organizationName: true,
          gstNumber: true,
          state: true,
          agentName: true,
          accountType: true,
          address: true,
          city: true,
          dhara: true,
          discountRate: true,
          graceDays: true,
          interestRate: true,
          panNumber: true
        }
      }),
      prisma.supplier.findMany({
        where: { userId },
        orderBy: { name: 'asc' },
        select: {
          name: true,
          gstNumber: true,
          state: true,
          brokerName: true,
          accountType: true,
          address: true,
          city: true,
          dhara: true,
          graceDays: true,
          interestRate: true,
          panNumber: true
        }
      })
    ]);
    const parties = [
      ...customers.map(c => {
        const pan = resolvePartyPan({ panNumber: c.panNumber, gstNumber: c.gstNumber });
        return {
          name: c.organizationName,
          gstNumber: c.gstNumber,
          state: c.state,
          brokerName: c.agentName,
          accountType: c.accountType,
          address: c.address,
          city: c.city,
          dhara: c.dhara ?? c.discountRate,
          graceDays: c.graceDays,
          interestRate: c.interestRate,
          suggestedTdsPercent: suggestTdsPercentFromPan(pan)
        };
      }),
      ...suppliers.map(s => {
        const pan = resolvePartyPan({ panNumber: s.panNumber, gstNumber: s.gstNumber });
        return {
          name: s.name,
          gstNumber: s.gstNumber,
          state: s.state,
          brokerName: s.brokerName,
          accountType: s.accountType,
          address: s.address,
          city: s.city,
          dhara: s.dhara,
          graceDays: s.graceDays,
          interestRate: s.interestRate,
          suggestedTdsPercent: suggestTdsPercentFromPan(pan)
        };
      })
    ].filter(p => p.name);

    res.json({
      ...ctx,
      nextVoucherNo: nextByType[REC_TYPES[0]] || 1,
      nextByType,
      transactionTypes: REC_TYPES,
      states: INDIAN_STATES,
      parties,
      // Per series, so a challan seeds the master's 0% while a bill seeds 5%.
      gstDefaultsByType: REC_TYPES.reduce((acc, type) => {
        acc[type] = typeGstDefaults(type, ctx);
        return acc;
      }, {}),
      linkBehaviourByType: REC_TYPES.reduce((acc, type) => {
        acc[type] = linkBehaviour(type);
        return acc;
      }, {})
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Pending source documents for this receipt, driven by the master's PREVIOUS LINK.
 * Several may be picked for one bill.
 */
router.get('/pending-sources', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const transactionType = optionalString(req.query.transactionType) || REC_TYPES[0];
    const result = await listPendingSources({
      userId: req.user.userId,
      targetSeries: transactionType,
      partyName: optionalString(req.query.partyName),
      excludeTargetId: optionalString(req.query.excludeId)
    });
    res.json({
      ...result,
      behaviour: linkBehaviour(transactionType)
    });
  } catch (error) {
    next(error);
  }
});

/** Seeds receipt lines from the picked challans, each line tagged with its source. */
router.post('/seed-from-sources', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const transactionType = optionalString(req.body.transactionType) || REC_TYPES[0];
    const ids = Array.isArray(req.body.sourceDespatchIds) ? req.body.sourceDespatchIds : [];
    const sources = await loadSourcesByIds({
      userId: req.user.userId,
      targetSeries: transactionType,
      ids,
      excludeTargetId: optionalString(req.body.excludeId)
    });
    res.json({
      sources,
      lineItems: normalizeWorkLines(seedLinesFromSources(sources), { billOnFresh: true })
    });
  } catch (error) {
    next(error);
  }
});

router.post('/calculate', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const ctx = await getCompanyContext(req.user.userId);
    const lineItems = normalizeWorkLines(req.body.lineItems, { billOnFresh: true });
    const totals = computeReceiptTotals(req.body, lineItems, ctx);
    const agg = lineAgg(lineItems);
    res.json({
      lineItems,
      totals: {
        ...totals,
        ...agg,
        invoiceValue: totals.invoiceValue,
        netAmount: totals.invoiceValue
      }
    });
  } catch (error) {
    next(error);
  }
});

router.get('/report', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const fromDate = optionalString(req.query.fromDate);
    const toDate = optionalString(req.query.toDate);
    const partyName = optionalString(req.query.partyName);
    const ctx = await getCompanyContext(userId);

    const where = { userId, status: { not: 'cancelled' } };
    if (partyName) where.partyName = { contains: partyName, mode: 'insensitive' };
    if (fromDate || toDate) {
      where.receiptDate = {};
      if (fromDate) where.receiptDate.gte = new Date(fromDate);
      if (toDate) {
        const end = new Date(toDate);
        end.setHours(23, 59, 59, 999);
        where.receiptDate.lte = end;
      }
    }

    const receipts = await prisma.workReceipt.findMany({
      where,
      include: { workDespatch: { select: { challanNo: true, despatchDate: true } } },
      orderBy: [{ partyName: 'asc' }, { receiptDate: 'asc' }, { createdAt: 'asc' }]
    });

    const rows = [];
    for (const receipt of receipts) {
      const lines = Array.isArray(receipt.lineItems) ? receipt.lineItems : [];
      const invoiceValue = postedBillRupee(receipt.invoiceValue || 0);
      let tdsAmount = roundTdsRupee(receipt.tdsAmount || 0);
      const tdsPercent = Number(receipt.tdsPercent) || 0;
      if (tdsAmount <= 0 && tdsPercent > 0) {
        const base = roundMoney(receipt.tdsOnAmt || receipt.taxableAmount || receipt.grossAmount || 0);
        tdsAmount = roundTdsRupee(base * tdsPercent / 100);
      }
      const netAfterTds = roundMoney(invoiceValue - tdsAmount);

      if (!lines.length) {
        rows.push({
          id: receipt.id,
          receiptId: receipt.id,
          partyName: receipt.partyName,
          date: receipt.receiptDate,
          billNo: receipt.billNo || receipt.voucherNo,
          challanNo: receipt.challanNo || receipt.workDespatch?.challanNo,
          despChallan: receipt.workDespatch?.challanNo,
          itemName: '-',
          jobType: receipt.workType || '-',
          recPcs: receipt.totalPcs,
          recMts: receipt.totalMts,
          plain: 0,
          sec: 0,
          lost: 0,
          lace: 0,
          fresh: receipt.totalFresh || receipt.totalPcs,
          rate: 0,
          amount: receipt.grossAmount || receipt.taxableAmount,
          taxableAmount: receipt.taxableAmount,
          invoiceValue,
          tdsAmount,
          netAfterTds
        });
        continue;
      }
      for (const line of lines) {
        const pcs = Number(line.pcs) || 0;
        const plain = Number(line.plain) || 0;
        const sec = Number(line.sec) || 0;
        const lost = Number(line.lost) || 0;
        const lace = Number(line.lace) || 0;
        const fresh = Number(line.fresh) != null && line.fresh !== ''
          ? Number(line.fresh)
          : Math.max(0, pcs - plain - sec - lost - lace);
        rows.push({
          id: `${receipt.id}-${line.lineNo || line.itemName}`,
          receiptId: receipt.id,
          partyName: receipt.partyName,
          date: receipt.receiptDate,
          billNo: receipt.billNo || receipt.voucherNo,
          challanNo: receipt.challanNo || receipt.workDespatch?.challanNo,
          // A bill may cover several challans, so each line reports its own.
          despChallan: line.sourceChallanNo || receipt.workDespatch?.challanNo,
          itemName: line.itemName || '-',
          jobType: line.jobType || receipt.workType || '-',
          recPcs: pcs,
          recMts: Number(line.mtsQty) || 0,
          plain,
          sec,
          lost,
          lace,
          fresh,
          rate: Number(line.rate) || 0,
          amount: Number(line.amount) || 0,
          taxableAmount: Number(line.taxableValue) || Number(line.amount) || 0,
          invoiceValue,
          tdsAmount,
          netAfterTds
        });
      }
    }

    const totals = {
      recPcs: roundMoney(rows.reduce((s, r) => s + (Number(r.recPcs) || 0), 0)),
      recMts: roundMoney(rows.reduce((s, r) => s + (Number(r.recMts) || 0), 0)),
      plain: roundMoney(rows.reduce((s, r) => s + (Number(r.plain) || 0), 0)),
      sec: roundMoney(rows.reduce((s, r) => s + (Number(r.sec) || 0), 0)),
      lost: roundMoney(rows.reduce((s, r) => s + (Number(r.lost) || 0), 0)),
      lace: roundMoney(rows.reduce((s, r) => s + (Number(r.lace) || 0), 0)),
      fresh: roundMoney(rows.reduce((s, r) => s + (Number(r.fresh) || 0), 0)),
      amount: roundMoney(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0)),
      taxableAmount: roundMoney(receipts.reduce((s, r) => s + (Number(r.taxableAmount) || 0), 0)),
      invoiceValue: receipts.reduce((s, r) => s + postedBillRupee(r.invoiceValue || 0), 0),
      tdsAmount: receipts.reduce((s, r) => s + roundTdsRupee(r.tdsAmount || 0), 0),
      netAfterTds: receipts.reduce((s, r) => {
        const inv = postedBillRupee(r.invoiceValue || 0);
        const tds = roundTdsRupee(r.tdsAmount || 0);
        return s + roundMoney(inv - tds);
      }, 0)
    };

    res.json({
      companyName: ctx.companyName,
      fromDate,
      toDate,
      reportDate: new Date().toISOString(),
      rows,
      totals
    });
  } catch (error) {
    next(error);
  }
});

router.get('/', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const entries = await prisma.workReceipt.findMany({
      where: { userId: req.user.userId, status: { not: 'cancelled' } },
      include: { workDespatch: true },
      orderBy: [{ receiptDate: 'desc' }, { createdAt: 'desc' }],
      take: 100
    });
    res.json({ entries });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const entry = await prisma.workReceipt.findFirst({
      where: { id: req.params.id, userId: req.user.userId },
      include: { workDespatch: true }
    });
    if (!entry) return res.status(404).json({ error: 'Work receipt not found' });

    // Rehydrate every challan this bill covers so the edit screen can re-tick them,
    // excluding this receipt's own consumption from their pending.
    const ids = (entry.sourceDespatchIds?.length
      ? entry.sourceDespatchIds
      : (entry.workDespatchId ? [entry.workDespatchId] : [])
    ).filter(Boolean);
    const sources = await loadSourcesByIds({
      userId: req.user.userId,
      targetSeries: entry.transactionType,
      ids,
      excludeTargetId: entry.id
    });
    res.json({ entry, sources });
  } catch (error) {
    next(error);
  }
});

/** Every despatch id this receipt claims, from the multi-select or the legacy single field. */
function requestedSourceIds(reqBody) {
  const many = Array.isArray(reqBody.sourceDespatchIds) ? reqBody.sourceDespatchIds : [];
  const ids = many.map(id => optionalString(id)).filter(Boolean);
  const single = optionalString(reqBody.workDespatchId);
  if (single && !ids.includes(single)) ids.unshift(single);
  for (const line of Array.isArray(reqBody.lineItems) ? reqBody.lineItems : []) {
    const lineId = optionalString(line?.sourceDespatchId);
    if (lineId && !ids.includes(lineId)) ids.push(lineId);
    for (const alloc of Array.isArray(line?.sourceAllocations) ? line.sourceAllocations : []) {
      const allocId = optionalString(alloc?.sourceDespatchId);
      if (allocId && !ids.includes(allocId)) ids.push(allocId);
    }
  }
  return Array.from(new Set(ids));
}

async function saveReceipt(req, res, existing = null) {
  const userId = req.user.userId;
  const ctx = await getCompanyContext(userId);
  const transactionType = optionalString(req.body.transactionType) || REC_TYPES[0];
  const ids = requestedSourceIds(req.body);
  let sources = [];
  if (ids.length) {
    sources = await loadSourcesByIds({
      userId,
      targetSeries: transactionType,
      ids,
      excludeTargetId: existing?.id || null
    });
    if (sources.length !== ids.length) {
      return res.status(404).json({ error: 'One or more work desp challans could not be found.' });
    }
    const parties = Array.from(new Set(sources.map(source => String(source.partyName || '').trim().toUpperCase())));
    if (parties.length > 1) {
      return res.status(400).json({
        error: 'All picked challans must belong to the same party.'
      });
    }
  }

  const primary = sources[0] || null;
  const lineItems = normalizeWorkLines(req.body.lineItems, { billOnFresh: true });
  if (!lineItems.length) {
    return res.status(400).json({ error: 'Add at least one received item line.' });
  }

  const attributed = attributeLinesToSources({ lines: lineItems, sources });
  if (attributed.errors.length) {
    return res.status(400).json({ error: attributed.errors.join(' ') });
  }
  // Each picked line deducts its own pcs, including two prices from one challan.
  const taggedLines = attributed.lines.map(line => {
    if (!line.sourceDespatchId) return { ...line, sourceAllocations: [] };
    const allocs = Array.isArray(line.sourceAllocations)
      ? line.sourceAllocations.filter(alloc => alloc?.sourceDespatchId)
      : [];
    if (allocs.length > 1) return line;
    return {
      ...line,
      sourceAllocations: [{
        sourceDespatchId: line.sourceDespatchId,
        sourceChallanNo: line.sourceChallanNo || null,
        sourceLineNo: line.sourceLineNo ?? null,
        pcs: roundMoney(line.pcs),
        mtsQty: roundMoney(line.mtsQty)
      }]
    };
  });

  const agg = lineAgg(taggedLines);
  const totals = computeReceiptTotals(req.body, taggedLines, ctx, primary);
  const partyName = optionalString(req.body.partyName) || primary?.partyName;
  if (!partyName) {
    return res.status(400).json({ error: 'Party is required.' });
  }

  await ensureMillParty(prisma, userId, partyName);
  await resolveSupplierForEntry(prisma, userId, {
    partyName,
    partyGstin: totals.partyGstin,
    placeOfSupply: totals.placeOfSupply,
    transactionType
  });

  const coveredChallans = sources
    .map(source => source.documentNo)
    .filter(Boolean)
    .join(', ');

  const data = {
    workDespatchId: primary?.sourceId || null,
    sourceDespatchIds: sources.map(source => source.sourceId),
    companyName: optionalString(req.body.companyName) || primary?.companyName || ctx.companyName,
    transactionType,
    partyName,
    partyGstin: totals.partyGstin,
    placeOfSupply: totals.placeOfSupply,
    stateCode: totals.stateCode || getStateCodeFromName(totals.placeOfSupply) || primary?.stateCode,
    gstType: totals.gstTypeLabel || totals.gstType || primary?.gstType,
    challanNo: optionalString(req.body.challanNo) || coveredChallans || primary?.documentNo,
    receiptDate: req.body.receiptDate ? new Date(req.body.receiptDate) : (existing?.receiptDate || new Date()),
    brokerName: optionalString(req.body.brokerName) || primary?.brokerName,
    vehicleNo: optionalString(req.body.vehicleNo),
    workType: optionalString(req.body.workType) || primary?.workType,
    hsnCode: optionalString(req.body.hsnCode) || typeGstDefaults(transactionType, ctx).hsnCode,
    remarks: optionalString(req.body.remarks),
    receivedBy: optionalString(req.body.receivedBy),
    billNo: optionalString(req.body.billNo),
    lineItems: taggedLines,
    totalPcs: agg.totalPcs,
    totalMts: agg.totalMts,
    totalFresh: agg.totalFresh,
    grossAmount: totals.grossAmount,
    discountPercent: totals.discountPercent,
    discountAmount: totals.discountAmount,
    otherLess: totals.otherLessBefore,
    otherAdd: totals.otherAddBefore,
    taxableAmount: totals.taxableAmount,
    gstRate: totals.gstRate,
    cgstRate: totals.cgstRate,
    cgstAmount: totals.cgstAmount,
    sgstRate: totals.sgstRate,
    sgstAmount: totals.sgstAmount,
    igstRate: totals.igstRate,
    igstAmount: totals.igstAmount,
    invoiceValue: totals.invoiceValue,
    tdsOnAmt: totals.tdsOnAmt,
    tdsPercent: totals.tdsPercent,
    tdsAmount: totals.tdsAmount,
    netAfterTds: totals.netAfterTds
  };

  if (existing) {
    const entry = await prisma.workReceipt.update({
      where: { id: existing.id },
      data,
      include: { workDespatch: true }
    });
    return res.json({ entry });
  }

  let voucherNo = optionalNumber(req.body.voucherNo);
  if (voucherNo == null) {
    const numberRows = await prisma.workReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: { transactionType: true, voucherNo: true }
    });
    voucherNo = nextNumberByType(numberRows, [transactionType], row => row.voucherNo)[transactionType] || 1;
  }
  const entry = await prisma.workReceipt.create({
    data: {
      userId,
      voucherNo,
      ...data
    },
    include: { workDespatch: true }
  });
  return res.status(201).json({ entry });
}

router.post('/', authenticateToken, requireActiveSubscription, [
  body('partyName').trim().notEmpty().withMessage('Party is required')
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    await saveReceipt(req, res, null);
  } catch (error) {
    next(error);
  }
});

router.put('/:id', authenticateToken, requireActiveSubscription, [
  body('partyName').trim().notEmpty().withMessage('Party is required')
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    const existing = await prisma.workReceipt.findFirst({
      where: { id: req.params.id, userId: req.user.userId, status: { not: 'cancelled' } }
    });
    if (!existing) return res.status(404).json({ error: 'Work receipt not found' });
    await saveReceipt(req, res, existing);
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', authenticateToken, requireActiveSubscription, async (req, res, next) => {
  try {
    const existing = await prisma.workReceipt.findFirst({
      where: { id: req.params.id, userId: req.user.userId }
    });
    if (!existing) return res.status(404).json({ error: 'Work receipt not found' });
    const block = await bankAdjustmentBlock(prisma, req.user.userId, existing.id);
    if (block) return res.status(409).json({ error: block });
    await prisma.workReceipt.delete({ where: { id: existing.id } });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
