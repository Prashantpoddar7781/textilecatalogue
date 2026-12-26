import { billNumbersInText, decodeDataUrl, groupPdfBillPages, isPdfPayload, readPdfBill } from './pdfBillPages.js';
import { PURCHASE_KINDS, parsePdfBillPages, purchasePartyFromLetterhead } from './pdfBillParse.js';

const GEMINI_MODEL = process.env.GEMINI_PHOTO_MODEL || process.env.GEMINI_PURCHASE_MODEL || 'gemini-2.5-flash';
const MAX_PAGES = 4;
const MAX_BULK_FILES = 20;

/** What the photo usually is for each entry screen. */
const KIND_HINTS = {
  purchase: 'a supplier\'s finish-goods purchase invoice (or a purchase return / debit note we sent). The party is the firm name printed at the TOP of the bill (the letterhead seller), not the buyer, and not a name in the SUPPLIER column of the item lines.',
  expense: 'an expense / service bill (rent, electricity, transport, repairs, packing material, professional fees). The party is the SELLER / service provider.',
  grey_purchase: 'a grey (unfinished) fabric purchase bill from a weaver or trader. Lines are fabric qualities with takas and metres. Rate is per metre.',
  mill_receipt: 'a process house / dyeing mill job-work bill or receipt challan. The party is the MILL. Rate is the job rate per metre; look for taka, metres, lot no., challan no.',
  work_receipt: 'a job-worker\'s bill for embroidery / hand work / stitching. Lines are items with pieces and job rate.',
  sales: 'a sales order, handwritten order slip or sales invoice. The party is the BUYER / customer (billed to).',
  note: 'a credit note or debit note. The party is the other firm on the note (not us). Capture the original bill number it refers to.',
  bank: 'a payment proof: cheque, bank deposit slip, NEFT/RTGS/UPI screenshot or cash receipt. The party is who paid us or whom we paid.'
};

const SCHEMA = `{
  "party": {
    "name": "firm name of the other party",
    "gstin": "15-char GSTIN or empty",
    "mobile": "", "address": "", "city": "", "state": "", "pincode": "", "pan": ""
  },
  "docNo": "invoice / bill / challan / note / cheque / UTR number",
  "docDate": "YYYY-MM-DD",
  "refDocNo": "original bill no. a note or receipt refers to, else empty",
  "refDocDate": "YYYY-MM-DD or empty",
  "challanNo": "delivery / receipt challan no. if separate from bill no.",
  "orderNo": "order / PO number if any",
  "lotNo": "lot no. if any",
  "broker": "agent / broker name if printed",
  "transport": { "name": "", "lrNo": "", "vehicleNo": "" },
  "hsn": "main HSN / SAC code",
  "lines": [
    {
      "description": "item / quality / design name",
      "hsn": "",
      "takas": number, "pcs": number, "cut": number, "mts": number, "qty": number,
      "fold": number,
      "unit": "MTR|PCS|KG|NOS",
      "rate": number, "amount": number, "gstRate": number
    }
  ],
  "takaCount": number, "totalMts": number, "totalPcs": number,
  "grossAmount": number,
  "discountPercent": number, "discountAmount": number,
  "otherAdd": number, "otherLess": number,
  "taxableAmount": number,
  "gstRate": number, "cgstAmount": number, "sgstAmount": number, "igstAmount": number,
  "tdsAmount": number, "tcsAmount": number, "roundOff": number,
  "totalAmount": number,
  "payment": { "mode": "CHEQUE|NEFT|RTGS|UPI|CASH|", "bankName": "", "chequeNo": "", "utr": "", "amount": number },
  "remarks": "anything important that has no field above",
  "confidence": "high|medium|low",
  "unclear": ["names of fields you could not read reliably"]
}`;

