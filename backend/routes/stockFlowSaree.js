import express from 'express';
import {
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
} from './stockFlow.js';
import {
  cutFromSarees,
  cuttingCost,
  millReceiptCost,
  perPiece,
  purchaseLineCosts,
  receivedLineValue,
  round2,
  sareesFromCut
} from '../utils/stockFlowCost.js';

/**
 * Saree mill flow: grey purchase from the weaver, printing / dyeing at the mill,
 * and cutting into sarees. Each cutting writes one saree-mill fabric challan and
 * its receipt, so job work, photo and packing carry on as for any other fabric.
 * Tracking only: nothing posts to a ledger, GST, outstanding, or ERP stock.
 */
const router = express.Router();
const TX = { timeout: 30000, maxWait: 10000 };
const perMtr = (total, mtrs) => (mtrs > 0 ? Math.round((Number(total) || 0) / mtrs * 10000) / 10000 : 0);

async function jobPcsOnReceipt(db, receiptId) {
  if (!receiptId) return 0;
  const jobs = await db.stockFlowJobWork.findMany({ where: { receiptId }, select: { totalPcs: true } });
  return sum(jobs, job => job.totalPcs);
}

// ---------- saree step 1: grey purchase ----------

async function sentMtrsOfGrey(db, greyPurchaseId, excludeMillId) {
  const rows = await db.stockFlowMillReceipt.findMany({
    where: { greyPurchaseId, ...(excludeMillId ? { id: { not: excludeMillId } } : {}) },
    select: { mtrsSent: true }
  });
  return sum(rows, row => row.mtrsSent);
}

function greyView(grey, sentMtrs = 0, mills = []) {
  return {
    id: grey.id,
    greyNo: grey.greyNo,
    purchaseDate: ymd(grey.purchaseDate),
    weaverName: grey.weaverName,
    quality: grey.quality,
    takas: grey.takas,
    mtrs: grey.mtrs,
    totalCost: grey.totalCost,
    costPerMtr: perMtr(grey.totalCost, grey.mtrs),
    remark: grey.remark,
    photos: photosOf(grey),
    sentMtrs,
    pendingMtrs: round2(Math.max(0, grey.mtrs - sentMtrs)),
    millReceipts: mills.map(row => ({ id: row.id, millNo: row.millNo, receiptDate: ymd(row.receiptDate), mtrsSent: row.mtrsSent }))
  };
}

async function buildGrey(userId, body, existing) {
  const purchaseDate = dateOnly(body.purchaseDate);
  if (!purchaseDate) throw new FlowError('Choose the grey purchase date.');
  const weaverName = text(body.weaverName, 160);
  if (!weaverName) throw new FlowError('Type the weaver name.');
  const mtrs = round2(pos(body.mtrs));
  if (!mtrs) throw new FlowError('Type the total metres received.');
  if (existing) {
    const sent = await sentMtrsOfGrey(prisma, existing.id);
    if (mtrs + EPS < sent) throw new FlowError(`${sent} m of this grey are already sent to the mill, so metres cannot be below ${sent}.`);
  }
  return {
    purchaseDate,
    weaverName,
    quality: text(body.quality, 120) || null,
    takas: round2(pos(body.takas)),
    mtrs,
    totalCost: round2(pos(body.totalCost)),
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos)
  };
}

