/**
 * ERP share: the open voucher, ledger or report as a PDF, sent on WhatsApp or
 * opened in Gmail. To comes from the account master; a report with no party
 * opens Gmail with only From filled and the PDF attached.
 */
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { invoicesApi, partiesApi } from '../services/api';
import {
  downloadBlob,
  isNativeAndroid,
  sendGmailNative,
  sendWhatsAppFileNative
} from '../services/nativeApp';
import { AccountParty } from '../types';
import { saleBillPrintParts, SaleBillPrintInput } from './stationeryPrint';

export type ErpShareKind = 'whatsapp' | 'mail';

export interface ErpShareDoc {
  blob: Blob;
  fileName: string;
  title: string;
  partyName: string;
  email: string;
  phone: string;
  fromEmail: string;
  companyName: string;
}

type SaleBillLoader = () => Promise<SaleBillPrintInput | null>;

let saleBillLoader: SaleBillLoader | null = null;
let partiesCache: Promise<AccountParty[]> | null = null;
let profileCache: Promise<{ email: string; name: string }> | null = null;

/** Sales registers the open bill so share sends the tax invoice, not the entry screen. */
export function setErpSaleBillShare(loader: SaleBillLoader | null) {
  saleBillLoader = loader;
}

const keyOf = (name?: string | null) => String(name || '')
  .replace(/\s*\.\s*/g, '.')
  .replace(/\s+/g, ' ')
  .trim()
  .toUpperCase();

const PARTY_LABEL = /^(party|party name|party a\/c|a\/c name|account|account name|mill|mill a\/c|mill name|supplier|customer|weaver|dyer|job worker|khatawala|stitcher)s?$/i;

