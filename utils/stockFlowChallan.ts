/**
 * WhatsApp challan of a stock flow entry. The layout is fixed per step so the
 * challan is ready the moment the entry is opened: one A4-like image with the
 * lines, totals and photos, plus the same details as the WhatsApp caption.
 * Photo send, photo receipt and packing are reports and have no challan.
 * Internal cost (cost per suit, carried cost) is never printed on a challan.
 */
import { stockFlowApi } from '../services/api';
import { loadImageForCanvas } from '../services/designMedia';
import { isNativeAndroid, sendWhatsAppNative } from '../services/nativeApp';
import {
  FlowCutting,
  FlowDyeing,
  FlowGreyPurchase,
  FlowJobReceipt,
  FlowJobWork,
  FlowMillReceipt,
  FlowPhoto,
  FlowPurchase,
  FlowReceipt,
  FlowStitchReceipt,
  FlowStitching,
  STITCH_PARTS,
  flowDate,
  flowMoney,
  flowQty,
  isSuitKind
} from './stockFlowCost';

export type ChallanStep =
  | 'purchase'
  | 'receipt'
  | 'dyeing'
  | 'job-work'
  | 'job-receipt'
  | 'stitching'
  | 'stitch-receipt'
  | 'grey'
  | 'mill'
  | 'cutting';

export interface ChallanPhoto {
  url: string;
  caption?: string;
}

interface Column {
  label: string;
  /** Share of the table width. */
  width: number;
  right?: boolean;
}

export interface FlowChallan {
  title: string;
  number: string;
  date: string;
  partyLabel: string;
  party: string;
  info: Array<[string, string]>;
  columns: Column[];
  rows: string[][];
  totals: Array<[string, string]>;
  remark?: string;
  photos: ChallanPhoto[];
}

export interface ChallanSource {
  /** Names the challan can go to; a job work can have several khatawalas. */
  parties: string[];
  build: (party?: string) => FlowChallan;
}

export interface ShareCompany {
  name: string;
  address: string;
  phone: string;
  gstin: string;
}

const MAX_PHOTOS = 18;
const qty = (value: number) => flowQty(value);
const money = (value: number) => flowMoney(value);
const keyOf = (name?: string | null) => String(name || '').trim().replace(/\s+/g, ' ').toUpperCase();
const sum = (values: number[]) => Math.round(values.reduce((acc, value) => acc + (Number(value) || 0), 0) * 100) / 100;
const pics = (photos: FlowPhoto[] | null | undefined, caption?: string): ChallanPhoto[] =>
  (photos || []).filter(photo => photo?.url).map(photo => ({ url: photo.url, caption }));
const firstPics = (...groups: ChallanPhoto[][]) => groups.find(group => group.length) || [];
const info = (rows: Array<[string, string | number | null | undefined]>): Array<[string, string]> =>
  rows.filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '')
    .map(([label, value]) => [label, String(value)]);
const gstRows = (gstPercent: number, gstAmount: number): Array<[string, string]> => {
  if (!gstAmount) return [];
  const half = Math.round((gstAmount / 2) * 100) / 100;
  return [[`CGST ${qty(gstPercent / 2)}%`, money(half)], [`SGST ${qty(gstPercent / 2)}%`, money(half)]];
};

function purchaseChallan(p: FlowPurchase): ChallanSource {
  const saree = !isSuitKind(p.flowKind);
  return {
    parties: [p.supplierName],
    build: () => ({
      title: saree ? 'SAREE PURCHASE CHALLAN' : 'FABRIC PURCHASE CHALLAN',
      number: p.challanNo,
      date: flowDate(p.purchaseDate),
      partyLabel: 'Supplier',
      party: p.supplierName,
      info: info([['Quality', p.quality], ['Broker', p.brokerName]]),
      columns: [
        { label: '#', width: 0.06 },
        { label: 'Part', width: 0.26 },
        { label: 'Pcs', width: 0.11, right: true },
        { label: 'Cut', width: 0.11, right: true },
        { label: 'Mtrs', width: 0.14, right: true },
        { label: 'Rate', width: 0.14, right: true },
        { label: 'Amount', width: 0.18, right: true }
      ],
      rows: p.lines.map((line, index) => [
        String(index + 1),
        line.part,
        qty(line.pcs),
        qty(line.cut),
        qty(line.mtrs),
        `${qty(line.rate)}/${line.per === 'PCS' ? 'pc' : 'm'}`,
        money(line.amount)
      ]),
      totals: [
        [`Total · ${qty(sum(p.lines.map(line => line.mtrs)))} m`, money(p.grossAmount)],
        ...(p.discountAmount ? [[`Discount ${qty(p.discountPercent)}%`, `− ${money(p.discountAmount)}`] as [string, string]] : []),
        ...(p.discountAmount || p.gstAmount ? [['Total before tax', money(p.taxableAmount)] as [string, string]] : []),
        ...gstRows(p.gstPercent, p.gstAmount),
        ...(p.roundOff ? [['Round off', money(p.roundOff)] as [string, string]] : []),
        ['Challan amount', money(p.challanAmount)]
      ],
      remark: p.remark || '',
      photos: pics(p.photos)
    })
  };
}

