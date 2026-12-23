import express from 'express';
import sharp from 'sharp';
import { randomBytes } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { authenticateToken } from '../middleware/auth.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import { isR2Configured, uploadObject } from '../services/r2Storage.js';
import {
  cleanStitchRates,
  costSummary,
  defaultSuitPcs,
  designCostRows,
  designKey,
  stitchCost,
  dyeingCharge,
  lineAmount,
  lineMtrs,
  perPiece,
  purchaseLineCosts,
  purchaseTotals,
  receivedLineValue,
  round2,
  FLOW_KINDS,
  isMillKind,
  isSuitKind,
  sectionsForKind
} from '../utils/stockFlowCost.js';
import { BOTTOM_LABEL } from '../utils/stockFlowState.js';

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

/** Which flow a list is for: suit, suit-mill, saree-resale or saree-mill. No filter when the query does not name one. */
const kindFilter = (req) => (FLOW_KINDS.includes(req.query?.kind) ? req.query.kind : null);
const kindOf = (purchase) => purchase?.flowKind || 'suit';
const isSaree = (purchase) => !isSuitKind(kindOf(purchase));
const pieceWord = (purchase) => (isSaree(purchase) ? 'saree' : 'suit');
/** A mill flow's challan and receipt are written by its cutting and changed only there. */
const fromCutting = (purchase) => isMillKind(kindOf(purchase));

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
    flowKind: kindOf(purchase),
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
  const [
    purchases, dyeings, jobs, stitchings, photoSends, packings, suppliers, items,
    nextReceiptNo, nextDyeingNo, nextJobNo, nextJobReceiptNo, nextStitchNo, nextStitchReceiptNo,
    nextPhotoSendNo, nextPhotoReceiptNo, nextPackingNo,
    greys, mills, cuttings, nextGreyNo, nextMillNo, nextCuttingNo
  ] = await Promise.all([
    prisma.stockFlowPurchase.findMany({ where: { userId }, select: { supplierName: true, brokerName: true, quality: true } }),
    prisma.stockFlowDyeing.findMany({ where: { userId }, select: { dyerName: true } }),
    prisma.stockFlowJobWork.findMany({ where: { userId }, select: { allotments: true } }),
    prisma.stockFlowStitching.findMany({ where: { userId }, select: { stitcherName: true } }),
    prisma.stockFlowPhotoSend.findMany({ where: { userId }, select: { photographerName: true } }),
    prisma.stockFlowPacking.findMany({ where: { userId }, select: { lines: true } }),
    prisma.supplier.findMany({ where: { userId }, select: { name: true, brokerName: true }, take: 3000 }),
    prisma.salesItemMaster.findMany({ where: { userId }, select: { name: true }, take: 3000 }),
    nextNumber('stockFlowReceipt', 'receiptNo', userId),
    nextNumber('stockFlowDyeing', 'dyeingNo', userId),
    nextNumber('stockFlowJobWork', 'jobNo', userId),
    nextNumber('stockFlowJobReceipt', 'jobReceiptNo', userId),
    nextNumber('stockFlowStitching', 'stitchNo', userId),
    nextNumber('stockFlowStitchReceipt', 'stitchReceiptNo', userId),
    nextNumber('stockFlowPhotoSend', 'sendNo', userId),
    nextNumber('stockFlowPhotoReceipt', 'photoReceiptNo', userId),
    nextNumber('stockFlowPacking', 'packingNo', userId),
    prisma.stockFlowGreyPurchase.findMany({ where: { userId }, select: { weaverName: true, quality: true } }),
    prisma.stockFlowMillReceipt.findMany({ where: { userId }, select: { millName: true } }),
    prisma.stockFlowCutting.findMany({ where: { userId }, select: { cutterName: true } }),
    nextNumber('stockFlowGreyPurchase', 'greyNo', userId),
    nextNumber('stockFlowMillReceipt', 'millNo', userId),
    nextNumber('stockFlowCutting', 'cuttingNo', userId)
  ]);
  const packingTypes = packings.flatMap(packing => asArray(packing.lines).flatMap(line => asArray(line.packings).map(row => row.type)));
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
    qualities: uniqueSorted([...purchases.map(row => row.quality), ...greys.map(row => row.quality), ...items.map(row => row.name)]),
    weavers: uniqueSorted([...greys.map(row => row.weaverName), ...erpNames]),
    mills: uniqueSorted([...mills.map(row => row.millName), ...erpNames]),
    cutters: uniqueSorted([...cuttings.map(row => row.cutterName), ...khatas, ...erpNames]),
    nextGreyNo,
    nextMillNo,
    nextCuttingNo,
    khatas: uniqueSorted([...khatas, ...erpNames]),
    dyers: uniqueSorted([...dyeings.map(row => row.dyerName), ...erpNames]),
    programs: uniqueSorted(programs),
    stitchers: uniqueSorted([...stitchings.map(row => row.stitcherName), ...khatas, ...erpNames]),
    photographers: uniqueSorted([...photoSends.map(row => row.photographerName), ...erpNames]),
    packingTypes: uniqueSorted(packingTypes),
    nextPhotoSendNo,
    nextPhotoReceiptNo,
    nextPackingNo,
    nextReceiptNo,
    nextDyeingNo,
    nextJobNo,
    nextJobReceiptNo,
    nextStitchNo,
    nextStitchReceiptNo
  });
}));

