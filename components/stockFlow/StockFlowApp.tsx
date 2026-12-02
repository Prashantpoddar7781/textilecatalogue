import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Camera,
  ChevronRight,
  ClipboardCheck,
  Droplets,
  Image,
  Package,
  PackageCheck,
  Scissors,
  ShoppingBag,
  Shirt,
  Sparkles
} from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import { ErpSession } from '../../types';
import {
  DesignStockRow,
  FlowJobWorkRow,
  FlowPurchaseRow,
  FlowReceiptRow,
  FlowStitchingRow,
  FlowStitchReceiptRow,
  ReadyUnit
} from '../../utils/stockFlowCost';
import { DupattaDyeingStep } from './DupattaDyeingStep';
import { FabricPurchaseStep } from './FabricPurchaseStep';
import { FabricReceiptStep } from './FabricReceiptStep';
import { JobReceiptStep } from './JobReceiptStep';
import { JobWorkStep } from './JobWorkStep';
import { PackingStep } from './PackingStep';
import { PhotoReceiptStep } from './PhotoReceiptStep';
import { PhotoSendStep } from './PhotoSendStep';
import { StitchingStep } from './StitchingStep';
import { StitchReceiptStep } from './StitchReceiptStep';
import { FlowReports, reportTitle } from './StockFlowReports';
import { FLOW_STEPS, FlowShell, FlowStep } from './StockFlowUi';

const ICONS: Record<FlowStep, React.ComponentType<{ className?: string }>> = {
  purchase: ShoppingBag,
  receipt: PackageCheck,
  dyeing: Droplets,
  'job-work': Scissors,
  'job-receipt': ClipboardCheck,
  stitching: Sparkles,
  'stitch-receipt': Shirt,
  'photo-send': Camera,
  'photo-receipt': Image,
  packing: Package
};

interface Props {
  base: string;
  step: FlowStep | 'reports' | null;
  reportKey?: string | null;
  isErp?: boolean;
  erpSession?: ErpSession | null;
  onBack: () => void;
}

/**
 * Entire stock and cost workflow. Its own tables only: it posts nothing to
 * the ERP ledger, GST, stock or outstanding.
 */
export const StockFlowApp: React.FC<Props> = ({ base, step, reportKey = null, isErp = false, erpSession, onBack }) => {
  const [meta, setMeta] = useState<StockFlowMeta | null>(null);
  const loadMeta = useCallback(() => {
    stockFlowApi.meta().then(setMeta).catch(() => undefined);
  }, []);
  useEffect(() => { loadMeta(); }, [loadMeta]);

  const current = FLOW_STEPS.find(item => item.key === step);
  const title = step === 'reports'
    ? reportTitle(reportKey)
    : current ? `${current.no}. ${current.title}` : 'Entire Stock & Cost Workflow';

  return (
    <FlowShell base={base} step={step || undefined} title={title} isErp={isErp} erpSession={erpSession} onBack={onBack}>
      {step === 'purchase' && <FabricPurchaseStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'receipt' && <FabricReceiptStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'dyeing' && <DupattaDyeingStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'job-work' && <JobWorkStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'job-receipt' && <JobReceiptStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'stitching' && <StitchingStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'stitch-receipt' && <StitchReceiptStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'photo-send' && <PhotoSendStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'photo-receipt' && <PhotoReceiptStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'packing' && <PackingStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'reports' && <FlowReports reportKey={reportKey} />}
      {!step && <FlowHub base={base} />}
    </FlowShell>
  );
};

