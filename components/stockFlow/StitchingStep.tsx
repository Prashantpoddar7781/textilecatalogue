import React, { useEffect, useMemo, useState } from 'react';
import { Check, Download, Loader2, Search, Trash2, X } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  CostRow,
  DesignStockRow,
  FlowPhoto,
  FlowStitching,
  FlowStitchingRow,
  STITCH_PARTS,
  StitchKey,
  flowDate,
  flowMoney,
  flowQty,
  newFlowId,
  withStitchRows
} from '../../utils/stockFlowCost';
import {
  Card,
  Chip,
  DesignCostTable,
  DesignPhotos,
  Field,
  ListHeader,
  ListRow,
  NameList,
  Notice,
  NumInput,
  PhotoPicker,
  SaveBar,
  inputClass,
  numText,
  toNum,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

interface LineDraft {
  id: string;
  jobReceiptId: string;
  jobReceiptLineId: string;
  jobReceiptNo: number;
  designName: string;
  khataName: string;
  costRows: CostRow[];
  costPerPc: number;
  designPhotos: Array<FlowPhoto & { from: string }>;
  availablePcs: number;
  receivedPcs: number;
  pcs: string;
  rates: Record<StitchKey, string>;
  photos: FlowPhoto[];
}

const GROUPS: Array<'Top' | 'Dupatta' | 'Bottom'> = ['Top', 'Dupatta', 'Bottom'];

const blankRates = () => Object.fromEntries(STITCH_PARTS.map(part => [part.key, ''])) as Record<StitchKey, string>;
const numericRates = (rates: Record<StitchKey, string>) =>
  Object.fromEntries(STITCH_PARTS.map(part => [part.key, toNum(rates[part.key])])) as Record<StitchKey, number>;

export const StitchingStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return <StitchingForm key={editId || 'new'} editId={editId} meta={meta} onDone={() => { reloadMeta(); go({}); }} />;
  }
  return <StitchingList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const StitchingList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowStitchingRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.stitchings().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.stitchNo} ${row.stitcherName} ${row.designs.join(' ')}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New stitching" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No stitching yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Stitching ${row.stitchNo} · ${row.stitcherName}`}
            subtitle={`${flowDate(row.stitchDate)} · ${row.designs.join(', ')}`}
            stats={[
              { label: 'Pcs', value: flowQty(row.totalPcs) },
              ...(row.pendingPcs > 0 ? [{ label: 'Pending', value: flowQty(row.pendingPcs), tone: 'amber' as const }] : [{ label: 'Received', value: 'all' }]),
              { label: 'Amount', value: flowMoney(row.stitchAmount), tone: 'teal' }
            ]}
            share={{ step: 'stitching', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

/** Pick several designs from stock at once. */
const DesignStockSheet: React.FC<{
  rows: DesignStockRow[] | null;
  taken: Set<string>;
  onAdd: (rows: DesignStockRow[]) => void;
  onClose: () => void;
}> = ({ rows, taken, onAdd, onClose }) => {
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !taken.has(row.key)
    && (!q || `${row.designName} ${row.khataName} ${row.challanNo} ${row.supplierName} ${row.jobReceiptNo}`.toLowerCase().includes(q)));
  const toggle = (key: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:items-center md:justify-center" onClick={onClose}>
      <div className="flex max-h-[88vh] w-full flex-col rounded-t-3xl bg-white md:max-w-lg md:rounded-3xl" onClick={event => event.stopPropagation()}>
        <div className="border-b px-4 pb-3 pt-3">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 md:hidden" />
          <div className="mb-2 flex items-center justify-between">
            <p className="text-base font-black text-slate-900">Designs in stock (after job work receipt)</p>
            <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500"><X className="h-5 w-5" /></button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className={`${inputClass} pl-9`} placeholder="Design, khatawala, challan" value={query} onChange={event => setQuery(event.target.value)} />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {!rows && <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-teal-700" />}
          {rows && !shown.length && <p className="px-3 py-8 text-center text-sm font-semibold text-slate-500">No design in stock.</p>}
          {shown.map(row => {
            const on = picked.has(row.key);
            return (
              <button
                key={row.key}
                type="button"
                onClick={() => toggle(row.key)}
                className={`flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left ${on ? 'bg-teal-50' : 'active:bg-slate-50'}`}
              >
                <div className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${on ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-300'}`}>
                  {on && <Check className="h-4 w-4" />}
                </div>
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                  {row.thumb && <img src={row.thumb} alt="" className="h-full w-full object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-black text-slate-900">{row.designName}</p>
                  <p className="truncate text-xs font-semibold text-slate-500">
                    {row.khataName} · Job receipt {row.jobReceiptNo} · {flowMoney(row.costPerPc)}/pc
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-teal-50 px-2 py-1 text-[11px] font-black text-teal-800">{flowQty(row.availablePcs)} pcs</span>
              </button>
            );
          })}
        </div>
        <div className="border-t p-3 safe-area-bottom">
          <button
            type="button"
            disabled={!picked.size}
            onClick={() => onAdd((rows || []).filter(row => picked.has(row.key)))}
            className="w-full rounded-2xl bg-teal-700 py-3.5 text-base font-black text-white disabled:opacity-50"
          >
            Add {picked.size || ''} design{picked.size === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
};

const StitchingForm: React.FC<{ editId: string | null; meta: StockFlowMeta | null; onDone: () => void }> = ({ editId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowStitching | null>(null);
  const [stitchDate, setStitchDate] = useState(todayIso());
  const [stitcherName, setStitcherName] = useState('');
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [loading, setLoading] = useState(Boolean(editId));
  const [picking, setPicking] = useState(false);
  const [stockRows, setStockRows] = useState<DesignStockRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!editId) return;
    stockFlowApi.stitching(editId)
      .then(({ stitching }) => {
        setSaved(stitching);
        setStitchDate(stitching.stitchDate);
        setStitcherName(stitching.stitcherName);
        setRemark(stitching.remark || '');
        setPhotos(stitching.photos || []);
        setLines(stitching.lines.map(line => ({
          id: line.id,
          jobReceiptId: line.jobReceiptId,
          jobReceiptLineId: line.jobReceiptLineId,
          jobReceiptNo: line.jobReceiptNo,
          designName: line.designName,
          khataName: line.khataName,
          costRows: line.costRows,
          costPerPc: line.costPerPc,
          designPhotos: line.photos,
          availablePcs: line.availablePcs,
          receivedPcs: line.receivedPcs,
          pcs: numText(line.pcs),
          rates: Object.fromEntries(STITCH_PARTS.map(part => [part.key, numText(line.rates[part.key])])) as Record<StitchKey, string>,
          photos: line.linePhotos
        })));
      })
      .catch(err => setError(err.message || 'Could not load this stitching.'))
      .finally(() => setLoading(false));
  }, [editId]);

  const openPicker = () => {
    setPicking(true);
    setStockRows(null);
    stockFlowApi.designStock(editId || undefined).then(res => setStockRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const addDesigns = (rows: DesignStockRow[]) => {
    setPicking(false);
    setLines(prev => [
      ...prev,
      ...rows.map(row => ({
        id: newFlowId(),
        jobReceiptId: row.jobReceiptId,
        jobReceiptLineId: row.jobReceiptLineId,
        jobReceiptNo: row.jobReceiptNo,
        designName: row.designName,
        khataName: row.khataName,
        costRows: row.costRows,
        costPerPc: row.costPerPc,
        designPhotos: row.photos,
        availablePcs: row.availablePcs,
        receivedPcs: 0,
        pcs: numText(row.availablePcs),
        rates: prev.length ? { ...prev[prev.length - 1].rates } : blankRates(),
        photos: []
      }))
    ]);
  };

  const setLine = (id: string, patch: Partial<LineDraft>) =>
    setLines(prev => prev.map(line => (line.id === id ? { ...line, ...patch } : line)));
  const setRate = (id: string, key: StitchKey, value: string) =>
    setLines(prev => prev.map(line => (line.id === id ? { ...line, rates: { ...line.rates, [key]: value } } : line)));
  const copyRatesToAll = (id: string) =>
    setLines(prev => {
      const from = prev.find(line => line.id === id);
      return from ? prev.map(line => ({ ...line, rates: { ...from.rates } })) : prev;
    });

  const computed = useMemo(() => {
    const rows = lines.map(line => {
      const pcs = toNum(line.pcs);
      const rates = numericRates(line.rates);
      const final = withStitchRows({ rows: line.costRows, total: line.costPerPc }, rates);
      const stitch = Math.round((final.total - line.costPerPc) * 100) / 100;
      return {
        ...line,
        pcsN: pcs,
        final,
        stitch,
        amount: Math.round(pcs * stitch * 100) / 100,
        over: pcs > line.availablePcs + 0.0001,
        under: pcs + 0.0001 < line.receivedPcs
      };
    });
    return {
      rows,
      totalPcs: rows.reduce((acc, row) => acc + row.pcsN, 0),
      amount: Math.round(rows.reduce((acc, row) => acc + row.amount, 0) * 100) / 100
    };
  }, [lines]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.saveStitching(editId, {
        stitchDate,
        stitcherName,
        remark,
        photos,
        lines: lines.map(line => ({
          id: line.id,
          jobReceiptId: line.jobReceiptId,
          jobReceiptLineId: line.jobReceiptLineId,
          pcs: toNum(line.pcs),
          rates: numericRates(line.rates),
          photos: line.photos
        }))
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
    if (!editId || !saved || !window.confirm(`Delete stitching ${saved.stitchNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deleteStitching(editId);
      onDone();
    } catch (err: any) {
      setError(err.message || 'Could not delete.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-teal-700" />;

  const taken = new Set(lines.map(line => `${line.jobReceiptId}:${line.jobReceiptLineId}`));

  return (
    <>
      <Notice error={error} />
      <Card title={saved ? `Stitching ${saved.stitchNo}` : `Stitching ${meta?.nextStitchNo || ''}`}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Khatawala / stitching wala" className="col-span-2">
            <input className={inputClass} list="flow-stitchers" value={stitcherName} onChange={event => setStitcherName(event.target.value)} />
          </Field>
          <Field label="Date" className="col-span-2">
            <input type="date" className={inputClass} value={stitchDate} onChange={event => setStitchDate(event.target.value)} />
          </Field>
        </div>
        <NameList id="flow-stitchers" names={meta?.stitchers || []} />
        <div className="mt-3">
          <PhotoPicker photos={photos} onChange={setPhotos} label="Photo of the lot given" />
        </div>
      </Card>

      <button
        type="button"
        onClick={openPicker}
        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
      >
        <Download className="h-5 w-5" /> Import designs in stock
      </button>

      {computed.rows.map(line => (
        <Card
          key={line.id}
          title={line.designName}
          right={line.receivedPcs > 0 ? <Chip tone="emerald">{flowQty(line.receivedPcs)} received</Chip> : (
            <button
              type="button"
              onClick={() => setLines(prev => prev.filter(row => row.id !== line.id))}
              className="rounded-lg p-1.5 text-rose-600"
              aria-label="Remove design"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        >
          <p className="mb-2 text-xs font-semibold text-slate-500">
            {line.khataName} · Job receipt {line.jobReceiptNo} · {flowQty(line.availablePcs)} pcs in stock
          </p>
          <DesignPhotos photos={line.designPhotos} />
          <div className={`mt-2 rounded-xl p-2.5 ${line.over || line.under ? 'bg-rose-50' : 'bg-slate-50'}`}>
            <Field label="Pcs given">
              <NumInput value={line.pcs} onChange={value => setLine(line.id, { pcs: value })} />
            </Field>
            {line.over && <p className="mt-1 text-xs font-bold text-rose-700">Only {flowQty(line.availablePcs)} pcs are in stock.</p>}
            {line.under && <p className="mt-1 text-xs font-bold text-rose-700">{flowQty(line.receivedPcs)} pcs are already received back.</p>}
          </div>

          <div className="mt-3 space-y-2.5">
            {GROUPS.map(group => (
              <div key={group}>
                <p className="mb-1 text-[11px] font-black uppercase tracking-wide text-slate-700">{group} · rate per pc</p>
                <div className="grid grid-cols-3 gap-2">
                  {STITCH_PARTS.filter(part => part.group === group).map(part => (
                    <Field key={part.key} label={part.label}>
                      <NumInput value={line.rates[part.key]} onChange={value => setRate(line.id, part.key, value)} placeholder="0" />
                    </Field>
                  ))}
                </div>
              </div>
            ))}
            {lines.length > 1 && (
              <button type="button" onClick={() => copyRatesToAll(line.id)} className="text-xs font-black text-teal-700 underline">
                Same rates on all designs
              </button>
            )}
          </div>

          <div className="mt-3">
            <PhotoPicker
              compact
              label="Jharkan / stitching design photo"
              photos={line.photos}
              onChange={next => setLine(line.id, { photos: next })}
            />
          </div>

          <div className="mt-3">
            <DesignCostTable rows={line.final.rows} total={line.final.total} />
          </div>
          {line.pcsN > 0 && (
            <p className="mt-1.5 text-right text-xs font-bold text-slate-500">
              Stitching {flowMoney(line.stitch)} × {flowQty(line.pcsN)} pcs = {flowMoney(line.amount)}
            </p>
          )}
        </Card>
      ))}

      {computed.rows.length > 0 && (
        <Card title="Stitching summary">
          <div className="space-y-1.5 text-sm">
            {computed.rows.map(row => (
              <div key={row.id} className="flex justify-between gap-2">
                <span className="font-semibold text-slate-700">{row.designName} · {flowQty(row.pcsN)} pcs</span>
                <span className="shrink-0 font-black tabular-nums text-teal-800">{flowMoney(row.final.total)}/pc</span>
              </div>
            ))}
            <div className="flex justify-between border-t pt-1.5">
              <span className="font-black text-slate-900">{flowQty(computed.totalPcs)} pcs · stitching amount</span>
              <span className="font-black tabular-nums">{flowMoney(computed.amount)}</span>
            </div>
          </div>
        </Card>
      )}

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>

      <SaveBar
        saving={saving}
        deleting={deleting}
        label={editId ? 'Update stitching' : 'Save stitching'}
        onSave={save}
        onDelete={editId ? remove : undefined}
        share={editId ? { step: 'stitching', id: editId } : null}
      />
      {picking && <DesignStockSheet rows={stockRows} taken={taken} onAdd={addDesigns} onClose={() => setPicking(false)} />}
    </>
  );
};