/** Letterhead of the WhatsApp challan, and the mobile of each account to send it to. */
router.get('/share-info', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [user, profile, suppliers, customers] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { firmName: true, name: true } }),
    prisma.businessProfile.findUnique({ where: { userId } }),
    prisma.supplier.findMany({ where: { userId, mobileNumber: { not: null } }, select: { name: true, mobileNumber: true }, take: 5000 }),
    prisma.customer.findMany({ where: { userId, mobileNumber: { not: null } }, select: { organizationName: true, mobileNumber: true }, take: 5000 })
  ]);
  const phones = {};
  const add = (name, mobile) => {
    const key = String(name || '').trim().replace(/\s+/g, ' ').toUpperCase();
    const digits = String(mobile || '').replace(/\D/g, '');
    if (key && digits.length >= 10 && !phones[key]) phones[key] = digits;
  };
  for (const row of suppliers) add(row.name, row.mobileNumber);
  for (const row of customers) add(row.organizationName, row.mobileNumber);
  res.json({
    company: {
      name: profile?.tradeName || profile?.legalName || user?.firmName || user?.name || '',
      address: [profile?.addressLine1, profile?.addressLine2, profile?.city, profile?.pincode].filter(Boolean).join(', '),
      phone: profile?.mobileNumber || profile?.phone || '',
      gstin: profile?.gstNumber || ''
    },
    phones
  });
}));

// ---------- step 1: fabric purchase ----------

