/**
 * Empire HASTE, TRANSPORTS, LABELS and QOPSTOCK.
 * A name already on the master stays. Opening stock is written when the books have none.
 */

function text(value, max = 200) {
  const out = String(value || '').replace(/\s+/g, ' ').trim();
  if (!out || out === '-') return '';
  return out.slice(0, max);
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function dayOf(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function keyOf(value) {
  return text(value, 200).toUpperCase();
}

export async function applyEmpireHaste(prisma, userId, rows = []) {
  const existing = await prisma.hasteMaster.findMany({ where: { userId }, select: { haste: true } });
  const have = new Set(existing.map(row => keyOf(row.haste)));
  let inserted = 0;
  for (const row of rows) {
    const haste = text(row.HASTE || row.haste, 160);
    if (!haste || have.has(keyOf(haste))) continue;
    await prisma.hasteMaster.create({
      data: {
        userId,
        haste,
        brokerName: text(row.ADATIYA || row.brokerName, 160) || null,
        place: text(row.PLACE || row.place, 80) || null,
        transportName: text(row.TRANSPORT || row.transportName, 160) || null,
        address1: text(row.ADDRESS1 || row.address1, 160) || null,
        address2: text(row.ADDRESS2 || row.address2, 160) || null,
        phone1: text(row.PHONE1 || row.phone1, 40) || null,
        phone2: text(row.PHONE2 || row.phone2, 40) || null,
        mobile: text(row.MOBILE || row.mobile, 40) || null,
        contact: text(row.CONTACT || row.contact, 80) || null,
        email: text(row.EMAIL || row.email, 120) || null,
        pincode: text(row.PINNO || row.pincode, 20) || null
      }
    });
    have.add(keyOf(haste));
    inserted += 1;
  }
  return inserted;
}

export async function applyEmpireTransports(prisma, userId, rows = []) {
  const existing = await prisma.transportMaster.findMany({ where: { userId }, select: { transport: true } });
  const have = new Set(existing.map(row => keyOf(row.transport)));
  let inserted = 0;
  for (const row of rows) {
    const transport = text(row.TRANSPORT || row.transport, 160);
    if (!transport || have.has(keyOf(transport))) continue;
    await prisma.transportMaster.create({
      data: {
        userId,
        transport,
        contact: text(row.CONTACT || row.contact, 80) || null,
        phone1: text(row.PHONE1 || row.phone1, 40) || null,
        phone2: text(row.PHONE2 || row.phone2, 40) || null,
        mobile: text(row.MOBILE || row.mobile, 40) || null,
        transporterId: text(row.TransportID_EWB || row.transporterId, 20) || null,
        transportMode: text(row.Transport_MODE || row.transportMode, 20) || null
      }
    });
    have.add(keyOf(transport));
    inserted += 1;
  }
  return inserted;
}

export async function applyEmpireLabels(prisma, userId, rows = []) {
  const existing = await prisma.parcelLabel.findMany({ where: { userId }, select: { partyName: true } });
  const have = new Set(existing.map(row => keyOf(row.partyName)));
  let inserted = 0;
  for (const row of rows) {
    const partyName = text(row.COMPANY || row.partyName, 160);
    if (!partyName || have.has(keyOf(partyName))) continue;
    await prisma.parcelLabel.create({
      data: {
        userId,
        partyName,
        address: text(row.COMBONAME || row.address, 200) || null,
        city: text(row.CUT || row.city, 80) || null,
        phone: text(row.SELL1 || row.phone, 40) || null,
        extra: text(row.EXTRA || row.extra, 120) || null,
        line6: text(row.LINE6 || row.line6, 120) || null
      }
    });
    have.add(keyOf(partyName));
    inserted += 1;
  }
  return inserted;
}

export async function applyEmpireOpeningStock(prisma, userId, rows = []) {
  const existing = await prisma.openingStock.count({ where: { userId } });
  if (existing) return 0;
  let inserted = 0;
  for (const row of rows) {
    const itemName = text(row.screen || row.itemName, 160) || 'OPENING FINISH STOCK';
    const asOfDate = dayOf(row.DATE || row.asOfDate) || new Date('2026-04-01');
    await prisma.openingStock.create({
      data: {
        userId,
        itemName,
        packing: text(row.PACK || row.packing, 40) || null,
        stockType: text(row.STOCKTYPE || row.stockType, 20).toUpperCase() || 'FINISH',
        pcs: num(row.OPSTOCKF ?? row.pcs),
        mts: num(row.OPSTOCKQTY ?? row.mts),
        rate: num(row.RATE ?? row.rate),
        stockValue: num(row.STOCKVALUE ?? row.stockValue),
        asOfDate,
        remarks: text(row.CODE || row.remarks, 80) || 'OPENING STOCK'
      }
    });
    inserted += 1;
  }
  return inserted;
}

export async function applyEmpireMasters(prisma, userId, tables = {}) {
  const haste = await applyEmpireHaste(prisma, userId, tables.haste || []);
  const transports = await applyEmpireTransports(prisma, userId, tables.transports || []);
  const labels = await applyEmpireLabels(prisma, userId, tables.labels || []);
  const opening = await applyEmpireOpeningStock(prisma, userId, tables.qopstock || []);
  return { haste, transports, labels, opening };
}