/** Writes the challan and receipt a cutting stands for, then revalues the job works on it. */
async function syncCutting(tx, cuttingId) {
  const cutting = await tx.stockFlowCutting.findUnique({
    where: { id: cuttingId },
    include: { millReceipt: { include: { greyPurchase: true } } }
  });
  if (!cutting) return;
  const mill = cutting.millReceipt;
  const grey = mill.greyPurchase;
  const cost = cuttingCost({
    millMtrsReceived: mill.mtrsReceived,
    millGreyCost: mill.greyCost,
    millProcessCost: mill.processCost,
    mtrsUsed: cutting.mtrsUsed,
    totalSarees: cutting.totalSarees,
    chargePerSaree: cutting.chargePerSaree
  });
  const sarees = cutting.totalSarees;
  const cut = cutting.cutPerSaree;
  const lines = [
    { id: 'grey', section: 'grey', part: 'GREY', amount: cost.greyCost },
    { id: 'process', section: 'process', part: 'PRINTING / DYEING', amount: cost.processCost },
    { id: 'cutting', section: 'cutting', part: 'CUTTING', amount: cost.cuttingAmount }
  ].filter((line, index) => line.amount > 0 || index === 0).map(line => ({
    ...line,
    pcs: sarees,
    cut,
    mtrs: 0,
    rate: perPiece(line.amount, sarees),
    per: 'PCS'
  }));
  const remark = `Saree cutting ${cutting.cuttingNo} · mill receipt ${mill.millNo} · grey ${grey.greyNo}`;
  const purchaseData = {
    flowKind: 'saree-mill',
    challanNo: `CUT-${cutting.cuttingNo}`,
    purchaseDate: cutting.cuttingDate,
    supplierName: grey.weaverName,
    quality: grey.quality,
    brokerName: null,
    remark,
    photos: cleanPhotos([...photosOf(grey), ...photosOf(mill)]),
    lines,
    grossAmount: cost.totalCost,
    discountPercent: 0,
    discountAmount: 0,
    taxableAmount: cost.totalCost,
    gstPercent: 0,
    gstAmount: 0,
    roundOff: 0,
    challanAmount: cost.totalCost,
    amountTyped: true,
    suitPcs: sarees,
    perPieceCost: cost.costPerSaree
  };
  const existingPurchase = cutting.purchaseId
    ? await tx.stockFlowPurchase.findUnique({ where: { id: cutting.purchaseId } })
    : null;
  const purchase = existingPurchase
    ? await tx.stockFlowPurchase.update({ where: { id: existingPurchase.id }, data: purchaseData })
    : await tx.stockFlowPurchase.create({ data: { ...purchaseData, userId: cutting.userId } });

  const existingReceipt = cutting.receiptId
    ? await tx.stockFlowReceipt.findUnique({ where: { id: cutting.receiptId } })
    : null;
  const keepIds = new Map(asArray(existingReceipt?.lines).map(line => [line.sourceLineId, line.id]));
  const costs = purchaseLineCosts(lines, cost.totalCost);
  const receiptLines = lines.map((line, index) => ({
    id: keepIds.get(line.id) || newId(),
    sourceLineId: line.id,
    section: line.section,
    part: line.part,
    orderedPcs: sarees,
    pcs: sarees,
    cut,
    mtrs: 0,
    costPerMtr: 0,
    costPerPc: costs[index].costPerPc,
    value: receivedLineValue({ pcs: sarees, mtrs: 0, costPerMtr: 0, costPerPc: costs[index].costPerPc })
  }));
  const receivedValue = sum(receiptLines, line => line.value);
  const receiptData = {
    receiptDate: cutting.cuttingDate,
    purchaseId: purchase.id,
    deliveryNo: null,
    remark,
    photos: photosOf(cutting),
    lines: receiptLines,
    receivedValue,
    suitPcs: sarees,
    perPieceCost: perPiece(receivedValue, sarees)
  };
  let receipt;
  if (existingReceipt) {
    receipt = await tx.stockFlowReceipt.update({ where: { id: existingReceipt.id }, data: receiptData });
  } else {
    const top = await tx.stockFlowReceipt.findFirst({
      where: { userId: cutting.userId },
      orderBy: { receiptNo: 'desc' },
      select: { receiptNo: true }
    });
    receipt = await tx.stockFlowReceipt.create({
      data: { ...receiptData, userId: cutting.userId, receiptNo: (top?.receiptNo || 0) + 1 }
    });
  }
  await tx.stockFlowCutting.update({
    where: { id: cutting.id },
    data: { ...cost, purchaseId: purchase.id, receiptId: receipt.id }
  });
  await revalueJobs(tx, { receiptId: receipt.id });
}

async function revalueMill(tx, millId) {
  const cuttings = await tx.stockFlowCutting.findMany({ where: { millReceiptId: millId }, select: { id: true } });
  for (const cutting of cuttings) await syncCutting(tx, cutting.id);
}

async function revalueGrey(tx, greyId) {
  const grey = await tx.stockFlowGreyPurchase.findUnique({ where: { id: greyId } });
  if (!grey) return;
  const mills = await tx.stockFlowMillReceipt.findMany({ where: { greyPurchaseId: greyId } });
  for (const mill of mills) {
    const cost = millReceiptCost({
      greyMtrs: grey.mtrs,
      greyCost: grey.totalCost,
      mtrsSent: mill.mtrsSent,
      mtrsReceived: mill.mtrsReceived,
      ratePerMtr: mill.ratePerMtr
    });
    await tx.stockFlowMillReceipt.update({ where: { id: mill.id }, data: cost });
    await revalueMill(tx, mill.id);
  }
}

