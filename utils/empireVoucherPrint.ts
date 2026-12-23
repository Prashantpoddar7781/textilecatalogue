/**
 * Empire voucher prints for the Printing section.
 * Sale tax invoice stays the A4 bill already taken from Empire.
 * Delivery challan follows SALEBILLTRN: firm, party, challan no, date,
 * haste, broker, transport, cases, place, then QUALITY DESIGN PCS CUT MTRS RATE AMOUNT.
 * Purchase, grey, work, job, notes, journal and bank use the series billing form
 * (CHALLAN, PURBILL, JOBBILL, BILLSDIR) or a voucher sheet when the master has no form.
 */

import { rupeesInWords, shortDate } from './stationeryPrint';

export interface PrintCompany {
  companyName: string;
  companyAddress?: string;
  companyPhone?: string;
  companyGstin?: string;
  companyPan?: string;
  companyUdyam?: string;
  bankName?: string;
  bankAccount?: string;
  bankIfsc?: string;
  terms?: string;
}

export interface PrintLine {
  sr?: number;
  itemName: string;
  category?: string;
  pack?: string;
  cloth?: string;
  pcs?: number;
  cut?: number;
  lessFold?: number;
  mts?: number;
  rate?: number;
  unit?: string;
  amount?: number;
  gstRate?: number;
  hsn?: string;
  challan?: string;
  remark?: string;
}