function cleanPurchaseLines(raw, kind) {
  const sections = sectionsForKind(kind);
  const lines = [];
  const ids = new Set();
  for (const item of asArray(raw)) {
    const section = sections.some(row => row.key === item?.section) ? item.section : null;
    if (!section) continue;
    const pcs = pos(item.pcs);
    const cut = pos(item.cut);
    const rate = pos(item.rate);
    if (!pcs && !cut && !rate) continue;
    const parts = sections.find(row => row.key === section).parts;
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
  const flowKind = existing ? kindOf(existing) : (body.flowKind === 'saree-resale' ? 'saree-resale' : 'suit');
  if (isMillKind(flowKind)) throw new FlowError('This challan comes from a cutting. Change it on the cutting step.');
  const lines = cleanPurchaseLines(body.lines, flowKind);
  if (!lines.length) {
    throw new FlowError(flowKind === 'suit'
      ? 'Add at least one top, bottom or dupatta line with pcs and cut.'
      : 'Add the saree line with pcs and cut.');
  }

  const duplicate = await prisma.stockFlowPurchase.findFirst({
    where: {
      userId,
      flowKind,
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
    flowKind,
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
    prisma.stockFlowPurchase.findMany({
      where: { userId, ...(kindFilter(req) ? { flowKind: kindFilter(req) } : {}) },
      orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }]
    }),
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
  const existing = await prisma.stockFlowPurchase.findFirst({ where: { id: req.params.id, userId }, select: { id: true, flowKind: true } });
  if (!existing) throw new FlowError('Fabric purchase not found.', 404);
  if (fromCutting(existing)) throw new FlowError('This challan comes from a cutting. Delete that cutting instead.', 409);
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
  if (fromCutting(purchase)) throw new FlowError('This receipt comes from a cutting. Change it on the cutting step.');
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
      throw new FlowError(`${allotted} pcs of this receipt are already given for job work, so ${pieceWord(purchase)} pcs cannot be below ${allotted}.`);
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
      where: { userId, ...(kindFilter(req) ? { purchase: { flowKind: kindFilter(req) } } : {}) },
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
      flowKind: kindOf(receipt.purchase),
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
  const existing = await prisma.stockFlowReceipt.findFirst({
    where: { id: req.params.id, userId },
    select: { id: true, purchase: { select: { flowKind: true } } }
  });
  if (!existing) throw new FlowError('Fabric receipt not found.', 404);
  if (fromCutting(existing.purchase)) throw new FlowError('This receipt comes from a cutting. Delete that cutting instead.', 409);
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
  if (existing) {
    const received = await programReceived(userId, existing.id);
    const oldPrograms = programsOf(existing);
    for (const [programId, pcs] of received) {
      if (!pcs) continue;
      const program = allotments.flatMap(allotment => allotment.programs).find(row => row.id === programId);
      const name = oldPrograms.get(programId)?.name || 'A program';
      if (!program) throw new FlowError(`${name} is already received back (${pcs} pcs), so it cannot be removed.`);
      if (program.pcs + EPS < pcs) throw new FlowError(`${name}: ${pcs} pcs are already received back, so it cannot be below ${pcs}.`);
    }
  }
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
  const [jobs, jobReceipts] = await Promise.all([
    prisma.stockFlowJobWork.findMany({
      where: { userId, ...(kindFilter(req) ? { receipt: { purchase: { flowKind: kindFilter(req) } } } : {}) },
      include: { receipt: { include: { purchase: true } }, dyeing: true },
      orderBy: [{ jobDate: 'desc' }, { jobNo: 'desc' }]
    }),
    prisma.stockFlowJobReceipt.findMany({ where: { userId }, select: { jobWorkId: true, totalPcs: true } })
  ]);
  const receivedByJob = new Map();
  for (const row of jobReceipts) receivedByJob.set(row.jobWorkId, round2((receivedByJob.get(row.jobWorkId) || 0) + row.totalPcs));
  let rows = jobs.map(job => {
      const allotments = asArray(job.allotments);
      const programPcs = round2(allotments.reduce((total, allotment) => total + sum(asArray(allotment.programs), program => program.pcs), 0));
      const receivedPcs = receivedByJob.get(job.id) || 0;
      return {
        id: job.id,
        flowKind: kindOf(job.receipt.purchase),
        jobNo: job.jobNo,
        jobDate: ymd(job.jobDate),
        sourceType: job.sourceType,
        receiptNo: job.receipt.receiptNo,
        dyeingNo: job.dyeing?.dyeingNo ?? null,
        challanNo: job.receipt.purchase.challanNo,
        supplierName: job.receipt.purchase.supplierName,
        khatas: allotments.map(allotment => allotment.khataName),
        totalPcs: job.totalPcs,
        programPcs,
        receivedPcs,
        pendingPcs: round2(Math.max(0, programPcs - receivedPcs)),
        carriedCost: job.carriedCost,
        jobAmount: job.jobAmount,
        thumb: firstThumb(job.dyeing, job.receipt, job.receipt.purchase)
      };
  });
  if (req.query.forReceipt === '1') rows = rows.filter(row => row.pendingPcs > EPS);
  res.json({ rows });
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
  const [source, received] = await Promise.all([
    jobSource(userId, { receiptId: job.receiptId, dyeingId: job.dyeingId, excludeJobId: job.id }),
    programReceived(userId, job.id)
  ]);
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
      source,
      receivedByProgram: Object.fromEntries(received)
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
  const receipts = await prisma.stockFlowJobReceipt.count({ where: { jobWorkId: existing.id } });
  if (receipts) throw new FlowError('This job work is already received back. Delete that job work receipt first.', 409);
  await prisma.stockFlowJobWork.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- design lookups (steps 5 to 7) ----------

function programsOf(job) {
  const map = new Map();
  for (const allotment of asArray(job?.allotments)) {
    for (const program of asArray(allotment.programs)) {
      map.set(program.id, {
        ...program,
        photos: cleanPhotos(program.photos),
        khataName: allotment.khataName,
        allotmentId: allotment.id
      });
    }
  }
  return map;
}

async function programReceived(userId, jobWorkId, excludeReceiptId) {
  const receipts = await prisma.stockFlowJobReceipt.findMany({
    where: { userId, jobWorkId, ...(excludeReceiptId ? { id: { not: excludeReceiptId } } : {}) },
    select: { lines: true }
  });
  const map = new Map();
  for (const receipt of receipts) {
    for (const line of asArray(receipt.lines)) {
      map.set(line.programId, round2((map.get(line.programId) || 0) + pos(line.pcs)));
    }
  }
  return map;
}

const stockKey = (jobReceiptId, lineId) => `${jobReceiptId}:${lineId}`;

/** Pcs of each job work receipt line already given for stitching. */
async function stitchedByLine(userId, excludeStitchingId) {
  const stitchings = await prisma.stockFlowStitching.findMany({
    where: { userId, ...(excludeStitchingId ? { id: { not: excludeStitchingId } } : {}) },
    select: { lines: true }
  });
  const map = new Map();
  for (const stitching of stitchings) {
    for (const line of asArray(stitching.lines)) {
      const key = stockKey(line.jobReceiptId, line.jobReceiptLineId);
      map.set(key, round2((map.get(key) || 0) + pos(line.pcs)));
    }
  }
  return map;
}

async function stitchReceivedByLine(userId, stitchingId, excludeReceiptId) {
  const receipts = await prisma.stockFlowStitchReceipt.findMany({
    where: { userId, stitchingId, ...(excludeReceiptId ? { id: { not: excludeReceiptId } } : {}) },
    select: { lines: true }
  });
  const map = new Map();
  for (const receipt of receipts) {
    for (const line of asArray(receipt.lines)) {
      map.set(line.stitchLineId, round2((map.get(line.stitchLineId) || 0) + pos(line.pcs)));
    }
  }
  return map;
}

/** Job works with the suit cost they carry (fabric and dyeing), their programs, and earlier photos. */
async function loadJobs(userId, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const jobs = await prisma.stockFlowJobWork.findMany({
    where: { userId, id: { in: wanted } },
    include: { receipt: { include: { purchase: true } }, dyeing: true }
  });
  const map = new Map();
  for (const job of jobs) {
    map.set(job.id, {
      job,
      summary: costSummary({
        receiptLines: asArray(job.receipt.lines),
        suitPcs: job.receipt.suitPcs,
        perDupattaCharge: job.dyeing?.perDupattaCharge || 0
      }),
      programs: programsOf(job),
      sourcePhotos: [
        ...photosOf(job.receipt.purchase).map(photo => ({ ...photo, from: 'Fabric purchase' })),
        ...photosOf(job.receipt).map(photo => ({ ...photo, from: 'Fabric receipt' })),
        ...(job.dyeing ? photosOf(job.dyeing).map(photo => ({ ...photo, from: 'Dupatta dyeing' })) : [])
      ]
    });
  }
  return map;
}

/** One program / design: its name, khatawala, rate, cost per pc till step 5, and its photos. */
function designInfo(entry, programId, fallback = {}, receiptPhotos = []) {
  const program = entry?.programs.get(programId);
  const rate = Number(program?.rate) || 0;
  const cost = designCostRows({ summary: entry?.summary, programRate: rate });
  return {
    designName: program?.name || fallback.designName || '',
    khataName: program?.khataName || fallback.khataName || '',
    rate,
    costRows: cost.rows,
    costPerPc: cost.total,
    photos: [
      ...(program?.photos || []).map(photo => ({ ...photo, from: 'Program' })),
      ...cleanPhotos(receiptPhotos).map(photo => ({ ...photo, from: 'Job work receipt' }))
    ]
  };
}

function jobBrief(job) {
  return {
    id: job.id,
    jobNo: job.jobNo,
    jobDate: ymd(job.jobDate),
    challanNo: job.receipt.purchase.challanNo,
    supplierName: job.receipt.purchase.supplierName,
    quality: job.receipt.purchase.quality,
    receiptNo: job.receipt.receiptNo,
    dyeingNo: job.dyeing?.dyeingNo ?? null
  };
}

// ---------- step 5: job work receipt ----------

/** Saree lines of a job work receipt already sent for photo (a saree skips stitching). */
async function sentSareeLines(userId, jobReceiptId) {
  const sends = await prisma.stockFlowPhotoSend.findMany({ where: { userId }, select: { lines: true } });
  const ids = new Set();
  for (const send of sends) {
    for (const line of asArray(send.lines)) {
      if (line.stitchReceiptId === jobReceiptId) ids.add(line.stitchReceiptLineId);
    }
  }
  return ids;
}

async function jobReceiptSource(userId, jobWorkId, excludeReceiptId) {
  const entry = (await loadJobs(userId, [jobWorkId])).get(jobWorkId);
  if (!entry) throw new FlowError('That job work was not found.', 404);
  const received = await programReceived(userId, jobWorkId, excludeReceiptId);
  const lines = [];
  for (const [programId, program] of entry.programs) {
    const givenPcs = pos(program.pcs);
    if (!givenPcs) continue;
    const receivedPcs = received.get(programId) || 0;
    lines.push({
      ...designInfo(entry, programId),
      programId,
      allotmentId: program.allotmentId,
      givenPcs,
      receivedPcs,
      pendingPcs: round2(Math.max(0, givenPcs - receivedPcs))
    });
  }
  return { jobWork: jobBrief(entry.job), summary: entry.summary, photos: entry.sourcePhotos, lines };
}

async function buildJobReceipt(userId, body, existing) {
  const jobWorkId = existing ? existing.jobWorkId : text(body.jobWorkId, 40);
  if (!jobWorkId) throw new FlowError('Import the job work first.');
  const job = await prisma.stockFlowJobWork.findFirst({ where: { id: jobWorkId, userId } });
  if (!job) throw new FlowError('That job work was not found.', 404);
  const receiptDate = dateOnly(body.receiptDate);
  if (!receiptDate) throw new FlowError('Choose the receipt date.');
  const programs = programsOf(job);
  const received = await programReceived(userId, jobWorkId, existing?.id);
  const keepIds = new Map(asArray(existing?.lines).map(line => [line.programId, line.id]));
  const lines = [];
  for (const item of asArray(body.lines)) {
    const program = programs.get(item?.programId);
    if (!program) continue;
    const pcs = pos(item.pcs);
    if (!pcs) continue;
    if (lines.some(line => line.programId === item.programId)) throw new FlowError(`${program.name} is listed twice.`);
    const pending = round2(Math.max(0, pos(program.pcs) - (received.get(item.programId) || 0)));
    if (pcs > pending + EPS) {
      throw new FlowError(`${program.name} (${program.khataName}): only ${pending} pcs are pending.`);
    }
    lines.push({
      id: keepIds.get(item.programId) || newId(),
      programId: item.programId,
      allotmentId: program.allotmentId,
      khataName: program.khataName,
      designName: program.name,
      pcs
    });
  }
  if (!lines.length) throw new FlowError('Type the pcs received on at least one design.');
  if (existing) {
    const sent = await sentSareeLines(userId, existing.id);
    for (const line of asArray(existing.lines)) {
      if (!sent.has(line.id)) continue;
      const now = lines.find(row => row.id === line.id);
      if (!now || Math.abs(now.pcs - pos(line.pcs)) > EPS) {
        throw new FlowError(`${line.designName} is already sent for photo, so its pcs cannot change. Remove it from that photo entry first.`);
      }
    }
    const stitched = await stitchedByLine(userId);
    for (const line of asArray(existing.lines)) {
      const used = stitched.get(stockKey(existing.id, line.id)) || 0;
      if (!used) continue;
      const now = lines.find(row => row.id === line.id);
      if (!now || now.pcs + EPS < used) {
        throw new FlowError(`${line.designName}: ${used} pcs are already given for stitching, so received cannot be below ${used}.`);
      }
    }
  }
  return {
    receiptDate,
    jobWorkId,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos),
    lines,
    totalPcs: sum(lines, line => line.pcs)
  };
}

router.get('/job-receipts', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [receipts, stitched] = await Promise.all([
    prisma.stockFlowJobReceipt.findMany({
      where: { userId, ...(kindFilter(req) ? { jobWork: { receipt: { purchase: { flowKind: kindFilter(req) } } } } : {}) },
      include: { jobWork: { include: { receipt: { include: { purchase: true } } } } },
      orderBy: [{ receiptDate: 'desc' }, { jobReceiptNo: 'desc' }]
    }),
    stitchedByLine(userId)
  ]);
  res.json({
    rows: receipts.map(receipt => {
      const lines = asArray(receipt.lines);
      const programs = programsOf(receipt.jobWork);
      const stitchedPcs = sum(lines, line => stitched.get(stockKey(receipt.id, line.id)) || 0);
      const programPhoto = lines.map(line => programs.get(line.programId)?.photos?.[0]).find(Boolean);
      return {
        id: receipt.id,
        flowKind: kindOf(receipt.jobWork.receipt.purchase),
        jobReceiptNo: receipt.jobReceiptNo,
        receiptDate: ymd(receipt.receiptDate),
        jobNo: receipt.jobWork.jobNo,
        challanNo: receipt.jobWork.receipt.purchase.challanNo,
        supplierName: receipt.jobWork.receipt.purchase.supplierName,
        designs: lines.map(line => programs.get(line.programId)?.name || line.designName),
        totalPcs: receipt.totalPcs,
        stockPcs: round2(Math.max(0, receipt.totalPcs - stitchedPcs)),
        thumb: firstThumb(receipt) || programPhoto?.thumb || programPhoto?.url
      };
    })
  });
}));