router.get('/grey-purchases', ...guard, handle(async (req, res) => {
  const greys = await prisma.stockFlowGreyPurchase.findMany({
    where: { userId: req.user.userId },
    include: { millReceipts: { select: { mtrsSent: true } } },
    orderBy: [{ purchaseDate: 'desc' }, { greyNo: 'desc' }]
  });
  let rows = greys.map(grey => {
    const sentMtrs = sum(grey.millReceipts, row => row.mtrsSent);
    return {
      id: grey.id,
      greyNo: grey.greyNo,
      purchaseDate: ymd(grey.purchaseDate),
      weaverName: grey.weaverName,
      quality: grey.quality,
      takas: grey.takas,
      mtrs: grey.mtrs,
      totalCost: grey.totalCost,
      sentMtrs,
      pendingMtrs: round2(Math.max(0, grey.mtrs - sentMtrs)),
      thumb: firstThumb(grey)
    };
  });
  if (req.query.pending === '1') rows = rows.filter(row => row.pendingMtrs > EPS);
  res.json({ rows });
}));

router.get('/grey-purchases/:id', ...guard, handle(async (req, res) => {
  const grey = await prisma.stockFlowGreyPurchase.findFirst({
    where: { id: req.params.id, userId: req.user.userId },
    include: { millReceipts: { orderBy: { millNo: 'asc' } } }
  });
  if (!grey) throw new FlowError('Grey purchase not found.', 404);
  const sent = await sentMtrsOfGrey(prisma, grey.id, text(req.query.millReceiptId, 40) || undefined);
  res.json({ grey: greyView(grey, sent, grey.millReceipts) });
}));

router.post('/grey-purchases', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildGrey(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowGreyPurchase', 'greyNo', userId, data);
  res.status(201).json({ grey: { id: created.id, greyNo: created.greyNo } });
}));

router.put('/grey-purchases/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowGreyPurchase.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Grey purchase not found.', 404);
  const data = await buildGrey(userId, req.body || {}, existing);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.stockFlowGreyPurchase.update({ where: { id: existing.id }, data });
    await revalueGrey(tx, existing.id);
    return row;
  }, TX);
  res.json({ grey: { id: updated.id, greyNo: updated.greyNo } });
}));

