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
  createNumbered
} from './stockFlow.js';
import { FLOW_KINDS, designCostRows, designKey, isMillKind, isSuitKind, purchaseLineCosts, round2 } from '../utils/stockFlowCost.js';
import { daysSince, loadFlowState, unitKey } from '../utils/stockFlowState.js';

/**
 * Stock flow steps 8 to 10 (sent for photo, photo received, packing), the bottom
 * cost added later, and the stock reports. Tracking only: nothing posts to a
 * ledger, GST, outstanding, or ERP stock.
 */
const router = express.Router();

const unitsByKey = (state) => new Map(state.readyUnits().map(unit => [unit.key, unit]));

/** The flow a list is for (suit, suit-mill, saree-resale, saree-mill); every flow when the query names none. */
const kindQuery = (req) => (FLOW_KINDS.includes(req.query?.kind) ? req.query.kind : null);
const ofKind = (req, unit) => !kindQuery(req) || unit?.flowKind === kindQuery(req);
const anyOfKind = (req, units) => !kindQuery(req) || units.some(unit => ofKind(req, unit));

// ---------- step 8: sent for photo ----------

function buildSendLines(state, body, existing) {
  const units = unitsByKey(state);
  const keep = new Map(asArray(existing?.lines).map(line => [unitKey(line.stitchReceiptId, line.stitchReceiptLineId), line]));
  const lines = [];
  const seen = new Set();
  for (const item of asArray(body.lines)) {
    const key = unitKey(text(item?.stitchReceiptId, 40), text(item?.stitchReceiptLineId, 40));
    const unit = units.get(key);
    if (!unit || seen.has(key)) continue;
    seen.add(key);
    const other = state.sendByUnit.get(key);
    if (other && other.send.id !== existing?.id) {
      throw new FlowError(`${unit.designName} is already sent for photo on lot ${other.send.sendNo}.`);
    }
    lines.push({
      id: keep.get(key)?.id || newId(),
      stitchReceiptId: unit.stitchReceiptId,
      stitchReceiptLineId: unit.stitchReceiptLineId,
      designName: unit.designName,
      pcs: unit.pcs
    });
  }
  if (!lines.length) throw new FlowError('Pick at least one design to send for photo.');
  for (const line of asArray(existing?.lines)) {
    if (!state.photoBySendLine.get(`${existing.id}:${line.id}`)) continue;
    if (!lines.some(row => row.id === line.id)) {
      throw new FlowError(`${line.designName}: the photo is already received, so it cannot be removed.`);
    }
  }
  return lines;
}

async function buildSend(userId, body, existing) {
  const sendDate = dateOnly(body.sendDate);
  if (!sendDate) throw new FlowError('Choose the date sent for photo.');
  const state = await loadFlowState(prisma, userId);
  const lines = buildSendLines(state, body, existing);
  return {
    sendDate,
    photographerName: text(body.photographerName, 160) || null,
    remark: text(body.remark, 500) || null,
    lines,
    totalPcs: sum(lines, line => line.pcs)
  };
}

router.get('/ready-designs', ...guard, handle(async (req, res) => {
  const state = await loadFlowState(prisma, req.user.userId);
  res.json({ rows: state.readyUnits().filter(unit => ofKind(req, unit)) });
}));

router.get('/photo-sends', ...guard, handle(async (req, res) => {
  const state = await loadFlowState(prisma, req.user.userId);
  const units = unitsByKey(state);
  const sends = [...state.photoSends].reverse().filter(send => anyOfKind(req,
    asArray(send.lines).map(line => units.get(unitKey(line.stitchReceiptId, line.stitchReceiptLineId)))));
  let rows = sends.map(send => {
    const lines = asArray(send.lines).map(line => units.get(unitKey(line.stitchReceiptId, line.stitchReceiptLineId)));
    const receivedCount = asArray(send.lines).filter(line => state.photoBySendLine.get(`${send.id}:${line.id}`)).length;
    return {
      id: send.id,
      sendNo: send.sendNo,
      sendDate: ymd(send.sendDate),
      photographerName: send.photographerName || '',
      designs: asArray(send.lines).map(line => line.designName),
      totalPcs: sum(lines, unit => unit?.pcs),
      designCount: lines.length,
      receivedCount,
      pendingCount: lines.length - receivedCount,
      thumb: lines.map(unit => unit?.thumb).find(Boolean)
    };
  });
  if (req.query.forReceipt === '1') rows = rows.filter(row => row.pendingCount > 0);
  res.json({ rows });
}));

router.get('/photo-sends/:id', ...guard, handle(async (req, res) => {
  const state = await loadFlowState(prisma, req.user.userId);
  const send = state.photoSend.get(req.params.id);
  if (!send) throw new FlowError('Photo entry not found.', 404);
  const units = unitsByKey(state);
  res.json({
    photoSend: {
      id: send.id,
      sendNo: send.sendNo,
      sendDate: ymd(send.sendDate),
      photographerName: send.photographerName || '',
      remark: send.remark,
      lines: asArray(send.lines).map(line => ({
        id: line.id,
        stitchReceiptId: line.stitchReceiptId,
        stitchReceiptLineId: line.stitchReceiptLineId,
        received: !!state.photoBySendLine.get(`${send.id}:${line.id}`),
        unit: units.get(unitKey(line.stitchReceiptId, line.stitchReceiptLineId)) || null
      }))
    }
  });
}));