router.get('/job-receipts/source', ...guard, handle(async (req, res) => {
  const jobWorkId = text(req.query.jobWorkId, 40);
  if (!jobWorkId) throw new FlowError('Pick a job work.');
  res.json({ source: await jobReceiptSource(req.user.userId, jobWorkId, text(req.query.jobReceiptId, 40) || undefined) });
}));

router.get('/job-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const receipt = await prisma.stockFlowJobReceipt.findFirst({ where: { id: req.params.id, userId } });
  if (!receipt) throw new FlowError('Job work receipt not found.', 404);
  const [source, stitched] = await Promise.all([
    jobReceiptSource(userId, receipt.jobWorkId, receipt.id),
    stitchedByLine(userId)
  ]);
  res.json({
    jobReceipt: {
      id: receipt.id,
      jobReceiptNo: receipt.jobReceiptNo,
      receiptDate: ymd(receipt.receiptDate),
      jobWorkId: receipt.jobWorkId,
      remark: receipt.remark,
      photos: photosOf(receipt),
      lines: asArray(receipt.lines).map(line => ({
        id: line.id,
        programId: line.programId,
        designName: line.designName,
        khataName: line.khataName,
        pcs: line.pcs,
        stitchedPcs: stitched.get(stockKey(receipt.id, line.id)) || 0
      })),
      totalPcs: receipt.totalPcs,
      source
    }
  });
}));

