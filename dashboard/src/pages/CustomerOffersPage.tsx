import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';

type OfferRow = { assignment_id: string; customer_phone: string; name: string; discount_type: string; percentage: number | null; usage_limit: number; uses: number; active: boolean; ends_at: string | null };
export function CustomerOffersPage() {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<'free_ride' | 'percentage'>('free_ride');
  const [percentage, setPercentage] = useState('');
  const [maximum, setMaximum] = useState('');
  const [minimum, setMinimum] = useState('0');
  const [distance, setDistance] = useState('');
  const [uses, setUses] = useState('1');
  const [end, setEnd] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [offers, setOffers] = useState<OfferRow[]>([]);
  const reload = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc('operator_targeted_offers');
    if (error) { setMessage(error.message); return; }
    setOffers((data ?? []) as OfferRow[]);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true); setMessage('');
    try {
      const { error } = await supabase.rpc('operator_assign_targeted_offer', {
        p_phone: phone, p_name: name, p_type: type,
        p_percentage: type === 'percentage' ? Number(percentage) : null,
        p_maximum_discount: type === 'percentage' && maximum ? Number(maximum) : null,
        p_minimum_fare: Number(minimum), p_maximum_distance_meters: distance ? Number(distance) : null,
        p_usage_limit: Number(uses), p_ends_at: end ? new Date(end).toISOString() : null,
      });
      if (error) throw error;
      setMessage('Offer assigned to customer.');
      await reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not assign offer.'); }
    finally { setBusy(false); }
  }
  const field = 'mt-1 block w-full rounded border border-slate-300 px-3 py-2';
  return <div className="max-w-xl space-y-4"><h1 className="text-xl font-bold">Customer offers</h1>
    <p className="text-sm text-slate-600">Assign an offer to one customer. Sawaari covers the discount.</p>
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-lg bg-white p-5 text-sm shadow">
      <label className="block">Customer mobile number<input className={field} value={phone} onChange={(e) => setPhone(e.target.value)} required /></label>
      <label className="block">Offer name<input className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required /></label>
      <label className="block">Offer type<select className={field} value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="free_ride">Free ride</option><option value="percentage">Percentage discount</option></select></label>
      {type === 'percentage' && <><label className="block">Discount percentage<input className={field} type="number" min="0.01" max="99.99" step="0.01" value={percentage} onChange={(e) => setPercentage(e.target.value)} required /></label><label className="block">Maximum discount ₹ (optional)<input className={field} type="number" min="0.01" step="0.01" value={maximum} onChange={(e) => setMaximum(e.target.value)} /></label></>}
      <label className="block">Minimum fare ₹<input className={field} type="number" min="0" step="0.01" value={minimum} onChange={(e) => setMinimum(e.target.value)} required /></label>
      <label className="block">Maximum route distance in metres (optional)<input className={field} type="number" min="1" value={distance} onChange={(e) => setDistance(e.target.value)} /></label>
      <label className="block">Number of rides<input className={field} type="number" min="1" max="1000" value={uses} onChange={(e) => setUses(e.target.value)} required /></label>
      <label className="block">Expires at (optional)<input className={field} type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      <button disabled={busy} className="rounded bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? 'Assigning…' : 'Assign offer'}</button>
      {message && <p role="status">{message}</p>}
    </form><div className="space-y-2"><h2 className="font-semibold">Assigned offers</h2>{offers.map((offer) => <div key={offer.assignment_id} className="rounded bg-white p-3 text-sm shadow"><div className="font-semibold">{offer.name} · {offer.customer_phone}</div><div>{offer.discount_type === 'free_ride' ? 'Free ride' : `${offer.percentage}% off`} · {offer.uses}/{offer.usage_limit} used or reserved · {offer.active ? 'Active' : 'Revoked'}</div>{offer.active && <button className="mt-2 text-rose-700 underline" onClick={() => { if (!supabase) return; void supabase.rpc('operator_revoke_targeted_offer', { p_assignment_id: offer.assignment_id }).then(({ error }) => { if (error) setMessage(error.message); else void reload(); }); }}>Revoke future use</button>}</div>)}</div></div>;
}
