/**
 * Entire stock and cost workflow arithmetic. backend/utils/stockFlowCost.js is
 * the same logic on the server; keep the two in step.
 */

export type FlowSection = 'top' | 'bottom' | 'dupatta' | 'saree' | 'grey' | 'process' | 'cutting';
export type RatePer = 'M' | 'PCS';
export type DyeingPer = 'PCS' | 'M' | 'LUMP';
/** suit is suit resale (the first flow, so its stored name stays). */
export type FlowKind = 'suit' | 'suit-mill' | 'saree-resale' | 'saree-mill';
export const FLOW_KINDS: FlowKind[] = ['suit', 'suit-mill', 'saree-resale', 'saree-mill'];
export const isSuitKind = (kind?: string | null) => (kind || 'suit') === 'suit' || kind === 'suit-mill';
export const isMillKind = (kind?: string | null) => kind === 'saree-mill' || kind === 'suit-mill';

export const FLOW_SECTIONS: Array<{ key: FlowSection; label: string; parts: string[] }> = [
  { key: 'top', label: 'Top cut', parts: ['FRONT', 'BACK', 'LACE', 'SLEEVE'] },
  { key: 'bottom', label: 'Bottom cut', parts: ['BOTTOM', 'BOTTOM WITH INNER'] },
  { key: 'dupatta', label: 'Dupatta cut', parts: ['DUPATTA'] }
];

/** Saree resale: one saree cut. */
export const SAREE_SECTIONS: Array<{ key: FlowSection; label: string; parts: string[] }> = [
  { key: 'saree', label: 'Saree cut', parts: ['SAREE'] }
];

/** Saree mill: the lines a cutting entry writes on its own challan. */
export const MILL_SECTIONS: Array<{ key: FlowSection; label: string; parts: string[] }> = [
  { key: 'grey', label: 'Grey cut', parts: ['GREY'] },
  { key: 'process', label: 'Printing / dyeing cut', parts: ['PRINTING / DYEING'] },
  { key: 'cutting', label: 'Cutting cut', parts: ['CUTTING'] }
];

export const ALL_SECTIONS = [...FLOW_SECTIONS, ...SAREE_SECTIONS, ...MILL_SECTIONS];

const FLOW_KIND_KEY = 'stockFlowKind';

/** Suit resale, suit mill, saree resale or saree mill, as last chosen on this device. */
export function currentFlowKind(): FlowKind {
  try {
    const saved = localStorage.getItem(FLOW_KIND_KEY) as FlowKind | null;
    return saved && FLOW_KINDS.includes(saved) ? saved : 'suit';
  } catch {
    return 'suit';
  }
}

export function saveFlowKind(kind: FlowKind) {
  try {
    localStorage.setItem(FLOW_KIND_KEY, kind);
  } catch {
    // private mode: the choice lasts for this page only
  }
}

export const pieceWord = (kind: FlowKind = currentFlowKind()) => (isSuitKind(kind) ? 'suit' : 'saree');

export const sectionsForKind = (kind: FlowKind) =>
  (kind === 'saree-resale' ? SAREE_SECTIONS : kind === 'saree-mill' ? MILL_SECTIONS : FLOW_SECTIONS);

export interface FlowPhoto {
  url: string;
  thumb?: string;
}

export interface PurchaseLine {
  id: string;
  section: FlowSection;
  part: string;
  pcs: number;
  cut: number;
  mtrs: number;
  rate: number;
  per: RatePer;
  amount: number;
}

export interface PurchaseLineView extends PurchaseLine {
  receivedPcs: number;
  pendingPcs: number;
  costPerMtr: number;
  costPerPc: number;
}