router.post('/job-receipts', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildJobReceipt(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowJobReceipt', 'jobReceiptNo', userId, data);
  res.status(201).json({ jobReceipt: { id: created.id, jobReceiptNo: created.jobReceiptNo } });
}));

router.put('/job-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowJobReceipt.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Job work receipt not found.', 404);
  const data = await buildJobReceipt(userId, req.body || {}, existing);
  const updated = await prisma.stockFlowJobReceipt.update({ where: { id: existing.id }, data });
  res.json({ jobReceipt: { id: updated.id, jobReceiptNo: updated.jobReceiptNo } });
}));

router.delete('/job-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowJobReceipt.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Job work receipt not found.', 404);
  if ((await sentSareeLines(userId, existing.id)).size) {
    throw new FlowError('Sarees of this receipt are already sent for photo. Delete that photo entry first.', 409);
  }
  const stitched = await stitchedByLine(userId);
  if (asArray(existing.lines).some(line => stitched.get(stockKey(existing.id, line.id)))) {
    throw new FlowError('Designs of this receipt are already given for stitching. Delete that stitching first.', 409);
  }
  await prisma.stockFlowJobReceipt.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- design stock after step 5 ----------

router.get('/design-stock', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [receipts, stitched] = await Promise.all([
    prisma.stockFlowJobReceipt.findMany({ where: { userId }, orderBy: [{ receiptDate: 'asc' }, { jobReceiptNo: 'asc' }] }),
    stitchedByLine(userId, text(req.query.stitchingId, 40) || undefined)
  ]);
  const jobs = await loadJobs(userId, receipts.map(receipt => receipt.jobWorkId));
  const rows = [];
  for (const receipt of receipts) {
    const entry = jobs.get(receipt.jobWorkId);
    if (!entry || isSaree(entry.job.receipt.purchase)) continue;
    for (const line of asArray(receipt.lines)) {
      const key = stockKey(receipt.id, line.id);
      const availablePcs = round2(pos(line.pcs) - (stitched.get(key) || 0));
      if (availablePcs <= EPS) continue;
      const info = designInfo(entry, line.programId, line, receipt.photos);
      rows.push({
        ...info,
        key,
        jobReceiptId: receipt.id,
        jobReceiptLineId: line.id,
        jobReceiptNo: receipt.jobReceiptNo,
        receiptDate: ymd(receipt.receiptDate),
        jobNo: entry.job.jobNo,
        challanNo: entry.job.receipt.purchase.challanNo,
        supplierName: entry.job.receipt.purchase.supplierName,
        receivedPcs: line.pcs,
        availablePcs,
        thumb: info.photos[0]?.thumb || firstThumb(entry.job.receipt, entry.job.receipt.purchase)
      });
    }
  }
  res.json({ rows });
}));

