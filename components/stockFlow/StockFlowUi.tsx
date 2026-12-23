import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Camera, ChevronRight, ImagePlus, Loader2, Search, X } from 'lucide-react';
import { stockFlowApi } from '../../services/api';
import { prepareBillImage } from '../../utils/photoEntry';
import {
  CostRow,
  CostSummary,
  FlowKind,
  FlowPhoto,
  READY_STATUS_LABEL,
  ReadyStatus,
  ReadyUnit,
  currentFlowKind,
  flowDate,
  flowMoney,
  flowQty,
  pieceWord
} from '../../utils/stockFlowCost';
import { ErpSession } from '../../types';
import { ErpTopMenu } from '../ErpTopMenu';
import type { ChallanStep } from '../../utils/stockFlowChallan';
import { WhatsAppChallanButton } from './WhatsAppChallan';

export type FlowStep =
  | 'purchase'
  | 'receipt'
  | 'dyeing'
  | 'job-work'
  | 'job-receipt'
  | 'stitching'
  | 'stitch-receipt'
  | 'photo-send'
  | 'photo-receipt'
  | 'packing'
  | 'grey'
  | 'mill'
  | 'cutting';

type StepInfo = { key: FlowStep; no: number; title: string; short: string; description: string };

export const FLOW_STEPS: StepInfo[] = [
  {
    key: 'purchase',
    no: 1,
    title: 'Fabric Purchase',
    short: 'Purchase',
    description: 'Supplier challan with top, bottom and dupatta cut, rate, total and per piece cost.'
  },
  {
    key: 'receipt',
    no: 2,
    title: 'Fabric Receipt',
    short: 'Receipt',
    description: 'Import a purchase challan and track how much of it has arrived.'
  },
  {
    key: 'dyeing',
    no: 3,
    title: 'Dupatta Dyeing',
    short: 'Dyeing',
    description: 'Import a receipt, add the dyeing charge, and see the suit cost so far.'
  },
  {
    key: 'job-work',
    no: 4,
    title: 'Job Work (Khatawala)',
    short: 'Job work',
    description: 'Give pcs to khatawalas, split them into programs / designs, and cost each design.'
  },
  {
    key: 'job-receipt',
    no: 5,
    title: 'Job Work Receipt',
    short: 'Job receipt',
    description: 'Pcs of each design received back from the khatawala, and what is still pending.'
  },
  {
    key: 'stitching',
    no: 6,
    title: 'Stitching / Jharkan',
    short: 'Stitching',
    description: 'Give designs in stock for top, dupatta and bottom stitching, jharkan and misc.'
  },
  {
    key: 'stitch-receipt',
    no: 7,
    title: 'Stitching Receipt',
    short: 'Ready',
    description: 'Finished designs with the final photo, full suit cost, and export to the catalogue.'
  },
  {
    key: 'photo-send',
    no: 8,
    title: 'Sent for Photo',
    short: 'Photo sent',
    description: 'Every finished design, and which ones are sent to the photographer.'
  },
  {
    key: 'photo-receipt',
    no: 9,
    title: 'Photo Received',
    short: 'Photo recd',
    description: 'Photos back with the photo cost, split per pc, and the cost so far.'
  },
  {
    key: 'packing',
    no: 10,
    title: 'Packing',
    short: 'Packing',
    description: 'Packing type and cost per pc, and the final cost of one suit.'
  }
];

const MILL_STEPS: StepInfo[] = [
  {
    key: 'grey',
    no: 1,
    title: 'Grey Purchase',
    short: 'Grey',
    description: 'Weaver name, number of takas, total metres received and the total cost.'
  },
  {
    key: 'mill',
    no: 2,
    title: 'Mill Receipt',
    short: 'Mill',
    description: 'Import a grey purchase: metres sent and received, shortage, printing / dyeing per metre, and the cost so far.'
  },
  {
    key: 'cutting',
    no: 3,
    title: 'Cutting',
    short: 'Cutting',
    description: 'Import a mill receipt: cut per saree or total sarees, cutting charge, and the cost of one saree.'
  }
];

