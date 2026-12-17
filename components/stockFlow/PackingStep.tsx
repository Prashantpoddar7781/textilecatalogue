import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, Plus, X } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  FlowPacking,
  FlowPackingRow,
  FlowPhoto,
  PACKING_TYPES,
  ReadyUnit,
  flowDate,
  flowMoney,
  flowQty,
  newFlowId,
  packingRows,
  pieceWord,
  round2
} from '../../utils/stockFlowCost';
import {
  Card,
  Chip,
  DesignCostTable,
  DesignPhotos,
  Field,
  ListHeader,
  ListRow,
  Notice,
  NumInput,
  PhotoPicker,
  SaveBar,
  FocusBanner,
  UnitPickSheet,
  inputClass,
  numText,
  toNum,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

const OTHER = '__other';

interface PackDraft {
  id: string;
  type: string;
  other: boolean;
  cost: string;
}

interface LineDraft {
  unit: ReadyUnit;
  packings: PackDraft[];
}

const blankPack = (type = 'NAKED'): PackDraft => ({ id: newFlowId(), type, other: false, cost: '' });

export const PackingStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return (
      <PackingForm
        key={editId || 'new'}
        editId={editId}
        focusKey={params.get('design')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <PackingList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const PackingList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowPackingRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.packings().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.packingNo} ${row.designs.join(' ')}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New packing" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No packing yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Packing ${row.packingNo}`}
            subtitle={`${flowDate(row.packingDate)} · ${row.designs.join(', ')}`}
            stats={[
              { label: 'Pcs', value: flowQty(row.totalPcs), tone: 'teal' },
              { label: 'Packing', value: flowMoney(row.totalCost) },
              { label: 'Stock value', value: flowMoney(row.stockValue) }
            ]}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const PackingForm: React.FC<{
  editId: string | null;
  focusKey: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, focusKey, meta, onDone }) => {
  const [showAll, setShowAll] = useState(false);
  const [saved, setSaved] = useState<FlowPacking | null>(null);
  const [packingDate, setPackingDate] = useState(todayIso());
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [loading, setLoading] = useState(Boolean(editId));
  const [picking, setPicking] = useState(false);
  const [stock, setStock] = useState<ReadyUnit[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const typeOptions = useMemo(() => {
    const seen = new Set(PACKING_TYPES);
    const extra = (meta?.packingTypes || []).filter(type => type && !seen.has(type.toUpperCase()));
    return [...PACKING_TYPES, ...extra];
  }, [meta]);

  useEffect(() => {
    if (!editId) return;
    stockFlowApi.packing(editId)
      .then(({ packing }) => {
        setSaved(packing);
        setPackingDate(packing.packingDate);
        setRemark(packing.remark || '');
        setPhotos(packing.photos || []);
        setLines(packing.lines.filter(line => line.unit).map(line => ({
          unit: line.unit as ReadyUnit,
          packings: line.packings.length
            ? line.packings.map(row => ({ id: newFlowId(), type: row.type, other: false, cost: numText(row.cost) }))
            : [blankPack()]
        })));
      })
      .catch(err => setError(err.message || 'Could not load this packing.'))
      .finally(() => setLoading(false));
  }, [editId]);

  const openPicker = () => {
    setPicking(true);
    setStock(null);
    stockFlowApi.packingStock()
      .then(res => setStock(res.rows.filter(unit => !lines.some(line => line.unit.key === unit.key))))
      .catch(err => { setError(err.message); setPicking(false); });
  };

  const patchLine = (key: string, fn: (line: LineDraft) => LineDraft) =>
    setLines(prev => prev.map(line => (line.unit.key === key ? fn(line) : line)));
  const patchPack = (key: string, id: string, patch: Partial<PackDraft>) =>
    patchLine(key, line => ({ ...line, packings: line.packings.map(row => (row.id === id ? { ...row, ...patch } : row)) }));

  const computed = useMemo(() => {
    const all = lines.map(line => {
      const cost = packingRows(line.unit, line.packings.map(row => ({ type: row.type.trim().toUpperCase(), cost: toNum(row.cost) })));
      return { line, cost };
    });
    const focused = !showAll && focusKey ? all.find(row => row.line.unit.key === focusKey) : undefined;
    const rows = focused ? [focused] : all;
    return {
      focused,
      others: all.length - 1,
      rows,
      totalPcs: rows.reduce((acc, row) => acc + row.line.unit.pcs, 0),
      packingCost: round2(rows.reduce((acc, row) => acc + row.cost.packingPerPc * row.line.unit.pcs, 0)),
      stockValue: round2(rows.reduce((acc, row) => acc + row.cost.total * row.line.unit.pcs, 0))
    };
  }, [lines, focusKey, showAll]);

  const sameForAll = (source: LineDraft) => {
    setLines(prev => prev.map(line => ({ ...line, packings: source.packings.map(row => ({ ...row, id: newFlowId() })) })));
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.savePacking(saved?.id || editId, {
        packingDate,
        remark,
        photos,
        lines: lines.map(line => ({
          photoReceiptId: line.unit.photoReceiptId,
          photoReceiptLineId: line.unit.photoReceiptLineId,
          packings: line.packings.map(row => ({ type: row.type, cost: toNum(row.cost) }))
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
    if (!saved || !window.confirm(`Delete packing ${saved.packingNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deletePacking(saved.id);
      onDone();
    } catch (err: any) {
      setError(err.message || 'Could not delete.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-teal-700" />;

  const sheet = picking && (
    <UnitPickSheet
      title="Import designs with photo done (step 9)"
      loading={!stock}
      units={stock || []}
      empty="No design is waiting for packing. Save its photo receipt (step 9) first."
      confirmLabel="Import"
      onConfirm={list => {
        setLines(prev => [...prev, ...list.map(unit => ({ unit, packings: [blankPack()] }))]);
        setPicking(false);
      }}
      onClose={() => setPicking(false)}
    />
  );

  if (!lines.length && !saved) {
    return (
      <>
        <Notice error={error} />
        <Card>
          <p className="mb-3 text-sm font-semibold text-slate-600">
            Import the designs whose photo is done. Each one brings its photos, pcs and the full cost so far. Then add the packing type and its cost per pc.
          </p>
          <button
            type="button"
            onClick={openPicker}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
          >
            <Download className="h-5 w-5" /> Import designs
          </button>
        </Card>
        {sheet}
      </>
    );
  }

  return (
    <>
      <Notice error={error} />
      {computed.focused && (
        <FocusBanner designName={computed.focused.line.unit.designName} others={computed.others} onShowAll={() => setShowAll(true)} />
      )}
      <Card
        title={saved ? `Packing ${saved.packingNo}` : `Packing ${meta?.nextPackingNo || ''}`}
        right={!computed.focused && <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">+ Import designs</button>}
      >
        <Field label="Packing date">
          <input type="date" className={inputClass} value={packingDate} onChange={event => setPackingDate(event.target.value)} />
        </Field>
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
          Type the packing cost for one piece (per pc), not for the whole lot.
        </p>
      </Card>

      {computed.rows.map(({ line, cost }) => (
        <Card
          key={line.unit.key}
          title={line.unit.designName}
          right={(
            <button
              type="button"
              onClick={() => setLines(prev => prev.filter(row => row.unit.key !== line.unit.key))}
              className="rounded-full p-1 text-rose-600"
              aria-label="Remove design"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        >
          <DesignPhotos photos={[
            ...line.unit.shootPhotos.map(photo => ({ ...photo, from: 'Photoshoot' })),
            ...line.unit.designPhotos
          ]} />
          <div className="my-2 flex flex-wrap gap-1.5">
            <Chip tone="teal">{flowQty(line.unit.pcs)} pcs</Chip>
            <Chip>Photo {flowMoney(line.unit.photoPerPc)}/pc</Chip>
            {line.unit.bottomPending && <Chip tone="rose">Bottom cost pending</Chip>}
          </div>
          <div className="rounded-xl bg-slate-50 p-2.5">
            <div className="mb-1 grid grid-cols-[1fr_7.5rem_2rem] gap-2 text-[11px] font-black uppercase tracking-wide text-slate-500">
              <span>Packing type</span>
              <span className="text-right">Cost per pc</span>
              <span />
            </div>
            <div className="space-y-2">
              {line.packings.map(row => {
                const listed = !row.other && typeOptions.includes(row.type);
                return (
                  <div key={row.id} className="grid grid-cols-[1fr_7.5rem_2rem] items-start gap-2">
                    <div className="space-y-1.5">
                      <select
                        className={inputClass}
                        value={listed ? row.type : OTHER}
                        onChange={event => {
                          const value = event.target.value;
                          if (value === OTHER) patchPack(line.unit.key, row.id, { other: true, type: '' });
                          else patchPack(line.unit.key, row.id, { other: false, type: value });
                        }}
                      >
                        {typeOptions.map(type => <option key={type} value={type}>{type}</option>)}
                        <option value={OTHER}>Other…</option>
                      </select>
                      {!listed && (
                        <input
                          className={inputClass}
                          placeholder="Type the packing name"
                          value={row.type}
                          onChange={event => patchPack(line.unit.key, row.id, { type: event.target.value.toUpperCase() })}
                        />
                      )}
                    </div>
                    <NumInput value={row.cost} placeholder="₹ / pc" onChange={value => patchPack(line.unit.key, row.id, { cost: value })} />
                    <button
                      type="button"
                      disabled={line.packings.length < 2}
                      onClick={() => patchLine(line.unit.key, current => ({ ...current, packings: current.packings.filter(item => item.id !== row.id) }))}
                      className="mt-2 rounded-full p-1 text-slate-400 disabled:opacity-30"
                      aria-label="Remove packing"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => patchLine(line.unit.key, current => ({ ...current, packings: [...current.packings, blankPack('FOAM')] }))}
                className="flex items-center gap-1 text-xs font-black text-teal-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add packing type
              </button>
              {lines.length > 1 && !computed.focused && (
                <button type="button" onClick={() => sameForAll(line)} className="text-xs font-black text-slate-600 underline">
                  Same packing on all designs
                </button>
              )}
            </div>
          </div>
          <div className="mt-3">
            <DesignCostTable rows={cost.rows} total={cost.total} totalLabel={`Final cost of one ${pieceWord(line.unit.flowKind)}`} />
          </div>
          <p className="mt-1.5 text-right text-xs font-bold text-slate-500">
            {flowQty(line.unit.pcs)} pcs · stock value {flowMoney(round2(cost.total * line.unit.pcs))}
          </p>
        </Card>
      ))}

      <Card title="Packed stock">
        <div className="space-y-1.5 text-sm">
          {computed.rows.map(({ line, cost }) => (
            <div key={line.unit.key} className="flex justify-between gap-2">
              <span className="font-semibold text-slate-700">{line.unit.designName} · {flowQty(line.unit.pcs)} pcs</span>
              <span className="shrink-0 font-black tabular-nums text-teal-800">{flowMoney(cost.total)}/pc</span>
            </div>
          ))}
          <div className="flex justify-between border-t pt-1.5">
            <span className="font-semibold text-slate-600">Packing cost</span>
            <span className="font-black tabular-nums">{flowMoney(computed.packingCost)}</span>
          </div>
          <div className="flex justify-between">
            <span className="font-black text-slate-900">{flowQty(computed.totalPcs)} pcs packed</span>
            <span className="font-black tabular-nums text-teal-800">{flowMoney(computed.stockValue)}</span>
          </div>
        </div>
      </Card>

      <Card title="Remark and photo">
        <textarea className={`${inputClass} min-h-[64px]`} value={remark} onChange={event => setRemark(event.target.value)} />
        <div className="mt-3"><PhotoPicker photos={photos} onChange={setPhotos} label="Photo of the packed lot" compact /></div>
      </Card>

      <SaveBar
        saving={saving}
        deleting={deleting}
        label={saved ? 'Update packing' : 'Save packing'}
        onSave={save}
        onDelete={saved ? remove : undefined}
      />
      {sheet}
    </>
  );
};
