const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
const num = (v) => {
  const n = Number(String(v || '').replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

const GSTIN_RE = /\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/;
const SKIP_LETTERHEAD = /^(original|duplicate|triplicate|tax invoice|gstin|pan\b|email|phone|mob|bill no|date\b|m\/s\.?|shree |! )/i;
const PURCHASE_KINDS = new Set(['purchase', 'expense', 'grey_purchase', 'mill_receipt', 'work_receipt']);

function isoDate(value) {
  const raw = text(value);
  const m = raw.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (!m) return '';
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function gstinOf(value) {
  const match = text(value).toUpperCase().match(GSTIN_RE);
  return match ? match[1] : '';
}

function rowText(row) {
  return (row || []).map(cell => cell.str).join(' ').replace(/\s+/g, ' ').trim();
}

function letterheadName(rows) {
  for (const row of rows) {
    const line = rowText(row);
    if (!line || SKIP_LETTERHEAD.test(line)) continue;
    if (GSTIN_RE.test(line)) continue;
    if (/tax invoice|commission agent|cloth merchant/i.test(line)) continue;
    if (/^[_\-.=]+$/.test(line)) continue;
    if (line.length < 3 || line.length > 80) continue;
    if (/\d{6}/.test(line) && /road|market|nagar|street/i.test(line)) continue;
    return line.replace(/\s+/g, ' ').trim();
  }
  return '';
}

function buyerName(rows) {
  for (const row of rows) {
    const line = rowText(row);
    const match = line.match(/M\/s\.?\s+(.+?)(?:\s+BILL\s*NO\b|$)/i);
    if (match) return match[1].replace(/\s+/g, ' ').trim();
  }
  return '';
}

function fieldAfter(rows, label) {
  const re = new RegExp(`${label}\\s*:?\\s*(.+)$`, 'i');
  for (const row of rows) {
    const line = rowText(row);
    const match = line.match(re);
    if (match) return match[1].replace(/^:\s*/, '').trim();
  }
  return '';
}

function headerColumns(rows) {
  for (const row of rows) {
    const names = row.map(cell => cell.str.toUpperCase());
    if (names.includes('HSN') && (names.includes('PCS') || names.includes('MTR') || names.includes('RATE'))) {
      const col = {};
      for (const cell of row) col[cell.str.toUpperCase()] = cell.x;
      return col;
    }
  }
  return null;
}

function nearestColumn(columns, x) {
  let best = '';
  let dist = Infinity;
  for (const [name, cx] of Object.entries(columns)) {
    const d = Math.abs(cx - x);
    if (d < dist) {
      dist = d;
      best = name;
    }
  }
  return dist <= 40 ? best : '';
}

function parseLines(rows) {
  const columns = headerColumns(rows);
  if (!columns) return [];
  const headerY = rows.find(row => row.some(cell => cell.str.toUpperCase() === 'HSN'))?.[0]?.y;
  const lines = [];
  for (const row of rows) {
    if (!row.length) continue;
    if (headerY && row[0].y >= headerY - 2) continue;
    const joined = rowText(row);
    if (/^TOTAL\b/i.test(joined) || /^REMARK/i.test(joined)) break;
    const sr = row.find(cell => /^\d+$/.test(cell.str) && cell.x < (columns.SUPPLIER || columns['SCREEN NAME'] || 80));
    if (!sr) continue;
    const line = { description: '', supplier: '', hsn: '', pcs: 0, mts: 0, fold: 0, rate: 0, unit: '', amount: 0 };
    for (const cell of row) {
      if (cell === sr) continue;
      const col = nearestColumn(columns, cell.x);
      if (col === 'SUPPLIER') line.supplier = [line.supplier, cell.str].filter(Boolean).join(' ');
      else if (col === 'SCREEN NAME' || col === 'QUALITY' || col === 'ITEM' || col === 'DESCRIPTION') {
        line.description = [line.description, cell.str].filter(Boolean).join(' ');
      } else if (col === 'HSN') line.hsn = cell.str.replace(/\D/g, '');
      else if (col === 'PCS') line.pcs = num(cell.str);
      else if (col === 'MTR' || col === 'MTS') line.mts = num(cell.str);
      else if (col === 'FOLD') line.fold = num(cell.str);
      else if (col === 'RATE') line.rate = num(cell.str);
      else if (col === 'PER') line.unit = cell.str.toUpperCase();
      else if (col === 'AMOUNT' || col === 'AMT') line.amount = num(cell.str);
    }
    if (!line.description) line.description = line.supplier;
    const qty = line.unit === 'PCS' || (!line.mts && line.pcs) ? line.pcs : (line.mts || line.pcs);
    if (!line.amount && qty && line.rate) line.amount = round2(qty * line.rate);
    if (line.description || line.amount) lines.push(line);
  }
  return lines;
}

function moneyAfter(rows, label) {
  const re = new RegExp(`${label}[^0-9]*([0-9][0-9,]*\\.?\\d*)`, 'i');
  for (const row of rows) {
    const line = rowText(row);
    if (/^TOTAL\b/i.test(line) && /^TOTAL$/i.test(label)) {
      const amounts = [...line.matchAll(/([0-9][0-9,]*\.\d{2})/g)].map(m => num(m[1]));
      if (amounts.length) return amounts[amounts.length - 1];
    }
    const match = line.match(re);
    if (match) return num(match[1]);
  }
  return 0;
}

/** Read a digital tax-invoice PDF. Purchase party is the letterhead at the top. */
export function parsePdfBillPages(pages, kind = 'purchase') {
  const first = pages[0];
  if (!first?.rows?.length) return null;
  const rows = first.rows;
  const allText = pages.map(page => page.text).join('\n');
  const letterhead = letterheadName(rows);
  const buyer = buyerName(rows);
  const gstins = [...allText.toUpperCase().matchAll(new RegExp(GSTIN_RE, 'g'))].map(m => m[1]);
  const sellerGstin = gstinOf(rowText(rows.find(row => GSTIN_RE.test(rowText(row))) || [])) || gstins[0] || '';
  const buyerGstin = gstins.find(g => g !== sellerGstin) || '';
  const purchase = PURCHASE_KINDS.has(kind);
  const partyName = purchase ? letterhead : (buyer || letterhead);
  const partyGstin = purchase ? sellerGstin : (buyerGstin || sellerGstin);
  const docNo = (fieldAfter(rows, '(?<!E-WAY\\s)BILL\\s*NO') || '').replace(/^:\s*/, '').split(/\s+/)[0];
  const docDate = isoDate(fieldAfter(rows, 'DATE'));
  const challanNo = (fieldAfter(rows, 'CHALLAN\\s*NO') || '').replace(/^:\s*/, '').split(/\s+/)[0];
  const transport = (fieldAfter(rows, '\\bTRANSPORT\\s*:') || '').split(/\s{2,}|\s+STATION\b/i)[0].trim();
  const lrNo = (fieldAfter(rows, 'L\\.?R\\.?\\s*NO') || '').replace(/^:\s*/, '').split(/\s+/)[0];
  const lines = parseLines(rows);
  const lineGross = round2(lines.reduce((sum, line) => sum + line.amount, 0));
  const taxable = moneyAfter(rows, 'Taxable Value') || moneyAfter(rows, 'TOTAL') || lineGross;
  const taxAmount = (label) => {
    for (const row of rows) {
      const line = rowText(row);
      if (!new RegExp(label, 'i').test(line)) continue;
      const eq = line.match(/=\s*([0-9][0-9,]*\.\d{2})/);
      if (eq) return num(eq[1]);
      const amounts = [...line.matchAll(/([0-9][0-9,]*\.\d{2})/g)].map(m => num(m[1])).filter(n => n > 100 || n !== Math.round(n));
      if (amounts.length) return amounts[amounts.length - 1];
    }
    return 0;
  };
  const igst = taxAmount('IGST');
  const cgst = taxAmount('CGST');
  const sgst = taxAmount('SGST');
  const total = moneyAfter(rows, 'NET AMOUNT') || round2(taxable + igst + cgst + sgst);
  let discountPercent = 0;
  if (lineGross && taxable && lineGross - taxable > 1) {
    discountPercent = round2((1 - taxable / lineGross) * 100);
    if (Math.abs(discountPercent - Math.round(discountPercent)) < 0.05) discountPercent = Math.round(discountPercent);
  }
  const gstRateMatch = allText.match(/(?:IGST|CGST|SGST)\s*@\s*([0-9.]+)\s*%/i);
  const addressRow = rows.map(rowText).find(line => /road|market|surat|mumbai|delhi/i.test(line) && !GSTIN_RE.test(line) && line !== letterhead);
  const panMatch = allText.match(/PAN\s*NO\.?\s*:?\s*([A-Z]{5}\d{4}[A-Z])/i);
  if (!partyName && !docNo && !lines.length) return null;
  return {
    party: {
      name: partyName,
      gstin: partyGstin,
      mobile: '',
      address: addressRow || '',
      city: /SURAT/i.test(allText) && purchase ? 'SURAT' : '',
      state: '',
      pincode: '',
      pan: panMatch ? panMatch[1].toUpperCase() : ''
    },
    docNo,
    docDate,
    challanNo,
    transport: { name: transport, lrNo, vehicleNo: '' },
    hsn: lines.find(line => line.hsn)?.hsn || '',
    lines: lines.map(line => ({
      description: line.description,
      supplier: line.supplier,
      hsn: line.hsn,
      pcs: line.pcs,
      mts: line.mts,
      fold: line.fold,
      qty: line.unit === 'PCS' || (!line.mts && line.pcs) ? line.pcs : (line.mts || line.pcs),
      unit: line.unit === 'PCS' ? 'PCS' : (line.mts ? 'MTR' : 'PCS'),
      rate: line.rate,
      amount: line.amount,
      gstRate: gstRateMatch ? num(gstRateMatch[1]) : 0
    })),
    grossAmount: lineGross,
    discountPercent,
    discountAmount: lineGross && taxable ? round2(lineGross - taxable) : 0,
    taxableAmount: taxable,
    gstRate: gstRateMatch ? num(gstRateMatch[1]) : 0,
    cgstAmount: cgst,
    sgstAmount: sgst,
    igstAmount: igst,
    totalAmount: total,
    remarks: '',
    confidence: partyName && docNo && lines.length ? 'high' : 'medium',
    unclear: [],
    letterhead,
    buyer,
    sellerGstin,
    buyerGstin
  };
}

export function purchasePartyFromLetterhead(extraction, parsed) {
  if (!parsed?.letterhead) return extraction;
  const current = text(extraction?.party?.name).toUpperCase();
  const top = parsed.letterhead.toUpperCase();
  const buyer = text(parsed.buyer).toUpperCase();
  const lineSupplier = (parsed.lines || []).map(line => text(line.description).toUpperCase());
  const looksLikeBuyer = buyer && current && (current === buyer || buyer.includes(current) || current.includes(buyer));
  const looksLikeLineSupplier = parsed.lines?.some(line => {
    const supplier = text(line.supplier).toUpperCase();
    return supplier && current && (current === supplier || current.includes(supplier) || supplier.includes(current));
  });
  if (!current || looksLikeBuyer || looksLikeLineSupplier || (!current.includes(top) && !top.includes(current))) {
    return {
      ...extraction,
      party: {
        ...extraction.party,
        name: parsed.letterhead,
        gstin: parsed.sellerGstin || extraction.party?.gstin || ''
      }
    };
  }
  if (parsed.sellerGstin && extraction.party?.gstin && extraction.party.gstin !== parsed.sellerGstin) {
    return { ...extraction, party: { ...extraction.party, gstin: parsed.sellerGstin } };
  }
  return extraction;
}

export { PURCHASE_KINDS };
