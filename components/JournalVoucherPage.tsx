import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { customersApi, journalVouchersApi, purchasesApi } from '../services/api';
import {
  ERP_SALE_PURCHASE_ACCOUNTS,
  formatSeriesBillNumber,
  postingSummary,
  warnsOnManualEntry
} from '../constants/erpTransactionPostingRules';
import { JOURNAL_TYPE } from '../constants/bankCashSeries';
import { defaultAccountTypeForRole, getAccountType, partyRoleForAccountType } from '../constants/accountTypes';
import { AccountParty, Customer, ErpSession, JournalVoucher, Supplier } from '../types';
import { AccountNameField, accountOptionsFromNames, partyAccountOptions } from './AccountNameField';
import { AccountsInformationDialog, AddPartyConfirmDialog } from './AccountsInformationDialog';
import { DeleteEntryButton } from './DeleteEntryButton';
import { ErpFormShell } from './ErpFormShell';
import { ErpSaveButton } from './ErpSaveButton';
import { ErpTopMenu } from './ErpTopMenu';
import { useVoucherJump } from '../hooks/useVoucherJump';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

const today = () => new Date().toISOString().slice(0, 10);
const toNum = (value: string | number) => Number(value) || 0;
const isoDate = (value?: string | Date | null) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};
const inputClass = 'w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-semibold outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';
const labelClass = 'mb-1 block text-[10px] font-black uppercase tracking-widest text-gray-500';
const money = (value: number) => value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const OPPOSITE_ACCOUNTS = Array.from(new Set([
  ...ERP_SALE_PURCHASE_ACCOUNTS,
  'SALARY EXP A/C',
  'ROUND OFF',
  'ROUND OFF A/C',
  'DISCOUNT A/C',
  'CASH DISCOUNT A/C',
  'OFFICE EXP A/C',
  'RENT A/C',
  'ELECTRICITY A/C',
  'TRANSPORT A/C',
  'REPAIR A/C',
  'BANK CHARGES',
  'INTEREST A/C',
  'COMMISSION A/C'
])).sort((a, b) => a.localeCompare(b));