router.post('/photo-sends', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildSend(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowPhotoSend', 'sendNo', userId, data);
  res.status(201).json({ photoSend: { id: created.id, sendNo: created.sendNo } });
}));

router.put('/photo-sends/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowPhotoSend.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Photo entry not found.', 404);
  const data = await buildSend(userId, req.body || {}, existing);
  const updated = await prisma.stockFlowPhotoSend.update({ where: { id: existing.id }, data });
  res.json({ photoSend: { id: updated.id, sendNo: updated.sendNo } });
}));

router.delete('/photo-sends/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowPhotoSend.findFirst({ where: { id: req.params.id, userId }, select: { id: true } });
  if (!existing) throw new FlowError('Photo entry not found.', 404);
  const received = await prisma.stockFlowPhotoReceipt.count({ where: { photoSendId: existing.id } });
  if (received) throw new FlowError('Photos of this lot are already received. Delete that photo receipt first.', 409);
  await prisma.stockFlowPhotoSend.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- step 9: photo received ----------

function photoSource(state, sendId, excludeReceiptId) {
  const send = state.photoSend.get(sendId);
  if (!send) throw new FlowError('That photo lot was not found.', 404);
  const units = unitsByKey(state);
  const lines = [];
  for (const line of asArray(send.lines)) {
    const got = state.photoBySendLine.get(`${send.id}:${line.id}`);
    if (got && got.receipt.id !== excludeReceiptId) continue;
    const unit = units.get(unitKey(line.stitchReceiptId, line.stitchReceiptLineId));
    if (!unit) continue;
    lines.push({ sendLineId: line.id, unit });
  }
  return {
    photoSend: {
      id: send.id,
      sendNo: send.sendNo,
      sendDate: ymd(send.sendDate),
      photographerName: send.photographerName || ''
    },
    lines
  };
}

async function buildPhotoReceipt(userId, body, existing) {
  const state = await loadFlowState(prisma, userId);
  const photoSendId = existing ? existing.photoSendId : text(body.photoSendId, 40);
  if (!photoSendId) throw new FlowError('Import the photo lot first.');
  const receiptDate = dateOnly(body.receiptDate);
  if (!receiptDate) throw new FlowError('Choose the date the photos came back.');
  const source = photoSource(state, photoSendId, existing?.id);
  const keep = new Map(asArray(existing?.lines).map(line => [line.sendLineId, line.id]));
  const lines = [];
  for (const item of asArray(body.lines)) {
    const row = source.lines.find(line => line.sendLineId === item?.sendLineId);
    if (!row || lines.some(line => line.sendLineId === row.sendLineId)) continue;
    const photoCost = round2(pos(item.photoCost));
    lines.push({
      id: keep.get(row.sendLineId) || newId(),
      sendLineId: row.sendLineId,
      designName: row.unit.designName,
      pcs: row.unit.pcs,
      photoCost,
      perPc: row.unit.pcs ? round2(photoCost / row.unit.pcs) : 0,
      photos: cleanPhotos(item.photos)
    });
  }
  if (!lines.length) throw new FlowError('Tick at least one design whose photo is received.');
  for (const line of asArray(existing?.lines)) {
    if (!state.packingByPhotoLine.get(`${existing.id}:${line.id}`)) continue;
    if (!lines.some(row => row.id === line.id)) {
      throw new FlowError(`${line.designName} is already packed, so it cannot be removed.`);
    }
  }
  return {
    receiptDate,
    photoSendId,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos),
    lines,
    totalCost: sum(lines, line => line.photoCost)
  };
}

router.get('/photo-receipts', ...guard, handle(async (req, res) => {
  const state = await loadFlowState(prisma, req.user.userId);
  const units = unitsByKey(state);
  const unitsOfSend = (send) => asArray(send?.lines).map(line => units.get(unitKey(line.stitchReceiptId, line.stitchReceiptLineId)));
  res.json({
    rows: [...state.photoReceipts].reverse().filter(receipt => anyOfKind(req, unitsOfSend(state.photoSend.get(receipt.photoSendId)))).map(receipt => {
      const send = state.photoSend.get(receipt.photoSendId);
      const lines = asArray(receipt.lines);
      const unitOf = (line) => {
        const sendLine = asArray(send?.lines).find(row => row.id === line.sendLineId);
        return sendLine ? units.get(unitKey(sendLine.stitchReceiptId, sendLine.stitchReceiptLineId)) : null;
      };
      const packedCount = lines.filter(line => state.packingByPhotoLine.get(`${receipt.id}:${line.id}`)).length;
      return {
        id: receipt.id,
        photoReceiptNo: receipt.photoReceiptNo,
        receiptDate: ymd(receipt.receiptDate),
        sendNo: send?.sendNo || 0,
        photographerName: send?.photographerName || '',
        designs: lines.map(line => line.designName),
        totalPcs: sum(lines, line => unitOf(line)?.pcs ?? line.pcs),
        totalCost: receipt.totalCost,
        packedCount,
        thumb: lines.map(line => cleanPhotos(line.photos)[0]?.thumb || unitOf(line)?.thumb).find(Boolean) || firstThumb(receipt)
      };
    })
  });
}));

