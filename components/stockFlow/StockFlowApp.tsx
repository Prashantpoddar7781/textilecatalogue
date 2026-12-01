import React, { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Droplets, PackageCheck, Scissors, ShoppingBag } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import { ErpSession } from '../../types';
import { FlowJobWorkRow, FlowPurchaseRow, FlowReceiptRow } from '../../utils/stockFlowCost';
import { DupattaDyeingStep } from './DupattaDyeingStep';
import { FabricPurchaseStep } from './FabricPurchaseStep';
import { FabricReceiptStep } from './FabricReceiptStep';
import { JobWorkStep } from './JobWorkStep';
import { FLOW_STEPS, FlowShell, FlowStep } from './StockFlowUi';

const ICONS: Record<FlowStep, React.ComponentType<{ className?: string }>> = {
  purchase: ShoppingBag,
  receipt: PackageCheck,
  dyeing: Droplets,
  'job-work': Scissors
};

interface Props {
  base: string;
  step: FlowStep | null;
  isErp?: boolean;
  erpSession?: ErpSession | null;
  onBack: () => void;
}

/**
 * Entire stock and cost workflow. Its own tables only: it posts nothing to
 * the ERP ledger, GST, stock or outstanding.
 */
export const StockFlowApp: React.FC<Props> = ({ base, step, isErp = false, erpSession, onBack }) => {
  const [meta, setMeta] = useState<StockFlowMeta | null>(null);
  const loadMeta = useCallback(() => {
    stockFlowApi.meta().then(setMeta).catch(() => undefined);
  }, []);
  useEffect(() => { loadMeta(); }, [loadMeta]);

  const current = FLOW_STEPS.find(item => item.key === step);
  const title = current ? `${current.no}. ${current.title}` : 'Entire Stock & Cost Workflow';

  return (
    <FlowShell base={base} step={step || undefined} title={title} isErp={isErp} erpSession={erpSession} onBack={onBack}>
      {step === 'purchase' && <FabricPurchaseStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'receipt' && <FabricReceiptStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'dyeing' && <DupattaDyeingStep meta={meta} reloadMeta={loadMeta} />}
      {step === 'job-work' && <JobWorkStep meta={meta} reloadMeta={loadMeta} />}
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
      stockFlowApi.jobWorks().catch(() => ({ rows: [] as FlowJobWorkRow[] }))
    ]).then(([purchases, forDyeing, forJob, jobs]) => {
      const noProgram = jobs.rows.reduce((acc, row) => acc + Math.max(0, row.totalPcs - row.programPcs), 0);
      setPending({
        receipt: purchases.rows.length ? `${purchases.rows.length} challan to receive` : '',
        dyeing: forDyeing.rows.length ? `${forDyeing.rows.length} receipt with dupatta to dye` : '',
        'job-work': [
          forJob.rows.length ? `${forJob.rows.length} receipt with pcs to give` : '',
          noProgram ? `${noProgram} pcs without program` : ''
        ].filter(Boolean).join(' · ')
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