export interface FlowPurchase {
  id: string;
  flowKind?: FlowKind;
  challanNo: string;
  purchaseDate: string;
  supplierName: string;
  quality?: string | null;
  brokerName?: string | null;
  remark?: string | null;
  photos: FlowPhoto[];
  lines: PurchaseLineView[];
  grossAmount: number;
  discountPercent: number;
  discountAmount: number;
  taxableAmount: number;
  gstPercent: number;
  gstAmount: number;
  roundOff: number;
  challanAmount: number;
  amountTyped: boolean;
  suitPcs: number;
  perPieceCost: number;
  orderedPcs: number;
  receivedPcs: number;
  pendingPcs: number;
  receipts: Array<{ id: string; receiptNo: number; receiptDate: string; suitPcs: number }>;
}

export interface FlowPurchaseRow {
  id: string;
  challanNo: string;
  purchaseDate: string;
  supplierName: string;
  quality?: string | null;
  challanAmount: number;
  suitPcs: number;
  perPieceCost: number;
  orderedPcs: number;
  receivedPcs: number;
  pendingPcs: number;
  thumb?: string;
}

export interface ReceiptLine {
  id: string;
  sourceLineId: string;
  section: FlowSection;
  part: string;
  orderedPcs: number;
  pcs: number;
  cut: number;
  mtrs: number;
  costPerMtr: number;
  costPerPc: number;
  value: number;
  dyedPcs?: number;
  dupattaPendingPcs?: number;
}

export interface CostSummary {
  suitPcs: number;
  sections: Array<{ key: FlowSection; label: string; amount: number; perSuit: number }>;
  fabricTotal: number;
  fabricPerSuit: number;
  dyeingPerDupatta: number;
  totalPerSuit: number;
}

export interface FlowReceipt {
  id: string;
  receiptNo: number;
  receiptDate: string;
  purchaseId: string;
  deliveryNo?: string | null;
  remark?: string | null;
  photos: FlowPhoto[];
  lines: ReceiptLine[];
  receivedValue: number;
  suitPcs: number;
  perPieceCost: number;
  purchase: FlowPurchase;
  summary: CostSummary;
  jobAllottedPcs: number;
  jobAvailablePcs: number;
  dyeings: Array<{ id: string; dyeingNo: number; dyeingDate: string; dyedPcs: number; perDupattaCharge: number }>;
}

export interface FlowReceiptRow {
  id: string;
  receiptNo: number;
  receiptDate: string;
  challanNo: string;
  supplierName: string;
  quality?: string | null;
  suitPcs: number;
  perPieceCost: number;
  receivedValue: number;
  dupattaPcs: number;
  dupattaPendingPcs: number;
  jobAvailablePcs: number;
  thumb?: string;
}

export interface DyeingLine {
  id: string;
  sourceLineId: string;
  part: string;
  receivedPcs: number;
  pendingPcs?: number;
  pcs: number;
  cut: number;
  mtrs: number;
}

export interface FlowDyeing {
  id: string;
  dyeingNo: number;
  dyeingDate: string;
  receiptId: string;
  dyerName?: string | null;
  remark?: string | null;
  photos: FlowPhoto[];
  lines: DyeingLine[];
  dyedPcs: number;
  dyedMtrs: number;
  rate: number;
  per: DyeingPer;
  chargeAmount: number;
  gstPercent: number;
  gstAmount: number;
  totalCharge: number;
  perDupattaCharge: number;
  receipt: FlowReceipt;
  summary: CostSummary;
  jobAvailablePcs: number;
}

export interface FlowDyeingRow {
  id: string;
  dyeingNo: number;
  dyeingDate: string;
  receiptNo: number;
  challanNo: string;
  supplierName: string;
  dyerName?: string | null;
  dyedPcs: number;
  totalCharge: number;
  perDupattaCharge: number;
  totalPerSuit: number;
  jobAvailablePcs: number;
  thumb?: string;
}

export interface JobProgram {
  id: string;
  name: string;
  pcs: number;
  rate: number;
  photos: FlowPhoto[];
}

export interface JobAllotment {
  id: string;
  khataName: string;
  pcs: number;
  programs: JobProgram[];
}

export type FlowDyeingBrief = Omit<FlowDyeing, 'receipt' | 'summary' | 'jobAvailablePcs'>;