router.get('/photo-receipts/source', ...guard, handle(async (req, res) => {
  const photoSendId = text(req.query.photoSendId, 40);
  if (!photoSendId) throw new FlowError('Pick a photo lot.');
  const state = await loadFlowState(prisma, req.user.userId);
  res.json({ source: photoSource(state, photoSendId, text(req.query.photoReceiptId, 40) || undefined) });
}));

router.get('/photo-receipts/:id', ...guard, handle(async (req, res) => {
  const state = await loadFlowState(prisma, req.user.userId);
  const receipt = state.photoReceipt.get(req.params.id);
  if (!receipt) throw new FlowError('Photo receipt not found.', 404);
  res.json({
    photoReceipt: {
      id: receipt.id,
      photoReceiptNo: receipt.photoReceiptNo,
      receiptDate: ymd(receipt.receiptDate),
      photoSendId: receipt.photoSendId,
      remark: receipt.remark,
      photos: photosOf(receipt),
      lines: asArray(receipt.lines).map(line => ({
        ...line,
        photos: cleanPhotos(line.photos),
        packed: !!state.packingByPhotoLine.get(`${receipt.id}:${line.id}`)
      })),
      totalCost: receipt.totalCost,
      source: photoSource(state, receipt.photoSendId, receipt.id)
    }
  });
}));

router.post('/photo-receipts', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildPhotoReceipt(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowPhotoReceipt', 'photoReceiptNo', userId, data);
  res.status(201).json({ photoReceipt: { id: created.id, photoReceiptNo: created.photoReceiptNo } });
}));

router.put('/photo-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowPhotoReceipt.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Photo receipt not found.', 404);
  const data = await buildPhotoReceipt(userId, req.body || {}, existing);
  const updated = await prisma.stockFlowPhotoReceipt.update({ where: { id: existing.id }, data });
  res.json({ photoReceipt: { id: updated.id, photoReceiptNo: updated.photoReceiptNo } });
}));

router.delete('/photo-receipts/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const state = await loadFlowState(prisma, userId);
  const existing = state.photoReceipt.get(req.params.id);
  if (!existing) throw new FlowError('Photo receipt not found.', 404);
  if (asArray(existing.lines).some(line => state.packingByPhotoLine.get(`${existing.id}:${line.id}`))) {
    throw new FlowError('Designs of this photo receipt are already packed. Delete that packing first.', 409);
  }
  await prisma.stockFlowPhotoReceipt.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- step 10: packing ----------

function cleanPackings(raw) {
  return asArray(raw).map(row => ({
    type: text(row?.type, 40).toUpperCase(),
    cost: round2(pos(row?.cost))
  })).filter(row => row.type || row.cost);
}

const photoLineKey = (photoReceiptId, lineId) => `${photoReceiptId}:${lineId}`;

function packingStock(state, excludePackingId) {
  return state.readyUnits().filter(unit => unit.photoReceiptId
    && (!unit.packingId || unit.packingId === excludePackingId));
}

async function buildPacking(userId, body, existing) {
  const packingDate = dateOnly(body.packingDate);
  if (!packingDate) throw new FlowError('Choose the packing date.');
  const state = await loadFlowState(prisma, userId);
  const stock = new Map(packingStock(state, existing?.id).map(unit => [photoLineKey(unit.photoReceiptId, unit.photoReceiptLineId), unit]));
  const keep = new Map(asArray(existing?.lines).map(line => [photoLineKey(line.photoReceiptId, line.photoReceiptLineId), line.id]));
  const lines = [];
  for (const item of asArray(body.lines)) {
    const key = photoLineKey(text(item?.photoReceiptId, 40), text(item?.photoReceiptLineId, 40));
    const unit = stock.get(key);
    if (!unit) {
      const packed = state.packingByPhotoLine.get(key);
      if (packed) throw new FlowError(`${packed.line.designName} is already packed on packing ${packed.packing.packingNo}.`);
      continue;
    }
    if (lines.some(line => photoLineKey(line.photoReceiptId, line.photoReceiptLineId) === key)) continue;
    const packings = cleanPackings(item.packings);
    if (!packings.length) throw new FlowError(`${unit.designName}: choose the packing type and its cost per pc.`);
    const missing = packings.find(row => !row.type);
    if (missing) throw new FlowError(`${unit.designName}: choose the packing type for the cost ${missing.cost}.`);
    const packingPerPc = round2(packings.reduce((total, row) => total + row.cost, 0));
    lines.push({
      id: keep.get(key) || newId(),
      photoReceiptId: unit.photoReceiptId,
      photoReceiptLineId: unit.photoReceiptLineId,
      designName: unit.designName,
      pcs: unit.pcs,
      packings,
      packingPerPc
    });
  }
  if (!lines.length) throw new FlowError('Import at least one design with its packing.');
  return {
    packingDate,
    remark: text(body.remark, 500) || null,
    photos: cleanPhotos(body.photos),
    lines,
    totalPcs: sum(lines, line => line.pcs),
    totalCost: sum(lines, line => line.pcs * line.packingPerPc)
  };
}

router.get('/packing-stock', ...guard, handle(async (req, res) => {
  const state = await loadFlowState(prisma, req.user.userId);
  res.json({ rows: packingStock(state).filter(unit => !unit.packingId && ofKind(req, unit)) });
}));

router.get('/packings', ...guard, handle(async (req, res) => {
  const state = await loadFlowState(prisma, req.user.userId);
  const units = state.readyUnits();
  res.json({
    rows: [...state.packings].reverse().filter(packing => anyOfKind(req, units.filter(unit => unit.packingId === packing.id))).map(packing => {
      const mine = units.filter(unit => unit.packingId === packing.id);
      return {
        id: packing.id,
        packingNo: packing.packingNo,
        packingDate: ymd(packing.packingDate),
        designs: asArray(packing.lines).map(line => line.designName),
        totalPcs: sum(mine, unit => unit.pcs),
        totalCost: packing.totalCost,
        stockValue: sum(mine, unit => unit.stockValue),
        thumb: mine.map(unit => unit.shootPhotos[0]?.thumb || unit.thumb).find(Boolean) || firstThumb(packing)
      };
    })
  });
}));

router.get('/packings/:id', ...guard, handle(async (req, res) => {
  const state = await loadFlowState(prisma, req.user.userId);
  const packing = state.packing.get(req.params.id);
  if (!packing) throw new FlowError('Packing not found.', 404);
  const units = new Map(state.readyUnits().map(unit => [photoLineKey(unit.photoReceiptId, unit.photoReceiptLineId), unit]));
  res.json({
    packing: {
      id: packing.id,
      packingNo: packing.packingNo,
      packingDate: ymd(packing.packingDate),
      remark: packing.remark,
      photos: photosOf(packing),
      lines: asArray(packing.lines).map(line => ({
        ...line,
        unit: units.get(photoLineKey(line.photoReceiptId, line.photoReceiptLineId)) || null
      })),
      totalPcs: packing.totalPcs,
      totalCost: packing.totalCost
    }
  });
}));

router.post('/packings', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const data = await buildPacking(userId, req.body || {}, null);
  const created = await createNumbered('stockFlowPacking', 'packingNo', userId, data);
  res.status(201).json({ packing: { id: created.id, packingNo: created.packingNo } });
}));

