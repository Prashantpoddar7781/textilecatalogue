import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, Plus, Trash2 } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  FlowCutting,
  FlowCuttingRow,
  FlowGreyPurchase,
  FlowGreyPurchaseRow,
  FlowMillReceipt,
  FlowMillReceiptRow,
  FlowPhoto,
  FlowSection,
  FLOW_SECTIONS,
  currentFlowKind,
  cutFromSarees,
  cuttingCost,
  defaultSuitPcs,
  flowDate,
  flowMoney,
  flowQty,
  lineMtrs,
  millReceiptCost,
  newFlowId,
  pieceWord,
  sareesFromCut,
  suitCuttingCost
} from '../../utils/stockFlowCost';
import {
  Card,
  CarriedPhotos,
  Field,
  ListHeader,
  ListRow,
  NameList,
  Notice,
  NumInput,
  PhotoPicker,
  PickerSheet,
  ReadValue,
  SaveBar,
  flowBase,
  inputClass,
  numText,
  toNum,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

type StepProps = { meta: StockFlowMeta | null; reloadMeta: () => void };

const Loading = () => <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-teal-700" />;

const Row: React.FC<{ label: string; value: string; strong?: boolean }> = ({ label, value, strong }) => (
  <div className="flex items-center justify-between gap-3 py-1.5">
    <span className={strong ? 'text-base font-black text-slate-900' : 'font-semibold text-slate-700'}>{label}</span>
    <span className={`tabular-nums ${strong ? 'text-xl font-black text-teal-800' : 'font-bold text-slate-900'}`}>{value}</span>
  </div>
);

const ImportCard: React.FC<{ text: string; label: string; onClick: () => void }> = ({ text, label, onClick }) => (
  <Card>
    <p className="mb-3 text-sm font-semibold text-slate-600">{text}</p>
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
    >
      <Download className="h-5 w-5" /> {label}
    </button>
  </Card>
);

function useSaveDelete(onDone: () => void) {
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const run = async (kind: 'save' | 'delete', action: () => Promise<unknown>) => {
    const setBusy = kind === 'save' ? setSaving : setDeleting;
    setBusy(true);
    setError('');
    try {
      await action();
      onDone();
    } catch (err: any) {
      setError(err.message || (kind === 'save' ? 'Could not save.' : 'Could not delete.'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };
  return { saving, deleting, error, setError, run };
}

// ---------- step 1: grey purchase ----------

export const GreyPurchaseStep: React.FC<StepProps> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  if (editId || params.get('new') === '1') {
    return <GreyForm key={editId || 'new'} editId={editId} meta={meta} onDone={() => { reloadMeta(); go({}); }} />;
  }
  return <GreyList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const GreyList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowGreyPurchaseRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.greyPurchases().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.greyNo} ${row.weaverName} ${row.quality || ''}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New grey" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No grey purchase yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Grey ${row.greyNo} · ${row.weaverName}`}
            subtitle={`${flowDate(row.purchaseDate)}${row.quality ? ` · ${row.quality}` : ''} · ${flowQty(row.takas)} takas · ${flowQty(row.mtrs)} m · ${flowMoney(row.totalCost)}`}
            stats={[
              { label: 'Per m', value: flowMoney(row.mtrs ? row.totalCost / row.mtrs : 0), tone: 'teal' },
              ...(row.pendingMtrs > 0
                ? [{ label: 'Not sent', value: `${flowQty(row.pendingMtrs)} m`, tone: 'amber' as const }]
                : [{ label: 'Sent to mill', value: 'all' }])
            ]}
            share={{ step: 'grey', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const GreyForm: React.FC<{ editId: string | null; meta: StockFlowMeta | null; onDone: () => void }> = ({ editId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowGreyPurchase | null>(null);
  const [weaverName, setWeaverName] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIso());
  const [quality, setQuality] = useState('');
  const [takas, setTakas] = useState('');
  const [mtrs, setMtrs] = useState('');
  const [totalCost, setTotalCost] = useState('');
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [loading, setLoading] = useState(Boolean(editId));
  const { saving, deleting, error, setError, run } = useSaveDelete(onDone);

  useEffect(() => {
    if (!editId) return;
    stockFlowApi.greyPurchase(editId)
      .then(({ grey }) => {
        setSaved(grey);
        setWeaverName(grey.weaverName);
        setPurchaseDate(grey.purchaseDate);
        setQuality(grey.quality || '');
        setTakas(numText(grey.takas));
        setMtrs(numText(grey.mtrs));
        setTotalCost(numText(grey.totalCost));
        setRemark(grey.remark || '');
        setPhotos(grey.photos || []);
      })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, [editId]);

  if (loading) return <Loading />;
  const perM = toNum(mtrs) > 0 ? toNum(totalCost) / toNum(mtrs) : 0;

  const save = () => run('save', () => stockFlowApi.saveGreyPurchase(editId, {
    weaverName,
    purchaseDate,
    quality,
    takas: toNum(takas),
    mtrs: toNum(mtrs),
    totalCost: toNum(totalCost),
    remark,
    photos
  }));
  const remove = () => {
    if (!editId || !saved || !window.confirm(`Delete grey ${saved.greyNo}?`)) return;
    void run('delete', () => stockFlowApi.deleteGreyPurchase(editId));
  };

  return (
    <>
      <Notice error={error} />
      {saved && saved.millReceipts.length > 0 && (
        <Card>
          <p className="text-sm font-bold text-slate-700">
            Sent to mill {flowQty(saved.sentMtrs)} of {flowQty(saved.mtrs)} m
            {saved.pendingMtrs > 0 ? ` · ${flowQty(saved.pendingMtrs)} m not sent` : ' · all sent'}
          </p>
          <p className="mt-1 text-xs font-semibold text-slate-500">
            Mill receipts {saved.millReceipts.map(row => `${row.millNo} (${flowQty(row.mtrsSent)} m)`).join(', ')}
          </p>
        </Card>
      )}
      <Card title={saved ? `Grey ${saved.greyNo}` : `Grey ${meta?.nextGreyNo || ''}`}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Weaver name" className="col-span-2">
            <input className={inputClass} list="flow-weavers" value={weaverName} onChange={event => setWeaverName(event.target.value)} placeholder="Weaver" />
          </Field>
          <Field label="Date">
            <input type="date" className={inputClass} value={purchaseDate} onChange={event => setPurchaseDate(event.target.value)} />
          </Field>
          <Field label="Quality">
            <input className={inputClass} list="flow-qualities" value={quality} onChange={event => setQuality(event.target.value)} placeholder="Optional" />
          </Field>
          <Field label="Number of takas"><NumInput value={takas} onChange={setTakas} /></Field>
          <Field label="Total mtrs received"><NumInput value={mtrs} onChange={setMtrs} /></Field>
          <Field label="Total cost"><NumInput value={totalCost} onChange={setTotalCost} /></Field>
          <ReadValue label="Cost per mtr" value={flowMoney(perM)} strong />
        </div>
        <NameList id="flow-weavers" names={meta?.weavers || []} />
        <NameList id="flow-qualities" names={meta?.qualities || []} />
        <div className="mt-3">
          <PhotoPicker photos={photos} onChange={setPhotos} label="Grey photo" />
        </div>
      </Card>
      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>
      <SaveBar saving={saving} deleting={deleting} label={editId ? 'Update grey' : 'Save grey'} onSave={save} onDelete={editId ? remove : undefined}
        share={editId ? { step: 'grey', id: editId } : null} />
    </>
  );
};

// ---------- step 2: mill receipt ----------

export const MillReceiptStep: React.FC<StepProps> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  if (editId || params.get('new') === '1') {
    return (
      <MillForm
        key={editId || `new-${params.get('grey') || ''}`}
        editId={editId}
        startGreyId={params.get('grey')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <MillList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const MillList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowMillReceiptRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.millReceipts().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.millNo} ${row.greyNo} ${row.weaverName} ${row.millName || ''}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New mill receipt" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No mill receipt yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Mill ${row.millNo} · ${row.weaverName}`}
            subtitle={`${flowDate(row.receiptDate)}${row.millName ? ` · ${row.millName}` : ''} · grey ${row.greyNo} · ${flowQty(row.mtrsSent)} → ${flowQty(row.mtrsReceived)} m`}
            stats={[
              { label: 'Shortage', value: `${flowQty(row.shortagePercent)}%` },
              { label: 'Per m', value: flowMoney(row.costPerMtr), tone: 'teal' },
              ...(row.pendingMtrs > 0
                ? [{ label: 'Not cut', value: `${flowQty(row.pendingMtrs)} m`, tone: 'amber' as const }]
                : [{ label: 'Cut', value: 'all' }])
            ]}
            share={{ step: 'mill', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const MillForm: React.FC<{
  editId: string | null;
  startGreyId: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, startGreyId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowMillReceipt | null>(null);
  const [grey, setGrey] = useState<FlowGreyPurchase | null>(null);
  const [receiptDate, setReceiptDate] = useState(todayIso());
  const [millName, setMillName] = useState('');
  const [mtrsSent, setMtrsSent] = useState('');
  const [mtrsReceived, setMtrsReceived] = useState('');
  const [ratePerMtr, setRatePerMtr] = useState('');
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [loading, setLoading] = useState(Boolean(editId || startGreyId));
  const [pickRows, setPickRows] = useState<FlowGreyPurchaseRow[] | null>(null);
  const [picking, setPicking] = useState(false);
  const { saving, deleting, error, setError, run } = useSaveDelete(onDone);

  const importGrey = async (greyId: string) => {
    setPicking(false);
    setLoading(true);
    setError('');
    try {
      const res = await stockFlowApi.greyPurchase(greyId);
      setGrey(res.grey);
      setMtrsSent(numText(res.grey.pendingMtrs));
    } catch (err: any) {
      setError(err.message || 'Could not load that grey purchase.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (editId) {
      stockFlowApi.millReceipt(editId)
        .then(({ mill }) => {
          setSaved(mill);
          setGrey(mill.grey);
          setReceiptDate(mill.receiptDate);
          setMillName(mill.millName || '');
          setMtrsSent(numText(mill.mtrsSent));
          setMtrsReceived(numText(mill.mtrsReceived));
          setRatePerMtr(numText(mill.ratePerMtr));
          setRemark(mill.remark || '');
          setPhotos(mill.photos || []);
        })
        .catch(err => setError(err.message))
        .finally(() => setLoading(false));
    } else if (startGreyId) {
      void importGrey(startGreyId);
    }
  }, [editId, startGreyId]);

  const openPicker = () => {
    setPicking(true);
    setPickRows(null);
    stockFlowApi.greyPurchases(true).then(res => setPickRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const cost = useMemo(() => (grey ? millReceiptCost({
    greyMtrs: grey.mtrs,
    greyCost: grey.totalCost,
    mtrsSent: toNum(mtrsSent),
    mtrsReceived: toNum(mtrsReceived),
    ratePerMtr: toNum(ratePerMtr)
  }) : null), [grey, mtrsSent, mtrsReceived, ratePerMtr]);

  if (loading) return <Loading />;

  const picker = picking && (
    <PickerSheet
      title="Import grey purchase (step 1)"
      loading={!pickRows}
      empty="No grey purchase with metres still to send."
      rows={(pickRows || []).map(row => ({
        id: row.id,
        title: `Grey ${row.greyNo} · ${row.weaverName}`,
        subtitle: `${flowDate(row.purchaseDate)} · ${flowQty(row.takas)} takas · ${flowQty(row.mtrs)} m · ${flowMoney(row.totalCost)}`,
        badge: `${flowQty(row.pendingMtrs)} m left`,
        thumb: row.thumb,
        search: `${row.greyNo} ${row.weaverName} ${row.quality || ''}`
      }))}
      onPick={id => { void importGrey(id); }}
      onClose={() => setPicking(false)}
    />
  );

  if (!grey || !cost) {
    return (
      <>
        <Notice error={error} />
        <ImportCard
          text="Pick the grey purchase sent to the mill. Weaver, metres and the grey cost come in."
          label="Import step 1 (grey purchase)"
          onClick={openPicker}
        />
        {picker}
      </>
    );
  }

  const over = toNum(mtrsSent) > grey.pendingMtrs + 0.001;
  const save = () => run('save', () => stockFlowApi.saveMillReceipt(editId, {
    greyPurchaseId: grey.id,
    receiptDate,
    millName,
    mtrsSent: toNum(mtrsSent),
    mtrsReceived: toNum(mtrsReceived),
    ratePerMtr: toNum(ratePerMtr),
    remark,
    photos
  }));
  const remove = () => {
    if (!editId || !saved || !window.confirm(`Delete mill receipt ${saved.millNo}?`)) return;
    void run('delete', () => stockFlowApi.deleteMillReceipt(editId));
  };

  return (
    <>
      <Notice error={error} />
      <Card
        title={saved ? `Mill receipt ${saved.millNo}` : `Mill receipt ${meta?.nextMillNo || ''}`}
        right={!editId && <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">Change grey</button>}
      >
        <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">Grey {grey.greyNo} · {grey.weaverName}</p>
          <p className="text-xs font-semibold text-teal-800">
            {flowDate(grey.purchaseDate)}{grey.quality ? ` · ${grey.quality}` : ''} · {flowQty(grey.takas)} takas · {flowQty(grey.mtrs)} m
          </p>
          <p className="text-xs font-semibold text-teal-800">
            {flowMoney(grey.totalCost)} · {flowMoney(grey.costPerMtr)} per m · {flowQty(grey.pendingMtrs)} m left to send
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Receipt date">
            <input type="date" className={inputClass} value={receiptDate} onChange={event => setReceiptDate(event.target.value)} />
          </Field>
          <Field label="Mill">
            <input className={inputClass} list="flow-mills" value={millName} onChange={event => setMillName(event.target.value)} placeholder="Optional" />
          </Field>
        </div>
        <NameList id="flow-mills" names={meta?.mills || []} />
        <div className="mt-3 space-y-3">
          <CarriedPhotos groups={[{ from: 'Grey purchase', photos: grey.photos }]} />
          <PhotoPicker photos={photos} onChange={setPhotos} label="Photo of the fabric from the mill" />
        </div>
      </Card>

      <Card title="Metres">
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Mtrs sent · ${flowQty(grey.pendingMtrs)} left`}><NumInput value={mtrsSent} onChange={setMtrsSent} /></Field>
          <Field label="Mtrs received"><NumInput value={mtrsReceived} onChange={setMtrsReceived} /></Field>
          <ReadValue label="Shortage mtrs" value={flowQty(cost.shortageMtrs)} />
          <ReadValue label="Shortage %" value={`${flowQty(cost.shortagePercent)}%`} />
        </div>
        {over && <p className="mt-1 text-xs font-bold text-rose-700">More than the {flowQty(grey.pendingMtrs)} m left on grey {grey.greyNo}.</p>}
        <p className="mt-2 text-[11px] font-semibold text-slate-500">Shortage = (mtrs sent − mtrs received) ÷ mtrs sent</p>
      </Card>

      <Card title="Cost so far">
        <div className="mb-2 grid grid-cols-2 gap-3">
          <Field label="Printing / dyeing per mtr"><NumInput value={ratePerMtr} onChange={setRatePerMtr} /></Field>
          <ReadValue label="Printing / dyeing" value={flowMoney(cost.processCost)} />
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          <Row label={`Grey cost of ${flowQty(toNum(mtrsSent))} m sent`} value={flowMoney(cost.greyCost)} />
          <Row label={`Printing / dyeing on ${flowQty(toNum(mtrsReceived))} m received`} value={flowMoney(cost.processCost)} />
          <Row label="Total cost yet" value={flowMoney(cost.totalCost)} strong />
          <Row label="Cost per mtr received" value={flowMoney(cost.costPerMtr)} />
        </div>
      </Card>

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>
      {saved && saved.cuttings.length > 0 && (
        <Card>
          <p className="text-xs font-semibold text-slate-600">
            Cutting {saved.cuttings.map(row => `${row.cuttingNo} (${flowQty(row.mtrsUsed)} m, ${flowQty(row.totalSarees)} ${pieceWord(grey.flowKind)}s)`).join(', ')}
            {' · '}{flowQty(saved.pendingMtrs)} m not cut
          </p>
        </Card>
      )}
      <SaveBar saving={saving} deleting={deleting} label={editId ? 'Update mill receipt' : 'Save mill receipt'} onSave={save} onDelete={editId ? remove : undefined}
        share={editId ? { step: 'mill', id: editId } : null} />
      {picker}
    </>
  );
};

// ---------- step 3: cutting ----------

export const CuttingStep: React.FC<StepProps> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  if (editId || params.get('new') === '1') {
    const Form = currentFlowKind() === 'suit-mill' ? SuitCuttingForm : CuttingForm;
    return (
      <Form
        key={editId || `new-${params.get('mill') || ''}`}
        editId={editId}
        startMillId={params.get('mill')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <CuttingList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const CuttingList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowCuttingRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.cuttings().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.cuttingNo} ${row.millNo} ${row.weaverName} ${row.millName || ''}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New cutting" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No cutting yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Cutting ${row.cuttingNo} · ${row.weaverName}`}
            subtitle={`${flowDate(row.cuttingDate)} · mill ${row.millNo}${row.millName ? ` (${row.millName})` : ''} · ${flowQty(row.mtrsUsed)} m · ${
              row.flowKind === 'suit-mill'
                ? row.cutLines.map(line => `${line.part} ${flowQty(line.pcs)}×${flowQty(line.cut)}`).join(', ')
                : `cut ${flowQty(row.cutPerSaree)}`}`}
            stats={[
              { label: row.flowKind === 'suit-mill' ? 'Suits' : 'Sarees', value: flowQty(row.totalSarees) },
              { label: row.flowKind === 'suit-mill' ? 'Per suit' : 'Per saree', value: flowMoney(row.costPerSaree), tone: 'teal' },
              ...(row.jobAvailablePcs > 0 ? [{ label: 'To job work', value: flowQty(row.jobAvailablePcs), tone: 'amber' as const }] : [])
            ]}
            share={{ step: 'cutting', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const CuttingForm: React.FC<{
  editId: string | null;
  startMillId: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, startMillId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowCutting | null>(null);
  const [mill, setMill] = useState<FlowMillReceipt | null>(null);
  const [cuttingDate, setCuttingDate] = useState(todayIso());
  const [cutterName, setCutterName] = useState('');
  const [mtrsUsed, setMtrsUsed] = useState('');
  const [cutPerSaree, setCutPerSaree] = useState('');
  const [totalSarees, setTotalSarees] = useState('');
  const [typed, setTyped] = useState<'cut' | 'sarees'>('cut');
  const [chargePerSaree, setChargePerSaree] = useState('');
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [loading, setLoading] = useState(Boolean(editId || startMillId));
  const [pickRows, setPickRows] = useState<FlowMillReceiptRow[] | null>(null);
  const [picking, setPicking] = useState(false);
  const { saving, deleting, error, setError, run } = useSaveDelete(onDone);

  const importMill = async (millId: string) => {
    setPicking(false);
    setLoading(true);
    setError('');
    try {
      const res = await stockFlowApi.millReceipt(millId);
      setMill(res.mill);
      setMtrsUsed(numText(res.mill.pendingMtrs));
    } catch (err: any) {
      setError(err.message || 'Could not load that mill receipt.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (editId) {
      stockFlowApi.cutting(editId)
        .then(({ cutting }) => {
          setSaved(cutting);
          setMill(cutting.mill);
          setCuttingDate(cutting.cuttingDate);
          setCutterName(cutting.cutterName || '');
          setMtrsUsed(numText(cutting.mtrsUsed));
          setCutPerSaree(numText(cutting.cutPerSaree));
          setTotalSarees(numText(cutting.totalSarees));
          setTyped('cut');
          setChargePerSaree(numText(cutting.chargePerSaree));
          setRemark(cutting.remark || '');
          setPhotos(cutting.photos || []);
        })
        .catch(err => setError(err.message))
        .finally(() => setLoading(false));
    } else if (startMillId) {
      void importMill(startMillId);
    }
  }, [editId, startMillId]);

  const openPicker = () => {
    setPicking(true);
    setPickRows(null);
    stockFlowApi.millReceipts(true).then(res => setPickRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const computed = useMemo(() => {
    if (!mill) return null;
    const mtrs = toNum(mtrsUsed);
    const cut = typed === 'cut' ? toNum(cutPerSaree) : cutFromSarees(mtrs, Math.floor(toNum(totalSarees)));
    const sarees = typed === 'cut' ? sareesFromCut(mtrs, cut) : Math.floor(toNum(totalSarees));
    const cost = cuttingCost({
      millMtrsReceived: mill.mtrsReceived,
      millGreyCost: mill.greyCost,
      millProcessCost: mill.processCost,
      mtrsUsed: mtrs,
      totalSarees: sarees,
      chargePerSaree: toNum(chargePerSaree)
    });
    const leftOver = Math.max(0, Math.round((mtrs - sarees * cut) * 100) / 100);
    return { mtrs, cut, sarees, cost, leftOver };
  }, [mill, mtrsUsed, cutPerSaree, totalSarees, typed, chargePerSaree]);

  if (loading) return <Loading />;

  const picker = picking && (
    <PickerSheet
      title="Import mill receipt (step 2)"
      loading={!pickRows}
      empty="No mill receipt with metres still to cut."
      rows={(pickRows || []).map(row => ({
        id: row.id,
        title: `Mill ${row.millNo} · ${row.weaverName}`,
        subtitle: `${flowDate(row.receiptDate)}${row.millName ? ` · ${row.millName}` : ''} · ${flowQty(row.mtrsReceived)} m · ${flowMoney(row.costPerMtr)} per m`,
        badge: `${flowQty(row.pendingMtrs)} m to cut`,
        thumb: row.thumb,
        search: `${row.millNo} ${row.greyNo} ${row.weaverName} ${row.millName || ''}`
      }))}
      onPick={id => { void importMill(id); }}
      onClose={() => setPicking(false)}
    />
  );

  if (!mill || !computed) {
    return (
      <>
        <Notice error={error} />
        <ImportCard
          text="Pick the mill receipt whose fabric is cut into sarees. Metres and the cost so far come in."
          label="Import step 2 (mill receipt)"
          onClick={openPicker}
        />
        {picker}
      </>
    );
  }

  const over = computed.mtrs > mill.pendingMtrs + 0.001;
  const save = () => run('save', () => stockFlowApi.saveCutting(editId, {
    millReceiptId: mill.id,
    cuttingDate,
    cutterName,
    mtrsUsed: computed.mtrs,
    cutPerSaree: computed.cut,
    totalSarees: computed.sarees,
    chargePerSaree: toNum(chargePerSaree),
    remark,
    photos
  }));
  const remove = () => {
    if (!editId || !saved || !window.confirm(`Delete cutting ${saved.cuttingNo}?`)) return;
    void run('delete', () => stockFlowApi.deleteCutting(editId));
  };

  return (
    <>
      <Notice error={error} />
      <Card
        title={saved ? `Cutting ${saved.cuttingNo}` : `Cutting ${meta?.nextCuttingNo || ''}`}
        right={!editId && <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">Change mill receipt</button>}
      >
        <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">Mill {mill.millNo} · {mill.grey.weaverName}{mill.millName ? ` · ${mill.millName}` : ''}</p>
          <p className="text-xs font-semibold text-teal-800">
            {flowDate(mill.receiptDate)} · grey {mill.grey.greyNo} · {flowQty(mill.mtrsSent)} m sent · {flowQty(mill.mtrsReceived)} m received ({flowQty(mill.shortagePercent)}% short)
          </p>
          <p className="text-xs font-semibold text-teal-800">
            Cost yet {flowMoney(mill.totalCost)} · {flowMoney(mill.costPerMtr)} per m · {flowQty(mill.pendingMtrs)} m left to cut
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cutting date">
            <input type="date" className={inputClass} value={cuttingDate} onChange={event => setCuttingDate(event.target.value)} />
          </Field>
          <Field label="Cutting by">
            <input className={inputClass} list="flow-cutters" value={cutterName} onChange={event => setCutterName(event.target.value)} placeholder="Optional" />
          </Field>
        </div>
        <NameList id="flow-cutters" names={meta?.cutters || []} />
        <div className="mt-3 space-y-3">
          <CarriedPhotos groups={[
            { from: 'Grey purchase', photos: mill.grey.photos },
            { from: 'Mill receipt', photos: mill.photos }
          ]} />
          <PhotoPicker photos={photos} onChange={setPhotos} label="Saree photo" />
        </div>
      </Card>

      <Card title="Cut">
        <div className="grid grid-cols-3 gap-2">
          <Field label={`Mtrs · ${flowQty(mill.pendingMtrs)} left`}><NumInput value={mtrsUsed} onChange={setMtrsUsed} /></Field>
          <Field label="Cut per saree">
            <NumInput
              value={typed === 'cut' ? cutPerSaree : numText(computed.cut)}
              onChange={value => { setCutPerSaree(value); setTyped('cut'); }}
            />
          </Field>
          <Field label="Total sarees">
            <NumInput
              value={typed === 'sarees' ? totalSarees : numText(computed.sarees)}
              onChange={value => { setTotalSarees(value.replace(/\..*$/, '')); setTyped('sarees'); }}
            />
          </Field>
        </div>
        {over && <p className="mt-1 text-xs font-bold text-rose-700">More than the {flowQty(mill.pendingMtrs)} m left on mill receipt {mill.millNo}.</p>}
        <p className="mt-2 text-[11px] font-semibold text-slate-500">
          {typed === 'cut'
            ? `${flowQty(computed.mtrs)} m ÷ ${flowQty(computed.cut)} = ${flowQty(computed.sarees)} sarees (rounded down)${computed.leftOver > 0 ? ` · ${flowQty(computed.leftOver)} m left over` : ''}`
            : `${flowQty(computed.mtrs)} m ÷ ${flowQty(computed.sarees)} sarees = ${flowQty(computed.cut)} m per saree`}
        </p>
      </Card>

      <Card title="Cost of one saree">
        <div className="mb-2 grid grid-cols-2 gap-3">
          <Field label="Cutting charge per saree"><NumInput value={chargePerSaree} onChange={setChargePerSaree} /></Field>
          <ReadValue label="Cutting charge" value={flowMoney(computed.cost.cuttingAmount)} />
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          <Row label="Grey" value={flowMoney(computed.cost.greyCost)} />
          <Row label="Printing / dyeing" value={flowMoney(computed.cost.processCost)} />
          <Row label="Cutting" value={flowMoney(computed.cost.cuttingAmount)} />
          <Row label="Total cost yet" value={flowMoney(computed.cost.totalCost)} />
          <Row label={`Per saree (${flowQty(computed.sarees)})`} value={flowMoney(computed.cost.costPerSaree)} strong />
        </div>
      </Card>

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>
      {saved && (
        <Card>
          <p className="text-xs font-semibold text-slate-600">
            {saved.jobAllottedPcs > 0
              ? `${flowQty(saved.jobAllottedPcs)} of ${flowQty(saved.totalSarees)} sarees given for job work.`
              : `${flowQty(saved.totalSarees)} sarees ready for job work.`}
          </p>
          {saved.receiptId && saved.jobAllottedPcs < saved.totalSarees && (
            <a href={`${flowBase()}/job-work?new=1`} className="mt-1 inline-block text-xs font-black text-teal-700 underline">Give for job work</a>
          )}
        </Card>
      )}
      <SaveBar saving={saving} deleting={deleting} label={editId ? 'Update cutting' : 'Save cutting'} onSave={save} onDelete={editId ? remove : undefined}
        share={editId ? { step: 'cutting', id: editId } : null} />
      {picker}
    </>
  );
};

// ---------- suit mill step 3: cutting into top, bottom and dupatta ----------

type CutLineDraft = { id: string; section: FlowSection; part: string; pcs: string; cut: string };

const SuitCuttingForm: React.FC<{
  editId: string | null;
  startMillId: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, startMillId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowCutting | null>(null);
  const [mill, setMill] = useState<FlowMillReceipt | null>(null);
  const [cuttingDate, setCuttingDate] = useState(todayIso());
  const [cutterName, setCutterName] = useState('');
  const [lines, setLines] = useState<CutLineDraft[]>([]);
  const [suitPcs, setSuitPcs] = useState('');
  const [suitTyped, setSuitTyped] = useState(false);
  const [chargePerSuit, setChargePerSuit] = useState('');
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [loading, setLoading] = useState(Boolean(editId || startMillId));
  const [pickRows, setPickRows] = useState<FlowMillReceiptRow[] | null>(null);
  const [picking, setPicking] = useState(false);
  const { saving, deleting, error, setError, run } = useSaveDelete(onDone);

  const importMill = async (millId: string) => {
    setPicking(false);
    setLoading(true);
    setError('');
    try {
      const res = await stockFlowApi.millReceipt(millId);
      setMill(res.mill);
      setLines(prev => (prev.length ? prev : FLOW_SECTIONS.map(section => ({
        id: newFlowId(), section: section.key, part: section.parts[0], pcs: '', cut: ''
      }))));
    } catch (err: any) {
      setError(err.message || 'Could not load that mill receipt.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (editId) {
      stockFlowApi.cutting(editId)
        .then(({ cutting }) => {
          setSaved(cutting);
          setMill(cutting.mill);
          setCuttingDate(cutting.cuttingDate);
          setCutterName(cutting.cutterName || '');
          setLines(cutting.lines.map(line => ({
            id: line.id, section: line.section, part: line.part, pcs: numText(line.pcs), cut: numText(line.cut)
          })));
          const auto = defaultSuitPcs(cutting.lines);
          setSuitTyped(Math.floor(auto) !== cutting.totalSarees);
          setSuitPcs(numText(cutting.totalSarees));
          setChargePerSuit(numText(cutting.chargePerSaree));
          setRemark(cutting.remark || '');
          setPhotos(cutting.photos || []);
        })
        .catch(err => setError(err.message))
        .finally(() => setLoading(false));
    } else if (startMillId) {
      void importMill(startMillId);
    }
  }, [editId, startMillId]);

  const openPicker = () => {
    setPicking(true);
    setPickRows(null);
    stockFlowApi.millReceipts(true).then(res => setPickRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const setLine = (id: string, patch: Partial<CutLineDraft>) =>
    setLines(prev => prev.map(line => (line.id === id ? { ...line, ...patch } : line)));
  const addLine = (section: FlowSection, part: string) =>
    setLines(prev => {
      const template = [...prev].reverse().find(line => line.section === section) || prev[prev.length - 1];
      return [...prev, { id: newFlowId(), section, part, pcs: template?.pcs || '', cut: '' }];
    });

  const computed = useMemo(() => {
    if (!mill) return null;
    const rows = lines.map(line => {
      const pcs = toNum(line.pcs);
      return { ...line, pcsN: pcs, mtrs: lineMtrs(pcs, toNum(line.cut)) };
    });
    const filled = rows.filter(row => row.pcsN > 0 && toNum(row.cut) > 0);
    const autoPcs = Math.floor(defaultSuitPcs(filled.map(row => ({ pcs: row.pcsN }))));
    const suits = suitTyped && suitPcs !== '' ? Math.floor(toNum(suitPcs)) : autoPcs;
    const cost = suitCuttingCost({
      millMtrsReceived: mill.mtrsReceived,
      millGreyCost: mill.greyCost,
      millProcessCost: mill.processCost,
      lines: filled,
      suitPcs: suits,
      chargePerSuit: toNum(chargePerSuit)
    });
    const fabric = cost.greyCost + cost.processCost;
    const sectionCost = FLOW_SECTIONS.map(section => {
      const mtrs = filled.filter(row => row.section === section.key).reduce((acc, row) => acc + row.mtrs, 0);
      return { ...section, mtrs, amount: cost.mtrsUsed > 0 ? Math.round(fabric * mtrs / cost.mtrsUsed * 100) / 100 : 0 };
    });
    return { rows, filled, autoPcs, suits, cost, sectionCost };
  }, [mill, lines, suitPcs, suitTyped, chargePerSuit]);

  if (loading) return <Loading />;

  const picker = picking && (
    <PickerSheet
      title="Import mill receipt (step 2)"
      loading={!pickRows}
      empty="No mill receipt with metres still to cut."
      rows={(pickRows || []).map(row => ({
        id: row.id,
        title: `Mill ${row.millNo} · ${row.weaverName}`,
        subtitle: `${flowDate(row.receiptDate)}${row.millName ? ` · ${row.millName}` : ''} · ${flowQty(row.mtrsReceived)} m · ${flowMoney(row.costPerMtr)} per m`,
        badge: `${flowQty(row.pendingMtrs)} m to cut`,
        thumb: row.thumb,
        search: `${row.millNo} ${row.greyNo} ${row.weaverName} ${row.millName || ''}`
      }))}
      onPick={id => { void importMill(id); }}
      onClose={() => setPicking(false)}
    />
  );

  if (!mill || !computed) {
    return (
      <>
        <Notice error={error} />
        <ImportCard
          text="Pick the mill receipt whose fabric is cut into top, bottom and dupatta. Metres and the cost so far come in."
          label="Import step 2 (mill receipt)"
          onClick={openPicker}
        />
        {picker}
      </>
    );
  }

  const { cost } = computed;
  const over = cost.mtrsUsed > mill.pendingMtrs + 0.001;
  const dyed = saved?.dyedByLine || {};
  const save = () => run('save', () => stockFlowApi.saveCutting(editId, {
    millReceiptId: mill.id,
    cuttingDate,
    cutterName,
    lines: computed.filled.map(row => ({ id: row.id, section: row.section, part: row.part, pcs: row.pcsN, cut: toNum(row.cut) })),
    totalSarees: computed.suits,
    chargePerSaree: toNum(chargePerSuit),
    remark,
    photos
  }));
  const remove = () => {
    if (!editId || !saved || !window.confirm(`Delete cutting ${saved.cuttingNo}?`)) return;
    void run('delete', () => stockFlowApi.deleteCutting(editId));
  };

  return (
    <>
      <Notice error={error} />
      <Card
        title={saved ? `Cutting ${saved.cuttingNo}` : `Cutting ${meta?.nextCuttingNo || ''}`}
        right={!editId && <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">Change mill receipt</button>}
      >
        <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">Mill {mill.millNo} · {mill.grey.weaverName}{mill.millName ? ` · ${mill.millName}` : ''}</p>
          <p className="text-xs font-semibold text-teal-800">
            {flowDate(mill.receiptDate)} · grey {mill.grey.greyNo} · {flowQty(mill.mtrsSent)} m sent · {flowQty(mill.mtrsReceived)} m received ({flowQty(mill.shortagePercent)}% short)
          </p>
          <p className="text-xs font-semibold text-teal-800">
            Cost yet {flowMoney(mill.totalCost)} · {flowMoney(mill.costPerMtr)} per m · {flowQty(mill.pendingMtrs)} m left to cut
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cutting date">
            <input type="date" className={inputClass} value={cuttingDate} onChange={event => setCuttingDate(event.target.value)} />
          </Field>
          <Field label="Cutting by">
            <input className={inputClass} list="flow-cutters" value={cutterName} onChange={event => setCutterName(event.target.value)} placeholder="Optional" />
          </Field>
        </div>
        <NameList id="flow-cutters" names={meta?.cutters || []} />
        <div className="mt-3 space-y-3">
          <CarriedPhotos groups={[
            { from: 'Grey purchase', photos: mill.grey.photos },
            { from: 'Mill receipt', photos: mill.photos }
          ]} />
          <PhotoPicker photos={photos} onChange={setPhotos} label="Cut fabric photo" />
        </div>
      </Card>

      {FLOW_SECTIONS.map(section => {
        const rows = computed.rows.filter(row => row.section === section.key);
        return (
          <Card
            key={section.key}
            title={section.label}
            right={rows.length ? <span className="text-xs font-bold text-slate-500">{flowQty(rows.reduce((a, r) => a + r.mtrs, 0))} m</span> : null}
          >
            <div className="space-y-2.5">
              {rows.map(row => (
                <div key={row.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                  <div className="mb-2 flex items-center gap-2">
                    <select
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm font-black text-slate-800"
                      value={row.part}
                      onChange={event => setLine(row.id, { part: event.target.value })}
                    >
                      {section.parts.map(part => <option key={part} value={part}>{part}</option>)}
                    </select>
                    {dyed[row.id] > 0 && (
                      <span className="rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-black text-emerald-700">
                        {flowQty(dyed[row.id])} sent for dyeing
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={dyed[row.id] > 0}
                      onClick={() => setLines(prev => prev.filter(line => line.id !== row.id))}
                      className="rounded-lg p-2 text-rose-600 disabled:text-slate-300"
                      aria-label="Remove line"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Field label="Pcs"><NumInput value={row.pcs} onChange={value => setLine(row.id, { pcs: value })} /></Field>
                    <Field label="Cut"><NumInput value={row.cut} onChange={value => setLine(row.id, { cut: value })} /></Field>
                    <ReadValue label="Mtrs" value={flowQty(row.mtrs)} />
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {section.parts.map(part => (
                  <button
                    key={part}
                    type="button"
                    onClick={() => addLine(section.key, part)}
                    className="flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-black text-teal-800 active:bg-teal-100"
                  >
                    <Plus className="h-3.5 w-3.5" /> {part}
                  </button>
                ))}
              </div>
            </div>
          </Card>
        );
      })}

      <Card title="Metres cut">
        <div className="grid grid-cols-2 gap-3">
          <ReadValue label={`Mtrs cut · ${flowQty(mill.pendingMtrs)} left`} value={flowQty(cost.mtrsUsed)} strong />
          <Field label={`Suits${suitTyped ? '' : ' (largest pcs)'}`}>
            <NumInput
              value={suitTyped ? suitPcs : numText(computed.autoPcs)}
              onChange={value => { setSuitPcs(value.replace(/\..*$/, '')); setSuitTyped(value !== ''); }}
            />
          </Field>
        </div>
        {over && <p className="mt-1 text-xs font-bold text-rose-700">More than the {flowQty(mill.pendingMtrs)} m left on mill receipt {mill.millNo}.</p>}
        <p className="mt-2 text-[11px] font-semibold text-slate-500">Mtrs = pcs × cut on each line. Suits default to the largest pcs on a line.</p>
      </Card>

      <Card title="Cost of one suit">
        <div className="mb-2 grid grid-cols-2 gap-3">
          <Field label="Cutting charge per suit"><NumInput value={chargePerSuit} onChange={setChargePerSuit} /></Field>
          <ReadValue label="Cutting charge" value={flowMoney(cost.cuttingAmount)} />
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          {computed.sectionCost.filter(section => section.mtrs > 0).map(section => (
            <Row key={section.key} label={`${section.label.replace(' cut', '')} · ${flowQty(section.mtrs)} m`} value={flowMoney(section.amount)} />
          ))}
          <Row label="Grey in it" value={flowMoney(cost.greyCost)} />
          <Row label="Printing / dyeing in it" value={flowMoney(cost.processCost)} />
          <Row label="Cutting" value={flowMoney(cost.cuttingAmount)} />
          <Row label="Total cost yet" value={flowMoney(cost.totalCost)} />
          <Row label={`Per suit (${flowQty(computed.suits)})`} value={flowMoney(cost.costPerSaree)} strong />
        </div>
      </Card>

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>
      {saved && (
        <Card>
          <p className="text-xs font-semibold text-slate-600">
            {saved.jobAllottedPcs > 0
              ? `${flowQty(saved.jobAllottedPcs)} of ${flowQty(saved.totalSarees)} suits given for job work.`
              : `${flowQty(saved.totalSarees)} suits ready for dyeing and job work.`}
          </p>
          {saved.receiptId && (
            <div className="mt-1 flex gap-4">
              {computed.filled.some(row => row.section === 'dupatta') && (
                <a href={`${flowBase()}/dyeing?new=1`} className="text-xs font-black text-teal-700 underline">Send dupatta for dyeing</a>
              )}
              {saved.jobAllottedPcs < saved.totalSarees && (
                <a href={`${flowBase()}/job-work?new=1`} className="text-xs font-black text-teal-700 underline">Give for job work</a>
              )}
            </div>
          )}
        </Card>
      )}
      <SaveBar saving={saving} deleting={deleting} label={editId ? 'Update cutting' : 'Save cutting'} onSave={save} onDelete={editId ? remove : undefined}
        share={editId ? { step: 'cutting', id: editId } : null} />
      {picker}
    </>
  );
};
