/**
 * Empire BILLS_einv IRN, ack and signed QR, stamped onto a sale bill,
 * a sales goods return, or a sales credit / debit note.
 * Fill only when the bill has no IRN yet, so a live IRP stamp stays.
 */

const ORDER_TYPES = {
  S1: 'FINISH SALES',
  S51: 'FINISH SALES (GST)',
  P3: 'SALES GOODS RETURN'
};

const NOTE_TYPES = {
  P91: { noteKind: 'credit', noteSide: 'sales' },
  S91: { noteKind: 'debit', noteSide: 'sales' }
};

export function empireTag(remarks) {
  const match = String(remarks || '').match(/\[E:([A-Z0-9]+):(\d+)\]/);
  return match ? { type: match[1], vno: Number(match[2]) } : null;
}

export function signedQrOf(row) {
  const joined = [row.signedQr, row.qrcode1, row.qrcode2, row.qrcode3, row.qrcode4, row.qrcode5, row.qrcode6]
    .map(part => String(part || ''))
    .join('');
  return joined.replace(/\s+/g, '') || null;
}

export function ackDateOf(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function irnOf(value) {
  const irn = String(value || '').trim();
  return irn.length >= 32 ? irn : '';
}

function einvoicePatch(row) {
  const irn = irnOf(row.irn || row.IRN);
  if (!irn) return null;
  return {
    einvoiceIrn: irn,
    einvoiceAckNo: String(row.ack_no || row.ackNo || '').trim() || null,
    einvoiceAckDate: ackDateOf(row.ack_DATE || row.ackDate),
    einvoiceSignedQr: signedQrOf(row),
    einvoiceStatus: 'generated',
    einvoiceMode: 'empire'
  };
}

function liveVoucher(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n >= 100000) return n % 100000;
  return Math.trunc(n);
}

/**
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {string} userId
 * @param {Array<Record<string, string>>} einvRows BILLS_einv rows
 * @param {Array<Record<string, string>>} billRows optional BILLS rows with IRN
 */
export async function applyEmpireEinvoice(prisma, userId, einvRows = [], billRows = []) {
  const byKey = new Map();
  for (const row of billRows) {
    const type = String(row.TYPE || row.type || '').trim().toUpperCase();
    const vno = Number(row.VNO || row.vno);
    const irn = irnOf(row.IRN || row.irn);
    if (!type || !vno || !irn) continue;
    byKey.set(`${type}|${vno}`, { TYPE: type, VNO: vno, irn });
  }
  for (const row of einvRows) {
    const type = String(row.TYPE || row.type || '').trim().toUpperCase();
    const vno = Number(row.VNO || row.vno);
    if (!type || !vno) continue;
    byKey.set(`${type}|${vno}`, { ...byKey.get(`${type}|${vno}`), ...row, TYPE: type, VNO: vno });
  }

  const [orders, notes] = await Promise.all([
    prisma.order.findMany({
      where: { userId, manualType: 'erp_sales' },
      select: {
        id: true, remarks: true, transactionType: true, typeBillNumber: true, invoiceNumber: true,
        einvoiceIrn: true
      }
    }),
    prisma.creditDebitNote.findMany({
      where: { userId, noteSide: 'sales' },
      select: {
        id: true, remarks: true, noteKind: true, noteSide: true, voucherNumber: true, einvoiceIrn: true
      }
    })
  ]);

  const orderIx = new Map();
  for (const order of orders) {
    const tag = empireTag(order.remarks);
    if (tag) orderIx.set(`${tag.type}|${tag.vno}`, order);
    const series = Object.entries(ORDER_TYPES).find(([, name]) => name === order.transactionType)?.[0];
    if (!series) continue;
    const printed = liveVoucher(order.typeBillNumber || order.invoiceNumber);
    const raw = Number(order.typeBillNumber || order.invoiceNumber) || 0;
    if (raw) orderIx.set(`${series}|${raw}`, orderIx.get(`${series}|${raw}`) || order);
    // Printed fallback is only for this year's voucher. A prior-year copy keeps its raw VNO.
    if (printed && raw < 100000) orderIx.set(`${series}|${printed}`, orderIx.get(`${series}|${printed}`) || order);
  }

  const noteIx = new Map();
  for (const note of notes) {
    const tag = empireTag(note.remarks);
    if (tag) noteIx.set(`${tag.type}|${tag.vno}`, note);
    const series = note.noteKind === 'credit' ? 'P91' : 'S91';
    const printed = liveVoucher(note.voucherNumber);
    const raw = Number(note.voucherNumber) || 0;
    if (raw) noteIx.set(`${series}|${raw}`, noteIx.get(`${series}|${raw}`) || note);
    if (printed && raw < 100000) noteIx.set(`${series}|${printed}`, noteIx.get(`${series}|${printed}`) || note);
  }

  const stats = { orders: 0, notes: 0, skip: 0, missing: 0 };
  for (const row of byKey.values()) {
    const patch = einvoicePatch(row);
    if (!patch) { stats.skip += 1; continue; }
    const key = `${row.TYPE}|${row.VNO}`;
    if (ORDER_TYPES[row.TYPE]) {
      const hit = orderIx.get(key);
      if (!hit) { stats.missing += 1; continue; }
      if (hit.einvoiceIrn) { stats.skip += 1; continue; }
      await prisma.order.update({ where: { id: hit.id }, data: patch });
      hit.einvoiceIrn = patch.einvoiceIrn;
      stats.orders += 1;
      continue;
    }
    if (NOTE_TYPES[row.TYPE]) {
      const hit = noteIx.get(key);
      if (!hit) { stats.missing += 1; continue; }
      if (hit.einvoiceIrn) { stats.skip += 1; continue; }
      await prisma.creditDebitNote.update({ where: { id: hit.id }, data: patch });
      hit.einvoiceIrn = patch.einvoiceIrn;
      stats.notes += 1;
      continue;
    }
    stats.skip += 1;
  }
  return stats;
}