router.put('/packings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowPacking.findFirst({ where: { id: req.params.id, userId } });
  if (!existing) throw new FlowError('Packing not found.', 404);
  const data = await buildPacking(userId, req.body || {}, existing);
  const updated = await prisma.stockFlowPacking.update({ where: { id: existing.id }, data });
  res.json({ packing: { id: updated.id, packingNo: updated.packingNo } });
}));

router.delete('/packings/:id', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const existing = await prisma.stockFlowPacking.findFirst({ where: { id: req.params.id, userId }, select: { id: true } });
  if (!existing) throw new FlowError('Packing not found.', 404);
  await prisma.stockFlowPacking.delete({ where: { id: existing.id } });
  res.json({ success: true });
}));

// ---------- bottom cost added later ----------

router.put('/bottom-costs', ...guard, handle(async (req, res) => {
  const userId = req.user.userId;
  const purchaseId = text(req.body?.purchaseId, 40);
  const designName = text(req.body?.designName, 80);
  if (!purchaseId || !designName) throw new FlowError('Pick the design whose bottom cost is to be added.');
  const purchase = await prisma.stockFlowPurchase.findFirst({ where: { id: purchaseId, userId }, select: { id: true } });
  if (!purchase) throw new FlowError('That fabric challan was not found.', 404);
  const key = designKey(designName);
  const costPerPc = round2(pos(req.body?.costPerPc));
  const where = { userId_purchaseId_designKey: { userId, purchaseId, designKey: key } };
  if (!costPerPc) {
    await prisma.stockFlowBottomCost.deleteMany({ where: { userId, purchaseId, designKey: key } });
    return res.json({ bottomCost: null });
  }
  const saved = await prisma.stockFlowBottomCost.upsert({
    where,
    create: { userId, purchaseId, designKey: key, designName, costPerPc },
    update: { designName, costPerPc }
  });
  res.json({ bottomCost: { purchaseId, designName: saved.designName, costPerPc: saved.costPerPc } });
}));

// ---------- reports ----------

const thumbOf = (row) => firstThumb(row);

