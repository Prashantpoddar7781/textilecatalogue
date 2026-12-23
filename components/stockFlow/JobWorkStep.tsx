import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, Plus, Trash2, UserPlus } from 'lucide-react';
import { StockFlowMeta, stockFlowApi } from '../../services/api';
import {
  FlowDyeingRow,
  FlowJobWork,
  FlowJobWorkRow,
  FlowPhoto,
  FlowReceiptRow,
  JobSource,
  flowDate,
  flowMoney,
  flowQty,
  newFlowId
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
  SaveBar,
  inputClass,
  numText,
  toNum,
  todayIso,
  useFlowQuery
} from './StockFlowUi';

interface ProgramDraft {
  id: string;
  name: string;
  pcs: string;
  rate: string;
  photos: FlowPhoto[];
}

interface KhataDraft {
  id: string;
  khataName: string;
  pcs: string;
  programs: ProgramDraft[];
}

const blankKhata = (): KhataDraft => ({ id: newFlowId(), khataName: '', pcs: '', programs: [] });

const round2 = (value: number) => Math.round(value * 100) / 100;

export const JobWorkStep: React.FC<{ meta: StockFlowMeta | null; reloadMeta: () => void }> = ({ meta, reloadMeta }) => {
  const { params, go } = useFlowQuery();
  const editId = params.get('edit');
  const isNew = params.get('new') === '1';
  if (editId || isNew) {
    return (
      <JobForm
        key={editId || `new-${params.get('receipt') || ''}-${params.get('dyeing') || ''}`}
        editId={editId}
        startReceiptId={params.get('receipt')}
        startDyeingId={params.get('dyeing')}
        meta={meta}
        onDone={() => { reloadMeta(); go({}); }}
      />
    );
  }
  return <JobList onOpen={id => go({ edit: id })} onNew={() => go({ new: '1' })} />;
};

const JobList: React.FC<{ onOpen: (id: string) => void; onNew: () => void }> = ({ onOpen, onNew }) => {
  const [rows, setRows] = useState<FlowJobWorkRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    stockFlowApi.jobWorks().then(res => setRows(res.rows)).catch(err => setError(err.message));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows || []).filter(row => !q || `${row.jobNo} ${row.challanNo} ${row.supplierName} ${row.khatas.join(' ')}`.toLowerCase().includes(q));
  return (
    <>
      <ListHeader query={query} onQuery={setQuery} onNew={onNew} newLabel="+ New job work" />
      <Notice error={error} />
      {!rows && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-teal-700" />}
      {rows && !shown.length && <p className="py-10 text-center text-sm font-semibold text-slate-500">No job work yet.</p>}
      <div className="space-y-2">
        {shown.map(row => (
          <ListRow
            key={row.id}
            thumb={row.thumb}
            title={`Job ${row.jobNo} · ${row.khatas.join(', ') || 'No khatawala'}`}
            subtitle={`${flowDate(row.jobDate)} · ${row.sourceType === 'dyeing' ? `Dyeing ${row.dyeingNo}` : `Receipt ${row.receiptNo}`} · Challan ${row.challanNo} · ${row.supplierName}`}
            stats={[
              { label: 'Pcs', value: flowQty(row.totalPcs) },
              ...(row.totalPcs - row.programPcs > 0 ? [{ label: 'No program', value: flowQty(row.totalPcs - row.programPcs), tone: 'amber' as const }] : []),
              { label: 'Cost till now', value: flowMoney(row.carriedCost), tone: 'teal' }
            ]}
            share={{ step: 'job-work', id: row.id }}
            onOpen={() => onOpen(row.id)}
          />
        ))}
      </div>
    </>
  );
};

