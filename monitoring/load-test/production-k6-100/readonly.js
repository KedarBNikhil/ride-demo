import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';

// Read-only phase only. Never provision accounts, send push, or create rides here.
const base = 'https://wgvzmgyyoboyxdusoent.supabase.co';
const fixture = JSON.parse(open(__ENV.SAWAARI_TEST_FIXTURE || './fixture-not-provided.json'));
const errors = new Counter('scenario_errors');
const forbidden = new Counter('authorization_errors');
const stages = __ENV.SAWAARI_SMOKE === 'yes'
  ? [{ duration: '5s', target: 2 }, { duration: '15s', target: 2 }, { duration: '5s', target: 0 }]
  : [
      { duration: '30s', target: 10 },
      { duration: '2m', target: 50 },
      { duration: '2m30s', target: 100 },
      { duration: '2m', target: 100 },
      { duration: '30s', target: 0 },
    ];

export const options = {
  scenarios: { readers: { executor: 'ramping-vus', startVUs: 0,
    stages, gracefulRampDown: '10s' } },
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.02', abortOnFail: true, delayAbortEval: '15s' }],
    authorization_errors: [{ threshold: 'count==0', abortOnFail: true }],
    scenario_errors: [{ threshold: 'count<5', abortOnFail: true }],
    http_req_duration: ['p(95)<3000'],
  },
};

export function setup() {
  if (__ENV.SAWAARI_PRODUCTION_READONLY !== 'yes') throw Error('Production read-only acknowledgement required');
  if (!__ENV.SUPABASE_ANON_KEY) throw Error('Publishable API key required');
  if (fixture.project !== 'wgvzmgyyoboyxdusoent' || !Array.isArray(fixture.accounts) || fixture.accounts.length !== 100) throw Error('Exactly 100 verified test accounts required');
  const ids = new Set(); const tokens = new Set();
  for (const a of fixture.accounts) {
    if (!a.id || !a.token || !a.refresh_token || !a.expires_at || !['customer', 'captain'].includes(a.role) || a.synthetic !== true || ids.has(a.id) || tokens.has(a.token)) throw Error('Fixture must contain distinct, labelled synthetic identities and renewable sessions');
    ids.add(a.id); tokens.add(a.token);
  }
}

let session;
export default function () {
  const a = fixture.accounts[exec.vu.idInTest - 1];
  if (!a) throw Error('No fixture for virtual user');
  if (!session) session = { token: a.token, refresh: a.refresh_token, expires: a.expires_at };
  if (session.expires - Date.now() / 1000 < 60) {
    const r = http.post(`${base}/auth/v1/token?grant_type=refresh_token`, JSON.stringify({refresh_token: session.refresh}), {headers:{apikey:__ENV.SUPABASE_ANON_KEY,'Content-Type':'application/json'},tags:{operation:'session_refresh'},timeout:'10s'});
    if (r.status === 401 || r.status === 403 || r.status === 429) forbidden.add(1);
    if (!check(r, {'session refresh succeeded': x => x.status === 200})) { errors.add(1); sleep(1); return; }
    const next=r.json();
    if (!next.access_token || !next.refresh_token || !next.expires_at) { errors.add(1); sleep(1); return; }
    session={token:next.access_token,refresh:next.refresh_token,expires:next.expires_at};
  }
  const params = { headers: { apikey: __ENV.SUPABASE_ANON_KEY, Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' }, tags: { role: a.role, operation:'read' }, timeout: '10s', responseType: 'none' };
  const r = a.role === 'customer'
    ? http.get(`${base}/rest/v1/rides?select=id,status&limit=10`, params)
    : http.post(`${base}/rest/v1/rpc/captain_open_offer`, '{}', params);
  if (r.status === 401 || r.status === 403 || r.status === 429) forbidden.add(1);
  if (!check(r, { 'read succeeded': res => res.status === 200 })) errors.add(1);
  sleep(10 + Math.random() * 2);
}