export interface JobSource {
  sourceType: 'receipt' | 'dyeing';
  receipt: FlowReceipt;
  dyeing: FlowDyeingBrief | null;
  summary: CostSummary;
  availablePcs: number;
  photos: Array<FlowPhoto & { from: string }>;
}

export interface FlowJobWork {
  id: string;
  jobNo: number;
  jobDate: string;
  sourceType: 'receipt' | 'dyeing';
  receiptId: string;
  dyeingId?: string | null;
  remark?: string | null;
  allotments: JobAllotment[];
  totalPcs: number;
  carriedCost: number;
  jobAmount: number;
  source: JobSource;
  receivedByProgram: Record<string, number>;
}

export interface FlowJobWorkRow {
  id: string;
  jobNo: number;
  jobDate: string;
  sourceType: 'receipt' | 'dyeing';
  receiptNo: number;
  dyeingNo?: number | null;
  challanNo: string;
  supplierName: string;
  khatas: string[];
  totalPcs: number;
  programPcs: number;
  receivedPcs: number;
  pendingPcs: number;
  carriedCost: number;
  jobAmount: number;
  thumb?: string;
}

export const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

export function lineMtrs(pcs: number, cut: number) {
  return round2((Number(pcs) || 0) * (Number(cut) || 0));
}

export function lineAmount(pcs: number, mtrs: number, rate: number, per: RatePer) {
  const qty = per === 'PCS' ? Number(pcs) || 0 : Number(mtrs) || 0;
  return round2(qty * (Number(rate) || 0));
}

export function defaultSuitPcs(lines: Array<{ pcs: number }>) {
  return (lines || []).reduce((max, line) => Math.max(max, Number(line.pcs) || 0), 0);
}

export function perPiece(total: number, pcs: number) {
  const count = Number(pcs) || 0;
  return count > 0 ? round2((Number(total) || 0) / count) : 0;
}

export function purchaseTotals({ lines, discountPercent, gstPercent, typedAmount }: {
  lines: Array<{ amount: number }>;
  discountPercent: number;
  gstPercent: number;
  typedAmount?: number | null;
}) {
  const grossAmount = round2((lines || []).reduce((sum, line) => sum + (Number(line.amount) || 0), 0));
  const discountAmount = round2(grossAmount * (Number(discountPercent) || 0) / 100);
  const taxableAmount = round2(grossAmount - discountAmount);
  // CGST and SGST are each rounded on the challan (490.59 + 490.59, not 981.19).
  const gstAmount = round2(2 * round2(taxableAmount * (Number(gstPercent) || 0) / 200));
  const exact = taxableAmount + gstAmount;
  const calculatedAmount = Math.round(exact);
  const roundOff = round2(calculatedAmount - exact);
  const typed = typedAmount === null || typedAmount === undefined ? null : Number(typedAmount);
  const challanAmount = typed !== null && Number.isFinite(typed) && typed >= 0 ? round2(typed) : calculatedAmount;
  return { grossAmount, discountAmount, taxableAmount, gstAmount, roundOff, calculatedAmount, challanAmount };
}

export function receivedLineValue({ pcs, mtrs, costPerMtr, costPerPc }: {
  pcs: number;
  mtrs: number;
  costPerMtr: number;
  costPerPc: number;
}) {
  if ((Number(mtrs) || 0) > 0 && (Number(costPerMtr) || 0) > 0) return round2(mtrs * costPerMtr);
  return round2((Number(pcs) || 0) * (Number(costPerPc) || 0));
}

export function sectionValues(lines: Array<{ section: FlowSection; value: number }>) {
  const totals = Object.fromEntries(ALL_SECTIONS.map(section => [section.key, 0])) as Record<FlowSection, number>;
  for (const line of lines || []) {
    if (totals[line.section] === undefined) continue;
    totals[line.section] = round2(totals[line.section] + (Number(line.value) || 0));
  }
  return totals;
}