// ---------- step 6: stitching / jharkan ----------

async function buildStitching(userId, body, existing) {
  const stitchDate = dateOnly(body.stitchDate);
  if (!stitchDate) throw new FlowError('Choose the date.');
  const stitcherName = text(body.stitcherName, 160);
  if (!stitcherName) throw new FlowError('Type the khatawala / stitching wala name.');
  const raw = asArray(body.lines);
  const receiptIds = [...new Set(raw.map(item => text(item?.jobReceiptId, 40)).filter(Boolean))];
  const [receipts, stitched] = await Promise.all([
    prisma.stockFlowJobReceipt.findMany({
      where: { userId, id: { in: receiptIds } },
      include: { jobWork: { select: { receipt: { select: { purchase: { select: { flowKind: true } } } } } } }
    }),
    stitchedByLine(userId, existing?.id)
  ]);
  const saree = receipts.find(row => isSaree(row.jobWork?.receipt?.purchase));
  if (saree) throw new FlowError(`Job work receipt ${saree.jobReceiptNo} is a saree. A saree has no stitching; send it for photo.`);
  const used = new Map();
  const ids = new Set();
  const lines = [];
  for (const item of raw) {
    const receipt = receipts.find(row => row.id === item?.jobReceiptId);
    const source = asArray(receipt?.lines).find(line => line.id === item?.jobReceiptLineId);
    if (!receipt || !source) continue;
    const pcs = pos(item.pcs);
    if (!pcs) continue;
    const key = stockKey(receipt.id, source.id);
    const total = round2((used.get(key) || 0) + pcs);
    const available = round2(pos(source.pcs) - (stitched.get(key) || 0));
    if (total > available + EPS) throw new FlowError(`${source.designName}: only ${available} pcs are in stock.`);
    used.set(key, total);
    let id = text(item.id, 40) || newId();
    if (ids.has(id)) id = newId();
    ids.add(id);
    const rates = cleanStitchRates(item.rates);
    lines.push({
      id,
      jobReceiptId: receipt.id,
      jobReceiptLineId: source.id,
      designName: source.designName,
      khataName: source.khataName,
      pcs,
      rates,
      stitchCost: stitchCost(rates),
      photos: cleanPhotos(item.photos)
    });
  }
  if (!lines.length) throw new FlowError('Import at least one design with pcs.');
  if (existing) {
    const received = await stitchReceivedByLine(userId, existing.id);
    for (const [lineId, pcs] of received) {
      if (!pcs) continue;
      const now = lines.find(line => line.id === lineId);
      const before = asArray(existing.lines).find(line => line.id === lineId);
      if (!now) throw new FlowError(`${before?.designName || 'A design'} is already received back (${pcs} pcs), so it cannot be removed.`);
      if (now.pcs + EPS < pcs) throw new FlowError(`${now.designName}: ${pcs} pcs are already received back, so it cannot be below ${pcs}.`);
    }
  }
  return {
    stitchDate,
    stitcherName,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos),
    lines,
    totalPcs: sum(lines, line => line.pcs),
    stitchAmount: sum(lines, line => line.pcs * line.stitchCost)
  };
}

/** Bottom cost per pc typed later for designs of challans that had no bottom cut. */
async function bottomCostMap(userId) {
  const rows = await prisma.stockFlowBottomCost.findMany({ where: { userId } });
  return new Map(rows.map(row => [`${row.purchaseId}:${row.designKey}`, row.costPerPc]));
}

