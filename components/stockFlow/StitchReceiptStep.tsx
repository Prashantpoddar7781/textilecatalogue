import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, Send, X } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  FlowPhoto,
  FlowStitchReceipt,
  FlowStitchReceiptRow,
  FlowStitching,
  FlowStitchingRow,
  StitchLineView,
  flowDate,
  flowMoney,
  flowQty
} from '../../utils/stockFlowCost';
import { costingFromRows, saveCatalogueDraft } from '../../utils/stockFlowExport';
import {
  Card,
  CarriedPhotos,
  Chip,
  DesignCostTable,
  DesignPhotos,
  Field,
  FocusBanner,
  ListHeader,
  ListRow,
  Notice,
  NumInput,
  PhotoPicker,
  PickerSheet,
  SaveBar,
  inputClass,
  numText,
  toNum,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

interface LineDraft {
  pcs: string;
  finalPhotos: FlowPhoto[];
}

export const StitchReceiptStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return (
      <StitchReceiptForm
        key={editId || 'new'}
        editId={editId}
        focusKey={params.get('design')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <StitchReceiptList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const StitchReceiptList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowStitchReceiptRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.stitchReceipts().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.stitchReceiptNo} ${row.stitchNo} ${row.stitcherName} ${row.designs.join(' ')}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New receipt" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No stitching receipt yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Ready ${row.stitchReceiptNo} · ${row.stitcherName}`}
            subtitle={`${flowDate(row.receiptDate)} · Stitching ${row.stitchNo} · ${row.designs.join(', ')}`}
            stats={[
              { label: 'Pcs', value: flowQty(row.totalPcs), tone: 'teal' },
              ...(row.exportedCount < row.designs.length
                ? [{ label: 'To catalogue', value: String(row.designs.length - row.exportedCount), tone: 'amber' as const }]
                : [{ label: 'In catalogue', value: 'all' }])
            ]}
            share={{ step: 'stitch-receipt', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

/** Opens the catalogue upload with this design's final photo, stock and cost. */
async function exportToCatalogue(receiptId: string, lineId: string, line: StitchLineView, pcs: number, photo: FlowPhoto, stitcherName: string) {
  await stockFlowApi.markStitchExported(receiptId, lineId).catch(() => undefined);
  saveCatalogueDraft({
    name: line.designName,
    image: photo.url,
    stockQuantity: Math.round(pcs),
    stockUnit: 'pcs',
    costingDetails: costingFromRows(line.finalRows, line.khataName, stitcherName)
  });
  window.location.href = '/';
}

const StitchReceiptForm: React.FC<{
  editId: string | null;
  focusKey: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, focusKey, meta, onDone }) => {
  const [showAll, setShowAll] = useState(false);
  const [saved, setSaved] = useState<FlowStitchReceipt | null>(null);
  const [stitching, setStitching] = useState<FlowStitching | null>(null);
  const [receiptDate, setReceiptDate] = useState(todayIso());
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [drafts, setDrafts] = useState<Record<string, LineDraft>>({});
  const [loading, setLoading] = useState(Boolean(editId));
  const [picking, setPicking] = useState(false);
  const [pickRows, setPickRows] = useState<FlowStitchingRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState('');
  const [askExport, setAskExport] = useState<FlowStitchReceipt | null>(null);
  const [error, setError] = useState('');

  const load = async (id: string) => {
    const { stitchReceipt } = await stockFlowApi.stitchReceipt(id);
    setSaved(stitchReceipt);
    setStitching(stitchReceipt.stitching);
    setReceiptDate(stitchReceipt.receiptDate);
    setRemark(stitchReceipt.remark || '');
    setPhotos(stitchReceipt.photos || []);
    setDrafts(Object.fromEntries(stitchReceipt.lines.map(line => [line.stitchLineId, { pcs: numText(line.pcs), finalPhotos: line.finalPhotos }])));
    return stitchReceipt;
  };

  useEffect(() => {
    if (!editId) return;
    load(editId)
      .catch(err => setError(err.message || 'Could not load this receipt.'))
      .finally(() => setLoading(false));
  }, [editId]);

  const importStitching = async (stitchingId: string) => {
    setPicking(false);
    setLoading(true);
    setError('');
    try {
      const { stitching: loaded } = await stockFlowApi.stitching(stitchingId);
      setStitching(loaded);
      setDrafts(Object.fromEntries(loaded.lines.filter(line => line.pendingPcs > 0).map(line => [line.id, { pcs: numText(line.pendingPcs), finalPhotos: [] }])));
    } catch (err: any) {
      setError(err.message || 'Could not load that stitching.');
    } finally {
      setLoading(false);
    }
  };

  const openPicker = () => {
    setPicking(true);
    setPickRows(null);
    stockFlowApi.stitchings(true).then(res => setPickRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const setDraft = (lineId: string, patch: Partial<LineDraft>) =>
    setDrafts(prev => ({ ...prev, [lineId]: { pcs: '', finalPhotos: [], ...prev[lineId], ...patch } }));

  const computed = useMemo(() => {
    if (!stitching) return null;
    const all = stitching.lines
      .filter(line => line.pendingPcs > 0 || drafts[line.id])
      .map(line => {
        const draft = drafts[line.id] || { pcs: '', finalPhotos: [] };
        const now = toNum(draft.pcs);
        return { line, draft, now, over: now > line.pendingPcs + 0.0001, value: Math.round(now * line.finalCost * 100) / 100 };
      });
    const focusLineId = focusKey ? focusKey.split(':')[1] : '';
    const focusStitchLineId = saved?.lines.find(row => row.id === focusLineId)?.stitchLineId;
    const focused = !showAll && focusStitchLineId ? all.find(row => row.line.id === focusStitchLineId) : undefined;
    const lines = focused ? [focused] : all;
    return {
      focused,
      others: all.filter(row => row.now > 0).length - 1,
      lines,
      totalPcs: lines.reduce((acc, row) => acc + row.now, 0),
      totalValue: Math.round(lines.reduce((acc, row) => acc + row.value, 0) * 100) / 100
    };
  }, [stitching, drafts, saved, focusKey, showAll]);

  const save = async () => {
    if (!stitching) return;
    setSaving(true);
    setError('');
    try {
      const { stitchReceipt } = await stockFlowApi.saveStitchReceipt(saved?.id || editId, {
        stitchingId: stitching.id,
        receiptDate,
        remark,
        photos,
        lines: stitching.lines.map(line => ({
          stitchLineId: line.id,
          pcs: toNum(drafts[line.id]?.pcs),
          finalPhotos: drafts[line.id]?.finalPhotos || []
        }))
      });
      const fresh = await load(stitchReceipt.id);
      if (!editId && !saved) window.history.replaceState(null, '', `${window.location.pathname}?edit=${stitchReceipt.id}`);
      if (fresh.lines.some(line => !line.exportedAt)) setAskExport(fresh);
      else onDone();
    } catch (err: any) {
      setError(err.message || 'Could not save.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!saved || !window.confirm(`Delete stitching receipt ${saved.stitchReceiptNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deleteStitchReceipt(saved.id);
      onDone();
    } catch (err: any) {
      setError(err.message || 'Could not delete.');
    } finally {
      setDeleting(false);
    }
  };

  const sendLine = async (receipt: FlowStitchReceipt, stitchLineId: string) => {
    const savedLine = receipt.lines.find(line => line.stitchLineId === stitchLineId);
    const line = receipt.stitching.lines.find(row => row.id === stitchLineId);
    const photo = savedLine?.finalPhotos[0];
    if (!savedLine || !line || !photo) return;
    setExporting(savedLine.id);
    await exportToCatalogue(receipt.id, savedLine.id, line, savedLine.pcs, photo, receipt.stitching.stitcherName);
  };

  if (loading) return <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-teal-700" />;

  const picker = picking && (
    <PickerSheet
      title="Import stitching (step 6)"
      loading={!pickRows}
      empty="No stitching with pcs still to receive."
      rows={(pickRows || []).map(row => ({
        id: row.id,
        title: `Stitching ${row.stitchNo} · ${row.stitcherName}`,
        subtitle: `${flowDate(row.stitchDate)} · ${row.designs.join(', ')}`,
        badge: `${flowQty(row.pendingPcs)} pending`,
        thumb: row.thumb,
        search: `${row.stitchNo} ${row.stitcherName} ${row.designs.join(' ')}`
      }))}
      onPick={id => { void importStitching(id); }}
      onClose={() => setPicking(false)}
    />
  );

  if (!stitching || !computed) {
    return (
      <>
        <Notice error={error} />
        <Card>
          <p className="mb-3 text-sm font-semibold text-slate-600">
            Pick the stitching that is coming back. Each design, its photos and its full cost come in.
          </p>
          <button
            type="button"
            onClick={openPicker}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
          >
            <Download className="h-5 w-5" /> Import stitching
          </button>
        </Card>
        {picker}
      </>
    );
  }

  return (
    <>
      <Notice error={error} />
      {computed?.focused && (
        <FocusBanner designName={computed.focused.line.designName} others={computed.others} onShowAll={() => setShowAll(true)} />
      )}
      <Card
        title={saved ? `Stitching receipt ${saved.stitchReceiptNo}` : `Stitching receipt ${meta?.nextStitchReceiptNo || ''}`}
        right={!editId && !saved && (
          <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">Change stitching</button>
        )}
      >
        <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">Stitching {stitching.stitchNo} · {stitching.stitcherName}</p>
          <p className="text-xs font-semibold text-teal-800">{flowDate(stitching.stitchDate)} · {flowQty(stitching.totalPcs)} pcs given</p>
        </div>
        <Field label="Receipt date">
          <input type="date" className={inputClass} value={receiptDate} onChange={event => setReceiptDate(event.target.value)} />
        </Field>
        <div className="mt-3 space-y-3">
          <CarriedPhotos groups={[{ from: 'Stitching', photos: stitching.photos }]} />
          <PhotoPicker photos={photos} onChange={setPhotos} label="Photo of the lot received" />
        </div>
      </Card>

      {computed.lines.map(({ line, draft, now, over }) => {
        const savedLine = saved?.lines.find(row => row.stitchLineId === line.id);
        return (
          <Card
            key={line.id}
            title={line.designName}
            right={savedLine?.exportedAt ? <Chip tone="emerald">In catalogue</Chip> : <span className="text-xs font-bold text-slate-500">{line.khataName}</span>}
          >
            <DesignPhotos photos={[
              ...line.photos,
              ...line.linePhotos.map(photo => ({ ...photo, from: 'Jharkan / stitching design' }))
            ]} />
            <div className="my-2 flex flex-wrap gap-1.5">
              <Chip>Given {flowQty(line.pcs)}</Chip>
              {line.receivedPcs > 0 && <Chip>Earlier {flowQty(line.receivedPcs)}</Chip>}
              <Chip tone="amber">Pending {flowQty(Math.max(0, line.pendingPcs - now))}</Chip>
            </div>
            <div className={`rounded-xl p-2.5 ${over ? 'bg-rose-50' : 'bg-slate-50'}`}>
              <Field label={`Ready pcs received · ${flowQty(line.pendingPcs)} pending`}>
                <NumInput value={draft.pcs} onChange={value => setDraft(line.id, { pcs: value })} />
              </Field>
              {over && <p className="mt-1 text-xs font-bold text-rose-700">More than the {flowQty(line.pendingPcs)} pcs pending.</p>}
            </div>
            <div className="mt-3">
              <PhotoPicker
                label="Final photo of the finished design (goes to the catalogue)"
                photos={draft.finalPhotos}
                onChange={next => setDraft(line.id, { finalPhotos: next })}
              />
            </div>
            <div className="mt-3">
              <DesignCostTable rows={line.finalRows} total={line.finalCost} totalLabel="Cost of one suit" />
            </div>
            {now > 0 && (
              <p className="mt-1.5 text-right text-xs font-bold text-slate-500">
                {flowQty(now)} pcs ready · stock value {flowMoney(Math.round(now * line.finalCost * 100) / 100)}
              </p>
            )}
            {saved && savedLine && !savedLine.exportedAt && (
              <button
                type="button"
                disabled={!savedLine.finalPhotos.length || Boolean(exporting)}
                onClick={() => { void sendLine(saved, line.id); }}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-teal-700 py-2.5 text-sm font-black text-teal-800 disabled:border-slate-200 disabled:text-slate-400"
              >
                <Send className="h-4 w-4" />
                {savedLine.finalPhotos.length ? 'Export design and stock to catalogue' : 'Add the final photo and save to export'}
              </button>
            )}
          </Card>
        );
      })}

      <Card title="Ready stock">
        <div className="space-y-1.5 text-sm">
          {computed.lines.filter(row => row.now > 0).map(({ line, now }) => (
            <div key={line.id} className="flex justify-between gap-2">
              <span className="font-semibold text-slate-700">{line.designName} · {flowQty(now)} pcs</span>
              <span className="shrink-0 font-black tabular-nums text-teal-800">{flowMoney(line.finalCost)}/pc</span>
            </div>
          ))}
          <div className="flex justify-between border-t pt-1.5">
            <span className="font-black text-slate-900">{flowQty(computed.totalPcs)} pcs ready</span>
            <span className="font-black tabular-nums">{flowMoney(computed.totalValue)}</span>
          </div>
        </div>
      </Card>

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>

      <SaveBar
        saving={saving}
        deleting={deleting}
        label={saved ? 'Update receipt' : 'Save receipt'}
        onSave={save}
        onDelete={saved ? remove : undefined}
        share={saved ? { step: 'stitch-receipt', id: saved.id } : null}
      />
      {picker}
      {askExport && (
        <ExportDialog
          receipt={askExport}
          exporting={exporting}
          onExport={stitchLineId => { void sendLine(askExport, stitchLineId); }}
          onClose={() => { setAskExport(null); onDone(); }}
        />
      )}
    </>
  );
};

const ExportDialog: React.FC<{
  receipt: FlowStitchReceipt;
  exporting: string;
  onExport: (stitchLineId: string) => void;
  onClose: () => void;
}> = ({ receipt, exporting, onExport, onClose }) => {
  const pending = receipt.lines.filter(line => !line.exportedAt);
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:items-center md:justify-center">
      <div className="flex max-h-[85vh] w-full flex-col rounded-t-3xl bg-white md:max-w-lg md:rounded-3xl">
        <div className="flex items-start justify-between gap-2 border-b px-4 py-3">
          <div>
            <p className="text-base font-black text-slate-900">Design ready</p>
            <p className="text-xs font-semibold text-slate-500">Export this design and its stock to the catalogue home screen?</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {pending.map(line => {
            const view = receipt.stitching.lines.find(row => row.id === line.stitchLineId);
            const photo = line.finalPhotos[0];
            return (
              <div key={line.id} className="flex items-center gap-3 rounded-2xl border border-slate-200 p-2.5">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                  {photo && <img src={photo.thumb || photo.url} alt="" className="h-full w-full object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-black text-slate-900">{line.designName}</p>
                  <p className="text-xs font-semibold text-slate-500">
                    {flowQty(line.pcs)} pcs{view ? ` · ${flowMoney(view.finalCost)}/pc` : ''}
                  </p>
                  {!photo && <p className="text-[11px] font-bold text-amber-700">Add the final photo to export.</p>}
                </div>
                <button
                  type="button"
                  disabled={!photo || Boolean(exporting)}
                  onClick={() => onExport(line.stitchLineId)}
                  className="shrink-0 rounded-xl bg-teal-700 px-3 py-2 text-xs font-black text-white disabled:opacity-40"
                >
                  {exporting === line.id ? 'Opening…' : 'Yes, export'}
                </button>
              </div>
            );
          })}
        </div>
        <div className="border-t p-3 safe-area-bottom">
          <button type="button" onClick={onClose} className="w-full rounded-2xl border border-slate-200 py-3 text-sm font-black text-slate-700">
            Not now
          </button>
        </div>
      </div>
    </div>
  );
};