router.delete('/grey-purchases/:id', ...guard, handle(async (req, res) => {
  const existing = await prisma.stockFlowGreyPurchase.findFirst({ where: { id: req.params.id, userId: req.user.userId }, select: { id: true } });
  if (!existing) throw new FlowError('Grey purchase not found.', 404);
  const mills = await prisma.stockFlowMillReceipt.count({ where: { greyPurchaseId: existing.id } });
  if (mills) throw new FlowError('This grey is already in a mill receipt. Delete that mill receipt first.', 409);
  await prisma.stockFlowGreyPurchase.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- saree step 2: mill receipt ----------

async function cutMtrsOfMill(db, millReceiptId, excludeCuttingId) {
  const rows = await db.stockFlowCutting.findMany({
    where: { millReceiptId, ...(excludeCuttingId ? { id: { not: excludeCuttingId } } : {}) },
    select: { mtrsUsed: true }
  });
  return sum(rows, row => row.mtrsUsed);
}

async function millView(mill, { excludeCuttingId } = {}) {
  const grey = mill.greyPurchase || await prisma.stockFlowGreyPurchase.findUnique({ where: { id: mill.greyPurchaseId } });
  const [cutMtrs, cuttings, greySent, greyMills] = await Promise.all([
    cutMtrsOfMill(prisma, mill.id, excludeCuttingId),
    prisma.stockFlowCutting.findMany({
      where: { millReceiptId: mill.id },
      orderBy: { cuttingNo: 'asc' },
      select: { id: true, cuttingNo: true, cuttingDate: true, mtrsUsed: true, totalSarees: true }
    }),
    sentMtrsOfGrey(prisma, grey.id, mill.id),
    prisma.stockFlowMillReceipt.findMany({ where: { greyPurchaseId: grey.id }, orderBy: { millNo: 'asc' } })
  ]);
  return {
    id: mill.id,
    millNo: mill.millNo,
    receiptDate: ymd(mill.receiptDate),
    greyPurchaseId: mill.greyPurchaseId,
    millName: mill.millName,
    mtrsSent: mill.mtrsSent,
    mtrsReceived: mill.mtrsReceived,
    shortageMtrs: mill.shortageMtrs,
    shortagePercent: mill.shortagePercent,
    greyCost: mill.greyCost,
    ratePerMtr: mill.ratePerMtr,
    processCost: mill.processCost,
    totalCost: mill.totalCost,
    costPerMtr: mill.costPerMtr,
    remark: mill.remark,
    photos: photosOf(mill),
    cutMtrs,
    pendingMtrs: round2(Math.max(0, mill.mtrsReceived - cutMtrs)),
    grey: greyView(grey, greySent, greyMills),
    cuttings: cuttings.map(row => ({
      id: row.id,
      cuttingNo: row.cuttingNo,
      cuttingDate: ymd(row.cuttingDate),
      mtrsUsed: row.mtrsUsed,
      totalSarees: row.totalSarees
    }))
  };
}

async function buildMill(userId, body, existing) {
  const greyPurchaseId = existing ? existing.greyPurchaseId : text(body.greyPurchaseId, 40);
  if (!greyPurchaseId) throw new FlowError('Import the grey purchase (step 1) first.');
  const grey = await prisma.stockFlowGreyPurchase.findFirst({ where: { id: greyPurchaseId, userId } });
  if (!grey) throw new FlowError('That grey purchase was not found.', 404);
  const receiptDate = dateOnly(body.receiptDate);
  if (!receiptDate) throw new FlowError('Choose the mill receipt date.');
  const pending = round2(Math.max(0, grey.mtrs - await sentMtrsOfGrey(prisma, grey.id, existing?.id)));
  const mtrsSent = round2(pos(body.mtrsSent));
  if (!mtrsSent) throw new FlowError('Type the metres sent to the mill.');
  if (mtrsSent > pending + EPS) throw new FlowError(`Only ${pending} m of grey ${grey.greyNo} are left to send.`);
  const mtrsReceived = round2(pos(body.mtrsReceived));
  if (!mtrsReceived) throw new FlowError('Type the metres received from the mill.');
  if (existing) {
    const cut = await cutMtrsOfMill(prisma, existing.id);
    if (mtrsReceived + EPS < cut) throw new FlowError(`${cut} m of this receipt are already cut, so metres received cannot be below ${cut}.`);
  }
  const ratePerMtr = round2(pos(body.ratePerMtr));
  const cost = millReceiptCost({ greyMtrs: grey.mtrs, greyCost: grey.totalCost, mtrsSent, mtrsReceived, ratePerMtr });
  return {
    receiptDate,
    greyPurchaseId,
    millName: text(body.millName, 160) || null,
    mtrsSent,
    mtrsReceived,
    ratePerMtr,
    ...cost,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos)
  };
}

router.get('/mill-receipts', ...guard, handle(async (req, res) => {
  const mills = await prisma.stockFlowMillReceipt.findMany({
    where: { userId: req.user.userId },
    include: { greyPurchase: true, cuttings: { select: { mtrsUsed: true } } },
    orderBy: [{ receiptDate: 'desc' }, { millNo: 'desc' }]
  });
  let rows = mills.map(mill => {
    const cutMtrs = sum(mill.cuttings, row => row.mtrsUsed);
    return {
      id: mill.id,
      millNo: mill.millNo,
      receiptDate: ymd(mill.receiptDate),
      greyNo: mill.greyPurchase.greyNo,
      weaverName: mill.greyPurchase.weaverName,
      millName: mill.millName,
      mtrsSent: mill.mtrsSent,
      mtrsReceived: mill.mtrsReceived,
      shortagePercent: mill.shortagePercent,
      totalCost: mill.totalCost,
      costPerMtr: mill.costPerMtr,
      cutMtrs,
      pendingMtrs: round2(Math.max(0, mill.mtrsReceived - cutMtrs)),
      thumb: firstThumb(mill, mill.greyPurchase)
    };
  });
  if (req.query.forCutting === '1') rows = rows.filter(row => row.pendingMtrs > EPS);
  res.json({ rows });
}));

router.get('/mill-receipts/:id', ...guard, handle(async (req, res) => {
  const mill = await prisma.stockFlowMillReceipt.findFirst({
    where: { id: req.params.id, userId: req.user.userId },
    include: { greyPurchase: true }
  });
  if (!mill) throw new FlowError('Mill receipt not found.', 404);
  res.json({ mill: await millView(mill, { excludeCuttingId: text(req.query.cuttingId, 40) || undefined }) });
}));

router.post('/mill-receipts', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildMill(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowMillReceipt', 'millNo', userId, data);
  res.status(201).json({ mill: { id: created.id, millNo: created.millNo } });
}));

router.put('/mill-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowMillReceipt.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Mill receipt not found.', 404);
  const data = await buildMill(userId, req.body || {}, existing);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.stockFlowMillReceipt.update({ where: { id: existing.id }, data });
    await revalueMill(tx, existing.id);
    return row;
  }, TX);
  res.json({ mill: { id: updated.id, millNo: updated.millNo } });
}));

