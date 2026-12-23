import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  FlowJobReceipt,
  FlowJobReceiptRow,
  FlowJobWorkRow,
  FlowPhoto,
  JobReceiptSource,
  currentFlowKind,
  flowDate,
  flowMoney,
  flowQty,
  pieceWord
} from '../../utils/stockFlowCost';
import {
  Card,
  CarriedPhotos,
  Chip,
  CostCard,
  DesignCostTable,
  DesignPhotos,
  Field,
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

export const JobReceiptStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return (
      <JobReceiptForm
        key={editId || `new-${params.get('job') || ''}`}
        editId={editId}
        startJobId={params.get('job')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <JobReceiptList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const JobReceiptList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowJobReceiptRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.jobReceipts().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.jobReceiptNo} ${row.jobNo} ${row.challanNo} ${row.supplierName} ${row.designs.join(' ')}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New receipt" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No job work receipt yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Receipt ${row.jobReceiptNo} · Job ${row.jobNo}`}
            subtitle={`${flowDate(row.receiptDate)} · ${row.designs.join(', ')}`}
            stats={[
              { label: 'Received', value: flowQty(row.totalPcs) },
              ...(row.stockPcs > 0 ? [{ label: 'In stock', value: flowQty(row.stockPcs), tone: 'teal' as const }] : [])
            ]}
            share={{ step: 'job-receipt', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const JobReceiptForm: React.FC<{
  editId: string | null;
  startJobId: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, startJobId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowJobReceipt | null>(null);
  const [source, setSource] = useState<JobReceiptSource | null>(null);
  const [receiptDate, setReceiptDate] = useState(todayIso());
  const [remark, setRemark] = useState('');
  const [photos, setPhotos] = useState<FlowPhoto[]>([]);
  const [pcs, setPcs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(Boolean(editId || startJobId));
  const [picking, setPicking] = useState(false);
  const [pickRows, setPickRows] = useState<FlowJobWorkRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const importJob = async (jobWorkId: string) => {
    setPicking(false);
    setLoading(true);
    setError('');
    try {
      const { source: loaded } = await stockFlowApi.jobReceiptSource(jobWorkId);
      setSource(loaded);
      setPcs(Object.fromEntries(loaded.lines.map(line => [line.programId, numText(line.pendingPcs)])));
    } catch (err: any) {
      setError(err.message || 'Could not load that job work.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (editId) {
      stockFlowApi.jobReceipt(editId)
        .then(({ jobReceipt }) => {
          setSaved(jobReceipt);
          setSource(jobReceipt.source);
          setReceiptDate(jobReceipt.receiptDate);
          setRemark(jobReceipt.remark || '');
          setPhotos(jobReceipt.photos || []);
          setPcs(Object.fromEntries(jobReceipt.lines.map(line => [line.programId, numText(line.pcs)])));
        })
        .catch(err => setError(err.message || 'Could not load this receipt.'))
        .finally(() => setLoading(false));
    } else if (startJobId) {
      void importJob(startJobId);
    }
  }, [editId, startJobId]);

  const openPicker = () => {
    setPicking(true);
    setPickRows(null);
    stockFlowApi.jobWorks(true).then(res => setPickRows(res.rows)).catch(err => { setError(err.message); setPicking(false); });
  };

  const stitchedBy = useMemo(
    () => Object.fromEntries((saved?.lines || []).map(line => [line.programId, line.stitchedPcs])),
    [saved]
  );

  const computed = useMemo(() => {
    if (!source) return null;
    const lines = source.lines
      .filter(line => line.pendingPcs > 0 || pcs[line.programId])
      .map(line => {
        const now = toNum(pcs[line.programId]);
        return { ...line, now, over: now > line.pendingPcs + 0.0001, value: Math.round(now * line.costPerPc * 100) / 100 };
      });
    const totalPcs = lines.reduce((acc, line) => acc + line.now, 0);
    const totalValue = Math.round(lines.reduce((acc, line) => acc + line.value, 0) * 100) / 100;
    return { lines, totalPcs, totalValue };
  }, [source, pcs]);

  const save = async () => {
    if (!source) return;
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.saveJobReceipt(editId, {
        jobWorkId: source.jobWork.id,
        receiptDate,
        remark,
        photos,
        lines: source.lines.map(line => ({ programId: line.programId, pcs: toNum(pcs[line.programId]) }))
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
    if (!editId || !saved || !window.confirm(`Delete job work receipt ${saved.jobReceiptNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deleteJobReceipt(editId);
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
      title="Import job work (step 4)"
      loading={!pickRows}
      empty="No job work with designs still to receive."
      rows={(pickRows || []).map(row => ({
        id: row.id,
        title: `Job ${row.jobNo} · ${row.khatas.join(', ')}`,
        subtitle: `${flowDate(row.jobDate)} · Challan ${row.challanNo} · ${row.supplierName}`,
        badge: `${flowQty(row.pendingPcs)} pending`,
        thumb: row.thumb,
        search: `${row.jobNo} ${row.challanNo} ${row.supplierName} ${row.khatas.join(' ')}`
      }))}
      onPick={id => { void importJob(id); }}
      onClose={() => setPicking(false)}
    />
  );

  if (!source || !computed) {
    return (
      <>
        <Notice error={error} />
        <Card>
          <p className="mb-3 text-sm font-semibold text-slate-600">
            Pick the job work the khatawala is returning. Each program / design, its photo and its rate come in.
          </p>
          <button
            type="button"
            onClick={openPicker}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
          >
            <Download className="h-5 w-5" /> Import job work
          </button>
        </Card>
        {picker}
      </>
    );
  }

  const job = source.jobWork;
  return (
    <>
      <Notice error={error} />
      <Card
        title={saved ? `Job work receipt ${saved.jobReceiptNo}` : `Job work receipt ${meta?.nextJobReceiptNo || ''}`}
        right={!editId && (
          <button type="button" onClick={openPicker} className="text-xs font-black text-teal-700 underline">Change job work</button>
        )}
      >
        <div className="mb-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">
            Job {job.jobNo} · {job.dyeingNo ? `Dyeing ${job.dyeingNo} · ` : ''}Receipt {job.receiptNo} · Challan {job.challanNo}
          </p>
          <p className="text-xs font-semibold text-teal-800">
            {flowDate(job.jobDate)} · {job.supplierName}{job.quality ? ` · ${job.quality}` : ''}
          </p>
        </div>
        <Field label="Receipt date">
          <input type="date" className={inputClass} value={receiptDate} onChange={event => setReceiptDate(event.target.value)} />
        </Field>
        <div className="mt-3 space-y-3">
          <CarriedPhotos groups={['Fabric purchase', 'Fabric receipt', 'Dupatta dyeing'].map(from => ({
            from,
            photos: source.photos.filter(photo => photo.from === from)
          }))} />
          <PhotoPicker photos={photos} onChange={setPhotos} label="Photo of the pcs received" />
        </div>
      </Card>

      <CostCard summary={source.summary} title={`${pieceWord(currentFlowKind()) === 'suit' ? 'Suit' : 'Saree'} cost before job work`} />

      {computed.lines.map(line => (
        <Card
          key={line.programId}
          title={line.designName}
          right={<span className="text-xs font-bold text-slate-500">{line.khataName}</span>}
        >
          <DesignPhotos photos={line.photos} />
          <div className="my-2 flex flex-wrap gap-1.5">
            <Chip>Given {flowQty(line.givenPcs)}</Chip>
            {line.receivedPcs > 0 && <Chip>Earlier {flowQty(line.receivedPcs)}</Chip>}
            <Chip tone="amber">Pending {flowQty(Math.max(0, line.pendingPcs - line.now))}</Chip>
            {stitchedBy[line.programId] > 0 && <Chip tone="emerald">{flowQty(stitchedBy[line.programId])} in stitching</Chip>}
          </div>
          <div className={`rounded-xl p-2.5 ${line.over ? 'bg-rose-50' : 'bg-slate-50'}`}>
            <Field label={`Received pcs · ${flowQty(line.pendingPcs)} pending`}>
              <NumInput value={pcs[line.programId] || ''} onChange={value => setPcs(prev => ({ ...prev, [line.programId]: value }))} />
            </Field>
            {line.over && <p className="mt-1 text-xs font-bold text-rose-700">More than the {flowQty(line.pendingPcs)} pcs pending.</p>}
          </div>
          <div className="mt-2">
            <DesignCostTable rows={line.costRows} total={line.costPerPc} />
          </div>
          {line.now > 0 && (
            <p className="mt-1.5 text-right text-xs font-bold text-slate-500">
              {flowQty(line.now)} pcs × {flowMoney(line.costPerPc)} = {flowMoney(line.value)}
            </p>
          )}
        </Card>
      ))}

      <Card title="Design-wise cost till now">
        <div className="space-y-1.5 text-sm">
          {computed.lines.filter(line => line.now > 0).map(line => (
            <div key={line.programId} className="flex justify-between gap-2">
              <span className="font-semibold text-slate-700">{line.designName} · {flowQty(line.now)} pcs</span>
              <span className="shrink-0 font-black tabular-nums text-teal-800">{flowMoney(line.costPerPc)}</span>
            </div>
          ))}
          <div className="flex justify-between border-t pt-1.5">
            <span className="font-black text-slate-900">Received {flowQty(computed.totalPcs)} pcs</span>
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
        label={editId ? 'Update receipt' : 'Save receipt'}
        onSave={save}
        onDelete={editId ? remove : undefined}
        share={editId ? { step: 'job-receipt', id: editId } : null}
      />
      {picker}
    </>
  );
};
