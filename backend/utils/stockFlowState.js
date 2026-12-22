import {
  ALL_SECTIONS,
  isSuitKind,
  cleanStitchRates,
  costSummary,
  designCostRows,
  designKey,
  round2,
  stitchCost
} from './stockFlowCost.js';

/**
 * Every stock flow entry of one user, loaded once, with the quantities and
 * costs each later step and each report needs. Reads only; posts nothing.
 */

export const BOTTOM_LABEL = 'Bottom (added later)';

const list = (value) => (Array.isArray(value) ? value : []);
const qty = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const add = (map, key, value) => map.set(key, round2((map.get(key) || 0) + qty(value)));
const ymd = (value) => (value ? new Date(value).toISOString().slice(0, 10) : '');
const photoList = (value) => list(value).map(photo => {
  const url = typeof photo === 'string' ? photo : photo?.url;
  if (!url) return null;
  return { url, thumb: (typeof photo === 'string' ? photo : photo?.thumb) || url };
}).filter(Boolean);
const thumbOf = (value) => {
  const photo = photoList(value)[0];
  return photo ? photo.thumb || photo.url : undefined;
};
export const daysSince = (value) => {
  if (!value) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86400000));
};
export const unitKey = (stitchReceiptId, lineId) => `${stitchReceiptId}:${lineId}`;