function receiptChallan(r: FlowReceipt): ChallanSource {
  const saree = !isSuitKind(r.purchase.flowKind);
  return {
    parties: [r.purchase.supplierName],
    build: () => ({
      title: saree ? 'SAREE RECEIPT' : 'FABRIC RECEIPT',
      number: String(r.receiptNo),
      date: flowDate(r.receiptDate),
      partyLabel: 'Supplier',
      party: r.purchase.supplierName,
      info: info([
        ['Against challan', `${r.purchase.challanNo} · ${flowDate(r.purchase.purchaseDate)}`],
        ['Delivery no.', r.deliveryNo],
        ['Quality', r.purchase.quality]
      ]),
      columns: [
        { label: '#', width: 0.06 },
        { label: 'Part', width: 0.3 },
        { label: 'Ordered', width: 0.16, right: true },
        { label: 'Received', width: 0.16, right: true },
        { label: 'Cut', width: 0.14, right: true },
        { label: 'Mtrs', width: 0.18, right: true }
      ],
      rows: r.lines.map((line, index) => [String(index + 1), line.part, qty(line.orderedPcs), qty(line.pcs), qty(line.cut), qty(line.mtrs)]),
      totals: [
        ['Total mtrs', qty(sum(r.lines.map(line => line.mtrs)))],
        [saree ? 'Sarees received' : 'Suit pcs received', qty(r.suitPcs)]
      ],
      remark: r.remark || '',
      photos: firstPics(pics(r.photos), pics(r.purchase.photos))
    })
  };
}

function dyeingChallan(d: FlowDyeing): ChallanSource {
  const purchase = d.receipt.purchase;
  const rateText = d.per === 'LUMP' ? 'Lump sum' : `${money(d.rate)} per ${d.per === 'M' ? 'mtr' : 'pc'}`;
  return {
    parties: [d.dyerName || ''],
    build: () => ({
      title: 'DUPATTA DYEING CHALLAN',
      number: String(d.dyeingNo),
      date: flowDate(d.dyeingDate),
      partyLabel: 'Dyer',
      party: d.dyerName || '',
      info: info([
        ['Fabric challan', `${purchase.challanNo} · ${purchase.supplierName}`],
        ['Quality', purchase.quality],
        ['Rate', rateText]
      ]),
      columns: [
        { label: '#', width: 0.08 },
        { label: 'Part', width: 0.38 },
        { label: 'Pcs', width: 0.18, right: true },
        { label: 'Cut', width: 0.16, right: true },
        { label: 'Mtrs', width: 0.2, right: true }
      ],
      rows: d.lines.filter(line => line.pcs > 0).map((line, index) => [String(index + 1), line.part, qty(line.pcs), qty(line.cut), qty(line.mtrs)]),
      totals: [
        ['Dupatta pcs', qty(d.dyedPcs)],
        ['Dyeing charge', money(d.chargeAmount)],
        ...(d.gstAmount ? [[`GST ${qty(d.gstPercent)}%`, money(d.gstAmount)] as [string, string]] : []),
        ['Total charge', money(d.totalCharge)]
      ],
      remark: d.remark || '',
      photos: firstPics(pics(d.photos), pics(d.receipt.photos), pics(purchase.photos))
    })
  };
}

