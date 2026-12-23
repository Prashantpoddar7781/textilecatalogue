import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  DyeingPer,
  FlowDyeing,
  FlowDyeingRow,
  FlowPhoto,
  FlowReceipt,
  FlowReceiptRow,
  costSummary,
  dyeingCharge,
  flowDate,
  flowMoney,
  flowQty,
  lineMtrs
} from '../../utils/stockFlowCost';
import {
  Card,
  CarriedPhotos,
  CostCard,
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
  inputClass,
  numText,
  toNum,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

interface LineDraft {
  sourceLineId: string;
  part: string;
  receivedPcs: number;
  pendingPcs: number;
  pcs: string;
  cut: string;
}

const PER_OPTIONS: Array<{ key: DyeingPer; label: string }> = [
  { key: 'PCS', label: 'Per pc' },
  { key: 'M', label: 'Per mtr' },
  { key: 'LUMP', label: 'Lump sum' }
];

export const DupattaDyeingStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return (
      <DyeingForm
        key={editId || `new-${params.get('receipt') || ''}`}
        editId={editId}
        startReceiptId={params.get('receipt')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <DyeingList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const DyeingList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowDyeingRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.dyeings().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.dyeingNo} ${row.receiptNo} ${row.challanNo} ${row.supplierName} ${row.dyerName || ''}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New dyeing" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No dupatta dyeing yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Dyeing ${row.dyeingNo}${row.dyerName ? ` · ${row.dyerName}` : ''}`}
            subtitle={`${flowDate(row.dyeingDate)} · Receipt ${row.receiptNo} · Challan ${row.challanNo} · ${row.supplierName}`}
            stats={[
              { label: 'Dupatta', value: flowQty(row.dyedPcs) },
              { label: 'Per dupatta', value: flowMoney(row.perDupattaCharge) },
              { label: 'Suit', value: flowMoney(row.totalPerSuit), tone: 'teal' }
            ]}
            share={{ step: 'dyeing', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const DyeingForm: React.FC<{
  editId: string | null;
  startReceiptId: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, startReceiptId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowDyeing | null>(null);
  const [receipt, setReceipt] = useState<FlowReceipt | null>(null);
  const [dyeingDate, setDyeingDate] = useState(todayIso());
  const [dyerName, setDyerName] = useState('');
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [per, setPer] = useState<DyeingPer>('PCS');
  const [rate, setRate] = useState('');
  const [lumpAmount, setLumpAmount] = useState('');
  const [gstPercent, setGstPercent] = useState('5');
  const [loading, setLoading] = useState(Boolean(editId || startReceiptId));
  const [picking, setPicking] = useState(false);
  const [pickRows, setPickRows] = useState<FlowReceiptRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const linesFrom = (source: FlowReceipt, current?: FlowDyeing) =>
    source.lines
      .filter(line => line.section === 'dupatta')
      .map(line => {
        const mine = current?.lines.find(row => row.sourceLineId === line.id);
        const pending = line.dupattaPendingPcs || 0;
        return {
          sourceLineId: line.id,
          part: line.part,
          receivedPcs: line.pcs,
          pendingPcs: pending,
          pcs: current ? numText(mine?.pcs || 0) : numText(pending),
          cut: numText(mine?.cut ?? line.cut)
        };
      })
      .filter(line => line.pendingPcs > 0 || line.pcs !== '');

  const importReceipt = async (receiptId: string) => {
    setPicking(false);
    setLoading(true);
    setError('');
    try {
      const { receipt: source } = await stockFlowApi.receipt(receiptId);
      setReceipt(source);
      setLines(linesFrom(source));
    } catch (err: any) {
      setError(err.message || 'Could not load that receipt.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (editId) {
      stockFlowApi.dyeing(editId)
        .then(({ dyeing }) => {
          setSaved(dyeing);
          setReceipt(dyeing.receipt);
          setLines(linesFrom(dyeing.receipt, dyeing));
          setDyeingDate(dyeing.dyeingDate);
          setDyerName(dyeing.dyerName || '');
          setRemark(dyeing.remark || '');
          setPhotos(dyeing.photos || []);
          setPer(dyeing.per);
          setRate(numText(dyeing.rate));
          setLumpAmount(dyeing.per === 'LUMP' ? numText(dyeing.chargeAmount) : '');
          setGstPercent(numText(dyeing.gstPercent));
        })
        .catch(err => setError(err.message || 'Could not load this dyeing.'))
        .finally(() => setLoading(false));
    } else if (startReceiptId) {
      void importReceipt(startReceiptId);
    }
  }, [editId, startReceiptId]);

  const openPicker = () => {
    setPicking(true);
    setPickRows(null);
    stockFlowApi.receipts('forDyeing').then(res => setPickRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const computed = useMemo(() => {
    if (!receipt) return null;
    const rows = lines.map(line => {
      const pcs = toNum(line.pcs);
      return { ...line, pcsN: pcs, mtrs: lineMtrs(pcs, toNum(line.cut)), over: pcs > line.pendingPcs + 0.0001 };
    });
    const dyedPcs = rows.reduce((acc, row) => acc + row.pcsN, 0);
    const dyedMtrs = Math.round(rows.reduce((acc, row) => acc + row.mtrs, 0) * 100) / 100;
    const charge = dyeingCharge({
      rate: toNum(rate),
      per,
      dyedPcs,
      dyedMtrs,
      lumpAmount: toNum(lumpAmount),
      gstPercent: toNum(gstPercent)
    });
    const summary = costSummary({ receiptLines: receipt.lines, suitPcs: receipt.suitPcs, perDupattaCharge: charge.perDupattaCharge });
    return { rows, dyedPcs, dyedMtrs, charge, summary };
  }, [receipt, lines, per, rate, lumpAmount, gstPercent]);

  const setLine = (sourceLineId: string, patch: Partial<LineDraft>) =>
    setLines(prev => prev.map(line => (line.sourceLineId === sourceLineId ? { ...line, ...patch } : line)));

  const save = async () => {
    if (!receipt) return;
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.saveDyeing(editId, {
        receiptId: receipt.id,
        dyeingDate,
        dyerName,
        remark,
        photos,
        lines: lines.map(line => ({ sourceLineId: line.sourceLineId, pcs: toNum(line.pcs), cut: toNum(line.cut) })),
        per,
        rate: toNum(rate),
        chargeAmount: toNum(lumpAmount),
        gstPercent: toNum(gstPercent)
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
    if (!editId || !saved || !window.confirm(`Delete dyeing ${saved.dyeingNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deleteDyeing(editId);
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
      title="Import fabric receipt"
      loading={!pickRows}
      empty="No receipt with dupatta still to dye."
      rows={(pickRows || []).map(row => ({
        id: row.id,
        title: `Receipt ${row.receiptNo} · Challan ${row.challanNo}`,
        subtitle: `${flowDate(row.receiptDate)} · ${row.supplierName}${row.quality ? ` · ${row.quality}` : ''}`,
        badge: `${flowQty(row.dupattaPendingPcs)} dupatta`,
        thumb: row.thumb,
        search: `${row.receiptNo} ${row.challanNo} ${row.supplierName} ${row.quality || ''}`
      }))}
      onPick={id => { void importReceipt(id); }}
      onClose={() => setPicking(false)}
    />
  );

  if (!receipt || !computed) {
    return (
      <>
        <Notice error={error} />
        <Card>
          <p className="mb-3 text-sm font-semibold text-slate-600">
            Pick the fabric receipt whose dupatta goes for dyeing. Its dupatta pcs, cut and photos come in.
          </p>
          <button
            type="button"
            onClick={openPicker}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
          >
            <Download className="h-5 w-5" /> Import fabric receipt
          </button>
        </Card>
        {picker}
      </>
    );
  }

  const { charge } = computed;
  return (
    <>
      <Notice error={error} />
      <Card
        title={saved ? `Dyeing ${saved.dyeingNo}` : `Dyeing ${meta?.nextDyeingNo || ''}`}
        right={!editId && (
          <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">Change receipt</button>
        )}
      >
        <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">
            Receipt {receipt.receiptNo} · Challan {receipt.purchase.challanNo} · {receipt.purchase.supplierName}
          </p>
          <p className="text-xs font-semibold text-teal-800">
            Received {flowDate(receipt.receiptDate)}{receipt.purchase.quality ? ` · ${receipt.purchase.quality}` : ''} · {flowQty(receipt.suitPcs)} suit pcs
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dyeing date">
            <input type="date" className={inputClass} value={dyeingDate} onChange={event => setDyeingDate(event.target.value)} />
          </Field>
          <Field label="Dyer">
            <input className={inputClass} list="flow-dyers" value={dyerName} onChange={event => setDyerName(event.target.value)} />
          </Field>
        </div>
        <NameList id="flow-dyers" names={meta?.dyers || []} />
        <div className="mt-3 space-y-3">
          <CarriedPhotos groups={[
            { from: 'Fabric purchase', photos: receipt.purchase.photos },
            { from: 'Fabric receipt', photos: receipt.photos }
          ]} />
          <PhotoPicker photos={photos} onChange={setPhotos} label="Dyed dupatta photo" />
        </div>
      </Card>

      <Card title="Dupatta">
        {!computed.rows.length && <p className="text-sm font-semibold text-slate-500">No dupatta is pending on this receipt.</p>}
        <div className="space-y-2.5">
          {computed.rows.map(row => (
            <div key={row.sourceLineId} className={`rounded-xl border p-2.5 ${row.over ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-slate-50'}`}>
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <span className="mr-auto text-sm font-black text-slate-800">{row.part}</span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-black text-slate-600">Received {flowQty(row.receivedPcs)}</span>
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-800">Pending {flowQty(row.pendingPcs)}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Field label="Pcs"><NumInput value={row.pcs} onChange={value => setLine(row.sourceLineId, { pcs: value })} /></Field>
                <Field label="Cut"><NumInput value={row.cut} onChange={value => setLine(row.sourceLineId, { cut: value })} /></Field>
                <ReadValue label="Mtrs" value={flowQty(row.mtrs)} />
              </div>
              {row.over && <p className="mt-1 text-xs font-bold text-rose-700">More than the {flowQty(row.pendingPcs)} pcs pending.</p>}
            </div>
          ))}
        </div>
      </Card>

      <Card title="Dyeing charge">
        <div className="mb-3 grid grid-cols-3 overflow-hidden rounded-xl border border-slate-200">
          {PER_OPTIONS.map(option => (
            <button
              key={option.key}
              type="button"
              onClick={() => setPer(option.key)}
              className={`py-2.5 text-sm font-black ${per === option.key ? 'bg-teal-700 text-white' : 'bg-white text-slate-600'}`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {per === 'LUMP' ? (
            <Field label="Charge amount"><NumInput value={lumpAmount} onChange={setLumpAmount} /></Field>
          ) : (
            <Field label={per === 'M' ? `Rate per mtr · ${flowQty(computed.dyedMtrs)} m` : `Rate per pc · ${flowQty(computed.dyedPcs)} pcs`}>
              <NumInput value={rate} onChange={setRate} />
            </Field>
          )}
          <Field label="GST %"><NumInput value={gstPercent} onChange={setGstPercent} placeholder="0" /></Field>
        </div>
        <div className="mt-3 space-y-1.5 text-sm">
          <div className="flex justify-between"><span className="font-semibold text-slate-700">Charge</span><span className="font-bold tabular-nums">{flowMoney(charge.chargeAmount)}</span></div>
          <div className="flex justify-between"><span className="font-semibold text-slate-700">GST</span><span className="font-bold tabular-nums">{flowMoney(charge.gstAmount)}</span></div>
          <div className="flex justify-between border-t pt-1.5"><span className="font-black text-slate-900">Total dyeing charge</span><span className="font-black tabular-nums">{flowMoney(charge.totalCharge)}</span></div>
        </div>
        <div className="mt-3">
          <ReadValue label={`Per dupatta dyeing · ${flowQty(computed.dyedPcs)} pcs`} value={flowMoney(charge.perDupattaCharge)} strong />
        </div>
      </Card>

      <CostCard summary={computed.summary} title="Cost of one suit till dyeing" />

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>

      <SaveBar
        saving={saving}
        deleting={deleting}
        label={editId ? 'Update dyeing' : 'Save dyeing'}
        onSave={save}
        onDelete={editId ? remove : undefined}
        share={editId ? { step: 'dyeing', id: editId } : null}
      />
      {picker}
    </>
  );
};
