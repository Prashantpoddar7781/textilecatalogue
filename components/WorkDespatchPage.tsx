import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { postingPartyAccountType } from '../constants/erpTransactionPostingRules';
import { getGstDefaultsForTransactionType } from '../constants/erpTransactionTypes';
import { salesOrdersApi, workDespatchesApi } from '../services/api';
import { AccountParty, ErpSession, SalesItemMaster, WorkLineItem } from '../types';
import { AccountNameField, partyAccountOptions } from './AccountNameField';
import { AccountsInformationDialog, AddPartyConfirmDialog } from './AccountsInformationDialog';
import { GstTypeSelect, useMissingGstPrompt } from './GstTypeField';
import { gstTypeFromGstin, isNonGstType } from '../utils/partyGst';
import { DeleteEntryButton } from './DeleteEntryButton';
import { ErpFormShell } from './ErpFormShell';
import { ErpSaveButton } from './ErpSaveButton';
import { ErpPageBack } from './ErpPageBack';
import { ErpTopMenu } from './ErpTopMenu';
import { MasterNameInput } from './MasterNameInput';
import { useVoucherJump } from '../hooks/useVoucherJump';
import { copyLines } from '../hooks/useEntryCopyPaste';
import { rememberEntryType, rememberedEntryType } from '../utils/continueEntry';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

const today = () => new Date().toISOString().slice(0, 10);
const toNum = (v: string | number) => Number(v) || 0;
const round2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const DEFAULT_CUT = 6.3;
const inputClass = 'w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm font-semibold outline-none focus:border-violet-400';
const labelClass = 'mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500';

const emptyLine = (): WorkLineItem => ({
  itemName: '',
  bundles: 0,
  jobType: 'HAND WORK',
  unit: 'PCS',
  pcs: 0,
  cut: DEFAULT_CUT,
  mtsQty: 0,
  rate: 0,
  amount: 0,
  fabricRate: 0,
  taxableValue: 0
});