function jobWorkChallan(j: FlowJobWork): ChallanSource {
  const purchase = j.source?.receipt?.purchase;
  const khatas = Array.from(new Set(j.allotments.map(row => row.khataName).filter(Boolean)));
  return {
    parties: khatas,
    build: (party) => {
      const shown = party ? j.allotments.filter(row => keyOf(row.khataName) === keyOf(party)) : j.allotments;
      const many = new Set(shown.map(row => keyOf(row.khataName))).size > 1;
      const rows: string[][] = [];
      const photos: ChallanPhoto[] = [];
      for (const allotment of shown) {
        for (const program of allotment.programs) {
          rows.push([
            '',
            ...(many ? [allotment.khataName] : []),
            program.name || 'Program',
            qty(program.pcs),
            program.rate ? money(program.rate) : '',
            program.rate ? money(program.pcs * program.rate) : ''
          ]);
          photos.push(...pics(program.photos, program.name));
        }
        const loose = allotment.pcs - sum(allotment.programs.map(program => program.pcs));
        if (loose > 0) rows.push(['', ...(many ? [allotment.khataName] : []), 'No program yet', qty(loose), '', '']);
      }
      rows.forEach((row, index) => { row[0] = String(index + 1); });
      const amount = sum(shown.flatMap(row => row.programs.map(program => program.pcs * program.rate)));
      return {
        title: 'JOB WORK CHALLAN',
        number: String(j.jobNo),
        date: flowDate(j.jobDate),
        partyLabel: 'Khatawala',
        party: party || khatas.join(', '),
        info: info([
          ['Fabric challan', purchase ? `${purchase.challanNo} · ${purchase.supplierName}` : ''],
          ['Quality', purchase?.quality],
          ['From', j.sourceType === 'dyeing' && j.source?.dyeing ? `Dyeing ${j.source.dyeing.dyeingNo}` : `Receipt ${j.source?.receipt?.receiptNo || ''}`]
        ]),
        columns: [
          { label: '#', width: 0.06 },
          ...(many ? [{ label: 'Khatawala', width: 0.22 }] : []),
          { label: 'Design / program', width: many ? 0.26 : 0.4 },
          { label: 'Pcs', width: 0.12, right: true },
          { label: 'Rate', width: many ? 0.14 : 0.18, right: true },
          { label: 'Amount', width: many ? 0.2 : 0.24, right: true }
        ],
        rows,
        totals: [
          ['Total pcs', qty(sum(shown.map(row => row.pcs)))],
          ...(amount ? [['Job amount', money(amount)] as [string, string]] : [])
        ],
        remark: j.remark || '',
        photos: firstPics(photos, (j.source?.photos || []).map(photo => ({ url: photo.url, caption: photo.from })))
      };
    }
  };
}

function jobReceiptChallan(jr: FlowJobReceipt): ChallanSource {
  const khatas = Array.from(new Set(jr.lines.map(line => line.khataName).filter(Boolean)));
  const sourceLine = (programId: string) => jr.source?.lines.find(line => line.programId === programId);
  return {
    parties: khatas,
    build: (party) => {
      const shown = party ? jr.lines.filter(line => keyOf(line.khataName) === keyOf(party)) : jr.lines;
      const photos: ChallanPhoto[] = [];
      const rows = shown.map((line, index) => {
        const src = sourceLine(line.programId);
        const design = src?.photos.find(photo => photo.url);
        if (design) photos.push({ url: design.url, caption: line.designName });
        return [
          String(index + 1),
          line.designName,
          src ? qty(src.givenPcs) : '',
          src ? qty(src.receivedPcs) : '',
          qty(line.pcs),
          src ? qty(Math.max(0, src.pendingPcs - line.pcs)) : ''
        ];
      });
      return {
        title: 'JOB WORK RECEIPT',
        number: String(jr.jobReceiptNo),
        date: flowDate(jr.receiptDate),
        partyLabel: 'Khatawala',
        party: party || khatas.join(', '),
        info: info([
          ['Job work', jr.source ? `${jr.source.jobWork.jobNo} · ${flowDate(jr.source.jobWork.jobDate)}` : ''],
          ['Fabric challan', jr.source ? `${jr.source.jobWork.challanNo} · ${jr.source.jobWork.supplierName}` : ''],
          ['Quality', jr.source?.jobWork.quality]
        ]),
        columns: [
          { label: '#', width: 0.06 },
          { label: 'Design', width: 0.34 },
          { label: 'Given', width: 0.14, right: true },
          { label: 'Earlier', width: 0.14, right: true },
          { label: 'Received', width: 0.16, right: true },
          { label: 'Balance', width: 0.16, right: true }
        ],
        rows,
        totals: [['Pcs received', qty(sum(shown.map(line => line.pcs)))]],
        remark: jr.remark || '',
        photos: [...pics(jr.photos), ...photos]
      };
    }
  };
}

