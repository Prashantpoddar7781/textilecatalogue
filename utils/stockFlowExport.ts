import type { DesignCostingDetails, TextileDesign } from '../types';
import type { CostRow } from './stockFlowCost';

const KEY = 'stock_flow_catalogue_export';

export type StockFlowCatalogueDraft = Pick<TextileDesign, 'name' | 'image' | 'stockQuantity' | 'stockUnit' | 'costingDetails'>;

/** A finished design's cost lines as catalogue costing: fabric as material, work as jobs, misc as other costs. */
export function costingFromRows(rows: CostRow[], khataName: string, stitcherName: string): DesignCostingDetails {
  const costing: DesignCostingDetails = { materials: [], jobs: [], otherCosts: [] };
  for (const row of rows) {
    if (!row.perPc) continue;
    if (/fabric$/i.test(row.label)) {
      costing.materials.push({ materialName: row.label, unit: 'pcs', rate: row.perPc, avgPerPcs: 1 });
    } else if (/misc$/i.test(row.label)) {
      costing.otherCosts.push({ name: row.label, rate: row.perPc });
    } else if (/^job work/i.test(row.label)) {
      costing.jobs.push({ jobType: 'Job work', rate: row.perPc, processDays: 0, karigarName: khataName || undefined });
    } else if (/stitching|jharkan/i.test(row.label)) {
      costing.jobs.push({ jobType: row.label, rate: row.perPc, processDays: 0, karigarName: stitcherName || undefined });
    } else {
      costing.jobs.push({ jobType: row.label, rate: row.perPc, processDays: 0 });
    }
  }
  return costing;
}

export function saveCatalogueDraft(draft: StockFlowCatalogueDraft) {
  try { sessionStorage.setItem(KEY, JSON.stringify(draft)); } catch { /* storage full or blocked */ }
}

/** Reads and clears the design waiting to open in the catalogue upload. */
export function takeCatalogueDraft(): StockFlowCatalogueDraft | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    const draft = JSON.parse(raw);
    return draft && typeof draft.image === 'string' ? draft : null;
  } catch {
    return null;
  }
}
