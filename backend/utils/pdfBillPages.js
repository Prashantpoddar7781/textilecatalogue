import { createCanvas } from '@napi-rs/canvas';

// Railway runs Node 18. pdf.js calls Promise.withResolvers, which arrived in Node 22.
if (typeof Promise.withResolvers !== 'function') {
  Promise.withResolvers = function withResolvers() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46]; // %PDF

let pdfjsLib = null;
async function pdfjs() {
  if (!pdfjsLib) pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsLib;
}

export function decodeDataUrl(dataUrl) {
  const raw = String(dataUrl || '');
  const match = raw.match(/^data:([^;,]+)?(?:;[^,]*)?;base64,(.+)$/i);
  const mimeType = (match?.[1] || '').toLowerCase();
  const data = match ? match[2] : raw.split(',').pop();
  const bytes = Buffer.from(String(data || ''), 'base64');
  return { mimeType, bytes, data: String(data || '') };
}

export function isPdfPayload(dataUrl) {
  const { mimeType, bytes } = decodeDataUrl(dataUrl);
  if (mimeType === 'application/pdf') return true;
  return bytes.length >= 4 && PDF_MAGIC.every((b, i) => bytes[i] === b);
}

function itemRows(items) {
  const rows = new Map();
  for (const item of items) {
    const str = String(item.str || '').trim();
    if (!str) continue;
    const x = Math.round(item.transform[4]);
    const y = Math.round(item.transform[5]);
    if (!rows.has(y)) rows.set(y, []);
    const row = rows.get(y);
    if (!row.some(cell => cell.x === x && cell.str === str)) row.push({ x, y, str });
  }
  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, cells]) => cells.sort((a, b) => a.x - b.x));
}

async function renderPage(page) {
  const viewport = page.getViewport({ scale: 1.6 });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  const jpeg = canvas.toBuffer('image/jpeg', 82);
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

/** Read a PDF data URL into page text and positioned words. JPEG render is only for a page with no text. */
export async function readPdfBill(dataUrl, { maxPages = 20 } = {}) {
  const { bytes } = decodeDataUrl(dataUrl);
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(bytes), disableWorker: true, useSystemFonts: true }).promise;
  const pages = [];
  const limit = Math.min(doc.numPages, maxPages);
  for (let n = 1; n <= limit; n += 1) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const rows = itemRows(content.items);
    const items = rows.flat();
    const text = rows.map(row => row.map(cell => cell.str).join(' ')).join('\n');
    let image = '';
    if (text.replace(/\s+/g, '').length < 40) {
      try {
        image = await renderPage(page);
      } catch (error) {
        console.warn('PDF page render failed:', error.message);
      }
    }
    pages.push({ page: n, text, items, rows, image });
  }
  return pages;
}

/** Pages of one PDF, grouped when the bill number changes. */
export function groupPdfBillPages(pages) {
  const groups = [];
  for (const page of pages) {
    const no = billNumbersInText(page.text)[0] || '';
    const last = groups[groups.length - 1];
    const lastNo = last ? (billNumbersInText(last[0].text)[0] || '') : '';
    if (last && (!no || !lastNo || no === lastNo)) last.push(page);
    else groups.push([page]);
  }
  return groups;
}

export function billNumbersInText(text) {
  const found = [];
  const re = /(?<!E-WAY\s)(?<!EWAY\s)BILL\s*NO\s*:?\s*([A-Z0-9][A-Z0-9\/\-]*)/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const value = match[1].replace(/^:/, '').trim();
    if (value && !found.includes(value)) found.push(value);
  }
  return found;
}
