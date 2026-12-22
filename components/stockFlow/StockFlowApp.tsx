import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Camera,
  ChevronRight,
  ClipboardCheck,
  Droplets,
  Factory,
  Image,
  Layers,
  Loader2,
  Package,
  PackageCheck,
  Ruler,
  Scissors,
  ShoppingBag,
  Shirt,
  Sparkles
} from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import { ErpSession } from '../../types';
import {
  DesignStockRow,
  FlowCuttingRow,
  FlowGreyPurchaseRow,
  FlowJobWorkRow,
  FlowKind,
  FlowMillReceiptRow,
  FlowPurchaseRow,
  FlowReceiptRow,
  FlowStitchingRow,
  FlowStitchReceiptRow,
  ReadyUnit,
  currentFlowKind,
  FLOW_KINDS,
  isMillKind,
  isSuitKind,
  saveFlowKind
} from '../../utils/stockFlowCost';
import { DupattaDyeingStep } from './DupattaDyeingStep';
import { FabricPurchaseStep } from './FabricPurchaseStep';
import { FabricReceiptStep } from './FabricReceiptStep';
import { JobReceiptStep } from './JobReceiptStep';
import { JobWorkStep } from './JobWorkStep';
import { PackingStep } from './PackingStep';
import { PhotoReceiptStep } from './PhotoReceiptStep';
import { PhotoSendStep } from './PhotoSendStep';
import { CuttingStep, GreyPurchaseStep, MillReceiptStep } from './SareeMillSteps';
import { StitchingStep } from './StitchingStep';
import { StitchReceiptStep } from './StitchReceiptStep';
import { FlowReports, reportTitle } from './StockFlowReports';
import { Card, FLOW_KIND_LABEL, FlowShell, FlowStep, flowBase, flowSteps, inputClass, labelClass } from './StockFlowUi';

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
  packing: Package,
  grey: Layers,
  mill: Factory,
  cutting: Ruler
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
  const [kind, setKind] = useState<FlowKind>(currentFlowKind);
  const loadMeta = useCallback(() => {
    stockFlowApi.meta().then(setMeta).catch(() => undefined);
  }, []);
  useEffect(() => { loadMeta(); }, [loadMeta]);

  const chooseKind = (next: FlowKind) => {
    saveFlowKind(next);
    setKind(next);
  };

  const steps = flowSteps(kind);
  const current = steps.find(item => item.key === step);
  const outside = step && step !== 'reports' && !current;
  const title = step === 'reports'
    ? reportTitle(reportKey)
    : current ? `${current.no}. ${current.title}` : 'Entire Stock & Cost Workflow';

  return (
    <FlowShell base={base} step={step || undefined} kind={kind} title={title} isErp={isErp} erpSession={erpSession} onBack={onBack}>
      {outside && isMillKind(kind) && (step === 'purchase' || step === 'receipt') ? (
        <OpenCutting step={step} />
      ) : outside ? (
        <OutsideStep step={step} kind={kind} onChoose={chooseKind} />
      ) : (
        <>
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
          {step === 'grey' && <GreyPurchaseStep meta={meta} reloadMeta={loadMeta} />}
          {step === 'mill' && <MillReceiptStep meta={meta} reloadMeta={loadMeta} />}
          {step === 'cutting' && <CuttingStep meta={meta} reloadMeta={loadMeta} />}
          {step === 'reports' && <ReportsOfFlow kind={kind} reportKey={reportKey} onChoose={chooseKind} />}
          {!step && <FlowHub base={base} kind={kind} onChoose={chooseKind} />}
        </>
      )}
    </FlowShell>
  );
};

/** In a mill flow the challan and receipt belong to a cutting, so their links open that cutting. */
const OpenCutting: React.FC<{ step: 'purchase' | 'receipt' }> = ({ step }) => {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('edit') || params.get('purchase');
    stockFlowApi.cuttings()
      .then(({ rows }) => {
        const cutting = rows.find(row => (step === 'purchase' ? row.purchaseId : row.receiptId) === id);
        if (cutting) window.location.replace(`${flowBase()}/cutting?edit=${cutting.id}`);
        else setMissing(true);
      })
      .catch(() => setMissing(true));
  }, [step]);
  if (!missing) return <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-teal-700" />;
  return (
    <Card>
      <p className="text-sm font-bold text-slate-700">
        In a mill flow the {step === 'purchase' ? 'challan' : 'receipt'} is written by a cutting, and that cutting was not found.
      </p>
      <a href={`${flowBase()}/cutting`} className="mt-3 inline-block rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-black text-white">Open cuttings</a>
    </Card>
  );
};