const SAREE_TEXT: Partial<Record<FlowStep, Partial<StepInfo>>> = {
  purchase: { title: 'Saree Purchase', description: 'Supplier challan with the saree cut, rate, total and per saree cost.' },
  receipt: { title: 'Saree Receipt', description: 'Import a saree purchase challan and track how much of it has arrived.' },
  'job-work': { description: 'Give sarees to khatawalas, split them into programs / designs, and cost each design.' },
  'job-receipt': { description: 'Sarees of each design received back. A saree has no stitching, so these are the finished designs.' },
  'photo-send': { description: 'Every finished saree design, and which ones are sent to the photographer.' },
  packing: { description: 'Packing type and cost per pc, and the final cost of one saree.' }
};

const SUIT_MILL_TEXT: Partial<Record<FlowStep, Partial<StepInfo>>> = {
  cutting: { description: 'Import a mill receipt: top, bottom and dupatta cut lines, the cutting charge, and the cost of one suit.' },
  dyeing: { description: 'Import a cutting, add the dyeing charge on its dupattas, and see the suit cost so far.' }
};

export const FLOW_KIND_LABEL: Record<FlowKind, string> = {
  suit: 'Suit · Resale',
  'suit-mill': 'Suit · Mill',
  'saree-resale': 'Saree · Resale',
  'saree-mill': 'Saree · Mill'
};

/**
 * Steps of one flow, numbered for that flow. A saree skips dupatta dyeing and stitching.
 * A mill flow starts with grey, mill and cutting in place of purchase and receipt.
 */
export function flowSteps(kind: FlowKind): StepInfo[] {
  if (kind === 'suit') return FLOW_STEPS;
  if (kind === 'suit-mill') {
    return [...MILL_STEPS, ...FLOW_STEPS.filter(item => item.key !== 'purchase' && item.key !== 'receipt')]
      .map((item, index) => ({ ...item, ...SUIT_MILL_TEXT[item.key], no: index + 1 }));
  }
  const later: FlowStep[] = ['job-work', 'job-receipt', 'photo-send', 'photo-receipt', 'packing'];
  const head = kind === 'saree-mill' ? MILL_STEPS : FLOW_STEPS.filter(item => item.key === 'purchase' || item.key === 'receipt');
  return [...head, ...FLOW_STEPS.filter(item => later.includes(item.key))]
    .map((item, index) => ({ ...item, ...SAREE_TEXT[item.key], no: index + 1 }));
}

/** Path of the stock flow on this screen: /stock-flow or /erp/stock-flow. */
export const flowBase = () => window.location.pathname.match(/^(.*?\/stock-flow)/)?.[1] || '/stock-flow';

export const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-base font-semibold text-slate-900 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-100 disabled:text-slate-500';
export const labelClass = 'mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500';

export const toNum = (value: string | number | null | undefined) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export const numText = (value: number | null | undefined) => {
  const n = Number(value) || 0;
  return n ? String(Math.round(n * 100) / 100) : '';
};