function fabricReport(s) {
  return s.purchases.map(purchase => {
    const costs = purchaseLineCosts(asArray(purchase.lines), purchase.challanAmount);
    const lines = asArray(purchase.lines).map((line, index) => {
      const pcs = pos(line.pcs);
      const receivedPcs = s.receivedByPurchaseLine.get(`${purchase.id}:${line.id}`) || 0;
      const pendingPcs = round2(Math.max(0, pcs - receivedPcs));
      return {
        id: line.id,
        section: line.section,
        part: line.part,
        pcs,
        cut: line.cut,
        mtrs: line.mtrs,
        receivedPcs,
        pendingPcs,
        pendingValue: round2(pendingPcs * (costs[index]?.costPerPc || 0))
      };
    });
    const receipts = (s.receiptsByPurchase.get(purchase.id) || []).map(receipt => ({
      id: receipt.id,
      receiptNo: receipt.receiptNo,
      receiptDate: ymd(receipt.receiptDate),
      suitPcs: receipt.suitPcs
    }));
    const orderedPcs = sum(lines, line => line.pcs);
    const receivedPcs = sum(lines, line => line.receivedPcs);
    const pendingPcs = sum(lines, line => line.pendingPcs);
    const status = receivedPcs <= EPS ? 'pending' : pendingPcs > EPS ? 'partial' : 'complete';
    return {
      id: purchase.id,
      challanNo: purchase.challanNo,
      purchaseDate: ymd(purchase.purchaseDate),
      supplierName: purchase.supplierName,
      brokerName: purchase.brokerName || '',
      quality: purchase.quality || '',
      challanAmount: purchase.challanAmount,
      suitPcs: purchase.suitPcs,
      perPieceCost: purchase.perPieceCost,
      orderedPcs,
      receivedPcs,
      pendingPcs,
      suitPendingPcs: lines.reduce((max, line) => Math.max(max, line.pendingPcs), 0),
      pendingValue: sum(lines, line => line.pendingValue),
      lines,
      receipts,
      lastReceiptDate: receipts.length ? receipts[receipts.length - 1].receiptDate : '',
      status,
      days: daysSince(purchase.purchaseDate),
      noBottom: !s.hasBottom(purchase),
      thumb: thumbOf(purchase)
    };
  });
}

function dyeingReport(s) {
  const rows = [];
  for (const purchase of s.purchases) {
    const dupattaLines = asArray(purchase.lines).filter(line => line.section === 'dupatta');
    if (!dupattaLines.length) continue;
    const orderedPcs = sum(dupattaLines, line => line.pcs);
    const receipts = [];
    for (const receipt of s.receiptsByPurchase.get(purchase.id) || []) {
      const lines = asArray(receipt.lines).filter(line => line.section === 'dupatta');
      if (!lines.length) continue;
      const receivedPcs = sum(lines, line => line.pcs);
      const dyedPcs = sum(lines, line => s.dyedByReceiptLine.get(`${receipt.id}:${line.id}`) || 0);
      receipts.push({
        id: receipt.id,
        receiptNo: receipt.receiptNo,
        receiptDate: ymd(receipt.receiptDate),
        receivedPcs,
        dyedPcs,
        pendingPcs: round2(Math.max(0, receivedPcs - dyedPcs)),
        days: daysSince(receipt.receiptDate),
        dyeings: (s.dyeingsByReceipt.get(receipt.id) || []).map(dyeing => ({
          id: dyeing.id,
          dyeingNo: dyeing.dyeingNo,
          dyeingDate: ymd(dyeing.dyeingDate),
          dyerName: dyeing.dyerName || '',
          dyedPcs: dyeing.dyedPcs,
          totalCharge: dyeing.totalCharge,
          perDupattaCharge: dyeing.perDupattaCharge
        }))
      });
    }
    const receivedPcs = sum(receipts, row => row.receivedPcs);
    const dyedPcs = sum(receipts, row => row.dyedPcs);
    const pendingPcs = sum(receipts, row => row.pendingPcs);
    const notReceivedPcs = round2(Math.max(0, orderedPcs - receivedPcs));
    const dyeings = receipts.flatMap(row => row.dyeings);
    rows.push({
      id: purchase.id,
      challanNo: purchase.challanNo,
      purchaseDate: ymd(purchase.purchaseDate),
      supplierName: purchase.supplierName,
      quality: purchase.quality || '',
      orderedPcs,
      receivedPcs,
      notReceivedPcs,
      dyedPcs,
      pendingPcs,
      dyers: [...new Set(dyeings.map(row => row.dyerName).filter(Boolean))],
      dyeingCharge: sum(dyeings, row => row.totalCharge),
      receipts,
      oldestPendingDays: receipts.filter(row => row.pendingPcs > EPS).reduce((max, row) => Math.max(max, row.days), 0),
      status: pendingPcs > EPS ? 'pending' : notReceivedPcs > EPS ? 'awaiting' : 'done',
      thumb: thumbOf(purchase)
    });
  }
  return rows;
}