export async function loadFlowState(prisma, userId) {
  const where = { userId };
  const [
    purchases, receipts, dyeings, jobs, jobReceipts, stitchings, stitchReceipts,
    photoSends, photoReceipts, packings, bottomCosts
  ] = await Promise.all([
    prisma.stockFlowPurchase.findMany({ where, orderBy: [{ purchaseDate: 'asc' }, { createdAt: 'asc' }] }),
    prisma.stockFlowReceipt.findMany({ where, orderBy: { receiptNo: 'asc' } }),
    prisma.stockFlowDyeing.findMany({ where, orderBy: { dyeingNo: 'asc' } }),
    prisma.stockFlowJobWork.findMany({ where, orderBy: { jobNo: 'asc' } }),
    prisma.stockFlowJobReceipt.findMany({ where, orderBy: { jobReceiptNo: 'asc' } }),
    prisma.stockFlowStitching.findMany({ where, orderBy: { stitchNo: 'asc' } }),
    prisma.stockFlowStitchReceipt.findMany({ where, orderBy: { stitchReceiptNo: 'asc' } }),
    prisma.stockFlowPhotoSend.findMany({ where, orderBy: { sendNo: 'asc' } }),
    prisma.stockFlowPhotoReceipt.findMany({ where, orderBy: { photoReceiptNo: 'asc' } }),
    prisma.stockFlowPacking.findMany({ where, orderBy: { packingNo: 'asc' } }),
    prisma.stockFlowBottomCost.findMany({ where })
  ]);
  const byId = (rows) => new Map(rows.map(row => [row.id, row]));
  const s = {
    purchases, receipts, dyeings, jobs, jobReceipts, stitchings, stitchReceipts,
    photoSends, photoReceipts, packings, bottomCosts,
    purchase: byId(purchases),
    receipt: byId(receipts),
    dyeing: byId(dyeings),
    job: byId(jobs),
    jobReceipt: byId(jobReceipts),
    stitching: byId(stitchings),
    stitchReceipt: byId(stitchReceipts),
    photoSend: byId(photoSends),
    photoReceipt: byId(photoReceipts),
    packing: byId(packings)
  };

  s.receivedByPurchaseLine = new Map();
  s.receiptsByPurchase = new Map();
  for (const receipt of receipts) {
    for (const line of list(receipt.lines)) add(s.receivedByPurchaseLine, `${receipt.purchaseId}:${line.sourceLineId}`, line.pcs);
    s.receiptsByPurchase.set(receipt.purchaseId, [...(s.receiptsByPurchase.get(receipt.purchaseId) || []), receipt]);
  }
  s.dyedByReceiptLine = new Map();
  s.dyeingsByReceipt = new Map();
  for (const dyeing of dyeings) {
    for (const line of list(dyeing.lines)) add(s.dyedByReceiptLine, `${dyeing.receiptId}:${line.sourceLineId}`, line.pcs);
    s.dyeingsByReceipt.set(dyeing.receiptId, [...(s.dyeingsByReceipt.get(dyeing.receiptId) || []), dyeing]);
  }
  s.jobPcsByReceipt = new Map();
  s.jobPcsByDyeing = new Map();
  s.jobsByPurchase = new Map();
  for (const job of jobs) {
    add(s.jobPcsByReceipt, job.receiptId, job.totalPcs);
    if (job.dyeingId) add(s.jobPcsByDyeing, job.dyeingId, job.totalPcs);
    const purchaseId = s.receipt.get(job.receiptId)?.purchaseId;
    if (purchaseId) s.jobsByPurchase.set(purchaseId, [...(s.jobsByPurchase.get(purchaseId) || []), job]);
  }
  s.programReceived = new Map();
  s.jobReceiptsByJob = new Map();
  for (const receipt of jobReceipts) {
    for (const line of list(receipt.lines)) add(s.programReceived, `${receipt.jobWorkId}:${line.programId}`, line.pcs);
    s.jobReceiptsByJob.set(receipt.jobWorkId, [...(s.jobReceiptsByJob.get(receipt.jobWorkId) || []), receipt]);
  }
  s.stitchedByJobReceiptLine = new Map();
  for (const stitching of stitchings) {
    for (const line of list(stitching.lines)) add(s.stitchedByJobReceiptLine, `${line.jobReceiptId}:${line.jobReceiptLineId}`, line.pcs);
  }
  s.stitchReceived = new Map();
  for (const receipt of stitchReceipts) {
    for (const line of list(receipt.lines)) add(s.stitchReceived, `${receipt.stitchingId}:${line.stitchLineId}`, line.pcs);
  }
  s.sendByUnit = new Map();
  for (const send of photoSends) {
    for (const line of list(send.lines)) s.sendByUnit.set(unitKey(line.stitchReceiptId, line.stitchReceiptLineId), { send, line });
  }
  s.photoBySendLine = new Map();
  for (const receipt of photoReceipts) {
    for (const line of list(receipt.lines)) s.photoBySendLine.set(`${receipt.photoSendId}:${line.sendLineId}`, { receipt, line });
  }
  s.packingByPhotoLine = new Map();
  for (const packing of packings) {
    for (const line of list(packing.lines)) s.packingByPhotoLine.set(`${line.photoReceiptId}:${line.photoReceiptLineId}`, { packing, line });
  }
  s.bottom = new Map(bottomCosts.map(row => [`${row.purchaseId}:${row.designKey}`, row]));

  const summaries = new Map();
  s.jobSummary = (job) => {
    if (!job) return null;
    if (!summaries.has(job.id)) {
      const receipt = s.receipt.get(job.receiptId);
      const dyeing = job.dyeingId ? s.dyeing.get(job.dyeingId) : null;
      summaries.set(job.id, costSummary({
        receiptLines: list(receipt?.lines),
        suitPcs: receipt?.suitPcs,
        perDupattaCharge: dyeing?.perDupattaCharge || 0
      }));
    }
    return summaries.get(job.id);
  };
  s.jobPurchase = (job) => s.purchase.get(s.receipt.get(job?.receiptId)?.purchaseId) || null;
  s.programs = (job) => {
    const rows = [];
    for (const allotment of list(job?.allotments)) {
      for (const program of list(allotment.programs)) {
        rows.push({ ...program, photos: photoList(program.photos), khataName: allotment.khataName, allotmentId: allotment.id });
      }
    }
    return rows;
  };
  s.program = (job, programId) => s.programs(job).find(program => program.id === programId) || null;
  s.bottomCost = (purchaseId, name) => s.bottom.get(`${purchaseId}:${designKey(name)}`)?.costPerPc || 0;
  s.hasBottom = (purchase) => list(purchase?.lines).some(line => line.section === 'bottom' && qty(line.pcs));

  /** Photo, packing and the final cost of one finished design. */
  const finishUnit = (unit, base) => {
    const sent = s.sendByUnit.get(unit.key);
    const photo = sent ? s.photoBySendLine.get(`${sent.send.id}:${sent.line.id}`) : null;
    const packed = photo ? s.packingByPhotoLine.get(`${photo.receipt.id}:${photo.line.id}`) : null;
    const photoCost = qty(photo?.line.photoCost);
    const photoPerPc = unit.pcs ? round2(photoCost / unit.pcs) : 0;
    const packings = list(packed?.line.packings).map(row => ({ type: row.type, cost: qty(row.cost) }));
    const packingPerPc = round2(packings.reduce((total, row) => total + row.cost, 0));
    const rows = [...base.rows];
    if (photoPerPc > 0) rows.push({ label: 'Photo', perPc: photoPerPc });
    for (const row of packings) if (row.cost > 0) rows.push({ label: `Packing (${row.type})`, perPc: round2(row.cost) });
    const totalCost = round2(base.total + photoPerPc + packingPerPc);
    return {
      ...unit,
      baseRows: base.rows,
      baseCost: base.total,
      status: packed ? 'packed' : photo ? 'photo-received' : sent ? 'sent' : 'ready',
      photoSendId: sent?.send.id || null,
      photoSendLineId: sent?.line.id || null,
      sendNo: sent?.send.sendNo || 0,
      sentDate: ymd(sent?.send.sendDate),
      photographerName: sent?.send.photographerName || '',
      photoReceiptId: photo?.receipt.id || null,
      photoReceiptLineId: photo?.line.id || null,
      photoReceiptNo: photo?.receipt.photoReceiptNo || 0,
      photoDate: ymd(photo?.receipt.receiptDate),
      photoCost,
      photoPerPc,
      shootPhotos: photoList(photo?.line.photos),
      packingId: packed?.packing.id || null,
      packingLineId: packed?.line.id || null,
      packingNo: packed?.packing.packingNo || 0,
      packingDate: ymd(packed?.packing.packingDate),
      packings,
      packingPerPc,
      rows,
      totalCost,
      stockValue: round2(totalCost * unit.pcs),
      daysAtStage: daysSince(packed?.packing.packingDate || photo?.receipt.receiptDate || sent?.send.sendDate || unit.readyDate)
    };
  };

  /**
   * One finished design and where it has reached in photo and packing. A suit is
   * a stitching receipt line; a saree has no stitching, so it is the job work receipt line.
   */
  s.readyUnits = () => {
    const units = [];
    for (const receipt of jobReceipts) {
      const job = s.job.get(receipt.jobWorkId);
      const purchase = s.jobPurchase(job);
      const flowKind = purchase?.flowKind || 'suit';
      if (isSuitKind(flowKind)) continue;
      for (const line of list(receipt.lines)) {
        const program = s.program(job, line.programId);
        const base = designCostRows({ summary: s.jobSummary(job), programRate: Number(program?.rate) || 0 });
        const receiptPhotos = photoList(receipt.photos);
        units.push(finishUnit({
          key: unitKey(receipt.id, line.id),
          flowKind,
          entryStep: 'job-receipt',
          stitchReceiptId: receipt.id,
          stitchReceiptLineId: line.id,
          stitchReceiptNo: receipt.jobReceiptNo,
          readyDate: ymd(receipt.receiptDate),
          stitchingId: null,
          stitchNo: 0,
          stitcherName: program?.khataName || line.khataName || '',
          jobWorkId: job?.id || null,
          jobNo: job?.jobNo || 0,
          khataName: program?.khataName || line.khataName || '',
          purchaseId: purchase?.id || null,
          challanNo: purchase?.challanNo || '',
          supplierName: purchase?.supplierName || '',
          quality: purchase?.quality || '',
          designName: program?.name || line.designName || '',
          pcs: qty(line.pcs),
          finalPhotos: receiptPhotos,
          designPhotos: [
            ...list(program?.photos).map(photo => ({ ...photo, from: 'Program' })),
            ...receiptPhotos.map(photo => ({ ...photo, from: 'Job work receipt' }))
          ],
          thumb: program?.photos?.[0]?.thumb || thumbOf(receipt.photos),
          stitchCost: 0,
          bottomPerPc: 0,
          bottomPending: false
        }, base));
      }
    }
    for (const receipt of stitchReceipts) {
      const stitching = s.stitching.get(receipt.stitchingId);
      for (const line of list(receipt.lines)) {
        const stitchLine = list(stitching?.lines).find(row => row.id === line.stitchLineId);
        const jobReceipt = s.jobReceipt.get(stitchLine?.jobReceiptId);
        const jobReceiptLine = list(jobReceipt?.lines).find(row => row.id === stitchLine?.jobReceiptLineId);
        const job = s.job.get(jobReceipt?.jobWorkId);
        const program = s.program(job, jobReceiptLine?.programId);
        const purchase = s.jobPurchase(job);
        const designName = program?.name || jobReceiptLine?.designName || line.designName;
        const rates = cleanStitchRates(stitchLine?.rates);
        const bottomPerPc = s.bottomCost(purchase?.id, designName);
        const base = designCostRows({
          summary: s.jobSummary(job),
          programRate: Number(program?.rate) || 0,
          rates,
          extras: [{ label: BOTTOM_LABEL, perPc: bottomPerPc }]
        });
        const finalPhotos = photoList(line.finalPhotos);
        units.push(finishUnit({
          key: unitKey(receipt.id, line.id),
          flowKind: purchase?.flowKind || 'suit',
          entryStep: 'stitch-receipt',
          stitchReceiptId: receipt.id,
          stitchReceiptLineId: line.id,
          stitchReceiptNo: receipt.stitchReceiptNo,
          readyDate: ymd(receipt.receiptDate),
          stitchingId: stitching?.id || null,
          stitchNo: stitching?.stitchNo || 0,
          stitcherName: stitching?.stitcherName || '',
          jobWorkId: job?.id || null,
          jobNo: job?.jobNo || 0,
          khataName: program?.khataName || jobReceiptLine?.khataName || '',
          purchaseId: purchase?.id || null,
          challanNo: purchase?.challanNo || '',
          supplierName: purchase?.supplierName || '',
          quality: purchase?.quality || '',
          designName,
          pcs: qty(line.pcs),
          finalPhotos,
          designPhotos: [
            ...finalPhotos.map(photo => ({ ...photo, from: 'Final design' })),
            ...photoList(stitchLine?.photos).map(photo => ({ ...photo, from: 'Stitching / jharkan' })),
            ...list(program?.photos).map(photo => ({ ...photo, from: 'Program' }))
          ],
          thumb: thumbOf(line.finalPhotos) || thumbOf(stitchLine?.photos) || program?.photos?.[0]?.thumb,
          stitchCost: stitchCost(rates),
          bottomPerPc,
          bottomPending: !!purchase && !s.hasBottom(purchase) && !bottomPerPc
        }, base));
      }
    }
    return units;
  };

  s.sectionLabel = (key) => ALL_SECTIONS.find(section => section.key === key)?.label || key;
  return s;
}
