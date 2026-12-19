import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge, Card, EmptyState, ErrorBlock, LoadingBlock, PageHeader, SearchInput, StatCard } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { formatDateTime } from '@/lib/format';

type ReferralRow = {
  referrer_id: string; referrer_name: string | null; referrer_phone: string | null; referral_code: string;
  code_created_at: string; code_disabled_at: string | null;
  referred_id: string | null; referred_name: string | null; referred_phone: string | null; referral_created_at: string | null;
  application_status: string | null; application_reviewed_at: string | null;
  eligible_rides: number; review_rides: number; excluded_rides: number; review_reasons: string[];
  bonus_status: string | null; bonus_amount_paise: number | null; bonus_created_at: string | null;
};
type CaptainGroup = { owner: ReferralRow; referrals: ReferralRow[] };

async function fetchReferrals(): Promise<ReferralRow[]> {
  if (!supabase) throw new Error('Dashboard connection is unavailable.');
  const { data, error } = await supabase.rpc('operator_captain_referral_monitor');
  if (error) throw new Error(error.message);
  return (data ?? []) as ReferralRow[];
}

function label(value: string | null) { return value ? value.replace(/_/g, ' ') : '—'; }
function bonusText(status: string | null) {
  if (!status) return 'Not yet credited';
  if (status === 'approved') return 'Available in wallet';
  if (status === 'pending') return 'On hold';
  if (status === 'requested') return 'Cash-out requested';
  if (status === 'paid') return 'Paid';
  return label(status);
}

export function CaptainReferralsPage() {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const report = useQuery({ queryKey: ['captain-referrals'], queryFn: fetchReferrals, refetchInterval: 30000 });
  const groups = useMemo(() => {
    const byCaptain = new Map<string, CaptainGroup>();
    for (const row of report.data ?? []) {
      let group = byCaptain.get(row.referrer_id);
      if (!group) { group = { owner: row, referrals: [] }; byCaptain.set(row.referrer_id, group); }
      if (row.referred_id) group.referrals.push(row);
    }
    return [...byCaptain.values()];
  }, [report.data]);
  const term = search.trim().toLowerCase();
  const filtered = groups.filter(({ owner, referrals }) => !term || [owner.referrer_name, owner.referrer_phone, owner.referral_code, ...referrals.flatMap((row) => [row.referred_name, row.referred_phone])].some((value) => value?.toLowerCase().includes(term)));
  const referrals = (report.data ?? []).filter((row) => row.referred_id);
  return <div className="space-y-6">
    <PageHeader title="Captain referrals" subtitle="Track Captain codes, referred signups, ride reviews and referral bonuses." actions={<button type="button" onClick={() => void report.refetch()} disabled={report.isFetching} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">{report.isFetching ? 'Refreshing…' : 'Refresh'}</button>} />
    {report.isLoading ? <LoadingBlock label="Loading referrals…" /> : report.error ? <ErrorBlock error={report.error} /> : <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><StatCard label="Captain codes" value={groups.length} /><StatCard label="Referred signups" value={referrals.length} /><StatCard label="Signups with rides in review" value={referrals.filter((r) => Number(r.review_rides) > 0).length} tone="warn" /><StatCard label="Bonuses credited" value={referrals.filter((r) => ['approved', 'requested', 'paid'].includes(r.bonus_status ?? '')).length} tone="good" /></div>
      <div className="flex flex-wrap items-center justify-between gap-3"><SearchInput value={search} onChange={setSearch} placeholder="Search name, phone, or code" /><span className="text-sm text-slate-500">{filtered.length} of {groups.length} Captains</span></div>
      <Card>{filtered.length === 0 ? <EmptyState message={groups.length ? 'No Captains match your search.' : 'No referral codes found.'} /> : <div className="divide-y divide-slate-200">{filtered.map(({ owner, referrals: signups }) => {
        const open = !!expanded[owner.referrer_id] || !!term;
        return <div key={owner.referrer_id}>
          <button type="button" aria-expanded={open} onClick={() => setExpanded((previous) => ({ ...previous, [owner.referrer_id]: !open }))} className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left hover:bg-slate-50">
            <span className="min-w-0"><span className="block font-semibold text-slate-900">{owner.referrer_name || 'Deleted or unnamed Captain'}</span><span className="text-xs text-slate-500">{owner.referrer_phone || 'No phone available'}</span></span>
            <span className="flex flex-wrap items-center gap-3"><span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-sm font-semibold tracking-wider text-slate-800">{owner.referral_code}</span><Badge tone={owner.code_disabled_at ? 'slate' : 'green'}>{owner.code_disabled_at ? 'Disabled' : 'Active'}</Badge><span className="text-sm text-slate-500">{signups.length} {signups.length === 1 ? 'signup' : 'signups'}</span><span aria-hidden="true" className="text-slate-500">{open ? '▴' : '▾'}</span></span>
          </button>
          {open && <div className="bg-slate-50 px-4 pb-4 pt-2"><p className="mb-3 text-xs text-slate-500">Code issued {formatDateTime(owner.code_created_at)}{owner.code_disabled_at ? ` · Disabled ${formatDateTime(owner.code_disabled_at)}` : ''}</p>
            {signups.length === 0 ? <p className="rounded-lg border border-dashed border-slate-200 bg-white p-4 text-sm text-slate-500">No referred signups yet.</p> : <div className="space-y-3">{signups.map((row) => <div key={row.referred_id} className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><Link to={`/captains/${row.referred_id}`} className="font-semibold text-indigo-700 hover:underline">{row.referred_name || 'Deleted or unnamed Captain'}</Link><p className="mt-1 text-xs text-slate-500">{row.referred_phone || 'No phone available'}{row.referral_created_at ? ` · Code entered ${formatDateTime(row.referral_created_at)}` : ''}</p></div><Badge tone={row.application_status === 'approved' ? 'green' : row.application_status === 'rejected' ? 'red' : 'amber'}>Profile: {label(row.application_status)}</Badge></div>
              <div className="mt-4 grid gap-4 sm:grid-cols-3"><div><p className="text-xs font-medium uppercase tracking-wide text-slate-500">Eligible rides</p><p className="mt-1 font-semibold text-slate-900">{Math.min(Number(row.eligible_rides), 3)} / 3</p><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(Number(row.eligible_rides), 3) / 3 * 100}%` }} /></div></div><div><p className="text-xs font-medium uppercase tracking-wide text-slate-500">Ride review</p><p className="mt-1 text-sm text-slate-800">{Number(row.review_rides)} awaiting review · {Number(row.excluded_rides)} excluded</p>{row.review_reasons?.length > 0 && <p className="mt-1 text-xs text-amber-700">{row.review_reasons.join(' · ')}</p>}</div><div><p className="text-xs font-medium uppercase tracking-wide text-slate-500">Referral bonus</p><p className="mt-1 text-sm font-semibold text-slate-800">{bonusText(row.bonus_status)}{row.bonus_amount_paise != null ? ` · ₹${row.bonus_amount_paise / 100}` : ''}</p>{row.bonus_created_at && <p className="mt-1 text-xs text-slate-500">Created {formatDateTime(row.bonus_created_at)}</p>}</div></div>
            </div>)}</div>}
          </div>}
        </div>;
      })}</div>}</Card>
    </>}
  </div>;
}