function jobWorkReport(s) {
  const programs = [];
  const noProgram = [];
  for (const job of s.jobs) {
    const purchase = s.jobPurchase(job);
    const receipt = s.receipt.get(job.receiptId);
    const dyeing = job.dyeingId ? s.dyeing.get(job.dyeingId) : null;
    const summary = s.jobSummary(job);
    const base = {
      jobWorkId: job.id,
      jobNo: job.jobNo,
      jobDate: ymd(job.jobDate),
      purchaseId: purchase?.id || null,
      challanNo: purchase?.challanNo || '',
      supplierName: purchase?.supplierName || '',
      quality: purchase?.quality || '',
      receiptNo: receipt?.receiptNo || 0,
      dyeingNo: dyeing?.dyeingNo || null,
      carriedCost: summary?.totalPerSuit || 0,
      days: daysSince(job.jobDate)
    };
    const receiptsOfJob = s.jobReceiptsByJob.get(job.id) || [];
    for (const allotment of asArray(job.allotments)) {
      const list = asArray(allotment.programs);
      for (const program of list) {
        const pcs = pos(program.pcs);
        const receivedPcs = s.programReceived.get(`${job.id}:${program.id}`) || 0;
        const pendingPcs = round2(Math.max(0, pcs - receivedPcs));
        const costPerPc = round2(base.carriedCost + (Number(program.rate) || 0));
        const backs = receiptsOfJob.filter(row => asArray(row.lines).some(line => line.programId === program.id));
        programs.push({
          ...base,
          key: `${job.id}:${program.id}`,
          programId: program.id,
          khataName: allotment.khataName,
          designName: program.name,
          pcs,
          receivedPcs,
          pendingPcs,
          rate: Number(program.rate) || 0,
          costPerPc,
          programAmount: round2(pcs * (Number(program.rate) || 0)),
          pendingValue: round2(pendingPcs * costPerPc),
          lastReceiptDate: backs.length ? ymd(backs[backs.length - 1].receiptDate) : '',
          receipts: backs.map(row => ({
            id: row.id,
            jobReceiptNo: row.jobReceiptNo,
            receiptDate: ymd(row.receiptDate),
            pcs: sum(asArray(row.lines).filter(line => line.programId === program.id), line => line.pcs)
          })),
          status: receivedPcs <= EPS ? 'pending' : pendingPcs > EPS ? 'partial' : 'received',
          thumb: cleanPhotos(program.photos)[0]?.thumb || thumbOf(dyeing) || thumbOf(receipt) || thumbOf(purchase)
        });
      }
      const free = round2(pos(allotment.pcs) - sum(list, program => program.pcs));
      if (free > EPS) {
        noProgram.push({
          ...base,
          key: `${job.id}:${allotment.id}`,
          khataName: allotment.khataName,
          givenPcs: pos(allotment.pcs),
          pcs: free,
          value: round2(free * base.carriedCost),
          thumb: thumbOf(dyeing) || thumbOf(receipt) || thumbOf(purchase)
        });
      }
    }
  }
  const notGiven = [];
  for (const receipt of s.receipts) {
    const availablePcs = round2(Math.max(0, (Number(receipt.suitPcs) || 0) - (s.jobPcsByReceipt.get(receipt.id) || 0)));
    if (availablePcs <= EPS) continue;
    const purchase = s.purchase.get(receipt.purchaseId);
    const dupatta = asArray(receipt.lines).filter(line => line.section === 'dupatta');
    const dupattaPcs = sum(dupatta, line => line.pcs);
    const dyedPcs = sum(dupatta, line => s.dyedByReceiptLine.get(`${receipt.id}:${line.id}`) || 0);
    notGiven.push({
      key: receipt.id,
      receiptId: receipt.id,
      receiptNo: receipt.receiptNo,
      receiptDate: ymd(receipt.receiptDate),
      purchaseId: purchase?.id || null,
      challanNo: purchase?.challanNo || '',
      supplierName: purchase?.supplierName || '',
      quality: purchase?.quality || '',
      availablePcs,
      perPieceCost: receipt.perPieceCost,
      value: round2(availablePcs * (receipt.perPieceCost || 0)),
      dupattaPcs,
      dupattaDyedPcs: dyedPcs,
      days: daysSince(receipt.receiptDate),
      thumb: thumbOf(receipt) || thumbOf(purchase)
    });
  }
  return { programs, noProgram, notGiven };
}

