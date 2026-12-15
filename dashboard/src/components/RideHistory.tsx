import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { DataTable } from './DataTable';
import { Card, ErrorBlock, LoadingBlock } from './ui';
import { fetchRideHistory, type RideHistoryRow } from '@/lib/api';
import { titleize } from '@/lib/format';

type Period = 'all' | 'day' | 'month' | 'year';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dateTime = (value: string | null) => value ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';

function bounds(period: Period, date: string): [string | null, string | null] {
  if (period === 'all') return [null, null];
  const [year, month, day] = date.split('-').map(Number);
  const start = period === 'year' ? `${year}-01-01` : period === 'month' ? `${year}-${String(month).padStart(2, '0')}-01` : date;
  const next = period === 'year' ? new Date(Date.UTC(year + 1, 0, 1)) : period === 'month' ? new Date(Date.UTC(year, month, 1)) : new Date(Date.UTC(year, month - 1, day + 1));
  return [new Date(`${start}T00:00:00+05:30`).toISOString(), new Date(`${next.toISOString().slice(0, 10)}T00:00:00+05:30`).toISOString()];
}

function statusLabel(ride: RideHistoryRow) {
  const issue = ride.issues.length > 0;
  if (ride.status === 'completed') return issue ? 'Completed · Issue raised' : 'Completed';
  if (ride.status === 'cancelled') {
    const actor = ride.cancellation_actor ? ` by ${titleize(ride.cancellation_actor)}` : '';
    return `Cancelled${actor}${issue ? ' · Issue raised' : ''}`;
  }
  return `${titleize(ride.status)}${issue ? ' · Issue raised' : ''}`;
}

export function RideHistory() {
  const [period, setPeriod] = useState<Period>('all');
  const [date, setDate] = useState(today);
  const [page, setPage] = useState(0);
  const [start, end] = bounds(period, date);
  const history = useQuery({ queryKey: ['ride-history', start, end, page], queryFn: () => fetchRideHistory(start, end, page) });
  const change = (next: Period) => { setPeriod(next); setPage(0); };
  return <Card className="mt-6">
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 p-4">
      <div><h2 className="text-sm font-semibold text-slate-700">Ride history</h2><p className="mt-1 text-xs text-slate-500">Filtered by requested date · India time · 25 rides per page</p></div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-600">Period<select value={period} onChange={(e) => change(e.target.value as Period)} className="mt-1 block rounded border border-slate-300 bg-white p-2 text-sm"><option value="all">All time</option><option value="day">Day</option><option value="month">Month</option><option value="year">Year</option></select></label>
        {period !== 'all' && <label className="text-xs text-slate-600">Choose date<input type="date" value={date} onChange={(e) => { if (e.target.value) { setDate(e.target.value); setPage(0); } }} className="mt-1 block rounded border border-slate-300 p-2 text-sm" /></label>}
      </div>
    </div>
    {history.isLoading ? <LoadingBlock /> : history.error ? <ErrorBlock error={history.error} /> : <DataTable<RideHistoryRow> data={history.data?.rides ?? []} emptyMessage="No rides in this period." columns={[
      { header: 'Customer', accessorFn: (r) => r.customer_name ?? r.customer_id.slice(0, 8) },
      { header: 'Captain', accessorFn: (r) => r.captain_name ?? (r.captain_id ? r.captain_id.slice(0, 8) : '—') },
      { header: 'Ride type', accessorFn: (r) => titleize(r.ride_type) },
      { header: 'Route', accessorFn: (r) => `${r.pickup_address} → ${r.drop_address}` },
      { header: 'Requested', accessorFn: (r) => dateTime(r.requested_at) },
      { header: 'Completed', accessorFn: (r) => dateTime(r.completed_at) },
      { header: 'Status', accessorFn: statusLabel },
      { header: 'Issue', accessorFn: (r) => r.issues.map((i) => `${i.source}: ${i.reason} (${i.status})${i.note ? ` — ${i.note}` : ''}`).join('; ') || '—', cell: ({ row }) => row.original.issues.length ? <div className="min-w-48 space-y-1">{row.original.issues.map((i, n) => <div key={n}>{i.source}: {titleize(i.reason)} ({titleize(i.status)}){i.note ? ` — ${i.note}` : ''}</div>)}<Link className="text-indigo-600 underline" to="/payments">View issues</Link></div> : '—' },
    ]} />}
    <div className="flex items-center justify-end gap-3 border-t border-slate-100 p-4 text-sm"><button disabled={page === 0 || history.isFetching} onClick={() => setPage(page - 1)} className="rounded border px-3 py-1 disabled:opacity-40">Previous</button><span>Page {page + 1}</span><button disabled={!history.data?.hasMore || history.isFetching} onClick={() => setPage(page + 1)} className="rounded border px-3 py-1 disabled:opacity-40">Next</button></div>
  </Card>;
}