function normalizePartyLabel(label: string) {
  return label
    .replace(/^\d+\.\s*/, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstLabelText(node: Element | null) {
  if (!node) return '';
  const span = node.querySelector(':scope > span') || node.querySelector('span');
  return String(span?.textContent || node.textContent || '').replace(/\s+/g, ' ').trim();
}

/** Label beside or above an account field. Bank keeps Bal. on the same label, so only the first span is read. */
function labelForField(field: HTMLElement) {
  if (field.closest('[data-ledger-search]')) return '';
  const own = field.closest('label');
  if (own) return firstLabelText(own);
  let node: HTMLElement | null = field;
  for (let depth = 0; depth < 3 && node; depth += 1) {
    const prev = node.previousElementSibling;
    if (prev && (prev.matches('label') || prev.matches('span'))) return firstLabelText(prev);
    const parent = node.parentElement;
    if (!parent) break;
    const siblingLabel = Array.from(parent.children).find(child => child.matches('label') && !child.contains(field));
    if (siblingLabel) return firstLabelText(siblingLabel);
    node = parent;
  }
  return '';
}

function markedPartyName() {
  const marked = Array.from(document.querySelectorAll('[data-erp-party]')) as HTMLElement[];
  for (let index = marked.length - 1; index >= 0; index -= 1) {
    const node = marked[index];
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 && rect.height < 1) continue;
    const fromData = String(node.dataset.erpParty || '').trim();
    const fromValue = node instanceof HTMLInputElement ? String(node.value || '').trim() : '';
    const name = fromData || fromValue || String(node.textContent || '').trim();
    if (name && name.length < 180) return name;
  }
  return '';
}

function ledgerOverlayOpen() {
  return Boolean(document.querySelector('[data-erp-ledger-overlay]'));
}

function visibleMain() {
  const mains = Array.from(document.querySelectorAll('main')) as HTMLElement[];
  for (let index = mains.length - 1; index >= 0; index -= 1) {
    const rect = mains[index].getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return mains[index];
  }
  return (document.querySelector('main') || document.body) as HTMLElement;
}

function loadParties() {
  if (!partiesCache) {
    partiesCache = partiesApi.list({ role: 'all' }).then(result => result.parties || []).catch(() => {
      partiesCache = null;
      return [] as AccountParty[];
    });
  }
  return partiesCache;
}

function loadProfile() {
  if (!profileCache) {
    profileCache = invoicesApi.getProfile().then(result => ({
      email: String(result.profile?.email || '').trim(),
      name: String(result.profile?.tradeName || result.profile?.legalName || '').trim()
    })).catch(() => {
      profileCache = null;
      return { email: '', name: '' };
    });
  }
  return profileCache;
}

/** Party typed on the open entry, or the account open on the ledger. */
export function detectErpPartyName() {
  const markedName = markedPartyName();
  if (markedName) return markedName;
  const fields = Array.from(document.querySelectorAll('input, textarea')) as HTMLInputElement[];
  for (const field of fields) {
    if (field.closest('[data-erp-share], header, nav, [data-ledger-search]')) continue;
    if (field.disabled && !field.value) continue;
    const label = normalizePartyLabel(labelForField(field));
    if (!PARTY_LABEL.test(label) || label.length > 24) continue;
    const value = String(field.value || '').trim();
    if (value && value.length < 180) return value;
  }
  return '';
}

function pageTitle() {
  const heading = document.querySelector('header h1, h1');
  return String(heading?.textContent || document.title || 'ERP').replace(/\s+/g, ' ').trim() || 'ERP';
}

function fileSafe(value: string) {
  return value.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'erp';
}

async function canvasToPdf(canvas: HTMLCanvasElement) {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: canvas.width > canvas.height * 1.15 ? 'landscape' : 'portrait' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const imgW = pageW;
  const imgH = canvas.height * imgW / canvas.width;
  const pagePx = Math.floor(canvas.height * pageH / imgH);
  let offset = 0;
  let page = 0;
  while (offset < canvas.height - 1) {
    const sliceH = Math.min(pagePx, canvas.height - offset);
    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    slice.height = sliceH;
    const ctx = slice.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, slice.width, slice.height);
    ctx.drawImage(canvas, 0, offset, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
    if (page) pdf.addPage();
    pdf.addImage(slice.toDataURL('image/jpeg', 0.86), 'JPEG', 0, 0, imgW, sliceH * imgW / canvas.width);
    offset += sliceH;
    page += 1;
  }
  return pdf.output('blob');
}

async function pdfFromElement(element: HTMLElement) {
  const clipped: HTMLElement[] = [];
  const previous: string[] = [];
  const nodes = [element, ...Array.from(element.querySelectorAll<HTMLElement>('*'))];
  for (const node of nodes) {
    const style = window.getComputedStyle(node);
    const clips = /(auto|scroll|hidden)/.test(`${style.overflow}${style.overflowX}${style.overflowY}`);
    if (!clips) continue;
    if (node.scrollHeight <= node.clientHeight + 4 && node.scrollWidth <= node.clientWidth + 4) continue;
    clipped.push(node);
    previous.push(node.style.cssText);
    node.style.overflow = 'visible';
    node.style.maxHeight = 'none';
    node.style.height = 'auto';
  }
  try {
    const canvas = await html2canvas(element, {
      scale: Math.min(2, window.devicePixelRatio || 1.5),
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      windowWidth: Math.max(element.scrollWidth, element.clientWidth),
      windowHeight: Math.max(element.scrollHeight, element.clientHeight),
      ignoreElements: node => {
        if (!(node instanceof HTMLElement)) return false;
        // Keep the node being drawn, and every parent of it. The sale invoice
        // sits in an off-screen box; dropping that box leaves html2canvas with
        // nothing to find.
        if (node === element || node.contains(element)) return false;
        if (node.dataset.erpShare != null || node.dataset.erpNoShare != null) return true;
        // The tax invoice uses <header class="head">. Only the ERP chrome is skipped.
        if (node.matches('header, nav') && !element.contains(node)) return true;
        const style = window.getComputedStyle(node);
        return (style.position === 'fixed' || style.position === 'sticky') && !node.closest('main, table');
      }
    });
    if (!canvas.width || !canvas.height) throw new Error('Could not draw this page.');
    return canvasToPdf(canvas);
  } finally {
    clipped.forEach((node, index) => { node.style.cssText = previous[index]; });
  }
}

async function pdfFromSaleBill(input: SaleBillPrintInput) {
  const built = saleBillPrintParts(input);
  const host = document.createElement('div');
  host.id = 'stationery-preview';
  // Absolute, not fixed: a fixed off-screen box was dropped from the PDF capture.
  host.style.cssText = 'position:absolute;left:-12000px;top:0;width:210mm;background:#fff;';
  host.innerHTML = `<style>${built.pageCss}</style>${built.html}`;
  document.body.appendChild(host);
  try {
    const invoice = host.querySelector('.invoice') as HTMLElement | null;
    if (!invoice) throw new Error('Could not draw the bill.');
    return await pdfFromElement(invoice);
  } finally {
    host.remove();
  }
}

async function pdfFromPage() {
  return pdfFromElement(visibleMain());
}

export async function buildErpShareDoc(): Promise<ErpShareDoc> {
  const [parties, profile] = await Promise.all([loadParties(), loadProfile()]);
  let blob: Blob;
  let title = pageTitle();
  let partyName = detectErpPartyName();

  const bill = !ledgerOverlayOpen() && saleBillLoader ? await saleBillLoader().catch(() => null) : null;
  if (bill?.partyName) {
    blob = await pdfFromSaleBill(bill);
    title = `Bill ${bill.billNo || ''}`.trim();
    partyName = bill.partyName;
  } else {
    blob = await pdfFromPage();
  }

  const party = parties.find(row => keyOf(row.name) === keyOf(partyName) || keyOf(row.organizationName) === keyOf(partyName));
  return {
    blob,
    fileName: `${fileSafe(title)}${partyName ? `-${fileSafe(partyName)}` : ''}.pdf`,
    title,
    partyName: party?.name || partyName,
    email: String(party?.email || '').trim(),
    phone: String(party?.mobileNumber || '').replace(/\D/g, ''),
    fromEmail: profile.email,
    companyName: profile.name
  };
}

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not prepare the PDF.'));
    reader.readAsDataURL(blob);
  });