const FlowHub: React.FC<{ base: string }> = ({ base }) => {
  const [pending, setPending] = useState<Partial<Record<FlowStep, string>>>({});

  useEffect(() => {
    Promise.all([
      stockFlowApi.purchases(true).catch(() => ({ rows: [] as FlowPurchaseRow[] })),
      stockFlowApi.receipts('forDyeing').catch(() => ({ rows: [] as FlowReceiptRow[] })),
      stockFlowApi.receipts('forJob').catch(() => ({ rows: [] as FlowReceiptRow[] })),
      stockFlowApi.jobWorks().catch(() => ({ rows: [] as FlowJobWorkRow[] })),
      stockFlowApi.designStock().catch(() => ({ rows: [] as DesignStockRow[] })),
      stockFlowApi.stitchings(true).catch(() => ({ rows: [] as FlowStitchingRow[] })),
      stockFlowApi.stitchReceipts().catch(() => ({ rows: [] as FlowStitchReceiptRow[] })),
      stockFlowApi.readyDesigns().catch(() => ({ rows: [] as ReadyUnit[] }))
    ]).then(([purchases, forDyeing, forJob, jobs, stock, stitchings, ready, units]) => {
      const noProgram = jobs.rows.reduce((acc, row) => acc + Math.max(0, row.totalPcs - row.programPcs), 0);
      const jobPending = jobs.rows.reduce((acc, row) => acc + row.pendingPcs, 0);
      const stockPcs = stock.rows.reduce((acc, row) => acc + row.availablePcs, 0);
      const stitchPending = stitchings.rows.reduce((acc, row) => acc + row.pendingPcs, 0);
      const notExported = ready.rows.reduce((acc, row) => acc + Math.max(0, row.designs.length - row.exportedCount), 0);
      const count = (status: ReadyUnit['status']) => units.rows.filter(unit => unit.status === status).length;
      const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
      setPending({
        'job-receipt': jobPending ? `${jobPending} pcs at khatawalas` : '',
        stitching: stockPcs ? `${stockPcs} pcs in stock (${plural(stock.rows.length, 'design')})` : '',
        'stitch-receipt': [
          stitchPending ? `${stitchPending} pcs at stitching` : '',
          notExported ? `${plural(notExported, 'ready design')} not in catalogue` : ''
        ].filter(Boolean).join(' · '),
        receipt: purchases.rows.length ? `${purchases.rows.length} challan to receive` : '',
        dyeing: forDyeing.rows.length ? `${forDyeing.rows.length} receipt with dupatta to dye` : '',
        'job-work': [
          forJob.rows.length ? `${forJob.rows.length} receipt with pcs to give` : '',
          noProgram ? `${noProgram} pcs without program` : ''
        ].filter(Boolean).join(' · '),
        'photo-send': count('ready') ? `${plural(count('ready'), 'design')} not sent for photo` : '',
        'photo-receipt': count('sent') ? `${plural(count('sent'), 'design')} at photographer` : '',
        packing: count('photo-received') ? `${plural(count('photo-received'), 'design')} to pack` : ''
      });
    });
  }, []);

  return (
    <>
      <div className="rounded-2xl bg-gradient-to-br from-teal-700 to-teal-900 p-4 text-white shadow">
        <p className="text-lg font-black">Entire Stock &amp; Cost Workflow</p>
        <p className="mt-1 text-sm font-semibold text-teal-100">
          Each step imports the one before it. Pcs, cost and photos carry forward. Nothing here posts to the ERP accounts or ledger.
        </p>
      </div>
      <a
        href={`${base}/reports`}
        className="flex items-center gap-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 shadow-sm active:bg-amber-100"
      >
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white">
          <BarChart3 className="h-6 w-6" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-base font-black text-slate-900">Reports</p>
          <p className="text-xs font-semibold text-slate-600">
            Stock at every stage: fabric, dyeing, khatawala, stitching, photo, packing and pending bottom.
          </p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
      </a>
      <div className="space-y-2.5">
        {FLOW_STEPS.map(item => {
          const Icon = ICONS[item.key];
          return (
            <a
              key={item.key}
              href={`${base}/${item.key}`}
              className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm active:bg-teal-50"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
                <Icon className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-black uppercase tracking-wide text-teal-600">Step {item.no}</p>
                <p className="text-base font-black text-slate-900">{item.title}</p>
                <p className="text-xs font-semibold text-slate-500">{item.description}</p>
                {pending[item.key] && (
                  <p className="mt-1 inline-block rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-800">{pending[item.key]}</p>
                )}
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
            </a>
          );
        })}
      </div>
    </>
  );
};