export const WorkDespatchPage: React.FC<Props> = ({ onBack, erpSession }) => {
  const urlEditId = useMemo(() => new URLSearchParams(window.location.search).get('edit'), []);
  const [editId, setEditId] = useState<string | null>(urlEditId);
  const isEditMode = Boolean(editId);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [pendingNewParty, setPendingNewParty] = useState('');
  const [showAddConfirm, setShowAddConfirm] = useState(false);
  const [showAccountsDialog, setShowAccountsDialog] = useState(false);
  const [allowUnknownParty, setAllowUnknownParty] = useState(false);
  const [companyName, setCompanyName] = useState('');
  const [businessState, setBusinessState] = useState('');
  const gstTouched = useRef(false);
  const { askIfMissing, dialog: missingGstDialog } = useMissingGstPrompt();
  const [transactionTypes, setTransactionTypes] = useState<string[]>([]);
  const [workTypes, setWorkTypes] = useState<string[]>([]);
  const [units, setUnits] = useState<string[]>(['PCS', 'MTS']);
  const [parties, setParties] = useState<Array<{ name: string; gstNumber?: string | null; state?: string | null; brokerName?: string | null }>>([]);
  const [items, setItems] = useState<SalesItemMaster[]>([]);
  const [transactionType, setTransactionType] = useState('WORK DESP CHALLAN');
  const [partyName, setPartyName] = useState('');
  const [partyGstin, setPartyGstin] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [gstType, setGstType] = useState('');
  const [challanNo, setChallanNo] = useState('1');
  const [committedNo, setCommittedNo] = useState('1');
  const [nextByType, setNextByType] = useState<Record<string, number>>({});
  const jumpEpoch = useRef(0);
  const fillDespatchRef = useRef<(entry: any) => void>(() => {});
  const openDespatchRef = useRef<(found: { id: string; editPath: string }) => Promise<void>>(async () => {});
  const missingDespatchRef = useRef<(voucher: number) => void>(() => {});
  const onOpenDespatch = useCallback(
    (found: { id: string; editPath: string }) => openDespatchRef.current(found),
    []
  );
  const onMissingDespatch = useCallback((voucher: number) => missingDespatchRef.current(voucher), []);
  const workDespatchVoucherJump = useVoucherJump({
    module: 'work-despatch',
    transactionType,
    currentId: editId,
    shownNumber: committedNo,
    onOpen: onOpenDespatch,
    onMissing: onMissingDespatch,
    nextBlank: nextByType[transactionType] || null,
    onNotice: message => { if (message) setSuccess(message); },
    onError: setError
  });
  const [despatchDate, setDespatchDate] = useState(today());
  const [brokerName, setBrokerName] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [workType, setWorkType] = useState('EMB WORK');
  const [hsnCode, setHsnCode] = useState(
    () => getGstDefaultsForTransactionType('WORK DESP CHALLAN').hsnCode
  );
  const [remarks, setRemarks] = useState('');
  const [receivedBy, setReceivedBy] = useState('');
  const [deliveryDays, setDeliveryDays] = useState('0');
  const [deliveryDueDate, setDeliveryDueDate] = useState(today());
  const [lrNo, setLrNo] = useState('');
  const [ewayBillNo, setEwayBillNo] = useState('');
  const [rateInChallan, setRateInChallan] = useState(false);
  const [lines, setLines] = useState<WorkLineItem[]>([emptyLine()]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const meta = await workDespatchesApi.getMeta();
        if (cancelled) return;
        setCompanyName(meta.companyName || '');
        setBusinessState(meta.businessState || '');
        const seriesNext = meta.nextByType || {};
        setNextByType(seriesNext);
        setTransactionTypes(meta.transactionTypes || []);
        setWorkTypes(meta.workTypes || []);
        setUnits(meta.units || ['PCS']);
        setParties(meta.parties || []);
        salesOrdersApi.getItems().then(result => {
          if (!cancelled) setItems(result.items || []);
        }).catch(() => {
          if (!cancelled) setItems([]);
        });

        if (urlEditId) {
          const { entry } = await workDespatchesApi.getById(urlEditId);
          if (cancelled) return;
          fillDespatchRef.current(entry);
        } else {
          const startType = rememberedEntryType('work-despatch', meta.transactionTypes || [])
            || meta.transactionTypes?.[0]
            || 'WORK DESP CHALLAN';
          const nextNo = String(seriesNext[startType] || meta.nextChallanNo || 1);
          setTransactionType(startType);
          setChallanNo(nextNo);
          setCommittedNo(nextNo);
          if (meta.workTypes?.[0]) setWorkType(meta.workTypes[0]);
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message || 'Could not load work despatch.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [urlEditId]);

  const applyGstFromNumber = (gstin: string, force = false) => {
    if (!force && gstTouched.current && isNonGstType(gstType)) return;
    const next = gstTypeFromGstin(gstin, businessState);
    if (!next) {
      if (force) setGstType('');
      return;
    }
    gstTouched.current = false;
    setGstType(next);
  };

  const fillParty = (match: { gstNumber?: string | null; state?: string | null; brokerName?: string | null }) => {
    setPartyGstin(match.gstNumber || '');
    if (match.state) {
      setPlaceOfSupply(match.state);
      setStateCode(match.state);
    }
    setBrokerName(match.brokerName || '');
    applyGstFromNumber(match.gstNumber || '', true);
  };

  const applyParty = (name: string) => {
    setPartyName(name);
    setAllowUnknownParty(false);
    const match = parties.find(p => p.name.toLowerCase() === name.trim().toLowerCase());
    if (!match) return;
    if (!String(match.gstNumber || '').trim()) {
      askIfMissing(match, () => fillParty(match), () => {
        setPartyName('');
        setPartyGstin('');
        setGstType('');
        gstTouched.current = false;
      });
      return;
    }
    fillParty(match);
  };

  const promptIfNewParty = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (parties.some(p => p.name.toLowerCase() === trimmed.toLowerCase())) return;
    setPendingNewParty(trimmed);
    setShowAddConfirm(true);
  };

  const onPartySaved = (party: AccountParty) => {
    setPartyName(party.name);
    if (party.gstNumber) setPartyGstin(party.gstNumber);
    if (party.state) {
      setPlaceOfSupply(party.state);
      setStateCode(party.state);
    }
    if (party.brokerName) setBrokerName(party.brokerName);
    setAllowUnknownParty(false);
    setParties(prev => {
      if (prev.some(row => row.name.toLowerCase() === party.name.toLowerCase())) return prev;
      return [...prev, {
        name: party.name,
        gstNumber: party.gstNumber,
        state: party.state,
        brokerName: party.brokerName
      }];
    });
  };

  const startBlankDespatch = (type: string, challanOverride?: string) => {
    workDespatchVoucherJump.cancelPendingJump();
    jumpEpoch.current += 1;
    setEditId(null);
    setError('');
    setSuccess('');
    setTransactionType(type);
    const nextNo = challanOverride || String(nextByType[type] || 1);
    setChallanNo(nextNo);
    setCommittedNo(nextNo);
    setHsnCode(getGstDefaultsForTransactionType(type).hsnCode);
    setPartyName('');
    setPartyGstin('');
    setStateCode('');
    setPlaceOfSupply('');
    setGstType('');
    setDespatchDate(today());
    setBrokerName('');
    setVehicleNo('');
    setRemarks('');
    setReceivedBy('');
    setDeliveryDays('0');
    setDeliveryDueDate(today());
    setLrNo('');
    setEwayBillNo('');
    setRateInChallan(false);
    setLines([emptyLine()]);
    if (window.location.search) window.history.replaceState(null, '', '/erp/work-despatch');
  };

  fillDespatchRef.current = (entry) => {
    setEditId(entry.id);
    if (entry.companyName) setCompanyName(entry.companyName);
    const savedType = entry.transactionType || 'WORK DESP CHALLAN';
    setTransactionType(savedType);
    const number = String(entry.challanNo || entry.srNo || '');
    setChallanNo(number);
    setCommittedNo(number);
    setPartyName(entry.partyName || '');
    setPartyGstin(entry.partyGstin || '');
    setStateCode(entry.stateCode || '');
    setPlaceOfSupply(entry.placeOfSupply || '');
    setGstType(entry.gstType || '');
    setDespatchDate(entry.despatchDate ? String(entry.despatchDate).slice(0, 10) : today());
    setBrokerName(entry.brokerName || '');
    setVehicleNo(entry.vehicleNo || '');
    setWorkType(entry.workType || 'EMB WORK');
    setHsnCode(entry.hsnCode || getGstDefaultsForTransactionType(savedType).hsnCode);
    setRemarks(entry.remarks || '');
    setReceivedBy(entry.receivedBy || '');
    setDeliveryDays(String(entry.deliveryDays ?? 0));
    setDeliveryDueDate(entry.deliveryDueDate ? String(entry.deliveryDueDate).slice(0, 10) : today());
    setLrNo(entry.lrNo || '');
    setEwayBillNo(entry.ewayBillNo || '');
    setRateInChallan(Boolean(entry.rateInChallan));
    setLines((entry.lineItems || []).length ? entry.lineItems : [emptyLine()]);
    setError('');
  };

  openDespatchRef.current = async (found) => {
    const epoch = ++jumpEpoch.current;
    setError('');
    try {
      const { entry } = await workDespatchesApi.getById(found.id);
      if (jumpEpoch.current !== epoch) return;
      fillDespatchRef.current(entry);
      window.history.replaceState(null, '', found.editPath || `/erp/work-despatch?edit=${entry.id}`);
    } catch (err: any) {
      if (jumpEpoch.current !== epoch) return;
      setError(err.message || 'Could not open that challan.');
    }
  };

  missingDespatchRef.current = (voucher) => {
    if (!editId && Number(committedNo) === voucher) {
      setChallanNo(String(voucher));
      return;
    }
    startBlankDespatch(transactionType, String(voucher));
  };

  const updateLine = (index: number, patch: Partial<WorkLineItem>) => {
    setLines(prev => prev.map((row, i) => {
      if (i !== index) return row;
      const next = { ...row, ...patch };
      const pcs = toNum(next.pcs);
      const cut = toNum(next.cut) || DEFAULT_CUT;
      const mtsQty = patch.mtsQty != null ? toNum(patch.mtsQty) : round2(pcs * cut);
      const rate = toNum(next.rate);
      const amount = patch.amount != null ? toNum(patch.amount) : round2(mtsQty * rate);
      return {
        ...next,
        pcs,
        cut,
        mtsQty,
        rate,
        amount,
        fabricRate: toNum(next.fabricRate),
        taxableValue: amount,
        bundles: toNum(next.bundles)
      };
    }));
  };

  const totals = useMemo(() => ({
    pcs: round2(lines.reduce((s, r) => s + toNum(r.pcs), 0)),
    mts: round2(lines.reduce((s, r) => s + toNum(r.mtsQty), 0)),
    amount: round2(lines.reduce((s, r) => s + toNum(r.amount), 0))
  }), [lines]);

  const heldId = useRef(editId || '');

  const buildPayload = () => {
    const validLines = lines.filter(l => l.itemName.trim() && (toNum(l.pcs) > 0 || toNum(l.mtsQty) > 0));
    return {
      validLines,
        companyName,
        transactionType,
        partyName: partyName.trim(),
        partyGstin: partyGstin || undefined,
        placeOfSupply: placeOfSupply || undefined,
        stateCode: stateCode || undefined,
        gstType: gstType || undefined,
        challanNo,
        despatchDate,
        brokerName: brokerName || undefined,
        vehicleNo: vehicleNo || undefined,
        workType: workType || undefined,
        hsnCode,
        remarks: remarks || undefined,
        receivedBy: receivedBy || undefined,
        deliveryDays: toNum(deliveryDays),
        deliveryDueDate,
        lrNo: lrNo || undefined,
        ewayBillNo: ewayBillNo || undefined,
        rateInChallan,
        lineItems: validLines
      };
  };

  const handleSave = async (options?: { stay?: boolean }) => {
    if (!partyName.trim()) {
      setError('Party is required.');
      return false;
    }
    if (!parties.some(p => p.name.toLowerCase() === partyName.trim().toLowerCase()) && !allowUnknownParty) {
      promptIfNewParty(partyName);
      return false;
    }
    const payload = buildPayload();
    if (!payload.validLines.length) {
      setError('Add at least one item line.');
      return false;
    }
    const { validLines: _lines, ...body } = payload;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const id = (isEditMode && editId) || heldId.current;
      if (id) {
        await workDespatchesApi.update(id, body);
        setSuccess('Work despatch updated.');
        if (options?.stay) heldId.current = id;
      } else {
        const created = await workDespatchesApi.create(body);
        setSuccess('Work despatch saved. No ledger posting (despatch only).');
        if (options?.stay) {
          heldId.current = created.entry.id;
          setEditId(created.entry.id);
          return true;
        }
        rememberEntryType('work-despatch', transactionType);
        const meta = await workDespatchesApi.getMeta();
        const seriesNext = meta.nextByType || {};
        setNextByType(seriesNext);
        const nextNo = String(seriesNext[transactionType] || meta.nextChallanNo || 1);
        setChallanNo(nextNo);
        setCommittedNo(nextNo);
        setLines([emptyLine()]);
        setRemarks('');
        setVehicleNo('');
      }
      return true;
    } catch (err: any) {
      setError(err.message || 'Could not save work despatch.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const copiedDespatchBody = (snapshot: unknown) => {
    const body = snapshot as Record<string, any>;
    const { challanNo: _challan, ...rest } = body;
    return { ...rest, transactionType, lineItems: copyLines(rest.lineItems) };
  };

  const pasteCopiedEntry = async (snapshot: unknown) => {
    const created = await workDespatchesApi.create(copiedDespatchBody(snapshot));
    window.location.href = `/erp/work-despatch?edit=${created.entry.id}`;
  };

  const applyCopiedHere = async (snapshot: unknown) => {
    const body = copiedDespatchBody(snapshot);
    if (editId) {
      await workDespatchesApi.update(editId, body);
      window.location.href = `/erp/work-despatch?edit=${editId}`;
      return;
    }
    await pasteCopiedEntry(snapshot);
  };

  const deleteDocument = async () => {
    if (!editId) return;
    try {
      await workDespatchesApi.delete(editId);
      window.location.href = '/erp/work-despatch';
    } catch (err: any) {
      setError(err.message || 'Could not delete this entry.');
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F7FB]">
        <Loader2 className="h-8 w-8 animate-spin text-violet-700" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu title="Work Despatch" erpSession={erpSession} showSessionActions onBackToCatalogue={onBack} />
      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <ErpPageBack onBack={onBack} />
          <button
            type="button"
            onClick={() => { window.location.href = '/erp/reports/work-despatch'; }}
            className="rounded-xl border bg-white px-3 py-2 text-xs font-black uppercase tracking-wide text-violet-800"
          >
            Work Desp Report
          </button>
        </div>

        {error && <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}
        {success && <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{success}</div>}

        <ErpFormShell
          onSave={() => void handleSave()}
          saving={saving}
          entryCopy={{
            key: 'work-despatch',
            accepts: ['work-despatch', transactionType, ...transactionTypes],
            label: `${transactionType} ${challanNo || ''}`.trim(),
            saved: Boolean(editId || heldId.current),
            canCopy: () => Boolean(partyName.trim() && buildPayload().validLines.length),
            capture: () => {
              const payload = buildPayload();
              const { validLines: _lines, ...body } = payload;
              return { ...body, lineItems: copyLines(body.lineItems) };
            },
            save: () => handleSave({ stay: true }),
            paste: pasteCopiedEntry,
            applyHere: applyCopiedHere,
            onError: message => setError(message)
          }}
        >
          <section className="rounded-2xl border border-violet-200 bg-violet-50/40 p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h1 className="text-lg font-black uppercase tracking-wide text-gray-900">Work Despatch Entry</h1>
              <div className="flex items-center gap-2">
                {isEditMode && <DeleteEntryButton onDelete={deleteDocument} disabled={saving} />}
                <span className="rounded-full bg-violet-100 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-violet-800">
                  {isEditMode ? 'Edit Mode' : 'Add Mode'}
                </span>
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
              <label><span className={labelClass}>Company</span><input className={inputClass} value={companyName} onChange={e => setCompanyName(e.target.value)} /></label>
              <label>
                <span className={labelClass}>Type</span>
                <select
                  className={inputClass}
                  value={transactionType}
                  onChange={e => {
                    const next = e.target.value;
                    if (!editId) {
                      rememberEntryType('work-despatch', next);
                      startBlankDespatch(next);
                      return;
                    }
                    rememberEntryType('work-despatch', next);
                    setTransactionType(next);
                    setHsnCode(getGstDefaultsForTransactionType(next).hsnCode);
                  }}
                >
                  {transactionTypes.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label>
                <span className={labelClass}>Challan No.</span>
                <input
                  className={inputClass}
                  value={challanNo}
                  onChange={e => setChallanNo(e.target.value)}
                  {...workDespatchVoucherJump.voucherFieldProps}
                />
              </label>
              <label><span className={labelClass}>Date</span><input type="date" className={inputClass} value={despatchDate} onChange={e => setDespatchDate(e.target.value)} /></label>
              <label className="md:col-span-2">
                <span className={labelClass}>Party</span>
                <AccountNameField
                  className={inputClass}
                  value={partyName}
                  options={partyAccountOptions(parties)}
                  onChange={applyParty}
                  onBlur={promptIfNewParty}
                  placeholder="Select party / khataval"
                />
              </label>
              <label><span className={labelClass}>State</span><input className={inputClass} value={stateCode} onChange={e => setStateCode(e.target.value)} /></label>
              <label>
                <span className={labelClass}>GST Type</span>
                <GstTypeSelect
                  className={inputClass}
                  value={gstType}
                  onChange={value => {
                    gstTouched.current = true;
                    setGstType(value);
                  }}
                />
              </label>
              <label>
                <span className={labelClass}>Broker</span>
                <MasterNameInput
                  className={inputClass}
                  listId="work-despatch-brokers"
                  value={brokerName}
                  onChange={setBrokerName}
                  suggestPattern={/broker|brok/i}
                  suggestedAccountType={postingPartyAccountType('PURCHASE (COMM)') || 'CREDITORS FOR BROKERAGE'}
                />
              </label>
              <label><span className={labelClass}>Vehicle No.</span><input className={inputClass} value={vehicleNo} onChange={e => setVehicleNo(e.target.value)} /></label>
              <label>
                <span className={labelClass}>Work Type</span>
                <select className={inputClass} value={workType} onChange={e => setWorkType(e.target.value)}>
                  {workTypes.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label>
                <span className={labelClass}>Party GSTIN</span>
                <input
                  className={inputClass}
                  value={partyGstin}
                  onChange={e => {
                    const next = e.target.value;
                    setPartyGstin(next);
                    applyGstFromNumber(next);
                  }}
                />
              </label>
              <label><span className={labelClass}>HSN</span><input className={inputClass} value={hsnCode} onChange={e => setHsnCode(e.target.value)} /></label>
              <label><span className={labelClass}>LR / AWB</span><input className={inputClass} value={lrNo} onChange={e => setLrNo(e.target.value)} /></label>
              <label><span className={labelClass}>E-Way Bill</span><input className={inputClass} value={ewayBillNo} onChange={e => setEwayBillNo(e.target.value)} /></label>
              <label><span className={labelClass}>Delivery Days</span><input className={inputClass} type="number" value={deliveryDays} onChange={e => setDeliveryDays(e.target.value)} /></label>
              <label><span className={labelClass}>Delivery Due</span><input type="date" className={inputClass} value={deliveryDueDate} onChange={e => setDeliveryDueDate(e.target.value)} /></label>
              <label><span className={labelClass}>Received By</span><input className={inputClass} value={receivedBy} onChange={e => setReceivedBy(e.target.value)} /></label>
              <label className="md:col-span-2"><span className={labelClass}>Remark</span><input className={inputClass} value={remarks} onChange={e => setRemarks(e.target.value)} /></label>
            </div>
          </section>

          <section data-erp-line-grid className="mt-4 overflow-hidden rounded-2xl border bg-white shadow-sm">
            <div className="flex items-center justify-between border-b bg-violet-50 px-4 py-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-violet-800">Item Particulars · Cut default 6.30</p>
              <button type="button" data-erp-add-line onClick={() => setLines(prev => [...prev, emptyLine()])} className="inline-flex items-center gap-1 rounded-lg bg-violet-700 px-3 py-1.5 text-xs font-black uppercase text-white">
                <Plus className="h-3.5 w-3.5" /> Add Line
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="border-b bg-gray-50 text-[10px] uppercase text-gray-500">
                  <tr>
                    <th className="px-2 py-2">Item Name</th>
                    <th className="px-2 py-2 text-right">Bundles</th>
                    <th className="px-2 py-2">Job Type</th>
                    <th className="px-2 py-2">Unit</th>
                    <th className="px-2 py-2 text-right">Pcs</th>
                    <th className="px-2 py-2 text-right">Cut</th>
                    <th className="px-2 py-2 text-right">Mts/Qty</th>
                    <th className="px-2 py-2 text-right">Rate</th>
                    <th className="px-2 py-2 text-right">Amount</th>
                    <th className="px-2 py-2 text-right">Fabric Rate</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={index} data-erp-line className="border-b">
                      <td className="px-2 py-2">
                        <input
                          className={inputClass}
                          list="work-desp-items"
                          value={line.itemName}
                          onChange={e => updateLine(index, { itemName: e.target.value })}
                        />
                      </td>
                      <td className="px-2 py-2"><input className={inputClass} type="number" value={line.bundles || ''} onChange={e => updateLine(index, { bundles: toNum(e.target.value) })} /></td>
                      <td className="px-2 py-2"><input data-erp-line-default className={inputClass} value={line.jobType || ''} onChange={e => updateLine(index, { jobType: e.target.value })} /></td>
                      <td className="px-2 py-2">
                        <select className={inputClass} value={line.unit || 'PCS'} onChange={e => updateLine(index, { unit: e.target.value })}>
                          {units.map(u => <option key={u} value={u}>{u}</option>)}
                        </select>
                      </td>
                      <td className="px-2 py-2"><input className={inputClass} type="number" value={line.pcs || ''} onChange={e => updateLine(index, { pcs: toNum(e.target.value) })} /></td>
                      <td className="px-2 py-2"><input data-erp-line-default className={inputClass} type="number" step="0.01" value={line.cut} onChange={e => updateLine(index, { cut: toNum(e.target.value) })} /></td>
                      <td className="px-2 py-2"><input className={inputClass} type="number" step="0.01" value={line.mtsQty || ''} onChange={e => updateLine(index, { mtsQty: toNum(e.target.value) })} /></td>
                      <td className="px-2 py-2"><input className={inputClass} type="number" step="0.01" value={line.rate || ''} onChange={e => updateLine(index, { rate: toNum(e.target.value) })} /></td>
                      <td className="px-2 py-2 text-right font-black">{toNum(line.amount).toFixed(2)}</td>
                      <td className="px-2 py-2"><input className={inputClass} type="number" step="0.01" value={line.fabricRate || ''} onChange={e => updateLine(index, { fabricRate: toNum(e.target.value) })} title="For loss verification" /></td>
                      <td className="px-2 py-2">
                        <button type="button" onClick={() => setLines(prev => prev.length === 1 ? [emptyLine()] : prev.filter((_, i) => i !== index))} className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-900 text-white">
                    <td className="px-2 py-2 font-black uppercase" colSpan={4}>Grand Totals</td>
                    <td className="px-2 py-2 text-right font-black">{totals.pcs}</td>
                    <td />
                    <td className="px-2 py-2 text-right font-black">{totals.mts.toFixed(2)}</td>
                    <td />
                    <td className="px-2 py-2 text-right font-black">{totals.amount.toFixed(2)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
              <datalist id="work-desp-items">
                {items.map(item => (
                  <option key={item.id} value={item.name} />
                ))}
              </datalist>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs">
              <label className="inline-flex items-center gap-2 font-bold text-gray-700">
                <input type="checkbox" checked={rateInChallan} onChange={e => setRateInChallan(e.target.checked)} />
                Rate in Challan
              </label>
              <p className="font-semibold text-violet-800">Net Amt: {totals.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} · No ledger effect</p>
            </div>
          </section>

          <div className="mt-4 flex justify-end">
            <ErpSaveButton saving={saving} label={isEditMode ? 'Update Work Despatch' : 'Save Work Despatch'} />
          </div>
        </ErpFormShell>
      </main>

      {missingGstDialog}
      <AddPartyConfirmDialog
        open={showAddConfirm}
        partyName={pendingNewParty}
        onNo={() => {
          setShowAddConfirm(false);
          setAllowUnknownParty(true);
        }}
        onYes={() => {
          setShowAddConfirm(false);
          setShowAccountsDialog(true);
        }}
      />
      <AccountsInformationDialog
        open={showAccountsDialog}
        initialName={pendingNewParty}
        context="work"
        suggestedAccountType={postingPartyAccountType(transactionType) || undefined}
        onClose={() => setShowAccountsDialog(false)}
        onSaved={onPartySaved}
      />
    </div>
  );
};