function stitchingReport(s) {
  const stock = [];
  for (const receipt of s.jobReceipts) {
    const job = s.job.get(receipt.jobWorkId);
    const purchase = s.jobPurchase(job);
    if (!isSuitKind(purchase?.flowKind)) continue;
    for (const line of asArray(receipt.lines)) {
      const availablePcs = round2(pos(line.pcs) - (s.stitchedByJobReceiptLine.get(`${receipt.id}:${line.id}`) || 0));
      if (availablePcs <= EPS) continue;
      const program = s.program(job, line.programId);
      const cost = designCostRows({ summary: s.jobSummary(job), programRate: Number(program?.rate) || 0 });
      stock.push({
        key: `${receipt.id}:${line.id}`,
        jobReceiptId: receipt.id,
        jobReceiptNo: receipt.jobReceiptNo,
        receiptDate: ymd(receipt.receiptDate),
        jobNo: job?.jobNo || 0,
        designName: program?.name || line.designName,
        khataName: program?.khataName || line.khataName,
        challanNo: purchase?.challanNo || '',
        supplierName: purchase?.supplierName || '',
        receivedPcs: pos(line.pcs),
        availablePcs,
        costPerPc: cost.total,
        value: round2(availablePcs * cost.total),
        days: daysSince(receipt.receiptDate),
        thumb: program?.photos?.[0]?.thumb || thumbOf(receipt)
      });
    }
  }
  const lines = [];
  for (const stitching of s.stitchings) {
    const receiptsOf = s.stitchReceipts.filter(row => row.stitchingId === stitching.id);
    for (const line of asArray(stitching.lines)) {
      const jobReceipt = s.jobReceipt.get(line.jobReceiptId);
      const source = asArray(jobReceipt?.lines).find(row => row.id === line.jobReceiptLineId);
      const job = s.job.get(jobReceipt?.jobWorkId);
      const program = s.program(job, source?.programId);
      const purchase = s.jobPurchase(job);
      const designName = program?.name || line.designName;
      const bottom = s.bottomCost(purchase?.id, designName);
      const cost = designCostRows({
        summary: s.jobSummary(job),
        programRate: Number(program?.rate) || 0,
        rates: line.rates,
        extras: [{ label: 'Bottom', perPc: bottom }]
      });
      const pcs = pos(line.pcs);
      const receivedPcs = s.stitchReceived.get(`${stitching.id}:${line.id}`) || 0;
      const pendingPcs = round2(Math.max(0, pcs - receivedPcs));
      const backs = receiptsOf.filter(row => asArray(row.lines).some(item => item.stitchLineId === line.id));
      lines.push({
        key: `${stitching.id}:${line.id}`,
        stitchingId: stitching.id,
        stitchNo: stitching.stitchNo,
        stitchDate: ymd(stitching.stitchDate),
        stitcherName: stitching.stitcherName,
        designName,
        khataName: program?.khataName || line.khataName || '',
        challanNo: purchase?.challanNo || '',
        supplierName: purchase?.supplierName || '',
        pcs,
        receivedPcs,
        pendingPcs,
        stitchCost: Number(line.stitchCost) || 0,
        rates: line.rates || {},
        stitchAmount: round2(pcs * (Number(line.stitchCost) || 0)),
        costPerPc: cost.total,
        pendingValue: round2(pendingPcs * cost.total),
        lastReceiptDate: backs.length ? ymd(backs[backs.length - 1].receiptDate) : '',
        receipts: backs.map(row => ({
          id: row.id,
          stitchReceiptNo: row.stitchReceiptNo,
          receiptDate: ymd(row.receiptDate),
          pcs: sum(asArray(row.lines).filter(item => item.stitchLineId === line.id), item => item.pcs)
        })),
        status: receivedPcs <= EPS ? 'pending' : pendingPcs > EPS ? 'partial' : 'received',
        days: daysSince(stitching.stitchDate),
        thumb: cleanPhotos(line.photos)[0]?.thumb || program?.photos?.[0]?.thumb
      });
    }
  }
  return { stock, lines };
}

function bottomReport(s) {
  const rows = [];
  for (const purchase of s.purchases) {
    if (s.hasBottom(purchase) || !isSuitKind(purchase.flowKind)) continue;
    const base = {
      purchaseId: purchase.id,
      challanNo: purchase.challanNo,
      purchaseDate: ymd(purchase.purchaseDate),
      supplierName: purchase.supplierName,
      quality: purchase.quality || '',
      suitPcs: purchase.suitPcs,
      fabricPerPc: purchase.perPieceCost,
      days: daysSince(purchase.purchaseDate)
    };
    const designs = new Map();
    for (const job of s.jobsByPurchase.get(purchase.id) || []) {
      for (const program of s.programs(job)) {
        const name = program.name || '';
        const key = designKey(name);
        if (!key) continue;
        const row = designs.get(key) || {
          designName: name,
          pcs: 0,
          khatas: new Set(),
          jobs: new Map(),
          thumb: program.photos?.[0]?.thumb
        };
        row.pcs = round2(row.pcs + pos(program.pcs));
        row.khatas.add(program.khataName);
        row.jobs.set(job.id, job.jobNo);
        if (!row.thumb) row.thumb = program.photos?.[0]?.thumb;
        designs.set(key, row);
      }
    }
    if (!designs.size) {
      rows.push({ ...base, kind: 'challan', key: purchase.id, designName: '', pcs: purchase.suitPcs, bottomPerPc: 0, status: 'pending', thumb: thumbOf(purchase) });
      continue;
    }
    for (const [key, row] of designs) {
      const bottomPerPc = s.bottom.get(`${purchase.id}:${key}`)?.costPerPc || 0;
      rows.push({
        ...base,
        kind: 'design',
        key: `${purchase.id}:${key}`,
        designName: row.designName,
        pcs: row.pcs,
        khatas: [...row.khatas].filter(Boolean),
        jobs: [...row.jobs].map(([id, jobNo]) => ({ id, jobNo })),
        bottomPerPc,
        status: bottomPerPc > 0 ? 'added' : 'pending',
        thumb: row.thumb || thumbOf(purchase)
      });
    }
  }
  return rows;
}

