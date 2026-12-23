import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { purchaseGoods194qApi } from '../services/api';
import { ErpSession } from '../types';
import { ErpPageBack } from './ErpPageBack';
import { ErpTopMenu } from './ErpTopMenu';

interface Props {
  onBack: () => void;
  erpSession?: ErpSession | null;
}

interface Row {
  supplierId: string | null;
  partyName: string;
  pan: string;
  purchaseEarlier: number;
  purchasePeriod: number;
  totalPurchase: number;
  tdsApplicable: number;
  tdsPercent: number;
  tdsAmount: number;
}

const inputClass = 'rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-semibold';
const thClass = 'border border-emerald-200 bg-emerald-50 px-2 py-2 text-center text-[10px] font-black uppercase tracking-wide text-emerald-950';
const tdClass = 'border border-slate-200 px-2 py-1.5';
const money = (value: number) => Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupee = (value: number) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });

function currentMonth() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit'
  }).format(now);
  return parts.slice(0, 7);
}

function shortDate(isoDay: string) {
  const [year, month, day] = isoDay.split('-');
  if (!year || !month || !day) return isoDay;
  return `${day}/${month}/${year.slice(2)}`;
}

function monthEnds(month: string) {
  const [yearText, monthText] = month.split('-');
  const year = Number(yearText);
  const mon = Number(monthText);
  if (!year || !mon) return { from: '', to: '' };
  const last = new Date(year, mon, 0).getDate();
  return {
    from: shortDate(`${yearText}-${monthText}-01`),
    to: shortDate(`${yearText}-${monthText}-${String(last).padStart(2, '0')}`)
  };
}

export const PurchaseGoods194qPage: React.FC<Props> = ({ onBack, erpSession }) => {
  const [month, setMonth] = useState(currentMonth());
  const [ask, setAsk] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [all, setAll] = useState<boolean | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [totals, setTotals] = useState<Row | null>(null);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState('');
  const span = monthEnds(month);

  const show = async (includeAll: boolean) => {
    setAsk(false);
    setAll(includeAll);
    setLoading(true);
    setError('');
    try {
      const report = await purchaseGoods194qApi.get(month, includeAll);
      setRows(report.rows || []);
      setTotals(report.totals ? { supplierId: null, partyName: '', pan: '', tdsPercent: report.tdsPercent, ...report.totals } : null);
    } catch (err: any) {
      setRows([]);
      setTotals(null);
      setError(err.message || 'Could not load the purchase goods summary.');
    } finally {
      setLoading(false);
    }
  };

  const generate = async () => {
    if (all === null) return;
    setGenerating(true);
    setError('');
    setNotice('');
    try {
      const result = await purchaseGoods194qApi.generate(month, all);
      const created = result.createdCount || 0;
      const skipped = result.skippedCount || 0;
      setNotice(created
        ? `${created} debit note${created === 1 ? '' : 's'} written.${skipped ? ` ${skipped} already had a note this month.` : ''}`
        : (skipped ? `${skipped} supplier${skipped === 1 ? '' : 's'} already had a debit note this month.` : 'No TDS to write for this month.'));
    } catch (err: any) {
      setError(err.message || 'Could not write the debit notes.');
    } finally {
      setGenerating(false);
    }
  };

  const openParty = (row: Row) => {
    const params = new URLSearchParams();
    params.set('party', row.partyName);
    params.set('type', 'supplier');
    window.location.href = `/erp/ledger?${params.toString()}`;
  };

  return (
    <div className="min-h-screen bg-slate-100">
      <ErpTopMenu />
      <div className="mx-auto max-w-6xl px-4 py-4">
        <ErpPageBack onBack={onBack} />
        <h1 className="mt-2 text-xl font-black text-slate-900">Purchase Goods Summary (194Q)</h1>
        {erpSession?.companyName ? (
          <p className="mb-3 text-xs font-semibold text-slate-500">{erpSession.companyName}</p>
        ) : null}
        <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 shadow-sm">
          <label>
            <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500">Month</span>
            <input
              className={inputClass}
              type="month"
              value={month}
              onChange={event => {
                setMonth(event.target.value);
                setRows([]);
                setTotals(null);
                setAll(null);
              }}
            />
          </label>
          <button
            type="button"
            className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-black text-white"
            onClick={() => setAsk(true)}
          >
            Show
          </button>
          <button
            type="button"
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-black text-slate-700"
            onClick={() => { window.location.href = '/erp/notes/tds'; }}
          >
            Debit / Credit Note (TDS)
          </button>
          {all !== null ? (
            <button
              type="button"
              className="rounded-xl bg-indigo-700 px-4 py-2 text-sm font-black text-white disabled:opacity-60"
              disabled={generating || loading}
              onClick={() => void generate()}
            >
              {generating ? 'Writing notes…' : 'Generate debit notes'}
            </button>
          ) : null}
        </div>

        {error ? <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p> : null}
        {notice ? <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">{notice}</p> : null}
        {loading ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading suppliers
          </div>
        ) : null}

        {all !== null && !loading ? (
          <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
            <p className="px-3 py-2 text-xs font-semibold text-slate-500">
              {all
                ? `All creditors with goods purchases from ${span.from} to ${span.to}`
                : `Creditors whose goods purchases have crossed ₹50,00,000, from ${span.from} to ${span.to}`}
            </p>
            <table className="w-full min-w-[880px] text-sm">
              <thead>
                <tr>
                  <th className={thClass}>A/C Name</th>
                  <th className={thClass}>PAN No</th>
                  <th className={thClass}>Purchase of earlier</th>
                  <th className={thClass}>Purchase in period</th>
                  <th className={thClass}>Total purchase</th>
                  <th className={thClass}>TDS applicable</th>
                  <th className={thClass}>TDS %</th>
                  <th className={thClass}>TDS amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.supplierId || row.partyName} className="cursor-pointer hover:bg-emerald-50" onClick={() => openParty(row)}>
                    <td className={`${tdClass} font-semibold`}>{row.partyName}</td>
                    <td className={tdClass}>{row.pan || ''}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{money(row.purchaseEarlier)}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{money(row.purchasePeriod)}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{money(row.totalPurchase)}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{rupee(row.tdsApplicable)}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{row.tdsPercent.toFixed(3)}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{rupee(row.tdsAmount)}</td>
                  </tr>
                ))}
                {!rows.length ? (
                  <tr><td className={tdClass} colSpan={8}>No supplier in this list.</td></tr>
                ) : null}
                {totals ? (
                  <tr className="bg-slate-50 font-black">
                    <td className={tdClass}>Total</td>
                    <td className={tdClass} />
                    <td className={`${tdClass} text-right tabular-nums`}>{money(totals.purchaseEarlier)}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{money(totals.purchasePeriod)}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{money(totals.totalPurchase)}</td>
                    <td className={`${tdClass} text-right tabular-nums`}>{rupee(totals.tdsApplicable)}</td>
                    <td className={tdClass} />
                    <td className={`${tdClass} text-right tabular-nums`}>{rupee(totals.tdsAmount)}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {ask ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <p className="text-sm font-semibold text-slate-800">
              Do you want the list of all creditors with goods purchases from {span.from} to {span.to}?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-black" onClick={() => { void show(false); }}>
                No
              </button>
              <button type="button" className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-black text-white" onClick={() => { void show(true); }}>
                Yes
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
