import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { adminApi, AdminUserRow } from '../services/api';

interface Props {
  pin: string;
  onClose: () => void;
}

function endsTone(row: AdminUserRow) {
  if (!row.endsOn) return 'text-gray-700';
  const days = (new Date(row.endsOn).getTime() - Date.now()) / (1000 * 60 * 60 * 24);
  if (days < 0 || row.access === 'Stopped') return 'text-red-700';
  if (days <= 15) return 'text-amber-700';
  return 'text-gray-900';
}

export const AdminDashboard: React.FC<Props> = ({ pin, onClose }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'designs' | 'ending'>('designs');
  const [summary, setSummary] = useState({ accounts: 0, designs: 0, designsThisMonth: 0, active: 0, endingSoon: 0 });
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [asOf, setAsOf] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    adminApi.users(pin)
      .then(result => {
        if (cancelled) return;
        setUsers(result.users);
        setSummary(result.summary);
        setAsOf(result.generatedOn);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err.message || 'Could not open the dashboard');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pin]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = users.filter(row => {
      if (!needle) return true;
      return [row.firmName, row.name, row.email].join(' ').toLowerCase().includes(needle);
    });
    return [...filtered].sort((left, right) => {
      if (sort === 'ending') {
        const leftTime = left.endsOn ? new Date(left.endsOn).getTime() : Number.MAX_SAFE_INTEGER;
        const rightTime = right.endsOn ? new Date(right.endsOn).getTime() : Number.MAX_SAFE_INTEGER;
        return leftTime - rightTime || right.designCount - left.designCount;
      }
      return right.designCount - left.designCount || left.firmName.localeCompare(right.firmName);
    });
  }, [users, query, sort]);

  return (
    <div className="fixed inset-0 z-[80] bg-[#F4F6FB] overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 py-5 pb-16">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-gray-900">Admin dashboard</h1>
            <p className="text-sm text-gray-500 mt-1">
              Accounts that have uploaded at least one design{asOf ? ` · ${asOf}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-white border border-gray-200 text-gray-600"
            aria-label="Close admin dashboard"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
          {[
            ['Accounts', summary.accounts],
            ['Designs', summary.designs],
            ['This month', summary.designsThisMonth],
            ['Ending in 15 days', summary.endingSoon]
          ].map(([label, value]) => (
            <div key={String(label)} className="bg-white rounded-2xl border border-gray-200 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
              <p className="text-2xl font-black text-gray-900 mt-1">{value}</p>
            </div>
          ))}
        </div>

        <div className="mt-4 flex flex-col sm:flex-row gap-2">
          <input
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Search firm, name or email"
            className="flex-1 px-4 py-3 bg-white border border-gray-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <div className="flex rounded-xl bg-white border border-gray-200 p-1">
            <button
              type="button"
              onClick={() => setSort('designs')}
              className={`px-3 py-2 text-sm font-semibold rounded-lg ${sort === 'designs' ? 'bg-indigo-600 text-white' : 'text-gray-600'}`}
            >
              Most designs
            </button>
            <button
              type="button"
              onClick={() => setSort('ending')}
              className={`px-3 py-2 text-sm font-semibold rounded-lg ${sort === 'ending' ? 'bg-indigo-600 text-white' : 'text-gray-600'}`}
            >
              Ending soon
            </button>
          </div>
        </div>

        {loading && <p className="mt-8 text-center text-gray-500">Loading accounts…</p>}
        {error && <p className="mt-8 text-center text-red-700">{error}</p>}

        {!loading && !error && (
          <div className="mt-4 space-y-3">
            {visible.length === 0 && (
              <p className="text-center text-gray-500 py-10">No account matches that search.</p>
            )}
            {visible.map(row => (
              <article key={row.id} className="bg-white rounded-2xl border border-gray-200 px-4 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-bold text-gray-900 truncate">{row.firmName || row.name || row.email}</h2>
                    <p className="text-sm text-gray-500 truncate">
                      {[row.name, row.email].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-2xl font-black text-indigo-700 leading-none">{row.designCount}</p>
                    <p className="text-xs text-gray-500 mt-1">designs</p>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
                  <div>
                    <dt className="text-gray-500">Subscription</dt>
                    <dd className="font-semibold text-gray-900">{row.access}{row.plan ? ` · ${row.plan}` : ''}</dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Ends</dt>
                    <dd className={`font-semibold ${endsTone(row)}`}>{row.endsLabel}</dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">This month</dt>
                    <dd className="font-semibold text-gray-900">{row.designsThisMonth}</dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Catalogues</dt>
                    <dd className="font-semibold text-gray-900">{row.catalogueCount}</dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Last upload</dt>
                    <dd className="font-semibold text-gray-900">{row.lastUploadOn || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Joined</dt>
                    <dd className="font-semibold text-gray-900">{row.joinedOn || '—'}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
