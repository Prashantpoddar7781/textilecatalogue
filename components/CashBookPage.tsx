import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { cashBookApi } from '../services/api';
import { ErpSession } from '../types';
import { rememberErpReturn } from '../utils/erpBack';
import { ErpPageBack } from './ErpPageBack';
import { ErpTopMenu } from './ErpTopMenu';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

type Row = {
  id: string;
  date: string;
  voucherNumber: string;
  particulars: string;
  remarks: string;
  receipt: number;
  payment: number;
  runningBalance: number;
  balanceType: string;
  editPath: string;
};

const money = (value: number) => Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatDate = (value?: string | null) => (value ? new Date(value).toLocaleDateString('en-IN') : '-');
const inputClass = 'rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-semibold';
const thClass = 'border border-emerald-200 bg-emerald-50 px-2 py-2 text-center text-[10px] font-black uppercase tracking-wide text-emerald-950';
const tdClass = 'border border-slate-200 px-2 py-1.5';

function fyStart() {
  const now = new Date();
  const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}-04-01`;
}

function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

export const CashBookPage: React.FC<Props> = ({ onBack, erpSession }) => {
  const [fromDate, setFromDate] = useState(fyStart());
  const [toDate, setToDate] = useState(today());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [opening, setOpening] = useState({ amount: 0, type: 'DR' });
  const [closing, setClosing] = useState({ amount: 0, type: 'DR' });
  const [receipts, setReceipts] = useState(0);
  const [payments, setPayments] = useState(0);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const report = await cashBookApi.get(fromDate, toDate);
      setRows(report.rows || []);
      setOpening({ amount: report.openingBalance || 0, type: report.openingBalanceType || 'DR' });
      setClosing({ amount: report.closingBalance || 0, type: report.closingBalanceType || 'DR' });
      setReceipts(report.receipts || 0);
      setPayments(report.payments || 0);
    } catch (err: any) {
      setRows([]);
      setError(err.message || 'Could not load the cash book.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  return (
    <div className="min-h-screen bg-slate-100">
      <ErpTopMenu title="Cash Book" erpSession={erpSession} showSessionActions onBackToCatalogue={onBack} />
      <div className="mx-auto max-w-6xl px-4 py-4">
        <ErpPageBack onBack={onBack} />
        <h1 className="mt-2 text-xl font-black text-slate-900">Cash Book</h1>
        {erpSession?.companyName ? <p className="mb-3 text-xs font-semibold text-slate-500">{erpSession.companyName}</p> : null}
        <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 shadow-sm">
          <label>
            <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500">From</span>
            <input className={inputClass} type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} />
          </label>
          <label>
            <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500">To</span>
            <input className={inputClass} type="date" value={toDate} onChange={event => setToDate(event.target.value)} />
          </label>
          <button type="button" className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-black text-white" onClick={() => void load()}>
            Show
          </button>
        </div>
        {error ? <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p> : null}
        {loading ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading cash book</div>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
            <p className="px-3 py-2 text-xs font-semibold text-slate-500">
              CASH A/C · opening {money(opening.amount)} {opening.type} · receipts {money(receipts)} · payments {money(payments)} · closing {money(closing.amount)} {closing.type}
            </p>
            <table className="w-full min-w-[880px] text-sm">
              <thead>
                <tr>
                  <th className={thClass}>Date</th>
                  <th className={thClass}>Voucher</th>
                  <th className={thClass}>Particulars</th>
                  <th className={thClass}>Receipt</th>
                  <th className={thClass}>Payment</th>
                  <th className={thClass}>Balance</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr
                    key={row.id}
                    className={row.editPath ? 'cursor-pointer hover:bg-emerald-50' : ''}
                    onClick={() => {
                      if (!row.editPath) return;
                      rememberErpReturn();
                      window.location.href = row.editPath;
                    }}
                  >
                    <td className={tdClass}>{formatDate(row.date)}</td>
                    <td className={`${tdClass} font-bold`}>{row.voucherNumber || '-'}</td>
                    <td className={tdClass}>{row.particulars || row.remarks || '-'}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{row.receipt ? money(row.receipt) : ''}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{row.payment ? money(row.payment) : ''}</td>
                    <td className={`${tdClass} text-right tabular-nums font-black`}>{money(row.runningBalance)} {row.balanceType}</td>
                  </tr>
                ))}
                {!rows.length ? <tr><td className={tdClass} colSpan={6}>No cash voucher in this period.</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
