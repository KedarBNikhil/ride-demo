import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const f = JSON.parse(readFileSync('/private/tmp/sawaari-local-load-fixture.json', 'utf8'));
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(f.url)) throw new Error('Local API required');
const admin = createClient(f.url, f.service, { auth: { persistSession: false, autoRefreshToken: false } });
const customers = f.accounts.filter(a => a.role === 'customer');
const captains = f.accounts.filter(a => a.role === 'captain').map(a => ({ ...a, client: createClient(f.url, f.anon, { accessToken: async () => a.token, auth: { persistSession: false, autoRefreshToken: false } }) }));
const db = q => execFileSync('docker', ['exec','supabase_db_local','psql','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres','-tAc',q], { encoding:'utf8', stdio:['ignore','pipe','pipe'] }).trim();
const safe = id => { if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid ID'); return id; };
async function rpc(client, name, args) { const r = await client.rpc(name, args); if (r.error) throw new Error(`${name}: ${r.error.message}`); return r.data; }
async function cleanup(rideId) {
  safe(rideId);
  db(`update public.rides set status='cancelled',cancellation_reason_code='change_plans' where id='${rideId}' and status in ('searching','accepted'); update public.captain_availability set is_online=false where captain_id in (${captains.map(c=>`'${safe(c.id)}'`).join(',')});`);
}
async function round(mode, num) {
  for (const c of captains) await rpc(c.client, 'captain_set_availability', { p_is_online:true, p_latitude:15.48, p_longitude:78.48 });
  const customer = customers[num % customers.length];
  const rideId = await rpc(admin,'create_routed_ride',{p_customer_id:customer.id,p_ride_type:'bike',p_pickup_address:'LOCAL RACE pickup',p_drop_address:'LOCAL RACE destination',p_pickup_latitude:15.48,p_pickup_longitude:78.48,p_drop_latitude:15.49,p_drop_longitude:78.49,p_passenger_count:1,p_trip_distance_meters:2000,p_trip_duration_seconds:400,p_encoded_polyline:'LOCAL_TEST'});
  try {
    const offers = await Promise.all(captains.map(c => rpc(c.client,'captain_open_offer',{})));
    if (offers.some(o => o.length !== 1 || o[0].ride_id !== rideId)) throw new Error('Expected exactly one matching offer per Captain');
    if (mode === 'invalid_captain') {
      const wrong = await admin.rpc('accept_ride_offer_with_pickup_route',{p_offer_id:offers[0][0].offer_id,p_captain_id:captains[1].id,p_pickup_distance_meters:0,p_duration_seconds:0,p_encoded_polyline:'AT_PICKUP'});
      if (!wrong.error || !/Offer is no longer available/i.test(wrong.error.message)) throw new Error('Wrong Captain was not rejected');
    }
    const attempts = captains.map((c,i) => mode === 'accept_decline' && i === 0
      ? c.client.rpc('respond_to_ride_offer',{p_offer_id:offers[i][0].offer_id,p_accept:false})
      : admin.rpc('accept_ride_offer_with_pickup_route',{p_offer_id:offers[i][0].offer_id,p_captain_id:c.id,p_pickup_distance_meters:0,p_duration_seconds:0,p_encoded_polyline:'AT_PICKUP'}));
    if (mode === 'accept_cancel') {
      const customerClient = createClient(f.url, f.anon, { accessToken: async () => customer.token, auth: { persistSession:false, autoRefreshToken:false } });
      attempts.push(customerClient.rpc('customer_cancel_ride',{p_ride_id:rideId,p_reason_code:'change_plans',p_reason_detail:null}));
    }
    const outcomes = await Promise.all(attempts);
    const accepted = outcomes.filter((r,i) => i < 3 && !(mode === 'accept_decline' && i === 0) && !r.error).length;
    const unexpected = outcomes.filter(r => r.error && !/Offer is no longer available|Ride was already accepted or cancelled/i.test(r.error.message));
    if (unexpected.length) throw new Error(`Unexpected outcome: ${unexpected.map(x=>x.error.message).join('; ')}`);
    if (mode === 'accept_cancel') {
      if (accepted > 1 || outcomes[3].error) throw new Error('Acceptance/cancellation invariant failed');
      const state = db(`select status from public.rides where id='${safe(rideId)}'`);
      if (state !== 'cancelled') throw new Error(`Expected cancelled ride; got ${state}`);
      return;
    }
    if (accepted !== 1) throw new Error(`Expected one successful acceptance; got ${accepted}`);
    const facts = db(`select status || '|' || (captain_id is not null)::text || '|' || (select count(*) from public.ride_offers where ride_id='${safe(rideId)}' and status='accepted') from public.rides where id='${safe(rideId)}'`);
    if (facts !== 'accepted|true|1') throw new Error(`Ride invariant failed: ${facts}`);
  } finally { await cleanup(rideId); }
}
for (const mode of ['all_accept','accept_decline','accept_cancel','invalid_captain']) {
  for (let i = 0; i < 10; i++) await round(mode,i);
  console.log(`${mode}: 10 rounds passed`);
}