export const JournalVoucherPage: React.FC<Props> = ({ onBack, erpSession }) => {
  const [editingId, setEditingId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('edit'));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [nextBlank, setNextBlank] = useState<number | null>(null);
  const startNewRef = useRef<() => void>(() => {});
  const [companyName, setCompanyName] = useState('');
  const [typeBillNumber, setTypeBillNumber] = useState<number | null>(null);
  const [allocatedVoucher, setAllocatedVoucher] = useState('');
  const [voucherInput, setVoucherInput] = useState('');
  const [voucherDate, setVoucherDate] = useState(today());
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('supplier');
  const [partyName, setPartyName] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [oppositeAccount, setOppositeAccount] = useState('SALARY EXP A/C');
  const [partySide, setPartySide] = useState<'credit' | 'debit'>('credit');
  const [amount, setAmount] = useState('');
  const [narration, setNarration] = useState('');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [vouchers, setVouchers] = useState<JournalVoucher[]>([]);
  const [pendingNewParty, setPendingNewParty] = useState('');
  const [showAddConfirm, setShowAddConfirm] = useState(false);
  const [showAccountsDialog, setShowAccountsDialog] = useState(false);
  const [partiesReady, setPartiesReady] = useState(false);
  const dismissedParty = useRef('');
  const accountingYear = erpSession?.accountingYear || '';

  const voucherJump = useVoucherJump({
    module: 'journal',
    transactionType: JOURNAL_TYPE,
    accountingYear,
    currentId: editingId,
    shownNumber: typeBillNumber,
    nextBlank,
    onMissing: (voucher, info) => {
      if (!editingId && Number(typeBillNumber) === voucher) {
        setVoucherInput(formatSeriesBillNumber(JOURNAL_TYPE, voucher) || String(voucher));
        if (info.message) setSuccess(info.message);
        return;
      }
      startNewRef.current();
      if (info.message) setSuccess(info.message);
    },
    onNotice: message => { if (message) setSuccess(message); },
    onError: setError
  });

  const applyVoucher = (row: JournalVoucher) => {
    setEditingId(row.id);
    setCompanyName(row.companyName || '');
    setTypeBillNumber(row.typeBillNumber ?? null);
    setAllocatedVoucher(row.voucherNumber || formatSeriesBillNumber(JOURNAL_TYPE, row.typeBillNumber) || '');
    setVoucherInput(row.voucherNumber || formatSeriesBillNumber(JOURNAL_TYPE, row.typeBillNumber) || '');
    setVoucherDate(isoDate(row.voucherDate) || today());
    setPartyType(row.partyType === 'customer' ? 'customer' : 'supplier');
    setPartyName(row.partyName || '');
    setCustomerId(row.customerId || '');
    setSupplierId(row.supplierId || '');
    setOppositeAccount(row.oppositeAccount || '');
    setPartySide(row.partySide === 'debit' ? 'debit' : 'credit');
    setAmount(row.amount ? String(row.amount) : '');
    setNarration(row.narration || row.remarks || '');
  };

  const loadMaster = useCallback(async () => {
    try {
      const result = await journalVouchersApi.getNextVoucher(accountingYear);
      setCompanyName(result.companyName || '');
      setTypeBillNumber(result.typeBillNumber);
      setNextBlank(result.typeBillNumber);
      setAllocatedVoucher(result.voucherNumber);
      setVoucherInput(result.voucherNumber);
    } catch {
      setTypeBillNumber(1);
      setAllocatedVoucher(formatSeriesBillNumber(JOURNAL_TYPE, 1));
      setVoucherInput(formatSeriesBillNumber(JOURNAL_TYPE, 1));
      setError('Could not load the next journal voucher number.');
    }
  }, [accountingYear]);

  const loadList = useCallback(async () => {
    try {
      const { vouchers: rows } = await journalVouchersApi.getAll(accountingYear);
      setVouchers(rows || []);
    } catch {
      setVouchers([]);
    }
  }, [accountingYear]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      customersApi.getAll().then(r => { if (!cancelled) setCustomers(r.customers || []); }).catch(() => { if (!cancelled) setCustomers([]); }),
      purchasesApi.getSuppliers().then(r => { if (!cancelled) setSuppliers(r.suppliers || []); }).catch(() => { if (!cancelled) setSuppliers([]); })
    ]).finally(() => { if (!cancelled) setPartiesReady(true); });
    void loadList();
    return () => { cancelled = true; };
  }, [loadList]);

  useEffect(() => {
    void journalVouchersApi.getNextVoucher(accountingYear)
      .then(result => setNextBlank(result.typeBillNumber))
      .catch(() => undefined);
    const editId = new URLSearchParams(window.location.search).get('edit');
    if (!editId) {
      void loadMaster().finally(() => setLoading(false));
      return;
    }
    setLoading(true);
    void journalVouchersApi.getById(editId)
      .then(({ voucher }) => {
        if (String(voucher.transactionType || '').toUpperCase() !== JOURNAL_TYPE) {
          window.history.replaceState({}, '', '/erp/journal');
          setEditingId(null);
          return loadMaster();
        }
        applyVoucher(voucher);
      })
      .catch(() => setError('Could not load this journal voucher.'))
      .finally(() => setLoading(false));
  }, [loadMaster]);

  const startNew = () => {
    setEditingId(null);
    setError('');
    setSuccess('');
    setPartyName('');
    setCustomerId('');
    setSupplierId('');
    setOppositeAccount('SALARY EXP A/C');
    setPartySide('credit');
    setPartyType('supplier');
    setAmount('');
    setNarration('');
    setVoucherDate(today());
    const url = new URL(window.location.href);
    url.searchParams.delete('edit');
    window.history.replaceState({}, '', `${url.pathname}${url.searchParams.toString() ? `?${url.searchParams.toString()}` : ''}`);
    void loadMaster();
  };
  startNewRef.current = startNew;

  const openVoucher = (row: JournalVoucher) => {
    applyVoucher(row);
    const url = new URL(window.location.href);
    url.searchParams.set('edit', row.id);
    window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}`);
  };

  const amountValue = toNum(amount);
  const debitAccount = partySide === 'debit' ? partyName || 'Party' : oppositeAccount || 'Opposite A/C';
  const creditAccount = partySide === 'credit' ? partyName || 'Party' : oppositeAccount || 'Opposite A/C';
  const postingHint = postingSummary(JOURNAL_TYPE);

  const partyOptions = useMemo(
    () => (partyType === 'customer'
      ? partyAccountOptions(customers.map(c => ({ ...c, name: c.organizationName, brokerName: c.agentName })))
      : partyAccountOptions(suppliers)),
    [customers, partyType, suppliers]
  );

  const oppositeAccounts = useMemo(() => {
    const names = new Set(OPPOSITE_ACCOUNTS);
    for (const supplier of suppliers) {
      const meta = getAccountType(supplier.accountType);
      if (!meta || !supplier.name.trim()) continue;
      if (meta.inProfitLoss || meta.inTrading || meta.faGroup === 'fixed_assets') names.add(supplier.name.trim());
    }
    for (const row of vouchers) {
      if (row.oppositeAccount?.trim()) names.add(row.oppositeAccount.trim());
    }
    if (oppositeAccount.trim()) names.add(oppositeAccount.trim());
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [suppliers, vouchers, oppositeAccount]);

  const applyPartyName = (name: string) => {
    setPartyName(name);
    const key = name.trim().toLowerCase();
    const customer = customers.find(row => row.organizationName.trim().toLowerCase() === key);
    const supplier = suppliers.find(row => row.name.trim().toLowerCase() === key);
    const supplierType = String(supplier?.accountType || '').trim().toUpperCase();
    const supplierIsPlaceholder = !supplier || supplierType === '' || supplierType === 'OTHER';
    if (customer && /debtor/i.test(customer.accountType || '') && supplierIsPlaceholder) {
      setPartyType('customer');
      setCustomerId(customer.id);
      setSupplierId('');
      return;
    }
    if (partyType === 'customer') setCustomerId(customer?.id || '');
    else setSupplierId(supplier?.id || '');
  };

  const partyIsKnown = (name: string) => {
    const key = name.trim().toLowerCase();
    if (!key) return true;
    return customers.some(row => row.organizationName.trim().toLowerCase() === key)
      || suppliers.some(row => row.name.trim().toLowerCase() === key);
  };

  const promptNewParty = (name: string) => {
    const trimmed = name.trim();
    if (!partiesReady || !trimmed || partyIsKnown(trimmed)) return;
    if (dismissedParty.current === trimmed.toLowerCase()) return;
    setPendingNewParty(trimmed);
    setShowAddConfirm(true);
  };

  const onPartySaved = (party: AccountParty) => {
    const asCustomer = party.role === 'customer' || partyRoleForAccountType(party.accountType) === 'customer';
    if (asCustomer) {
      setCustomers(prev => (prev.some(row => row.id === party.id) ? prev : [...prev, {
        id: party.id,
        organizationName: party.name,
        gstNumber: party.gstNumber,
        panNumber: party.panNumber,
        contactPersonName: party.contactPersonName,
        mobileNumber: party.mobileNumber,
        agentName: party.brokerName || party.agentName,
        accountType: party.accountType,
        accountGroup: party.accountGroup,
        state: party.state,
        city: party.city,
        pincode: party.pincode,
        dhara: party.dhara,
        discountRate: party.discountRate ?? party.dhara,
        graceDays: party.graceDays,
        interestRate: party.interestRate
      }]));
      setPartyType('customer');
      setCustomerId(party.id);
      setSupplierId('');
    } else {
      setSuppliers(prev => (prev.some(row => row.id === party.id) ? prev : [...prev, {
        id: party.id,
        userId: '',
        name: party.name,
        gstNumber: party.gstNumber,
        panNumber: party.panNumber,
        mobileNumber: party.mobileNumber,
        address: party.address,
        city: party.city,
        state: party.state,
        pincode: party.pincode,
        msmeType: party.msmeType,
        accountType: party.accountType,
        accountGroup: party.accountGroup,
        dhara: party.dhara,
        graceDays: party.graceDays,
        interestRate: party.interestRate,
        createdAt: '',
        updatedAt: ''
      }]));
      setPartyType('supplier');
      setSupplierId(party.id);
      setCustomerId('');
    }
    setPartyName(party.name);
    dismissedParty.current = '';
    setShowAccountsDialog(false);
  };

  const journalPayload = () => ({
    partyType,
    partyName: partyName.trim(),
    customerId: customerId || undefined,
    supplierId: supplierId || undefined,
    oppositeAccount: oppositeAccount.trim(),
    partySide,
    amount: amountValue,
    voucherDate,
    companyName,
    narration: narration.trim() || undefined
  });

  const save = async (options?: { stay?: boolean }) => {
    if (!partyName.trim()) {
      setError('Party name is required.');
      return false;
    }
    if (partiesReady && !partyIsKnown(partyName) && dismissedParty.current !== partyName.trim().toLowerCase()) {
      promptNewParty(partyName);
      return false;
    }
    if (!oppositeAccount.trim()) {
      setError('Opposite A/C is required.');
      return false;
    }
    if (!(amountValue > 0)) {
      setError('Enter an amount.');
      return false;
    }
    if (
      !editingId
      && warnsOnManualEntry(JOURNAL_TYPE)
      && allocatedVoucher
      && voucherInput.trim()
      && voucherInput.trim() !== allocatedVoucher
    ) {
      if (!confirm(`Voucher no. was changed from ${allocatedVoucher} to ${voucherInput}. Continue?`)) return false;
    }

    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const payload = journalPayload();
      const { voucher } = editingId
        ? await journalVouchersApi.update(editingId, payload)
        : await journalVouchersApi.create(payload);
      if (options?.stay) {
        setEditingId(voucher.id);
        setSuccess(`Saved journal ${voucher.voucherNumber} for ${voucher.partyName}. Ledger only — no bank A/C.`);
        return true;
      }
      startNew();
      setSuccess(`Saved journal ${voucher.voucherNumber} for ${voucher.partyName}. Ledger only — no bank A/C.`);
      void loadList();
      return true;
    } catch (err: any) {
      setError(err.message || 'Could not save journal voucher.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const pasteCopiedEntry = async (snapshot: unknown) => {
    const { voucher } = await journalVouchersApi.create(snapshot as Record<string, unknown>);
    window.location.href = `/erp/journal?edit=${voucher.id}`;
  };

  const applyCopiedHere = async (snapshot: unknown) => {
    if (!editingId) {
      await pasteCopiedEntry(snapshot);
      return;
    }
    await journalVouchersApi.update(editingId, snapshot as Record<string, unknown>);
    window.location.href = `/erp/journal?edit=${editingId}`;
  };

  const deleteDocument = async () => {
    if (!editingId) return;
    try {
      await journalVouchersApi.delete(editingId);
      window.location.href = '/erp/journal';
    } catch (err: any) {
      setError(err.message || 'Could not delete this entry.');
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu title="Journal Voucher" erpSession={erpSession} onBackToCatalogue={onBack} />

      <main className="mx-auto max-w-6xl px-4 py-6">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-indigo-600">
            <Loader2 className="h-8 w-8 animate-spin" />
          </div>
        ) : (
          <>
            <section className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.25em] text-indigo-500">Accounts</p>
                  <h1 className="mt-1 text-2xl font-black text-gray-900">Journal Voucher</h1>
                  <p className="mt-1 text-sm font-medium text-gray-500">
                    Ledger-only entry (no bank). Salary, round-off, and other non-GST adjustments — pick JOURNAL / JV on bank receipt or payment to settle.
                  </p>
                </div>
                {editingId && (
                  <div className="flex items-center gap-2">
                    <DeleteEntryButton onDelete={deleteDocument} disabled={saving} />
                    <button type="button" onClick={startNew} className="rounded-xl bg-gray-100 px-4 py-2 text-xs font-black uppercase tracking-wide text-gray-700">
                      New voucher
                    </button>
                  </div>
                )}
              </div>

              {error && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
              {success && <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">{success}</p>}

              <ErpFormShell
                onSave={() => { void save(); }}
                saving={saving}
                className="mt-5"
                entryCopy={{
                  key: JOURNAL_TYPE,
                  label: `${JOURNAL_TYPE} ${voucherInput || typeBillNumber || ''}`.trim(),
                  saved: Boolean(editingId),
                  canCopy: () => Boolean(partyName.trim() && oppositeAccount.trim() && amountValue > 0),
                  capture: () => journalPayload(),
                  save: () => save({ stay: true }),
                  paste: pasteCopiedEntry,
                  applyHere: applyCopiedHere,
                  onError: message => setError(message)
                }}
              >
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <div>
                    <label className={labelClass}>Company</label>
                    <input className={inputClass} value={companyName} onChange={e => setCompanyName(e.target.value)} />
                  </div>
                  <div>
                    <label className={labelClass}>Type</label>
                    <input className={inputClass} readOnly value={JOURNAL_TYPE} />
                  </div>
                  <div>
                    <label className={labelClass}>Voucher</label>
                    <input
                      className={inputClass}
                      value={voucherInput}
                      onChange={e => setVoucherInput(e.target.value)}
                      {...voucherJump.voucherFieldProps}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Date</label>
                    <input className={inputClass} type="date" value={voucherDate} onChange={e => setVoucherDate(e.target.value)} />
                  </div>
                  <div>
                    <label className={labelClass}>Party type</label>
                    <select
                      className={inputClass}
                      value={partyType}
                      onChange={e => {
                        setPartyType(e.target.value as 'customer' | 'supplier');
                        setPartyName('');
                        setCustomerId('');
                        setSupplierId('');
                      }}
                    >
                      <option value="supplier">Supplier / expense party</option>
                      <option value="customer">Customer</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Party</label>
                    <AccountNameField
                      className={inputClass}
                      value={partyName}
                      options={partyOptions}
                      onChange={applyPartyName}
                      onBlur={promptNewParty}
                      placeholder={partyType === 'customer' ? 'Customer name' : 'Supplier / employee'}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Opposite A/C</label>
                    <AccountNameField
                      className={inputClass}
                      value={oppositeAccount}
                      options={accountOptionsFromNames(oppositeAccounts, suppliers)}
                      onChange={setOppositeAccount}
                      placeholder="SALARY EXP A/C"
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Party effect</label>
                    <select className={inputClass} value={partySide} onChange={e => setPartySide(e.target.value as 'credit' | 'debit')}>
                      <option value="credit">Credit party (salary / less received)</option>
                      <option value="debit">Debit party (amount due from party)</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Amount</label>
                    <input className={inputClass} type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} />
                  </div>
                  <div className="xl:col-span-3">
                    <label className={labelClass}>Narration</label>
                    <input className={inputClass} value={narration} onChange={e => setNarration(e.target.value)} placeholder="Salary / round off / less received" />
                  </div>
                </div>

                <div className="mt-4 grid gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 md:grid-cols-2">
                  <div>
                    <p className={labelClass}>Debit</p>
                    <p className="text-lg font-black text-gray-900">{debitAccount}</p>
                    <p className="text-sm font-bold text-indigo-800">{money(amountValue)}</p>
                  </div>
                  <div>
                    <p className={labelClass}>Credit</p>
                    <p className="text-lg font-black text-gray-900">{creditAccount}</p>
                    <p className="text-sm font-bold text-indigo-800">{money(amountValue)}</p>
                  </div>
                  <p className="md:col-span-2 text-xs font-semibold text-indigo-700">
                    {partySide === 'credit'
                      ? 'Bank payment: Type JOURNAL / JV (or the opposite A/C, e.g. SALARY) to pay this. Bank receipt: Type U / JOURNAL to deduct round-off against a bill.'
                      : 'Bank receipt: Type JOURNAL / JV to collect this. Bank payment: Type U / JOURNAL to deduct against a bill.'}
                    {' '}Master: {postingHint}. No GST, no stock, no bank A/C.
                  </p>
                </div>

                <ErpSaveButton
                  saving={saving}
                  label={editingId ? 'Update Journal' : 'Save Journal'}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-black text-white disabled:opacity-60"
                />
              </ErpFormShell>
            </section>

            <section className="mt-5 overflow-hidden rounded-3xl border border-gray-100 bg-white shadow-sm">
              <div className="border-b px-5 py-3">
                <h2 className="text-sm font-black uppercase tracking-widest text-gray-500">Recent journals</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-gray-50 text-[10px] font-black uppercase tracking-widest text-gray-500">
                    <tr>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Voucher</th>
                      <th className="px-3 py-2">Party</th>
                      <th className="px-3 py-2">Opposite A/C</th>
                      <th className="px-3 py-2">Dr / Cr</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vouchers.length === 0 ? (
                      <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-400">No journal vouchers yet.</td></tr>
                    ) : vouchers.map(row => (
                      <tr
                        key={row.id}
                        className="cursor-pointer border-t border-gray-100 hover:bg-indigo-50"
                        onClick={() => openVoucher(row)}
                      >
                        <td className="px-3 py-2.5">{isoDate(row.voucherDate)}</td>
                        <td className="px-3 py-2.5 font-bold">{row.voucherNumber || formatSeriesBillNumber(JOURNAL_TYPE, row.typeBillNumber)}</td>
                        <td className="px-3 py-2.5">{row.partyName}</td>
                        <td className="px-3 py-2.5">{row.oppositeAccount}</td>
                        <td className="px-3 py-2.5">{row.partySide === 'credit' ? 'Cr party' : 'Dr party'}</td>
                        <td className="px-3 py-2.5 text-right font-bold">{money(row.amount || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
      <AddPartyConfirmDialog
        open={showAddConfirm}
        partyName={pendingNewParty}
        onNo={() => {
          dismissedParty.current = pendingNewParty.trim().toLowerCase();
          setShowAddConfirm(false);
        }}
        onYes={() => {
          setShowAddConfirm(false);
          setShowAccountsDialog(true);
        }}
      />
      <AccountsInformationDialog
        open={showAccountsDialog}
        initialName={pendingNewParty}
        context={partyType === 'customer' ? 'sales' : 'purchase'}
        suggestedAccountType={defaultAccountTypeForRole(partyType)}
        onClose={() => setShowAccountsDialog(false)}
        onSaved={onPartySaved}
      />
    </div>
  );
};