router.delete('/mill-receipts/:id', ...guard, handle(async (req, res) => {
  const existing = await prisma.stockFlowMillReceipt.findFirst({ where: { id: req.params.id, userId: req.user.userId }, select: { id: true } });
  if (!existing) throw new FlowError('Mill receipt not found.', 404);
  const cuttings = await prisma.stockFlowCutting.count({ where: { millReceiptId: existing.id } });
  if (cuttings) throw new FlowError('This mill receipt is already cut. Delete that cutting first.', 409);
  await prisma.stockFlowMillReceipt.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- saree step 3: cutting ----------

async function buildCutting(userId, body, existing) {
  const millReceiptId = existing ? existing.millReceiptId : text(body.millReceiptId, 40);
  if (!millReceiptId) throw new FlowError('Import the mill receipt (step 2) first.');
  const mill = await prisma.stockFlowMillReceipt.findFirst({ where: { id: millReceiptId, userId } });
  if (!mill) throw new FlowError('That mill receipt was not found.', 404);
  const cuttingDate = dateOnly(body.cuttingDate);
  if (!cuttingDate) throw new FlowError('Choose the cutting date.');
  const available = round2(Math.max(0, mill.mtrsReceived - await cutMtrsOfMill(prisma, mill.id, existing?.id)));
  const mtrsUsed = round2(pos(body.mtrsUsed));
  if (!mtrsUsed) throw new FlowError('Type the metres cut.');
  if (mtrsUsed > available + EPS) throw new FlowError(`Only ${available} m of mill receipt ${mill.millNo} are left to cut.`);
  let totalSarees = Math.floor(pos(body.totalSarees));
  let cutPerSaree = round2(pos(body.cutPerSaree));
  if (!totalSarees && cutPerSaree) totalSarees = sareesFromCut(mtrsUsed, cutPerSaree);
  if (!cutPerSaree && totalSarees) cutPerSaree = cutFromSarees(mtrsUsed, totalSarees);
  if (totalSarees < 1) throw new FlowError('Type the cut per saree or the total sarees.');
  if (existing?.receiptId) {
    const allotted = await jobPcsOnReceipt(prisma, existing.receiptId);
    if (totalSarees + EPS < allotted) {
      throw new FlowError(`${allotted} sarees of this cutting are already given for job work, so total sarees cannot be below ${allotted}.`);
    }
  }
  const chargePerSaree = round2(pos(body.chargePerSaree));
  const cost = cuttingCost({
    millMtrsReceived: mill.mtrsReceived,
    millGreyCost: mill.greyCost,
    millProcessCost: mill.processCost,
    mtrsUsed,
    totalSarees,
    chargePerSaree
  });
  return {
    cuttingDate,
    millReceiptId,
    cutterName: text(body.cutterName, 160) || null,
    mtrsUsed,
    cutPerSaree,
    totalSarees,
    chargePerSaree,
    ...cost,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos)
  };
}

router.get('/cuttings', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const [cuttings, jobs] = await Promise.all([
    prisma.stockFlowCutting.findMany({
      where: { userId },
      include: { millReceipt: { include: { greyPurchase: true } } },
      orderBy: [{ cuttingDate: 'desc' }, { cuttingNo: 'desc' }]
    }),
    prisma.stockFlowJobWork.findMany({ where: { userId }, select: { receiptId: true, totalPcs: true } })
  ]);
  const jobByReceipt = new Map();
  for (const job of jobs) jobByReceipt.set(job.receiptId, round2((jobByReceipt.get(job.receiptId) || 0) + (job.totalPcs || 0)));
  res.json({
    rows: cuttings.map(cutting => ({
      id: cutting.id,
      cuttingNo: cutting.cuttingNo,
      cuttingDate: ymd(cutting.cuttingDate),
      millNo: cutting.millReceipt.millNo,
      greyNo: cutting.millReceipt.greyPurchase.greyNo,
      weaverName: cutting.millReceipt.greyPurchase.weaverName,
      millName: cutting.millReceipt.millName,
      mtrsUsed: cutting.mtrsUsed,
      cutPerSaree: cutting.cutPerSaree,
      totalSarees: cutting.totalSarees,
      totalCost: cutting.totalCost,
      costPerSaree: cutting.costPerSaree,
      jobAvailablePcs: round2(Math.max(0, cutting.totalSarees - (jobByReceipt.get(cutting.receiptId) || 0))),
      thumb: firstThumb(cutting, cutting.millReceipt, cutting.millReceipt.greyPurchase)
    }))
  });
}));

