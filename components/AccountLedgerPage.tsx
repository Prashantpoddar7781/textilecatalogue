import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Building2, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { ledgerApi, partiesApi } from '../services/api';
import { AccountLedgerEntry, AccountLedgerParty, AccountParty, ErpSession, LedgerEntryDetail } from '../types';
import { scrollActiveOption } from '../utils/scrollActiveOption';
import { InterestReport } from '../utils/interestCalculation';
import { ErpPageBack } from './ErpPageBack';
import { ErpTopMenu } from './ErpTopMenu';
import { rememberErpReturn, replaceErpSearch } from '../utils/erpBack';
import { InterestReportOptionsDialog } from './InterestReportOptionsDialog';
import { InterestReportView } from './InterestReportView';

interface Props {
  onBack: () => void;
  initialPartyType?: 'customer' | 'supplier';
  /** Open this account when the page is shown over an entry (Ctrl+L). */
  initialParty?: string;
  /** Shown over the current entry. Do not rewrite that entry's address. */
  embedded?: boolean;
  erpSession?: ErpSession | null;
}

const formatMoney = (value: number) =>
  (Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('en-IN') : '-';

const formatFieldValue = (field: { value: string | number; isMoney?: boolean }) => {
  if (field.isMoney) return formatMoney(Number(field.value));
  const text = String(field.value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return formatDate(text);
  return text;
};

const sourceLabel: Record<string, string> = {
  order: 'Sales Bill',
  sales_invoice: 'Sales Invoice',
  purchase_bill: 'Purchase Bill',
  purchase_bill_tds: 'TDS Payable',
  bank_entry: 'Bank Entry',
  credit_debit_note: 'Cr/Dr Note',
  grey_purchase: 'Grey Purchase',
  grey_purchase_return: 'Grey Purchase Return',
  mill_receipt: 'Job Charges',
  mill_receipt_tds: 'TDS Payable',
  work_receipt: 'EMB Job Charges',
  work_receipt_tds: 'TDS Payable'
};

const billTypeLabel: Record<string, string> = {
  order: 'Sales Bill',
  purchase_bill: 'Purchase Bill',
  credit_debit_note: 'Cr/Dr Note'
};

/** Default FY range like legacy ledger: 01/04 → 31/03 */
const defaultFyRange = () => {
  const now = new Date();
  const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const from = `${year}-04-01`;
  const to = `${year + 1}-03-31`;
  return { from, to };
};

const partyKey = (party: AccountLedgerParty) =>
  party.partyType === 'company'
    ? `${party.partyName}::company::`
    : `${party.partyName}::${party.supplierId || ''}::${party.customerId || ''}`;

function ledgerQuery(initialParty = '') {
  const params = new URLSearchParams(window.location.search);
  return {
    party: (params.get('party') || initialParty || '').trim(),
    q: params.get('q') || '',
    from: params.get('from') || '',
    to: params.get('to') || '',
    type: params.get('type') || ''
  };
}

export const AccountLedgerPage: React.FC<Props> = ({ onBack, erpSession, initialParty = '', embedded = false }) => {
  const fy = useMemo(() => defaultFyRange(), []);
  const opened = useMemo(() => ledgerQuery(initialParty), [initialParty]);
  const searchRef = useRef<HTMLInputElement>(null);
  const [parties, setParties] = useState<AccountLedgerParty[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [fromDate, setFromDate] = useState(opened.from || fy.from);
  const [toDate, setToDate] = useState(opened.to || fy.to);
  const [ledger, setLedger] = useState<AccountLedgerEntry[]>([]);
  const [runningBalance, setRunningBalance] = useState(0);
  const [balanceType, setBalanceType] = useState<'DR' | 'CR'>('DR');
  const [totalDebit, setTotalDebit] = useState(0);
  const [totalCredit, setTotalCredit] = useState(0);
  const [openingDebit, setOpeningDebit] = useState(0);
  const [openingCredit, setOpeningCredit] = useState(0);
  const [openingBalance, setOpeningBalance] = useState(0);
  const [openingBalanceType, setOpeningBalanceType] = useState<'DR' | 'CR'>('DR');
  const [selectedEntry, setSelectedEntry] = useState<AccountLedgerEntry | null>(null);
  const [entryDetail, setEntryDetail] = useState<LedgerEntryDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [query, setQuery] = useState(opened.q || opened.party);
  const [accounts, setAccounts] = useState<AccountParty[]>([]);
  const accountListRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [interestReport, setInterestReport] = useState<InterestReport | null>(null);

  const selectedParty = useMemo(
    () => parties.find(p => partyKey(p) === selectedKey) || null,
    [parties, selectedKey]
  );

  const loadParties = async () => {
    setLoading(true);
    setError('');
    try {
      const { parties: fetched } = await ledgerApi.getParties('all');
      setParties(fetched || []);
      if (fetched?.length) {
        const wanted = opened.party.trim().toLowerCase();
        const match = wanted
          ? fetched.find(party => party.partyName.trim().toLowerCase() === wanted && (!opened.type || party.partyType === opened.type))
            || fetched.find(party => party.partyName.trim().toLowerCase() === wanted)
          : null;
        if (match) setSelectedKey(partyKey(match));
        else if (wanted) {
          setQuery(opened.party.trim());
          setSelectedKey('');
        } else if (!embedded && !selectedKey) {
          const first = fetched.find(party => party.partyType !== 'company') || fetched[0];
          setSelectedKey(partyKey(first));
        }
      }
    } catch (err: any) {
      setError(err.message || 'Could not load accounts.');
    } finally {
      setLoading(false);
    }
  };

  const clearEntryDetail = () => {
    setSelectedEntry(null);
    setEntryDetail(null);
  };

  const loadLedger = async () => {
    if (!selectedParty?.partyName) {
      setLedger([]);
      return;
    }
    setLedgerLoading(true);
    clearEntryDetail();
    setInterestReport(null);
    setError('');
    try {
      const result = await ledgerApi.getAccountLedger({
        partyName: selectedParty.partyName,
        partyType: selectedParty.partyType,
        supplierId: selectedParty.supplierId,
        customerId: selectedParty.customerId,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined
      });
      setLedger(result.ledger || []);
      setRunningBalance(result.runningBalance);
      setBalanceType(result.balanceType);
      setTotalDebit(result.totalDebit);
      setTotalCredit(result.totalCredit);
      setOpeningDebit(Number(result.openingDebit) || 0);
      setOpeningCredit(Number(result.openingCredit) || 0);
      setOpeningBalance(Number(result.openingBalance) || 0);
      setOpeningBalanceType(result.openingBalanceType || 'DR');
    } catch (err: any) {
      setError(err.message || 'Could not load ledger.');
    } finally {
      setLedgerLoading(false);
    }
  };

  useEffect(() => {
    void loadParties();
    partiesApi.list().then(result => setAccounts(result.parties || [])).catch(() => undefined);
    if (embedded && !opened.party) searchRef.current?.focus();
  }, []);

  const accountByName = useMemo(() => {
    const map = new Map<string, AccountParty>();
    for (const row of accounts) {
      const key = row.name.trim().toLowerCase();
      if (key) map.set(key, row);
    }
    return map;
  }, [accounts]);

  useEffect(() => {
    void loadLedger();
  }, [selectedKey, fromDate, toDate]);

  const filteredParties = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = !q
      ? parties
      : parties.filter(party =>
        party.partyName.toLowerCase().includes(q)
        || (party.gstNumber || '').toLowerCase().includes(q)
        || (party.mobileNumber || '').toLowerCase().includes(q)
        || (party.partyType === 'company' && 'company'.startsWith(q))
      );
    return [
      ...list.filter(party => party.partyType === 'company'),
      ...list.filter(party => party.partyType !== 'company')
    ];
  }, [parties, query]);

  useEffect(() => {
    const index = filteredParties.findIndex(party => partyKey(party) === selectedKey);
    scrollActiveOption(accountListRef.current, index);
  }, [selectedKey, filteredParties]);

  useEffect(() => {
    if (embedded || !selectedParty?.partyName) return;
    const params = new URLSearchParams();
    params.set('party', selectedParty.partyName);
    if (selectedParty.partyType) params.set('type', selectedParty.partyType);
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    if (query.trim()) params.set('q', query.trim());
    replaceErpSearch(params);
  }, [selectedParty, fromDate, toDate, query]);

  const openOutstanding = () => {
    if (!selectedParty?.partyName || selectedParty.partyType === 'company') return;
    rememberErpReturn();
    const params = new URLSearchParams();
    params.set('party', selectedParty.partyName);
    params.set('partyType', selectedParty.partyType === 'supplier' ? 'supplier' : 'customer');
    if (toDate) params.set('asOnDate', toDate);
    window.location.href = `/erp/reports/outstanding-bills?${params.toString()}`;
  };

  const openEntryDetail = async (entry: AccountLedgerEntry) => {
    setSelectedEntry(entry);
    setEntryDetail(null);
    setDetailLoading(true);
    setError('');
    try {
      const { detail } = await ledgerApi.getEntryDetail(entry.sourceType, entry.sourceId);
      if (detail?.canEdit && detail.editPath) {
        rememberErpReturn();
        window.location.href = detail.editPath;
        return;
      }
      setEntryDetail(detail);
    } catch (err: any) {
      setError(err.message || 'Could not load entry details.');
      setSelectedEntry(null);
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu title="Ledger - Dynamic View" erpSession={erpSession} showSessionActions onBackToCatalogue={onBack} />

      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {embedded ? (
            <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-sm font-bold text-gray-600 hover:text-gray-900">
              Close ledger
            </button>
          ) : (
            <ErpPageBack onBack={onBack} />
          )}
          <button type="button" onClick={() => void loadParties()} className="flex items-center gap-2 rounded-xl border bg-white px-3 py-2 text-xs font-bold">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}

        <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
          <section className="rounded-3xl border border-gray-100 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-black uppercase tracking-wide text-gray-900">A/C Name</h2>
            <p className="mt-1 text-[11px] font-semibold text-gray-500">Company books, parties, and bank A/Cs</p>
            <div className="relative mt-3">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                ref={searchRef}
                data-ledger-search
                className="w-full rounded-2xl border bg-gray-50 py-2.5 pl-9 pr-3 text-sm"
                placeholder="Search account / GST / mobile"
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={event => {
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                  event.preventDefault();
                  const index = filteredParties.findIndex(party => partyKey(party) === selectedKey);
                  const nextIndex = event.key === 'ArrowDown'
                    ? Math.min(filteredParties.length - 1, index < 0 ? 0 : index + 1)
                    : Math.max(0, index <= 0 ? 0 : index - 1);
                  const next = filteredParties[nextIndex];
                  if (next) setSelectedKey(partyKey(next));
                }}
              />
            </div>
            <div ref={accountListRef} className="mt-4 max-h-[70vh] space-y-2 overflow-y-auto">
              {loading ? (
                <div className="flex items-center justify-center py-10 text-sm text-gray-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Loading...
                </div>
              ) : filteredParties.length === 0 ? (
                <p className="py-10 text-center text-sm text-gray-400">
                  No accounts yet. Add sales, purchases, mill or work entries first.
                </p>
              ) : filteredParties.map((party, index) => {
                const key = partyKey(party);
                const selected = selectedKey === key;
                const isCompany = party.partyType === 'company';
                const detail = accountByName.get(party.partyName.trim().toLowerCase());
                const broker = detail?.brokerName || detail?.agentName || '';
                const address = [detail?.address, detail?.city].filter(Boolean).join(', ');
                return (
                  <button
                    key={key}
                    type="button"
                    data-option-index={index}
                    onClick={() => setSelectedKey(key)}
                    className={`w-full rounded-2xl border p-3 text-left ${
                      selected
                        ? (isCompany ? 'border-indigo-300 bg-indigo-50' : 'border-sky-300 bg-sky-50')
                        : (isCompany ? 'border-indigo-100 bg-indigo-50/40' : 'border-gray-100 bg-gray-50')
                    }`}
                  >
                    <p className="flex items-center gap-2 font-black text-gray-900">
                      {isCompany && <Building2 className="h-4 w-4 text-indigo-600" />}
                      {party.partyName}
                    </p>
                    {isCompany ? (
                      <p className="text-[11px] font-bold uppercase tracking-wide text-indigo-600">Your company</p>
                    ) : (
                      <>
                        {(detail?.accountType || broker) && (
                          <p className="truncate text-[11px] font-semibold text-slate-600">
                            {[detail?.accountType, broker].filter(Boolean).join(' · ')}
                          </p>
                        )}
                        {address && <p className="truncate text-[11px] text-slate-500">{address}</p>}
                        {party.gstNumber && <p className="text-xs text-gray-500">{party.gstNumber}</p>}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rounded-3xl border border-gray-100 bg-white p-4 shadow-sm">
            {!selectedParty ? (
              <div className="flex min-h-[420px] items-center justify-center text-center">
                <div>
                  <BookOpen className="mx-auto h-10 w-10 text-gray-300" />
                  <p className="mt-3 text-sm font-bold text-gray-600">Select an account to view ledger.</p>
                </div>
              </div>
            ) : (
              <div>
                <div className="flex flex-col justify-between gap-3 border-b pb-4 sm:flex-row">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">A/C</p>
                    <h2 className="text-2xl font-black text-gray-900" data-erp-party={selectedParty.partyName}>{selectedParty.partyName}</h2>
                    <p className="text-sm text-gray-500">
                      {selectedParty.partyType === 'company'
                        ? 'Company ledger · all parties and vouchers'
                        : 'Single account ledger · Dynamic view'}
                    </p>
                    <div className="mt-3 flex flex-wrap items-end gap-3">
                      <label className="text-xs font-bold text-gray-600">
                        From
                        <input
                          type="date"
                          className="mt-1 block rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm font-semibold"
                          value={fromDate}
                          onChange={e => setFromDate(e.target.value)}
                        />
                      </label>
                      <label className="text-xs font-bold text-gray-600">
                        To
                        <input
                          type="date"
                          className="mt-1 block rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm font-semibold"
                          value={toDate}
                          onChange={e => setToDate(e.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => void loadLedger()}
                        className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-black uppercase text-white"
                      >
                        Apply
                      </button>
                      {selectedParty.partyType !== 'company' && (
                        <button
                          type="button"
                          onClick={openOutstanding}
                          className="rounded-xl bg-sky-700 px-3 py-2 text-xs font-black uppercase text-white"
                        >
                          O/S
                        </button>
                      )}
                      {selectedParty.partyType !== 'company' && (
                        <button
                          type="button"
                          onClick={() => { setInterestReport(null); setOptionsOpen(true); }}
                          className="rounded-xl bg-amber-600 px-3 py-2 text-xs font-black uppercase text-white"
                        >
                          Calculate Interest
                        </button>
                      )}
                      {selectedParty.partyType !== 'company' && (
                        <button
                          type="button"
                          onClick={() => {
                            const account = accountByName.get(selectedParty.partyName.trim().toLowerCase());
                            const type = String(account?.accountType || '').trim().toUpperCase();
                            if (account && type !== 'BANK' && !type.includes('NBFC')) {
                              setError('Bank reconciliation opens for a bank or NBFC account.');
                              return;
                            }
                            rememberErpReturn();
                            window.location.href = `/erp/bank-reconciliation?bank=${encodeURIComponent(selectedParty.partyName)}`;
                          }}
                          className="rounded-xl bg-indigo-700 px-3 py-2 text-xs font-black uppercase text-white"
                        >
                          Bank Reconciliation
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-sky-50 px-4 py-3 text-right">
                    <p className="text-xs font-black uppercase text-sky-700">Closing Balance</p>
                    <p className="text-xl font-black text-sky-950">
                      {formatMoney(Math.abs(runningBalance))} {balanceType}
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl bg-gray-50 px-3 py-2">
                    <p className="text-[10px] font-black uppercase text-gray-500">Total Debit</p>
                    <p className="font-black text-gray-900">{formatMoney(totalDebit)}</p>
                  </div>
                  <div className="rounded-xl bg-gray-50 px-3 py-2">
                    <p className="text-[10px] font-black uppercase text-gray-500">Total Credit</p>
                    <p className="font-black text-gray-900">{formatMoney(totalCredit)}</p>
                  </div>
                  <div className="rounded-xl bg-sky-50 px-3 py-2">
                    <p className="text-[10px] font-black uppercase text-sky-700">Entries</p>
                    <p className="font-black text-sky-950">{ledger.length}</p>
                  </div>
                </div>

                {interestReport ? (
                  <div className="mt-4">
                    <InterestReportView report={interestReport} onBack={() => setInterestReport(null)} />
                  </div>
                ) : ledgerLoading ? (
                  <div className="flex items-center justify-center py-16 text-sm text-gray-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Loading ledger...
                  </div>
                ) : ledger.length === 0 ? (
                  <p className="py-16 text-center text-sm text-gray-400">No ledger entries for this account yet.</p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="min-w-full text-left text-xs">
                      <thead className="border-b bg-slate-50 text-[10px] uppercase text-gray-500">
                        <tr>
                          <th className="px-2 py-2">Date</th>
                          <th className="px-2 py-2">Chq/Bill</th>
                          <th className="px-2 py-2">Reference A/C</th>
                          <th className="px-2 py-2 text-right">Debit</th>
                          <th className="px-2 py-2 text-right">Credit</th>
                          <th className="px-2 py-2 text-right">Balance</th>
                          <th className="px-2 py-2">V No.</th>
                          <th className="px-2 py-2">Remark</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b bg-gray-50 text-gray-700">
                          <td className="px-2 py-2 font-semibold" colSpan={3}>Bal. Brought Forward</td>
                          <td className="px-2 py-2 text-right">{openingDebit ? formatMoney(openingDebit) : '0.00'}</td>
                          <td className="px-2 py-2 text-right">{openingCredit ? formatMoney(openingCredit) : '0.00'}</td>
                          <td className="px-2 py-2 text-right font-bold whitespace-nowrap">
                            {openingBalance > 0 ? `${formatMoney(openingBalance)} ${openingBalanceType === 'CR' ? 'Cr' : 'Dr'}` : '-'}
                          </td>
                          <td className="px-2 py-2" colSpan={2} />
                        </tr>
                        {ledger.map(entry => {
                          const isSelected = selectedEntry?.id === entry.id;
                          return (
                            <tr
                              key={entry.id}
                              className={`cursor-pointer border-b transition-colors hover:bg-sky-50 ${isSelected ? 'bg-sky-50' : ''}`}
                              onClick={() => void openEntryDetail(entry)}
                            >
                              <td className="px-2 py-2.5 whitespace-nowrap">{formatDate(entry.date)}</td>
                              <td className="px-2 py-2.5 font-semibold">{entry.billNumber || '-'}</td>
                              <td className="px-2 py-2.5 font-bold text-slate-800">{entry.account}</td>
                              <td className="px-2 py-2.5 text-right text-red-700">{entry.debitAmount ? formatMoney(entry.debitAmount) : ''}</td>
                              <td className="px-2 py-2.5 text-right text-emerald-700">{entry.creditAmount ? formatMoney(entry.creditAmount) : ''}</td>
                              <td className="px-2 py-2.5 text-right font-bold whitespace-nowrap">
                                {formatMoney(Math.abs(entry.runningBalance))} {entry.balanceType === 'CR' ? 'Cr' : 'Dr'}
                              </td>
                              <td className="px-2 py-2.5">{entry.voucherNumber || '-'}</td>
                              <td className="px-2 py-2.5 max-w-[180px] truncate text-gray-600" title={entry.remarks || entry.particulars || ''}>
                                {entry.remarks || entry.particulars || ''}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {!interestReport && (selectedEntry || detailLoading) && (
                  <div className="mt-6 rounded-3xl border border-sky-100 bg-sky-50/60 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        {detailLoading ? (
                          <>
                            <h3 className="text-sm font-black uppercase tracking-wide text-sky-950">Loading entry...</h3>
                            <p className="mt-1 text-xs text-sky-700">
                              {sourceLabel[selectedEntry?.sourceType || ''] || selectedEntry?.sourceType}
                            </p>
                          </>
                        ) : entryDetail ? (
                          <>
                            <h3 className="text-sm font-black uppercase tracking-wide text-sky-950">{entryDetail.title}</h3>
                            {entryDetail.subtitle && (
                              <p className="mt-1 text-xs font-semibold text-sky-700">{entryDetail.subtitle}</p>
                            )}
                            <p className="mt-1 text-[10px] font-bold uppercase text-sky-500">
                              {sourceLabel[entryDetail.sourceType] || entryDetail.sourceType}
                            </p>
                            {entryDetail.canEdit && entryDetail.editPath && (
                              <a
                                href={entryDetail.editPath}
                                className="mt-2 inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-white px-2.5 py-1 text-xs font-bold text-sky-800 hover:bg-sky-100"
                              >
                                Edit entry
                              </a>
                            )}
                          </>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={clearEntryDetail}
                        className="rounded-lg border border-sky-200 bg-white p-1.5 text-sky-700 hover:bg-sky-100"
                        aria-label="Close entry details"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {detailLoading ? (
                      <div className="mt-4 flex items-center text-sm text-sky-700">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Fetching complete details...
                      </div>
                    ) : entryDetail ? (
                      <>
                        {selectedEntry && (
                          <div className="mt-3 flex flex-wrap gap-2 text-xs">
                            <span className="rounded-full bg-white px-2.5 py-1 font-bold text-red-700">
                              Debit: {selectedEntry.debitAmount ? formatMoney(selectedEntry.debitAmount) : '-'}
                            </span>
                            <span className="rounded-full bg-white px-2.5 py-1 font-bold text-emerald-700">
                              Credit: {selectedEntry.creditAmount ? formatMoney(selectedEntry.creditAmount) : '-'}
                            </span>
                            <span className="rounded-full bg-white px-2.5 py-1 font-bold text-sky-900">
                              Balance: {formatMoney(Math.abs(selectedEntry.runningBalance))} {selectedEntry.balanceType}
                            </span>
                          </div>
                        )}

                        {entryDetail.fields.length > 0 && (
                          <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                            {entryDetail.fields.map(field => (
                              <p key={field.label} className="rounded-xl bg-white/80 px-3 py-2">
                                <span className="font-bold text-gray-700">{field.label}:</span>{' '}
                                <span className="text-gray-900">{formatFieldValue(field)}</span>
                              </p>
                            ))}
                          </div>
                        )}

                        {entryDetail.lineItems && entryDetail.lineItems.length > 0 && entryDetail.lineColumns && (
                          <div className="mt-4 overflow-x-auto rounded-2xl border border-sky-100 bg-white">
                            <table className="min-w-full text-left text-xs">
                              <thead className="border-b bg-gray-50 text-[10px] uppercase text-gray-500">
                                <tr>
                                  {entryDetail.lineColumns.map(column => (
                                    <th
                                      key={column.key}
                                      className={`px-3 py-2 ${column.align === 'right' ? 'text-right' : ''}`}
                                    >
                                      {column.label}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {entryDetail.lineItems.map((line, index) => (
                                  <tr key={index} className="border-b last:border-0">
                                    {entryDetail.lineColumns!.map(column => {
                                      const raw = line[column.key];
                                      const value = column.key === 'billType' && typeof raw === 'string'
                                        ? (billTypeLabel[raw] || raw)
                                        : column.isMoney
                                          ? (raw === '-' || raw == null || raw === '')
                                            ? '-'
                                            : formatMoney(Number(raw))
                                          : (raw ?? '-');
                                      return (
                                        <td
                                          key={column.key}
                                          className={`px-3 py-2 ${column.align === 'right' ? 'text-right' : ''}`}
                                        >
                                          {value}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </>
                    ) : null}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </main>

      <InterestReportOptionsDialog
        open={optionsOpen}
        party={selectedParty}
        fromDate={fromDate}
        toDate={toDate}
        onClose={() => setOptionsOpen(false)}
        onReport={report => setInterestReport(report)}
      />
    </div>
  );
};