export function dyeingCharge({ rate, per, dyedPcs, dyedMtrs, lumpAmount, gstPercent }: {
  rate: number;
  per: DyeingPer;
  dyedPcs: number;
  dyedMtrs: number;
  lumpAmount: number;
  gstPercent: number;
}) {
  let chargeAmount: number;
  if (per === 'LUMP') chargeAmount = round2(lumpAmount);
  else if (per === 'M') chargeAmount = round2((Number(dyedMtrs) || 0) * (Number(rate) || 0));
  else chargeAmount = round2((Number(dyedPcs) || 0) * (Number(rate) || 0));
  const gstAmount = round2(chargeAmount * (Number(gstPercent) || 0) / 100);
  const totalCharge = round2(chargeAmount + gstAmount);
  return { chargeAmount, gstAmount, totalCharge, perDupattaCharge: perPiece(totalCharge, dyedPcs) };
}

export function costSummary({ receiptLines, suitPcs, perDupattaCharge = 0 }: {
  receiptLines: Array<{ section: FlowSection; value: number }>;
  suitPcs: number;
  perDupattaCharge?: number;
}): CostSummary {
  const values = sectionValues(receiptLines);
  const pcs = Number(suitPcs) || 0;
  const sections = ALL_SECTIONS.map(section => ({
    key: section.key,
    label: section.label.replace(' cut', section.key === 'process' || section.key === 'cutting' ? '' : ' fabric'),
    amount: values[section.key],
    perSuit: perPiece(values[section.key], pcs)
  })).filter(row => row.amount > 0);
  const fabricTotal = round2(Object.values(values).reduce((total, value) => total + value, 0));
  const fabricPerSuit = perPiece(fabricTotal, pcs);
  const dyeing = round2(perDupattaCharge);
  return {
    suitPcs: pcs,
    sections,
    fabricTotal,
    fabricPerSuit,
    dyeingPerDupatta: dyeing,
    totalPerSuit: round2(fabricPerSuit + dyeing)
  };
}

export type StitchKey =
  | 'topStitch' | 'topJharkan' | 'topMisc'
  | 'dupattaStitch' | 'dupattaJharkan' | 'dupattaMisc'
  | 'bottomStitch' | 'bottomJharkan' | 'bottomMisc';
export type StitchRates = Record<StitchKey, number>;

export const STITCH_PARTS: Array<{ key: StitchKey; group: 'Top' | 'Dupatta' | 'Bottom'; label: string }> = [
  { key: 'topStitch', group: 'Top', label: 'Stitching' },
  { key: 'topJharkan', group: 'Top', label: 'Jharkan' },
  { key: 'topMisc', group: 'Top', label: 'Misc' },
  { key: 'dupattaStitch', group: 'Dupatta', label: 'Stitching' },
  { key: 'dupattaJharkan', group: 'Dupatta', label: 'Jharkan' },
  { key: 'dupattaMisc', group: 'Dupatta', label: 'Misc' },
  { key: 'bottomStitch', group: 'Bottom', label: 'Stitching' },
  { key: 'bottomJharkan', group: 'Bottom', label: 'Jharkan' },
  { key: 'bottomMisc', group: 'Bottom', label: 'Misc' }
];

export function stitchCost(rates: Partial<StitchRates> | null | undefined) {
  return round2(STITCH_PARTS.reduce((total, part) => total + (Number(rates?.[part.key]) || 0), 0));
}

export interface CostRow {
  label: string;
  perPc: number;
}

/** Adds the stitching rates to a design's cost up to step 5. */
export function withStitchRows(base: { rows: CostRow[]; total: number }, rates: Partial<StitchRates> | null | undefined) {
  const rows = [...base.rows];
  for (const part of STITCH_PARTS) {
    const value = Number(rates?.[part.key]) || 0;
    if (value > 0) rows.push({ label: `${part.group} ${part.label.toLowerCase()}`, perPc: round2(value) });
  }
  return { rows, total: round2(base.total + stitchCost(rates)) };
}