async function stitchingView(stitching, excludeReceiptId) {
  const lines = asArray(stitching.lines);
  const receipts = await prisma.stockFlowJobReceipt.findMany({
    where: { userId: stitching.userId, id: { in: [...new Set(lines.map(line => line.jobReceiptId))] } }
  });
  const [jobs, stitched, received, bottoms] = await Promise.all([
    loadJobs(stitching.userId, receipts.map(receipt => receipt.jobWorkId)),
    stitchedByLine(stitching.userId, stitching.id),
    stitchReceivedByLine(stitching.userId, stitching.id, excludeReceiptId),
    bottomCostMap(stitching.userId)
  ]);
  return {
    id: stitching.id,
    stitchNo: stitching.stitchNo,
    stitchDate: ymd(stitching.stitchDate),
    stitcherName: stitching.stitcherName,
    remark: stitching.remark,
    photos: photosOf(stitching),
    totalPcs: stitching.totalPcs,
    stitchAmount: stitching.stitchAmount,
    lines: lines.map(line => {
      const receipt = receipts.find(row => row.id === line.jobReceiptId);
      const source = asArray(receipt?.lines).find(row => row.id === line.jobReceiptLineId);
      const entry = receipt ? jobs.get(receipt.jobWorkId) : null;
      const info = designInfo(entry, source?.programId, line, receipt?.photos);
      const rates = cleanStitchRates(line.rates);
      const bottom = bottoms.get(`${entry?.job.receipt.purchaseId}:${designKey(info.designName)}`) || 0;
      const final = designCostRows({
        summary: entry?.summary,
        programRate: info.rate,
        rates,
        extras: [{ label: BOTTOM_LABEL, perPc: bottom }]
      });
      const got = received.get(line.id) || 0;
      return {
        ...info,
        id: line.id,
        jobReceiptId: line.jobReceiptId,
        jobReceiptLineId: line.jobReceiptLineId,
        jobReceiptNo: receipt?.jobReceiptNo || 0,
        pcs: line.pcs,
        availablePcs: round2(pos(source?.pcs) - (stitched.get(stockKey(line.jobReceiptId, line.jobReceiptLineId)) || 0)),
        rates,
        stitchCost: stitchCost(rates),
        linePhotos: cleanPhotos(line.photos),
        receivedPcs: got,
        pendingPcs: round2(Math.max(0, pos(line.pcs) - got)),
        finalRows: final.rows,
        finalCost: final.total
      };
    })
  };
}

router.get('/stitchings', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [stitchings, receipts] = await Promise.all([
    prisma.stockFlowStitching.findMany({ where: { userId }, orderBy: [{ stitchDate: 'desc' }, { stitchNo: 'desc' }] }),
    prisma.stockFlowStitchReceipt.findMany({ where: { userId }, select: { stitchingId: true, totalPcs: true } })
  ]);
  const receivedBy = new Map();
  for (const row of receipts) receivedBy.set(row.stitchingId, round2((receivedBy.get(row.stitchingId) || 0) + row.totalPcs));
  let rows = stitchings.map(stitching => {
    const lines = asArray(stitching.lines);
    const receivedPcs = receivedBy.get(stitching.id) || 0;
    const photo = lines.map(line => cleanPhotos(line.photos)[0]).find(Boolean);
    return {
      id: stitching.id,
      stitchNo: stitching.stitchNo,
      stitchDate: ymd(stitching.stitchDate),
      stitcherName: stitching.stitcherName,
      designs: lines.map(line => line.designName),
      totalPcs: stitching.totalPcs,
      receivedPcs,
      pendingPcs: round2(Math.max(0, stitching.totalPcs - receivedPcs)),
      stitchAmount: stitching.stitchAmount,
      thumb: firstThumb(stitching) || photo?.thumb || photo?.url
    };
  });
  if (req.query.forReceipt === '1') rows = rows.filter(row => row.pendingPcs > EPS);
  res.json({ rows });
}));

router.get('/stitchings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const stitching = await prisma.stockFlowStitching.findFirst({ where: { id: req.params.id, userId } });
  if (!stitching) throw new FlowError('Stitching not found.', 404);
  res.json({ stitching: await stitchingView(stitching, text(req.query.stitchReceiptId, 40) || undefined) });
}));

router.post('/stitchings', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildStitching(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowStitching', 'stitchNo', userId, data);
  res.status(201).json({ stitching: { id: created.id, stitchNo: created.stitchNo } });
}));

router.put('/stitchings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowStitching.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Stitching not found.', 404);
  const data = await buildStitching(userId, req.body || {}, existing);
  const updated = await prisma.stockFlowStitching.update({ where: { id: existing.id }, data });
  res.json({ stitching: { id: updated.id, stitchNo: updated.stitchNo } });
}));

router.delete('/stitchings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowStitching.findFirst({ where: { id: req.params.id, userId }, select: { id: true } });
  if (!existing) throw new FlowError('Stitching not found.', 404);
  const receipts = await prisma.stockFlowStitchReceipt.count({ where: { stitchingId: existing.id } });
  if (receipts) throw new FlowError('This stitching is already received back. Delete that stitching receipt first.', 409);
  await prisma.stockFlowStitching.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- step 7: stitching receipt ----------

/** Line ids of a stitching receipt already sent for photo (step 8). */
async function sentStitchLines(userId, stitchReceiptId) {
  const sends = await prisma.stockFlowPhotoSend.findMany({ where: { userId }, select: { lines: true } });
  const ids = new Set();
  for (const send of sends) {
    for (const line of asArray(send.lines)) {
      if (line.stitchReceiptId === stitchReceiptId) ids.add(line.stitchReceiptLineId);
    }
  }
  return ids;
}

async function buildStitchReceipt(userId, body, existing) {
  const stitchingId = existing ? existing.stitchingId : text(body.stitchingId, 40);
  if (!stitchingId) throw new FlowError('Import the stitching first.');
  const stitching = await prisma.stockFlowStitching.findFirst({ where: { id: stitchingId, userId } });
  if (!stitching) throw new FlowError('That stitching was not found.', 404);
  const receiptDate = dateOnly(body.receiptDate);
  if (!receiptDate) throw new FlowError('Choose the receipt date.');
  const sourceLines = asArray(stitching.lines);
  const received = await stitchReceivedByLine(userId, stitchingId, existing?.id);
  const keep = new Map(asArray(existing?.lines).map(line => [line.stitchLineId, line]));
  const lines = [];
  for (const item of asArray(body.lines)) {
    const source = sourceLines.find(line => line.id === item?.stitchLineId);
    if (!source) continue;
    const pcs = pos(item.pcs);
    if (!pcs) continue;
    if (lines.some(line => line.stitchLineId === source.id)) throw new FlowError(`${source.designName} is listed twice.`);
    const pending = round2(Math.max(0, pos(source.pcs) - (received.get(source.id) || 0)));
    if (pcs > pending + EPS) throw new FlowError(`${source.designName}: only ${pending} pcs are pending.`);
    const before = keep.get(source.id);
    lines.push({
      id: before?.id || newId(),
      stitchLineId: source.id,
      designName: source.designName,
      pcs,
      finalPhotos: cleanPhotos(item.finalPhotos),
      exportedAt: before?.exportedAt || null
    });
  }
  if (!lines.length) throw new FlowError('Type the pcs received on at least one design.');
  if (existing) {
    const sent = await sentStitchLines(userId, existing.id);
    for (const line of asArray(existing.lines)) {
      if (sent.has(line.id) && !lines.some(row => row.id === line.id)) {
        throw new FlowError(`${line.designName} is already sent for photo, so it cannot be removed.`);
      }
    }
  }
  return {
    receiptDate,
    stitchingId,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos),
    lines,
    totalPcs: sum(lines, line => line.pcs)
  };
}

