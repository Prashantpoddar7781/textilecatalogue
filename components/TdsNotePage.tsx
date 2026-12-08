import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { creditDebitNotesApi, purchasesApi } from '../services/api';
import { formatNoteNumber, TDS_NOTE_TYPES } from '../constants/creditDebitNoteTypes';
import { useVoucherJump } from '../hooks/useVoucherJump';
import { postingSaleOrPurchaseAccount } from '../constants/erpTransactionPostingRules';
import { CreditDebitNote, ErpSession, Supplier } from '../types';
import { roundTdsRupee } from '../utils/rupeeRound';
import { rememberedEntryType, rememberEntryType } from '../utils/continueEntry';
import { AccountNameField, partyAccountOptions } from './AccountNameField';
import { DeleteEntryButton } from './DeleteEntryButton';
import { ErpFormShell } from './ErpFormShell';
import { ErpPageBack } from './ErpPageBack';
import { ErpSaveButton } from './ErpSaveButton';
import { ErpTopMenu } from './ErpTopMenu';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

const TDS_RATE = 0.1;
const inputClass = 'w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-semibold';
const labelText = 'mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500';
const lockedClass = `${inputClass} bg-slate-50 text-slate-700`;

function todayIso() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
  return parts;
}

function dateInput(value?: string | null) {
  if (!value) return todayIso();
  const day = new Date(value);
  if (Number.isNaN(day.getTime())) return String(value).slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(day);
}

