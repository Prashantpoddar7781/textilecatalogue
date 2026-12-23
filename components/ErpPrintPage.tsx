import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import QRCode from 'qrcode';
import { ErpSession } from '../types';
import { printApi } from '../services/api';
import { ErpTopMenu } from './ErpTopMenu';
import { openPrintPages, saleBillPrintParts, SaleBillPrintInput } from '../utils/stationeryPrint';
import { PrintDocument, VOUCHER_PRINT_CSS, voucherPrintHtml } from '../utils/empireVoucherPrint';

interface Props {
  erpSession?: ErpSession | null;
  onBack: () => void;
}

interface SeriesOption {
  series: string;
  seriesCode: string;
  billingForm: string | null;
  kind: string;
  title: string;
}

interface RangeRow {
  id: string;
  printedNo: string;
  date: string;
  partyName: string;
  amount: number;
  editPath: string;
}

function money(value: number) {
  return Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shortDate(value?: string) {
  if (!value) return '';
  const ymd = String(value).slice(0, 10);
  const [year, month, day] = ymd.split('-');
  return day && month && year ? `${day}/${month}/${year}` : '';
}

export const ErpPrintPage: React.FC<Props> = ({ erpSession, onBack }) => {
  const [seriesList, setSeriesList] = useState<SeriesOption[]>([]);
  const [series, setSeries] = useState('FINISH SALES');
  const [fromNo, setFromNo] = useState('');
  const [toNo, setToNo] = useState('');
  const [rows, setRows] = useState<RangeRow[]>([]);
  const [missing, setMissing] = useState<number[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const seriesRef = useRef<HTMLSelectElement>(null);

  const year = erpSession?.accountingYear || '';
  const selected = useMemo(() => rows.filter(row => checked[row.id]), [rows, checked]);
  const current = seriesList.find(row => row.series === series);

  useEffect(() => {
    printApi.series().then(result => {
      const list = result.series || [];
      setSeriesList(list);
      if (list.length && !list.some(row => row.series === series)) setSeries(list[0].series);
    }).catch(err => setError(err.message || 'Could not load the print series.'));
  }, []);

  const loadRange = async () => {
    if (!series) {
      setError('Choose a series.');
      return;
    }
    if (!fromNo.trim()) {
      setError('Type the serial number. Example: 1 to 10.');
      fromRef.current?.focus();
      return;
    }
    setLoading(true);
    setError('');
    setHint('');
    try {
      const result = await printApi.range({
        series,
        from: fromNo.trim(),
        to: (toNo.trim() || fromNo.trim()),
        year
      });
      setRows(result.rows || []);
      setMissing(result.missing || []);
      setChecked(Object.fromEntries((result.rows || []).map(row => [row.id, true])));
      if (!(result.rows || []).length) setHint(`No ${series} voucher from ${result.from} to ${result.to}.`);
      else setHint(`${result.rows.length} voucher${result.rows.length === 1 ? '' : 's'} ready to print.`);
    } catch (err: any) {
      setRows([]);
      setMissing([]);
      setError(err.message || 'Could not load that serial range.');
    } finally {
      setLoading(false);
    }
  };

  const printSelected = async () => {
    const ids = (selected.length ? selected : rows).map(row => row.id);
    if (!ids.length) {
      setError('Show the serial range, then print.');
      return;
    }
    setPrinting(true);
    setError('');
    try {
      const result = await printApi.documents({
        series,
        from: fromNo.trim(),
        to: (toNo.trim() || fromNo.trim()),
        year,
        ids
      });
      const documents = result.documents || [];
      if (!documents.length) {
        setError('Nothing in that range to print.');
        return;
      }
      const taxInvoice = documents.every(doc => doc.kind === 'tax-invoice' && doc.saleBill);
      const pages: string[] = [];
      let pageCss = VOUCHER_PRINT_CSS;
      for (const doc of documents) {
        if (doc.kind === 'tax-invoice' && doc.saleBill) {
          const qrDataUrl = doc.signedQr
            ? await QRCode.toDataURL(doc.signedQr, { margin: 0, width: 160 }).catch(() => '')
            : '';
          const built = saleBillPrintParts({ ...(doc.saleBill as SaleBillPrintInput), qrDataUrl });
          pages.push(built.html);
          pageCss = built.pageCss;
        } else {
          pages.push(voucherPrintHtml(doc as PrintDocument));
        }
      }
      const opened = openPrintPages(
        `${series} ${fromNo}${toNo && toNo !== fromNo ? `-${toNo}` : ''}`,
        pages,
        pageCss
      );
      if (!opened) setError('Allow pop-ups, then print again.');
    } catch (err: any) {
      setError(err.message || 'Could not print that range.');
    } finally {
      setPrinting(false);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'F9') {
        event.preventDefault();
        printSelected();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onEnter = (event: React.KeyboardEvent, next?: () => void) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    next?.();
  };

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu title="Bills / Vouchers Printing" erpSession={erpSession} onBackToCatalogue={onBack} />
      <main className="mx-auto max-w-6xl px-4 py-6">
        <section className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm">
          <p className="text-xs font-black uppercase tracking-[0.2em] text-indigo-600">Printing</p>
          <h2 className="mt-1 text-2xl font-black text-gray-900">Print any bill or voucher</h2>
          <p className="mt-1 text-sm text-gray-600">
            Choose the series and the serial numbers. Finish Sales 1 to 10 prints those ten bills in the Empire format.
          </p>

          <div className="mt-5 grid gap-3 md:grid-cols-4">
            <label className="block text-xs font-bold text-gray-600">
              Series
              <select
                ref={seriesRef}
                value={series}
                onChange={event => { setSeries(event.target.value); setRows([]); setMissing([]); }}
                onKeyDown={event => onEnter(event, () => fromRef.current?.focus())}
                className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-900"
              >
                {seriesList.map(row => (
                  <option key={row.series} value={row.series}>{row.series} ({row.seriesCode})</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-gray-600">
              From serial
              <input
                ref={fromRef}
                value={fromNo}
                onChange={event => setFromNo(event.target.value)}
                onKeyDown={event => onEnter(event, () => toRef.current?.focus())}
                onFocus={event => event.target.select()}
                className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-semibold"
                placeholder="1"
              />
            </label>
            <label className="block text-xs font-bold text-gray-600">
              To serial
              <input
                ref={toRef}
                value={toNo}
                onChange={event => setToNo(event.target.value)}
                onKeyDown={event => onEnter(event, () => loadRange())}
                onFocus={event => event.target.select()}
                className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-semibold"
                placeholder="10"
              />
            </label>
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={loadRange}
                className="rounded-xl bg-gray-900 px-4 py-2 text-sm font-black text-white"
              >
                Show
              </button>
              <button
                type="button"
                onClick={printSelected}
                disabled={printing}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-black text-white disabled:opacity-60"
              >
                {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
                Print
              </button>
            </div>
          </div>

          {current && (
            <p className="mt-3 text-xs font-semibold text-gray-500">
              {current.title}
              {current.billingForm ? ` · Empire form ${current.billingForm}` : ' · voucher print'}
              {year ? ` · ${year}` : ''}
            </p>
          )}
          {error && <p className="mt-3 text-sm font-bold text-rose-600">{error}</p>}
          {hint && !error && <p className="mt-3 text-sm font-semibold text-gray-600">{hint}</p>}
          {missing.length > 0 && (
            <p className="mt-1 text-xs font-semibold text-amber-700">Not saved: {missing.join(', ')}</p>
          )}
        </section>

        <section className="mt-4 overflow-hidden rounded-3xl border border-gray-100 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs font-black uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3">Print</th>
                <th className="px-4 py-3">Serial</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Party</th>
                <th className="px-4 py-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">Loading…</td></tr>
              )}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-400">Type a series and serial range, then Show.</td></tr>
              )}
              {!loading && rows.map(row => (
                <tr
                  key={row.id}
                  className="cursor-pointer border-t border-gray-100 hover:bg-indigo-50"
                  onClick={() => { if (row.editPath) window.location.href = row.editPath; }}
                >
                  <td className="px-4 py-2" onClick={event => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={Boolean(checked[row.id])}
                      onChange={event => setChecked(prev => ({ ...prev, [row.id]: event.target.checked }))}
                    />
                  </td>
                  <td className="px-4 py-2 font-bold text-gray-900">{row.printedNo}</td>
                  <td className="px-4 py-2">{shortDate(row.date)}</td>
                  <td className="px-4 py-2">{row.partyName}</td>
                  <td className="px-4 py-2 text-right font-semibold">{money(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </div>
  );
};
