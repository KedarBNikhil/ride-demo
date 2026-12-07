import { useState } from 'react';
import { supabase } from '@/lib/supabase';

type Candidate = { captain_id: string; phone: string; full_name: string | null; vehicle_type: string; completed_rides: number; today_km: number; month_km: number };
export function CaptainBonusesPage() {
  const [phones, setPhones] = useState(''); const [vehicle, setVehicle] = useState('');
  const [minRides, setMinRides] = useState(''); const [maxRides, setMaxRides] = useState('');
  const [daily, setDaily] = useState(''); const [monthly, setMonthly] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [title, setTitle] = useState(''); const [amount, setAmount] = useState('');
  const [preview, setPreview] = useState<Candidate[] | null>(null); const [snapshot, setSnapshot] = useState<Record<string, unknown> | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const clear = () => { setPreview(null); setSnapshot(null); setRequestId(null); setMessage(''); };
  const filters = () => ({ ...(phones.trim() && { phones: phones.split(/[\s,;]+/).filter(Boolean) }), ...(vehicle && { vehicle_type: vehicle }), ...(minRides !== '' && { min_rides: Number(minRides) }), ...(maxRides !== '' && { max_rides: Number(maxRides) }), ...(daily !== '' && { min_daily_km: Number(daily) }), ...(monthly !== '' && { min_monthly_km: Number(monthly) }), ...(from && { signup_from: from }), ...(to && { signup_to: to }) });
  async function showPreview() {
    if (!supabase || busy) return; setBusy(true); setMessage(''); setPreview(null); setRequestId(null);
    try { const selected = filters(); const { data, error } = await supabase.rpc('operator_preview_captain_bonus', { p_filters: selected }); if (error) throw error; setPreview((data ?? []) as Candidate[]); setSnapshot(selected); setRequestId(crypto.randomUUID()); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not preview captains'); } finally { setBusy(false); }
  }
  async function assign() {
    if (!supabase || busy || !preview || !snapshot || !requestId || preview.length < 1 || preview.length > 500) return;
    const paise = Math.round(Number(amount) * 100);
    if (!title.trim() || !Number.isSafeInteger(paise) || paise < 1 || paise > 10000000) { setMessage('Enter a bonus name and an amount between ₹0.01 and ₹100,000.'); return; }
    setBusy(true); setMessage('');
    try { const { error } = await supabase.rpc('operator_assign_captain_bonus', { p_request_id: requestId, p_filters: snapshot, p_captain_ids: preview.map((c) => c.captain_id), p_title: title.trim(), p_amount_paise: paise }); if (error) throw error; setMessage(`Pending bonuses created for ${preview.length} captains. Review them in Settlements & daily payouts.`); setPreview(null); setSnapshot(null); setRequestId(null); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not assign bonuses. Retry with the same details.'); } finally { setBusy(false); }
  }
  const field='mt-1 block w-full rounded border border-slate-300 px-3 py-2';
  return <div className="max-w-2xl space-y-4"><h1 className="text-xl font-bold">Captain bonuses</h1><p className="text-sm text-slate-600">Select one captain by mobile number or preview a group. Bonuses are sent to the wallet for operator review before cash-out.</p>
    <div className="space-y-3 rounded-lg bg-white p-5 text-sm shadow">
      <label className="block">Mobile numbers (optional; comma or line separated)<textarea className={field} value={phones} onChange={e=>{setPhones(e.target.value);clear();}} /></label>
      <label className="block">Vehicle<select className={field} value={vehicle} onChange={e=>{setVehicle(e.target.value);clear();}}><option value="">Any</option><option value="bike">Bike</option><option value="auto">Auto</option></select></label>
      <label className="block">Minimum completed rides<input type="number" min="0" className={field} value={minRides} onChange={e=>{setMinRides(e.target.value);clear();}} /></label>
      <label className="block">Maximum completed rides<input type="number" min="0" className={field} value={maxRides} onChange={e=>{setMaxRides(e.target.value);clear();}} /></label>
      <label className="block">Minimum trip kilometres today<input type="number" min="0" step="0.01" className={field} value={daily} onChange={e=>{setDaily(e.target.value);clear();}} /></label>
      <label className="block">Minimum trip kilometres this month<input type="number" min="0" step="0.01" className={field} value={monthly} onChange={e=>{setMonthly(e.target.value);clear();}} /></label>
      <p className="text-slate-500">Distances exclude travel to pickup. GPS gaps can reduce recorded distance. Dates and day/month boundaries use India time. All filters apply together.</p>
      <label className="block">Captain signup on or after<input type="date" className={field} value={from} onChange={e=>{setFrom(e.target.value);clear();}} /></label>
      <label className="block">Captain signup on or before<input type="date" className={field} value={to} onChange={e=>{setTo(e.target.value);clear();}} /></label>
      <button disabled={busy} onClick={()=>void showPreview()} className="rounded bg-slate-700 px-3 py-2 text-white disabled:opacity-50">Preview eligible captains</button>
      {preview && <div><p className="font-semibold">{preview.length>500?'More than 500 match; narrow the filters.':`${preview.length} eligible captains`}</p><div className="max-h-48 overflow-y-auto">{preview.slice(0,500).map(c=><div key={c.captain_id}>{c.full_name || 'Captain'} · {c.phone} · {c.vehicle_type} · {c.completed_rides} rides · {Number(c.today_km).toFixed(1)} km today · {Number(c.month_km).toFixed(1)} km this month</div>)}</div></div>}
      <label className="block">Bonus name<input className={field} maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} /></label>
      <label className="block">Bonus per captain ₹<input className={field} type="number" min="0.01" max="100000" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)} /></label>
      <button disabled={busy || !preview || preview.length<1 || preview.length>500} onClick={()=>void assign()} className="rounded bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy?'Working…':`Create ${preview?.length ?? 0} pending bonuses`}</button>
      {message && <p role="status">{message}</p>}
    </div></div>;
}
