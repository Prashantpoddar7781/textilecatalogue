import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { bankEntriesApi } from '../services/api';
import { ErpSession } from '../types';
import { rememberErpReturn, replaceErpSearch } from '../utils/erpBack';
import { ErpTopMenu } from './ErpTopMenu';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

interface ReconRow {
  id: string;
  date: string;
  drawee: string;
  chequeNumber: string;
  voucherNumber: string;
  referenceAccount: string;
  receipt: number;
  payment: number;
  chequeDate: string;
  reconDate: string;
  editPath: string;
}

interface Statement {
  companyName: string;
  bankName: string;
  fromDate: string;
  toDate: string;
  broughtForward: number;
  rows: ReconRow[];
  bookReceipt: number;
  bookPayment: number;
  bookBalance: number;
}

type ListView = 'unrecon' | 'recon' | 'all';
type Side = 'all' | 'receipt' | 'payment';

const money = (value: number) =>
  (Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const signed = (value: number) => `${money(Math.abs(value))} ${value >= 0 ? 'DR' : 'CR'}`;

const showDate = (value?: string) => {
  if (!value) return '';
  const [year, month, day] = value.split('-');
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year.slice(2)}`;
};

const todayIso = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format(new Date());

const fyStart = () => {
  const [year, month] = todayIso().split('-').map(Number);
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-04-01`;
};

/** Day typed in Recon Dt, with the month and year of the date the list is open till. */
function reconDateFromDay(dayText: string, tillDate: string) {
  const day = Number(dayText.replace(/\D/g, ''));
  const [year, month] = tillDate.split('-').map(Number);
  if (!year || !month || !Number.isInteger(day) || day < 1 || day > 31) return '';
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1) return '';
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const ReconDayCell: React.FC<{
  reconDate: string;
  tillDate: string;
  disabled: boolean;
  onSave: (reconDate: string) => void;
  onInvalid: (message: string) => void;
}> = ({ reconDate, tillDate, disabled, onSave, onInvalid }) => {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [text, setText] = useState(reconDate ? reconDate.slice(8) : '');
  const [followTill, setFollowTill] = useState(!reconDate);

  useEffect(() => {
    setText(reconDate ? reconDate.slice(8) : '');
    setFollowTill(!reconDate);
  }, [reconDate]);

  const source = followTill || !reconDate ? tillDate : reconDate;
  const month = source.slice(5, 7);
  const year = source.slice(2, 4);

  const move = (dir: 1 | -1) => {
    const inputs = [...document.querySelectorAll<HTMLInputElement>('[data-recon-date]')];
    const index = inputs.indexOf(inputRef.current as HTMLInputElement);
    const target = inputs[index + dir];
    if (!target) return;
    target.focus();
    target.select();
  };

  const applyDay = (digits: string, moveDir: 1 | -1 | 0) => {
    if (!digits || (reconDate && !followTill)) {
      if (moveDir) move(moveDir);
      return;
    }
    const iso = reconDateFromDay(digits, tillDate);
    if (!iso) {
      onInvalid(`There is no ${Number(digits)} in ${tillDate.slice(5, 7)}/${tillDate.slice(2, 4)}.`);
      return;
    }
    if (moveDir) move(moveDir);
    if (iso !== reconDate) onSave(iso);
  };

  return (
    <span className="inline-flex items-center gap-1">
      <input
        ref={inputRef}
        data-recon-date
        inputMode="numeric"
        className="w-10 rounded-lg border border-amber-200 bg-amber-50 px-1 py-1 text-center text-sm font-semibold disabled:opacity-60"
        value={text}
        disabled={disabled}
        onClick={event => event.stopPropagation()}
        onFocus={event => event.currentTarget.select()}
        onChange={event => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, 2);
          setText(digits);
          setFollowTill(true);
        }}
        onBlur={event => applyDay(event.currentTarget.value.replace(/\D/g, ''), 0)}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            applyDay(text, 1);
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            applyDay(text, -1);
          }
        }}
      />
      <span className="text-xs font-bold text-slate-500">/ {month} / {year}</span>
    </span>
  );
};

function readQuery() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view');
  const side = params.get('side');
  return {
    bank: (params.get('bank') || '').trim(),
    from: params.get('from') || fyStart(),
    to: params.get('to') || todayIso(),
    view: (view === 'recon' || view === 'all' ? view : 'unrecon') as ListView,
    side: (side === 'receipt' || side === 'payment' ? side : 'all') as Side
  };
}

