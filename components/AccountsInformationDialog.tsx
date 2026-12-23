import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  DEFAULT_CREDITOR_ACCOUNT_TYPE,
  ERP_ACCOUNT_TYPES,
  getAccountType,
  partyRoleForAccountType,
  suggestedAccountTypeForContext,
  type PartyEntryContext
} from '../constants/accountTypes';
import { INDIAN_STATES } from '../constants/creditDebitNoteTypes';
import { partiesApi } from '../services/api';
import { openEnvelopePrint } from '../utils/stationeryPrint';
import { AccountParty } from '../types';

export type { PartyEntryContext };

interface Props {
  open: boolean;
  initialName?: string;
  context?: PartyEntryContext;
  suggestedAccountType?: string;
  initialAccountGroup?: string;
  /** Pre-fill for a new party, e.g. read from a bill photo. */
  initialDetails?: Partial<Pick<AccountParty, 'gstNumber' | 'mobileNumber' | 'address' | 'city' | 'state' | 'pincode' | 'panNumber'>> | null;
  editParty?: AccountParty | null;
  onClose: () => void;
  onSaved: (party: AccountParty) => void;
}

const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm font-semibold outline-none focus:border-indigo-400';
const labelClass = 'mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500';

export const AccountsInformationDialog: React.FC<Props> = ({
  open,
  initialName = '',
  context = 'purchase',
  suggestedAccountType,
  initialAccountGroup = '',
  initialDetails = null,
  editParty = null,
  onClose,
  onSaved
}) => {
  const defaultType = suggestedAccountType
    || editParty?.accountType
    || suggestedAccountTypeForContext(context);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState(initialName);
  const [accountType, setAccountType] = useState(defaultType);
  const [accountGroup, setAccountGroup] = useState('');
  const [graceDays, setGraceDays] = useState('0');
  const [dhara, setDhara] = useState('0');
  const [interestRate, setInterestRate] = useState('0');
  const [address, setAddress] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [state, setState] = useState('');
  const [brokerName, setBrokerName] = useState('');
  const [transportName, setTransportName] = useState('');
  const [contactPersonName, setContactPersonName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [remark, setRemark] = useState('');
  const [brokerPercent, setBrokerPercent] = useState('');
  const [groupParties, setGroupParties] = useState<AccountParty[]>([]);
  const [msmeType, setMsmeType] = useState('');
  const [udyamNumber, setUdyamNumber] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setName(editParty?.name || initialName || '');
    setAccountType(editParty?.accountType || suggestedAccountType || suggestedAccountTypeForContext(context));
    setAccountGroup(editParty?.accountGroup || initialAccountGroup || '');
    setGraceDays(String(editParty?.graceDays ?? 0));
    setDhara(String(editParty?.dhara ?? editParty?.discountRate ?? 0));
    setInterestRate(String(editParty?.interestRate ?? 0));
    setAddress(editParty?.address || '');
    setAddressLine2(editParty?.addressLine2 || '');
    setCity(editParty?.city || '');
    setPincode(editParty?.pincode || '');
    setState(editParty?.state || '');
    setBrokerName(editParty?.brokerName || editParty?.agentName || '');
    setTransportName(editParty?.transportName || '');
    setContactPersonName(editParty?.contactPersonName || '');
    setMobileNumber(editParty?.mobileNumber || '');
    setEmail(editParty?.email || '');
    setPanNumber(editParty?.panNumber || '');
    setGstNumber(editParty?.gstNumber || '');
    setRemark(editParty?.remark || '');
    setBrokerPercent(editParty?.brokerPercent != null ? String(editParty.brokerPercent) : '');
    setMsmeType(editParty?.msmeType || '');
    setUdyamNumber(editParty?.udyamNumber || '');
    if (!editParty && initialDetails) {
      if (initialDetails.gstNumber) setGstNumber(initialDetails.gstNumber);
      if (initialDetails.mobileNumber) setMobileNumber(initialDetails.mobileNumber);
      if (initialDetails.address) setAddress(initialDetails.address);
      if (initialDetails.city) setCity(initialDetails.city);
      if (initialDetails.state) setState(initialDetails.state);
      if (initialDetails.pincode) setPincode(initialDetails.pincode);
      if (initialDetails.panNumber) setPanNumber(initialDetails.panNumber);
    }
    partiesApi.list().then(result => setGroupParties(result.parties || [])).catch(() => setGroupParties([]));
  }, [open, initialName, initialAccountGroup, context, suggestedAccountType, editParty, initialDetails]);

  const applyAccountGroup = (groupName: string) => {
    setAccountGroup(groupName);
    const source = groupParties.find(party => party.name.trim().toLowerCase() === groupName.trim().toLowerCase());
    if (!source || (editParty && source.id === editParty.id)) return;
    if (source.accountType) setAccountType(source.accountType);
    setAddress(source.address || '');
    setAddressLine2(source.addressLine2 || '');
    setCity(source.city || '');
    setPincode(source.pincode || '');
    setState(source.state || '');
    setMobileNumber(source.mobileNumber || '');
    setEmail(source.email || '');
    setGraceDays(String(source.graceDays ?? 0));
    setDhara(String(source.dhara ?? source.discountRate ?? 0));
    setInterestRate(String(source.interestRate ?? 0));
    setBrokerPercent(source.brokerPercent != null ? String(source.brokerPercent) : '');
    setPanNumber(source.panNumber || '');
    setGstNumber(source.gstNumber || '');
    setContactPersonName(source.contactPersonName || '');
  };

  const effectOn = useMemo(() => getAccountType(accountType)?.effectOn || 'BALANCE SHEET', [accountType]);
  const role = partyRoleForAccountType(accountType);

  if (!open) return null;

  const save = async () => {
    if (!name.trim()) {
      setError('Party name is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        role,
        name: name.trim(),
        accountType,
        accountGroup: accountGroup.trim() || null,
        graceDays: Number(graceDays) || 0,
        dhara: Number(dhara) || 0,
        interestRate: Number(interestRate) || 0,
        brokerPercent: brokerPercent === '' ? null : Number(brokerPercent),
        discountRate: Number(dhara) || 0,
        address: address.trim() || null,
        addressLine2: addressLine2.trim() || null,
        city: city.trim() || null,
        pincode: pincode.trim() || null,
        state: state.trim() || null,
        brokerName: brokerName.trim() || null,
        agentName: brokerName.trim() || null,
        transportName: transportName.trim() || null,
        contactPersonName: contactPersonName.trim() || null,
        mobileNumber: mobileNumber.trim() || null,
        email: email.trim() || null,
        panNumber: panNumber.trim() || null,
        gstNumber: gstNumber.trim() || null,
        remark: remark.trim() || null,
        msmeType: msmeType.trim() || null,
        udyamNumber: udyamNumber.trim() || null
      };
      const result = editParty
        ? await partiesApi.update(editParty.id, { ...payload, role: editParty.role })
        : await partiesApi.create(payload);
      onSaved(result.party);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Could not save party.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-10">
      <div className="w-full max-w-4xl rounded-2xl border bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b bg-slate-900 px-4 py-3 text-white">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-300">Masters</p>
            <h2 className="text-sm font-black uppercase tracking-wide">Accounts Information Manager</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">
              {error}
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <label className="xl:col-span-2">
              <span className={labelClass}>Name</span>
              <input className={inputClass} value={name} onChange={e => setName(e.target.value)} autoFocus />
            </label>
            <label>
              <span className={labelClass}>Dhara %</span>
              <input className={inputClass} type="number" step="0.01" value={dhara} onChange={e => setDhara(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>Int. Rate %</span>
              <input className={inputClass} type="number" step="0.01" value={interestRate} onChange={e => setInterestRate(e.target.value)} />
            </label>
            <label className="xl:col-span-2">
              <span className={labelClass}>A/C Type</span>
              <select className={inputClass} value={accountType} onChange={e => setAccountType(e.target.value)}>
                {ERP_ACCOUNT_TYPES.map(type => (
                  <option key={type.code} value={type.value}>
                    {type.code}. {type.label} — {type.effectOn}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Effect On</span>
              <input className={`${inputClass} bg-slate-50`} value={effectOn} readOnly />
            </label>
            <label>
              <span className={labelClass}>A/C Group</span>
              <input
                className={inputClass}
                list="account-group-options"
                value={accountGroup}
                onChange={e => applyAccountGroup(e.target.value)}
              />
              <datalist id="account-group-options">
                {groupParties
                  .filter(party => !editParty || party.id !== editParty.id)
                  .map(party => (
                    <option key={party.id} value={party.name} />
                  ))}
              </datalist>
            </label>
            <label>
              <span className={labelClass}>Brok %</span>
              <input className={inputClass} type="number" min="0" step="0.01" value={brokerPercent} onChange={e => setBrokerPercent(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>Grace Days</span>
              <input className={inputClass} type="number" value={graceDays} onChange={e => setGraceDays(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>Broker</span>
              <input className={inputClass} value={brokerName} onChange={e => setBrokerName(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>Transport</span>
              <input className={inputClass} value={transportName} onChange={e => setTransportName(e.target.value)} />
            </label>
            <label className="md:col-span-2">
              <span className={labelClass}>Address</span>
              <input className={inputClass} value={address} onChange={e => setAddress(e.target.value)} />
            </label>
            <label className="md:col-span-2">
              <span className={labelClass}>Addr. Line 2</span>
              <input className={inputClass} value={addressLine2} onChange={e => setAddressLine2(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>City</span>
              <input className={inputClass} value={city} onChange={e => setCity(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>PIN</span>
              <input className={inputClass} value={pincode} onChange={e => setPincode(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>State</span>
              <select className={inputClass} value={state} onChange={e => setState(e.target.value)}>
                <option value="">Select</option>
                {INDIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label>
              <span className={labelClass}>Contact Person</span>
              <input className={inputClass} value={contactPersonName} onChange={e => setContactPersonName(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>Mobile</span>
              <input className={inputClass} value={mobileNumber} onChange={e => setMobileNumber(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>Email</span>
              <input className={inputClass} type="email" value={email} onChange={e => setEmail(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>PAN No.</span>
              <input className={inputClass} value={panNumber} onChange={e => setPanNumber(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>GSTIN</span>
              <input className={inputClass} value={gstNumber} onChange={e => setGstNumber(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>MSME Type</span>
              <input className={inputClass} value={msmeType} onChange={e => setMsmeType(e.target.value)} />
            </label>
            <label>
              <span className={labelClass}>Udyam Aadhar No.</span>
              <input className={inputClass} value={udyamNumber} onChange={e => setUdyamNumber(e.target.value)} />
            </label>
            <label className="md:col-span-2 xl:col-span-4">
              <span className={labelClass}>Remark</span>
              <input className={inputClass} value={remark} onChange={e => setRemark(e.target.value)} />
            </label>
          </div>

          <p className="text-xs text-gray-500">
            Saves as <span className="font-bold text-slate-800">{role === 'customer' ? 'Customer (Debtor)' : 'Supplier (Creditor)'}</span>
            {' '}· Default type when blank: {DEFAULT_CREDITOR_ACCOUNT_TYPE} / DEBTORS FOR GOODS
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-slate-50 px-4 py-3">
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => {
              const opened = openEnvelopePrint({
                name,
                mobile: mobileNumber,
                address1: address,
                address2: addressLine2,
                city,
                pincode,
                state
              });
              if (!opened) setError('Allow pop-ups for this site, then print the envelope again.');
            }}
            className="mr-auto rounded-xl border bg-white px-4 py-2 text-xs font-black uppercase text-slate-800 disabled:opacity-40"
          >
            Print envelope
          </button>
          <button type="button" onClick={onClose} className="rounded-xl border bg-white px-4 py-2 text-xs font-black uppercase text-slate-700">
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-black uppercase text-white disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save Party
          </button>
        </div>
      </div>
    </div>
  );
};

/** Confirm + open Accounts Information Manager when a new party name is typed. */
interface PromptProps {
  open: boolean;
  partyName: string;
  eyebrow?: string;
  title?: string;
  detail?: string;
  onYes: () => void;
  onNo: () => void;
}

export const AddPartyConfirmDialog: React.FC<PromptProps> = ({
  open,
  partyName,
  eyebrow = 'New party',
  title = 'Do you want to add this party name?',
  detail = 'Yes opens Accounts Information Manager (A/C Type, address, GSTIN, etc.).',
  onYes,
  onNo
}) => {
  const yesRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => yesRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" data-erp-skip-nav>
      <div className="w-full max-w-md rounded-2xl border bg-white p-5 shadow-2xl">
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">{eyebrow}</p>
        <h3 className="mt-1 text-base font-black text-slate-900">
          {title}
        </h3>
        <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm font-bold text-indigo-800">
          {partyName}
        </p>
        <p className="mt-2 text-xs text-gray-500">
          {detail}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onNo} className="rounded-xl border bg-white px-4 py-2 text-xs font-black uppercase text-slate-700">
            No
          </button>
          <button ref={yesRef} type="button" onClick={onYes} className="rounded-xl bg-indigo-700 px-4 py-2 text-xs font-black uppercase text-white">
            Yes
          </button>
        </div>
      </div>
    </div>
  );
};