/** Pcs of one program / design and its cost per pc till step 5. */
export interface DesignInfo {
  designName: string;
  khataName: string;
  rate: number;
  costRows: CostRow[];
  costPerPc: number;
  photos: Array<FlowPhoto & { from: string }>;
}

export interface JobReceiptSourceLine extends DesignInfo {
  programId: string;
  allotmentId: string;
  givenPcs: number;
  receivedPcs: number;
  pendingPcs: number;
}

export interface JobReceiptSource {
  jobWork: {
    id: string;
    jobNo: number;
    jobDate: string;
    challanNo: string;
    supplierName: string;
    quality?: string | null;
    receiptNo: number;
    dyeingNo?: number | null;
  };
  summary: CostSummary;
  photos: Array<FlowPhoto & { from: string }>;
  lines: JobReceiptSourceLine[];
}

export interface FlowJobReceipt {
  id: string;
  jobReceiptNo: number;
  receiptDate: string;
  jobWorkId: string;
  remark?: string | null;
  photos: FlowPhoto[];
  lines: Array<{ id: string; programId: string; designName: string; khataName: string; pcs: number; stitchedPcs: number }>;
  totalPcs: number;
  source: JobReceiptSource;
}

export interface FlowJobReceiptRow {
  id: string;
  jobReceiptNo: number;
  receiptDate: string;
  jobNo: number;
  challanNo: string;
  supplierName: string;
  designs: string[];
  totalPcs: number;
  stockPcs: number;
  thumb?: string;
}

/** A design received in step 5 that is still in stock for stitching. */
export interface DesignStockRow extends DesignInfo {
  key: string;
  jobReceiptId: string;
  jobReceiptLineId: string;
  jobReceiptNo: number;
  receiptDate: string;
  jobNo: number;
  challanNo: string;
  supplierName: string;
  receivedPcs: number;
  availablePcs: number;
  thumb?: string;
}

export interface StitchLineView extends DesignInfo {
  id: string;
  jobReceiptId: string;
  jobReceiptLineId: string;
  jobReceiptNo: number;
  pcs: number;
  availablePcs: number;
  rates: StitchRates;
  stitchCost: number;
  linePhotos: FlowPhoto[];
  receivedPcs: number;
  pendingPcs: number;
  finalRows: CostRow[];
  finalCost: number;
}

export interface FlowStitching {
  id: string;
  stitchNo: number;
  stitchDate: string;
  stitcherName: string;
  remark?: string | null;
  photos: FlowPhoto[];
  lines: StitchLineView[];
  totalPcs: number;
  stitchAmount: number;
}

export interface FlowStitchingRow {
  id: string;
  stitchNo: number;
  stitchDate: string;
  stitcherName: string;
  designs: string[];
  totalPcs: number;
  receivedPcs: number;
  pendingPcs: number;
  stitchAmount: number;
  thumb?: string;
}

export interface FlowStitchReceipt {
  id: string;
  stitchReceiptNo: number;
  receiptDate: string;
  stitchingId: string;
  remark?: string | null;
  photos: FlowPhoto[];
  lines: Array<{ id: string; stitchLineId: string; designName: string; pcs: number; finalPhotos: FlowPhoto[]; exportedAt?: string | null }>;
  totalPcs: number;
  stitching: FlowStitching;
}

export interface FlowStitchReceiptRow {
  id: string;
  stitchReceiptNo: number;
  receiptDate: string;
  stitchNo: number;
  stitcherName: string;
  designs: string[];
  totalPcs: number;
  exportedCount: number;
  thumb?: string;
}

export const PACKING_TYPES = ['NAKED', 'FOAM', 'ZIPPER', 'PAPER'];

export interface PackingCost {
  type: string;
  cost: number;
}

export type ReadyStatus = 'ready' | 'sent' | 'photo-received' | 'packed';