router.get('/cuttings/:id', ...guard, handle(async (req, res) => {
  const cutting = await prisma.stockFlowCutting.findFirst({
    where: { id: req.params.id, userId: req.user.userId },
    include: { millReceipt: { include: { greyPurchase: true } } }
  });
  if (!cutting) throw new FlowError('Cutting not found.', 404);
  res.json({
    cutting: {
      id: cutting.id,
      cuttingNo: cutting.cuttingNo,
      cuttingDate: ymd(cutting.cuttingDate),
      millReceiptId: cutting.millReceiptId,
      cutterName: cutting.cutterName,
      mtrsUsed: cutting.mtrsUsed,
      cutPerSaree: cutting.cutPerSaree,
      totalSarees: cutting.totalSarees,
      greyCost: cutting.greyCost,
      processCost: cutting.processCost,
      chargePerSaree: cutting.chargePerSaree,
      cuttingAmount: cutting.cuttingAmount,
      totalCost: cutting.totalCost,
      costPerSaree: cutting.costPerSaree,
      remark: cutting.remark,
      photos: photosOf(cutting),
      receiptId: cutting.receiptId,
      jobAllottedPcs: await jobPcsOnReceipt(prisma, cutting.receiptId),
      mill: await millView(cutting.millReceipt, { excludeCuttingId: cutting.id })
    }
  });
}));

router.post('/cuttings', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildCutting(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowCutting', 'cuttingNo', userId, data);
  try {
    await prisma.$transaction(tx => syncCutting(tx, created.id), TX);
  } catch (error) {
    await prisma.stockFlowCutting.delete({ where: { id: created.id } }).catch(() => {});
    if (error?.code === 'P2002') throw new FlowError('Another entry took this number. Save again.');
    throw error;
  }
  res.status(201).json({ cutting: { id: created.id, cuttingNo: created.cuttingNo } });
}));

router.put('/cuttings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowCutting.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Cutting not found.', 404);
  const data = await buildCutting(userId, req.body || {}, existing);
  await prisma.$transaction(async (tx) => {
    await tx.stockFlowCutting.update({ where: { id: existing.id }, data });
    await syncCutting(tx, existing.id);
  }, TX);
  res.json({ cutting: { id: existing.id, cuttingNo: existing.cuttingNo } });
}));

router.delete('/cuttings/:id', ...guard, handle(async (req, res) => {
  const existing = await prisma.stockFlowCutting.findFirst({ where: { id: req.params.id, userId: req.user.userId } });
  if (!existing) throw new FlowError('Cutting not found.', 404);
  if (await jobPcsOnReceipt(prisma, existing.receiptId)) {
    throw new FlowError('Sarees of this cutting are already given for job work. Delete that job work first.', 409);
  }
  await prisma.$transaction(async (tx) => {
    if (existing.receiptId) await tx.stockFlowReceipt.deleteMany({ where: { id: existing.receiptId } });
    if (existing.purchaseId) {
      await tx.stockFlowBottomCost.deleteMany({ where: { purchaseId: existing.purchaseId } });
      await tx.stockFlowPurchase.deleteMany({ where: { id: existing.purchaseId } });
    }
    await tx.stockFlowCutting.delete({ where: { id: existing.id } });
  }, TX);
  res.json({ success: true });
}));

export default router;