function stitchingChallan(s: FlowStitching): ChallanSource {
  return {
    parties: [s.stitcherName],
    build: () => {
      const photos: ChallanPhoto[] = [];
      const rows = s.lines.map((line, index) => {
        const work = STITCH_PARTS
          .filter(part => (Number(line.rates?.[part.key]) || 0) > 0)
          .map(part => `${part.group} ${part.label.toLowerCase()} ${qty(line.rates[part.key])}`)
          .join(', ');
        const own = pics(line.linePhotos, line.designName);
        photos.push(...(own.length ? own : pics(line.photos.slice(0, 1), line.designName)));
        return [String(index + 1), line.designName, work, qty(line.pcs), money(line.stitchCost), money(line.pcs * line.stitchCost)];
      });
      return {
        title: 'STITCHING / JHARKAN CHALLAN',
        number: String(s.stitchNo),
        date: flowDate(s.stitchDate),
        partyLabel: 'Stitcher',
        party: s.stitcherName,
        info: [],
        columns: [
          { label: '#', width: 0.05 },
          { label: 'Design', width: 0.2 },
          { label: 'Work (per pc)', width: 0.31 },
          { label: 'Pcs', width: 0.1, right: true },
          { label: 'Rate', width: 0.16, right: true },
          { label: 'Amount', width: 0.18, right: true }
        ],
        rows,
        totals: [
          ['Total pcs', qty(s.totalPcs)],
          ['Stitching amount', money(s.stitchAmount)]
        ],
        remark: s.remark || '',
        photos: [...pics(s.photos), ...photos]
      };
    }
  };
}

function stitchReceiptChallan(sr: FlowStitchReceipt): ChallanSource {
  const stitchLine = (id: string) => sr.stitching?.lines.find(line => line.id === id);
  return {
    parties: [sr.stitching?.stitcherName || ''],
    build: () => {
      const photos: ChallanPhoto[] = [];
      const rows = sr.lines.map((line, index) => {
        const src = stitchLine(line.stitchLineId);
        photos.push(...pics(line.finalPhotos, line.designName));
        return [
          String(index + 1),
          line.designName,
          src ? qty(src.pcs) : '',
          src ? qty(src.receivedPcs) : '',
          qty(line.pcs),
          src ? qty(Math.max(0, src.pendingPcs - line.pcs)) : ''
        ];
      });
      return {
        title: 'STITCHING RECEIPT',
        number: String(sr.stitchReceiptNo),
        date: flowDate(sr.receiptDate),
        partyLabel: 'Stitcher',
        party: sr.stitching?.stitcherName || '',
        info: info([['Stitching', sr.stitching ? `${sr.stitching.stitchNo} · ${flowDate(sr.stitching.stitchDate)}` : '']]),
        columns: [
          { label: '#', width: 0.06 },
          { label: 'Design', width: 0.34 },
          { label: 'Given', width: 0.14, right: true },
          { label: 'Earlier', width: 0.14, right: true },
          { label: 'Received', width: 0.16, right: true },
          { label: 'Balance', width: 0.16, right: true }
        ],
        rows,
        totals: [['Ready pcs received', qty(sr.totalPcs)]],
        remark: sr.remark || '',
        photos: [...photos, ...pics(sr.photos)]
      };
    }
  };
}

function greyChallan(g: FlowGreyPurchase): ChallanSource {
  return {
    parties: [g.weaverName],
    build: () => ({
      title: 'GREY PURCHASE',
      number: String(g.greyNo),
      date: flowDate(g.purchaseDate),
      partyLabel: 'Weaver',
      party: g.weaverName,
      info: [],
      columns: [
        { label: 'Quality', width: 0.3 },
        { label: 'Takas', width: 0.13, right: true },
        { label: 'Mtrs', width: 0.17, right: true },
        { label: 'Rate / m', width: 0.17, right: true },
        { label: 'Amount', width: 0.23, right: true }
      ],
      rows: [[g.quality || 'Grey', qty(g.takas), qty(g.mtrs), money(g.mtrs ? g.totalCost / g.mtrs : 0), money(g.totalCost)]],
      totals: [['Total', money(g.totalCost)]],
      remark: g.remark || '',
      photos: pics(g.photos)
    })
  };
}

function millChallan(m: FlowMillReceipt): ChallanSource {
  return {
    parties: [m.millName || ''],
    build: () => ({
      title: 'MILL RECEIPT',
      number: String(m.millNo),
      date: flowDate(m.receiptDate),
      partyLabel: 'Mill',
      party: m.millName || '',
      info: info([
        ['Grey', `${m.grey.greyNo} · ${m.grey.weaverName} · ${flowDate(m.grey.purchaseDate)}`],
        ['Quality', m.grey.quality]
      ]),
      columns: [
        { label: 'Mtrs sent', width: 0.17, right: true },
        { label: 'Received', width: 0.17, right: true },
        { label: 'Shortage', width: 0.22, right: true },
        { label: 'Rate / m', width: 0.18, right: true },
        { label: 'Charge', width: 0.26, right: true }
      ],
      rows: [[
        qty(m.mtrsSent),
        qty(m.mtrsReceived),
        `${qty(m.shortageMtrs)} (${qty(m.shortagePercent)}%)`,
        money(m.ratePerMtr),
        money(m.processCost)
      ]],
      totals: [['Printing / dyeing charge', money(m.processCost)]],
      remark: m.remark || '',
      photos: firstPics(pics(m.photos), pics(m.grey.photos))
    })
  };
}

