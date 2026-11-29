import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import exec from 'k6/execution';

const f = JSON.parse(open('/private/tmp/sawaari-local-load-fixture.json'));
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(f.url)) throw new Error('Only a local Supabase URL is permitted');
const errors = new Counter('ride_test_errors');
const accepted = new Counter('ride_accepted');
const collisions = new Counter('offer_races_lost');
const serviceHeaders = { apikey: f.service, Authorization: `Bearer ${f.service}`, 'Content-Type': 'application/json' };
const auth = (a) => ({ apikey: f.anon, Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' });
const rpc = (name, body, headers, extra = {}) => http.post(`${f.url}/rest/v1/rpc/${name}`, JSON.stringify(body), { headers, tags: { operation: name }, ...extra });
const pass = (condition, label) => { if (!check(condition, { [label]: v => v })) errors.add(1); return condition; };
export const options = {
  scenarios: {
    captain_0: { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '45s', exec: 'captain' },
    captain_1: { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '45s', exec: 'captain' },
    captain_2: { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '45s', exec: 'captain' },
    customer_0: { executor: 'per-vu-iterations', vus: 1, iterations: 1, startTime: '5s', maxDuration: '35s', exec: 'customer' },
    customer_1: { executor: 'per-vu-iterations', vus: 1, iterations: 1, startTime: '10s', maxDuration: '35s', exec: 'customer' },
  },
  thresholds: { ride_test_errors: ['count==0'], ride_accepted: ['count>=2'] },
};
export function customer() {
  const a = f.accounts.filter(x => x.role === 'customer')[Number(exec.scenario.name.split('_')[1])];
  // Simulates the trusted ride-maps service after a local synthetic route quote.
  const res = rpc('create_routed_ride', { p_customer_id: a.id, p_ride_type: 'bike', p_pickup_address: 'LOCAL TEST pickup', p_drop_address: 'LOCAL TEST destination', p_pickup_latitude: 15.48, p_pickup_longitude: 78.48, p_drop_latitude: 15.49, p_drop_longitude: 78.49, p_passenger_count: 1, p_trip_distance_meters: 2000, p_trip_duration_seconds: 400, p_encoded_polyline: 'LOCAL_TEST' }, serviceHeaders);
  if (!pass(res.status === 200, 'ride created')) { console.error(`create ride HTTP ${res.status}: ${res.body}`); return; }
  const id = res.json();
  for (let i = 0; i < 12; i++) {
    const ride = http.get(`${f.url}/rest/v1/rides?id=eq.${id}&select=id,status,captain_id`, { headers: auth(a) });
    if (!pass(ride.status === 200, 'customer reads own ride')) return;
    const data = ride.json();
    if (data.length === 1 && data[0].status === 'accepted' && data[0].captain_id) { accepted.add(1); sleep(15); return; }
    sleep(2);
  }
  pass(false, 'ride accepted before timeout');
}
export function captain() {
  const a = f.accounts.filter(x => x.role === 'captain')[Number(exec.scenario.name.split('_')[1])];
  for (let i = 0; i < 18; i++) {
    if (i % 3 === 0) {
      const availability = rpc('captain_set_availability', { p_is_online: true, p_latitude: 15.48, p_longitude: 78.48 }, auth(a));
      if (!pass(availability.status === 204, 'captain goes online')) { console.error(`availability HTTP ${availability.status}: ${availability.body}`); return; }
    }
    const offers = rpc('captain_open_offer', {}, auth(a));
    if (!pass(offers.status === 200, 'captain checks offers')) { console.error(`offers HTTP ${offers.status}`); return; }
    const list = offers.json();
    if (list.length) {
      const claim = rpc('accept_ride_offer_with_pickup_route', { p_offer_id: list[0].offer_id, p_captain_id: a.id, p_pickup_distance_meters: 0, p_duration_seconds: 0, p_encoded_polyline: 'AT_PICKUP' }, serviceHeaders, { responseCallback: http.expectedStatuses(200, 400, 409) });
      if (claim.status === 200) { sleep(25); return; }
      if ((claim.status === 400 || claim.status === 409) && /Offer is no longer available|Ride was already accepted or cancelled/i.test(claim.body)) collisions.add(1);
      else { pass(false, 'offer claim returns expected result'); console.error(`claim HTTP ${claim.status}: ${claim.body}`); return; }
    }
    sleep(2);
  }
}