const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
const num = (v) => {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(String(v).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
/** Printed FOLD 95 means 5% is cut from the metres. 5 is already that percent. */
function lessFoldPercent(value) {
  const n = num(value);
  if (!(n > 0)) return 0;
  if (n > 50 && n <= 100) return round2(100 - n);
  return round2(n);
}
const gstinOf = (v) => text(v).toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 15);

function isoDate(value) {
  const raw = text(value);
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const m = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return '';
}

function parseDataUrl(dataUrl) {
  const { mimeType, data, bytes } = decodeDataUrl(dataUrl);
  if (mimeType === 'application/pdf' || (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
    return { mimeType: 'application/pdf', data };
  }
  if (mimeType.startsWith('image/')) return { mimeType, data };
  return { mimeType: mimeType || 'image/jpeg', data };
}

function stripJsonFence(value) {
  return String(value || '').replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
}

export function normalizePhotoExtraction(raw) {
  const lines = (Array.isArray(raw?.lines) ? raw.lines : []).map(line => {
    const pcs = num(line.pcs);
    const cut = num(line.cut);
    const mts = num(line.mts) || (pcs && cut ? round2(pcs * cut) : 0);
    const rate = num(line.rate);
    const qty = num(line.qty) || mts || pcs;
    const lessFold = lessFoldPercent(line.fold ?? line.lessFold);
    return {
      description: text(line.description),
      hsn: text(line.hsn),
      takas: num(line.takas),
      pcs,
      cut,
      mts,
      qty,
      lessFold,
      unit: text(line.unit).toUpperCase() || (mts ? 'MTR' : 'PCS'),
      rate,
      amount: num(line.amount) || round2(qty * rate),
      gstRate: num(line.gstRate)
    };
  }).filter(line => line.description || line.amount || line.qty);

  const cgst = num(raw?.cgstAmount);
  const sgst = num(raw?.sgstAmount);
  const igst = num(raw?.igstAmount);
  const taxable = num(raw?.taxableAmount) || round2(lines.reduce((s, l) => s + l.amount, 0));
  const gstRate = num(raw?.gstRate) || lines.find(l => l.gstRate)?.gstRate
    || (taxable ? Math.round(((cgst + sgst + igst) / taxable) * 1000) / 10 : 0);

  return {
    party: {
      name: text(raw?.party?.name),
      gstin: gstinOf(raw?.party?.gstin),
      mobile: text(raw?.party?.mobile),
      address: text(raw?.party?.address),
      city: text(raw?.party?.city),
      state: text(raw?.party?.state),
      pincode: text(raw?.party?.pincode),
      pan: text(raw?.party?.pan).toUpperCase() || gstinOf(raw?.party?.gstin).slice(2, 12)
    },
    docNo: text(raw?.docNo),
    docDate: isoDate(raw?.docDate),
    refDocNo: text(raw?.refDocNo),
    refDocDate: isoDate(raw?.refDocDate),
    challanNo: text(raw?.challanNo),
    orderNo: text(raw?.orderNo),
    lotNo: text(raw?.lotNo),
    broker: text(raw?.broker),
    transport: {
      name: text(raw?.transport?.name),
      lrNo: text(raw?.transport?.lrNo),
      vehicleNo: text(raw?.transport?.vehicleNo).toUpperCase()
    },
    hsn: text(raw?.hsn) || lines.find(l => l.hsn)?.hsn || '',
    lines,
    takaCount: num(raw?.takaCount) || lines.reduce((s, l) => s + l.takas, 0),
    totalMts: num(raw?.totalMts) || round2(lines.reduce((s, l) => s + l.mts, 0)),
    totalPcs: num(raw?.totalPcs) || lines.reduce((s, l) => s + l.pcs, 0),
    grossAmount: num(raw?.grossAmount) || round2(lines.reduce((s, l) => s + l.amount, 0)),
    discountPercent: num(raw?.discountPercent),
    discountAmount: num(raw?.discountAmount),
    otherAdd: num(raw?.otherAdd),
    otherLess: num(raw?.otherLess),
    taxableAmount: taxable,
    gstRate,
    cgstAmount: cgst,
    sgstAmount: sgst,
    igstAmount: igst,
    tdsAmount: num(raw?.tdsAmount),
    tcsAmount: num(raw?.tcsAmount),
    roundOff: num(raw?.roundOff),
    totalAmount: num(raw?.totalAmount) || round2(taxable + cgst + sgst + igst),
    payment: {
      mode: text(raw?.payment?.mode).toUpperCase(),
      bankName: text(raw?.payment?.bankName),
      chequeNo: text(raw?.payment?.chequeNo),
      utr: text(raw?.payment?.utr),
      amount: num(raw?.payment?.amount)
    },
    remarks: text(raw?.remarks),
    confidence: ['high', 'medium', 'low'].includes(text(raw?.confidence)) ? text(raw?.confidence) : 'medium',
    unclear: Array.isArray(raw?.unclear) ? raw.unclear.map(text).filter(Boolean) : []
  };
}

/** Sanity checks the user should see before trusting the numbers. */
export function photoWarnings(x) {
  const out = [];
  if (!x.party.name && !x.party.gstin) out.push('Party name not found on the photo.');
  if (x.party.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(x.party.gstin)) out.push(`GSTIN "${x.party.gstin}" does not look valid — check it.`);
  if (!x.docNo) out.push('Bill / document number not found.');
  if (!x.docDate) out.push('Date not found.');
  const tax = x.cgstAmount + x.sgstAmount + x.igstAmount;
  if (x.taxableAmount && x.totalAmount) {
    const expected = x.taxableAmount + tax - x.tdsAmount + x.tcsAmount + x.roundOff;
    if (Math.abs(expected - x.totalAmount) > Math.max(2, x.totalAmount * 0.01)) {
      out.push(`Totals do not add up: taxable ${x.taxableAmount} + tax ${round2(tax)} ≠ bill total ${x.totalAmount}.`);
    }
  }
  const lineSum = x.lines.reduce((s, l) => s + l.amount, 0);
  if (x.lines.length && x.grossAmount && Math.abs(lineSum - x.grossAmount) > Math.max(2, x.grossAmount * 0.01)) {
    out.push('Line amounts do not add up to the bill amount — some lines may be missed.');
  }
  if (x.unclear.length) out.push(`Could not read clearly: ${x.unclear.join(', ')}.`);
  return out;
}

/** Google's own wording when the photo-reader project is shut. */
export function explainPhotoReaderError(status, message) {
  const raw = text(message);
  if (/suspended/i.test(raw)) {
    return 'Bill photos cannot be read right now. Google has suspended the account that reads them, so a new photo-reader key is needed before this will work again.';
  }
  if (/API key not valid|API_KEY_INVALID|permission denied/i.test(raw)) {
    return 'Bill photos cannot be read right now. Google rejected the photo-reader key.';
  }
  return raw || `Could not read the photo (${status}).`;
}

async function readOneDocument(kind, images, series) {
  const pages = [];
  const pdfPages = [];
  for (const image of images) {
    if (!isPdfPayload(image)) {
      pages.push(image);
      continue;
    }
    const read = await readPdfBill(image);
    for (const page of read) {
      pdfPages.push(page);
      if (page.image) pages.push(page.image);
    }
  }
  const parsed = pdfPages.length ? parsePdfBillPages(pdfPages, kind) : null;
  const pdfReady = Boolean(parsed?.party?.name && parsed?.docNo && parsed?.lines?.length);
  let extraction;
  if (pdfReady) {
    extraction = mergePdfParse(kind, normalizePhotoExtraction(parsed), parsed);
  } else {
    try {
      const geminiPages = (pages.length ? pages : images).slice(0, MAX_PAGES);
      const raw = await readWithGemini(kind, geminiPages, series, pdfPages.map(page => page.text).join('\n\n'));
      extraction = mergePdfParse(kind, normalizePhotoExtraction(raw), parsed);
    } catch (error) {
      if (parsed?.party?.name || parsed?.docNo) {
        extraction = mergePdfParse(kind, normalizePhotoExtraction(parsed), parsed);
      } else {
        throw error;
      }
    }
  }
  return { extraction, warnings: photoWarnings(extraction) };
}

async function documentsFromUploads(images, bulk) {
  const docs = [];
  for (const image of images) {
    if (!isPdfPayload(image)) {
      docs.push({ images: [image], label: '' });
      continue;
    }
    const pages = await readPdfBill(image);
    const groups = groupPdfBillPages(pages);
    for (const group of groups) {
      const no = billNumbersInText(group[0].text)[0] || '';
      docs.push({
        images: group.map(page => page.image).filter(Boolean),
        pdfPages: group,
        label: no ? `Bill ${no}` : `Page ${group[0].page}`
      });
    }
  }
  if (!bulk && docs.length > 1 && images.every(image => !isPdfPayload(image))) {
    return [{ images, label: '' }];
  }
  if (!bulk && docs.length === 1) return docs;
  if (!bulk && images.length === 1) return docs;
  return docs;
}

function mergePdfParse(kind, extraction, parsed) {
  if (!parsed) return extraction;
  const next = { ...extraction, party: { ...extraction.party } };
  if (PURCHASE_KINDS.has(kind) && parsed.letterhead) {
    Object.assign(next, purchasePartyFromLetterhead(next, parsed));
  }
  if (PURCHASE_KINDS.has(kind) && parsed.letterhead) {
    next.party.name = parsed.letterhead;
    if (parsed.sellerGstin) next.party.gstin = parsed.sellerGstin;
    if (parsed.party.address && !next.party.address) next.party.address = parsed.party.address;
    if (parsed.party.city && !next.party.city) next.party.city = parsed.party.city;
    if (parsed.party.pan && !next.party.pan) next.party.pan = parsed.party.pan;
  }
  if (!next.docNo && parsed.docNo) next.docNo = parsed.docNo;
  if (!next.docDate && parsed.docDate) next.docDate = parsed.docDate;
  if (!next.challanNo && parsed.challanNo) next.challanNo = parsed.challanNo;
  if (!next.transport?.name && parsed.transport?.name) next.transport = { ...next.transport, ...parsed.transport };
  if (!next.lines.length && parsed.lines.length) {
    const filled = normalizePhotoExtraction(parsed);
    next.lines = filled.lines;
    next.hsn = next.hsn || filled.hsn;
    next.taxableAmount = filled.taxableAmount;
    next.igstAmount = filled.igstAmount;
    next.cgstAmount = filled.cgstAmount;
    next.sgstAmount = filled.sgstAmount;
    next.totalAmount = filled.totalAmount;
    next.grossAmount = filled.grossAmount;
    next.discountPercent = filled.discountPercent;
    next.discountAmount = filled.discountAmount;
    next.gstRate = filled.gstRate;
  }
  if (parsed.docNo) next.docNo = parsed.docNo;
  if (parsed.docDate) next.docDate = parsed.docDate;
  return next;
}

async function readWithGemini(kind, pages, series, pdfText) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.VITE_GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(new Error('Photo entry is not set up on the server (GEMINI_API_KEY missing).'), { status: 400 });
  }
  const chosen = text(series).slice(0, 80);
  const returnDoc = /RETURN/i.test(chosen);
  const prompt = `You read Indian textile business documents for an ERP data entry screen.
The photo${pages.length > 1 ? `s are ${pages.length} pages of ONE document` : ' is one document'}: ${KIND_HINTS[kind] || KIND_HINTS.purchase}
${chosen ? `The user has already chosen the entry type "${chosen}". Read the photo into that type only. ${returnDoc ? 'It is a goods return: quantities and amounts are goods coming back, and the party is the customer who returned them.' : 'Do not treat it as a different voucher type.'}` : ''}
Our own firm is the other side of the document; never return our firm as the party.
On a purchase bill the party is the firm name at the TOP of the bill. A SUPPLIER column on the item lines is the original mill, not the party. The buyer printed as M/s. is not the party.
Read printed and handwritten text. Numbers: no commas or currency symbols. Dates as YYYY-MM-DD (Indian dates are DD/MM/YY).
Use 0 or "" when a value is not on the document — never guess. List every item line.
On a textile invoice, FOLD is out of 100 (95 means 5% less). Put that printed fold in fold. mts is the MTS column (gross metres), not NT.MTR. pcs is the PCS column, not the net metres.
${pdfText ? `The PDF text is:\n${pdfText.slice(0, 12000)}` : ''}
Return only JSON in this shape:
${SCHEMA}`;

  const parts = [
    ...pages.map(page => ({ inlineData: parseDataUrl(page) })),
    { text: prompt }
  ];
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
    })
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw Object.assign(new Error(explainPhotoReaderError(response.status, payload?.error?.message)), { status: 502 });
  }
  const payload = await response.json();
  const raw = payload?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('\n') || '';
  if (!raw.trim()) throw Object.assign(new Error('Nothing could be read from the photo. Try a clearer, straight photo.'), { status: 422 });
  try {
    return JSON.parse(stripJsonFence(raw));
  } catch {
    throw Object.assign(new Error('The photo could not be read properly. Try again with better light.'), { status: 422 });
  }
}