const JobForm: React.FC<{
  editId: string | null;
  startReceiptId: string | null;
  startDyeingId: string | null;
  meta: StockFlowMeta | null;
  onDone: () => void;
}> = ({ editId, startReceiptId, startDyeingId, meta, onDone }) => {
  const [saved, setSaved] = useState<FlowJobWork | null>(null);
  const [source, setSource] = useState<JobSource | null>(null);
  const [jobDate, setJobDate] = useState(todayIso());
  const [remark, setRemark] = useState('');
  const [khatas, setKhatas] = useState<KhataDraft[]>([blankKhata()]);
  const [loading, setLoading] = useState(Boolean(editId || startReceiptId || startDyeingId));
  const [picking, setPicking] = useState<'receipt' | 'dyeing' | null>(null);
  const [receiptRows, setReceiptRows] = useState<FlowReceiptRow[] | null>(null);
  const [dyeingRows, setDyeingRows] = useState<FlowDyeingRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const importSource = async (params: { receiptId?: string; dyeingId?: string }) => {
    setPicking(null);
    setLoading(true);
    setError('');
    try {
      const { source: loaded } = await stockFlowApi.jobSource(params);
      setSource(loaded);
    } catch (err: any) {
      setError(err.message || 'Could not load that entry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (editId) {
      stockFlowApi.jobWork(editId)
        .then(({ jobWork }) => {
          setSaved(jobWork);
          setSource(jobWork.source);
          setJobDate(jobWork.jobDate);
          setRemark(jobWork.remark || '');
          setKhatas(jobWork.allotments.length
            ? jobWork.allotments.map(allotment => ({
              id: allotment.id,
              khataName: allotment.khataName,
              pcs: numText(allotment.pcs),
              programs: allotment.programs.map(program => ({
                id: program.id,
                name: program.name,
                pcs: numText(program.pcs),
                rate: numText(program.rate),
                photos: program.photos || []
              }))
            }))
            : [blankKhata()]);
        })
        .catch(err => setError(err.message || 'Could not load this job work.'))
        .finally(() => setLoading(false));
    } else if (startDyeingId) {
      void importSource({ dyeingId: startDyeingId });
    } else if (startReceiptId) {
      void importSource({ receiptId: startReceiptId });
    }
  }, [editId, startReceiptId, startDyeingId]);

  const openPicker = (kind: 'receipt' | 'dyeing') => {
    setPicking(kind);
    if (kind === 'receipt') {
      setReceiptRows(null);
      stockFlowApi.receipts('forJob').then(res => setReceiptRows(res.rows)).catch(err => { setError(err.message); setPicking(null); });
    } else {
      setDyeingRows(null);
      stockFlowApi.dyeings(true).then(res => setDyeingRows(res.rows)).catch(err => { setError(err.message); setPicking(null); });
    }
  };

  const programCount = khatas.reduce((acc, khata) => acc + khata.programs.length, 0);

  const updateKhata = (id: string, patch: Partial<KhataDraft>) =>
    setKhatas(prev => prev.map(khata => (khata.id === id ? { ...khata, ...patch } : khata)));
  const updateProgram = (khataId: string, programId: string, patch: Partial<ProgramDraft>) =>
    setKhatas(prev => prev.map(khata => (khata.id === khataId
      ? { ...khata, programs: khata.programs.map(program => (program.id === programId ? { ...program, ...patch } : program)) }
      : khata)));
  const addProgram = (khataId: string) =>
    setKhatas(prev => prev.map(khata => {
      if (khata.id !== khataId) return khata;
      const used = khata.programs.reduce((acc, program) => acc + toNum(program.pcs), 0);
      const left = Math.max(0, toNum(khata.pcs) - used);
      return {
        ...khata,
        programs: [...khata.programs, { id: newFlowId(), name: `P${programCount + 1}`, pcs: numText(left), rate: '', photos: [] }]
      };
    }));

  const computed = useMemo(() => {
    if (!source) return null;
    const carried = source.summary.totalPerSuit;
    const rows = khatas.map(khata => {
      const pcs = toNum(khata.pcs);
      const programs = khata.programs.map(program => {
        const programPcs = toNum(program.pcs);
        const rate = toNum(program.rate);
        return { ...program, pcsN: programPcs, rateN: rate, amount: round2(programPcs * rate), finalCost: round2(carried + rate) };
      });
      const programPcs = programs.reduce((acc, program) => acc + program.pcsN, 0);
      return { ...khata, pcsN: pcs, programs, programPcs, noProgram: round2(pcs - programPcs) };
    });
    const totalPcs = rows.reduce((acc, row) => acc + row.pcsN, 0);
    const programPcs = rows.reduce((acc, row) => acc + row.programPcs, 0);
    const jobAmount = round2(rows.reduce((acc, row) => acc + row.programs.reduce((a, p) => a + p.amount, 0), 0));
    const designMap = new Map<string, { name: string; khatas: Set<string>; pcs: number; amount: number }>();
    for (const row of rows) {
      for (const program of row.programs) {
        if (!program.pcsN) continue;
        const name = program.name.trim() || 'Unnamed';
        const key = name.toUpperCase();
        const design = designMap.get(key) || { name, khatas: new Set<string>(), pcs: 0, amount: 0 };
        design.pcs += program.pcsN;
        design.amount += program.amount;
        if (row.khataName.trim()) design.khatas.add(row.khataName.trim());
        designMap.set(key, design);
      }
    }
    const designs = [...designMap.values()].map(design => {
      const rate = design.pcs ? round2(design.amount / design.pcs) : 0;
      const perPc = round2(carried + rate);
      return { ...design, rate, perPc, value: round2(perPc * design.pcs) };
    });
    return { carried, rows, totalPcs, programPcs, jobAmount, designs, left: round2(source.availablePcs - totalPcs) };
  }, [source, khatas]);
  const received = saved?.receivedByProgram || {};

  const save = async () => {
    if (!source) return;
    setSaving(true);
    setError('');
    try {
      await stockFlowApi.saveJobWork(editId, {
        sourceType: source.sourceType,
        receiptId: source.receipt.id,
        dyeingId: source.dyeing?.id || null,
        jobDate,
        remark,
        allotments: khatas.map(khata => ({
          id: khata.id,
          khataName: khata.khataName,
          pcs: toNum(khata.pcs),
          programs: khata.programs.map(program => ({
            id: program.id,
            name: program.name,
            pcs: toNum(program.pcs),
            rate: toNum(program.rate),
            photos: program.photos
          }))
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
    if (!editId || !saved || !window.confirm(`Delete job work ${saved.jobNo}?`)) return;
    setDeleting(true);
    setError('');
    try {
      await stockFlowApi.deleteJobWork(editId);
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
      title={picking === 'receipt' ? 'Import from fabric receipt (step 2)' : 'Import from dupatta dyeing (step 3)'}
      loading={picking === 'receipt' ? !receiptRows : !dyeingRows}
      empty={picking === 'receipt' ? 'No receipt with pcs left for job work.' : 'No dyeing with pcs left for job work.'}
      rows={picking === 'receipt'
        ? (receiptRows || []).map(row => ({
          id: row.id,
          title: `Receipt ${row.receiptNo} · Challan ${row.challanNo}`,
          subtitle: `${flowDate(row.receiptDate)} · ${row.supplierName} · ${flowMoney(row.perPieceCost)} per pc`,
          badge: `${flowQty(row.jobAvailablePcs)} pcs`,
          thumb: row.thumb,
          search: `${row.receiptNo} ${row.challanNo} ${row.supplierName} ${row.quality || ''}`
        }))
        : (dyeingRows || []).map(row => ({
          id: row.id,
          title: `Dyeing ${row.dyeingNo} · Receipt ${row.receiptNo}`,
          subtitle: `${flowDate(row.dyeingDate)} · ${row.supplierName}${row.dyerName ? ` · ${row.dyerName}` : ''} · ${flowMoney(row.totalPerSuit)} per suit`,
          badge: `${flowQty(row.jobAvailablePcs)} pcs`,
          thumb: row.thumb,
          search: `${row.dyeingNo} ${row.receiptNo} ${row.challanNo} ${row.supplierName} ${row.dyerName || ''}`
        }))}
      onPick={id => { void importSource(picking === 'receipt' ? { receiptId: id } : { dyeingId: id }); }}
      onClose={() => setPicking(null)}
    />
  );

  if (!source || !computed) {
    return (
      <>
        <Notice error={error} />
        <Card title="Import">
          <p className="mb-3 text-sm font-semibold text-slate-600">
            Pick where the pcs come from. The cost and photos of the earlier steps come in with them.
          </p>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => openPicker('receipt')}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 py-4 text-base font-black text-white shadow"
            >
              <Download className="h-5 w-5" /> From fabric receipt (step 2)
            </button>
            <button
              type="button"
              onClick={() => openPicker('dyeing')}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-teal-700 py-4 text-base font-black text-teal-800"
            >
              <Download className="h-5 w-5" /> From dupatta dyeing (step 3)
            </button>
          </div>
        </Card>
        {picker}
      </>
    );
  }

  const purchase = source.receipt.purchase;
  const photoGroups = ['Fabric purchase', 'Fabric receipt', 'Dupatta dyeing'].map(from => ({
    from,
    photos: source.photos.filter(photo => photo.from === from)
  }));

  return (
    <>
      <Notice error={error} />
      <Card
        title={saved ? `Job work ${saved.jobNo}` : `Job work ${meta?.nextJobNo || ''}`}
        right={!editId && (
          <button type="button" onClick={() => setSource(null)} className="text-xs font-black text-teal-700 underline">Change import</button>
        )}
      >
        <CarriedPhotos groups={photoGroups} />
        <div className="my-3 rounded-xl bg-teal-50 p-3 text-sm">
          <p className="font-black text-teal-900">
            {source.dyeing ? `Dyeing ${source.dyeing.dyeingNo} · ` : ''}Receipt {source.receipt.receiptNo} · Challan {purchase.challanNo}
          </p>
          <p className="text-xs font-semibold text-teal-800">
            {purchase.supplierName}{purchase.quality ? ` · ${purchase.quality}` : ''}
            {source.dyeing?.dyerName ? ` · Dyer ${source.dyeing.dyerName}` : ''}
          </p>
          <p className="mt-1 text-base font-black text-teal-900">{flowQty(source.availablePcs)} pcs available</p>
        </div>
        <Field label="Job work date">
          <input type="date" className={inputClass} value={jobDate} onChange={event => setJobDate(event.target.value)} />
        </Field>
      </Card>

      <CostCard summary={source.summary} />

      <NameList id="flow-khatas" names={meta?.khatas || []} />
      <NameList id="flow-programs" names={meta?.programs || []} />

      {computed.rows.map((khata, khataIndex) => (
        <Card
          key={khata.id}
          title={khata.khataName || `Khatawala ${khataIndex + 1}`}
          right={
            <button
              type="button"
              onClick={() => setKhatas(prev => (prev.length > 1 ? prev.filter(row => row.id !== khata.id) : [blankKhata()]))}
              className="rounded-lg p-1.5 text-rose-600"
              aria-label="Remove khatawala"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          }
        >
          <div className="grid grid-cols-3 gap-2">
            <Field label="Khatawala name" className="col-span-2">
              <input className={inputClass} list="flow-khatas" value={khata.khataName}
                onChange={event => updateKhata(khata.id, { khataName: event.target.value })} placeholder="K1" />
            </Field>
            <Field label="Pcs given"><NumInput value={khata.pcs} onChange={value => updateKhata(khata.id, { pcs: value })} /></Field>
          </div>

          <div className="mt-3 space-y-2.5">
            {khata.programs.map(program => (
              <div key={program.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Program / design name" className="col-span-2">
                    <input className={inputClass} list="flow-programs" value={program.name}
                      onChange={event => updateProgram(khata.id, program.id, { name: event.target.value })} />
                  </Field>
                  <Field label="Pcs"><NumInput value={program.pcs} onChange={value => updateProgram(khata.id, program.id, { pcs: value })} /></Field>
                  <Field label="Rate / pc"><NumInput value={program.rate} onChange={value => updateProgram(khata.id, program.id, { rate: value })} /></Field>
                </div>
                {received[program.id] > 0 && (
                  <p className="mt-1.5 text-xs font-black text-emerald-700">{flowQty(received[program.id])} pcs received back</p>
                )}
                <div className="mt-2">
                  <PhotoPicker
                    compact
                    label="Program photo"
                    photos={program.photos}
                    onChange={photos => updateProgram(khata.id, program.id, { photos })}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between rounded-lg bg-white px-2.5 py-2 text-xs">
                  <span className="font-semibold text-slate-600">
                    {flowQty(program.pcsN)} pcs · job {flowMoney(program.amount)}
                  </span>
                  <span className="font-black text-teal-800">Cost per pc {flowMoney(program.finalCost)}</span>
                </div>
                {!received[program.id] && (
                  <button
                    type="button"
                    onClick={() => updateKhata(khata.id, { programs: khata.programs.filter(row => row.id !== program.id) })}
                    className="mt-1.5 text-xs font-black text-rose-600"
                  >
                    Remove program
                  </button>
                )}
              </div>
            ))}
            {khata.pcsN > 0 && (
              <div className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm font-black ${
                khata.noProgram < 0 ? 'bg-rose-50 text-rose-700' : khata.noProgram > 0 ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'
              }`}>
                <span>{khata.noProgram < 0 ? 'Programs are more than pcs given' : 'No program yet'}</span>
                <span className="tabular-nums">{flowQty(Math.abs(khata.noProgram))} pcs</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => addProgram(khata.id)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-teal-300 py-2.5 text-sm font-black text-teal-800"
            >
              <Plus className="h-4 w-4" /> Add program
            </button>
          </div>
        </Card>
      ))}

      <button
        type="button"
        onClick={() => setKhatas(prev => [...prev, blankKhata()])}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-white py-3.5 text-sm font-black text-slate-700"
      >
        <UserPlus className="h-4 w-4" /> Add khatawala
      </button>

      {computed.designs.length > 0 && (
        <Card title="Design-wise cost">
          <div className="space-y-2">
            {computed.designs.map(design => (
              <div key={design.name} className="rounded-xl bg-slate-50 p-2.5 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-black text-slate-900">{design.name}</p>
                    <p className="text-xs font-semibold text-slate-500">
                      {flowQty(design.pcs)} pcs{design.khatas.size ? ` · ${[...design.khatas].join(', ')}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-base font-black tabular-nums text-teal-800">{flowMoney(design.perPc)}</p>
                    <p className="text-[11px] font-bold text-slate-500">per pc</p>
                  </div>
                </div>
                <p className="mt-1 text-xs font-semibold text-slate-600">
                  Suit {flowMoney(computed.carried)} + job {flowMoney(design.rate)} · value {flowMoney(design.value)}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Job work summary">
        <div className="space-y-1.5 text-sm">
          {computed.rows.filter(row => row.khataName || row.pcsN).map(row => (
            <div key={row.id} className="flex justify-between gap-2">
              <span className="font-semibold text-slate-700">
                {row.khataName || 'Khatawala'}
                {row.programs.length ? ` · ${row.programs.map(p => `${p.name || 'P'} ${flowQty(p.pcsN)}`).join(', ')}` : ''}
              </span>
              <span className="shrink-0 font-bold tabular-nums">{flowQty(row.pcsN)} pcs</span>
            </div>
          ))}
          <div className="flex justify-between border-t pt-1.5">
            <span className="font-black text-slate-900">Given</span>
            <span className="font-black tabular-nums">{flowQty(computed.totalPcs)} of {flowQty(source.availablePcs)}</span>
          </div>
          <div className="flex justify-between">
            <span className="font-semibold text-slate-700">In a program</span>
            <span className="font-bold tabular-nums">{flowQty(computed.programPcs)}</span>
          </div>
          <div className="flex justify-between">
            <span className="font-semibold text-slate-700">No program yet</span>
            <span className="font-bold tabular-nums">{flowQty(round2(computed.totalPcs - computed.programPcs))}</span>
          </div>
          <div className={`flex justify-between ${computed.left < 0 ? 'text-rose-700' : ''}`}>
            <span className="font-semibold">{computed.left < 0 ? 'Given more than available' : 'Not given yet'}</span>
            <span className="font-bold tabular-nums">{flowQty(Math.abs(computed.left))}</span>
          </div>
          <div className="flex justify-between border-t pt-1.5">
            <span className="font-black text-slate-900">Job work amount</span>
            <span className="font-black tabular-nums text-teal-800">{flowMoney(computed.jobAmount)}</span>
          </div>
        </div>
      </Card>

      <Card title="Remark">
        <textarea className={`${inputClass} min-h-[72px]`} value={remark} onChange={event => setRemark(event.target.value)} />
      </Card>

      <SaveBar
        saving={saving}
        deleting={deleting}
        label={editId ? 'Update job work' : 'Save job work'}
        onSave={save}
        onDelete={editId ? remove : undefined}
        share={editId ? { step: 'job-work', id: editId } : null}
      />
      {picker}
    </>
  );
};
