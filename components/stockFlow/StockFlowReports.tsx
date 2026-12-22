import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Camera,
  ChevronRight,
  ClipboardList,
  Droplets,
  Loader2,
  Package,
  PackageCheck,
  Scissors,
  Search,
  Shirt,
  SlidersHorizontal,
  X
} from 'lucide-react';
import { stockFlowApi } from '../../services/api';
import { FlowKind, ReadyUnit, currentFlowKind, flowDate, flowMoney, flowQty, isMillKind, isSuitKind, pieceWord, round2 } from '../../utils/stockFlowCost';
import { openUnit } from './PhotoSendStep';
import { Card, Chip, Field, Notice, NumInput, UnitCard, flowBase, inputClass, numText, toNum } from './StockFlowUi';

export type ReportKey = 'fabric-receipt' | 'dyeing' | 'job-work' | 'stitching' | 'photo' | 'packing' | 'bottom';

const REPORTS: Array<{ key: ReportKey; no: number; title: string; description: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'fabric-receipt', no: 1, title: 'Fabric Receipt', description: 'Challans and lines still to arrive, by supplier and date.', icon: PackageCheck },
  { key: 'dyeing', no: 2, title: 'Dupatta Dyeing', description: 'Dupatta received but not yet sent for dyeing, and what the dyers did.', icon: Droplets },
  { key: 'job-work', no: 3, title: 'Job Work (Khatawala)', description: 'Stock with each khatawala, programs pending, pcs without program, pcs not given.', icon: Scissors },
  { key: 'stitching', no: 4, title: 'Stitching / Jharkan', description: 'Designs at each stitcher, pending pcs, value, and designs not given yet.', icon: Shirt },
  { key: 'photo', no: 5, title: 'Photograph', description: 'Ready designs not sent, at the photographer, and photo cost.', icon: Camera },
  { key: 'packing', no: 6, title: 'Packing', description: 'Designs to pack, packed stock, packing type and final cost.', icon: Package },
  { key: 'bottom', no: 7, title: 'Pending Bottom', description: 'Challans with no bottom cut, then their designs. Tap a design to add 1 pc bottom cost.', icon: ClipboardList }
];

const SUIT_ONLY: ReportKey[] = ['dyeing', 'stitching', 'bottom'];

/** The reports of the flow chosen at the start, numbered for that flow. */
function flowReports(kind: FlowKind = currentFlowKind()) {
  return REPORTS
    .filter(item => isSuitKind(kind) || !SUIT_ONLY.includes(item.key))
    .filter(item => !isMillKind(kind) || item.key !== 'fabric-receipt')
    .map((item, index) => ({ ...item, no: index + 1 }));
}

const piece = () => pieceWord(currentFlowKind());
const Pieces = () => `${piece().charAt(0).toUpperCase()}${piece().slice(1)}s`;

const open = (path: string) => { window.location.href = `${flowBase()}${path}`; };

// ---------- filters ----------

interface Filters {
  q: string;
  status: string;
  supplier: string;
  party: string;
  from: string;
  to: string;
  view: string;
}

const BLANK: Filters = { q: '', status: '', supplier: '', party: '', from: '', to: '', view: '' };

/** Filters of one report, kept for this tab so Back from an entry returns to the same list. */
function useFilters(key: string, defaults: Partial<Filters>) {
  const storeKey = `stock-flow-report-${key}`;
  const [filters, setFilters] = useState<Filters>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('status');
    let stored: Partial<Filters> = {};
    try { stored = JSON.parse(sessionStorage.getItem(storeKey) || '{}'); } catch { stored = {}; }
    const next = { ...BLANK, ...defaults, ...stored };
    if (fromUrl) next.status = fromUrl;
    return next;
  });
  useEffect(() => {
    try { sessionStorage.setItem(storeKey, JSON.stringify(filters)); } catch { /* storage full */ }
  }, [filters, storeKey]);
  const set = (patch: Partial<Filters>) => setFilters(prev => ({ ...prev, ...patch }));
  const reset = () => setFilters({ ...BLANK, ...defaults });
  return { f: filters, set, reset };
}

const matches = (text: string, q: string) => !q.trim() || text.toLowerCase().includes(q.trim().toLowerCase());
const inRange = (date: string, f: Filters) => (!f.from || (date && date >= f.from)) && (!f.to || (date && date <= f.to));
const uniq = (values: Array<string | null | undefined>) => [...new Set(values.map(v => (v || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- callers pass typed rows; JSX props lose the inferred row type
function total(rows: readonly any[], pick: (row: any) => number) {
  return round2(rows.reduce((acc, row) => acc + (Number(pick(row)) || 0), 0));
}

const FilterPanel: React.FC<{
  f: Filters;
  set: (patch: Partial<Filters>) => void;
  reset: () => void;
  placeholder: string;
  statuses: Array<{ key: string; label: string; count?: number }>;
  suppliers?: string[];
  party?: { label: string; options: string[] };
  dateLabel?: string;
}> = ({ f, set, reset, placeholder, statuses, suppliers, party, dateLabel = 'Date' }) => {
  const [more, setMore] = useState(Boolean(f.supplier || f.party || f.from || f.to));
  const active = [f.supplier, f.party, f.from, f.to].filter(Boolean).length;
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className={`${inputClass} pl-9`} placeholder={placeholder} value={f.q} onChange={event => set({ q: event.target.value })} />
        </div>
        <button
          type="button"
          onClick={() => setMore(value => !value)}
          className={`flex shrink-0 items-center gap-1 rounded-xl border px-3 text-xs font-black ${active ? 'border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-200 bg-white text-slate-700'}`}
        >
          <SlidersHorizontal className="h-4 w-4" /> {active ? active : 'Filter'}
        </button>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {statuses.map(item => (
          <button
            key={item.key}
            type="button"
            onClick={() => set({ status: item.key })}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-black ${f.status === item.key ? 'bg-teal-700 text-white' : 'bg-white text-slate-700 shadow-sm'}`}
          >
            {item.label}{item.count !== undefined ? ` · ${item.count}` : ''}
          </button>
        ))}
      </div>
      {more && (
        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-white p-3 shadow-sm md:grid-cols-4">
          {suppliers && (
            <Field label="Supplier">
              <select className={inputClass} value={f.supplier} onChange={event => set({ supplier: event.target.value })}>
                <option value="">All suppliers</option>
                {suppliers.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </Field>
          )}
          {party && (
            <Field label={party.label}>
              <select className={inputClass} value={f.party} onChange={event => set({ party: event.target.value })}>
                <option value="">All</option>
                {party.options.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </Field>
          )}
          <Field label={`${dateLabel} from`}>
            <input type="date" className={inputClass} value={f.from} onChange={event => set({ from: event.target.value })} />
          </Field>
          <Field label={`${dateLabel} to`}>
            <input type="date" className={inputClass} value={f.to} onChange={event => set({ to: event.target.value })} />
          </Field>
          <button type="button" onClick={reset} className="col-span-2 rounded-xl border border-slate-200 py-2 text-xs font-black text-slate-600 md:col-span-4">
            Clear all filters
          </button>
        </div>
      )}
    </div>
  );
};

const Tiles: React.FC<{ items: Array<{ label: string; value: string; tone?: 'amber' | 'teal' | 'rose' }> }> = ({ items }) => (
  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
    {items.map(item => (
      <div key={item.label} className="rounded-2xl bg-white p-3 shadow-sm">
        <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">{item.label}</p>
        <p className={`text-lg font-black tabular-nums ${item.tone === 'amber' ? 'text-amber-700' : item.tone === 'rose' ? 'text-rose-700' : item.tone === 'teal' ? 'text-teal-800' : 'text-slate-900'}`}>
          {item.value}
        </p>
      </div>
    ))}
  </div>
);

/** A small summary table (by supplier, khatawala, stitcher…). Tapping a row filters the report to it. */
const GroupTable: React.FC<{
  title: string;
  columns: string[];
  rows: Array<{ key: string; cells: React.ReactNode[] }>;
  onPick?: (key: string) => void;
  picked?: string;
}> = ({ title, columns, rows, onPick, picked }) => {
  if (!rows.length) return null;
  return (
    <Card title={title}>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <thead>
            <tr className="text-[10px] font-black uppercase tracking-wide text-slate-500">
              {columns.map((column, index) => (
                <th key={column} className={`px-1 pb-1.5 ${index ? 'text-right' : 'text-left'}`}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr
                key={row.key}
                onClick={() => onPick?.(picked === row.key ? '' : row.key)}
                className={`border-t border-slate-100 ${onPick ? 'cursor-pointer active:bg-teal-50' : ''} ${picked === row.key ? 'bg-teal-50' : ''}`}
              >
                {row.cells.map((cell, index) => (
                  <td key={index} className={`px-1 py-1.5 tabular-nums ${index ? 'text-right font-bold' : 'font-black text-slate-800'}`}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {onPick && <p className="mt-1.5 text-[11px] font-semibold text-slate-400">Tap a row to show only that one.</p>}
    </Card>
  );
};

const RowCard: React.FC<{
  thumb?: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  chips?: React.ReactNode;
  onOpen?: () => void;
  children?: React.ReactNode;
  actions?: Array<{ label: string; onClick: () => void }>;
}> = ({ thumb, title, subtitle, chips, onOpen, children, actions }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
    <button type="button" onClick={onOpen} className="flex w-full items-start gap-3 text-left">
      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-100">
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-black text-slate-900">{title}</p>
        {subtitle && <p className="truncate text-xs font-semibold text-slate-500">{subtitle}</p>}
        {chips && <div className="mt-1 flex flex-wrap gap-1">{chips}</div>}
      </div>
      {onOpen && <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-slate-400" />}
    </button>
    {children && <div className="mt-2">{children}</div>}
    {actions && actions.length > 0 && (
      <div className="mt-2 flex flex-wrap gap-2">
        {actions.map(action => (
          <button
            key={action.label}
            type="button"
            onClick={action.onClick}
            className="rounded-xl border-2 border-teal-700 px-3 py-1.5 text-xs font-black text-teal-800"
          >
            {action.label}
          </button>
        ))}
      </div>
    )}
  </div>
);

const Loading: React.FC<{ error: string }> = ({ error }) => (
  error ? <Notice error={error} /> : <Loader2 className="mx-auto my-12 h-7 w-7 animate-spin text-teal-700" />
);

const Empty: React.FC<{ text: string }> = ({ text }) => (
  <p className="rounded-2xl bg-white py-10 text-center text-sm font-semibold text-slate-500">{text}</p>
);

function useReport<T>(key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    stockFlowApi.report<T>(key).then(setData).catch(err => setError(err.message || 'Could not load the report.'));
  };
  useEffect(load, [key]);
  return { data, error, reload: load };
}

const days = (n: number) => (n ? `${n} day${n === 1 ? '' : 's'}` : 'today');

// ---------- entry ----------

export const FlowReports: React.FC<{ reportKey: string | null }> = ({ reportKey }) => {
  const reports = flowReports();
  const report = reports.find(item => item.key === reportKey);
  const outside = Boolean(reportKey) && !report && REPORTS.some(item => item.key === reportKey);
  return (
    <>
      {outside && (
        <Card>
          <p className="text-sm font-semibold text-slate-600">
            This report is not part of the {piece()} flow.{' '}
            <a href={`${flowBase()}/reports`} className="font-black text-teal-700 underline">Open the {piece()} reports</a>
          </p>
        </Card>
      )}
      {report ? (
        <div className="flex items-center justify-between gap-2">
          <a href={`${flowBase()}/reports`} className="text-xs font-black text-teal-700 underline">← All reports</a>
          <div className="flex gap-1.5 overflow-x-auto">
            {reports.map(item => (
              <a
                key={item.key}
                href={`${flowBase()}/reports/${item.key}`}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-black ${item.key === report.key ? 'bg-amber-600 text-white' : 'bg-white text-slate-600 shadow-sm'}`}
              >
                {item.no}
              </a>
            ))}
          </div>
        </div>
      ) : null}
      {!report && !outside && <ReportsHub />}
      {report?.key === 'fabric-receipt' && <FabricReceiptReport />}
      {report?.key === 'dyeing' && <DyeingReport />}
      {report?.key === 'job-work' && <JobWorkReport />}
      {report?.key === 'stitching' && <StitchingReport />}
      {report?.key === 'photo' && <PhotoReport />}
      {report?.key === 'packing' && <PackingReport />}
      {report?.key === 'bottom' && <BottomReport />}
    </>
  );
};

