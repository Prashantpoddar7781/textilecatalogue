import express from 'express';
import sharp from 'sharp';
import { randomBytes } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import { isR2Configured, uploadObject } from '../services/r2Storage.js';
import {
  FLOW_SECTIONS,
  SECTION_KEYS,
  costSummary,
  defaultSuitPcs,
  dyeingCharge,
  lineAmount,
  lineMtrs,
  perPiece,
  purchaseLineCosts,
  purchaseTotals,
  receivedLineValue,
  round2
} from '../utils/stockFlowCost.js';

/**
 * Entire stock and cost workflow: fabric purchase, fabric receipt, dupatta
 * dyeing, and job work (khatawala). These are tracking entries only. Nothing
 * here posts to a ledger, GST, outstanding, or ERP stock.
 */
const router = express.Router();
const prisma = new PrismaClient();
const guard = [authenticateToken, requireActiveSubscription];
const EPS = 0.001;

class FlowError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error instanceof FlowError) return res.status(error.status).json({ error: error.message });
    next(error);
  }
};

const text = (value, max = 120) => {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, max) : '';
};
const pos = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const newId = () => randomBytes(5).toString('hex');
const asArray = (value) => (Array.isArray(value) ? value : []);
const sum = (list, pick) => round2(list.reduce((total, item) => total + (Number(pick(item)) || 0), 0));
const ymd = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');