async function readPreparedDocument(kind, doc, series) {
  if (doc.pdfPages?.length) {
    const parsed = parsePdfBillPages(doc.pdfPages, kind);
    const pdfReady = Boolean(parsed?.party?.name && parsed?.docNo && parsed?.lines?.length);
    if (pdfReady) {
      const extraction = mergePdfParse(kind, normalizePhotoExtraction(parsed), parsed);
      return { extraction, warnings: photoWarnings(extraction), label: doc.label || (parsed.docNo ? `Bill ${parsed.docNo}` : '') };
    }
    const images = doc.pdfPages.map(page => page.image).filter(Boolean);
    if (images.length) {
      const read = await readOneDocument(kind, images, series);
      return { ...read, label: doc.label };
    }
    if (parsed?.party?.name || parsed?.docNo) {
      const extraction = mergePdfParse(kind, normalizePhotoExtraction(parsed), parsed);
      return { extraction, warnings: photoWarnings(extraction), label: doc.label };
    }
  }
  const read = await readOneDocument(kind, doc.images, series);
  return { ...read, label: doc.label || (read.extraction.docNo ? `Bill ${read.extraction.docNo}` : '') };
}

export async function extractPhotoEntry(kind, images, series = '', bulk = false) {
  const limit = bulk ? MAX_BULK_FILES : MAX_PAGES;
  const uploads = (Array.isArray(images) ? images : [images]).filter(Boolean).slice(0, limit);
  if (!uploads.length) throw Object.assign(new Error('Attach at least one photo.'), { status: 400 });

  const docs = await documentsFromUploads(uploads, bulk);
  const bills = [];
  for (const doc of docs) {
    bills.push(await readPreparedDocument(kind, doc, series));
  }
  const first = bills[0];
  return { extraction: first.extraction, warnings: first.warnings, bills };
}

export const PHOTO_KINDS = Object.keys(KIND_HINTS);
