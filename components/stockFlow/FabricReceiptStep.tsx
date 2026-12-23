import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  ALL_SECTIONS,
  FlowPhoto,
  FlowPurchase,
  FlowPurchaseRow,
  FlowReceipt,
  FlowReceiptRow,
  costSummary,
  defaultSuitPcs,
  flowDate,
  flowMoney,
  flowQty,
  lineMtrs,
  perPiece,
  isMillKind,
  pieceWord,
  receivedLineValue
} from '../../utils/stockFlowCost';
import {
  Card,
  CarriedPhotos,
  CostCard,
  Field,
  ListHeader,
  ListRow,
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
  pcs: string;
  cut: string;
  dyedPcs: number;
}

export const FabricReceiptStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return (
      <ReceiptForm
        key={editId || `new-${params.get('purchase') || ''}`}
        editId={editId}
        startPurchaseId={params.get('purchase')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <ReceiptList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const ReceiptList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowReceiptRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.receipts().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.receiptNo} ${row.challanNo} ${row.supplierName} ${row.quality || ''}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New receipt" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No fabric receipt yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Receipt ${row.receiptNo} · Challan ${row.challanNo}`}
            subtitle={`${flowDate(row.receiptDate)} · ${row.supplierName}${row.quality ? ` · ${row.quality}` : ''}`}
            stats={[
              { label: pieceWord() === 'suit' ? 'Suit pcs' : 'Sarees', value: flowQty(row.suitPcs) },
              { label: 'Per pc', value: flowMoney(row.perPieceCost), tone: 'teal' },
              ...(row.dupattaPendingPcs > 0 ? [{ label: 'Dupatta to dye', value: flowQty(row.dupattaPendingPcs), tone: 'amber' as const }] : [])
            ]}
            share={{ step: 'receipt', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const ReceiptForm: React.FC<{
  editId: string | null;
  startPurchaseId: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, startPurchaseId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowReceipt | null>(null);
  const [purchase, setPurchase] = useState<FlowPurchase | null>(null);
  const [receiptDate, setReceiptDate] = useState(todayIso());
  const [deliveryNo, setDeliveryNo] = useState('');
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [suitPcs, setSuitPcs] = useState('');
  const [suitTyped, setSuitTyped] = useState(false);
  const [loading, setLoading] = useState(Boolean(editId || startPurchaseId));
  const [picking, setPicking] = useState(false);
  const [pickRows, setPickRows] = useState<FlowPurchaseRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const importPurchase = async (purchaseId: string) => {
    setPicking(false);
    setLoading(true);
    setError('');
    try {
      const { purchase: source } = await stockFlowApi.purchase(purchaseId);
      setPurchase(source);
      setLines(source.lines.filter(line => line.pendingPcs > 0).map(line => ({
        sourceLineId: line.id,
        pcs: numText(line.pendingPcs),
        cut: numText(line.cut),
        dyedPcs: 0
      })));
      setSuitPcs('');
      setSuitTyped(false);
    } catch (err: any) {
      setError(err.message || 'Could not load that challan.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (editId) {
      (async () => {
        try {
          const { receipt } = await stockFlowApi.receipt(editId);
          const { purchase: source } = await stockFlowApi.purchase(receipt.purchaseId, receipt.id);
          setSaved(receipt);
          setPurchase(source);
          setReceiptDate(receipt.receiptDate);
          setDeliveryNo(receipt.deliveryNo || '');
          setRemark(receipt.remark || '');
          setPhotos(receipt.photos || []);
          setLines(source.lines.map(line => {
            const got = receipt.lines.find(row => row.sourceLineId === line.id);
            return {
              sourceLineId: line.id,
              pcs: got ? numText(got.pcs) : '',
              cut: numText(got?.cut ?? line.cut),
              dyedPcs: got?.dyedPcs || 0
            };
          }).filter(line => line.pcs !== '' || (source.lines.find(row => row.id === line.sourceLineId)?.pendingPcs || 0) > 0));
          setSuitPcs(numText(receipt.suitPcs));
          setSuitTyped(receipt.suitPcs !== defaultSuitPcs(receipt.lines));
        } catch (err: any) {
          setError(err.message || 'Could not load this receipt.');
        } finally {
          setLoading(false);
        }
      })();
    } else if (startPurchaseId) {
      void importPurchase(startPurchaseId);
    }
  }, [editId, startPurchaseId]);

  const openPicker = () => {
    setPicking(true);
    setPickRows(null);
    stockFlowApi.purchases(true).then(res => setPickRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const computed = useMemo(() => {
    if (!purchase) return null;
    const rows = lines.map(line => {
      const source = purchase.lines.find(row => row.id === line.sourceLineId)!;
      const pcs = toNum(line.pcs);
      const mtrs = lineMtrs(pcs, toNum(line.cut));
      const value = receivedLineValue({ pcs, mtrs, costPerMtr: source.costPerMtr, costPerPc: source.costPerPc });
      return { ...line, source, pcsN: pcs, mtrs, value, over: pcs > source.pendingPcs + 0.0001 };
    }).filter(row => row.source);
    const autoPcs = defaultSuitPcs(rows.map(row => ({ pcs: row.pcsN })));
    const suit = suitTyped && suitPcs !== '' ? toNum(suitPcs) : autoPcs;
    const receivedValue = Math.round(rows.reduce((acc, row) => acc + row.value, 0) * 100) / 100;
    const summary = costSummary({
      receiptLines: rows.map(row => ({ section: row.source.section, value: row.value })),
      suitPcs: suit
    });
    return { rows, autoPcs, suit, receivedValue, perPc: perPiece(receivedValue, suit), summary };
  }, [purchase, lines, suitPcs, suitTyped]);

  const setLine = (sourceLineId: string, patch: Partial<LineDraft>) =>
    setLines(prev => prev.map(line => (line.sourceLineId === sourceLineId ? { ...line, ...patch } : line)));

  const save = async () => {
    if (!purchase || !computed) return;
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.saveReceipt(editId, {
        purchaseId: purchase.id,
        receiptDate,
        deliveryNo,
        remark,
        photos,
        lines: lines.map(line => ({ sourceLineId: line.sourceLineId, pcs: toNum(line.pcs), cut: toNum(line.cut) })),
        suitPcs: computed.suit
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
    if (!editId || !saved || !window.confirm(`Delete receipt ${saved.receiptNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deleteReceipt(editId);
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
      title="Import fabric purchase challan"
      loading={!pickRows}
      empty="No challan with pcs still to receive."
      rows={(pickRows || []).map(row => ({
        id: row.id,
        title: `Challan ${row.challanNo} · ${row.supplierName}`,
        subtitle: `${flowDate(row.purchaseDate)}${row.quality ? ` · ${row.quality}` : ''} · ${flowMoney(row.challanAmount)}`,
        badge: `${flowQty(row.pendingPcs)} pending`,
        thumb: row.thumb,
        search: `${row.challanNo} ${row.supplierName} ${row.quality || ''}`
      }))}
      onPick={id => { void importPurchase(id); }}
      onClose={() => setPicking(false)}
    />
  );

  if (!purchase || !computed) {
    return (
      <>
        <Notice error={error} />
        <Card>
          <p className="mb-3 text-sm font-semibold text-slate-600">
            Pick the fabric purchase challan this fabric came against. Its lines, rates and photo come in.
          </p>
          <button
            type="button"
            onClick={openPicker}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
          >
            <Download className="h-5 w-5" /> Import fabric purchase challan
          </button>
        </Card>
        {picker}
      </>
    );
  }

  return (
    <>
      <Notice error={error} />
      <Card
        title={saved ? `Receipt ${saved.receiptNo}` : `Receipt ${meta?.nextReceiptNo || ''}`}
        right={!editId && (
          <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">Change challan</button>
        )}
      >
        <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">Challan {purchase.challanNo} · {purchase.supplierName}</p>
          <p className="text-xs font-semibold text-teal-800">
            {flowDate(purchase.purchaseDate)}{purchase.quality ? ` · ${purchase.quality}` : ''}{purchase.brokerName ? ` · Broker ${purchase.brokerName}` : ''}
          </p>
          <p className="text-xs font-semibold text-teal-800">
            {flowMoney(purchase.challanAmount)} · {flowMoney(purchase.perPieceCost)} per pc on {flowQty(purchase.suitPcs)} pcs
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Receipt date">
            <input type="date" className={inputClass} value={receiptDate} onChange={event => setReceiptDate(event.target.value)} />
          </Field>
          <Field label="Delivery no.">
            <input className={inputClass} value={deliveryNo} onChange={event => setDeliveryNo(event.target.value)} placeholder="Optional" />
          </Field>
        </div>
        <div className="mt-3 space-y-3">
          <CarriedPhotos groups={[{ from: 'Fabric purchase', photos: purchase.photos }]} />
          <PhotoPicker photos={photos} onChange={setPhotos} label="Photo of the fabric received" />
        </div>
      </Card>

      {ALL_SECTIONS.map(section => {
        const rows = computed.rows.filter(row => row.source.section === section.key);
        if (!rows.length) return null;
        return (
          <Card key={section.key} title={section.label}>
            <div className="space-y-2.5">
              {rows.map(row => (
                <div key={row.sourceLineId} className={`rounded-xl border p-2.5 ${row.over ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-slate-50'}`}>
                  <div className="mb-2 flex flex-wrap items-center gap-1.5">
                    <span className="mr-auto text-sm font-black text-slate-800">{row.source.part}</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-black text-slate-600">Ordered {flowQty(row.source.pcs)}</span>
                    {row.source.receivedPcs > 0 && (
                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-black text-slate-600">Earlier {flowQty(row.source.receivedPcs)}</span>
                    )}
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-800">Pending {flowQty(row.source.pendingPcs)}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Field label="Received pcs"><NumInput value={row.pcs} onChange={value => setLine(row.sourceLineId, { pcs: value })} /></Field>
                    <Field label="Cut"><NumInput value={row.cut} onChange={value => setLine(row.sourceLineId, { cut: value })} /></Field>
                    <ReadValue label="Mtrs" value={flowQty(row.mtrs)} />
                  </div>
                  <p className="mt-1.5 text-right text-xs font-bold text-slate-500">
                    Value {flowMoney(row.value)}
                    {row.dyedPcs > 0 ? ` · ${flowQty(row.dyedPcs)} in dyeing` : ''}
                  </p>
                  {row.over && <p className="text-xs font-bold text-rose-700">More than the {flowQty(row.source.pendingPcs)} pcs pending.</p>}
                </div>
              ))}
            </div>
          </Card>
        );
      })}

      <Card title="Per piece cost">
        <div className="grid grid-cols-2 gap-3">
          <Field label={`${pieceWord(purchase.flowKind) === 'suit' ? 'Suit' : 'Saree'} pcs received`}>
            <NumInput
              value={suitTyped ? suitPcs : numText(computed.autoPcs)}
              onChange={value => { setSuitPcs(value); setSuitTyped(true); }}
            />
          </Field>
          <ReadValue label="Per piece cost" value={flowMoney(computed.perPc)} strong />
        </div>
        <p className="mt-2 text-xs font-semibold text-slate-500">
          Fabric received {flowMoney(computed.receivedValue)} ÷ {flowQty(computed.suit)} pcs
        </p>
      </Card>

      <CostCard summary={computed.summary} title={`Cost of one ${pieceWord(purchase.flowKind)}`} />

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>

      {saved && (saved.dyeings.length > 0 || saved.jobAllottedPcs > 0) && (
        <Card>
          {saved.dyeings.length > 0 && (
            <p className="text-xs font-semibold text-slate-600">
              Dyeing {saved.dyeings.map(row => `${row.dyeingNo} (${flowQty(row.dyedPcs)} pcs)`).join(', ')}
            </p>
          )}
          {saved.jobAllottedPcs > 0 && (
            <p className="text-xs font-semibold text-slate-600">{flowQty(saved.jobAllottedPcs)} pcs given for job work</p>
          )}
        </Card>
      )}

      {isMillKind(purchase.flowKind) ? (
        <Notice error="This receipt is written by a cutting. Change it on the cutting step." />
      ) : (
        <SaveBar
          saving={saving}
          deleting={deleting}
          label={editId ? 'Update receipt' : 'Save receipt'}
          onSave={save}
          onDelete={editId ? remove : undefined}
          share={editId ? { step: 'receipt', id: editId } : null}
        />
      )}
      {picker}
    </>
  );
};
