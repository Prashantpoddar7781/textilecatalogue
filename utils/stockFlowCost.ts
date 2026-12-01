/**
 * Entire stock and cost workflow arithmetic. backend/utils/stockFlowCost.js is
 * the same logic on the server; keep the two in step.
 */

export type FlowSection = 'top' | 'bottom' | 'dupatta';
export type RatePer = 'M' | 'PCS';
export type DyeingPer = 'PCS' | 'M' | 'LUMP';

export const FLOW_SECTIONS: Array<{ key: FlowSection; label: string; parts: string[] }> = [
  { key: 'top', label: 'Top cut', parts: ['FRONT', 'BACK', 'LACE', 'SLEEVE'] },
  { key: 'bottom', label: 'Bottom cut', parts: ['BOTTOM', 'BOTTOM WITH INNER'] },
  { key: 'dupatta', label: 'Dupatta cut', parts: ['DUPATTA'] }
];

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
  const totals: Record<FlowSection, number> = { top: 0, bottom: 0, dupatta: 0 };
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
  const sections = FLOW_SECTIONS.map(section => ({
    key: section.key,
    label: section.label.replace(' cut', ' fabric'),
    amount: values[section.key],
    perSuit: perPiece(values[section.key], pcs)
  })).filter(row => row.amount > 0);
  const fabricTotal = round2(values.top + values.bottom + values.dupatta);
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
