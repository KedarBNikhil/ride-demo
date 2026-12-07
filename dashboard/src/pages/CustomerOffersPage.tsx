import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';

type OfferRow = { assignment_id: string; customer_phone: string; name: string; discount_type: string; percentage: number | null; usage_limit: number; uses: number; active: boolean; ends_at: string | null };
type Candidate = { customer_id: string; phone: string; full_name: string | null; completed_rides: number; last_ride_at: string | null; signed_up_at: string };
export function CustomerOffersPage() {
  const [mode, setMode] = useState<'single' | 'group'>('single');
  const [minRides, setMinRides] = useState(''); const [maxRides, setMaxRides] = useState('');
  const [inactive, setInactive] = useState(''); const [signupFrom, setSignupFrom] = useState(''); const [signupTo, setSignupTo] = useState(''); const [phones, setPhones] = useState('');
  const [preview, setPreview] = useState<Candidate[] | null>(null); const [previewFilters, setPreviewFilters] = useState<Record<string, unknown> | null>(null);
  const filters = () => ({ ...(minRides !== '' && { min_rides: Number(minRides) }), ...(maxRides !== '' && { max_rides: Number(maxRides) }), ...(inactive !== '' && { inactive_days: Number(inactive) }), ...(signupFrom && { signup_from: signupFrom }), ...(signupTo && { signup_to: signupTo }), ...(phones.trim() && { phones: phones.split(/[\s,;]+/).filter(Boolean) }) });
  const invalidate = () => { setPreview(null); setPreviewFilters(null); setMessage(''); };
  async function previewGroup() {
    if (!supabase || busy) return;
    setBusy(true); setMessage(''); setPreview(null);
    try { const chosen = filters(); const { data, error } = await supabase.rpc('operator_preview_group_offer', { p_filters: chosen }); if (error) throw error; setPreview((data ?? []) as Candidate[]); setPreviewFilters(chosen); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not preview customers.'); }
    finally { setBusy(false); }
  }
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
      if (mode === 'group' && (!preview || !previewFilters || preview.length === 0 || preview.length > 500)) throw new Error('Preview 1 to 500 eligible customers first.');
      const { error } = await supabase.rpc(mode === 'single' ? 'operator_assign_targeted_offer' : 'operator_assign_group_offer', {
        ...(mode === 'single' ? { p_phone: phone } : { p_filters: previewFilters, p_customer_ids: preview!.map((customer) => customer.customer_id) }), p_name: name, p_type: type,
        p_percentage: type === 'percentage' ? Number(percentage) : null,
        p_maximum_discount: type === 'percentage' && maximum ? Number(maximum) : null,
        p_minimum_fare: Number(minimum), p_maximum_distance_meters: distance ? Number(distance) : null,
        p_usage_limit: Number(uses), p_ends_at: end ? new Date(end).toISOString() : null,
      });
      if (error) throw error;
      setMessage(mode === 'single' ? 'Offer assigned to customer.' : `Offer assigned to ${preview!.length} customers.`); setPreview(null); setPreviewFilters(null);
      await reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not assign offer.'); }
    finally { setBusy(false); }
  }
  const field = 'mt-1 block w-full rounded border border-slate-300 px-3 py-2';
  return <div className="max-w-xl space-y-4"><h1 className="text-xl font-bold">Customer offers</h1>
    <p className="text-sm text-slate-600">Assign offers to customers. Sawaari covers the discount.</p>
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-lg bg-white p-5 text-sm shadow">
      <label className="block">Recipients<select className={field} value={mode} onChange={(e) => { setMode(e.target.value as 'single' | 'group'); invalidate(); }}><option value="single">One customer</option><option value="group">Eligible customer group</option></select></label>
      {mode === 'single' ? <label className="block">Customer mobile number<input className={field} value={phone} onChange={(e) => setPhone(e.target.value)} required /></label> : <div className="space-y-3 rounded border border-slate-200 p-3">
        <p>All supplied filters apply together. At least one is required.</p>
        <label className="block">Minimum completed rides<input className={field} type="number" min="0" value={minRides} onChange={(e) => { setMinRides(e.target.value); invalidate(); }} /></label>
        <label className="block">Maximum completed rides<input className={field} type="number" min="0" value={maxRides} onChange={(e) => { setMaxRides(e.target.value); invalidate(); }} /></label>
        <label className="block">Days since last completed ride (at least)<input className={field} type="number" min="1" value={inactive} onChange={(e) => { setInactive(e.target.value); invalidate(); }} /><span className="text-slate-500">Excludes customers with no completed rides.</span></label>
        <label className="block">Signed up on or after<input className={field} type="date" value={signupFrom} onChange={(e) => { setSignupFrom(e.target.value); invalidate(); }} /></label>
        <label className="block">Signed up on or before<input className={field} type="date" value={signupTo} onChange={(e) => { setSignupTo(e.target.value); invalidate(); }} /></label>
        <label className="block">Mobile numbers (optional, separated by commas or lines)<textarea className={field} value={phones} onChange={(e) => { setPhones(e.target.value); invalidate(); }} /></label>
        <button type="button" disabled={busy} onClick={() => void previewGroup()} className="rounded bg-slate-700 px-3 py-2 text-white">Preview eligible customers</button>
        {preview && <div><p className="font-semibold">{preview.length > 500 ? 'More than 500 customers match. Narrow the filters.' : `${preview.length} eligible customers`}</p><div className="max-h-48 overflow-y-auto">{preview.slice(0,500).map((c) => <div key={c.customer_id}>{c.full_name || 'Customer'} · {c.phone} · {c.completed_rides} rides</div>)}</div></div>}
      </div>}
      <label className="block">Offer name<input className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required /></label>
      <label className="block">Offer type<select className={field} value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="free_ride">Free ride</option><option value="percentage">Percentage discount</option></select></label>
      {type === 'percentage' && <><label className="block">Discount percentage<input className={field} type="number" min="0.01" max="99.99" step="0.01" value={percentage} onChange={(e) => setPercentage(e.target.value)} required /></label><label className="block">Maximum discount ₹ (optional)<input className={field} type="number" min="0.01" step="0.01" value={maximum} onChange={(e) => setMaximum(e.target.value)} /></label></>}
      <label className="block">Minimum fare ₹<input className={field} type="number" min="0" step="0.01" value={minimum} onChange={(e) => setMinimum(e.target.value)} required /></label>
      <label className="block">Maximum route distance in metres (optional)<input className={field} type="number" min="1" value={distance} onChange={(e) => setDistance(e.target.value)} /></label>
      <label className="block">Number of rides<input className={field} type="number" min="1" max="1000" value={uses} onChange={(e) => setUses(e.target.value)} required /></label>
      <label className="block">Expires at (optional)<input className={field} type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      <button disabled={busy || (mode === 'group' && (!preview || preview.length === 0 || preview.length > 500))} className="rounded bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? 'Working…' : mode === 'single' ? 'Assign offer' : `Assign offer to ${preview?.length ?? 0} customers`}</button>
      {message && <p role="status">{message}</p>}
    </form><div className="space-y-2"><h2 className="font-semibold">Assigned offers</h2>{offers.map((offer) => <div key={offer.assignment_id} className="rounded bg-white p-3 text-sm shadow"><div className="font-semibold">{offer.name} · {offer.customer_phone}</div><div>{offer.discount_type === 'free_ride' ? 'Free ride' : `${offer.percentage}% off`} · {offer.uses}/{offer.usage_limit} used or reserved · {offer.active ? 'Active' : 'Revoked'}</div>{offer.active && <button className="mt-2 text-rose-700 underline" onClick={() => { if (!supabase) return; void supabase.rpc('operator_revoke_targeted_offer', { p_assignment_id: offer.assignment_id }).then(({ error }) => { if (error) setMessage(error.message); else void reload(); }); }}>Revoke future use</button>}</div>)}</div></div>;
}
