import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  FlowPhoto,
  FlowPhotoReceipt,
  FlowPhotoReceiptRow,
  FlowPhotoSendRow,
  PhotoSource,
  flowDate,
  flowMoney,
  flowQty,
  photoRows,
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
  PickerSheet,
  FocusBanner,
  SaveBar,
  inputClass,
  numText,
  toNum,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

interface LineDraft {
  on: boolean;
  photoCost: string;
  photos: FlowPhoto[];
}

export const PhotoReceiptStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return (
      <PhotoReceiptForm
        key={editId || `new-${params.get('lot') || ''}`}
        editId={editId}
        lotId={params.get('lot')}
        focusKey={params.get('design')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <PhotoReceiptList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const PhotoReceiptList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowPhotoReceiptRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.photoReceipts().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.photoReceiptNo} ${row.sendNo} ${row.photographerName} ${row.designs.join(' ')}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ Photos received" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No photo received yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Photo receipt ${row.photoReceiptNo}${row.photographerName ? ` · ${row.photographerName}` : ''}`}
            subtitle={`${flowDate(row.receiptDate)} · Lot ${row.sendNo} · ${row.designs.join(', ')}`}
            stats={[
              { label: 'Pcs', value: flowQty(row.totalPcs), tone: 'teal' },
              { label: 'Photo cost', value: flowMoney(row.totalCost) },
              ...(row.packedCount < row.designs.length
                ? [{ label: 'To pack', value: String(row.designs.length - row.packedCount), tone: 'amber' as const }]
                : [{ label: 'Packed', value: 'all' }])
            ]}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const PhotoReceiptForm: React.FC<{
  editId: string | null;
  lotId: string | null;
  focusKey: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, lotId, focusKey, meta, onDone }) => {
  const [showAll, setShowAll] = useState(false);
  const [saved, setSaved] = useState<FlowPhotoReceipt | null>(null);
  const [source, setSource] = useState<PhotoSource | null>(null);
  const [receiptDate, setReceiptDate] = useState(todayIso());
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [drafts, setDrafts] = useState<Record<string, LineDraft>>({});
  const [splitTotal, setSplitTotal] = useState('');
  const [loading, setLoading] = useState(Boolean(editId || lotId));
  const [picking, setPicking] = useState(false);
  const [pickRows, setPickRows] = useState<FlowPhotoSendRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!editId) return;
    stockFlowApi.photoReceipt(editId)
      .then(({ photoReceipt }) => {
        setSaved(photoReceipt);
        setSource(photoReceipt.source);
        setReceiptDate(photoReceipt.receiptDate);
        setRemark(photoReceipt.remark || '');
        setPhotos(photoReceipt.photos || []);
        const next: Record<string, LineDraft> = {};
        for (const line of photoReceipt.source.lines) {
          const savedLine = photoReceipt.lines.find(row => row.sendLineId === line.sendLineId);
          next[line.sendLineId] = savedLine
            ? { on: true, photoCost: numText(savedLine.photoCost), photos: savedLine.photos }
            : { on: false, photoCost: '', photos: [] };
        }
        setDrafts(next);
      })
      .catch(err => setError(err.message || 'Could not load this photo receipt.'))
      .finally(() => setLoading(false));
  }, [editId]);

  const importLot = async (photoSendId: string) => {
    setPicking(false);
    setLoading(true);
    setError('');
    try {
      const { source: loaded } = await stockFlowApi.photoSource(photoSendId);
      setSource(loaded);
      setDrafts(Object.fromEntries(loaded.lines.map(line => [line.sendLineId, { on: true, photoCost: '', photos: [] }])));
    } catch (err: any) {
      setError(err.message || 'Could not load that lot.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!editId && lotId) void importLot(lotId);
  }, [editId, lotId]);

  const openPicker = () => {
    setPicking(true);
    setPickRows(null);
    stockFlowApi.photoSends(true).then(res => setPickRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const setDraft = (id: string, patch: Partial<LineDraft>) =>
    setDrafts(prev => ({ ...prev, [id]: { on: true, photoCost: '', photos: [], ...prev[id], ...patch } }));

  const computed = useMemo(() => {
    if (!source) return null;
    const all = source.lines.map(line => {
      const draft = drafts[line.sendLineId] || { on: false, photoCost: '', photos: [] };
      const cost = photoRows(line.unit, toNum(draft.photoCost));
      return { line, draft, cost };
    });
    const focused = !showAll && focusKey ? all.find(row => row.line.unit.key === focusKey) : undefined;
    const lines = focused ? [focused] : all;
    const on = lines.filter(row => row.draft.on);
    return {
      focused,
      others: all.length - 1,
      lines,
      onCount: on.length,
      onPcs: on.reduce((acc, row) => acc + row.line.unit.pcs, 0),
      totalCost: round2(on.reduce((acc, row) => acc + toNum(row.draft.photoCost), 0)),
      stockValue: round2(on.reduce((acc, row) => acc + row.cost.total * row.line.unit.pcs, 0))
    };
  }, [source, drafts, focusKey, showAll]);

  const split = () => {
    if (!computed || !computed.onPcs) return;
    const total = toNum(splitTotal);
    const on = computed.lines.filter(row => row.draft.on);
    let used = 0;
    const next = { ...drafts };
    on.forEach((row, index) => {
      const share = index === on.length - 1 ? round2(total - used) : round2(total * row.line.unit.pcs / computed.onPcs);
      used = round2(used + share);
      next[row.line.sendLineId] = { ...row.draft, photoCost: numText(share) };
    });
    setDrafts(next);
  };

  const save = async () => {
    if (!source) return;
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.savePhotoReceipt(saved?.id || editId, {
        photoSendId: source.photoSend.id,
        receiptDate,
        remark,
        photos,
        lines: source.lines
          .filter(line => drafts[line.sendLineId]?.on)
          .map(line => ({
            sendLineId: line.sendLineId,
            photoCost: toNum(drafts[line.sendLineId]?.photoCost),
            photos: drafts[line.sendLineId]?.photos || []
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
    if (!saved || !window.confirm(`Delete photo receipt ${saved.photoReceiptNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deletePhotoReceipt(saved.id);
      onDone();
    } catch (err: any) {
      setError(err.message || 'Could not delete.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-teal-700" />;

  const picker = picking && (
    <PickerSheet
      title="Import lot sent for photo (step 8)"
      loading={!pickRows}
      empty="No lot with photos still to come back."
      rows={(pickRows || []).map(row => ({
        id: row.id,
        title: `Lot ${row.sendNo}${row.photographerName ? ` · ${row.photographerName}` : ''}`,
        subtitle: `${flowDate(row.sendDate)} · ${row.designs.join(', ')}`,
        badge: `${row.pendingCount} pending`,
        thumb: row.thumb,
        search: `${row.sendNo} ${row.photographerName} ${row.designs.join(' ')}`
      }))}
      onPick={id => { void importLot(id); }}
      onClose={() => setPicking(false)}
    />
  );

  if (!source || !computed) {
    return (
      <>
        <Notice error={error} />
        <Card>
          <p className="mb-3 text-sm font-semibold text-slate-600">
            Pick the lot that came back from the photographer. Each design comes in with its pcs, final photo and cost so far.
          </p>
          <button
            type="button"
            onClick={openPicker}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
          >
            <Download className="h-5 w-5" /> Import photo lot
          </button>
        </Card>
        {picker}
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
        title={saved ? `Photo receipt ${saved.photoReceiptNo}` : `Photo receipt ${meta?.nextPhotoReceiptNo || ''}`}
        right={!saved && (
          <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">Change lot</button>
        )}
      >
        <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">
            Lot {source.photoSend.sendNo}{source.photoSend.photographerName ? ` · ${source.photoSend.photographerName}` : ''}
          </p>
          <p className="text-xs font-semibold text-teal-800">Sent {flowDate(source.photoSend.sendDate)} · {source.lines.length} design{source.lines.length === 1 ? '' : 's'}</p>
        </div>
        <Field label="Date photos received">
          <input type="date" className={inputClass} value={receiptDate} onChange={event => setReceiptDate(event.target.value)} />
        </Field>
        <div className={`mt-3 rounded-xl bg-slate-50 p-2.5 ${computed.focused ? 'hidden' : ''}`}>
          <span className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500">
            One bill for the whole lot? Split it by pcs
          </span>
          <div className="flex gap-2">
            <NumInput value={splitTotal} onChange={setSplitTotal} placeholder="Total photo cost" />
            <button
              type="button"
              disabled={!toNum(splitTotal) || !computed.onPcs}
              onClick={split}
              className="shrink-0 rounded-xl bg-teal-700 px-4 text-sm font-black text-white disabled:opacity-40"
            >
              Split
            </button>
          </div>
        </div>
      </Card>

      {computed.lines.map(({ line, draft, cost }) => {
        const unit = line.unit;
        const packed = saved?.lines.find(row => row.sendLineId === line.sendLineId)?.packed;
        return (
          <Card
            key={line.sendLineId}
            title={unit.designName}
            right={(
              <label className="flex items-center gap-2 text-xs font-black text-slate-700">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-teal-700"
                  checked={draft.on}
                  disabled={packed}
                  onChange={event => setDraft(line.sendLineId, { on: event.target.checked })}
                />
                {packed ? 'Packed' : 'Received'}
              </label>
            )}
          >
            <DesignPhotos photos={unit.designPhotos} />
            <div className="my-2 flex flex-wrap gap-1.5">
              <Chip tone="teal">{flowQty(unit.pcs)} pcs</Chip>
              <Chip>{unit.stitcherName}</Chip>
              {unit.challanNo && <Chip>Ch {unit.challanNo}</Chip>}
              {unit.bottomPending && <Chip tone="rose">Bottom cost pending</Chip>}
            </div>
            {draft.on ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Photo cost (total of this design)">
                    <NumInput value={draft.photoCost} onChange={value => setDraft(line.sendLineId, { photoCost: value })} />
                  </Field>
                  <div>
                    <span className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500">Photo cost per pc</span>
                    <div className="rounded-xl bg-slate-100 px-3 py-2.5 text-right text-base font-black tabular-nums text-teal-800">
                      {flowMoney(cost.perPc)}
                    </div>
                  </div>
                </div>
                <p className="mt-1 text-[11px] font-semibold text-slate-500">
                  {flowMoney(toNum(draft.photoCost))} ÷ {flowQty(unit.pcs)} pcs
                </p>
                <div className="mt-3">
                  <PhotoPicker
                    label="Photos from the photographer"
                    photos={draft.photos}
                    onChange={next => setDraft(line.sendLineId, { photos: next })}
                    compact
                  />
                </div>
                <div className="mt-3">
                  <DesignCostTable rows={cost.rows} total={cost.total} totalLabel={`Cost of one ${pieceWord(unit.flowKind)} so far`} />
                </div>
              </>
            ) : (
              <p className="text-xs font-bold text-amber-700">Photo not back yet. Tick Received when it comes.</p>
            )}
          </Card>
        );
      })}

      <Card title="Total">
        <div className="space-y-1.5 text-sm">
          <div className="flex justify-between"><span className="font-semibold text-slate-600">Designs received</span><span className="font-black">{computed.onCount} · {flowQty(computed.onPcs)} pcs</span></div>
          <div className="flex justify-between"><span className="font-semibold text-slate-600">Photo cost</span><span className="font-black tabular-nums">{flowMoney(computed.totalCost)}</span></div>
          <div className="flex justify-between border-t pt-1.5"><span className="font-black text-slate-900">Stock value so far</span><span className="font-black tabular-nums text-teal-800">{flowMoney(computed.stockValue)}</span></div>
        </div>
      </Card>

      <Card title="Remark and lot photo">
        <textarea className={`${inputClass} min-h-[64px]`} value={remark} onChange={event => setRemark(event.target.value)} />
        <div className="mt-3"><PhotoPicker photos={photos} onChange={setPhotos} label="Photo of the bill / lot" compact /></div>
      </Card>

      <SaveBar
        saving={saving}
        deleting={deleting}
        label={saved ? 'Update photo receipt' : 'Save photo receipt'}
        onSave={save}
        onDelete={saved ? remove : undefined}
      />
      {picker}
    </>
  );
};