function dateOnly(value) {
  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return null;
  const date = new Date(`${match[1]}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function uniqueSorted(values) {
  const seen = new Map();
  for (const value of values) {
    const clean = text(value, 160);
    if (clean && !seen.has(clean.toUpperCase())) seen.set(clean.toUpperCase(), clean);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

function cleanPhotos(value) {
  const ok = (src) => typeof src === 'string'
    && (/^https?:\/\//i.test(src) || (src.startsWith('data:image') && src.length <= 400000));
  return asArray(value).map(photo => {
    const url = typeof photo === 'string' ? photo : photo?.url;
    const thumb = typeof photo === 'string' ? photo : photo?.thumb;
    if (!ok(url)) return null;
    return { url, thumb: ok(thumb) ? thumb : url };
  }).filter(Boolean).slice(0, 12);
}

const photosOf = (row) => cleanPhotos(row?.photos);

function firstThumb(...rows) {
  for (const row of rows) {
    const photo = photosOf(row)[0];
    if (photo) return photo.thumb || photo.url;
  }
  return undefined;
}

async function nextNumber(model, field, userId) {
  const top = await prisma[model].findFirst({
    where: { userId },
    orderBy: { [field]: 'desc' },
    select: { [field]: true }
  });
  return (top?.[field] || 0) + 1;
}

async function createNumbered(model, field, userId, data) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const number = await nextNumber(model, field, userId);
    try {
      return await prisma[model].create({ data: { ...data, userId, [field]: number } });
    } catch (error) {
      if (error?.code !== 'P2002') throw error;
    }
  }
  throw new FlowError('Another entry took this number. Save again.');
}

// ---------- photos ----------

router.post('/photos', ...guard, handle(async (req, res) => {
  const raw = String(req.body?.image || '');
  const match = raw.match(/^data:image\/[a-z0-9+.-]+;base64,(.+)$/is);
  if (!match) throw new FlowError('Choose a photo (JPG or PNG).');
  const rotated = await sharp(Buffer.from(match[1], 'base64'), { failOn: 'none' }).rotate().toBuffer();
  const resize = (edge, quality) => sharp(rotated)
    .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality })
    .toBuffer();
  const thumb = await resize(360, 70);
  if (isR2Configured()) {
    const full = await resize(1800, 82);
    const base = `stock-flow/${req.user.userId}/${Date.now()}-${newId()}`;
    const [url, thumbUrl] = await Promise.all([
      uploadObject({ key: `${base}.jpg`, body: full, contentType: 'image/jpeg' }),
      uploadObject({ key: `${base}-thumb.jpg`, body: thumb, contentType: 'image/jpeg' })
    ]);
    return res.json({ photo: { url, thumb: thumbUrl } });
  }
  const small = await resize(1000, 70);
  res.json({
    photo: {
      url: `data:image/jpeg;base64,${small.toString('base64')}`,
      thumb: `data:image/jpeg;base64,${thumb.toString('base64')}`
    }
  });
}));

// ---------- shared lookups ----------

async function receivedByLine(userId, purchaseId, excludeReceiptId) {
  const receipts = await prisma.stockFlowReceipt.findMany({
    where: { userId, purchaseId, ...(excludeReceiptId ? { id: { not: excludeReceiptId } } : {}) },
    select: { lines: true }
  });
  const map = new Map();
  for (const receipt of receipts) {
    for (const line of asArray(receipt.lines)) {
      map.set(line.sourceLineId, round2((map.get(line.sourceLineId) || 0) + pos(line.pcs)));
    }
  }
  return map;
}

async function dyedByLine(userId, receiptId, excludeDyeingId) {
  const dyeings = await prisma.stockFlowDyeing.findMany({
    where: { userId, receiptId, ...(excludeDyeingId ? { id: { not: excludeDyeingId } } : {}) },
    select: { lines: true }
  });
  const map = new Map();
  for (const dyeing of dyeings) {
    for (const line of asArray(dyeing.lines)) {
      map.set(line.sourceLineId, round2((map.get(line.sourceLineId) || 0) + pos(line.pcs)));
    }
  }
  return map;
}

async function jobAllotted(userId, where, excludeJobId) {
  const jobs = await prisma.stockFlowJobWork.findMany({
    where: { userId, ...where, ...(excludeJobId ? { id: { not: excludeJobId } } : {}) },
    select: { totalPcs: true }
  });
  return sum(jobs, job => job.totalPcs);
}

function purchaseView(purchase, received = new Map(), receipts = []) {
  const lines = asArray(purchase.lines);
  const costs = purchaseLineCosts(lines, purchase.challanAmount);
  const view = lines.map((line, index) => {
    const got = received.get(line.id) || 0;
    return {
      ...line,
      receivedPcs: got,
      pendingPcs: round2(Math.max(0, (Number(line.pcs) || 0) - got)),
      costPerMtr: costs[index].costPerMtr,
      costPerPc: costs[index].costPerPc
    };
  });
  return {
    id: purchase.id,
    challanNo: purchase.challanNo,
    purchaseDate: ymd(purchase.purchaseDate),
    supplierName: purchase.supplierName,
    quality: purchase.quality,
    brokerName: purchase.brokerName,
    remark: purchase.remark,
    photos: photosOf(purchase),
    lines: view,
    grossAmount: purchase.grossAmount,
    discountPercent: purchase.discountPercent,
    discountAmount: purchase.discountAmount,
    taxableAmount: purchase.taxableAmount,
    gstPercent: purchase.gstPercent,
    gstAmount: purchase.gstAmount,
    roundOff: purchase.roundOff,
    challanAmount: purchase.challanAmount,
    amountTyped: purchase.amountTyped,
    suitPcs: purchase.suitPcs,
    perPieceCost: purchase.perPieceCost,
    orderedPcs: sum(view, line => line.pcs),
    receivedPcs: sum(view, line => line.receivedPcs),
    pendingPcs: sum(view, line => line.pendingPcs),
    receipts: receipts.map(row => ({
      id: row.id,
      receiptNo: row.receiptNo,
      receiptDate: ymd(row.receiptDate),
      suitPcs: row.suitPcs
    }))
  };
}

async function receiptView(receipt, { excludeDyeingId, excludeJobId } = {}) {
  const purchase = receipt.purchase
    || await prisma.stockFlowPurchase.findUnique({ where: { id: receipt.purchaseId } });
  const [received, dyed, allotted, dyeings] = await Promise.all([
    receivedByLine(receipt.userId, purchase.id),
    dyedByLine(receipt.userId, receipt.id, excludeDyeingId),
    jobAllotted(receipt.userId, { receiptId: receipt.id }, excludeJobId),
    prisma.stockFlowDyeing.findMany({
      where: { receiptId: receipt.id },
      orderBy: { dyeingNo: 'asc' },
      select: { id: true, dyeingNo: true, dyeingDate: true, dyedPcs: true, perDupattaCharge: true }
    })
  ]);
  const lines = asArray(receipt.lines).map(line => {
    const done = dyed.get(line.id) || 0;
    return {
      ...line,
      dyedPcs: done,
      dupattaPendingPcs: line.section === 'dupatta' ? round2(Math.max(0, (Number(line.pcs) || 0) - done)) : 0
    };
  });
  return {
    id: receipt.id,
    receiptNo: receipt.receiptNo,
    receiptDate: ymd(receipt.receiptDate),
    purchaseId: receipt.purchaseId,
    deliveryNo: receipt.deliveryNo,
    remark: receipt.remark,
    photos: photosOf(receipt),
    lines,
    receivedValue: receipt.receivedValue,
    suitPcs: receipt.suitPcs,
    perPieceCost: receipt.perPieceCost,
    purchase: purchaseView(purchase, received),
    summary: costSummary({ receiptLines: lines, suitPcs: receipt.suitPcs }),
    jobAllottedPcs: allotted,
    jobAvailablePcs: round2(Math.max(0, (Number(receipt.suitPcs) || 0) - allotted)),
    dyeings: dyeings.map(row => ({
      id: row.id,
      dyeingNo: row.dyeingNo,
      dyeingDate: ymd(row.dyeingDate),
      dyedPcs: row.dyedPcs,
      perDupattaCharge: row.perDupattaCharge
    }))
  };
}

function dyeingBrief(dyeing) {
  return {
    id: dyeing.id,
    dyeingNo: dyeing.dyeingNo,
    dyeingDate: ymd(dyeing.dyeingDate),
    receiptId: dyeing.receiptId,
    dyerName: dyeing.dyerName,
    remark: dyeing.remark,
    photos: photosOf(dyeing),
    lines: asArray(dyeing.lines),
    dyedPcs: dyeing.dyedPcs,
    dyedMtrs: dyeing.dyedMtrs,
    rate: dyeing.rate,
    per: dyeing.per,
    chargeAmount: dyeing.chargeAmount,
    gstPercent: dyeing.gstPercent,
    gstAmount: dyeing.gstAmount,
    totalCharge: dyeing.totalCharge,
    perDupattaCharge: dyeing.perDupattaCharge
  };
}

async function revalueJobs(tx, where) {
  const jobs = await tx.stockFlowJobWork.findMany({
    where,
    include: {
      receipt: { select: { perPieceCost: true } },
      dyeing: { select: { perDupattaCharge: true } }
    }
  });
  for (const job of jobs) {
    const carriedCost = round2((job.receipt?.perPieceCost || 0) + (job.dyeing?.perDupattaCharge || 0));
    if (carriedCost !== job.carriedCost) {
      await tx.stockFlowJobWork.update({ where: { id: job.id }, data: { carriedCost } });
    }
  }
}

/** A changed challan amount or rate flows into every receipt and job work after it. */
async function revaluePurchase(tx, purchaseId) {
  const purchase = await tx.stockFlowPurchase.findUnique({ where: { id: purchaseId } });
  if (!purchase) return;
  const sourceLines = asArray(purchase.lines);
  const costs = new Map(purchaseLineCosts(sourceLines, purchase.challanAmount).map(cost => [cost.id, cost]));
  const receipts = await tx.stockFlowReceipt.findMany({ where: { purchaseId } });
  for (const receipt of receipts) {
    const lines = asArray(receipt.lines).map(line => {
      const source = sourceLines.find(item => item.id === line.sourceLineId);
      const cost = costs.get(line.sourceLineId) || { costPerMtr: 0, costPerPc: 0 };
      return {
        ...line,
        section: source?.section || line.section,
        part: source?.part || line.part,
        orderedPcs: source?.pcs ?? line.orderedPcs,
        costPerMtr: cost.costPerMtr,
        costPerPc: cost.costPerPc,
        value: receivedLineValue({ pcs: line.pcs, mtrs: line.mtrs, costPerMtr: cost.costPerMtr, costPerPc: cost.costPerPc })
      };
    });
    const receivedValue = sum(lines, line => line.value);
    await tx.stockFlowReceipt.update({
      where: { id: receipt.id },
      data: { lines, receivedValue, perPieceCost: perPiece(receivedValue, receipt.suitPcs) }
    });
    await revalueJobs(tx, { receiptId: receipt.id });
  }
}

// ---------- meta ----------

router.get('/meta', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [purchases, dyeings, jobs, suppliers, items, nextReceiptNo, nextDyeingNo, nextJobNo] = await Promise.all([
    prisma.stockFlowPurchase.findMany({ where: { userId }, select: { supplierName: true, brokerName: true, quality: true } }),
    prisma.stockFlowDyeing.findMany({ where: { userId }, select: { dyerName: true } }),
    prisma.stockFlowJobWork.findMany({ where: { userId }, select: { allotments: true } }),
    prisma.supplier.findMany({ where: { userId }, select: { name: true, brokerName: true }, take: 3000 }),
    prisma.salesItemMaster.findMany({ where: { userId }, select: { name: true }, take: 3000 }),
    nextNumber('stockFlowReceipt', 'receiptNo', userId),
    nextNumber('stockFlowDyeing', 'dyeingNo', userId),
    nextNumber('stockFlowJobWork', 'jobNo', userId)
  ]);
  const khatas = [];
  const programs = [];
  for (const job of jobs) {
    for (const allotment of asArray(job.allotments)) {
      khatas.push(allotment.khataName);
      for (const program of asArray(allotment.programs)) programs.push(program.name);
    }
  }
  const erpNames = suppliers.map(row => row.name);
  res.json({
    suppliers: uniqueSorted([...purchases.map(row => row.supplierName), ...erpNames]),
    brokers: uniqueSorted([...purchases.map(row => row.brokerName), ...suppliers.map(row => row.brokerName)]),
    qualities: uniqueSorted([...purchases.map(row => row.quality), ...items.map(row => row.name)]),
    khatas: uniqueSorted([...khatas, ...erpNames]),
    dyers: uniqueSorted([...dyeings.map(row => row.dyerName), ...erpNames]),
    programs: uniqueSorted(programs),
    nextReceiptNo,
    nextDyeingNo,
    nextJobNo
  });
}));

// ---------- step 1: fabric purchase ----------

function cleanPurchaseLines(raw) {
  const lines = [];
  const ids = new Set();
  for (const item of asArray(raw)) {
    const section = SECTION_KEYS.includes(item?.section) ? item.section : null;
    if (!section) continue;
    const pcs = pos(item.pcs);
    const cut = pos(item.cut);
    const rate = pos(item.rate);
    if (!pcs && !cut && !rate) continue;
    const parts = FLOW_SECTIONS.find(row => row.key === section).parts;
    const wanted = text(item.part, 40).toUpperCase();
    const part = parts.includes(wanted) ? wanted : parts[0];
    const per = item.per === 'PCS' ? 'PCS' : 'M';
    const mtrs = lineMtrs(pcs, cut);
    let id = text(item.id, 40) || newId();
    if (ids.has(id)) id = newId();
    ids.add(id);
    lines.push({ id, section, part, pcs, cut, mtrs, rate, per, amount: lineAmount(pcs, mtrs, rate, per) });
  }
  return lines;
}

async function buildPurchase(userId, body, existing) {
  const supplierName = text(body.supplierName, 160);
  const challanNo = text(body.challanNo, 40);
  const purchaseDate = dateOnly(body.purchaseDate);
  if (!supplierName) throw new FlowError('Type the supplier name.');
  if (!challanNo) throw new FlowError('Type the challan number.');
  if (!purchaseDate) throw new FlowError('Choose the challan date.');
  const lines = cleanPurchaseLines(body.lines);
  if (!lines.length) throw new FlowError('Add at least one top, bottom or dupatta line with pcs and cut.');

  const duplicate = await prisma.stockFlowPurchase.findFirst({
    where: {
      userId,
      challanNo: { equals: challanNo, mode: 'insensitive' },
      supplierName: { equals: supplierName, mode: 'insensitive' },
      ...(existing ? { id: { not: existing.id } } : {})
    },
    select: { id: true }
  });
  if (duplicate) throw new FlowError(`Challan ${challanNo} of ${supplierName} is already entered.`);

  if (existing) {
    const received = await receivedByLine(userId, existing.id);
    for (const [lineId, pcs] of received) {
      if (!pcs) continue;
      const line = lines.find(row => row.id === lineId);
      const before = asArray(existing.lines).find(row => row.id === lineId);
      if (!line) {
        throw new FlowError(`${before?.part || 'A line'} is already received (${pcs} pcs), so it cannot be removed from this challan.`);
      }
      if (line.pcs + EPS < pcs) {
        throw new FlowError(`${line.part}: ${pcs} pcs are already received, so this line cannot be below ${pcs} pcs.`);
      }
    }
  }

  const discountPercent = pos(body.discountPercent);
  const gstPercent = pos(body.gstPercent);
  const amountTyped = Boolean(body.amountTyped) && body.challanAmount !== '' && body.challanAmount != null;
  const totals = purchaseTotals({
    lines,
    discountPercent,
    gstPercent,
    typedAmount: amountTyped ? pos(body.challanAmount) : null
  });
  const suitPcs = pos(body.suitPcs) || defaultSuitPcs(lines);
  return {
    challanNo,
    purchaseDate,
    supplierName,
    quality: text(body.quality, 120) || null,
    brokerName: text(body.brokerName, 120) || null,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos),
    lines,
    grossAmount: totals.grossAmount,
    discountPercent,
    discountAmount: totals.discountAmount,
    taxableAmount: totals.taxableAmount,
    gstPercent,
    gstAmount: totals.gstAmount,
    roundOff: totals.roundOff,
    challanAmount: totals.challanAmount,
    amountTyped,
    suitPcs,
    perPieceCost: perPiece(totals.challanAmount, suitPcs)
  };
}

router.get('/purchases', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [purchases, receipts] = await Promise.all([
    prisma.stockFlowPurchase.findMany({ where: { userId }, orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }] }),
    prisma.stockFlowReceipt.findMany({ where: { userId }, select: { purchaseId: true, lines: true } })
  ]);
  const byPurchase = new Map();
  for (const receipt of receipts) {
    const map = byPurchase.get(receipt.purchaseId) || new Map();
    for (const line of asArray(receipt.lines)) {
      map.set(line.sourceLineId, round2((map.get(line.sourceLineId) || 0) + pos(line.pcs)));
    }
    byPurchase.set(receipt.purchaseId, map);
  }
  let rows = purchases.map(purchase => {
    const view = purchaseView(purchase, byPurchase.get(purchase.id));
    return {
      id: view.id,
      challanNo: view.challanNo,
      purchaseDate: view.purchaseDate,
      supplierName: view.supplierName,
      quality: view.quality,
      challanAmount: view.challanAmount,
      suitPcs: view.suitPcs,
      perPieceCost: view.perPieceCost,
      orderedPcs: view.orderedPcs,
      receivedPcs: view.receivedPcs,
      pendingPcs: view.pendingPcs,
      thumb: firstThumb(purchase)
    };
  });
  if (req.query.pending === '1') rows = rows.filter(row => row.pendingPcs > EPS);
  res.json({ rows });
}));

router.get('/purchases/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const purchase = await prisma.stockFlowPurchase.findFirst({ where: { id: req.params.id, userId } });
  if (!purchase) throw new FlowError('Fabric purchase not found.', 404);
  const excludeReceiptId = text(req.query.receiptId, 40) || undefined;
  const [received, receipts] = await Promise.all([
    receivedByLine(userId, purchase.id, excludeReceiptId),
    prisma.stockFlowReceipt.findMany({
      where: { purchaseId: purchase.id },
      orderBy: { receiptNo: 'asc' },
      select: { id: true, receiptNo: true, receiptDate: true, suitPcs: true }
    })
  ]);
  res.json({ purchase: purchaseView(purchase, received, receipts) });
}));

router.post('/purchases', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildPurchase(userId, req.body || {}, null);
  const created = await prisma.stockFlowPurchase.create({ data: { ...data, userId } });
  res.status(201).json({ purchase: purchaseView(created) });
}));

router.put('/purchases/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowPurchase.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Fabric purchase not found.', 404);
  const data = await buildPurchase(userId, req.body || {}, existing);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.stockFlowPurchase.update({ where: { id: existing.id }, data });
    await revaluePurchase(tx, existing.id);
    return row;
  }, { timeout: 30000, maxWait: 10000 });
  res.json({ purchase: purchaseView(updated, await receivedByLine(userId, existing.id)) });
}));

router.delete('/purchases/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowPurchase.findFirst({ where: { id: req.params.id, userId }, select: { id: true } });
  if (!existing) throw new FlowError('Fabric purchase not found.', 404);
  const receipts = await prisma.stockFlowReceipt.count({ where: { purchaseId: existing.id } });
  if (receipts) throw new FlowError('This challan already has a fabric receipt. Delete that receipt first.', 409);
  await prisma.stockFlowPurchase.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- step 2: fabric receipt ----------

async function buildReceipt(userId, body, existing) {
  const purchaseId = existing ? existing.purchaseId : text(body.purchaseId, 40);
  if (!purchaseId) throw new FlowError('Import the fabric purchase challan first.');
  const purchase = await prisma.stockFlowPurchase.findFirst({ where: { id: purchaseId, userId } });
  if (!purchase) throw new FlowError('That fabric purchase challan was not found.', 404);
  const receiptDate = dateOnly(body.receiptDate);
  if (!receiptDate) throw new FlowError('Choose the receipt date.');

  const sourceLines = asArray(purchase.lines);
  const costs = new Map(purchaseLineCosts(sourceLines, purchase.challanAmount).map(cost => [cost.id, cost]));
  const received = await receivedByLine(userId, purchaseId, existing?.id);
  const keepIds = new Map(asArray(existing?.lines).map(line => [line.sourceLineId, line.id]));
  const lines = [];
  for (const item of asArray(body.lines)) {
    const source = sourceLines.find(line => line.id === item?.sourceLineId);
    if (!source) continue;
    const pcs = pos(item.pcs);
    if (!pcs) continue;
    if (lines.some(line => line.sourceLineId === source.id)) throw new FlowError(`${source.part} is listed twice.`);
    const pending = round2(Math.max(0, (Number(source.pcs) || 0) - (received.get(source.id) || 0)));
    if (pcs > pending + EPS) {
      throw new FlowError(`${source.part}: only ${pending} pcs are pending on challan ${purchase.challanNo}.`);
    }
    const cut = pos(item.cut) || Number(source.cut) || 0;
    const mtrs = lineMtrs(pcs, cut);
    const cost = costs.get(source.id) || { costPerMtr: 0, costPerPc: 0 };
    lines.push({
      id: keepIds.get(source.id) || newId(),
      sourceLineId: source.id,
      section: source.section,
      part: source.part,
      orderedPcs: source.pcs,
      pcs,
      cut,
      mtrs,
      costPerMtr: cost.costPerMtr,
      costPerPc: cost.costPerPc,
      value: receivedLineValue({ pcs, mtrs, costPerMtr: cost.costPerMtr, costPerPc: cost.costPerPc })
    });
  }
  if (!lines.length) throw new FlowError('Type the pcs received on at least one line.');
  const suitPcs = pos(body.suitPcs) || defaultSuitPcs(lines);

  if (existing) {
    const dyed = await dyedByLine(userId, existing.id);
    for (const [lineId, pcs] of dyed) {
      if (!pcs) continue;
      const line = lines.find(row => row.id === lineId);
      if (!line || line.pcs + EPS < pcs) {
        throw new FlowError(`${pcs} dupatta pcs of this receipt are already in dyeing, so the received dupatta cannot be below ${pcs}.`);
      }
    }
    const allotted = await jobAllotted(userId, { receiptId: existing.id });
    if (suitPcs + EPS < allotted) {
      throw new FlowError(`${allotted} pcs of this receipt are already given for job work, so suit pcs cannot be below ${allotted}.`);
    }
  }

  const receivedValue = sum(lines, line => line.value);
  return {
    receiptDate,
    purchaseId,
    deliveryNo: text(body.deliveryNo, 40) || null,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos),
    lines,
    receivedValue,
    suitPcs,
    perPieceCost: perPiece(receivedValue, suitPcs)
  };
}

router.get('/receipts', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [receipts, dyeings, jobs] = await Promise.all([
    prisma.stockFlowReceipt.findMany({
      where: { userId },
      include: { purchase: true },
      orderBy: [{ receiptDate: 'desc' }, { receiptNo: 'desc' }]
    }),
    prisma.stockFlowDyeing.findMany({ where: { userId }, select: { receiptId: true, lines: true } }),
    prisma.stockFlowJobWork.findMany({ where: { userId }, select: { receiptId: true, totalPcs: true } })
  ]);
  const dyedByReceipt = new Map();
  for (const dyeing of dyeings) {
    dyedByReceipt.set(dyeing.receiptId, round2((dyedByReceipt.get(dyeing.receiptId) || 0) + sum(asArray(dyeing.lines), line => line.pcs)));
  }
  const jobByReceipt = new Map();
  for (const job of jobs) jobByReceipt.set(job.receiptId, round2((jobByReceipt.get(job.receiptId) || 0) + (job.totalPcs || 0)));
  let rows = receipts.map(receipt => {
    const dupattaPcs = sum(asArray(receipt.lines).filter(line => line.section === 'dupatta'), line => line.pcs);
    return {
      id: receipt.id,
      receiptNo: receipt.receiptNo,
      receiptDate: ymd(receipt.receiptDate),
      challanNo: receipt.purchase.challanNo,
      supplierName: receipt.purchase.supplierName,
      quality: receipt.purchase.quality,
      suitPcs: receipt.suitPcs,
      perPieceCost: receipt.perPieceCost,
      receivedValue: receipt.receivedValue,
      dupattaPcs,
      dupattaPendingPcs: round2(Math.max(0, dupattaPcs - (dyedByReceipt.get(receipt.id) || 0))),
      jobAvailablePcs: round2(Math.max(0, receipt.suitPcs - (jobByReceipt.get(receipt.id) || 0))),
      thumb: firstThumb(receipt, receipt.purchase)
    };
  });
  if (req.query.forDyeing === '1') rows = rows.filter(row => row.dupattaPendingPcs > EPS);
  if (req.query.forJob === '1') rows = rows.filter(row => row.jobAvailablePcs > EPS);
  res.json({ rows });
}));

router.get('/receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const receipt = await prisma.stockFlowReceipt.findFirst({ where: { id: req.params.id, userId }, include: { purchase: true } });
  if (!receipt) throw new FlowError('Fabric receipt not found.', 404);
  const view = await receiptView(receipt, {
    excludeDyeingId: text(req.query.dyeingId, 40) || undefined,
    excludeJobId: text(req.query.jobWorkId, 40) || undefined
  });
  view.purchase = purchaseView(receipt.purchase, await receivedByLine(userId, receipt.purchaseId, receipt.id));
  res.json({ receipt: view });
}));

router.post('/receipts', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildReceipt(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowReceipt', 'receiptNo', userId, data);
  res.status(201).json({ receipt: { id: created.id, receiptNo: created.receiptNo } });
}));

router.put('/receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowReceipt.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Fabric receipt not found.', 404);
  const data = await buildReceipt(userId, req.body || {}, existing);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.stockFlowReceipt.update({ where: { id: existing.id }, data });
    await revalueJobs(tx, { receiptId: existing.id });
    return row;
  }, { timeout: 30000, maxWait: 10000 });
  res.json({ receipt: { id: updated.id, receiptNo: updated.receiptNo } });
}));

router.delete('/receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowReceipt.findFirst({ where: { id: req.params.id, userId }, select: { id: true } });
  if (!existing) throw new FlowError('Fabric receipt not found.', 404);
  const [dyeings, jobs] = await Promise.all([
    prisma.stockFlowDyeing.count({ where: { receiptId: existing.id } }),
    prisma.stockFlowJobWork.count({ where: { receiptId: existing.id } })
  ]);
  if (dyeings || jobs) {
    throw new FlowError('This receipt is already used in dupatta dyeing or job work. Delete those entries first.', 409);
  }
  await prisma.stockFlowReceipt.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- step 3: dupatta dyeing ----------

async function buildDyeing(userId, body, existing) {
  const receiptId = existing ? existing.receiptId : text(body.receiptId, 40);
  if (!receiptId) throw new FlowError('Import the fabric receipt first.');
  const receipt = await prisma.stockFlowReceipt.findFirst({ where: { id: receiptId, userId } });
  if (!receipt) throw new FlowError('That fabric receipt was not found.', 404);
  const dyeingDate = dateOnly(body.dyeingDate);
  if (!dyeingDate) throw new FlowError('Choose the dyeing date.');
  const sourceLines = asArray(receipt.lines).filter(line => line.section === 'dupatta');
  if (!sourceLines.length) throw new FlowError(`Receipt ${receipt.receiptNo} has no dupatta fabric.`);

  const dyed = await dyedByLine(userId, receiptId, existing?.id);
  const keepIds = new Map(asArray(existing?.lines).map(line => [line.sourceLineId, line.id]));
  const lines = [];
  for (const item of asArray(body.lines)) {
    const source = sourceLines.find(line => line.id === item?.sourceLineId);
    if (!source) continue;
    const pcs = pos(item.pcs);
    if (!pcs) continue;
    const pending = round2(Math.max(0, (Number(source.pcs) || 0) - (dyed.get(source.id) || 0)));
    if (pcs > pending + EPS) {
      throw new FlowError(`Only ${pending} dupatta pcs of receipt ${receipt.receiptNo} are pending for dyeing.`);
    }
    const cut = pos(item.cut) || Number(source.cut) || 0;
    lines.push({
      id: keepIds.get(source.id) || newId(),
      sourceLineId: source.id,
      part: source.part,
      receivedPcs: source.pcs,
      pcs,
      cut,
      mtrs: lineMtrs(pcs, cut)
    });
  }
  if (!lines.length) throw new FlowError('Type the dupatta pcs given for dyeing.');
  const dyedPcs = sum(lines, line => line.pcs);
  const dyedMtrs = sum(lines, line => line.mtrs);

  if (existing) {
    const allotted = await jobAllotted(userId, { dyeingId: existing.id });
    if (dyedPcs + EPS < allotted) {
      throw new FlowError(`${allotted} pcs of this dyeing are already given for job work, so dyed pcs cannot be below ${allotted}.`);
    }
  }

  const per = ['PCS', 'M', 'LUMP'].includes(body.per) ? body.per : 'PCS';
  const rate = per === 'LUMP' ? 0 : pos(body.rate);
  const gstPercent = pos(body.gstPercent);
  const charge = dyeingCharge({ rate, per, dyedPcs, dyedMtrs, lumpAmount: pos(body.chargeAmount), gstPercent });
  return {
    dyeingDate,
    receiptId,
    dyerName: text(body.dyerName, 160) || null,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos),
    lines,
    dyedPcs,
    dyedMtrs,
    rate,
    per,
    gstPercent,
    ...charge
  };
}

router.get('/dyeings', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [dyeings, jobs] = await Promise.all([
    prisma.stockFlowDyeing.findMany({
      where: { userId },
      include: { receipt: { include: { purchase: true } } },
      orderBy: [{ dyeingDate: 'desc' }, { dyeingNo: 'desc' }]
    }),
    prisma.stockFlowJobWork.findMany({ where: { userId }, select: { receiptId: true, dyeingId: true, totalPcs: true } })
  ]);
  const onReceipt = new Map();
  const onDyeing = new Map();
  for (const job of jobs) {
    onReceipt.set(job.receiptId, round2((onReceipt.get(job.receiptId) || 0) + (job.totalPcs || 0)));
    if (job.dyeingId) onDyeing.set(job.dyeingId, round2((onDyeing.get(job.dyeingId) || 0) + (job.totalPcs || 0)));
  }
  let rows = dyeings.map(dyeing => {
    const receiptLeft = Math.max(0, dyeing.receipt.suitPcs - (onReceipt.get(dyeing.receiptId) || 0));
    const dyeingLeft = Math.max(0, dyeing.dyedPcs - (onDyeing.get(dyeing.id) || 0));
    return {
      id: dyeing.id,
      dyeingNo: dyeing.dyeingNo,
      dyeingDate: ymd(dyeing.dyeingDate),
      receiptNo: dyeing.receipt.receiptNo,
      challanNo: dyeing.receipt.purchase.challanNo,
      supplierName: dyeing.receipt.purchase.supplierName,
      dyerName: dyeing.dyerName,
      dyedPcs: dyeing.dyedPcs,
      totalCharge: dyeing.totalCharge,
      perDupattaCharge: dyeing.perDupattaCharge,
      totalPerSuit: round2(dyeing.receipt.perPieceCost + dyeing.perDupattaCharge),
      jobAvailablePcs: round2(Math.min(receiptLeft, dyeingLeft)),
      thumb: firstThumb(dyeing, dyeing.receipt, dyeing.receipt.purchase)
    };
  });
  if (req.query.forJob === '1') rows = rows.filter(row => row.jobAvailablePcs > EPS);
  res.json({ rows });
}));

async function dyeingView(dyeing, { excludeJobId } = {}) {
  const receipt = await prisma.stockFlowReceipt.findUnique({ where: { id: dyeing.receiptId }, include: { purchase: true } });
  const receiptOut = await receiptView(receipt, { excludeDyeingId: dyeing.id, excludeJobId });
  const pendingById = new Map(receiptOut.lines.map(line => [line.id, line.dupattaPendingPcs]));
  const onDyeing = await jobAllotted(dyeing.userId, { dyeingId: dyeing.id }, excludeJobId);
  return {
    ...dyeingBrief(dyeing),
    lines: asArray(dyeing.lines).map(line => ({ ...line, pendingPcs: pendingById.get(line.sourceLineId) ?? line.pcs })),
    receipt: receiptOut,
    summary: costSummary({ receiptLines: receiptOut.lines, suitPcs: receiptOut.suitPcs, perDupattaCharge: dyeing.perDupattaCharge }),
    jobAvailablePcs: round2(Math.min(receiptOut.jobAvailablePcs, Math.max(0, dyeing.dyedPcs - onDyeing)))
  };
}

router.get('/dyeings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const dyeing = await prisma.stockFlowDyeing.findFirst({ where: { id: req.params.id, userId } });
  if (!dyeing) throw new FlowError('Dupatta dyeing not found.', 404);
  res.json({ dyeing: await dyeingView(dyeing, { excludeJobId: text(req.query.jobWorkId, 40) || undefined }) });
}));

router.post('/dyeings', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildDyeing(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowDyeing', 'dyeingNo', userId, data);
  res.status(201).json({ dyeing: { id: created.id, dyeingNo: created.dyeingNo } });
}));

router.put('/dyeings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowDyeing.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Dupatta dyeing not found.', 404);
  const data = await buildDyeing(userId, req.body || {}, existing);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.stockFlowDyeing.update({ where: { id: existing.id }, data });
    await revalueJobs(tx, { dyeingId: existing.id });
    return row;
  }, { timeout: 30000, maxWait: 10000 });
  res.json({ dyeing: { id: updated.id, dyeingNo: updated.dyeingNo } });
}));

router.delete('/dyeings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowDyeing.findFirst({ where: { id: req.params.id, userId }, select: { id: true } });
  if (!existing) throw new FlowError('Dupatta dyeing not found.', 404);
  const jobs = await prisma.stockFlowJobWork.count({ where: { dyeingId: existing.id } });
  if (jobs) throw new FlowError('This dyeing is already used in job work. Delete that job work first.', 409);
  await prisma.stockFlowDyeing.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- step 4: job work (khatawala) ----------

async function jobSource(userId, { receiptId, dyeingId, excludeJobId }) {
  let dyeing = null;
  let wantedReceipt = receiptId;
  if (dyeingId) {
    dyeing = await prisma.stockFlowDyeing.findFirst({ where: { id: dyeingId, userId } });
    if (!dyeing) throw new FlowError('That dupatta dyeing was not found.', 404);
    wantedReceipt = dyeing.receiptId;
  }
  if (!wantedReceipt) throw new FlowError('Import a fabric receipt or a dupatta dyeing first.');
  const receipt = await prisma.stockFlowReceipt.findFirst({ where: { id: wantedReceipt, userId }, include: { purchase: true } });
  if (!receipt) throw new FlowError('That fabric receipt was not found.', 404);
  const receiptOut = await receiptView(receipt, { excludeJobId });
  let availablePcs = receiptOut.jobAvailablePcs;
  if (dyeing) {
    const onDyeing = await jobAllotted(userId, { dyeingId: dyeing.id }, excludeJobId);
    availablePcs = round2(Math.min(availablePcs, Math.max(0, dyeing.dyedPcs - onDyeing)));
  }
  const photos = [
    ...photosOf(receipt.purchase).map(photo => ({ ...photo, from: 'Fabric purchase' })),
    ...photosOf(receipt).map(photo => ({ ...photo, from: 'Fabric receipt' })),
    ...(dyeing ? photosOf(dyeing).map(photo => ({ ...photo, from: 'Dupatta dyeing' })) : [])
  ];
  return {
    sourceType: dyeing ? 'dyeing' : 'receipt',
    receipt: receiptOut,
    dyeing: dyeing ? dyeingBrief(dyeing) : null,
    summary: costSummary({
      receiptLines: receiptOut.lines,
      suitPcs: receiptOut.suitPcs,
      perDupattaCharge: dyeing?.perDupattaCharge || 0
    }),
    availablePcs,
    photos
  };
}

function cleanAllotments(raw) {
  const allotments = [];
  for (const item of asArray(raw)) {
    const khataName = text(item?.khataName, 160);
    const pcs = pos(item?.pcs);
    const programs = asArray(item?.programs).map((program, index) => ({
      id: text(program?.id, 40) || newId(),
      name: text(program?.name, 80),
      pcs: pos(program?.pcs),
      rate: pos(program?.rate),
      photos: cleanPhotos(program?.photos),
      index
    })).filter(program => program.name || program.pcs || program.rate || program.photos.length);
    if (!khataName && !pcs && !programs.length) continue;
    if (!khataName) throw new FlowError('Type the khatawala name on every allotment.');
    if (!pcs) throw new FlowError(`Type the pcs given to ${khataName}.`);
    const programPcs = sum(programs, program => program.pcs);
    if (programPcs > pcs + EPS) {
      throw new FlowError(`${khataName}: programs add up to ${programPcs} pcs, more than the ${pcs} pcs given.`);
    }
    allotments.push({
      id: text(item?.id, 40) || newId(),
      khataName,
      pcs,
      programs: programs.map((program, index) => ({
        id: program.id,
        name: program.name || `P${index + 1}`,
        pcs: program.pcs,
        rate: program.rate,
        photos: program.photos
      }))
    });
  }
  return allotments;
}

async function buildJob(userId, body, existing) {
  const sourceType = existing ? existing.sourceType : (body.sourceType === 'dyeing' ? 'dyeing' : 'receipt');
  const dyeingId = existing ? existing.dyeingId : (sourceType === 'dyeing' ? text(body.dyeingId, 40) : null);
  const receiptId = existing ? existing.receiptId : text(body.receiptId, 40);
  if (sourceType === 'dyeing' && !dyeingId) throw new FlowError('Import the dupatta dyeing first.');
  const source = await jobSource(userId, { receiptId, dyeingId, excludeJobId: existing?.id });
  const jobDate = dateOnly(body.jobDate);
  if (!jobDate) throw new FlowError('Choose the job work date.');
  const allotments = cleanAllotments(body.allotments);
  if (!allotments.length) throw new FlowError('Add at least one khatawala with the pcs given.');
  const totalPcs = sum(allotments, allotment => allotment.pcs);
  if (totalPcs > source.availablePcs + EPS) {
    const where = sourceType === 'dyeing' ? `dyeing ${source.dyeing.dyeingNo}` : `receipt ${source.receipt.receiptNo}`;
    throw new FlowError(`Only ${source.availablePcs} pcs of ${where} are left for job work.`);
  }
  const jobAmount = round2(allotments.reduce(
    (total, allotment) => total + allotment.programs.reduce((acc, program) => acc + program.pcs * program.rate, 0),
    0
  ));
  return {
    jobDate,
    sourceType,
    receiptId: source.receipt.id,
    dyeingId: source.dyeing?.id || null,
    remark: text(body.remark, 500) || null,
    allotments,
    totalPcs,
    carriedCost: source.summary.totalPerSuit,
    jobAmount
  };
}

router.get('/job-works', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const jobs = await prisma.stockFlowJobWork.findMany({
    where: { userId },
    include: { receipt: { include: { purchase: true } }, dyeing: true },
    orderBy: [{ jobDate: 'desc' }, { jobNo: 'desc' }]
  });
  res.json({
    rows: jobs.map(job => {
      const allotments = asArray(job.allotments);
      return {
        id: job.id,
        jobNo: job.jobNo,
        jobDate: ymd(job.jobDate),
        sourceType: job.sourceType,
        receiptNo: job.receipt.receiptNo,
        dyeingNo: job.dyeing?.dyeingNo ?? null,
        challanNo: job.receipt.purchase.challanNo,
        supplierName: job.receipt.purchase.supplierName,
        khatas: allotments.map(allotment => allotment.khataName),
        totalPcs: job.totalPcs,
        programPcs: round2(allotments.reduce((total, allotment) => total + sum(asArray(allotment.programs), program => program.pcs), 0)),
        carriedCost: job.carriedCost,
        jobAmount: job.jobAmount,
        thumb: firstThumb(job.dyeing, job.receipt, job.receipt.purchase)
      };
    })
  });
}));

router.get('/job-works/source', ...guard, handle(async (req, res) => {
  const source = await jobSource(req.user.userId, {
    receiptId: text(req.query.receiptId, 40) || undefined,
    dyeingId: text(req.query.dyeingId, 40) || undefined,
    excludeJobId: text(req.query.jobWorkId, 40) || undefined
  });
  res.json({ source });
}));

router.get('/job-works/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const job = await prisma.stockFlowJobWork.findFirst({ where: { id: req.params.id, userId } });
  if (!job) throw new FlowError('Job work not found.', 404);
  const source = await jobSource(userId, { receiptId: job.receiptId, dyeingId: job.dyeingId, excludeJobId: job.id });
  res.json({
    jobWork: {
      id: job.id,
      jobNo: job.jobNo,
      jobDate: ymd(job.jobDate),
      sourceType: job.sourceType,
      receiptId: job.receiptId,
      dyeingId: job.dyeingId,
      remark: job.remark,
      allotments: asArray(job.allotments).map(allotment => ({
        ...allotment,
        programs: asArray(allotment.programs).map(program => ({ ...program, photos: cleanPhotos(program.photos) }))
      })),
      totalPcs: job.totalPcs,
      carriedCost: job.carriedCost,
      jobAmount: job.jobAmount,
      source
    }
  });
}));

router.post('/job-works', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildJob(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowJobWork', 'jobNo', userId, data);
  res.status(201).json({ jobWork: { id: created.id, jobNo: created.jobNo } });
}));

router.put('/job-works/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowJobWork.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Job work not found.', 404);
  const data = await buildJob(userId, req.body || {}, existing);
  const updated = await prisma.stockFlowJobWork.update({ where: { id: existing.id }, data });
  res.json({ jobWork: { id: updated.id, jobNo: updated.jobNo } });
}));

router.delete('/job-works/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowJobWork.findFirst({ where: { id: req.params.id, userId }, select: { id: true } });
  if (!existing) throw new FlowError('Job work not found.', 404);
  await prisma.stockFlowJobWork.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

export default router;