export const BankReconciliationPage: React.FC<Props> = ({ onBack, erpSession }) => {
  const opened = useMemo(() => readQuery(), []);
  const [bank] = useState(opened.bank);
  const [fromDate, setFromDate] = useState(opened.from);
  const [toDate, setToDate] = useState(opened.to);
  const [view, setView] = useState<ListView>(opened.view);
  const [side, setSide] = useState<Side>(opened.side);
  const [running, setRunning] = useState(false);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    if (!bank) return;
    setLoading(true);
    setError('');
    try {
      const result = await bankEntriesApi.reconciliation({ bankName: bank, fromDate, toDate });
      setStatement(result);
    } catch (err: any) {
      setStatement(null);
      setError(err.message || 'Could not open bank reconciliation.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [bank, fromDate, toDate]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (bank) params.set('bank', bank);
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    if (view !== 'unrecon') params.set('view', view);
    if (side !== 'all') params.set('side', side);
    replaceErpSearch(params);
  }, [bank, fromDate, toDate, view, side]);

  const shown = useMemo(() => {
    const rows = statement?.rows || [];
    return rows.filter(row => {
      if (view === 'unrecon' && row.reconDate) return false;
      if (view === 'recon' && !row.reconDate) return false;
      if (side === 'receipt' && !(row.receipt > 0)) return false;
      if (side === 'payment' && !(row.payment > 0)) return false;
      return true;
    });
  }, [statement, view, side]);

  const totals = useMemo(() => {
    const receipt = shown.reduce((sum, row) => sum + row.receipt, 0);
    const payment = shown.reduce((sum, row) => sum + row.payment, 0);
    return { receipt, payment, balance: receipt - payment };
  }, [shown]);

  const withBalance = useMemo(() => {
    let cursor = statement?.broughtForward || 0;
    return shown.map(row => {
      cursor += row.receipt - row.payment;
      return { ...row, balance: cursor };
    });
  }, [shown, statement]);

  const saveDate = async (row: ReconRow, reconDate: string) => {
    if (reconDate === (row.reconDate || '')) return;
    setSavingId(row.id);
    setError('');
    try {
      await bankEntriesApi.saveReconciliation(row.id, reconDate);
      setStatement(current => current ? {
        ...current,
        rows: current.rows.map(item => item.id === row.id ? { ...item, reconDate } : item)
      } : current);
    } catch (err: any) {
      setError(err.message || 'Could not save the statement date.');
    } finally {
      setSavingId('');
    }
  };

  const openEntry = (row: ReconRow) => {
    rememberErpReturn();
    window.location.href = row.editPath;
  };

  const backToLedger = () => {
    if (!bank) {
      onBack();
      return;
    }
    window.location.href = `/erp/ledger?party=${encodeURIComponent(bank)}`;
  };

  const unmatched = (statement?.rows || []).filter(row => !row.reconDate).length;
  const matched = (statement?.rows || []).filter(row => row.reconDate).length;

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu title="Bank Reconciliation" erpSession={erpSession} showSessionActions onBackToCatalogue={onBack} />
      <main className="mx-auto max-w-[1400px] px-4 py-5">
        <button type="button" onClick={backToLedger} className="mb-3 text-sm font-bold text-gray-600 hover:text-gray-900">
          ← Back to ledger
        </button>

        {!bank && (
          <p className="rounded-2xl bg-white p-6 text-sm font-semibold text-gray-600">
            Open a bank or NBFC account in the ledger, then choose Bank Reconciliation.
          </p>
        )}

        {bank && (
          <>
            <section className="rounded-2xl border border-indigo-100 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-indigo-500">
                    {statement?.companyName || 'Company'}
                  </p>
                  <h1 className="text-2xl font-black text-gray-900">{statement?.bankName || bank}</h1>
                  <p className="mt-1 text-sm font-semibold text-gray-500">
                    Type the day in Recon Dt. The month and year follow the To date. Enter opens the next voucher, Up the previous one.
                  </p>
                </div>
                <div className="rounded-2xl bg-indigo-50 px-4 py-3 text-right">
                  <p className="text-[10px] font-black uppercase text-indigo-700">Bank balance</p>
                  <p className="text-xl font-black text-indigo-950">{statement ? signed(statement.bookBalance) : '—'}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="text-xs font-bold text-gray-600">
                  From
                  <input type="date" className="mt-1 block rounded-lg border px-2.5 py-2 text-sm font-semibold" value={fromDate} onChange={event => setFromDate(event.target.value)} />
                </label>
                <label className="text-xs font-bold text-gray-600">
                  To
                  <input type="date" className="mt-1 block rounded-lg border px-2.5 py-2 text-sm font-semibold" value={toDate} onChange={event => setToDate(event.target.value)} />
                </label>
                <button type="button" onClick={() => void load()} className="inline-flex items-center gap-2 rounded-xl border bg-white px-3 py-2 text-xs font-black uppercase">
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>
            </section>

            {error && <p className="mt-3 rounded-xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{error}</p>}

            <div className="mt-3 flex flex-wrap gap-2">
              {([
                ['unrecon', `Unrecon. entries (${unmatched})`],
                ['recon', `Recon. entries (${matched})`],
                ['all', 'All entries']
              ] as Array<[ListView, string]>).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setView(key)}
                  className={`rounded-xl px-3 py-2 text-xs font-black uppercase ${view === key ? 'bg-indigo-700 text-white' : 'border bg-white text-gray-700'}`}
                >
                  {label}
                </button>
              ))}
              {([
                ['all', 'Receipts and payments'],
                ['receipt', 'Show receipts'],
                ['payment', 'Show payments']
              ] as Array<[Side, string]>).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSide(key)}
                  className={`rounded-xl px-3 py-2 text-xs font-black uppercase ${side === key ? 'bg-slate-800 text-white' : 'border bg-white text-gray-700'}`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setRunning(value => !value)}
                className={`rounded-xl px-3 py-2 text-xs font-black uppercase ${running ? 'bg-teal-700 text-white' : 'border bg-white text-gray-700'}`}
              >
                Running balance
              </button>
            </div>

            <div className="mt-3 overflow-x-auto rounded-2xl border bg-white shadow-sm">
              {loading && !statement ? (
                <Loader2 className="mx-auto my-16 h-7 w-7 animate-spin text-indigo-700" />
              ) : (
                <table className="min-w-[1100px] w-full text-sm">
                  <thead className="bg-indigo-50 text-[11px] font-black uppercase tracking-wide text-indigo-900">
                    <tr>
                      <th className="px-3 py-2 text-left">Date</th>
                      <th className="px-3 py-2 text-left">Drawee</th>
                      <th className="px-3 py-2 text-left">Chq/DD</th>
                      <th className="px-3 py-2 text-left">V.No.</th>
                      <th className="px-3 py-2 text-left">Reference A/C</th>
                      <th className="px-3 py-2 text-right">Receipt</th>
                      <th className="px-3 py-2 text-right">Payment</th>
                      <th className="px-3 py-2 text-right">Balance</th>
                      <th className="px-3 py-2 text-left">Recon Dt</th>
                      <th className="px-3 py-2 text-left">Chq Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t bg-slate-50 font-bold text-slate-700">
                      <td className="px-3 py-2" colSpan={5}>Bal. brought forward</td>
                      <td className="px-3 py-2 text-right">0.00</td>
                      <td className="px-3 py-2 text-right">0.00</td>
                      <td className="px-3 py-2 text-right">{running && statement ? signed(statement.broughtForward) : ''}</td>
                      <td colSpan={2} />
                    </tr>
                    {withBalance.map(row => (
                      <tr
                        key={row.id}
                        className="cursor-pointer border-t hover:bg-indigo-50/60"
                        onClick={() => openEntry(row)}
                      >
                        <td className="px-3 py-1.5 whitespace-nowrap">{showDate(row.date)}</td>
                        <td className="px-3 py-1.5">{row.drawee}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{row.chequeNumber}</td>
                        <td className="px-3 py-1.5">{row.voucherNumber}</td>
                        <td className="px-3 py-1.5 font-semibold">{row.referenceAccount}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{row.receipt ? money(row.receipt) : ''}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{row.payment ? money(row.payment) : ''}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{running ? signed(row.balance) : ''}</td>
                        <td className="px-2 py-1" onClick={event => event.stopPropagation()}>
                          <ReconDayCell
                            reconDate={row.reconDate}
                            tillDate={toDate}
                            disabled={savingId === row.id}
                            onSave={reconDate => { void saveDate(row, reconDate); }}
                            onInvalid={setError}
                          />
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{showDate(row.chequeDate)}</td>
                      </tr>
                    ))}
                    {!loading && !withBalance.length && (
                      <tr>
                        <td colSpan={10} className="px-3 py-10 text-center text-sm font-semibold text-gray-500">
                          {view === 'unrecon' ? 'Every voucher in this period is matched.' : 'No vouchers in this list.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>

            <div className="mt-3 grid gap-3 rounded-2xl border bg-white p-4 shadow-sm sm:grid-cols-3">
              <div>
                <p className="text-[10px] font-black uppercase text-gray-500">Transaction total · receipt</p>
                <p className="text-lg font-black tabular-nums">{money(totals.receipt)}</p>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase text-gray-500">Transaction total · payment</p>
                <p className="text-lg font-black tabular-nums">{money(totals.payment)}</p>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase text-gray-500">Balance of this list</p>
                <p className="text-lg font-black tabular-nums">{signed(totals.balance)}</p>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
