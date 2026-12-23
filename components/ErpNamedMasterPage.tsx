import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Printer, Search } from 'lucide-react';
import { erpMastersApi } from '../services/api';
import { ErpSession } from '../types';
import { openEnvelopePrint } from '../utils/stationeryPrint';
import { ErpPageBack } from './ErpPageBack';
import { ErpTopMenu } from './ErpTopMenu';

type Kind = 'haste' | 'transport' | 'labels' | 'opening-stock';

interface Props {
  kind: Kind;
  onBack: () => void;
  erpSession?: ErpSession | null;
}

type Field = { key: string; label: string; type?: string };

const CONFIG: Record<Kind, { title: string; nameKey: string; fields: Field[] }> = {
  haste: {
    title: 'Haste',
    nameKey: 'haste',
    fields: [
      { key: 'haste', label: 'Haste' },
      { key: 'brokerName', label: 'Broker' },
      { key: 'place', label: 'Place' },
      { key: 'transportName', label: 'Transport' },
      { key: 'address1', label: 'Address' },
      { key: 'mobile', label: 'Mobile' },
      { key: 'phone1', label: 'Phone' }
    ]
  },
  transport: {
    title: 'Transport',
    nameKey: 'transport',
    fields: [
      { key: 'transport', label: 'Transport' },
      { key: 'contact', label: 'Contact' },
      { key: 'mobile', label: 'Mobile' },
      { key: 'phone1', label: 'Phone' },
      { key: 'transporterId', label: 'Transporter ID' },
      { key: 'transportMode', label: 'Mode' }
    ]
  },
  labels: {
    title: 'Parcel Labels',
    nameKey: 'partyName',
    fields: [
      { key: 'partyName', label: 'Party' },
      { key: 'address', label: 'Address' },
      { key: 'city', label: 'City' },
      { key: 'phone', label: 'Phone' },
      { key: 'extra', label: 'Extra' },
      { key: 'line6', label: 'Line 6' }
    ]
  },
  'opening-stock': {
    title: 'Opening Stock',
    nameKey: 'itemName',
    fields: [
      { key: 'itemName', label: 'Item' },
      { key: 'stockType', label: 'Stock type' },
      { key: 'pcs', label: 'Pcs', type: 'number' },
      { key: 'mts', label: 'Metres', type: 'number' },
      { key: 'rate', label: 'Rate', type: 'number' },
      { key: 'asOfDate', label: 'Date', type: 'date' },
      { key: 'remarks', label: 'Remark' }
    ]
  }
};

const inputClass = 'w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-semibold';
const thClass = 'border border-indigo-200 bg-indigo-50 px-2 py-2 text-left text-[10px] font-black uppercase tracking-wide text-indigo-950';
const tdClass = 'border border-slate-200 px-2 py-1.5';

function blankOf(kind: Kind) {
  const row: Record<string, string> = {};
  for (const field of CONFIG[kind].fields) row[field.key] = field.key === 'stockType' ? 'FINISH' : '';
  if (kind === 'opening-stock') row.asOfDate = new Date().toISOString().slice(0, 10);
  return row;
}

function showValue(row: Record<string, unknown>, key: string) {
  const value = row[key];
  if (key === 'asOfDate' && value) return String(value).slice(0, 10);
  if (value == null) return '';
  return String(value);
}