export const todayIso = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/** Search params of the current page, kept in step with back / forward. */
export function useFlowQuery() {
  const [search, setSearch] = useState(() => window.location.search);
  useEffect(() => {
    const onPop = () => setSearch(window.location.search);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const go = (next: Record<string, string>, replace = false) => {
    const query = new URLSearchParams(next).toString();
    const url = `${window.location.pathname}${query ? `?${query}` : ''}`;
    if (replace) window.history.replaceState(null, '', url);
    else window.history.pushState(null, '', url);
    setSearch(query ? `?${query}` : '');
    window.scrollTo(0, 0);
  };
  return { params, go };
}

export const FlowShell: React.FC<{
  base: string;
  step?: FlowStep | 'reports';
  kind: FlowKind;
  title: string;
  erpSession?: ErpSession | null;
  isErp: boolean;
  onBack: () => void;
  children: React.ReactNode;
}> = ({ base, step, kind, title, erpSession, isErp, onBack, children }) => (
  <div className="min-h-screen bg-slate-100 pb-28">
    {isErp ? (
      <ErpTopMenu title={title} onBackToCatalogue={onBack} erpSession={erpSession} showSessionActions />
    ) : (
      <header className="sticky top-0 z-30 border-b bg-white/95 backdrop-blur safe-area-top">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 py-2.5">
          <button
            type="button"
            onClick={() => { window.location.href = step ? base : '/'; }}
            className="touch-target flex items-center justify-center rounded-xl p-2 text-slate-700 active:bg-slate-100"
            aria-label="Back"
          >
            <ArrowLeft className="h-6 w-6" />
          </button>
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-teal-600">Entire Stock &amp; Cost Workflow</p>
            <h1 className="truncate text-lg font-black leading-tight text-slate-900">{title}</h1>
          </div>
        </div>
      </header>
    )}
    <nav className={`sticky z-20 border-b bg-white ${isErp ? 'top-0' : 'top-[57px]'}`}>
      <div className="mx-auto flex max-w-3xl gap-1.5 overflow-x-auto px-3 py-2">
        <a
          href={base}
          className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-black ${!step ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700'}`}
        >
          {FLOW_KIND_LABEL[kind]} · All steps
        </a>
        {flowSteps(kind).map(item => (
          <a
            key={item.key}
            href={`${base}/${item.key}`}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-black ${step === item.key ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700'}`}
          >
            {item.no}. {item.short}
          </a>
        ))}
        <a
          href={`${base}/reports`}
          className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-black ${step === 'reports' ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-800'}`}
        >
          Reports
        </a>
      </div>
    </nav>
    <main className="mx-auto max-w-3xl space-y-3 px-3 py-3">{children}</main>
  </div>
);

export const Card: React.FC<{ title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string }> = ({
  title,
  right,
  children,
  className = ''
}) => (
  <section className={`rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm ${className}`}>
    {(title || right) && (
      <div className="mb-3 flex items-center justify-between gap-2">
        {title && <h2 className="text-sm font-black uppercase tracking-wide text-slate-800">{title}</h2>}
        {right}
      </div>
    )}
    {children}
  </section>
);

export const Field: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className = '' }) => (
  <label className={`block ${className}`}>
    <span className={labelClass}>{label}</span>
    {children}
  </label>
);

export const NumInput: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}> = ({ value, onChange, placeholder, disabled, className = '' }) => (
  <input
    inputMode="decimal"
    className={`${inputClass} text-right tabular-nums ${className}`}
    value={value}
    placeholder={placeholder}
    disabled={disabled}
    onFocus={event => event.currentTarget.select()}
    onChange={event => {
      const raw = event.target.value.replace(/,/g, '');
      if (/^\d*\.?\d*$/.test(raw)) onChange(raw);
    }}
  />
);

export const ReadValue: React.FC<{ label: string; value: React.ReactNode; strong?: boolean }> = ({ label, value, strong }) => (
  <div>
    <span className={labelClass}>{label}</span>
    <div className={`rounded-xl bg-slate-100 px-3 py-2.5 text-right text-base tabular-nums ${strong ? 'font-black text-teal-800' : 'font-bold text-slate-800'}`}>
      {value}
    </div>
  </div>
);

export const Notice: React.FC<{ error?: string; success?: string }> = ({ error, success }) => (
  <>
    {error && <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-sm font-bold text-rose-700">{error}</p>}
    {success && <p className="rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-bold text-emerald-700">{success}</p>}
  </>
);

export const NameList: React.FC<{ id: string; names: string[] }> = ({ id, names }) => (
  <datalist id={id}>
    {names.map(name => <option key={name} value={name} />)}
  </datalist>
);

/** A saved entry of a step that sends a challan (not photo send, photo receipt or packing). */
export type ChallanShare = { step: ChallanStep; id: string };

export const SaveBar: React.FC<{
  saving: boolean;
  label: string;
  onSave: () => void;
  onDelete?: () => void;
  deleting?: boolean;
  share?: ChallanShare | null;
}> = ({ saving, label, onSave, onDelete, deleting, share }) => (
  <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-white/95 px-3 py-3 backdrop-blur safe-area-bottom">
    <div className="mx-auto flex max-w-3xl gap-2">
      {share && <WhatsAppChallanButton step={share.step} id={share.id} large />}
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          disabled={saving || deleting}
          className="rounded-2xl border border-rose-200 px-4 py-3.5 text-sm font-black text-rose-700 disabled:opacity-50"
        >
          {deleting ? 'Deleting…' : 'Delete'}
        </button>
      )}
      <button
        type="button"
        onClick={onSave}
        disabled={saving || deleting}
        className="flex-1 rounded-2xl bg-teal-700 px-4 py-3.5 text-base font-black text-white shadow-lg active:bg-teal-800 disabled:opacity-60"
      >
        {saving ? 'Saving…' : label}
      </button>
    </div>
  </div>
);

export const PhotoViewer: React.FC<{ photos: FlowPhoto[]; index: number; onClose: () => void }> = ({ photos, index, onClose }) => {
  const [current, setCurrent] = useState(index);
  const photo = photos[current];
  if (!photo) return null;
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/95" onClick={onClose}>
      <div className="flex items-center justify-between px-3 py-3 text-white">
        <span className="text-sm font-bold">{current + 1} / {photos.length}</span>
        <button type="button" className="rounded-full p-2" onClick={onClose} aria-label="Close"><X className="h-6 w-6" /></button>
      </div>
      <div className="flex flex-1 items-center justify-center overflow-hidden px-2" onClick={event => event.stopPropagation()}>
        <img src={photo.url} alt="" className="max-h-full max-w-full object-contain" />
      </div>
      {photos.length > 1 && (
        <div className="flex justify-center gap-3 py-4" onClick={event => event.stopPropagation()}>
          <button type="button" className="rounded-xl bg-white/15 px-5 py-2 font-bold text-white" onClick={() => setCurrent(i => (i - 1 + photos.length) % photos.length)}>Prev</button>
          <button type="button" className="rounded-xl bg-white/15 px-5 py-2 font-bold text-white" onClick={() => setCurrent(i => (i + 1) % photos.length)}>Next</button>
        </div>
      )}
    </div>
  );
};