export const TdsNotePage: React.FC<Props> = ({ onBack, erpSession }) => {
  const editId = new URLSearchParams(window.location.search).get('edit') || '';
  const remembered = rememberedEntryType('tds-note', TDS_NOTE_TYPES.map(type => type.value));
  const pathSlug = window.location.pathname.toLowerCase();
  const [noteTypeValue, setNoteTypeValue] = useState(
    pathSlug.includes('credit-note-tds') ? TDS_NOTE_TYPES[1].value : (remembered || TDS_NOTE_TYPES[0].value)
  );
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [notes, setNotes] = useState<CreditDebitNote[]>([]);
  const [partyName, setPartyName] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [voucherNumber, setVoucherNumber] = useState<number | null>(null);
  const [voucherText, setVoucherText] = useState('');
  const [noteDate, setNoteDate] = useState(todayIso());
  const [tdsOnAmount, setTdsOnAmount] = useState('');
  const [remarks, setRemarks] = useState('');
  const [adjustBillNumber, setAdjustBillNumber] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [isPaid, setIsPaid] = useState(false);
  const [editingId, setEditingId] = useState(editId);
  const [nextBlank, setNextBlank] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const openBlankRef = useRef<(voucher: number, message: string) => void>(() => {});

  const noteType = TDS_NOTE_TYPES.find(type => type.value === noteTypeValue) || TDS_NOTE_TYPES[0];
  const tdsAccount = postingSaleOrPurchaseAccount(noteType.series) || '';
  const base = Number(tdsOnAmount) || 0;
  const tdsAmount = roundTdsRupee(base * TDS_RATE / 100);
  const noteNumber = voucherNumber ? formatNoteNumber(noteType.series, voucherNumber) : '';

  const startBlank = (voucher: number, message: string) => {
    setEditingId('');
    setVoucherNumber(voucher);
    setVoucherText(String(voucher));
    setTdsOnAmount('');
    setRemarks('');
    setAdjustBillNumber('');
    setPaidAmount('');
    setIsPaid(false);
    setNotice(message);
    if (window.location.search) window.history.replaceState(null, '', '/erp/notes/tds');
  };
  openBlankRef.current = startBlank;

  const voucherJump = useVoucherJump({
    module: 'note',
    transactionType: noteType.value,
    currentId: editingId || null,
    shownNumber: voucherNumber,
    nextBlank,
    onMissing: (voucher, info) => openBlankRef.current(voucher, info.message),
    onNotice: message => setNotice(message),
    onError: message => setError(message)
  });

  const loadNotes = async (typeValue: string) => {
    const { notes: rows } = await creditDebitNotesApi.getAll(typeValue);
    setNotes(rows || []);
  };

  const loadNext = async (typeValue: string) => {
    const next = await creditDebitNotesApi.getNextVoucher(typeValue);
    setVoucherNumber(next.voucherNumber);
    setVoucherText(String(next.voucherNumber));
    setNextBlank(next.voucherNumber);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([
      purchasesApi.getSuppliers(),
      editId ? creditDebitNotesApi.getById(editId) : Promise.resolve(null)
    ]).then(async ([supplierResult, loaded]) => {
      if (cancelled) return;
      setSuppliers(supplierResult.suppliers || []);
      const note = loaded?.note;
      if (note && note.noteSide === 'tds') {
        const type = TDS_NOTE_TYPES.find(row => row.noteKind === note.noteKind) || TDS_NOTE_TYPES[0];
        setNoteTypeValue(type.value);
        setEditingId(note.id);
        setPartyName(note.partyName || '');
        setSupplierId(note.supplierId || '');
        setVoucherNumber(note.voucherNumber || null);
        setVoucherText(note.voucherNumber ? String(note.voucherNumber) : '');
        setNoteDate(dateInput(note.noteDate));
        setTdsOnAmount(note.grossAmount ? String(note.grossAmount) : '');
        setRemarks(note.remarks || '');
        setAdjustBillNumber(note.adjustBillNumber || '');
        setPaidAmount(note.paidAmount ? String(note.paidAmount) : '');
        setIsPaid(Boolean(note.isPaid));
        await loadNotes(type.value);
      } else {
        await Promise.all([loadNext(noteTypeValue), loadNotes(noteTypeValue)]);
      }
    }).catch((err: any) => {
      if (!cancelled) setError(err.message || 'Could not open the TDS note.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [editId]);

  const chooseType = async (value: string) => {
    setNoteTypeValue(value);
    rememberEntryType('tds-note', value);
    setEditingId('');
    setTdsOnAmount('');
    setRemarks('');
    setAdjustBillNumber('');
    setPaidAmount('');
    setIsPaid(false);
    setError('');
    if (window.location.search) {
      window.history.replaceState(null, '', '/erp/notes/tds');
    }
    try {
      await Promise.all([loadNext(value), loadNotes(value)]);
    } catch (err: any) {
      setError(err.message || 'Could not load the next voucher.');
    }
  };

  const pickSupplier = (supplier: Supplier) => {
    setSupplierId(supplier.id);
    setPartyName(supplier.name);
  };

  const noteBody = () => {
    const matched = suppliers.find(row => row.name.trim().toLowerCase() === partyName.trim().toLowerCase());
    return {
      noteType: noteType.value,
      partyName: matched?.name || partyName.trim(),
      supplierId: matched?.id || supplierId || undefined,
      noteDate,
      grossAmount: base,
      remarks,
      adjustBillNumber,
      paidAmount: isPaid ? tdsAmount : (Number(paidAmount) || 0),
      isPaid
    };
  };

  const save = async (options?: { stay?: boolean }) => {
    if (!partyName.trim()) {
      setError('Choose the supplier.');
      return false;
    }
    if (!(base > 0)) {
      setError('Type the amount TDS is calculated on.');
      return false;
    }
    setSaving(true);
    setError('');
    try {
      const body = noteBody();
      const result = editingId
        ? await creditDebitNotesApi.update(editingId, body)
        : await creditDebitNotesApi.create(body);
      rememberEntryType('tds-note', noteType.value);
      if (options?.stay) {
        setEditingId(result.note.id);
        return true;
      }
      setEditingId('');
      setTdsOnAmount('');
      setRemarks('');
      setAdjustBillNumber('');
      setPaidAmount('');
      setIsPaid(false);
      if (window.location.search) window.history.replaceState(null, '', '/erp/notes/tds');
      await Promise.all([loadNext(noteType.value), loadNotes(noteType.value)]);
      return true;
    } catch (err: any) {
      setError(err.message || 'Could not save the note.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const copiedTdsBody = (snapshot: unknown) => ({
    ...(snapshot as Record<string, unknown>),
    noteType: noteType.value
  });

  const pasteCopiedEntry = async (snapshot: unknown) => {
    const { note } = await creditDebitNotesApi.create(copiedTdsBody(snapshot));
    window.location.href = `/erp/notes/tds?edit=${note.id}`;
  };

  const applyCopiedHere = async (snapshot: unknown) => {
    if (!editingId) {
      await pasteCopiedEntry(snapshot);
      return;
    }
    await creditDebitNotesApi.update(editingId, copiedTdsBody(snapshot));
    window.location.href = `/erp/notes/tds?edit=${editingId}`;
  };

  const openNote = (note: CreditDebitNote) => {
    window.location.href = `/erp/notes/tds?edit=${note.id}`;
  };

  const remove = async () => {
    if (!editingId) return;
    await creditDebitNotesApi.delete(editingId);
    window.location.href = '/erp/notes/tds';
  };

  return (
    <div className="min-h-screen bg-slate-100">
      <ErpTopMenu />
      <div className="mx-auto max-w-5xl px-4 py-4">
        <ErpPageBack onBack={onBack} />
        <h1 className="mt-2 text-xl font-black text-slate-900">Debit / Credit Note (TDS)</h1>
        {erpSession?.companyName ? (
          <p className="mb-3 text-xs font-semibold text-slate-500">{erpSession.companyName}</p>
        ) : null}
        {error ? <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p> : null}
        {notice ? <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">{notice}</p> : null}
        {loading ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Opening the note
          </div>
        ) : (
          <ErpFormShell
            onSave={() => { void save(); }}
            saving={saving}
            entryCopy={{
              key: 'tds-note',
              accepts: ['tds-note', ...TDS_NOTE_TYPES.map(type => type.value)],
              label: `${noteType.label} ${voucherText || noteNumber || ''}`.trim(),
              saved: Boolean(editingId),
              canCopy: () => Boolean(partyName.trim() && base > 0),
              capture: () => noteBody(),
              save: () => save({ stay: true }),
              paste: pasteCopiedEntry,
              applyHere: applyCopiedHere,
              onError: message => setError(message)
            }}
          >
            <div className="rounded-2xl bg-white p-4 shadow-sm">
              <div className="grid gap-3 md:grid-cols-5">
                <label>
                  <span className={labelText}>Type</span>
                  <select className={inputClass} value={noteType.value} onChange={event => { void chooseType(event.target.value); }}>
                    {TDS_NOTE_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}
                  </select>
                </label>
                <label className="md:col-span-2">
                  <span className={labelText}>Party</span>
                  <AccountNameField
                    className={inputClass}
                    value={partyName}
                    options={partyAccountOptions(suppliers)}
                    onChange={name => {
                      setPartyName(name);
                      const hit = suppliers.find(row => row.name.toLowerCase() === name.trim().toLowerCase());
                      setSupplierId(hit?.id || '');
                    }}
                  />
                </label>
                <label>
                  <span className={labelText}>Voucher</span>
                  <input
                    className={inputClass}
                    value={voucherText}
                    onChange={event => {
                      setVoucherText(event.target.value.replace(/[^\d]/g, ''));
                      setNotice('');
                    }}
                    {...voucherJump.voucherFieldProps}
                  />
                </label>
                <label>
                  <span className={labelText}>Note no.</span>
                  <input className={lockedClass} readOnly value={noteNumber} />
                </label>
                <label>
                  <span className={labelText}>Date</span>
                  <input className={inputClass} type="date" value={noteDate} onChange={event => setNoteDate(event.target.value)} />
                </label>
                <label className="md:col-span-2">
                  <span className={labelText}>TDS A/C</span>
                  <input className={lockedClass} readOnly value={tdsAccount} />
                </label>
                <label>
                  <span className={labelText}>TDS on Amt</span>
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    value={tdsOnAmount}
                    onChange={event => setTdsOnAmount(event.target.value)}
                  />
                </label>
                <label>
                  <span className={labelText}>TDS %</span>
                  <input className={lockedClass} readOnly value="0.100" />
                </label>
                <label>
                  <span className={labelText}>TDS Amt</span>
                  <input className={lockedClass} readOnly value={base > 0 ? tdsAmount.toLocaleString('en-IN') : ''} />
                </label>
                <label>
                  <span className={labelText}>Net Amt</span>
                  <input className={lockedClass} readOnly value={base > 0 ? tdsAmount.toLocaleString('en-IN') : ''} />
                </label>
                <label>
                  <span className={labelText}>Paid amt</span>
                  <input className={inputClass} inputMode="decimal" value={isPaid ? String(tdsAmount) : paidAmount} onChange={event => setPaidAmount(event.target.value)} />
                </label>
                <label className="flex items-end gap-2 pb-2">
                  <input type="checkbox" checked={isPaid} onChange={event => setIsPaid(event.target.checked)} />
                  <span className="text-xs font-black uppercase tracking-wide text-gray-500">Paid</span>
                </label>
                <label>
                  <span className={labelText}>Adjust bill no.</span>
                  <input className={inputClass} value={adjustBillNumber} onChange={event => setAdjustBillNumber(event.target.value)} />
                </label>
                <label className="md:col-span-2">
                  <span className={labelText}>Remark</span>
                  <input className={inputClass} value={remarks} onChange={event => setRemarks(event.target.value)} />
                </label>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <ErpSaveButton saving={saving} label={editingId ? 'Update' : 'Save'} />
                {editingId ? <DeleteEntryButton onDelete={remove} disabled={saving} /> : null}
              </div>
            </div>
          </ErpFormShell>
        )}

        <div className="mt-4 overflow-hidden rounded-2xl bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-emerald-50 text-left text-[10px] font-black uppercase tracking-wide text-emerald-950">
                <th className="px-3 py-2">Note</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Party</th>
                <th className="px-3 py-2 text-right">TDS on Amt</th>
                <th className="px-3 py-2 text-right">TDS Amt</th>
                <th className="px-3 py-2">Remark</th>
              </tr>
            </thead>
            <tbody>
              {notes.map(note => (
                <tr key={note.id} className="cursor-pointer border-t border-slate-100 hover:bg-emerald-50" onClick={() => openNote(note)}>
                  <td className="px-3 py-2 font-semibold">{note.noteNumber || note.voucherNumber}</td>
                  <td className="px-3 py-2">{dateInput(note.noteDate)}</td>
                  <td className="px-3 py-2">{note.partyName}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{Number(note.grossAmount || 0).toLocaleString('en-IN')}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{Number(note.netAmount || 0).toLocaleString('en-IN')}</td>
                  <td className="px-3 py-2">{note.remarks || ''}</td>
                </tr>
              ))}
              {!notes.length ? (
                <tr><td className="px-3 py-4 text-slate-500" colSpan={6}>No {noteType.label} saved in this year yet.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