export const ErpNamedMasterPage: React.FC<Props> = ({ kind, onBack, erpSession }) => {
  const config = CONFIG[kind];
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [editId, setEditId] = useState('');
  const [form, setForm] = useState<Record<string, string>>(blankOf(kind));

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const result = await erpMastersApi.list(kind);
      setRows(result.rows || []);
    } catch (err: any) {
      setError(err.message || 'Could not load the master.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [kind]);

  const shown = useMemo(() => {
    const text = q.trim().toLowerCase();
    if (!text) return rows;
    return rows.filter(row => config.fields.some(field => showValue(row, field.key).toLowerCase().includes(text)));
  }, [rows, q, config.fields]);

  const openRow = (row: Record<string, unknown>) => {
    setEditId(String(row.id || ''));
    const next = blankOf(kind);
    for (const field of config.fields) next[field.key] = showValue(row, field.key);
    setForm(next);
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const body: Record<string, string | number> = { ...form };
      if (kind === 'opening-stock') {
        body.pcs = Number(form.pcs) || 0;
        body.mts = Number(form.mts) || 0;
        body.rate = Number(form.rate) || 0;
      }
      if (editId) await erpMastersApi.update(kind, editId, body);
      else await erpMastersApi.create(kind, body);
      setEditId('');
      setForm(blankOf(kind));
      await load();
    } catch (err: any) {
      setError(err.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editId) return;
    setSaving(true);
    setError('');
    try {
      await erpMastersApi.remove(kind, editId);
      setEditId('');
      setForm(blankOf(kind));
      await load();
    } catch (err: any) {
      setError(err.message || 'Could not delete.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7FB]">
      <ErpTopMenu title={config.title} erpSession={erpSession} showSessionActions onBackToCatalogue={onBack} />
      <main className="mx-auto max-w-[1100px] px-4 py-6">
        <ErpPageBack onBack={onBack} />
        <h1 className="mt-2 text-xl font-black text-slate-900">{config.title}</h1>
        {erpSession?.companyName ? <p className="mb-3 text-xs font-semibold text-slate-500">{erpSession.companyName}</p> : null}

        <div className="mb-4 grid gap-3 rounded-2xl bg-white p-4 shadow-sm md:grid-cols-3">
          {config.fields.map(field => (
            <label key={field.key}>
              <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-gray-500">{field.label}</span>
              <input
                className={inputClass}
                type={field.type || 'text'}
                value={form[field.key] || ''}
                onChange={event => setForm(prev => ({ ...prev, [field.key]: event.target.value }))}
              />
            </label>
          ))}
          <div className="flex flex-wrap items-end gap-2 md:col-span-3">
            <button type="button" className="inline-flex items-center gap-1 rounded-xl bg-indigo-700 px-4 py-2 text-sm font-black text-white" onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              {editId ? 'Save' : 'Add'}
            </button>
            {editId ? (
              <button type="button" className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-black" onClick={() => { setEditId(''); setForm(blankOf(kind)); }}>
                New
              </button>
            ) : null}
            {editId ? (
              <button type="button" className="rounded-xl border border-rose-200 px-4 py-2 text-sm font-black text-rose-700" onClick={() => void remove()}>
                Delete
              </button>
            ) : null}
            {kind === 'labels' && form.partyName ? (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-4 py-2 text-sm font-black"
                onClick={() => openEnvelopePrint({ name: form.partyName, address1: form.address, city: form.city, phone: form.phone })}
              >
                <Printer className="h-4 w-4" /> Print label
              </button>
            ) : null}
          </div>
        </div>

        <div className="mb-3 flex items-center gap-2 rounded-xl bg-white px-3 py-2 shadow-sm">
          <Search className="h-4 w-4 text-slate-400" />
          <input className="w-full text-sm font-semibold outline-none" placeholder="Search" value={q} onChange={event => setQ(event.target.value)} />
        </div>

        {error ? <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p> : null}
        {loading ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading</div>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr>{config.fields.map(field => <th key={field.key} className={thClass}>{field.label}</th>)}</tr>
              </thead>
              <tbody>
                {shown.map(row => (
                  <tr key={String(row.id)} className="cursor-pointer hover:bg-indigo-50" onClick={() => openRow(row)}>
                    {config.fields.map(field => <td key={field.key} className={tdClass}>{showValue(row, field.key)}</td>)}
                  </tr>
                ))}
                {!shown.length ? <tr><td className={tdClass} colSpan={config.fields.length}>No rows.</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
};