function overviewReport(s) {
  const fabric = fabricReport(s);
  const dyeing = dyeingReport(s);
  const job = jobWorkReport(s);
  const stitch = stitchingReport(s);
  const units = s.readyUnits();
  const bottom = bottomReport(s);
  const unitStage = (status) => {
    const rows = units.filter(unit => unit.status === status);
    return { pcs: sum(rows, unit => unit.pcs), count: rows.length, value: sum(rows, unit => unit.stockValue) };
  };
  const pendingFabric = fabric.filter(row => row.status !== 'complete');
  const programPending = job.programs.filter(row => row.pendingPcs > EPS);
  const stitchPending = stitch.lines.filter(row => row.pendingPcs > EPS);
  const dyePending = dyeing.filter(row => row.pendingPcs > EPS);
  return {
    stages: [
      { key: 'fabric', label: 'Fabric to receive', report: 'fabric-receipt', pcs: sum(pendingFabric, row => row.suitPendingPcs), count: pendingFabric.length, unit: 'challans', value: sum(pendingFabric, row => row.pendingValue) },
      { key: 'dyeing', label: 'Dupatta to send for dyeing', report: 'dyeing', pcs: sum(dyePending, row => row.pendingPcs), count: dyePending.length, unit: 'challans' },
      { key: 'not-given', label: 'Received, not given to khatawala', report: 'job-work', filter: 'not-given', pcs: sum(job.notGiven, row => row.availablePcs), count: job.notGiven.length, unit: 'receipts', value: sum(job.notGiven, row => row.value) },
      { key: 'khata-program', label: 'With khatawala (program pending)', report: 'job-work', filter: 'pending', pcs: sum(programPending, row => row.pendingPcs), count: programPending.length, unit: 'programs', value: sum(programPending, row => row.pendingValue) },
      { key: 'khata-free', label: 'With khatawala, no program yet', report: 'job-work', filter: 'no-program', pcs: sum(job.noProgram, row => row.pcs), count: job.noProgram.length, unit: 'allotments', value: sum(job.noProgram, row => row.value) },
      { key: 'design-stock', label: 'Designs back, not given for stitching', report: 'stitching', filter: 'stock', pcs: sum(stitch.stock, row => row.availablePcs), count: stitch.stock.length, unit: 'designs', value: sum(stitch.stock, row => row.value) },
      { key: 'stitching', label: 'At stitching / jharkan', report: 'stitching', filter: 'pending', pcs: sum(stitchPending, row => row.pendingPcs), count: stitchPending.length, unit: 'designs', value: sum(stitchPending, row => row.pendingValue) },
      { key: 'ready', label: 'Ready, not sent for photo', report: 'photo', filter: 'ready', unit: 'designs', ...unitStage('ready') },
      { key: 'sent', label: 'At photographer', report: 'photo', filter: 'sent', unit: 'designs', ...unitStage('sent') },
      { key: 'photo-received', label: 'Photo done, not packed', report: 'packing', filter: 'photo-received', unit: 'designs', ...unitStage('photo-received') },
      { key: 'packed', label: 'Packed (final stock)', report: 'packing', filter: 'packed', unit: 'designs', ...unitStage('packed') }
    ],
    bottomPending: bottom.filter(row => row.status === 'pending').length,
    readyStockPcs: sum(units, unit => unit.pcs),
    readyStockValue: sum(units, unit => unit.stockValue)
  };
}

/** The same books seen from one flow: only that flow's challans and everything made from them. */
function scopeState(s, kind) {
  if (!kind) return s;
  const keep = (purchase) => (purchase?.flowKind || 'suit') === kind;
  const keepJob = (job) => keep(s.jobPurchase(job));
  const suit = isSuitKind(kind);
  return {
    ...s,
    purchases: s.purchases.filter(keep),
    receipts: s.receipts.filter(receipt => keep(s.purchase.get(receipt.purchaseId))),
    jobs: s.jobs.filter(keepJob),
    jobReceipts: s.jobReceipts.filter(receipt => keepJob(s.job.get(receipt.jobWorkId))),
    stitchings: suit ? s.stitchings : [],
    stitchReceipts: suit ? s.stitchReceipts : [],
    readyUnits: () => s.readyUnits().filter(unit => (unit.flowKind || 'suit') === kind)
  };
}

const SUIT_ONLY_STAGES = new Set(['dyeing', 'design-stock', 'stitching']);

router.get('/reports/:key', ...guard, handle(async (req, res) => {
  const kind = kindQuery(req);
  const s = scopeState(await loadFlowState(prisma, req.user.userId), kind);
  if (req.params.key === 'overview' && kind && (!isSuitKind(kind) || isMillKind(kind))) {
    const overview = overviewReport(s);
    return res.json({
      ...overview,
      stages: overview.stages.filter(stage => (isSuitKind(kind) || !SUIT_ONLY_STAGES.has(stage.key))
        && (!isMillKind(kind) || stage.key !== 'fabric')),
      bottomPending: isSuitKind(kind) ? overview.bottomPending : 0
    });
  }
  switch (req.params.key) {
    case 'overview': return res.json(overviewReport(s));
    case 'fabric-receipt': return res.json({ rows: fabricReport(s) });
    case 'dyeing': return res.json({ rows: dyeingReport(s) });
    case 'job-work': return res.json(jobWorkReport(s));
    case 'stitching': return res.json(stitchingReport(s));
    case 'photo':
    case 'packing': return res.json({ rows: s.readyUnits() });
    case 'bottom': return res.json({ rows: bottomReport(s) });
    default: throw new FlowError('Unknown report.', 404);
  }
}));

export default router;
