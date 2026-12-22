import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Loader2, Search, X } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  FlowPhotoSend,
  FlowPhotoSendRow,
  READY_STATUS_LABEL,
  ReadyStatus,
  ReadyUnit,
  currentFlowKind,
  flowDate,
  flowMoney,
  flowQty,
  pieceWord
} from '../../utils/stockFlowCost';
import {
  Card,
  Field,
  FocusBanner,
  ListRow,
  NameList,
  Notice,
  SaveBar,
  UnitCard,
  UnitPickSheet,
  flowBase,
  inputClass,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

type StatusFilter = ReadyStatus | 'all';

const FILTERS: Array<{ key: StatusFilter; label: string }> = [
  { key: 'ready', label: 'Not sent' },
  { key: 'sent', label: 'At photographer' },
  { key: 'photo-received', label: 'Photo done' },
  { key: 'packed', label: 'Packed' },
  { key: 'all', label: 'All' }
];

/** Opens the entry that holds this design at its current stage. */
export function openUnit(unit: ReadyUnit) {
  const base = flowBase();
  const design = `&design=${encodeURIComponent(unit.key)}`;
  if (unit.packingId) window.location.href = `${base}/packing?edit=${unit.packingId}${design}`;
  else if (unit.photoReceiptId) window.location.href = `${base}/photo-receipt?edit=${unit.photoReceiptId}${design}`;
  else if (unit.photoSendId) window.location.href = `${base}/photo-send?edit=${unit.photoSendId}${design}`;
  else if (unit.entryStep === 'job-receipt') window.location.href = `${base}/job-receipt?edit=${unit.stitchReceiptId}`;
  else window.location.href = `${base}/stitch-receipt?edit=${unit.stitchReceiptId}${design}`;
}

export const PhotoSendStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  if (editId) {
    return (
      <PhotoSendForm
        key={editId}
        editId={editId}
        focusKey={params.get('design')}
        meta={meta}
        onDone={() => { reloadMeta(); go({ view: 'lots' }); }}
      />
    );
  }
  if (params.get('view') === 'lots') return <SendLots onOpen={id => go({ edit: id })} onDesigns={() => go({})} />;
  return <ReadyDesigns meta={meta} reloadMeta={reloadMeta} onLots={() => go({ view: 'lots' })} />;
};

const Tabs: React.FC<{ active: 'designs' | 'lots'; onDesigns: () => void; onLots: () => void }> = ({ active, onDesigns, onLots }) => (
  <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white p-1 shadow-sm">
    {(['designs', 'lots'] as const).map(key => (
      <button
        key={key}
        type="button"
        onClick={key === 'designs' ? onDesigns : onLots}
        className={`rounded-xl py-2.5 text-sm font-black ${active === key ? 'bg-teal-700 text-white' : 'text-slate-600'}`}
      >
        {key === 'designs' ? 'Ready designs' : 'Sent lots'}
      </button>
    ))}
  </div>
);