/** One finished design of step 7 and how far it has gone in steps 8 to 10. */
export interface ReadyUnit {
  key: string;
  stitchReceiptId: string;
  stitchReceiptLineId: string;
  stitchReceiptNo: number;
  readyDate: string;
  stitchingId: string | null;
  stitchNo: number;
  stitcherName: string;
  jobWorkId: string | null;
  jobNo: number;
  khataName: string;
  purchaseId: string | null;
  challanNo: string;
  supplierName: string;
  quality: string;
  designName: string;
  pcs: number;
  finalPhotos: FlowPhoto[];
  designPhotos: Array<FlowPhoto & { from: string }>;
  thumb?: string;
  stitchCost: number;
  bottomPerPc: number;
  bottomPending: boolean;
  baseRows: CostRow[];
  baseCost: number;
  status: ReadyStatus;
  photoSendId: string | null;
  photoSendLineId: string | null;
  sendNo: number;
  sentDate: string;
  photographerName: string;
  photoReceiptId: string | null;
  photoReceiptLineId: string | null;
  photoReceiptNo: number;
  photoDate: string;
  photoCost: number;
  photoPerPc: number;
  shootPhotos: FlowPhoto[];
  packingId: string | null;
  packingLineId: string | null;
  packingNo: number;
  packingDate: string;
  packings: PackingCost[];
  packingPerPc: number;
  rows: CostRow[];
  totalCost: number;
  stockValue: number;
  daysAtStage: number;
  /** A saree has no stitching: its finished design is the job work receipt line. */
  flowKind: FlowKind;
  entryStep: 'stitch-receipt' | 'job-receipt';
}

export interface FlowGreyPurchase {
  id: string;
  greyNo: number;
  flowKind: FlowKind;
  purchaseDate: string;
  weaverName: string;
  quality?: string | null;
  takas: number;
  mtrs: number;
  totalCost: number;
  costPerMtr: number;
  remark?: string | null;
  photos: FlowPhoto[];
  sentMtrs: number;
  pendingMtrs: number;
  millReceipts: Array<{ id: string; millNo: number; receiptDate: string; mtrsSent: number }>;
}

export interface FlowGreyPurchaseRow {
  id: string;
  greyNo: number;
  purchaseDate: string;
  weaverName: string;
  quality?: string | null;
  takas: number;
  mtrs: number;
  totalCost: number;
  sentMtrs: number;
  pendingMtrs: number;
  thumb?: string;
}

export interface FlowMillReceipt {
  id: string;
  millNo: number;
  receiptDate: string;
  greyPurchaseId: string;
  millName?: string | null;
  mtrsSent: number;
  mtrsReceived: number;
  shortageMtrs: number;
  shortagePercent: number;
  greyCost: number;
  ratePerMtr: number;
  processCost: number;
  totalCost: number;
  costPerMtr: number;
  remark?: string | null;
  photos: FlowPhoto[];
  cutMtrs: number;
  pendingMtrs: number;
  grey: FlowGreyPurchase;
  cuttings: Array<{ id: string; cuttingNo: number; cuttingDate: string; mtrsUsed: number; totalSarees: number }>;
}

export interface FlowMillReceiptRow {
  id: string;
  millNo: number;
  receiptDate: string;
  greyNo: number;
  weaverName: string;
  millName?: string | null;
  mtrsSent: number;
  mtrsReceived: number;
  shortagePercent: number;
  totalCost: number;
  costPerMtr: number;
  cutMtrs: number;
  pendingMtrs: number;
  thumb?: string;
}

export interface FlowCutting {
  id: string;
  cuttingNo: number;
  cuttingDate: string;
  millReceiptId: string;
  flowKind: FlowKind;
  /** Suit mill: the top, bottom and dupatta cut lines. */
  lines: CutLine[];
  /** Suit mill: dupatta pcs already sent for dyeing, by cut line id. */
  dyedByLine: Record<string, number>;
  cutterName?: string | null;
  mtrsUsed: number;
  cutPerSaree: number;
  totalSarees: number;
  greyCost: number;
  processCost: number;
  chargePerSaree: number;
  cuttingAmount: number;
  totalCost: number;
  costPerSaree: number;
  remark?: string | null;
  photos: FlowPhoto[];
  receiptId?: string | null;
  jobAllottedPcs: number;
  mill: FlowMillReceipt;
}