router.get('/stitch-receipts', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const receipts = await prisma.stockFlowStitchReceipt.findMany({
    where: { userId },
    include: { stitching: { select: { stitchNo: true, stitcherName: true } } },
    orderBy: [{ receiptDate: 'desc' }, { stitchReceiptNo: 'desc' }]
  });
  res.json({
    rows: receipts.map(receipt => {
      const lines = asArray(receipt.lines);
      const photo = lines.map(line => cleanPhotos(line.finalPhotos)[0]).find(Boolean);
      return {
        id: receipt.id,
        stitchReceiptNo: receipt.stitchReceiptNo,
        receiptDate: ymd(receipt.receiptDate),
        stitchNo: receipt.stitching.stitchNo,
        stitcherName: receipt.stitching.stitcherName,
        designs: lines.map(line => line.designName),
        totalPcs: receipt.totalPcs,
        exportedCount: lines.filter(line => line.exportedAt).length,
        thumb: photo?.thumb || photo?.url || firstThumb(receipt)
      };
    })
  });
}));

router.get('/stitch-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const receipt = await prisma.stockFlowStitchReceipt.findFirst({ where: { id: req.params.id, userId }, include: { stitching: true } });
  if (!receipt) throw new FlowError('Stitching receipt not found.', 404);
  res.json({
    stitchReceipt: {
      id: receipt.id,
      stitchReceiptNo: receipt.stitchReceiptNo,
      receiptDate: ymd(receipt.receiptDate),
      stitchingId: receipt.stitchingId,
      remark: receipt.remark,
      photos: photosOf(receipt),
      lines: asArray(receipt.lines).map(line => ({ ...line, finalPhotos: cleanPhotos(line.finalPhotos) })),
      totalPcs: receipt.totalPcs,
      stitching: await stitchingView(receipt.stitching, receipt.id)
    }
  });
}));

router.post('/stitch-receipts', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildStitchReceipt(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowStitchReceipt', 'stitchReceiptNo', userId, data);
  res.status(201).json({ stitchReceipt: { id: created.id, stitchReceiptNo: created.stitchReceiptNo } });
}));

router.put('/stitch-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowStitchReceipt.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Stitching receipt not found.', 404);
  const data = await buildStitchReceipt(userId, req.body || {}, existing);
  const updated = await prisma.stockFlowStitchReceipt.update({ where: { id: existing.id }, data });
  res.json({ stitchReceipt: { id: updated.id, stitchReceiptNo: updated.stitchReceiptNo } });
}));

/** Marks a finished design as sent to the catalogue upload. */
router.post('/stitch-receipts/:id/exported', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowStitchReceipt.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Stitching receipt not found.', 404);
  const lineId = text(req.body?.lineId, 40);
  const lines = asArray(existing.lines).map(line => (line.id === lineId ? { ...line, exportedAt: new Date().toISOString() } : line));
  await prisma.stockFlowStitchReceipt.update({ where: { id: existing.id }, data: { lines } });
  res.json({ success: true });
}));

router.delete('/stitch-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowStitchReceipt.findFirst({ where: { id: req.params.id, userId }, select: { id: true } });
  if (!existing) throw new FlowError('Stitching receipt not found.', 404);
  if ((await sentStitchLines(userId, existing.id)).size) {
    throw new FlowError('Designs of this receipt are already sent for photo. Delete that photo entry first.', 409);
  }
  await prisma.stockFlowStitchReceipt.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

export {
  prisma,
  guard,
  EPS,
  FlowError,
  handle,
  text,
  pos,
  newId,
  asArray,
  sum,
  ymd,
  dateOnly,
  cleanPhotos,
  photosOf,
  firstThumb,
  createNumbered,
  revalueJobs
};

export default router;