const ReadyDesigns: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void; onLots: () => void }> = ({ meta, reloadMeta, onLots }) => {
  const [rows, setRows] = useState<ReadyUnit[] | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('ready');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);

  const load = () => {
    setRows(null);
    stockFlowApi.readyDesigns().then(res => setRows(res.rows)).catch(err => setError(err.message));
  };
  useEffect(load, []);

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => (rows || [])
    .filter(unit => filter === 'all' || unit.status === filter)
    .filter(unit => !q || `${unit.designName} ${unit.stitcherName} ${unit.challanNo} ${unit.supplierName} ${unit.photographerName} ${unit.khataName}`.toLowerCase().includes(q)), [rows, filter, q]);
  const counts = useMemo(() => {
    const map: Record<string, { n: number; pcs: number }> = {};
    for (const unit of rows || []) {
      for (const key of [unit.status, 'all']) {
        map[key] = map[key] || { n: 0, pcs: 0 };
        map[key].n += 1;
        map[key].pcs += unit.pcs;
      }
    }
    return map;
  }, [rows]);
  const chosen = (rows || []).filter(unit => picked.has(unit.key));
  const toggle = (key: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  return (
    <>
      <Tabs active="designs" onDesigns={() => undefined} onLots={onLots} />
      <Notice error={error} success={success} />
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input className={`${inputClass} pl-9`} placeholder="Design, stitcher, challan, photographer" value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {FILTERS.map(item => (
          <button
            key={item.key}
            type="button"
            onClick={() => { setFilter(item.key); setPicked(new Set()); }}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-black ${filter === item.key ? 'bg-teal-700 text-white' : 'bg-white text-slate-700 shadow-sm'}`}
          >
            {item.label} {counts[item.key] ? `· ${counts[item.key].n}` : ''}
          </button>
        ))}
      </div>
      {counts[filter] && (
        <p className="text-xs font-bold text-slate-500">
          {counts[filter].n} design{counts[filter].n === 1 ? '' : 's'} · {flowQty(counts[filter].pcs)} pcs
          {filter === 'ready' ? ' · tick the designs to send for photo' : ''}
        </p>
      )}
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && (
        <p className="py-10 text-center text-sm font-semibold text-slate-500">
          {rows.length ? 'No design in this list.' : (pieceWord(currentFlowKind()) === 'suit' ? 'No finished design yet. Save a stitching receipt (step 7) first.' : 'No finished saree yet. Save a job work receipt first.')}
        </p>
      )}
      <div className="space-y-2">
        {shown.map(unit => (
          <UnitCard
            key={unit.key}
            unit={unit}
            selected={picked.has(unit.key)}
            onSelect={unit.status === 'ready' ? () => toggle(unit.key) : undefined}
            onOpen={unit.status === 'ready' ? () => toggle(unit.key) : () => openUnit(unit)}
            extra={unit.status !== 'ready' && (
              <p className="mt-1 text-[11px] font-bold text-slate-500">
                Lot {unit.sendNo} · {flowDate(unit.sentDate)}{unit.photographerName ? ` · ${unit.photographerName}` : ''}
                {unit.photoReceiptNo ? ` · photo cost ${flowMoney(unit.photoPerPc)}/pc` : ''}
              </p>
            )}
          />
        ))}
      </div>
      {chosen.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-white/95 px-3 py-3 backdrop-blur safe-area-bottom">
          <div className="mx-auto flex max-w-3xl gap-2">
            <button type="button" onClick={() => setPicked(new Set())} className="rounded-2xl border border-slate-200 px-4 py-3.5 text-sm font-black text-slate-700">
              Clear
            </button>
            <button
              type="button"
              onClick={() => setSending(true)}
              className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-teal-700 px-4 py-3.5 text-base font-black text-white shadow-lg"
            >
              <Camera className="h-5 w-5" /> Send {chosen.length} for photo · {flowQty(chosen.reduce((acc, unit) => acc + unit.pcs, 0))} pcs
            </button>
          </div>
        </div>
      )}
      {sending && (
        <SendSheet
          meta={meta}
          units={chosen}
          onClose={() => setSending(false)}
          onSent={sendNo => {
            setSending(false);
            setPicked(new Set());
            setSuccess(`Lot ${sendNo} saved: ${chosen.length} design${chosen.length === 1 ? '' : 's'} sent for photo.`);
            reloadMeta();
            load();
          }}
        />
      )}
    </>
  );
};

const SendSheet: React.FC<{
  meta: StockFlowMeta | null;
  units: ReadyUnit[];
  onClose: () => void;
  onSent: (sendNo: number) => void;
}> = ({ meta, units, onClose, onSent }) => {
  const [sendDate, setSendDate] = useState(todayIso());
  const [photographerName, setPhotographerName] = useState('');
  const [remark, setRemark] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const { photoSend } = await stockFlowApi.savePhotoSend(null, {
        sendDate,
        photographerName,
        remark,
        lines: units.map(unit => ({ stitchReceiptId: unit.stitchReceiptId, stitchReceiptLineId: unit.stitchReceiptLineId }))
      });
      onSent(photoSend.sendNo);
    } catch (err: any) {
      setError(err.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:items-center md:justify-center" onClick={onClose}>
      <div className="w-full space-y-3 rounded-t-3xl bg-white p-4 safe-area-bottom md:max-w-lg md:rounded-3xl" onClick={event => event.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="text-base font-black text-slate-900">Send for photo · lot {meta?.nextPhotoSendNo || ''}</p>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500"><X className="h-5 w-5" /></button>
        </div>
        <p className="text-xs font-semibold text-slate-500">
          {units.map(unit => unit.designName).join(', ')} · {flowQty(units.reduce((acc, unit) => acc + unit.pcs, 0))} pcs
        </p>
        <Notice error={error} />
        <Field label="Date sent">
          <input type="date" className={inputClass} value={sendDate} onChange={event => setSendDate(event.target.value)} />
        </Field>
        <Field label="Photographer">
          <input className={inputClass} list="flow-photographers" value={photographerName} onChange={event => setPhotographerName(event.target.value)} />
        </Field>
        <NameList id="flow-photographers" names={meta?.photographers || []} />
        <Field label="Remark">
          <input className={inputClass} value={remark} onChange={event => setRemark(event.target.value)} />
        </Field>
        <button
          type="button"
          disabled={saving}
          onClick={() => { void save(); }}
          className="w-full rounded-2xl bg-teal-700 py-3.5 text-base font-black text-white disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save as sent for photo'}
        </button>
      </div>
    </div>
  );
};

const SendLots: React.FC<{ onOpen: (id: string) => void; onDesigns: () => void }> = ({ onOpen, onDesigns }) => {
  const [rows, setRows] = useState<FlowPhotoSendRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.photoSends().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.sendNo} ${row.photographerName} ${row.designs.join(' ')}`.toLowerCase().includes(q));
  return (
    <>
      <Tabs active="lots" onDesigns={onDesigns} onLots={() => undefined} />
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input className={`${inputClass} pl-9`} placeholder="Lot no, photographer, design" value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No design sent for photo yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Lot ${row.sendNo}${row.photographerName ? ` · ${row.photographerName}` : ''}`}
            subtitle={`${flowDate(row.sendDate)} · ${row.designs.join(', ')}`}
            stats={[
              { label: 'Pcs', value: flowQty(row.totalPcs), tone: 'teal' },
              { label: 'Designs', value: String(row.designCount) },
              ...(row.pendingCount ? [{ label: 'Photo pending', value: String(row.pendingCount), tone: 'amber' as const }] : [{ label: 'Photos', value: 'all back' }])
            ]}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const PhotoSendForm: React.FC<{
  editId: string;
  focusKey: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, focusKey, meta, onDone }) => {
  const [showAll, setShowAll] = useState(false);
  const [saved, setSaved] = useState<FlowPhotoSend | null>(null);
  const [sendDate, setSendDate] = useState(todayIso());
  const [photographerName, setPhotographerName] = useState('');
  const [remark, setRemark] = useState('');
  const [units, setUnits] = useState<Array<{ unit: ReadyUnit; received: boolean }>>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [stock, setStock] = useState<ReadyUnit[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    stockFlowApi.photoSend(editId)
      .then(({ photoSend }) => {
        setSaved(photoSend);
        setSendDate(photoSend.sendDate);
        setPhotographerName(photoSend.photographerName || '');
        setRemark(photoSend.remark || '');
        setUnits(photoSend.lines.filter(line => line.unit).map(line => ({ unit: line.unit as ReadyUnit, received: line.received })));
      })
      .catch(err => setError(err.message || 'Could not load this lot.'))
      .finally(() => setLoading(false));
  }, [editId]);

  const openAdd = () => {
    setAdding(true);
    setStock(null);
    stockFlowApi.readyDesigns()
      .then(res => setStock(res.rows.filter(unit => unit.status === 'ready' && !units.some(row => row.unit.key === unit.key))))
      .catch(err => { setError(err.message); setAdding(false); });
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.savePhotoSend(editId, {
        sendDate,
        photographerName,
        remark,
        lines: units.map(({ unit }) => ({ stitchReceiptId: unit.stitchReceiptId, stitchReceiptLineId: unit.stitchReceiptLineId }))
      });
      onDone();
    } catch (err: any) {
      setError(err.message || 'Could not save.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!saved || !window.confirm(`Delete photo lot ${saved.sendNo}? Its designs go back to not sent.`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deletePhotoSend(saved.id);
      onDone();
    } catch (err: any) {
      setError(err.message || 'Could not delete.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-teal-700" />;
  if (!saved) return <Notice error={error || 'Lot not found.'} />;

  const focused = !showAll && focusKey ? units.find(row => row.unit.key === focusKey) : undefined;
  const shown = focused ? [focused] : units;
  const totalPcs = shown.reduce((acc, row) => acc + row.unit.pcs, 0);
  return (
    <>
      <Notice error={error} />
      {focused && <FocusBanner designName={focused.unit.designName} others={units.length - 1} onShowAll={() => setShowAll(true)} />}
      <Card title={`Photo lot ${saved.sendNo}`}>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Date sent">
            <input type="date" className={inputClass} value={sendDate} onChange={event => setSendDate(event.target.value)} />
          </Field>
          <Field label="Photographer">
            <input className={inputClass} list="flow-photographers" value={photographerName} onChange={event => setPhotographerName(event.target.value)} />
          </Field>
        </div>
        <NameList id="flow-photographers" names={meta?.photographers || []} />
        <Field label="Remark" className="mt-2">
          <input className={inputClass} value={remark} onChange={event => setRemark(event.target.value)} />
        </Field>
      </Card>
      <Card
        title={`Designs · ${shown.length} · ${flowQty(totalPcs)} pcs`}
        right={!focused && <button type="button" onClick={openAdd} className="text-xs font-black text-teal-700 underline">+ Add designs</button>}
      >
        <div className="space-y-2">
          {shown.map(({ unit, received }) => (
            <div key={unit.key} className="relative">
              <UnitCard unit={unit} cost={unit.baseCost} onOpen={received ? () => openUnit(unit) : undefined} />
              {!received ? (
                <button
                  type="button"
                  onClick={() => setUnits(prev => prev.filter(row => row.unit.key !== unit.key))}
                  className="absolute -right-1.5 -top-1.5 rounded-full bg-rose-600 p-1 text-white shadow"
                  aria-label="Remove from lot"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <span className="absolute right-2 top-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-black text-emerald-700">
                  {READY_STATUS_LABEL[unit.status]}
                </span>
              )}
            </div>
          ))}
          {!units.length && <p className="text-sm font-semibold text-slate-500">No design in this lot. Add designs or delete the lot.</p>}
        </div>
      </Card>
      <SaveBar saving={saving} deleting={deleting} label="Update lot" onSave={save} onDelete={remove} />
      {adding && (
        <UnitPickSheet
          title="Add designs not sent yet"
          loading={!stock}
          units={stock || []}
          empty="Every finished design is already sent for photo."
          confirmLabel="Add to lot"
          onConfirm={list => {
            setUnits(prev => [...prev, ...list.map(unit => ({ unit, received: false }))]);
            setAdding(false);
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
};