/** Photos carried from an earlier step. Read only. */
export const CarriedPhotos: React.FC<{ groups: Array<{ from: string; photos: FlowPhoto[] }> }> = ({ groups }) => {
  const [open, setOpen] = useState<{ photos: FlowPhoto[]; index: number } | null>(null);
  const shown = groups.filter(group => group.photos.length);
  if (!shown.length) return null;
  return (
    <div className="space-y-2">
      {shown.map(group => (
        <div key={group.from}>
          <p className="mb-1 text-[11px] font-black uppercase tracking-wide text-slate-500">Photo · {group.from}</p>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {group.photos.map((photo, index) => (
              <button
                key={`${photo.url}-${index}`}
                type="button"
                onClick={() => setOpen({ photos: group.photos, index })}
                className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
              >
                <img src={photo.thumb || photo.url} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      ))}
      {open && <PhotoViewer photos={open.photos} index={open.index} onClose={() => setOpen(null)} />}
    </div>
  );
};

/** Click or upload photos. Each one is stored as soon as it is picked. */
export const PhotoPicker: React.FC<{
  photos: FlowPhoto[];
  onChange: (photos: FlowPhoto[]) => void;
  label?: string;
  compact?: boolean;
}> = ({ photos, onChange, label = 'Fabric photo', compact }) => {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<number | null>(null);
  const latest = useRef(photos);
  latest.current = photos;

  const addFiles = async (files: FileList | null) => {
    const list = Array.from(files || []).filter(file => file.type.startsWith('image/'));
    if (!list.length) return;
    setError('');
    setBusy(count => count + list.length);
    for (const file of list) {
      try {
        const image = await prepareBillImage(file);
        const { photo } = await stockFlowApi.uploadPhoto(image);
        onChange([...latest.current, photo]);
      } catch (err: any) {
        setError(err.message || 'Could not upload this photo.');
      } finally {
        setBusy(count => count - 1);
      }
    }
  };

  const size = compact ? 'h-16 w-16' : 'h-24 w-24';
  return (
    <div>
      {label && <span className={labelClass}>{label}</span>}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {photos.map((photo, index) => (
          <div key={`${photo.url}-${index}`} className={`relative shrink-0 ${size}`}>
            <button
              type="button"
              onClick={() => setViewing(index)}
              className="h-full w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
            >
              <img src={photo.thumb || photo.url} alt="" className="h-full w-full object-cover" />
            </button>
            <button
              type="button"
              onClick={() => onChange(photos.filter((_, i) => i !== index))}
              className="absolute -right-1.5 -top-1.5 rounded-full bg-rose-600 p-1 text-white shadow"
              aria-label="Remove photo"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        {Array.from({ length: busy }).map((_, index) => (
          <div key={`busy-${index}`} className={`flex shrink-0 items-center justify-center rounded-xl border border-dashed border-teal-300 bg-teal-50 ${size}`}>
            <Loader2 className="h-5 w-5 animate-spin text-teal-700" />
          </div>
        ))}
        <button
          type="button"
          onClick={() => cameraRef.current?.click()}
          className={`flex shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-teal-300 text-[10px] font-black uppercase text-teal-800 ${size}`}
        >
          <Camera className="h-5 w-5" /> Click
        </button>
        <button
          type="button"
          onClick={() => galleryRef.current?.click()}
          className={`flex shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 text-[10px] font-black uppercase text-slate-600 ${size}`}
        >
          <ImagePlus className="h-5 w-5" /> Upload
        </button>
      </div>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden
        onChange={event => { void addFiles(event.target.files); event.target.value = ''; }} />
      <input ref={galleryRef} type="file" accept="image/*" multiple hidden
        onChange={event => { void addFiles(event.target.files); event.target.value = ''; }} />
      {error && <p className="mt-1 text-xs font-bold text-rose-600">{error}</p>}
      {viewing !== null && <PhotoViewer photos={photos} index={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
};

export interface PickRow {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  thumb?: string;
  search: string;
}

/** Bottom sheet to pick the earlier entry to import. */
export const PickerSheet: React.FC<{
  title: string;
  loading: boolean;
  rows: PickRow[];
  empty: string;
  onPick: (id: string) => void;
  onClose: () => void;
}> = ({ title, loading, rows, empty, onPick, onClose }) => {
  const [query, setQuery] = useState('');
  const shown = rows.filter(row => !query.trim() || row.search.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:items-center md:justify-center" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full flex-col rounded-t-3xl bg-white md:max-w-lg md:rounded-3xl"
        onClick={event => event.stopPropagation()}
      >
        <div className="border-b px-4 pb-3 pt-3">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 md:hidden" />
          <div className="mb-2 flex items-center justify-between">
            <p className="text-base font-black text-slate-900">{title}</p>
            <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500"><X className="h-5 w-5" /></button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              className={`${inputClass} pl-9`}
              placeholder="Challan no, supplier, quality"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {loading && <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-teal-700" />}
          {!loading && !shown.length && <p className="px-3 py-8 text-center text-sm font-semibold text-slate-500">{empty}</p>}
          {!loading && shown.map(row => (
            <button
              key={row.id}
              type="button"
              onClick={() => onPick(row.id)}
              className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left active:bg-teal-50"
            >
              <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                {row.thumb && <img src={row.thumb} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-black text-slate-900">{row.title}</p>
                <p className="truncate text-xs font-semibold text-slate-500">{row.subtitle}</p>
              </div>
              {row.badge && <span className="shrink-0 rounded-full bg-amber-50 px-2 py-1 text-[11px] font-black text-amber-800">{row.badge}</span>}
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

/** One saved entry in a step list. Tapping opens it for edit. */
export const ListRow: React.FC<{
  thumb?: string;
  title: string;
  subtitle: string;
  stats: Array<{ label: string; value: string; tone?: 'amber' | 'teal' }>;
  onOpen: () => void;
  share?: ChallanShare;
}> = ({ thumb, title, subtitle, stats, onOpen, share }) => (
  <div className="flex w-full items-center gap-2 rounded-2xl border border-slate-200 bg-white pr-2 shadow-sm">
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-3 text-left active:bg-teal-50"
    >
      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-100">
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-black text-slate-900">{title}</p>
        <p className="truncate text-xs font-semibold text-slate-500">{subtitle}</p>
        <div className="mt-1 flex flex-wrap gap-1">
          {stats.map(stat => (
            <span
              key={stat.label}
              className={`rounded-full px-2 py-0.5 text-[11px] font-black ${
                stat.tone === 'amber' ? 'bg-amber-50 text-amber-800' : stat.tone === 'teal' ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {stat.label} {stat.value}
            </span>
          ))}
        </div>
      </div>
      {!share && <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />}
    </button>
    {share && <WhatsAppChallanButton step={share.step} id={share.id} />}
  </div>
);

export const ListHeader: React.FC<{
  query: string;
  onQuery: (value: string) => void;
  onNew: () => void;
  newLabel: string;
}> = ({ query, onQuery, onNew, newLabel }) => (
  <div className="flex gap-2">
    <div className="relative flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input className={`${inputClass} pl-9`} placeholder="Search" value={query} onChange={event => onQuery(event.target.value)} />
    </div>
    <button type="button" onClick={onNew} className="shrink-0 rounded-xl bg-teal-700 px-4 text-sm font-black text-white shadow">
      {newLabel}
    </button>
  </div>
);

/** Photos carried with a design, grouped by the step they came from. */
export const DesignPhotos: React.FC<{ photos: Array<FlowPhoto & { from: string }> }> = ({ photos }) => {
  const groups: Array<{ from: string; photos: FlowPhoto[] }> = [];
  for (const photo of photos) {
    const group = groups.find(row => row.from === photo.from);
    if (group) group.photos.push(photo);
    else groups.push({ from: photo.from, photos: [photo] });
  }
  return <CarriedPhotos groups={groups} />;
};

/** Cost of one pc of a design, line by line. */
export const DesignCostTable: React.FC<{ rows: CostRow[]; total: number; totalLabel?: string }> = ({
  rows,
  total,
  totalLabel = 'Cost per pc'
}) => (
  <div className="divide-y divide-slate-100 rounded-xl bg-slate-50 px-3 text-sm">
    {rows.map(row => (
      <div key={row.label} className="flex items-center justify-between py-1.5">
        <span className="font-semibold text-slate-600">{row.label}</span>
        <span className="font-bold tabular-nums text-slate-800">{flowMoney(row.perPc)}</span>
      </div>
    ))}
    <div className="flex items-center justify-between py-2">
      <span className="font-black text-slate-900">{totalLabel}</span>
      <span className="text-base font-black tabular-nums text-teal-800">{flowMoney(total)}</span>
    </div>
  </div>
);

export const Chip: React.FC<{ tone?: 'amber' | 'teal' | 'slate' | 'emerald' | 'rose' | 'sky'; children: React.ReactNode }> = ({ tone = 'slate', children }) => (
  <span
    className={`rounded-full px-2 py-0.5 text-[11px] font-black ${
      tone === 'amber' ? 'bg-amber-50 text-amber-800'
        : tone === 'teal' ? 'bg-teal-50 text-teal-800'
          : tone === 'emerald' ? 'bg-emerald-50 text-emerald-700'
            : tone === 'rose' ? 'bg-rose-50 text-rose-700'
              : tone === 'sky' ? 'bg-sky-50 text-sky-800'
                : 'bg-white text-slate-600'
    }`}
  >
    {children}
  </span>
);

export const READY_TONE: Record<ReadyStatus, 'amber' | 'sky' | 'teal' | 'emerald'> = {
  ready: 'amber',
  sent: 'sky',
  'photo-received': 'teal',
  packed: 'emerald'
};

/** Shown when an entry is opened for one design; the other designs stay in the entry and are saved with it. */
export const FocusBanner: React.FC<{ designName: string; others: number; onShowAll: () => void }> = ({ designName, others, onShowAll }) => (
  <div className="flex items-center justify-between gap-2 rounded-2xl bg-sky-50 px-3 py-2.5">
    <p className="text-xs font-bold text-sky-900">
      Showing <b>{designName}</b> only
    </p>
    {others > 0 && (
      <button type="button" onClick={onShowAll} className="shrink-0 text-xs font-black text-sky-800 underline">
        Show all {others + 1} designs of this entry
      </button>
    )}
  </div>
);

/** Bottom sheet to tick several finished designs. */
export const UnitPickSheet: React.FC<{
  title: string;
  loading: boolean;
  units: ReadyUnit[];
  empty: string;
  confirmLabel: string;
  onConfirm: (units: ReadyUnit[]) => void;
  onClose: () => void;
}> = ({ title, loading, units, empty, confirmLabel, onConfirm, onClose }) => {
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const q = query.trim().toLowerCase();
  const shown = units.filter(unit => !q || `${unit.designName} ${unit.stitcherName} ${unit.challanNo} ${unit.supplierName} ${unit.photographerName}`.toLowerCase().includes(q));
  const toggle = (key: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const chosen = units.filter(unit => picked.has(unit.key));
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:items-center md:justify-center" onClick={onClose}>
      <div className="flex max-h-[88vh] w-full flex-col rounded-t-3xl bg-white md:max-w-lg md:rounded-3xl" onClick={event => event.stopPropagation()}>
        <div className="border-b px-4 pb-3 pt-3">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 md:hidden" />
          <div className="mb-2 flex items-center justify-between">
            <p className="text-base font-black text-slate-900">{title}</p>
            <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500"><X className="h-5 w-5" /></button>
          </div>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className={`${inputClass} pl-9`} placeholder="Design, stitcher, challan" value={query} onChange={event => setQuery(event.target.value)} />
            </div>
            <button
              type="button"
              onClick={() => setPicked(prev => (shown.every(unit => prev.has(unit.key)) ? new Set() : new Set(shown.map(unit => unit.key))))}
              className="shrink-0 rounded-xl border border-slate-200 px-3 text-xs font-black text-slate-700"
            >
              {shown.length && shown.every(unit => picked.has(unit.key)) ? 'None' : 'All'}
            </button>
          </div>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto p-2">
          {loading && <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-teal-700" />}
          {!loading && !shown.length && <p className="px-3 py-8 text-center text-sm font-semibold text-slate-500">{empty}</p>}
          {!loading && shown.map(unit => (
            <UnitCard key={unit.key} unit={unit} selected={picked.has(unit.key)} onSelect={() => toggle(unit.key)} />
          ))}
        </div>
        <div className="border-t p-3 safe-area-bottom">
          <button
            type="button"
            disabled={!chosen.length}
            onClick={() => onConfirm(chosen)}
            className="w-full rounded-2xl bg-teal-700 py-3.5 text-base font-black text-white disabled:opacity-40"
          >
            {confirmLabel} {chosen.length ? `(${chosen.length} · ${flowQty(chosen.reduce((acc, unit) => acc + unit.pcs, 0))} pcs)` : ''}
          </button>
        </div>
      </div>
    </div>
  );
};

/** A finished design (step 7 onwards) as a compact card: photo, name, pcs, cost and status. */
export const UnitCard: React.FC<{
  unit: ReadyUnit;
  selected?: boolean;
  onSelect?: () => void;
  onOpen?: () => void;
  cost?: number;
  extra?: React.ReactNode;
}> = ({ unit, selected, onSelect, onOpen, cost, extra }) => {
  const [viewing, setViewing] = useState(false);
  const photos = unit.shootPhotos.length ? unit.shootPhotos : unit.finalPhotos;
  return (
    <div
      className={`flex items-center gap-3 rounded-2xl border bg-white p-2.5 shadow-sm ${selected ? 'border-teal-600 ring-2 ring-teal-100' : 'border-slate-200'}`}
    >
      {onSelect && (
        <button
          type="button"
          onClick={onSelect}
          aria-label={selected ? 'Unselect' : 'Select'}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 text-sm font-black ${selected ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-300 text-transparent'}`}
        >
          ✓
        </button>
      )}
      <button
        type="button"
        onClick={() => (photos.length ? setViewing(true) : onOpen?.())}
        className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-slate-100"
      >
        {(photos[0]?.thumb || unit.thumb) && <img src={photos[0]?.thumb || unit.thumb} alt="" className="h-full w-full object-cover" />}
      </button>
      <button type="button" onClick={onOpen || onSelect} className="min-w-0 flex-1 text-left">
        <p className="truncate text-sm font-black text-slate-900">{unit.designName}</p>
        <p className="truncate text-xs font-semibold text-slate-500">
          {unit.entryStep === 'job-receipt' ? 'Job rec' : 'Ready'} {unit.stitchReceiptNo} · {flowDate(unit.readyDate)} · {unit.stitcherName}
          {unit.challanNo ? ` · Ch ${unit.challanNo}` : ''}
        </p>
        <div className="mt-1 flex flex-wrap gap-1">
          <Chip tone="teal">{flowQty(unit.pcs)} pcs</Chip>
          <Chip tone={READY_TONE[unit.status]}>{READY_STATUS_LABEL[unit.status]}</Chip>
          <Chip>{flowMoney(cost ?? unit.totalCost)}/pc</Chip>
          {unit.bottomPending && <Chip tone="rose">Bottom pending</Chip>}
        </div>
        {extra}
      </button>
      {viewing && <PhotoViewer photos={photos} index={0} onClose={() => setViewing(false)} />}
    </div>
  );
};

export const CostCard: React.FC<{
  summary: CostSummary;
  title?: string;
  extra?: Array<{ label: string; perSuit: number }>;
}> = ({ summary, title, extra: extraRows }) => {
  const word = pieceWord(currentFlowKind());
  const extra = extraRows || [];
  const total = Math.round((summary.totalPerSuit + extra.reduce((acc, row) => acc + row.perSuit, 0)) * 100) / 100;
  return (
    <Card title={title || `Cost of one ${word} till now`}>
      <div className="divide-y divide-slate-100 text-sm">
        {summary.sections.map(row => (
          <div key={row.key} className="flex items-center justify-between py-2">
            <span className="font-semibold text-slate-700">{row.label}</span>
            <span className="font-bold tabular-nums text-slate-900">{flowMoney(row.perSuit)}</span>
          </div>
        ))}
        {summary.dyeingPerDupatta > 0 && (
          <div className="flex items-center justify-between py-2">
            <span className="font-semibold text-slate-700">Dupatta dyeing</span>
            <span className="font-bold tabular-nums text-slate-900">{flowMoney(summary.dyeingPerDupatta)}</span>
          </div>
        )}
        {extra.map(row => (
          <div key={row.label} className="flex items-center justify-between py-2">
            <span className="font-semibold text-slate-700">{row.label}</span>
            <span className="font-bold tabular-nums text-slate-900">{flowMoney(row.perSuit)}</span>
          </div>
        ))}
        <div className="flex items-center justify-between pt-2.5">
          <span className="text-base font-black text-slate-900">Total per {word}</span>
          <span className="text-xl font-black tabular-nums text-teal-800">{flowMoney(total)}</span>
        </div>
      </div>
      <p className="mt-2 text-[11px] font-semibold text-slate-500">
        Cost on {summary.suitPcs} {word} pcs · total {flowMoney(summary.fabricTotal)}
      </p>
    </Card>
  );
};