function waPhone(digits: string) {
  let phone = digits.replace(/\D/g, '');
  if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
  if (phone.length === 10) phone = `91${phone}`;
  return phone;
}

function gmailUrl(doc: ErpShareDoc) {
  const params = new URLSearchParams({
    view: 'cm',
    fs: '1',
    su: doc.title,
    body: `${doc.title}${doc.partyName ? `\n${doc.partyName}` : ''}\n\nPlease find ${doc.fileName} attached.`
  });
  if (doc.email) params.set('to', doc.email);
  const auth = doc.fromEmail ? `&authuser=${encodeURIComponent(doc.fromEmail)}` : '';
  return `https://mail.google.com/mail/?${params.toString()}${auth}`;
}

async function sharePdfFile(doc: ErpShareDoc) {
  const file = new File([doc.blob], doc.fileName, { type: 'application/pdf' });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: doc.title, text: doc.title });
      return true;
    } catch (error: any) {
      if (error?.name === 'AbortError') return true;
    }
  }
  return false;
}

/** WhatsApp: PDF of the open voucher or report. */
export async function shareErpWhatsApp(doc: ErpShareDoc) {
  const text = `${doc.title}${doc.partyName ? ` · ${doc.partyName}` : ''}`;
  if (isNativeAndroid()) {
    await sendWhatsAppFileNative(waPhone(doc.phone), text, await blobToDataUrl(doc.blob), doc.fileName);
    return 'sent';
  }
  if (await sharePdfFile(doc)) return 'shared';
  await downloadBlob(doc.blob, doc.fileName);
  const phone = waPhone(doc.phone);
  const url = phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
    : `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank', 'noopener');
  return 'downloaded';
}

/**
 * Mail: Gmail with the PDF. To is the account email when the master has one.
 * A report, or a party with no email, opens with only From filled.
 */
export async function shareErpMail(doc: ErpShareDoc) {
  const subject = doc.title;
  const body = `${doc.title}${doc.partyName ? `\n${doc.partyName}` : ''}\n\nPlease find ${doc.fileName} attached.`;
  if (isNativeAndroid()) {
    await sendGmailNative(doc.email, subject, body, await blobToDataUrl(doc.blob), doc.fileName);
    return 'sent';
  }
  const mobileBrowser = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (mobileBrowser && await sharePdfFile(doc)) return 'shared';
  // Gmail on the computer cannot take a file from the compose link. The PDF is
  // downloaded, then Gmail opens with From (the signed-in account) and To when
  // the master has an email, so that downloaded PDF can be attached.
  await downloadBlob(doc.blob, doc.fileName);
  window.open(gmailUrl(doc), '_blank', 'noopener');
  return 'downloaded';
}