export interface PrintDocument {
  id: string;
  series: string;
  kind: 'tax-invoice' | 'challan' | 'bill' | 'job' | 'note' | 'journal' | 'bank';
  title: string;
  billingForm?: string | null;
  printedNo: string;
  date: string;
  partyName: string;
  partyGstin?: string;
  address1?: string;
  address2?: string;
  city?: string;
  state?: string;
  pincode?: string;
  phone?: string;
  broker?: string;
  transport?: string;
  station?: string;
  haste?: string;
  lrNo?: string;
  lrDate?: string;
  orderNo?: string;
  remarks?: string;
  hsn?: string;
  purchaseAccount?: string;
  lotNo?: string;
  greyMts?: number;
  shortMts?: number;
  noteNumber?: string;
  lines: PrintLine[];
  totals: {
    pcs: number;
    mts: number;
    gross: number;
    discount: number;
    taxable: number;
    cgst: number;
    sgst: number;
    igst: number;
    net: number;
    tds: number;
  };
  journal?: { debitAccount: string; creditAccount: string; amount: number; narration: string } | null;
  bank?: {
    entryType: string;
    bankName: string;
    chequeNumber: string;
    chequeDate?: string;
    allocations: Array<{ bill: string; type: string; amount: number }>;
  } | null;
  company: PrintCompany;
}

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function money(value: number) {
  return Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function qty(value?: number) {
  const n = Number(value) || 0;
  return n ? String(n) : '';
}

function letterhead(doc: PrintDocument) {
  const company = doc.company || { companyName: '' };
  return `
    <header class="vhead">
      <div class="bless">!! Shree Ganeshaya Namah !!</div>
      <h1>${escapeHtml(company.companyName || '')}</h1>
      <div class="tiny">${escapeHtml(company.companyAddress || '')}</div>
      <div class="tiny">${[company.companyPhone ? `PHONE : ${company.companyPhone}` : '', company.companyGstin ? `GSTIN: ${company.companyGstin}` : '', company.companyPan ? `PAN: ${company.companyPan}` : ''].filter(Boolean).map(escapeHtml).join(' &nbsp; ')}</div>
      <div class="vtitle">${escapeHtml(doc.title || doc.series)}</div>
      <div class="tiny">${escapeHtml(doc.series)}</div>
    </header>`;
}

function partyBlock(doc: PrintDocument) {
  const place = [doc.city, doc.pincode].filter(Boolean).join('-');
  return `
    <section class="vparty">
      <div>
        <div><b>M/S</b> ${escapeHtml(doc.partyName)}</div>
        ${doc.address1 ? `<div>${escapeHtml(doc.address1)}</div>` : ''}
        ${doc.address2 ? `<div>${escapeHtml(doc.address2)}</div>` : ''}
        <div>${escapeHtml([place, doc.state].filter(Boolean).join(', '))}${doc.phone ? ` &nbsp; MO: ${escapeHtml(doc.phone)}` : ''}</div>
        ${doc.partyGstin ? `<div>GSTIN: ${escapeHtml(doc.partyGstin)}</div>` : ''}
        ${doc.haste ? `<div>HASTE : ${escapeHtml(doc.haste)}</div>` : ''}
      </div>
      <table class="vmeta">
        <tr><td>NO.</td><td>${escapeHtml(doc.noteNumber || doc.printedNo)}</td></tr>
        <tr><td>DATE</td><td>${escapeHtml(shortDate(doc.date))}</td></tr>
        ${doc.orderNo ? `<tr><td>REF</td><td>${escapeHtml(doc.orderNo)}</td></tr>` : ''}
        ${doc.broker ? `<tr><td>BROKER</td><td>${escapeHtml(doc.broker)}</td></tr>` : ''}
        ${doc.transport ? `<tr><td>TRANSPORT</td><td>${escapeHtml(doc.transport)}</td></tr>` : ''}
        ${doc.station || doc.city ? `<tr><td>PLACE</td><td>${escapeHtml(doc.station || doc.city || '')}</td></tr>` : ''}
        ${doc.lrNo ? `<tr><td>L.R.</td><td>${escapeHtml(doc.lrNo)}</td></tr>` : ''}
      </table>
    </section>`;
}

function itemTable(doc: PrintDocument, challan: boolean) {
  const rows = (doc.lines || []).map((line, index) => `
    <tr>
      <td class="c">${line.sr || index + 1}</td>
      <td>${escapeHtml(line.itemName)}</td>
      <td>${escapeHtml(line.category || '')}</td>
      ${challan ? '' : `<td>${escapeHtml(line.pack || '')}</td>`}
      <td class="n">${qty(line.pcs)}</td>
      <td class="n">${line.cut ? Number(line.cut).toFixed(2) : ''}</td>
      <td class="n">${line.mts ? Number(line.mts).toFixed(2) : ''}</td>
      <td class="n">${line.rate ? Number(line.rate).toFixed(2) : ''}</td>
      <td class="n">${money(line.amount || 0)}</td>
    </tr>`).join('');
  return `
    <table class="vgrid">
      <thead>
        <tr>
          <th>SRNO</th><th>QUALITY</th><th>DESIGN</th>
          ${challan ? '' : '<th>PACK</th>'}
          <th>PCS</th><th>CUT</th><th>MTRS.</th><th>RATE</th><th>AMOUNT</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function taxFoot(doc: PrintDocument) {
  const t = doc.totals || { pcs: 0, mts: 0, gross: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, net: 0, tds: 0 };
  const taxRows = [
    t.igst ? `<tr><td>IGST</td><td class="n">${money(t.igst)}</td></tr>` : '',
    t.cgst ? `<tr><td>CGST</td><td class="n">${money(t.cgst)}</td></tr>` : '',
    t.sgst ? `<tr><td>SGST</td><td class="n">${money(t.sgst)}</td></tr>` : '',
    t.discount ? `<tr><td>DISCOUNT</td><td class="n">${money(t.discount)}</td></tr>` : '',
    t.tds ? `<tr><td>TDS</td><td class="n">${money(t.tds)}</td></tr>` : ''
  ].filter(Boolean).join('');
  return `
    <section class="vfoot">
      <div>REMARK : ${escapeHtml(doc.remarks || '')}</div>
      <table class="vtot">
        <tr><td>PCS / MTRS</td><td class="n">${qty(t.pcs)} / ${t.mts ? Number(t.mts).toFixed(2) : '0.00'}</td></tr>
        <tr><td>GROSS</td><td class="n">${money(t.gross)}</td></tr>
        <tr><td>TAXABLE</td><td class="n">${money(t.taxable)}</td></tr>
        ${taxRows}
        <tr><td><b>NET AMT</b></td><td class="n"><b>${money(t.net)}</b></td></tr>
      </table>
      <div class="words">${escapeHtml(rupeesInWords(t.net).toUpperCase())}</div>
      <div class="sign"><span>Received by :</span><span>FOR ${escapeHtml(doc.company?.companyName || '')}</span></div>
    </section>`;
}

function challanSheet(doc: PrintDocument) {
  return `<article class="voucher">${letterhead(doc)}${partyBlock(doc)}${itemTable(doc, true)}${taxFoot(doc)}</article>`;
}

function billSheet(doc: PrintDocument) {
  const job = doc.kind === 'job'
    ? `<div class="tiny">LOT : ${escapeHtml(doc.lotNo || '')} &nbsp; GREY MTRS : ${qty(doc.greyMts)} &nbsp; SHORT : ${qty(doc.shortMts)}</div>`
    : '';
  const head = doc.purchaseAccount ? `<div class="tiny">A/C : ${escapeHtml(doc.purchaseAccount)}</div>` : '';
  return `<article class="voucher">${letterhead(doc)}${head}${job}${partyBlock(doc)}${itemTable(doc, false)}${taxFoot(doc)}</article>`;
}

function noteSheet(doc: PrintDocument) {
  return `<article class="voucher">${letterhead(doc)}${partyBlock(doc)}${itemTable(doc, false)}${taxFoot(doc)}</article>`;
}

function journalSheet(doc: PrintDocument) {
  const j = doc.journal || { debitAccount: '', creditAccount: '', amount: 0, narration: '' };
  return `<article class="voucher">
    ${letterhead(doc)}
    <table class="vmeta wide">
      <tr><td>VOUCHER NO.</td><td>${escapeHtml(doc.printedNo)}</td><td>DATE</td><td>${escapeHtml(shortDate(doc.date))}</td></tr>
    </table>
    <table class="vgrid">
      <thead><tr><th>DR / CR</th><th>ACCOUNT</th><th>DEBIT</th><th>CREDIT</th></tr></thead>
      <tbody>
        <tr><td>Dr</td><td>${escapeHtml(j.debitAccount)}</td><td class="n">${money(j.amount)}</td><td></td></tr>
        <tr><td>Cr</td><td>${escapeHtml(j.creditAccount)}</td><td></td><td class="n">${money(j.amount)}</td></tr>
      </tbody>
    </table>
    <div class="vfoot">
      <div>NARRATION : ${escapeHtml(j.narration || doc.remarks || '')}</div>
      <div class="words">${escapeHtml(rupeesInWords(j.amount).toUpperCase())}</div>
      <div class="sign"><span>Prepared by</span><span>FOR ${escapeHtml(doc.company?.companyName || '')}</span></div>
    </div>
  </article>`;
}

function bankSheet(doc: PrintDocument) {
  const bank = doc.bank || { entryType: '', bankName: '', chequeNumber: '', allocations: [] };
  const rows = (bank.allocations || []).map((row, index) => `
    <tr>
      <td class="c">${index + 1}</td>
      <td>${escapeHtml(row.type)}</td>
      <td>${escapeHtml(row.bill)}</td>
      <td class="n">${money(row.amount)}</td>
    </tr>`).join('');
  return `<article class="voucher">
    ${letterhead(doc)}
    ${partyBlock(doc)}
    <div class="tiny">BANK : ${escapeHtml(bank.bankName)} &nbsp; CHEQUE : ${escapeHtml(bank.chequeNumber)} &nbsp; ${escapeHtml(shortDate(bank.chequeDate))}</div>
    <table class="vgrid">
      <thead><tr><th>SR</th><th>TYPE</th><th>BILL</th><th>ADJUST</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4">No bill adjusted</td></tr>'}</tbody>
    </table>
    <section class="vfoot">
      <div>REMARK : ${escapeHtml(doc.remarks || '')}</div>
      <div class="words">AMOUNT ${money(doc.totals?.net || 0)} &nbsp; ${escapeHtml(rupeesInWords(doc.totals?.net || 0).toUpperCase())}</div>
      <div class="sign"><span>Received by :</span><span>FOR ${escapeHtml(doc.company?.companyName || '')}</span></div>
    </section>
  </article>`;
}

export function voucherPrintHtml(doc: PrintDocument) {
  if (doc.kind === 'challan') return challanSheet(doc);
  if (doc.kind === 'journal') return journalSheet(doc);
  if (doc.kind === 'bank') return bankSheet(doc);
  if (doc.kind === 'note') return noteSheet(doc);
  return billSheet(doc);
}

export const VOUCHER_PRINT_CSS = `
  @page { size: A4 portrait; margin: 0; }
  #stationery-preview .voucher {
    width: 210mm; min-height: 296mm; box-sizing: border-box; margin: 0 auto; background: #fff; color: #111;
    font-family: Arial, Helvetica, sans-serif; font-size: 12px; line-height: 1.3; padding: 10mm;
  }
  #stationery-preview .vhead { text-align: center; border-bottom: 1px solid #111; padding-bottom: 6px; }
  #stationery-preview .vhead h1 { margin: 2px 0; font-size: 20px; }
  #stationery-preview .bless, #stationery-preview .tiny { font-size: 11px; }
  #stationery-preview .vtitle { margin-top: 4px; font-size: 14px; font-weight: 800; letter-spacing: 0.6px; }
  #stationery-preview .vparty { display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 12px; margin: 8px 0; }
  #stationery-preview .vmeta { width: 100%; border-collapse: collapse; }
  #stationery-preview .vmeta td { border: 1px solid #111; padding: 3px 5px; font-size: 11px; }
  #stationery-preview .vmeta td:first-child, #stationery-preview .vmeta.wide td:nth-child(3) { font-weight: 700; width: 78px; }
  #stationery-preview .vgrid { width: 100%; border-collapse: collapse; margin-top: 6px; }
  #stationery-preview .vgrid th, #stationery-preview .vgrid td { border: 1px solid #222; padding: 3px 4px; font-size: 11px; }
  #stationery-preview .vgrid th { font-size: 10px; }
  #stationery-preview .n { text-align: right; }
  #stationery-preview .c { text-align: center; }
  #stationery-preview .vfoot { margin-top: 10px; }
  #stationery-preview .vtot { width: 280px; margin-left: auto; border-collapse: collapse; }
  #stationery-preview .vtot td { padding: 2px 4px; }
  #stationery-preview .words { margin-top: 8px; font-weight: 800; }
  #stationery-preview .sign { display: flex; justify-content: space-between; margin-top: 28px; font-weight: 700; }
`;
