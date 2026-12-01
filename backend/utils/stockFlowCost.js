/**
 * Entire stock and cost workflow arithmetic. utils/stockFlowCost.ts is the same
 * logic for the screen; keep the two in step.
 */

export const FLOW_SECTIONS = [
  { key: 'top', label: 'Top cut', parts: ['FRONT', 'BACK', 'LACE', 'SLEEVE'] },
  { key: 'bottom', label: 'Bottom cut', parts: ['BOTTOM', 'BOTTOM WITH INNER'] },
  { key: 'dupatta', label: 'Dupatta cut', parts: ['DUPATTA'] }
];

export const SECTION_KEYS = FLOW_SECTIONS.map(section => section.key);

export const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const round4 = (value) => Math.round((Number(value) || 0) * 10000) / 10000;

export function lineMtrs(pcs, cut) {
  return round2((Number(pcs) || 0) * (Number(cut) || 0));
}

export function lineAmount(pcs, mtrs, rate, per) {
  const qty = per === 'PCS' ? Number(pcs) || 0 : Number(mtrs) || 0;
  return round2(qty * (Number(rate) || 0));
}

export function defaultSuitPcs(lines) {
  return (lines || []).reduce((max, line) => Math.max(max, Number(line.pcs) || 0), 0);
}

export function perPiece(total, pcs) {
  const count = Number(pcs) || 0;
  return count > 0 ? round2((Number(total) || 0) / count) : 0;
}

export function purchaseTotals({ lines, discountPercent, gstPercent, typedAmount }) {
  const grossAmount = round2((lines || []).reduce((sum, line) => sum + (Number(line.amount) || 0), 0));
  const discountAmount = round2(grossAmount * (Number(discountPercent) || 0) / 100);
  const taxableAmount = round2(grossAmount - discountAmount);
  // CGST and SGST are each rounded on the challan (490.59 + 490.59, not 981.19).
  const gstAmount = round2(2 * round2(taxableAmount * (Number(gstPercent) || 0) / 200));
  const exact = taxableAmount + gstAmount;
  const calculatedAmount = Math.round(exact);
  const roundOff = round2(calculatedAmount - exact);
  const typed = typedAmount === null || typedAmount === undefined || typedAmount === '' ? null : Number(typedAmount);
  const challanAmount = typed !== null && Number.isFinite(typed) && typed >= 0 ? round2(typed) : calculatedAmount;
  return { grossAmount, discountAmount, taxableAmount, gstAmount, roundOff, calculatedAmount, challanAmount };
}

/** Spread the challan amount over the lines by amount, else metres, else pieces. */
export function allocateCost(lines, total) {
  const list = lines || [];
  const pick = (key) => list.map(line => Math.max(0, Number(line[key]) || 0));
  let weights = pick('amount');
  if (!weights.some(Boolean)) weights = pick('mtrs');
  if (!weights.some(Boolean)) weights = pick('pcs');
  const sum = weights.reduce((a, b) => a + b, 0);
  const amount = round2(total);
  if (!sum) return list.map(() => 0);
  let used = 0;
  let lastIndex = -1;
  weights.forEach((weight, index) => { if (weight > 0) lastIndex = index; });
  return weights.map((weight, index) => {
    if (index === lastIndex) return round2(amount - used);
    const share = round2(amount * weight / sum);
    used = round2(used + share);
    return share;
  });
}

/** Cost of each purchase line per metre and per piece, after discount, GST and round off. */
export function purchaseLineCosts(lines, challanAmount) {
  const allocated = allocateCost(lines, challanAmount);
  return (lines || []).map((line, index) => {
    const cost = allocated[index] || 0;
    const mtrs = Number(line.mtrs) || 0;
    const pcs = Number(line.pcs) || 0;
    return {
      id: line.id,
      allocated: cost,
      costPerMtr: mtrs > 0 ? round4(cost / mtrs) : 0,
      costPerPc: pcs > 0 ? round4(cost / pcs) : 0
    };
  });
}

export function receivedLineValue({ pcs, mtrs, costPerMtr, costPerPc }) {
  if ((Number(mtrs) || 0) > 0 && (Number(costPerMtr) || 0) > 0) return round2(mtrs * costPerMtr);
  return round2((Number(pcs) || 0) * (Number(costPerPc) || 0));
}

export function sectionValues(lines) {
  const totals = { top: 0, bottom: 0, dupatta: 0 };
  for (const line of lines || []) {
    if (totals[line.section] === undefined) continue;
    totals[line.section] = round2(totals[line.section] + (Number(line.value) || 0));
  }
  return totals;
}

export function dyeingCharge({ rate, per, dyedPcs, dyedMtrs, lumpAmount, gstPercent }) {
  let chargeAmount;
  if (per === 'LUMP') chargeAmount = round2(lumpAmount);
  else if (per === 'M') chargeAmount = round2((Number(dyedMtrs) || 0) * (Number(rate) || 0));
  else chargeAmount = round2((Number(dyedPcs) || 0) * (Number(rate) || 0));
  const gstAmount = round2(chargeAmount * (Number(gstPercent) || 0) / 100);
  const totalCharge = round2(chargeAmount + gstAmount);
  return { chargeAmount, gstAmount, totalCharge, perDupattaCharge: perPiece(totalCharge, dyedPcs) };
}

/** Cost of one suit so far: fabric by section, then dupatta dyeing. */
export function costSummary({ receiptLines, suitPcs, perDupattaCharge = 0 }) {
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