function cuttingChallan(c: FlowCutting): ChallanSource {
  const suit = c.flowKind === 'suit-mill';
  const word = suit ? 'Suits' : 'Sarees';
  return {
    parties: [c.cutterName || ''],
    build: () => ({
      title: 'CUTTING CHALLAN',
      number: String(c.cuttingNo),
      date: flowDate(c.cuttingDate),
      partyLabel: 'Cutter',
      party: c.cutterName || '',
      info: info([
        ['Mill receipt', `${c.mill.millNo}${c.mill.millName ? ` · ${c.mill.millName}` : ''}`],
        ['Quality', c.mill.grey?.quality]
      ]),
      columns: suit
        ? [
          { label: '#', width: 0.08 },
          { label: 'Part', width: 0.38 },
          { label: 'Pcs', width: 0.18, right: true },
          { label: 'Cut', width: 0.16, right: true },
          { label: 'Mtrs', width: 0.2, right: true }
        ]
        : [
          { label: 'Mtrs', width: 0.34, right: true },
          { label: 'Cut per saree', width: 0.33, right: true },
          { label: 'Sarees', width: 0.33, right: true }
        ],
      rows: suit
        ? c.lines.map((line, index) => [String(index + 1), line.part, qty(line.pcs), qty(line.cut), qty(line.mtrs)])
        : [[qty(c.mtrsUsed), qty(c.cutPerSaree), qty(c.totalSarees)]],
      totals: [
        ...(suit ? [['Total mtrs', qty(c.mtrsUsed)] as [string, string]] : []),
        [word, qty(c.totalSarees)],
        [`Cutting charge per ${suit ? 'suit' : 'saree'}`, money(c.chargePerSaree)],
        ['Cutting amount', money(c.cuttingAmount)]
      ],
      remark: c.remark || '',
      photos: firstPics(pics(c.photos), pics(c.mill.photos))
    })
  };
}

export async function loadChallanSource(step: ChallanStep, id: string): Promise<ChallanSource> {
  switch (step) {
    case 'purchase': return purchaseChallan((await stockFlowApi.purchase(id)).purchase);
    case 'receipt': return receiptChallan((await stockFlowApi.receipt(id)).receipt);
    case 'dyeing': return dyeingChallan((await stockFlowApi.dyeing(id)).dyeing);
    case 'job-work': return jobWorkChallan((await stockFlowApi.jobWork(id)).jobWork);
    case 'job-receipt': return jobReceiptChallan((await stockFlowApi.jobReceipt(id)).jobReceipt);
    case 'stitching': return stitchingChallan((await stockFlowApi.stitching(id)).stitching);
    case 'stitch-receipt': return stitchReceiptChallan((await stockFlowApi.stitchReceipt(id)).stitchReceipt);
    case 'grey': return greyChallan((await stockFlowApi.greyPurchase(id)).grey);
    case 'mill': return millChallan((await stockFlowApi.millReceipt(id)).mill);
    case 'cutting': return cuttingChallan((await stockFlowApi.cutting(id)).cutting);
    default: throw new Error('This step has no challan.');
  }
}

let shareInfo: Promise<{ company: ShareCompany; phones: Record<string, string> }> | null = null;

/** Letterhead and account mobiles, loaded once per page. */
export function loadShareInfo() {
  if (!shareInfo) {
    shareInfo = stockFlowApi.shareInfo().catch(() => {
      shareInfo = null;
      return { company: { name: '', address: '', phone: '', gstin: '' }, phones: {} };
    });
  }
  return shareInfo;
}

// ---------- WhatsApp caption ----------