/** A step link opened while another flow is chosen, e.g. stitching while saree is chosen. */
const OutsideStep: React.FC<{ step: FlowStep; kind: FlowKind; onChoose: (kind: FlowKind) => void }> = ({ step, kind, onChoose }) => {
  const home = FLOW_KINDS.find(item => isSuitKind(item) === isSuitKind(kind) && flowSteps(item).some(row => row.key === step))
    || FLOW_KINDS.find(item => flowSteps(item).some(row => row.key === step)) || 'suit';
  const info = flowSteps(home).find(row => row.key === step);
  const note = !isSuitKind(kind) && (step === 'stitching' || step === 'stitch-receipt' || step === 'dyeing')
    ? '. A saree has no dupatta dyeing or stitching.'
    : isMillKind(kind) && (step === 'purchase' || step === 'receipt')
      ? '. In a mill flow the cutting writes its own challan and receipt.'
      : '.';
  return (
    <Card>
      <p className="text-sm font-bold text-slate-700">
        {info?.title || 'This step'} is not part of the {FLOW_KIND_LABEL[kind]} flow{note}
      </p>
      <button
        type="button"
        onClick={() => onChoose(home)}
        className="mt-3 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-black text-white"
      >
        Switch to {FLOW_KIND_LABEL[home]}
      </button>
    </Card>
  );
};

/** Suit or saree, then resale or mill for either. */
const FlowKindPicker: React.FC<{ kind: FlowKind; onChoose: (kind: FlowKind) => void; onAskSaree: () => void }> = ({
  kind,
  onChoose,
  onAskSaree
}) => {
  const [product, setProduct] = useState<'suit' | 'saree'>(isSuitKind(kind) ? 'suit' : 'saree');
  const type = (product === 'suit') === isSuitKind(kind) ? kind : '';
  const resale: FlowKind = product === 'suit' ? 'suit' : 'saree-resale';
  const mill: FlowKind = product === 'suit' ? 'suit-mill' : 'saree-mill';
  return (
    <Card title="Which flow?">
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={labelClass}>Product</span>
          <select
            className={inputClass}
            value={product}
            onChange={event => {
              const next = event.target.value as 'suit' | 'saree';
              setProduct(next);
              if ((next === 'suit') !== isSuitKind(kind)) onAskSaree();
            }}
          >
            <option value="suit">Suit</option>
            <option value="saree">Saree</option>
          </select>
        </label>
        <label className="block">
          <span className={labelClass}>{product === 'suit' ? 'Suit' : 'Saree'}</span>
          <select
            className={`${inputClass} ${type ? '' : 'border-amber-400 ring-2 ring-amber-100'}`}
            value={type}
            onChange={event => event.target.value && onChoose(event.target.value as FlowKind)}
          >
            <option value="">Resale or mill?</option>
            <option value={resale}>Resale</option>
            <option value={mill}>Mill</option>
          </select>
        </label>
      </div>
      {!type && (
        <p className="mt-2 text-xs font-bold text-amber-700">
          Choose resale (buy {product === 'suit' ? 'fabric' : 'sarees'} ready) or mill (grey, mill, cutting).
        </p>
      )}
    </Card>
  );
};

/** Reports of the flow that is chosen. Changing the flow here reloads the report for that flow. */
const ReportsOfFlow: React.FC<{ kind: FlowKind; reportKey: string | null; onChoose: (kind: FlowKind) => void }> = ({
  kind,
  reportKey,
  onChoose
}) => {
  const [askingSaree, setAskingSaree] = useState(false);
  const choose = (next: FlowKind) => {
    setAskingSaree(false);
    onChoose(next);
  };
  return (
    <>
      <FlowKindPicker kind={kind} onChoose={choose} onAskSaree={() => setAskingSaree(true)} />
      {!askingSaree && <FlowReports key={kind} reportKey={reportKey} />}
    </>
  );
};