export interface CutLine {
  id: string;
  section: FlowSection;
  part: string;
  pcs: number;
  cut: number;
  mtrs: number;
}

export interface FlowCuttingRow {
  id: string;
  cuttingNo: number;
  flowKind: FlowKind;
  cutLines: Array<Pick<CutLine, 'section' | 'part' | 'pcs' | 'cut'>>;
  purchaseId?: string | null;
  receiptId?: string | null;
  cuttingDate: string;
  millNo: number;
  greyNo: number;
  weaverName: string;
  millName?: string | null;
  mtrsUsed: number;
  cutPerSaree: number;
  totalSarees: number;
  totalCost: number;
  costPerSaree: number;
  jobAvailablePcs: number;
  thumb?: string;
}

/** Cost of the metres sent to the mill: the grey bill spread on its metres. */
export function millReceiptCost({ greyMtrs, greyCost, mtrsSent, mtrsReceived, ratePerMtr }: {
  greyMtrs: number;
  greyCost: number;
  mtrsSent: number;
  mtrsReceived: number;
  ratePerMtr: number;
}) {
  const sent = Number(mtrsSent) || 0;
  const received = Number(mtrsReceived) || 0;
  const carried = greyMtrs > 0 ? round2((Number(greyCost) || 0) * sent / greyMtrs) : 0;
  const shortageMtrs = round2(sent - received);
  const shortagePercent = sent > 0 ? round2(shortageMtrs / sent * 100) : 0;
  const processCost = round2(received * (Number(ratePerMtr) || 0));
  const totalCost = round2(carried + processCost);
  return {
    greyCost: carried,
    shortageMtrs,
    shortagePercent,
    processCost,
    totalCost,
    costPerMtr: received > 0 ? Math.round(totalCost / received * 10000) / 10000 : 0
  };
}

/** Sarees from metres and cut: whole sarees only, rounded down. */
export const sareesFromCut = (mtrs: number, cut: number) => (cut > 0 ? Math.floor((Number(mtrs) || 0) / cut + 1e-9) : 0);
export const cutFromSarees = (mtrs: number, sarees: number) => (sarees > 0 ? round2((Number(mtrs) || 0) / sarees) : 0);

export function cuttingCost({ millMtrsReceived, millGreyCost, millProcessCost, mtrsUsed, totalSarees, chargePerSaree }: {
  millMtrsReceived: number;
  millGreyCost: number;
  millProcessCost: number;
  mtrsUsed: number;
  totalSarees: number;
  chargePerSaree: number;
}) {
  const share = millMtrsReceived > 0 ? (Number(mtrsUsed) || 0) / millMtrsReceived : 0;
  const greyCost = round2((Number(millGreyCost) || 0) * share);
  const processCost = round2((Number(millProcessCost) || 0) * share);
  const cuttingAmount = round2((Number(totalSarees) || 0) * (Number(chargePerSaree) || 0));
  const totalCost = round2(greyCost + processCost + cuttingAmount);
  return { greyCost, processCost, cuttingAmount, totalCost, costPerSaree: perPiece(totalCost, totalSarees) };
}

/** Suit mill cutting: the lines' metres take their share of the mill cost; the charge is per suit. */
export function suitCuttingCost({ millMtrsReceived, millGreyCost, millProcessCost, lines, suitPcs, chargePerSuit }: {
  millMtrsReceived: number;
  millGreyCost: number;
  millProcessCost: number;
  lines: Array<{ mtrs: number }>;
  suitPcs: number;
  chargePerSuit: number;
}) {
  const mtrsUsed = round2(lines.reduce((total, line) => total + (Number(line.mtrs) || 0), 0));
  const cost = cuttingCost({ millMtrsReceived, millGreyCost, millProcessCost, mtrsUsed, totalSarees: suitPcs, chargePerSaree: chargePerSuit });
  return { mtrsUsed, ...cost };
}