export function challanText(challan: FlowChallan, company: ShareCompany) {
  const lines: string[] = [];
  lines.push(`*${challan.title}*`);
  if (company.name) lines.push(`*${company.name}*`);
  lines.push(`No: *${challan.number}*   Date: ${challan.date}`);
  if (challan.party) lines.push(`${challan.partyLabel}: *${challan.party}*`);
  for (const [label, value] of challan.info) lines.push(`${label}: ${value}`);
  lines.push('━━━━━━━━━━━━━━');
  const titleCol = challan.columns.findIndex(column => column.label !== '#');
  challan.rows.forEach((row, index) => {
    const parts = row
      .map((cell, col) => ({ cell, col }))
      .filter(({ cell, col }) => cell && col !== titleCol && challan.columns[col]?.label !== '#')
      .map(({ cell, col }) => `${challan.columns[col].label} ${cell}`);
    const head = challan.columns[titleCol]?.right ? '' : row[titleCol];
    const extra = challan.columns[titleCol]?.right ? [`${challan.columns[titleCol].label} ${row[titleCol]}`, ...parts] : parts;
    lines.push(`${index + 1}. ${head ? `*${head}*` : ''}${head && extra.length ? ' · ' : ''}${extra.join(' · ')}`);
  });
  lines.push('━━━━━━━━━━━━━━');
  challan.totals.forEach(([label, value], index) => {
    lines.push(index === challan.totals.length - 1 ? `*${label}: ${value}*` : `${label}: ${value}`);
  });
  if (challan.remark) lines.push(`Remark: ${challan.remark}`);
  return lines.join('\n');
}

// ---------- challan image ----------

