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

/** Saree resale: one saree cut. */
export const SAREE_SECTIONS = [
  { key: 'saree', label: 'Saree cut', parts: ['SAREE'] }
];

/** Saree mill: the lines a cutting entry writes on its own challan. */
export const MILL_SECTIONS = [
  { key: 'grey', label: 'Grey cut', parts: ['GREY'] },
  { key: 'process', label: 'Printing / dyeing cut', parts: ['PRINTING / DYEING'] },
  { key: 'cutting', label: 'Cutting cut', parts: ['CUTTING'] }
];

export const ALL_SECTIONS = [...FLOW_SECTIONS, ...SAREE_SECTIONS, ...MILL_SECTIONS];

/** suit is suit resale (the first flow, so its stored name stays). */
export const FLOW_KINDS = ['suit', 'suit-mill', 'saree-resale', 'saree-mill'];
export const MILL_KINDS = ['saree-mill', 'suit-mill'];
export const isSuitKind = (kind) => (kind || 'suit') === 'suit' || kind === 'suit-mill';
export const isMillKind = (kind) => MILL_KINDS.includes(kind);

export const sectionsForKind = (kind) => (kind === 'saree-resale' ? SAREE_SECTIONS : kind === 'saree-mill' ? MILL_SECTIONS : FLOW_SECTIONS);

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
  const totals = Object.fromEntries(ALL_SECTIONS.map(section => [section.key, 0]));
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

/** Step 6 rates per pc: top, dupatta and bottom, each stitching, jharkan and misc. */
export const STITCH_PARTS = [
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

export function cleanStitchRates(rates) {
  const out = {};
  for (const part of STITCH_PARTS) {
    const n = Number(rates?.[part.key]);
    out[part.key] = Number.isFinite(n) && n > 0 ? round2(n) : 0;
  }
  return out;
}

export function stitchCost(rates) {
  return round2(STITCH_PARTS.reduce((total, part) => total + (Number(rates?.[part.key]) || 0), 0));
}

/** Cost of one pc of a design: fabric, dyeing, the program rate, stitching, then later costs (bottom). */
export function designCostRows({ summary, programRate = 0, rates = null, extras = [] }) {
  const rows = (summary?.sections || []).map(section => ({ label: section.label, perPc: section.perSuit }));
  if (summary?.dyeingPerDupatta > 0) rows.push({ label: 'Dupatta dyeing', perPc: summary.dyeingPerDupatta });
  if (programRate > 0) rows.push({ label: 'Job work (program)', perPc: round2(programRate) });
  for (const part of STITCH_PARTS) {
    const value = Number(rates?.[part.key]) || 0;
    if (value > 0) rows.push({ label: `${part.group} ${part.label.toLowerCase()}`, perPc: round2(value) });
  }
  let extra = 0;
  for (const row of extras || []) {
    const value = Number(row?.perPc) || 0;
    if (value <= 0) continue;
    rows.push({ label: row.label, perPc: round2(value) });
    extra += value;
  }
  return {
    rows,
    total: round2((summary?.totalPerSuit || 0) + (Number(programRate) || 0) + stitchCost(rates) + extra)
  };
}

/** Cost of the metres sent to the mill: the grey bill spread on its metres. */
export function millReceiptCost({ greyMtrs, greyCost, mtrsSent, mtrsReceived, ratePerMtr }) {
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
    costPerMtr: received > 0 ? round4(totalCost / received) : 0
  };
}

/** Sarees from metres and cut: whole sarees only, rounded down. */
export const sareesFromCut = (mtrs, cut) => (cut > 0 ? Math.floor((Number(mtrs) || 0) / cut + 1e-9) : 0);
export const cutFromSarees = (mtrs, sarees) => (sarees > 0 ? round2((Number(mtrs) || 0) / sarees) : 0);

export function cuttingCost({ millMtrsReceived, millGreyCost, millProcessCost, mtrsUsed, totalSarees, chargePerSaree }) {
  const share = millMtrsReceived > 0 ? (Number(mtrsUsed) || 0) / millMtrsReceived : 0;
  const greyCost = round2((Number(millGreyCost) || 0) * share);
  const processCost = round2((Number(millProcessCost) || 0) * share);
  const cuttingAmount = round2((Number(totalSarees) || 0) * (Number(chargePerSaree) || 0));
  const totalCost = round2(greyCost + processCost + cuttingAmount);
  return { greyCost, processCost, cuttingAmount, totalCost, costPerSaree: perPiece(totalCost, totalSarees) };
}

/**
 * Suit mill cutting: top, bottom and dupatta lines cut from one mill receipt.
 * Metres used are the lines' metres; the mill's grey and process cost come along on those metres.
 */
export function suitCuttingCost({ millMtrsReceived, millGreyCost, millProcessCost, lines, suitPcs, chargePerSuit }) {
  const mtrsUsed = round2((lines || []).reduce((total, line) => total + (Number(line.mtrs) || 0), 0));
  const cost = cuttingCost({
    millMtrsReceived,
    millGreyCost,
    millProcessCost,
    mtrsUsed,
    totalSarees: suitPcs,
    chargePerSaree: chargePerSuit
  });
  return { mtrsUsed, ...cost };
}

export const PACKING_TYPES = ['NAKED', 'FOAM', 'ZIPPER', 'PAPER'];

export const designKey = (name) => String(name || '').replace(/\s+/g, ' ').trim().toUpperCase();
