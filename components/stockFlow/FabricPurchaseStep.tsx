import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  FlowPhoto,
  FlowPurchase,
  FlowPurchaseRow,
  FlowSection,
  RatePer,
  currentFlowKind,
  defaultSuitPcs,
  flowDate,
  flowMoney,
  flowQty,
  lineAmount,
  lineMtrs,
  newFlowId,
  perPiece,
  isMillKind,
  pieceWord,
  purchaseTotals,
  sectionsForKind
} from '../../utils/stockFlowCost';
import {
  Card,
  Field,
  ListHeader,
  ListRow,
  NameList,
  Notice,
  NumInput,
  PhotoPicker,
  ReadValue,
  SaveBar,
  inputClass,
  numText,
  toNum,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

interface LineDraft {
  id: string;
  section: FlowSection;
  part: string;
  pcs: string;
  cut: string;
  rate: string;
  per: RatePer;
  receivedPcs: number;
}

interface Draft {
  supplierName: string;
  challanNo: string;
  purchaseDate: string;
  quality: string;
  brokerName: string;
  remark: string;
  photos: FlowPhoto[];
  lines: LineDraft[];
  discountPercent: string;
  gstPercent: string;
  challanAmount: string;
  amountTyped: boolean;
  suitPcs: string;
  suitTyped: boolean;
}

const blankDraft = (): Draft => ({
  supplierName: '',
  challanNo: '',
  purchaseDate: todayIso(),
  quality: '',
  brokerName: '',
  remark: '',
  photos: [],
  lines: [],
  discountPercent: '',
  gstPercent: '5',
  challanAmount: '',
  amountTyped: false,
  suitPcs: '',
  suitTyped: false
});

const draftFrom = (purchase: FlowPurchase): Draft => ({
  supplierName: purchase.supplierName,
  challanNo: purchase.challanNo,
  purchaseDate: purchase.purchaseDate,
  quality: purchase.quality || '',
  brokerName: purchase.brokerName || '',
  remark: purchase.remark || '',
  photos: purchase.photos || [],
  lines: purchase.lines.map(line => ({
    id: line.id,
    section: line.section,
    part: line.part,
    pcs: numText(line.pcs),
    cut: numText(line.cut),
    rate: numText(line.rate),
    per: line.per,
    receivedPcs: line.receivedPcs || 0
  })),
  discountPercent: numText(purchase.discountPercent),
  gstPercent: numText(purchase.gstPercent),
  challanAmount: purchase.amountTyped ? numText(purchase.challanAmount) : '',
  amountTyped: purchase.amountTyped,
  suitPcs: numText(purchase.suitPcs),
  suitTyped: purchase.suitPcs !== defaultSuitPcs(purchase.lines)
});

export const FabricPurchaseStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return <PurchaseForm key={editId || 'new'} editId={editId} meta={meta} onDone={() => { reloadMeta(); go({}); }} />;
  }
  return <PurchaseList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const PurchaseList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowPurchaseRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.purchases().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.challanNo} ${row.supplierName} ${row.quality || ''}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New challan" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No fabric purchase yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Challan ${row.challanNo} · ${row.supplierName}`}
            subtitle={`${flowDate(row.purchaseDate)}${row.quality ? ` · ${row.quality}` : ''} · ${flowMoney(row.challanAmount)}`}
            stats={[
              { label: 'Per pc', value: flowMoney(row.perPieceCost), tone: 'teal' },
              { label: 'Ordered', value: flowQty(row.orderedPcs) },
              ...(row.pendingPcs > 0 ? [{ label: 'Pending', value: flowQty(row.pendingPcs), tone: 'amber' as const }] : [{ label: 'Received', value: 'all' }])
            ]}
            share={{ step: 'purchase', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const PurchaseForm: React.FC<{ editId: string | null; meta: StockFlowMeta | null; onDone: () => void }> = ({ editId, meta, onDone }) => {
  const [draft, setDraft] = useState<Draft>(() => {
    const blank = blankDraft();
    if (!editId && currentFlowKind() === 'saree-resale') {
      blank.lines = [{ id: newFlowId(), section: 'saree', part: 'SAREE', pcs: '', cut: '', rate: '', per: 'M', receivedPcs: 0 }];
    }
    return blank;
  });
  const [saved, setSaved] = useState<FlowPurchase | null>(null);
  const [loading, setLoading] = useState(Boolean(editId));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!editId) return;
    stockFlowApi.purchase(editId)
      .then(res => { setSaved(res.purchase); setDraft(draftFrom(res.purchase)); })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, [editId]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(prev => ({ ...prev, [key]: value }));
  const setLine = (id: string, patch: Partial<LineDraft>) =>
    setDraft(prev => ({ ...prev, lines: prev.lines.map(line => (line.id === id ? { ...line, ...patch } : line)) }));
  const addLine = (section: FlowSection, part: string) =>
    setDraft(prev => {
      const sameSection = prev.lines.filter(line => line.section === section);
      const template = sameSection[sameSection.length - 1] || prev.lines[prev.lines.length - 1];
      return {
        ...prev,
        lines: [
          ...prev.lines,
          {
            id: newFlowId(),
            section,
            part,
            pcs: template?.pcs || '',
            cut: '',
            rate: template?.rate || '',
            per: template?.per || 'M',
            receivedPcs: 0
          }
        ]
      };
    });

  const computed = useMemo(() => {
    const lines = draft.lines.map(line => {
      const pcs = toNum(line.pcs);
      const mtrs = lineMtrs(pcs, toNum(line.cut));
      return { ...line, pcsN: pcs, mtrs, amount: lineAmount(pcs, mtrs, toNum(line.rate), line.per) };
    });
    const totals = purchaseTotals({
      lines,
      discountPercent: toNum(draft.discountPercent),
      gstPercent: toNum(draft.gstPercent),
      typedAmount: draft.amountTyped && draft.challanAmount !== '' ? toNum(draft.challanAmount) : null
    });
    const autoPcs = defaultSuitPcs(lines.map(line => ({ pcs: line.pcsN })));
    const suitPcs = draft.suitTyped && draft.suitPcs !== '' ? toNum(draft.suitPcs) : autoPcs;
    const totalMtrs = Math.round(lines.reduce((acc, line) => acc + line.mtrs, 0) * 100) / 100;
    return { lines, totals, autoPcs, suitPcs, totalMtrs, perPc: perPiece(totals.challanAmount, suitPcs) };
  }, [draft]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.savePurchase(editId, {
        supplierName: draft.supplierName,
        challanNo: draft.challanNo,
        purchaseDate: draft.purchaseDate,
        quality: draft.quality,
        brokerName: draft.brokerName,
        remark: draft.remark,
        photos: draft.photos,
        lines: draft.lines.map(line => ({
          id: line.id,
          section: line.section,
          part: line.part,
          pcs: toNum(line.pcs),
          cut: toNum(line.cut),
          rate: toNum(line.rate),
          per: line.per
        })),
        discountPercent: toNum(draft.discountPercent),
        gstPercent: toNum(draft.gstPercent),
        amountTyped: draft.amountTyped && draft.challanAmount !== '',
        challanAmount: draft.amountTyped ? toNum(draft.challanAmount) : null,
        suitPcs: computed.suitPcs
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
    if (!editId || !window.confirm(`Delete challan ${draft.challanNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deletePurchase(editId);
      onDone();
    } catch (err: any) {
      setError(err.message || 'Could not delete.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-teal-700" />;

  const { totals } = computed;
  const kind = saved?.flowKind || currentFlowKind();
  const word = pieceWord(kind);
  const linked = isMillKind(kind);
  const halfGst = Math.round((totals.gstAmount / 2) * 100) / 100;
  const halfRate = toNum(draft.gstPercent) / 2;

  return (
    <>
      <Notice error={error} />
      {saved && saved.receipts.length > 0 && (
        <Card>
          <p className="text-sm font-bold text-slate-700">
            Received {flowQty(saved.receivedPcs)} of {flowQty(saved.orderedPcs)} pcs
            {saved.pendingPcs > 0 ? ` · ${flowQty(saved.pendingPcs)} pending` : ' · fully received'}
          </p>
          <p className="mt-1 text-xs font-semibold text-slate-500">
            Receipts {saved.receipts.map(receipt => `${receipt.receiptNo} (${flowDate(receipt.receiptDate)})`).join(', ')}
          </p>
        </Card>
      )}

      <Card title="Challan">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Supplier" className="col-span-2">
            <input className={inputClass} list="flow-suppliers" value={draft.supplierName}
              onChange={event => set('supplierName', event.target.value)} placeholder="Supplier name" />
          </Field>
          <Field label="Challan no.">
            <input className={inputClass} value={draft.challanNo} onChange={event => set('challanNo', event.target.value)} />
          </Field>
          <Field label="Date">
            <input type="date" className={inputClass} value={draft.purchaseDate} onChange={event => set('purchaseDate', event.target.value)} />
          </Field>
          <Field label="Quality">
            <input className={inputClass} list="flow-qualities" value={draft.quality} onChange={event => set('quality', event.target.value)} />
          </Field>
          <Field label="Broker">
            <input className={inputClass} list="flow-brokers" value={draft.brokerName} onChange={event => set('brokerName', event.target.value)} />
          </Field>
        </div>
        <NameList id="flow-suppliers" names={meta?.suppliers || []} />
        <NameList id="flow-qualities" names={meta?.qualities || []} />
        <NameList id="flow-brokers" names={meta?.brokers || []} />
        <div className="mt-3">
          <PhotoPicker photos={draft.photos} onChange={photos => set('photos', photos)} />
        </div>
      </Card>

      {linked && <Notice error="This challan is written by a cutting. Change it on the cutting step." />}

      {sectionsForKind(kind).map(section => {
        const lines = computed.lines.filter(line => line.section === section.key);
        return (
          <Card
            key={section.key}
            title={section.label}
            right={lines.length ? <span className="text-xs font-bold text-slate-500">{flowQty(lines.reduce((a, l) => a + l.mtrs, 0))} m</span> : null}
          >
            <div className="space-y-2.5">
              {lines.map(line => (
                <div key={line.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                  <div className="mb-2 flex items-center gap-2">
                    <select
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm font-black text-slate-800"
                      value={line.part}
                      onChange={event => setLine(line.id, { part: event.target.value })}
                    >
                      {section.parts.map(part => <option key={part} value={part}>{part}</option>)}
                    </select>
                    {line.receivedPcs > 0 && (
                      <span className="rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-black text-emerald-700">
                        {flowQty(line.receivedPcs)} received
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={line.receivedPcs > 0}
                      onClick={() => setDraft(prev => ({ ...prev, lines: prev.lines.filter(row => row.id !== line.id) }))}
                      className="rounded-lg p-2 text-rose-600 disabled:text-slate-300"
                      aria-label="Remove line"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Field label="Pcs"><NumInput value={line.pcs} onChange={value => setLine(line.id, { pcs: value })} /></Field>
                    <Field label="Cut"><NumInput value={line.cut} onChange={value => setLine(line.id, { cut: value })} /></Field>
                    <ReadValue label="Mtrs" value={flowQty(line.mtrs)} />
                    <Field label="Rate"><NumInput value={line.rate} onChange={value => setLine(line.id, { rate: value })} /></Field>
                    <Field label="Per">
                      <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-slate-200 bg-white">
                        {(['M', 'PCS'] as RatePer[]).map(per => (
                          <button
                            key={per}
                            type="button"
                            onClick={() => setLine(line.id, { per })}
                            className={`py-2.5 text-sm font-black ${line.per === per ? 'bg-teal-700 text-white' : 'text-slate-600'}`}
                          >
                            {per === 'M' ? 'Mtr' : 'Pc'}
                          </button>
                        ))}
                      </div>
                    </Field>
                    <ReadValue label="Amount" value={flowQty(line.amount)} />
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

      <Card title="Challan amount">
        <div className="space-y-2 text-sm">
          <Row label={`Total amount · ${flowQty(computed.totalMtrs)} m`} value={flowMoney(totals.grossAmount)} />
          <div className="flex items-center justify-between gap-3">
            <span className="font-semibold text-slate-700">Discount %</span>
            <div className="flex items-center gap-2">
              <NumInput className="!w-20 !py-1.5" value={draft.discountPercent} onChange={value => set('discountPercent', value)} placeholder="0" />
              <span className="w-28 text-right font-bold tabular-nums text-rose-700">− {flowMoney(totals.discountAmount)}</span>
            </div>
          </div>
          <Row label="Total before tax" value={flowMoney(totals.taxableAmount)} />
          <div className="flex items-center justify-between gap-3">
            <span className="font-semibold text-slate-700">GST %</span>
            <div className="flex items-center gap-2">
              <NumInput className="!w-20 !py-1.5" value={draft.gstPercent} onChange={value => set('gstPercent', value)} placeholder="0" />
              <span className="w-28 text-right font-bold tabular-nums">{flowMoney(totals.gstAmount)}</span>
            </div>
          </div>
          {totals.gstAmount > 0 && (
            <p className="text-right text-xs font-semibold text-slate-500">
              CGST {flowQty(halfRate)}% {flowMoney(halfGst)} · SGST {flowQty(halfRate)}% {flowMoney(halfGst)}
            </p>
          )}
          <Row label="Round off" value={flowMoney(totals.roundOff)} />
          <div className="border-t pt-2.5">
            <Field label="Total challan amount">
              <NumInput
                className="!text-xl !font-black text-teal-800"
                value={draft.amountTyped ? draft.challanAmount : numText(totals.calculatedAmount)}
                onChange={value => setDraft(prev => ({ ...prev, challanAmount: value, amountTyped: true }))}
              />
            </Field>
            {draft.amountTyped && draft.challanAmount !== '' && toNum(draft.challanAmount) !== totals.calculatedAmount && (
              <button
                type="button"
                onClick={() => setDraft(prev => ({ ...prev, challanAmount: '', amountTyped: false }))}
                className="mt-1 text-xs font-black text-teal-700 underline"
              >
                Typed amount. Use calculated {flowMoney(totals.calculatedAmount)}
              </button>
            )}
          </div>
        </div>
      </Card>

      <Card title="Per piece cost">
        <div className="grid grid-cols-2 gap-3">
          <Field label={word === 'suit' ? 'Suit pcs' : 'Sarees'}>
            <NumInput
              value={draft.suitTyped ? draft.suitPcs : numText(computed.autoPcs)}
              onChange={value => setDraft(prev => ({ ...prev, suitPcs: value, suitTyped: true }))}
            />
          </Field>
          <ReadValue label="Per piece cost" value={flowMoney(computed.perPc)} strong />
        </div>
        {draft.suitTyped && toNum(draft.suitPcs) !== computed.autoPcs && computed.autoPcs > 0 && (
          <button
            type="button"
            onClick={() => setDraft(prev => ({ ...prev, suitPcs: '', suitTyped: false }))}
            className="mt-2 text-xs font-black text-teal-700 underline"
          >
            Use {flowQty(computed.autoPcs)} pcs from the lines
          </button>
        )}
        <p className="mt-2 text-xs font-semibold text-slate-500">
          {flowMoney(totals.challanAmount)} ÷ {flowQty(computed.suitPcs)} pcs
        </p>
      </Card>

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={draft.remark} onChange={event => set('remark', event.target.value)} />
      </Card>

      {!linked && (
        <SaveBar
          saving={saving}
          deleting={deleting}
          label={editId ? 'Update challan' : 'Save challan'}
          onSave={save}
          onDelete={editId ? remove : undefined}
          share={editId ? { step: 'purchase', id: editId } : null}
        />
      )}
    </>
  );
};

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between gap-3">
    <span className="font-semibold text-slate-700">{label}</span>
    <span className="font-bold tabular-nums text-slate-900">{value}</span>
  </div>
);