const W = 1080;
const PAD = 44;
const INK = '#0f172a';
const MUTED = '#64748b';
const LINE = '#cbd5e1';
const BRAND = '#0f766e';
const FONT = '"Segoe UI", Roboto, "Noto Sans", Arial, sans-serif';

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const out: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= width || !line) line = next;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  return out.map(row => {
    if (ctx.measureText(row).width <= width) return row;
    let cut = row;
    while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
    return `${cut}…`;
  });
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const scale = Math.min(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(x, y, w, h);
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

const withTimeout = <T,>(promise: Promise<T>, ms: number) =>
  Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

function layout(
  ctx: CanvasRenderingContext2D,
  challan: FlowChallan,
  company: ShareCompany,
  images: Array<{ img: HTMLImageElement; caption?: string }>,
  draw: boolean
) {
  const inner = W - PAD * 2;
  let y = 0;
  const text = (value: string, x: number, top: number, font: string, color = INK, align: CanvasTextAlign = 'left') => {
    if (!draw) return;
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillText(value, x, top);
  };
  const rule = (top: number, color = LINE, width = 2) => {
    if (!draw) return;
    ctx.fillStyle = color;
    ctx.fillRect(PAD, top, inner, width);
  };

  // Letterhead
  const headH = company.address || company.phone || company.gstin ? 170 : 130;
  if (draw) {
    ctx.fillStyle = BRAND;
    ctx.fillRect(0, 0, W, headH);
  }
  ctx.font = `800 44px ${FONT}`;
  const name = wrap(ctx, company.name || 'Challan', inner - 20)[0];
  text(name, PAD, 30, `800 44px ${FONT}`, '#ffffff');
  const sub = [company.address, company.phone ? `Mob ${company.phone}` : '', company.gstin ? `GSTIN ${company.gstin}` : ''].filter(Boolean).join('  ·  ');
  if (sub) {
    ctx.font = `500 22px ${FONT}`;
    text(wrap(ctx, sub, inner)[0], PAD, 88, `500 22px ${FONT}`, '#ccfbf1');
  }
  y = headH;

  // Title band
  if (draw) {
    ctx.fillStyle = '#f0fdfa';
    ctx.fillRect(0, y, W, 70);
  }
  text(challan.title, W / 2, y + 18, `800 32px ${FONT}`, BRAND, 'center');
  y += 70 + 24;

  // Party, number and date
  const half = inner / 2;
  text(challan.partyLabel.toUpperCase(), PAD, y, `700 20px ${FONT}`, MUTED);
  text('CHALLAN NO.', PAD + half + 20, y, `700 20px ${FONT}`, MUTED);
  text('DATE', W - PAD, y, `700 20px ${FONT}`, MUTED, 'right');
  y += 28;
  ctx.font = `800 32px ${FONT}`;
  const partyLines = wrap(ctx, challan.party || '—', half - 10);
  partyLines.forEach((row, index) => text(row, PAD, y + index * 40, `800 32px ${FONT}`));
  text(challan.number || '—', PAD + half + 20, y, `800 32px ${FONT}`);
  text(challan.date, W - PAD, y, `800 32px ${FONT}`, INK, 'right');
  y += partyLines.length * 40 + 14;

  for (const [label, value] of challan.info) {
    ctx.font = `600 24px ${FONT}`;
    const rows = wrap(ctx, value, inner - 240);
    text(label, PAD, y, `600 24px ${FONT}`, MUTED);
    rows.forEach((row, index) => text(row, PAD + 240, y + index * 32, `700 24px ${FONT}`));
    y += rows.length * 32 + 4;
  }
  y += 16;

  // Lines
  const cols = challan.columns;
  const xs: number[] = [];
  let cursor = PAD;
  for (const column of cols) {
    xs.push(cursor);
    cursor += column.width * inner;
  }
  const cellPad = 10;
  const headRow = 50;
  if (draw) {
    ctx.fillStyle = INK;
    ctx.fillRect(PAD, y, inner, headRow);
  }
  cols.forEach((column, index) => {
    const w = column.width * inner;
    text(column.label, column.right ? xs[index] + w - cellPad : xs[index] + cellPad, y + 13, `700 22px ${FONT}`, '#ffffff', column.right ? 'right' : 'left');
  });
  y += headRow;
  challan.rows.forEach((row, rowIndex) => {
    ctx.font = `600 25px ${FONT}`;
    const cells = row.map((cell, index) => wrap(ctx, cell, cols[index].width * inner - cellPad * 2));
    const h = Math.max(...cells.map(lines => lines.length)) * 32 + 20;
    if (draw && rowIndex % 2 === 1) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(PAD, y, inner, h);
    }
    cells.forEach((lines, index) => {
      const column = cols[index];
      const w = column.width * inner;
      lines.forEach((line, lineIndex) => {
        text(line, column.right ? xs[index] + w - cellPad : xs[index] + cellPad, y + 12 + lineIndex * 32, `600 25px ${FONT}`, INK, column.right ? 'right' : 'left');
      });
    });
    y += h;
    rule(y - 1, '#e2e8f0', 1);
  });
  rule(y, INK, 2);
  y += 20;

  // Totals
  challan.totals.forEach(([label, value], index) => {
    const last = index === challan.totals.length - 1;
    if (last && draw) {
      ctx.fillStyle = '#f0fdfa';
      ctx.fillRect(PAD + inner * 0.4, y - 6, inner * 0.6, 52);
    }
    text(label, W - PAD - 300, y + (last ? 4 : 0), `${last ? 800 : 600} ${last ? 28 : 25}px ${FONT}`, last ? INK : MUTED, 'right');
    text(value, W - PAD - 12, y + (last ? 4 : 0), `${last ? 800 : 700} ${last ? 30 : 25}px ${FONT}`, last ? BRAND : INK, 'right');
    y += last ? 56 : 38;
  });

  if (challan.remark) {
    y += 10;
    ctx.font = `600 24px ${FONT}`;
    const rows = wrap(ctx, challan.remark, inner - 130);
    text('Remark', PAD, y, `700 24px ${FONT}`, MUTED);
    rows.forEach((row, index) => text(row, PAD + 130, y + index * 32, `600 24px ${FONT}`));
    y += rows.length * 32 + 6;
  }

  // Photos
  if (images.length) {
    y += 24;
    text('PHOTOS', PAD, y, `800 22px ${FONT}`, MUTED);
    y += 36;
    const perRow = images.length === 1 ? 1 : images.length === 2 || images.length === 4 ? 2 : 3;
    const gap = 16;
    const cw = (inner - gap * (perRow - 1)) / perRow;
    const ch = perRow === 1 ? Math.min(900, cw * 1.1) : cw * 1.25;
    const hasCaption = images.some(item => item.caption);
    for (let i = 0; i < images.length; i += perRow) {
      images.slice(i, i + perRow).forEach((item, k) => {
        const x = PAD + k * (cw + gap);
        if (draw) {
          drawCover(ctx, item.img, x, y, cw, ch);
          ctx.strokeStyle = LINE;
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, cw, ch);
        }
        if (item.caption) {
          ctx.font = `700 22px ${FONT}`;
          text(wrap(ctx, item.caption, cw - 8)[0], x + cw / 2, y + ch + 8, `700 22px ${FONT}`, INK, 'center');
        }
      });
      y += ch + (hasCaption ? 44 : 0) + gap;
    }
  }

  y += 16;
  rule(y, LINE, 1);
  y += 14;
  text(`${challan.title} ${challan.number} · ${challan.date}`, PAD, y, `500 20px ${FONT}`, MUTED);
  y += 44;
  return Math.ceil(y);
}

/** The challan as one JPEG (data URL), photos included. */
export async function renderChallanImage(challan: FlowChallan, company: ShareCompany): Promise<string> {
  const loaded = await Promise.all(challan.photos.slice(0, MAX_PHOTOS).map(async photo => {
    try {
      const img = await withTimeout(loadImageForCanvas(photo.url, undefined, { maxEdge: 720 }), 12000);
      return { img, caption: photo.caption };
    } catch {
      return null;
    }
  }));
  const images = loaded.filter((item): item is { img: HTMLImageElement; caption: string | undefined } => Boolean(item));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = 10;
  const measure = canvas.getContext('2d');
  if (!measure) throw new Error('Could not draw the challan.');
  const height = layout(measure, challan, company, images, false);
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not draw the challan.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, height);
  layout(ctx, challan, company, images, true);
  return canvas.toDataURL('image/jpeg', 0.9);
}