const FlowHub: React.FC<{ base: string; kind: FlowKind; onChoose: (kind: FlowKind) => void }> = ({ base, kind, onChoose }) => {
  const [pending, setPending] = useState<Partial<Record<FlowStep, string>>>({});
  const [askingSaree, setAskingSaree] = useState(false);

  useEffect(() => {
    let live = true;
    setPending({});
    const suit = isSuitKind(kind);
    const mill = isMillKind(kind);
    Promise.all([
      stockFlowApi.purchases(true).catch(() => ({ rows: [] as FlowPurchaseRow[] })),
      suit ? stockFlowApi.receipts('forDyeing').catch(() => ({ rows: [] as FlowReceiptRow[] })) : Promise.resolve({ rows: [] as FlowReceiptRow[] }),
      stockFlowApi.receipts('forJob').catch(() => ({ rows: [] as FlowReceiptRow[] })),
      stockFlowApi.jobWorks().catch(() => ({ rows: [] as FlowJobWorkRow[] })),
      suit ? stockFlowApi.designStock().catch(() => ({ rows: [] as DesignStockRow[] })) : Promise.resolve({ rows: [] as DesignStockRow[] }),
      suit ? stockFlowApi.stitchings(true).catch(() => ({ rows: [] as FlowStitchingRow[] })) : Promise.resolve({ rows: [] as FlowStitchingRow[] }),
      suit ? stockFlowApi.stitchReceipts().catch(() => ({ rows: [] as FlowStitchReceiptRow[] })) : Promise.resolve({ rows: [] as FlowStitchReceiptRow[] }),
      stockFlowApi.readyDesigns().catch(() => ({ rows: [] as ReadyUnit[] })),
      mill ? stockFlowApi.greyPurchases(true).catch(() => ({ rows: [] as FlowGreyPurchaseRow[] })) : Promise.resolve({ rows: [] as FlowGreyPurchaseRow[] }),
      mill ? stockFlowApi.millReceipts(true).catch(() => ({ rows: [] as FlowMillReceiptRow[] })) : Promise.resolve({ rows: [] as FlowMillReceiptRow[] }),
      mill ? stockFlowApi.cuttings().catch(() => ({ rows: [] as FlowCuttingRow[] })) : Promise.resolve({ rows: [] as FlowCuttingRow[] })
    ]).then(([purchases, forDyeing, forJob, jobs, stock, stitchings, ready, units, greys, mills]) => {
      if (!live) return;
      const word = suit ? 'pcs' : 'sarees';
      const noProgram = jobs.rows.reduce((acc, row) => acc + Math.max(0, row.totalPcs - row.programPcs), 0);
      const jobPending = jobs.rows.reduce((acc, row) => acc + row.pendingPcs, 0);
      const stockPcs = stock.rows.reduce((acc, row) => acc + row.availablePcs, 0);
      const stitchPending = stitchings.rows.reduce((acc, row) => acc + row.pendingPcs, 0);
      const notExported = ready.rows.reduce((acc, row) => acc + Math.max(0, row.designs.length - row.exportedCount), 0);
      const count = (status: ReadyUnit['status']) => units.rows.filter(unit => unit.status === status).length;
      const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
      const greyMtrs = greys.rows.reduce((acc, row) => acc + row.pendingMtrs, 0);
      const millMtrs = mills.rows.reduce((acc, row) => acc + row.pendingMtrs, 0);
      setPending({
        mill: greyMtrs ? `${Math.round(greyMtrs * 100) / 100} m grey not sent to mill` : '',
        cutting: millMtrs ? `${Math.round(millMtrs * 100) / 100} m from mill not cut` : '',
        'job-receipt': jobPending ? `${jobPending} ${word} at khatawalas` : '',
        stitching: stockPcs ? `${stockPcs} pcs in stock (${plural(stock.rows.length, 'design')})` : '',
        'stitch-receipt': [
          stitchPending ? `${stitchPending} pcs at stitching` : '',
          notExported ? `${plural(notExported, 'ready design')} not in catalogue` : ''
        ].filter(Boolean).join(' · '),
        receipt: purchases.rows.length ? `${purchases.rows.length} challan to receive` : '',
        dyeing: forDyeing.rows.length ? `${forDyeing.rows.length} ${mill ? 'cutting' : 'receipt'} with dupatta to dye` : '',
        'job-work': [
          forJob.rows.length ? `${forJob.rows.length} ${mill ? 'cutting' : 'receipt'} with ${word} to give` : '',
          noProgram ? `${noProgram} ${word} without program` : ''
        ].filter(Boolean).join(' · '),
        'photo-send': count('ready') ? `${plural(count('ready'), 'design')} not sent for photo` : '',
        'photo-receipt': count('sent') ? `${plural(count('sent'), 'design')} at photographer` : '',
        packing: count('photo-received') ? `${plural(count('photo-received'), 'design')} to pack` : ''
      });
    });
    return () => { live = false; };
  }, [kind]);

  const choose = (next: FlowKind) => {
    setAskingSaree(false);
    onChoose(next);
  };

  return (
    <>
      <div className="rounded-2xl bg-gradient-to-br from-teal-700 to-teal-900 p-4 text-white shadow">
        <p className="text-lg font-black">Entire Stock &amp; Cost Workflow</p>
        <p className="mt-1 text-sm font-semibold text-teal-100">
          Each step imports the one before it. Pcs, cost and photos carry forward. Nothing here posts to the ERP accounts or ledger.
        </p>
      </div>
      <FlowKindPicker kind={kind} onChoose={choose} onAskSaree={() => setAskingSaree(true)} />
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
            {kind === 'suit'
              ? 'Suit stock at every stage: fabric, dyeing, khatawala, stitching, photo, packing and pending bottom.'
              : kind === 'suit-mill'
                ? 'Suit (mill) stock at every stage: dyeing, khatawala, stitching, photo, packing and pending bottom.'
              : kind === 'saree-mill'
                ? 'Saree (mill) stock at every stage: khatawala, photo and packing.'
                : 'Saree (resale) stock at every stage: fabric, khatawala, photo and packing.'}
          </p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
      </a>
      {!askingSaree && <p className="px-1 text-xs font-black uppercase tracking-wide text-slate-500">{FLOW_KIND_LABEL[kind]} flow</p>}
      <div className="space-y-2.5">
        {!askingSaree && flowSteps(kind).map(item => {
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
