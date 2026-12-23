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

function qtyOf(row) {
  const pcs = Number(row.totalPcs || row.pcs || row.despTaka || row.recTaka) || 0;
  const mts = Number(row.totalMts || row.mts || row.despMts || row.recMts || row.greyMts) || 0;
  return { pcs, mts };
}

/**
 * ITC-04: goods sent to a job worker and goods received back.
 * Work despatch / receipt, mill grey despatch, and mill receipt.
 */
export async function buildItc04(prisma, userId, { fromDate, toDate } = {}) {
  const from = fromDate ? indiaDay(fromDate) : '';
  const to = toDate ? indiaDay(toDate) : '';
  const inRange = (value) => {
    const day = indiaDay(value);
    if (!day) return false;
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  };

  const [despatches, receipts, dispatches, millReceipts, suppliers] = await Promise.all([
    prisma.workDespatch.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        id: true, despatchDate: true, createdAt: true, partyName: true, partyGstin: true,
        challanNo: true, transactionType: true, workType: true, totalPcs: true, totalMts: true, hsnCode: true
      }
    }),
    prisma.workReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        id: true, receiptDate: true, createdAt: true, partyName: true, partyGstin: true,
        challanNo: true, billNo: true, voucherNo: true, transactionType: true, workType: true,
        totalPcs: true, totalMts: true, hsnCode: true, workDespatchId: true
      }
    }),
    prisma.greyDispatch.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        id: true, dispatchDate: true, createdAt: true, millName: true, challanNo: true,
        transactionType: true, quality: true, despTaka: true, despMts: true
      }
    }),
    prisma.millReceipt.findMany({
      where: { userId, status: { not: 'cancelled' } },
      select: {
        id: true, receiptDate: true, createdAt: true, millName: true, millGstin: true,
        voucherNo: true, billNo: true, recChallan: true, despNo: true, quality: true,
        recTaka: true, recMts: true, greyMts: true, hsnCode: true, greyDispatchId: true
      }
    }),
    prisma.supplier.findMany({
      where: { userId },
      select: { name: true, gstNumber: true }
    })
  ]);

  const gstinByName = new Map(suppliers.map(row => [String(row.name || '').trim().toUpperCase(), row.gstNumber || '']));
  const gstinOf = (name, stored) => stored || gstinByName.get(String(name || '').trim().toUpperCase()) || '';

  const sent = [];
  for (const row of despatches) {
    if (!inRange(row.despatchDate || row.createdAt)) continue;
    const qty = qtyOf(row);
    sent.push({
      id: row.id,
      table: '4',
      date: row.despatchDate || row.createdAt,
      challanNo: row.challanNo || '',
      series: row.transactionType || 'WORK DESPATCH',
      jobWorker: row.partyName,
      gstin: gstinOf(row.partyName, row.partyGstin),
      goods: row.workType || '',
      hsn: row.hsnCode || '',
      pcs: qty.pcs,
      mts: qty.mts,
      editPath: `/erp/work-despatch?edit=${row.id}`
    });
  }
  for (const row of dispatches) {
    if (!inRange(row.dispatchDate || row.createdAt)) continue;
    sent.push({
      id: row.id,
      table: '4',
      date: row.dispatchDate || row.createdAt,
      challanNo: row.challanNo || '',
      series: row.transactionType || 'PROCESS',
      jobWorker: row.millName,
      gstin: gstinOf(row.millName, ''),
      goods: row.quality || '',
      hsn: '',
      pcs: Number(row.despTaka) || 0,
      mts: Number(row.despMts) || 0,
      editPath: `/erp/grey-dispatch?edit=${row.id}`
    });
  }

  const received = [];
  for (const row of receipts) {
    if (!inRange(row.receiptDate || row.createdAt)) continue;
    const qty = qtyOf(row);
    received.push({
      id: row.id,
      table: '5A',
      date: row.receiptDate || row.createdAt,
      challanNo: row.challanNo || row.billNo || (row.voucherNo != null ? String(row.voucherNo) : ''),
      series: row.transactionType || 'WORK RECEIPT',
      jobWorker: row.partyName,
      gstin: gstinOf(row.partyName, row.partyGstin),
      goods: row.workType || '',
      hsn: row.hsnCode || '',
      pcs: qty.pcs,
      mts: qty.mts,
      originalChallan: '',
      editPath: `/erp/work-receipt?edit=${row.id}`
    });
  }
  for (const row of millReceipts) {
    if (!inRange(row.receiptDate || row.createdAt)) continue;
    received.push({
      id: row.id,
      table: '5A',
      date: row.receiptDate || row.createdAt,
      challanNo: row.recChallan || row.billNo || (row.voucherNo != null ? String(row.voucherNo) : ''),
      series: 'MILL RECEIPT',
      jobWorker: row.millName,
      gstin: gstinOf(row.millName, row.millGstin),
      goods: row.quality || '',
      hsn: row.hsnCode || '',
      pcs: Number(row.recTaka) || 0,
      mts: Number(row.recMts || row.greyMts) || 0,
      originalChallan: row.despNo || '',
      editPath: `/erp/mill-receipt?edit=${row.id}`
    });
  }

  const byDate = (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime();
  sent.sort(byDate);
  received.sort(byDate);

  return {
    fromDate: from || null,
    toDate: to || null,
    sent,
    received,
    sentPcs: sent.reduce((sum, row) => sum + row.pcs, 0),
    sentMts: sent.reduce((sum, row) => sum + row.mts, 0),
    receivedPcs: received.reduce((sum, row) => sum + row.pcs, 0),
    receivedMts: received.reduce((sum, row) => sum + row.mts, 0)
  };
}