export const READY_STATUS_LABEL: Record<ReadyStatus, string> = {
  ready: 'Not sent for photo',
  sent: 'At photographer',
  'photo-received': 'Photo done, not packed',
  packed: 'Packed'
};

export interface FlowPhotoSend {
  id: string;
  sendNo: number;
  sendDate: string;
  photographerName: string;
  remark?: string | null;
  lines: Array<{ id: string; stitchReceiptId: string; stitchReceiptLineId: string; received: boolean; unit: ReadyUnit | null }>;
}

export interface FlowPhotoSendRow {
  id: string;
  sendNo: number;
  sendDate: string;
  photographerName: string;
  designs: string[];
  totalPcs: number;
  designCount: number;
  receivedCount: number;
  pendingCount: number;
  thumb?: string;
}

export interface PhotoSource {
  photoSend: { id: string; sendNo: number; sendDate: string; photographerName: string };
  lines: Array<{ sendLineId: string; unit: ReadyUnit }>;
}

export interface FlowPhotoReceipt {
  id: string;
  photoReceiptNo: number;
  receiptDate: string;
  photoSendId: string;
  remark?: string | null;
  photos: FlowPhoto[];
  lines: Array<{ id: string; sendLineId: string; designName: string; pcs: number; photoCost: number; perPc: number; photos: FlowPhoto[]; packed: boolean }>;
  totalCost: number;
  source: PhotoSource;
}

export interface FlowPhotoReceiptRow {
  id: string;
  photoReceiptNo: number;
  receiptDate: string;
  sendNo: number;
  photographerName: string;
  designs: string[];
  totalPcs: number;
  totalCost: number;
  packedCount: number;
  thumb?: string;
}

export interface FlowPacking {
  id: string;
  packingNo: number;
  packingDate: string;
  remark?: string | null;
  photos: FlowPhoto[];
  lines: Array<{
    id: string;
    photoReceiptId: string;
    photoReceiptLineId: string;
    designName: string;
    pcs: number;
    packings: PackingCost[];
    packingPerPc: number;
    unit: ReadyUnit | null;
  }>;
  totalPcs: number;
  totalCost: number;
}

export interface FlowPackingRow {
  id: string;
  packingNo: number;
  packingDate: string;
  designs: string[];
  totalPcs: number;
  totalCost: number;
  stockValue: number;
  thumb?: string;
}

/** Cost rows of a design up to step 7 (with the bottom added later), then photo. */
export function photoRows(unit: ReadyUnit, photoCost: number) {
  const perPc = unit.pcs ? round2(photoCost / unit.pcs) : 0;
  const rows = [...unit.baseRows];
  if (perPc > 0) rows.push({ label: 'Photo', perPc });
  return { rows, total: round2(unit.baseCost + perPc), perPc };
}

export function packingRows(unit: ReadyUnit, packings: PackingCost[]) {
  const photo = photoRows(unit, unit.photoCost);
  const rows = [...photo.rows];
  let extra = 0;
  for (const row of packings) {
    const cost = Number(row.cost) || 0;
    if (cost <= 0) continue;
    rows.push({ label: `Packing (${row.type || 'type?'})`, perPc: round2(cost) });
    extra += cost;
  }
  return { rows, total: round2(photo.total + extra), packingPerPc: round2(extra) };
}

export const flowMoney = (value: number) =>
  `₹${(Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const flowQty = (value: number) =>
  (Number(value) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export const flowDate = (value?: string | null) => {
  if (!value) return '';
  const [year, month, day] = String(value).slice(0, 10).split('-');
  return day && month && year ? `${day}/${month}/${year}` : '';
};

export const newFlowId = () => Math.random().toString(36).slice(2, 10);