// ---------- numbers ----------

const NUMBERS_KEY = 'stockFlowWaNumbers';
const RECENT_KEY = 'stockFlowWaRecent';

/** WhatsApp number with the country code: a 10-digit Indian mobile gets 91. */
export function waNumber(value: string) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits;
}

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : fallback;
  } catch {
    return fallback;
  }
};

export function recentNumbers(): string[] {
  return readJson<string[]>(RECENT_KEY, []);
}

/** Last number this party's challan went to, else the account mobile. */
export function numberForParty(party: string, phones: Record<string, string>) {
  const saved = readJson<Record<string, string>>(NUMBERS_KEY, {});
  return saved[keyOf(party)] || phones[keyOf(party)] || '';
}

export function rememberNumber(party: string, number: string) {
  try {
    if (party) {
      const saved = readJson<Record<string, string>>(NUMBERS_KEY, {});
      saved[keyOf(party)] = number;
      localStorage.setItem(NUMBERS_KEY, JSON.stringify(saved));
    }
    const recent = [number, ...recentNumbers().filter(row => row !== number)].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    // private mode: nothing is remembered
  }
}

// ---------- send ----------

const dataUrlToFile = (dataUrl: string, name: string) => {
  const [head, body] = dataUrl.split(',');
  const mime = head.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
  const bytes = atob(body);
  const array = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) array[i] = bytes.charCodeAt(i);
  return new File([array], name, { type: mime });
};

/** A computer browser: a WhatsApp link cannot carry an image, so the challan goes on the clipboard. */
export const isDesktopWeb = () =>
  !isNativeAndroid()
  && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  && !(typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);

/** PNG of the challan, the only image type the clipboard takes. */
export async function challanPng(dataUrl: string): Promise<Blob> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not read the challan image.'));
    el.src = dataUrl;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d')?.drawImage(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not copy the challan.'))), 'image/png'));
}

export const challanFile = (image: string, fileName: string) => dataUrlToFile(image, fileName);

/** The browser can hand an image to the system share window (Windows: WhatsApp desktop and others). */
export function canShareFiles(file: File | null) {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  try {
    return Boolean(file && nav.share && nav.canShare?.({ files: [file] }));
  } catch {
    return false;
  }
}

/**
 * Computer: opens the system share window with the challan image attached; the contact is
 * picked in WhatsApp. The caption is also copied, in case the app keeps only the image.
 * Call it straight from the click (no await before it).
 */
export function shareChallanDesktop(file: File, text: string): Promise<'shared' | 'cancelled'> {
  navigator.clipboard?.writeText?.(text).catch(() => undefined);
  return navigator.share({ files: [file], text })
    .then(() => 'shared' as const)
    .catch((error: any) => {
      if (error?.name === 'AbortError') return 'cancelled' as const;
      throw error;
    });
}

export const waChatUrl = (phone: string, text: string) =>
  phone ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;

/**
 * Computer: copies the challan image, then opens that number's chat with the text.
 * Call it straight from the click (no await before it) so the browser allows both.
 * Resolves to 'copied' when Ctrl+V will paste the image, else 'downloaded'.
 */
export function sendChallanDesktop(phone: string, text: string, png: Blob | null, image: string, fileName: string): Promise<'copied' | 'downloaded'> {
  let copy: Promise<void>;
  try {
    copy = png && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
      ? navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      : Promise.reject(new Error('no clipboard'));
  } catch (error) {
    copy = Promise.reject(error);
  }
  window.open(waChatUrl(phone, text), '_blank', 'noopener');
  return copy.then(() => 'copied' as const).catch(() => {
    const link = document.createElement('a');
    link.href = image;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return 'downloaded' as const;
  });
}

/** Opens WhatsApp on that number with the challan image and the caption. */
export async function sendChallan(phone: string, text: string, image: string, fileName: string) {
  if (isNativeAndroid()) {
    await sendWhatsAppNative(phone, text, image ? [image] : []);
    return;
  }
  if (image) {
    const file = dataUrlToFile(image, fileName);
    const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], text });
        return;
      } catch (error: any) {
        if (error?.name === 'AbortError') return;
      }
    }
    const link = document.createElement('a');
    link.href = image;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
  window.open(waChatUrl(phone, text), '_blank', 'noopener,noreferrer');
}