export const reportTitle = (key: string | null) => {
  const report = flowReports().find(item => item.key === key);
  return report ? `Report ${report.no}. ${report.title}` : `${Pieces().replace(/s$/, '')} Stock Reports`;
};

// ---------- overview ----------

interface OverviewStage {
  key: string;
  label: string;
  report: ReportKey;
  filter?: string;
  pcs: number;
  count: number;
  unit: string;
  value?: number;
}

interface Overview {
  stages: OverviewStage[];
  bottomPending: number;
  readyStockPcs: number;
  readyStockValue: number;
}

const ReportsHub: React.FC = () => {
  const { data, error } = useReport<Overview>('overview');
  return (
    <>
      <div className="rounded-2xl bg-gradient-to-br from-amber-600 to-amber-800 p-4 text-white shadow">
        <p className="flex items-center gap-2 text-lg font-black"><BarChart3 className="h-5 w-5" /> Where the stock is now</p>
        <p className="mt-1 text-sm font-semibold text-amber-100">Every stage of the {piece()} flow, up to packed {piece()}s. Tap a stage to open its report.</p>
      </div>
      {!data && <Loading error={error} />}
      {data && (
        <Card title="Stock by stage">
          <div className="divide-y divide-slate-100">
            {data.stages.map((stage, index) => (
              <a
                key={stage.key}
                href={`${flowBase()}/reports/${stage.report}${stage.filter ? `?status=${stage.filter}` : ''}`}
                className="flex items-center gap-3 py-2.5 active:bg-teal-50"
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black ${stage.pcs > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-400'}`}>
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black text-slate-900">{stage.label}</p>
                  <p className="text-[11px] font-semibold text-slate-500">
                    {stage.count} {stage.unit}{stage.value ? ` · ${flowMoney(stage.value)}` : ''}
                  </p>
                </div>
                <span className={`shrink-0 text-base font-black tabular-nums ${stage.pcs > 0 ? 'text-slate-900' : 'text-slate-300'}`}>{flowQty(stage.pcs)} pcs</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              </a>
            ))}
          </div>
          {data.bottomPending > 0 && (
            <a href={`${flowBase()}/reports/bottom`} className="mt-2 block rounded-xl bg-rose-50 px-3 py-2 text-xs font-black text-rose-700">
              {data.bottomPending} challan / design{data.bottomPending === 1 ? '' : 's'} with bottom cost pending →
            </a>
          )}
          <p className="mt-2 text-[11px] font-semibold text-slate-500">
            Finished designs ({isSuitKind(currentFlowKind()) ? 'stitching receipt' : 'job work receipt'} onwards): {flowQty(data.readyStockPcs)} pcs worth {flowMoney(data.readyStockValue)}.
          </p>
        </Card>
      )}
      <div className="space-y-2.5">
        {flowReports().map(item => {
          const Icon = item.icon;
          return (
            <a
              key={item.key}
              href={`${flowBase()}/reports/${item.key}`}
              className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm active:bg-amber-50"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-700"><Icon className="h-5 w-5" /></div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-black uppercase tracking-wide text-amber-600">Report {item.no}</p>
                <p className="text-base font-black text-slate-900">{item.title}</p>
                <p className="text-xs font-semibold text-slate-500">{item.description}</p>
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
            </a>
          );
        })}
      </div>
    </>
  );
};

// ---------- 1. fabric receipt ----------

interface FabricRow {
  id: string;
  challanNo: string;
  purchaseDate: string;
  supplierName: string;
  brokerName: string;
  quality: string;
  challanAmount: number;
  orderedPcs: number;
  receivedPcs: number;
  pendingPcs: number;
  suitPendingPcs: number;
  pendingValue: number;
  lines: Array<{ id: string; section: string; part: string; pcs: number; cut: number; receivedPcs: number; pendingPcs: number }>;
  receipts: Array<{ id: string; receiptNo: number; receiptDate: string; suitPcs: number }>;
  lastReceiptDate: string;
  status: 'pending' | 'partial' | 'complete';
  days: number;
  noBottom: boolean;
  thumb?: string;
}

const STATUS_TONE: Record<string, 'amber' | 'sky' | 'emerald' | 'rose' | 'teal'> = {
  pending: 'rose',
  partial: 'amber',
  complete: 'emerald',
  received: 'emerald',
  done: 'emerald',
  awaiting: 'sky',
  added: 'emerald'
};

const FabricReceiptReport: React.FC = () => {
  const { data, error } = useReport<{ rows: FabricRow[] }>('fabric-receipt');
  const { f, set, reset } = useFilters('fabric', { status: 'open' });
  const rows = data?.rows || [];
  const base = rows.filter(row => matches(`${row.challanNo} ${row.supplierName} ${row.quality} ${row.brokerName}`, f.q)
    && (!f.supplier || row.supplierName === f.supplier)
    && (!f.party || row.quality === f.party)
    && inRange(row.purchaseDate, f));
  const byStatus = (status: string) => base.filter(row => status === 'all' || (status === 'open' ? row.status !== 'complete' : row.status === status));
  const shown = byStatus(f.status || 'open');
  const suppliers = useMemo(() => {
    const map = new Map<string, { challans: number; pending: number; value: number; oldest: number }>();
    for (const row of byStatus('open')) {
      const item = map.get(row.supplierName) || { challans: 0, pending: 0, value: 0, oldest: 0 };
      item.challans += 1;
      item.pending += row.suitPendingPcs;
      item.value += row.pendingValue;
      item.oldest = Math.max(item.oldest, row.days);
      map.set(row.supplierName, item);
    }
    return [...map.entries()].sort((a, b) => b[1].pending - a[1].pending);
  }, [base]);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <FilterPanel
        f={f}
        set={set}
        reset={reset}
        placeholder="Challan, supplier, quality, broker"
        statuses={[
          { key: 'open', label: 'Pending', count: byStatus('open').length },
          { key: 'pending', label: 'Nothing received', count: byStatus('pending').length },
          { key: 'partial', label: 'Part received', count: byStatus('partial').length },
          { key: 'complete', label: 'Fully received', count: byStatus('complete').length },
          { key: 'all', label: 'All', count: base.length }
        ]}
        suppliers={uniq(rows.map(row => row.supplierName))}
        party={{ label: 'Quality', options: uniq(rows.map(row => row.quality)) }}
        dateLabel="Challan date"
      />
      <Tiles items={[
        { label: 'Challans', value: String(shown.length) },
        { label: 'Ordered pcs (all parts)', value: flowQty(total(shown, row => row.orderedPcs)) },
        { label: 'Received pcs', value: flowQty(total(shown, row => row.receivedPcs)), tone: 'teal' },
        { label: 'Pending pcs', value: flowQty(total(shown, row => row.pendingPcs)), tone: 'amber' },
        { label: `${Pieces()} pending`, value: flowQty(total(shown, row => row.suitPendingPcs)), tone: 'amber' },
        { label: 'Pending value', value: flowMoney(total(shown, row => row.pendingValue)), tone: 'rose' },
        { label: 'Challan amount', value: flowMoney(total(shown, row => row.challanAmount)) },
        { label: 'No bottom cut', value: String(shown.filter(row => row.noBottom).length) }
      ]} />
      <GroupTable
        title="Pending by supplier"
        columns={['Supplier', 'Challans', `${Pieces()} pending`, 'Value', 'Oldest']}
        rows={suppliers.map(([name, item]) => ({
          key: name,
          cells: [name, item.challans, flowQty(item.pending), flowMoney(item.value), days(item.oldest)]
        }))}
        picked={f.supplier}
        onPick={key => set({ supplier: key })}
      />
      {!shown.length && <Empty text="No challan in this list." />}
      <div className="space-y-2">
        {shown.map(row => (
          <RowCard
            key={row.id}
            thumb={row.thumb}
            title={`Challan ${row.challanNo} · ${row.supplierName}`}
            subtitle={`${flowDate(row.purchaseDate)} · ${days(row.days)} old${row.quality ? ` · ${row.quality}` : ''}${row.brokerName ? ` · ${row.brokerName}` : ''}`}
            chips={<>
              <Chip tone={STATUS_TONE[row.status]}>{row.status === 'pending' ? 'Nothing received' : row.status === 'partial' ? 'Part received' : 'Fully received'}</Chip>
              <Chip>{flowMoney(row.challanAmount)}</Chip>
              {row.pendingValue > 0 && <Chip tone="amber">Pending {flowMoney(row.pendingValue)}</Chip>}
              {row.noBottom && <Chip tone="rose">No bottom cut</Chip>}
            </>}
            onOpen={() => open(`/purchase?edit=${row.id}`)}
            actions={row.status !== 'complete' ? [{ label: 'Receive fabric', onClick: () => open(`/receipt?new=1&purchase=${row.id}`) }] : []}
          >
            <div className="overflow-x-auto rounded-xl bg-slate-50 px-2 py-1">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] font-black uppercase text-slate-500">
                    <th className="py-1 text-left">Part</th><th className="text-right">Cut</th><th className="text-right">Ordered</th><th className="text-right">Recd</th><th className="text-right">Pending</th>
                  </tr>
                </thead>
                <tbody>
                  {row.lines.map(line => (
                    <tr key={line.id} className="border-t border-slate-200/70">
                      <td className="py-1 font-bold text-slate-700">{line.part}</td>
                      <td className="text-right tabular-nums">{numText(line.cut)}</td>
                      <td className="text-right tabular-nums">{flowQty(line.pcs)}</td>
                      <td className="text-right tabular-nums">{flowQty(line.receivedPcs)}</td>
                      <td className={`text-right font-black tabular-nums ${line.pendingPcs > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{flowQty(line.pendingPcs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {row.receipts.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {row.receipts.map(receipt => (
                  <button key={receipt.id} type="button" onClick={() => open(`/receipt?edit=${receipt.id}`)} className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-black text-teal-800">
                    Receipt {receipt.receiptNo} · {flowDate(receipt.receiptDate)} · {flowQty(receipt.suitPcs)} {piece()}s
                  </button>
                ))}
              </div>
            )}
          </RowCard>
        ))}
      </div>
    </>
  );
};

// ---------- 2. dupatta dyeing ----------

interface DyeingRow {
  id: string;
  challanNo: string;
  purchaseDate: string;
  supplierName: string;
  quality: string;
  orderedPcs: number;
  receivedPcs: number;
  notReceivedPcs: number;
  dyedPcs: number;
  pendingPcs: number;
  dyers: string[];
  dyeingCharge: number;
  oldestPendingDays: number;
  status: 'pending' | 'awaiting' | 'done';
  thumb?: string;
  receipts: Array<{
    id: string;
    receiptNo: number;
    receiptDate: string;
    receivedPcs: number;
    dyedPcs: number;
    pendingPcs: number;
    days: number;
    dyeings: Array<{ id: string; dyeingNo: number; dyeingDate: string; dyerName: string; dyedPcs: number; totalCharge: number; perDupattaCharge: number }>;
  }>;
}

const DyeingReport: React.FC = () => {
  const { data, error } = useReport<{ rows: DyeingRow[] }>('dyeing');
  const { f, set, reset } = useFilters('dyeing', { status: 'pending' });
  const rows = data?.rows || [];
  const base = rows.filter(row => matches(`${row.challanNo} ${row.supplierName} ${row.quality} ${row.dyers.join(' ')}`, f.q)
    && (!f.supplier || row.supplierName === f.supplier)
    && (!f.party || row.dyers.includes(f.party))
    && inRange(row.purchaseDate, f));
  const byStatus = (status: string) => base.filter(row => status === 'all' || row.status === status);
  const shown = byStatus(f.status || 'pending');
  const dyers = useMemo(() => {
    const map = new Map<string, { lots: number; pcs: number; charge: number }>();
    for (const row of base) {
      for (const receipt of row.receipts) {
        for (const dyeing of receipt.dyeings) {
          const name = dyeing.dyerName || 'No dyer name';
          const item = map.get(name) || { lots: 0, pcs: 0, charge: 0 };
          item.lots += 1;
          item.pcs += dyeing.dyedPcs;
          item.charge += dyeing.totalCharge;
          map.set(name, item);
        }
      }
    }
    return [...map.entries()].sort((a, b) => b[1].pcs - a[1].pcs);
  }, [base]);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <FilterPanel
        f={f}
        set={set}
        reset={reset}
        placeholder="Challan, supplier, dyer"
        statuses={[
          { key: 'pending', label: 'To send for dyeing', count: byStatus('pending').length },
          { key: 'awaiting', label: 'Dupatta not received', count: byStatus('awaiting').length },
          { key: 'done', label: 'All dyed', count: byStatus('done').length },
          { key: 'all', label: 'All', count: base.length }
        ]}
        suppliers={uniq(rows.map(row => row.supplierName))}
        party={{ label: 'Dyer', options: uniq(rows.flatMap(row => row.dyers)) }}
        dateLabel="Challan date"
      />
      <Tiles items={[
        { label: 'Challans', value: String(shown.length) },
        { label: 'Dupatta ordered', value: flowQty(total(shown, row => row.orderedPcs)) },
        { label: 'Dupatta received', value: flowQty(total(shown, row => row.receivedPcs)) },
        { label: 'Dyed', value: flowQty(total(shown, row => row.dyedPcs)), tone: 'teal' },
        { label: 'To send for dyeing', value: flowQty(total(shown, row => row.pendingPcs)), tone: 'amber' },
        { label: 'Not received yet', value: flowQty(total(shown, row => row.notReceivedPcs)), tone: 'rose' },
        { label: 'Dyeing charge', value: flowMoney(total(shown, row => row.dyeingCharge)) }
      ]} />
      <GroupTable
        title="By dyer"
        columns={['Dyer', 'Lots', 'Pcs dyed', 'Charge']}
        rows={dyers.map(([name, item]) => ({ key: name, cells: [name, item.lots, flowQty(item.pcs), flowMoney(item.charge)] }))}
        picked={f.party}
        onPick={key => set({ party: key, status: key ? 'all' : f.status })}
      />
      {!shown.length && <Empty text="No challan in this list." />}
      <div className="space-y-2">
        {shown.map(row => (
          <RowCard
            key={row.id}
            thumb={row.thumb}
            title={`Challan ${row.challanNo} · ${row.supplierName}`}
            subtitle={`${flowDate(row.purchaseDate)}${row.quality ? ` · ${row.quality}` : ''}${row.dyers.length ? ` · ${row.dyers.join(', ')}` : ''}`}
            chips={<>
              <Chip>Ordered {flowQty(row.orderedPcs)}</Chip>
              <Chip>Recd {flowQty(row.receivedPcs)}</Chip>
              <Chip tone="teal">Dyed {flowQty(row.dyedPcs)}</Chip>
              {row.pendingPcs > 0 && <Chip tone="amber">To dye {flowQty(row.pendingPcs)} · {days(row.oldestPendingDays)}</Chip>}
              {row.notReceivedPcs > 0 && <Chip tone="rose">Not recd {flowQty(row.notReceivedPcs)}</Chip>}
            </>}
            onOpen={() => open(`/purchase?edit=${row.id}`)}
          >
            <div className="space-y-1.5">
              {row.receipts.map(receipt => (
                <div key={receipt.id} className="rounded-xl bg-slate-50 p-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" onClick={() => open(`/receipt?edit=${receipt.id}`)} className="text-left font-black text-slate-800 underline decoration-slate-300">
                      Receipt {receipt.receiptNo} · {flowDate(receipt.receiptDate)}
                    </button>
                    <span className="font-bold tabular-nums text-slate-600">
                      {flowQty(receipt.receivedPcs)} recd · {flowQty(receipt.dyedPcs)} dyed · <b className={receipt.pendingPcs ? 'text-amber-700' : 'text-emerald-700'}>{flowQty(receipt.pendingPcs)} pending</b>
                    </span>
                  </div>
                  {receipt.dyeings.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {receipt.dyeings.map(dyeing => (
                        <button key={dyeing.id} type="button" onClick={() => open(`/dyeing?edit=${dyeing.id}`)} className="rounded-full bg-white px-2 py-0.5 text-[11px] font-black text-teal-800">
                          Dyeing {dyeing.dyeingNo} · {dyeing.dyerName || 'dyer'} · {flowQty(dyeing.dyedPcs)} pcs · {flowMoney(dyeing.perDupattaCharge)}/pc
                        </button>
                      ))}
                    </div>
                  )}
                  {receipt.pendingPcs > 0 && (
                    <button type="button" onClick={() => open(`/dyeing?new=1&receipt=${receipt.id}`)} className="mt-1.5 rounded-lg border-2 border-teal-700 px-2 py-1 text-[11px] font-black text-teal-800">
                      Send {flowQty(receipt.pendingPcs)} for dyeing
                    </button>
                  )}
                </div>
              ))}
              {!row.receipts.length && <p className="text-xs font-bold text-slate-500">No dupatta received on this challan yet.</p>}
            </div>
          </RowCard>
        ))}
      </div>
    </>
  );
};

// ---------- 3. job work ----------

interface ProgramRow {
  key: string;
  jobWorkId: string;
  jobNo: number;
  jobDate: string;
  purchaseId: string | null;
  challanNo: string;
  supplierName: string;
  quality: string;
  receiptNo: number;
  dyeingNo: number | null;
  carriedCost: number;
  days: number;
  programId: string;
  khataName: string;
  designName: string;
  pcs: number;
  receivedPcs: number;
  pendingPcs: number;
  rate: number;
  costPerPc: number;
  programAmount: number;
  pendingValue: number;
  lastReceiptDate: string;
  receipts: Array<{ id: string; jobReceiptNo: number; receiptDate: string; pcs: number }>;
  status: 'pending' | 'partial' | 'received';
  thumb?: string;
}

interface NoProgramRow {
  key: string;
  jobWorkId: string;
  jobNo: number;
  jobDate: string;
  challanNo: string;
  supplierName: string;
  khataName: string;
  givenPcs: number;
  pcs: number;
  value: number;
  carriedCost: number;
  days: number;
  thumb?: string;
}

interface NotGivenRow {
  key: string;
  receiptId: string;
  receiptNo: number;
  receiptDate: string;
  challanNo: string;
  supplierName: string;
  quality: string;
  availablePcs: number;
  perPieceCost: number;
  value: number;
  dupattaPcs: number;
  dupattaDyedPcs: number;
  days: number;
  thumb?: string;
}

const SectionTabs: React.FC<{ value: string; onChange: (value: string) => void; items: Array<{ key: string; label: string; count?: number }> }> = ({ value, onChange, items }) => (
  <div className="grid gap-1 rounded-2xl bg-white p-1 shadow-sm" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
    {items.map(item => (
      <button
        key={item.key}
        type="button"
        onClick={() => onChange(item.key)}
        className={`rounded-xl px-1 py-2 text-xs font-black leading-tight ${value === item.key ? 'bg-amber-600 text-white' : 'text-slate-600'}`}
      >
        {item.label}{item.count !== undefined ? <span className="block text-[10px] opacity-80">{item.count}</span> : null}
      </button>
    ))}
  </div>
);

const JobWorkReport: React.FC = () => {
  const { data, error } = useReport<{ programs: ProgramRow[]; noProgram: NoProgramRow[]; notGiven: NotGivenRow[] }>('job-work');
  const initial = new URLSearchParams(window.location.search).get('status');
  const { f, set, reset } = useFilters('job-work', { status: 'open', view: 'programs' });
  useEffect(() => {
    if (initial === 'no-program') set({ view: 'no-program', status: 'open' });
    else if (initial === 'not-given') set({ view: 'not-given', status: 'open' });
    else if (initial === 'pending') set({ view: 'programs', status: 'open' });
  }, []);
  const [groupBy, setGroupBy] = useState<'khata' | 'design' | 'challan'>('khata');
  const programs = data?.programs || [];
  const noProgram = data?.noProgram || [];
  const notGiven = data?.notGiven || [];
  const keep = (row: { khataName?: string; supplierName: string; designName?: string; challanNo: string }, date: string, extra = '') =>
    matches(`${row.khataName || ''} ${row.designName || ''} ${row.challanNo} ${row.supplierName} ${extra}`, f.q)
    && (!f.supplier || row.supplierName === f.supplier)
    && (!f.party || row.khataName === f.party)
    && inRange(date, f);
  const progBase = programs.filter(row => keep(row, row.jobDate, `${row.jobNo}`));
  const progBy = (status: string) => progBase.filter(row => status === 'all' || (status === 'open' ? row.status !== 'received' : row.status === status));
  const progShown = progBy(f.status || 'open');
  const freeShown = noProgram.filter(row => keep(row, row.jobDate, `${row.jobNo}`));
  const notGivenShown = notGiven.filter(row => keep({ supplierName: row.supplierName, challanNo: row.challanNo }, row.receiptDate, `${row.receiptNo} ${row.quality}`) && !f.party);

  const khataSummary = useMemo(() => {
    const map = new Map<string, { given: number; received: number; pending: number; free: number; value: number; programs: number; oldest: number }>();
    const get = (name: string) => map.get(name) || { given: 0, received: 0, pending: 0, free: 0, value: 0, programs: 0, oldest: 0 };
    for (const row of progBase) {
      const item = get(row.khataName);
      item.given += row.pcs;
      item.received += row.receivedPcs;
      item.pending += row.pendingPcs;
      item.value += row.pendingValue;
      if (row.pendingPcs > 0) {
        item.programs += 1;
        item.oldest = Math.max(item.oldest, row.days);
      }
      map.set(row.khataName, item);
    }
    for (const row of freeShown) {
      const item = get(row.khataName);
      item.free += row.pcs;
      item.value += row.value;
      map.set(row.khataName, item);
    }
    return [...map.entries()].sort((a, b) => (b[1].pending + b[1].free) - (a[1].pending + a[1].free));
  }, [progBase, freeShown]);

  const groups = useMemo(() => {
    const keyOf = (row: ProgramRow) => (groupBy === 'khata' ? row.khataName : groupBy === 'design' ? row.designName : `Challan ${row.challanNo} · ${row.supplierName}`);
    const map = new Map<string, ProgramRow[]>();
    for (const row of progShown) map.set(keyOf(row), [...(map.get(keyOf(row)) || []), row]);
    return [...map.entries()];
  }, [progShown, groupBy]);

  if (!data) return <Loading error={error} />;
  const view = f.view || 'programs';
  return (
    <>
      <SectionTabs
        value={view}
        onChange={value => set({ view: value })}
        items={[
          { key: 'programs', label: 'Programs', count: progBy('open').length },
          { key: 'no-program', label: 'No program', count: freeShown.length },
          { key: 'not-given', label: 'Not given', count: notGivenShown.length }
        ]}
      />
      <FilterPanel
        f={f}
        set={set}
        reset={reset}
        placeholder="Khatawala, design, challan, job no"
        statuses={view === 'programs' ? [
          { key: 'open', label: 'Pending', count: progBy('open').length },
          { key: 'pending', label: 'Nothing back', count: progBy('pending').length },
          { key: 'partial', label: 'Part back', count: progBy('partial').length },
          { key: 'received', label: 'Fully back', count: progBy('received').length },
          { key: 'all', label: 'All', count: progBase.length }
        ] : []}
        suppliers={uniq([...programs.map(row => row.supplierName), ...notGiven.map(row => row.supplierName)])}
        party={{ label: 'Khatawala', options: uniq([...programs.map(row => row.khataName), ...noProgram.map(row => row.khataName)]) }}
        dateLabel={view === 'not-given' ? 'Receipt date' : 'Job date'}
      />
      <Tiles items={[
        { label: 'Given to khatawalas', value: `${flowQty(total(progBase, row => row.pcs) + total(freeShown, row => row.pcs))} pcs` },
        { label: 'Received back', value: `${flowQty(total(progBase, row => row.receivedPcs))} pcs`, tone: 'teal' },
        { label: 'Program pending', value: `${flowQty(total(progBase, row => row.pendingPcs))} pcs`, tone: 'amber' },
        { label: 'No program yet', value: `${flowQty(total(freeShown, row => row.pcs))} pcs`, tone: 'rose' },
        { label: 'Not given yet', value: `${flowQty(total(notGivenShown, row => row.availablePcs))} pcs`, tone: 'rose' },
        { label: 'Value with khatawalas', value: flowMoney(total(progBase, row => row.pendingValue) + total(freeShown, row => row.value)) },
        { label: 'Program charges', value: flowMoney(total(progBase, row => row.programAmount)) },
        { label: 'Programs pending', value: String(progBase.filter(row => row.pendingPcs > 0).length) }
      ]} />
      <GroupTable
        title="Stock with each khatawala"
        columns={['Khatawala', 'Given', 'Back', 'Pending', 'No prog.', 'Value', 'Oldest']}
        rows={khataSummary.map(([name, item]) => ({
          key: name,
          cells: [name, flowQty(item.given + item.free), flowQty(item.received), flowQty(item.pending), flowQty(item.free), flowMoney(item.value), item.programs ? days(item.oldest) : '—']
        }))}
        picked={f.party}
        onPick={key => set({ party: key })}
      />

      {view === 'programs' && (
        <>
          <div className="flex items-center gap-1.5 text-xs font-black text-slate-500">
            Group by
            {(['khata', 'design', 'challan'] as const).map(key => (
              <button
                key={key}
                type="button"
                onClick={() => setGroupBy(key)}
                className={`rounded-full px-2.5 py-1 ${groupBy === key ? 'bg-slate-800 text-white' : 'bg-white text-slate-700 shadow-sm'}`}
              >
                {key === 'khata' ? 'Khatawala' : key === 'design' ? 'Design' : 'Challan'}
              </button>
            ))}
          </div>
          {!progShown.length && <Empty text="No program in this list." />}
          {groups.map(([name, list]) => (
            <div key={name} className="space-y-2">
              <div className="flex items-baseline justify-between px-1 pt-1">
                <p className="text-sm font-black text-slate-800">{name}</p>
                <p className="text-xs font-bold text-slate-500">
                  {list.length} · given {flowQty(total(list, row => row.pcs))} · pending <b className="text-amber-700">{flowQty(total(list, row => row.pendingPcs))}</b>
                </p>
              </div>
              {list.map(row => (
                <RowCard
                  key={row.key}
                  thumb={row.thumb}
                  title={`${row.designName} · ${row.khataName}`}
                  subtitle={`Job ${row.jobNo} · ${flowDate(row.jobDate)} · ${days(row.days)} · Ch ${row.challanNo} · ${row.supplierName}`}
                  chips={<>
                    <Chip>Given {flowQty(row.pcs)}</Chip>
                    <Chip tone="teal">Back {flowQty(row.receivedPcs)}</Chip>
                    {row.pendingPcs > 0 && <Chip tone="amber">Pending {flowQty(row.pendingPcs)}</Chip>}
                    <Chip>Rate {flowMoney(row.rate)}</Chip>
                    <Chip tone="sky">Cost {flowMoney(row.costPerPc)}/pc</Chip>
                  </>}
                  onOpen={() => open(`/job-work?edit=${row.jobWorkId}`)}
                  actions={row.pendingPcs > 0 ? [{ label: 'Receive back', onClick: () => open(`/job-receipt?new=1&job=${row.jobWorkId}`) }] : []}
                >
                  {row.receipts.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {row.receipts.map(receipt => (
                        <button key={receipt.id} type="button" onClick={() => open(`/job-receipt?edit=${receipt.id}`)} className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-black text-teal-800">
                          Back {receipt.jobReceiptNo} · {flowDate(receipt.receiptDate)} · {flowQty(receipt.pcs)} pcs
                        </button>
                      ))}
                    </div>
                  )}
                </RowCard>
              ))}
            </div>
          ))}
        </>
      )}

      {view === 'no-program' && (
        <div className="space-y-2">
          {!freeShown.length && <Empty text="Every pc given to a khatawala has a program." />}
          {freeShown.map(row => (
            <RowCard
              key={row.key}
              thumb={row.thumb}
              title={`${row.khataName} · ${flowQty(row.pcs)} pcs without program`}
              subtitle={`Job ${row.jobNo} · ${flowDate(row.jobDate)} · ${days(row.days)} · Ch ${row.challanNo} · ${row.supplierName}`}
              chips={<>
                <Chip>Given {flowQty(row.givenPcs)}</Chip>
                <Chip tone="rose">No program {flowQty(row.pcs)}</Chip>
                <Chip>{flowMoney(row.carriedCost)}/pc · {flowMoney(row.value)}</Chip>
              </>}
              onOpen={() => open(`/job-work?edit=${row.jobWorkId}`)}
              actions={[{ label: 'Add program', onClick: () => open(`/job-work?edit=${row.jobWorkId}`) }]}
            />
          ))}
        </div>
      )}

      {view === 'not-given' && (
        <div className="space-y-2">
          {f.party && <Notice error="Clear the khatawala filter: these pcs are not with any khatawala yet." />}
          {!notGivenShown.length && !f.party && <Empty text={`Every received ${piece()} is given to a khatawala.`} />}
          {notGivenShown.map(row => (
            <RowCard
              key={row.key}
              thumb={row.thumb}
              title={`Receipt ${row.receiptNo} · ${flowQty(row.availablePcs)} pcs not given`}
              subtitle={`${flowDate(row.receiptDate)} · ${days(row.days)} · Ch ${row.challanNo} · ${row.supplierName}${row.quality ? ` · ${row.quality}` : ''}`}
              chips={<>
                <Chip>{flowMoney(row.perPieceCost)}/pc · {flowMoney(row.value)}</Chip>
                {row.dupattaPcs > 0 && (
                  <Chip tone={row.dupattaDyedPcs >= row.dupattaPcs ? 'emerald' : 'amber'}>
                    Dupatta dyed {flowQty(row.dupattaDyedPcs)} / {flowQty(row.dupattaPcs)}
                  </Chip>
                )}
              </>}
              onOpen={() => open(`/receipt?edit=${row.receiptId}`)}
              actions={[{ label: 'Give to khatawala', onClick: () => open(`/job-work?new=1&receipt=${row.receiptId}`) }]}
            />
          ))}
        </div>
      )}
    </>
  );
};

// ---------- 4. stitching ----------

interface StitchLineRow {
  key: string;
  stitchingId: string;
  stitchNo: number;
  stitchDate: string;
  stitcherName: string;
  designName: string;
  khataName: string;
  challanNo: string;
  supplierName: string;
  pcs: number;
  receivedPcs: number;
  pendingPcs: number;
  stitchCost: number;
  rates: Record<string, number>;
  stitchAmount: number;
  costPerPc: number;
  pendingValue: number;
  lastReceiptDate: string;
  receipts: Array<{ id: string; stitchReceiptNo: number; receiptDate: string; pcs: number }>;
  status: 'pending' | 'partial' | 'received';
  days: number;
  thumb?: string;
}

interface DesignStockReportRow {
  key: string;
  jobReceiptId: string;
  jobReceiptNo: number;
  receiptDate: string;
  jobNo: number;
  designName: string;
  khataName: string;
  challanNo: string;
  supplierName: string;
  receivedPcs: number;
  availablePcs: number;
  costPerPc: number;
  value: number;
  days: number;
  thumb?: string;
}

const RATE_LABELS: Record<string, string> = {
  topStitch: 'Top stitch', topJharkan: 'Top jharkan', topMisc: 'Top misc',
  dupattaStitch: 'Dupatta stitch', dupattaJharkan: 'Dupatta jharkan', dupattaMisc: 'Dupatta misc',
  bottomStitch: 'Bottom stitch', bottomJharkan: 'Bottom jharkan', bottomMisc: 'Bottom misc'
};

const StitchingReport: React.FC = () => {
  const { data, error } = useReport<{ lines: StitchLineRow[]; stock: DesignStockReportRow[] }>('stitching');
  const initial = new URLSearchParams(window.location.search).get('status');
  const { f, set, reset } = useFilters('stitching', { status: 'open', view: 'lines' });
  useEffect(() => {
    if (initial === 'stock') set({ view: 'stock', status: 'open' });
    else if (initial === 'pending') set({ view: 'lines', status: 'open' });
  }, []);
  const [groupBy, setGroupBy] = useState<'stitcher' | 'design'>('stitcher');
  const lines = data?.lines || [];
  const stock = data?.stock || [];
  const lineBase = lines.filter(row => matches(`${row.stitcherName} ${row.designName} ${row.khataName} ${row.challanNo} ${row.supplierName} ${row.stitchNo}`, f.q)
    && (!f.supplier || row.supplierName === f.supplier)
    && (!f.party || row.stitcherName === f.party)
    && inRange(row.stitchDate, f));
  const lineBy = (status: string) => lineBase.filter(row => status === 'all' || (status === 'open' ? row.status !== 'received' : row.status === status));
  const shown = lineBy(f.status || 'open');
  const stockShown = stock.filter(row => matches(`${row.designName} ${row.khataName} ${row.challanNo} ${row.supplierName} ${row.jobReceiptNo}`, f.q)
    && (!f.supplier || row.supplierName === f.supplier)
    && inRange(row.receiptDate, f));
  const stitchers = useMemo(() => {
    const map = new Map<string, { designs: number; given: number; received: number; pending: number; amount: number; value: number; oldest: number }>();
    for (const row of lineBase) {
      const item = map.get(row.stitcherName) || { designs: 0, given: 0, received: 0, pending: 0, amount: 0, value: 0, oldest: 0 };
      item.given += row.pcs;
      item.received += row.receivedPcs;
      item.pending += row.pendingPcs;
      item.amount += row.stitchAmount;
      item.value += row.pendingValue;
      if (row.pendingPcs > 0) {
        item.designs += 1;
        item.oldest = Math.max(item.oldest, row.days);
      }
      map.set(row.stitcherName, item);
    }
    return [...map.entries()].sort((a, b) => b[1].pending - a[1].pending);
  }, [lineBase]);
  const groups = useMemo(() => {
    const map = new Map<string, StitchLineRow[]>();
    for (const row of shown) {
      const key = groupBy === 'stitcher' ? row.stitcherName : row.designName;
      map.set(key, [...(map.get(key) || []), row]);
    }
    return [...map.entries()];
  }, [shown, groupBy]);
  if (!data) return <Loading error={error} />;
  const view = f.view || 'lines';
  return (
    <>
      <SectionTabs
        value={view}
        onChange={value => set({ view: value })}
        items={[
          { key: 'lines', label: 'At stitching', count: lineBy('open').length },
          { key: 'stock', label: 'Not given yet', count: stockShown.length }
        ]}
      />
      <FilterPanel
        f={f}
        set={set}
        reset={reset}
        placeholder="Stitcher, design, khatawala, challan"
        statuses={view === 'lines' ? [
          { key: 'open', label: 'Pending', count: lineBy('open').length },
          { key: 'pending', label: 'Nothing back', count: lineBy('pending').length },
          { key: 'partial', label: 'Part back', count: lineBy('partial').length },
          { key: 'received', label: 'Fully back', count: lineBy('received').length },
          { key: 'all', label: 'All', count: lineBase.length }
        ] : []}
        suppliers={uniq([...lines.map(row => row.supplierName), ...stock.map(row => row.supplierName)])}
        party={view === 'lines' ? { label: 'Stitcher', options: uniq(lines.map(row => row.stitcherName)) } : undefined}
        dateLabel={view === 'stock' ? 'Received date' : 'Stitching date'}
      />
      <Tiles items={[
        { label: 'Given for stitching', value: `${flowQty(total(lineBase, row => row.pcs))} pcs` },
        { label: 'Received back', value: `${flowQty(total(lineBase, row => row.receivedPcs))} pcs`, tone: 'teal' },
        { label: 'Pending at stitchers', value: `${flowQty(total(lineBase, row => row.pendingPcs))} pcs`, tone: 'amber' },
        { label: 'Value at stitchers', value: flowMoney(total(lineBase, row => row.pendingValue)) },
        { label: 'Stitching charges', value: flowMoney(total(lineBase, row => row.stitchAmount)) },
        { label: 'Designs not given', value: `${flowQty(total(stockShown, row => row.availablePcs))} pcs`, tone: 'rose' },
        { label: 'Value not given', value: flowMoney(total(stockShown, row => row.value)) },
        { label: 'Designs pending', value: String(lineBase.filter(row => row.pendingPcs > 0).length) }
      ]} />
      {view === 'lines' && (
        <>
          <GroupTable
            title="Stock with each stitcher"
            columns={['Stitcher', 'Given', 'Back', 'Pending', 'Charges', 'Value', 'Oldest']}
            rows={stitchers.map(([name, item]) => ({
              key: name,
              cells: [name, flowQty(item.given), flowQty(item.received), flowQty(item.pending), flowMoney(item.amount), flowMoney(item.value), item.designs ? days(item.oldest) : '—']
            }))}
            picked={f.party}
            onPick={key => set({ party: key })}
          />
          <div className="flex items-center gap-1.5 text-xs font-black text-slate-500">
            Group by
            {(['stitcher', 'design'] as const).map(key => (
              <button key={key} type="button" onClick={() => setGroupBy(key)} className={`rounded-full px-2.5 py-1 ${groupBy === key ? 'bg-slate-800 text-white' : 'bg-white text-slate-700 shadow-sm'}`}>
                {key === 'stitcher' ? 'Stitcher' : 'Design'}
              </button>
            ))}
          </div>
          {!shown.length && <Empty text="No design in this list." />}
          {groups.map(([name, list]) => (
            <div key={name} className="space-y-2">
              <div className="flex items-baseline justify-between px-1 pt-1">
                <p className="text-sm font-black text-slate-800">{name}</p>
                <p className="text-xs font-bold text-slate-500">
                  given {flowQty(total(list, row => row.pcs))} · pending <b className="text-amber-700">{flowQty(total(list, row => row.pendingPcs))}</b>
                </p>
              </div>
              {list.map(row => (
                <RowCard
                  key={row.key}
                  thumb={row.thumb}
                  title={`${row.designName} · ${row.stitcherName}`}
                  subtitle={`Stitching ${row.stitchNo} · ${flowDate(row.stitchDate)} · ${days(row.days)} · ${row.khataName}${row.challanNo ? ` · Ch ${row.challanNo}` : ''}`}
                  chips={<>
                    <Chip>Given {flowQty(row.pcs)}</Chip>
                    <Chip tone="teal">Back {flowQty(row.receivedPcs)}</Chip>
                    {row.pendingPcs > 0 && <Chip tone="amber">Pending {flowQty(row.pendingPcs)}</Chip>}
                    <Chip>Stitch {flowMoney(row.stitchCost)}/pc</Chip>
                    <Chip tone="sky">Cost {flowMoney(row.costPerPc)}/pc</Chip>
                  </>}
                  onOpen={() => open(`/stitching?edit=${row.stitchingId}`)}
                  actions={row.pendingPcs > 0 ? [{ label: 'Receive ready', onClick: () => open('/stitch-receipt?new=1') }] : []}
                >
                  <p className="text-[11px] font-semibold text-slate-500">
                    {Object.entries(row.rates || {}).filter(([, value]) => Number(value) > 0).map(([key, value]) => `${RATE_LABELS[key] || key} ${flowMoney(Number(value))}`).join(' · ') || 'No stitching rate typed'}
                  </p>
                  {row.receipts.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {row.receipts.map(receipt => (
                        <button key={receipt.id} type="button" onClick={() => open(`/stitch-receipt?edit=${receipt.id}`)} className="rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-black text-teal-800">
                          Ready {receipt.stitchReceiptNo} · {flowDate(receipt.receiptDate)} · {flowQty(receipt.pcs)} pcs
                        </button>
                      ))}
                    </div>
                  )}
                </RowCard>
              ))}
            </div>
          ))}
        </>
      )}
      {view === 'stock' && (
        <div className="space-y-2">
          {!stockShown.length && <Empty text="Every design received from job work is given for stitching." />}
          {stockShown.map(row => (
            <RowCard
              key={row.key}
              thumb={row.thumb}
              title={`${row.designName} · ${flowQty(row.availablePcs)} pcs in stock`}
              subtitle={`Back ${row.jobReceiptNo} · ${flowDate(row.receiptDate)} · ${days(row.days)} · ${row.khataName} · Job ${row.jobNo}${row.challanNo ? ` · Ch ${row.challanNo}` : ''}`}
              chips={<>
                <Chip>Received {flowQty(row.receivedPcs)}</Chip>
                <Chip tone="sky">Cost {flowMoney(row.costPerPc)}/pc</Chip>
                <Chip>{flowMoney(row.value)}</Chip>
              </>}
              onOpen={() => open(`/job-receipt?edit=${row.jobReceiptId}`)}
              actions={[{ label: 'Give for stitching', onClick: () => open('/stitching?new=1') }]}
            />
          ))}
        </div>
      )}
    </>
  );
};

// ---------- 5. photograph ----------

const PhotoReport: React.FC = () => {
  const { data, error } = useReport<{ rows: ReadyUnit[] }>('photo');
  const { f, set, reset } = useFilters('photo', { status: 'open' });
  const rows = data?.rows || [];
  const base = rows.filter(unit => matches(`${unit.designName} ${unit.stitcherName} ${unit.photographerName} ${unit.challanNo} ${unit.supplierName} ${unit.sendNo || ''}`, f.q)
    && (!f.supplier || unit.supplierName === f.supplier)
    && (!f.party || unit.photographerName === f.party)
    && inRange(unit.sentDate || unit.readyDate, f));
  const byStatus = (status: string) => base.filter(unit => status === 'all'
    || (status === 'open' ? unit.status === 'ready' || unit.status === 'sent'
      : status === 'done' ? unit.status === 'photo-received' || unit.status === 'packed'
        : unit.status === status));
  const shown = byStatus(f.status || 'open');
  const photographers = useMemo(() => {
    const map = new Map<string, { at: number; atPcs: number; done: number; cost: number; oldest: number }>();
    for (const unit of base) {
      if (unit.status === 'ready') continue;
      const name = unit.photographerName || 'No name';
      const item = map.get(name) || { at: 0, atPcs: 0, done: 0, cost: 0, oldest: 0 };
      if (unit.status === 'sent') {
        item.at += 1;
        item.atPcs += unit.pcs;
        item.oldest = Math.max(item.oldest, unit.daysAtStage);
      } else {
        item.done += 1;
        item.cost += unit.photoCost;
      }
      map.set(name, item);
    }
    return [...map.entries()];
  }, [base]);
  if (!data) return <Loading error={error} />;
  const done = base.filter(unit => unit.photoReceiptId);
  const donePcs = total(done, unit => unit.pcs);
  return (
    <>
      <FilterPanel
        f={f}
        set={set}
        reset={reset}
        placeholder={isSuitKind(currentFlowKind()) ? 'Design, photographer, stitcher, lot' : 'Design, photographer, khatawala, lot'}
        statuses={[
          { key: 'open', label: 'Photo pending', count: byStatus('open').length },
          { key: 'ready', label: 'Not sent', count: byStatus('ready').length },
          { key: 'sent', label: 'At photographer', count: byStatus('sent').length },
          { key: 'done', label: 'Photo done', count: byStatus('done').length },
          { key: 'all', label: 'All', count: base.length }
        ]}
        suppliers={uniq(rows.map(unit => unit.supplierName))}
        party={{ label: 'Photographer', options: uniq(rows.map(unit => unit.photographerName)) }}
        dateLabel="Sent / ready date"
      />
      <Tiles items={[
        { label: 'Not sent for photo', value: `${byStatus('ready').length} · ${flowQty(total(byStatus('ready'), unit => unit.pcs))} pcs`, tone: 'amber' },
        { label: 'At photographer', value: `${byStatus('sent').length} · ${flowQty(total(byStatus('sent'), unit => unit.pcs))} pcs`, tone: 'amber' },
        { label: 'Photo done', value: `${done.length} · ${flowQty(donePcs)} pcs`, tone: 'teal' },
        { label: 'Photo cost', value: flowMoney(total(done, unit => unit.photoCost)) },
        { label: 'Avg photo per pc', value: flowMoney(donePcs ? total(done, unit => unit.photoCost) / donePcs : 0) },
        { label: 'Value waiting for photo', value: flowMoney(total(byStatus('open'), unit => unit.stockValue)) }
      ]} />
      <GroupTable
        title="By photographer"
        columns={['Photographer', 'At him', 'Pcs', 'Done', 'Photo cost', 'Oldest']}
        rows={photographers.map(([name, item]) => ({
          key: name,
          cells: [name, item.at, flowQty(item.atPcs), item.done, flowMoney(item.cost), item.at ? days(item.oldest) : '—']
        }))}
        picked={f.party}
        onPick={key => set({ party: key })}
      />
      {!shown.length && <Empty text="No design in this list." />}
      <div className="space-y-2">
        {shown.map(unit => (
          <UnitCard
            key={unit.key}
            unit={unit}
            onOpen={() => openUnit(unit)}
            extra={(
              <p className="mt-1 text-[11px] font-bold text-slate-500">
                {unit.status === 'ready'
                  ? `Ready ${days(unit.daysAtStage)} ago, not sent`
                  : `Lot ${unit.sendNo} · sent ${flowDate(unit.sentDate)}${unit.photographerName ? ` to ${unit.photographerName}` : ''}`}
                {unit.status === 'sent' ? ` · ${days(unit.daysAtStage)} waiting` : ''}
                {unit.photoReceiptNo ? ` · back ${flowDate(unit.photoDate)} · ${flowMoney(unit.photoCost)} (${flowMoney(unit.photoPerPc)}/pc)` : ''}
              </p>
            )}
          />
        ))}
      </div>
      {byStatus('ready').length > 0 && (
        <a href={`${flowBase()}/photo-send`} className="block rounded-2xl bg-teal-700 py-3.5 text-center text-sm font-black text-white shadow">
          Send designs for photo (step 8)
        </a>
      )}
    </>
  );
};
// ---------- 6. packing ----------

const PackingReport: React.FC = () => {
  const { data, error } = useReport<{ rows: ReadyUnit[] }>('packing');
  const { f, set, reset } = useFilters('packing', { status: 'photo-received' });
  const rows = (data?.rows || []).filter(unit => unit.photoReceiptId);
  const all = data?.rows || [];
  const base = rows.filter(unit => matches(`${unit.designName} ${unit.stitcherName} ${unit.challanNo} ${unit.supplierName} ${unit.packings.map(row => row.type).join(' ')}`, f.q)
    && (!f.supplier || unit.supplierName === f.supplier)
    && (!f.party || unit.packings.some(row => row.type === f.party))
    && inRange(unit.packingDate || unit.photoDate, f));
  const byStatus = (status: string) => base.filter(unit => status === 'all' || unit.status === status);
  const shown = byStatus(f.status || 'photo-received');
  const packed = byStatus('packed');
  const types = useMemo(() => {
    const map = new Map<string, { designs: number; pcs: number; cost: number }>();
    for (const unit of packed) {
      for (const row of unit.packings) {
        const item = map.get(row.type) || { designs: 0, pcs: 0, cost: 0 };
        item.designs += 1;
        item.pcs += unit.pcs;
        item.cost += row.cost * unit.pcs;
        map.set(row.type, item);
      }
    }
    return [...map.entries()].sort((a, b) => b[1].pcs - a[1].pcs);
  }, [packed]);
  if (!data) return <Loading error={error} />;
  const notYet = all.filter(unit => !unit.photoReceiptId);
  return (
    <>
      <FilterPanel
        f={f}
        set={set}
        reset={reset}
        placeholder={isSuitKind(currentFlowKind()) ? 'Design, packing type, stitcher, challan' : 'Design, packing type, khatawala, challan'}
        statuses={[
          { key: 'photo-received', label: 'To pack', count: byStatus('photo-received').length },
          { key: 'packed', label: 'Packed', count: packed.length },
          { key: 'all', label: 'All', count: base.length }
        ]}
        suppliers={uniq(rows.map(unit => unit.supplierName))}
        party={{ label: 'Packing type', options: uniq(rows.flatMap(unit => unit.packings.map(row => row.type))) }}
        dateLabel="Packing / photo date"
      />
      <Tiles items={[
        { label: 'To pack', value: `${byStatus('photo-received').length} · ${flowQty(total(byStatus('photo-received'), unit => unit.pcs))} pcs`, tone: 'amber' },
        { label: 'Packed (final stock)', value: `${packed.length} · ${flowQty(total(packed, unit => unit.pcs))} pcs`, tone: 'teal' },
        { label: 'Packing cost', value: flowMoney(total(packed, unit => unit.packingPerPc * unit.pcs)) },
        { label: 'Final stock value', value: flowMoney(total(packed, unit => unit.stockValue)), tone: 'teal' },
        { label: `Avg final cost / ${piece()}`, value: flowMoney(total(packed, unit => unit.pcs) ? total(packed, unit => unit.stockValue) / total(packed, unit => unit.pcs) : 0) },
        { label: 'Still before photo', value: `${notYet.length} · ${flowQty(total(notYet, unit => unit.pcs))} pcs` }
      ]} />
      <GroupTable
        title="By packing type"
        columns={['Type', 'Designs', 'Pcs', 'Cost']}
        rows={types.map(([name, item]) => ({ key: name, cells: [name, item.designs, flowQty(item.pcs), flowMoney(item.cost)] }))}
        picked={f.party}
        onPick={key => set({ party: key, status: key ? 'packed' : f.status })}
      />
      {!shown.length && <Empty text={rows.length ? 'No design in this list.' : 'No design has its photo back yet.'} />}
      <div className="space-y-2">
        {shown.map(unit => (
          <UnitCard
            key={unit.key}
            unit={unit}
            onOpen={() => openUnit(unit)}
            extra={(
              <p className="mt-1 text-[11px] font-bold text-slate-500">
                {unit.status === 'packed'
                  ? `Packing ${unit.packingNo} · ${flowDate(unit.packingDate)} · ${unit.packings.map(row => `${row.type} ${flowMoney(row.cost)}`).join(' + ')} · stock ${flowMoney(unit.stockValue)}`
                  : `Photo back ${flowDate(unit.photoDate)} · ${days(unit.daysAtStage)} waiting · ${flowMoney(unit.totalCost)}/pc before packing`}
              </p>
            )}
          />
        ))}
      </div>
      {byStatus('photo-received').length > 0 && (
        <a href={`${flowBase()}/packing?new=1`} className="block rounded-2xl bg-teal-700 py-3.5 text-center text-sm font-black text-white shadow">
          Pack designs (step 10)
        </a>
      )}
    </>
  );
};

// ---------- 7. pending bottom ----------

interface BottomRow {
  kind: 'challan' | 'design';
  key: string;
  purchaseId: string;
  challanNo: string;
  purchaseDate: string;
  supplierName: string;
  quality: string;
  suitPcs: number;
  fabricPerPc: number;
  days: number;
  designName: string;
  pcs: number;
  khatas?: string[];
  jobs?: Array<{ id: string; jobNo: number }>;
  bottomPerPc: number;
  status: 'pending' | 'added';
  thumb?: string;
}

const BottomReport: React.FC = () => {
  const { data, error, reload } = useReport<{ rows: BottomRow[] }>('bottom');
  const { f, set, reset } = useFilters('bottom', { status: 'pending' });
  const [editing, setEditing] = useState<BottomRow | null>(null);
  const rows = data?.rows || [];
  const base = rows.filter(row => matches(`${row.challanNo} ${row.supplierName} ${row.designName} ${row.quality} ${(row.khatas || []).join(' ')}`, f.q)
    && (!f.supplier || row.supplierName === f.supplier)
    && inRange(row.purchaseDate, f));
  const byStatus = (status: string) => base.filter(row => status === 'all' || row.status === status);
  const shown = byStatus(f.status || 'pending');
  if (!data) return <Loading error={error} />;
  const challans = base.filter(row => row.kind === 'challan');
  return (
    <>
      <p className="rounded-2xl bg-white p-3 text-xs font-semibold text-slate-600 shadow-sm">
        Challans saved in step 1 with no bottom cut. Until designs are made in job work (step 4) the challan is listed; then its designs are listed instead.
        Tap a design to type the cost of 1 pc of bottom. It is added to that design&apos;s cost from step 7 to the final packing cost.
      </p>
      <FilterPanel
        f={f}
        set={set}
        reset={reset}
        placeholder="Challan, design, supplier, khatawala"
        statuses={[
          { key: 'pending', label: 'Bottom pending', count: byStatus('pending').length },
          { key: 'added', label: 'Bottom added', count: byStatus('added').length },
          { key: 'all', label: 'All', count: base.length }
        ]}
        suppliers={uniq(rows.map(row => row.supplierName))}
        dateLabel="Challan date"
      />
      <Tiles items={[
        { label: 'Challans, no design yet', value: String(challans.length), tone: 'rose' },
        { label: 'Designs bottom pending', value: String(base.filter(row => row.kind === 'design' && row.status === 'pending').length), tone: 'amber' },
        { label: 'Designs bottom added', value: String(base.filter(row => row.status === 'added').length), tone: 'teal' },
        { label: 'Pcs bottom pending', value: flowQty(total(byStatus('pending'), row => row.pcs)) }
      ]} />
      {!shown.length && <Empty text={rows.length ? 'No row in this list.' : 'Every challan has a bottom cut.'} />}
      <div className="space-y-2">
        {shown.map(row => (row.kind === 'challan' ? (
          <RowCard
            key={row.key}
            thumb={row.thumb}
            title={`Challan ${row.challanNo} · ${row.supplierName}`}
            subtitle={`${flowDate(row.purchaseDate)} · ${days(row.days)}${row.quality ? ` · ${row.quality}` : ''}`}
            chips={<>
              <Chip tone="rose">Bottom pending</Chip>
              <Chip>{flowQty(row.suitPcs)} suits</Chip>
              <Chip>No design yet</Chip>
            </>}
            onOpen={() => open(`/purchase?edit=${row.purchaseId}`)}
          >
            <p className="text-[11px] font-bold text-slate-500">Designs of this challan show here once they are given to a khatawala with programs (step 4).</p>
          </RowCard>
        ) : (
          <RowCard
            key={row.key}
            thumb={row.thumb}
            title={row.designName}
            subtitle={`Challan ${row.challanNo} · ${row.supplierName} · ${flowDate(row.purchaseDate)}${row.khatas?.length ? ` · ${row.khatas.join(', ')}` : ''}`}
            chips={<>
              <Chip tone={STATUS_TONE[row.status]}>{row.status === 'added' ? `Bottom ${flowMoney(row.bottomPerPc)}/pc` : 'Bottom pending'}</Chip>
              <Chip>{flowQty(row.pcs)} pcs</Chip>
              {(row.jobs || []).map(job => <Chip key={job.id}>Job {job.jobNo}</Chip>)}
            </>}
            onOpen={() => setEditing(row)}
            actions={[{ label: row.status === 'added' ? 'Change bottom cost' : 'Add bottom cost', onClick: () => setEditing(row) }]}
          />
        )))}
      </div>
      {editing && (
        <BottomCostSheet
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </>
  );
};

const BottomCostSheet: React.FC<{ row: BottomRow; onClose: () => void; onSaved: () => void }> = ({ row, onClose, onSaved }) => {
  const [cost, setCost] = useState(numText(row.bottomPerPc));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (value: number) => {
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.saveBottomCost({ purchaseId: row.purchaseId, designName: row.designName, costPerPc: value });
      onSaved();
    } catch (err: any) {
      setError(err.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:items-center md:justify-center" onClick={onClose}>
      <div className="w-full space-y-3 rounded-t-3xl bg-white p-4 safe-area-bottom md:max-w-md md:rounded-3xl" onClick={event => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-base font-black text-slate-900">{row.designName}</p>
            <p className="text-xs font-semibold text-slate-500">Challan {row.challanNo} · {row.supplierName} · {flowQty(row.pcs)} pcs</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500"><X className="h-5 w-5" /></button>
        </div>
        <Notice error={error} />
        <Field label="Cost of 1 pc of bottom">
          <NumInput value={cost} onChange={setCost} placeholder="₹ per pc" />
        </Field>
        <p className="text-[11px] font-semibold text-slate-500">
          Added as &quot;Bottom (added later)&quot; to this design&apos;s cost per suit in the stitching receipt, photo and packing.
        </p>
        <div className="flex gap-2">
          {row.bottomPerPc > 0 && (
            <button type="button" disabled={saving} onClick={() => { void save(0); }} className="rounded-2xl border border-rose-200 px-4 py-3 text-sm font-black text-rose-700">
              Remove
            </button>
          )}
          <button
            type="button"
            disabled={saving || !toNum(cost)}
            onClick={() => { void save(toNum(cost)); }}
            className="flex-1 rounded-2xl bg-teal-700 py-3 text-base font-black text-white disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save bottom cost'}
          </button>
        </div>
      </div>
    </div>
  );
};