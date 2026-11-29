import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter } from 'k6/metrics';
import exec from 'k6/execution';

// Deliberately fixed to staging: this preliminary test must never target production.
const base = 'https://jhfjcujaspnkxznwytmb.supabase.co';
const accounts = new SharedArray('staging access tokens', () => JSON.parse(open(__ENV.TOKENS_FILE || '/tmp/sawaari-load-test-tokens.json')));
const failures = new Counter('smoke_failures');

export const options = {
  scenarios: {
    customer_0: { executor: 'constant-vus', vus: 1, duration: '1m', exec: 'customer' },
    customer_1: { executor: 'constant-vus', vus: 1, duration: '1m', exec: 'customer' },
    captain_0: { executor: 'constant-vus', vus: 1, duration: '1m', exec: 'captain' },
    captain_1: { executor: 'constant-vus', vus: 1, duration: '1m', exec: 'captain' },
    captain_2: { executor: 'constant-vus', vus: 1, duration: '1m', exec: 'captain' },
  },
  thresholds: { http_req_failed: ['rate==0'], smoke_failures: ['count==0'] },
};

export function setup() {
  if (!__ENV.SUPABASE_ANON_KEY) throw new Error('SUPABASE_ANON_KEY must be set to the staging publishable/anon key');
  if (accounts.length !== 5 || accounts.filter(a => a.role === 'customer').length !== 2 || accounts.filter(a => a.role === 'captain').length !== 3 || accounts.some(a => !a.token)) throw new Error('Provide exactly 2 customer and 3 captain access tokens');
  if (new Set(accounts.map(a => a.token)).size !== 5) throw new Error('Each virtual user must have a distinct access token');
}

function run(role, index, path, method) {
  const account = accounts.filter(a => a.role === role)[index];
  const params = { headers: { apikey: __ENV.SUPABASE_ANON_KEY, Authorization: `Bearer ${account.token}`, 'Content-Type': 'application/json' }, tags: { scenario_role: role } };
  const response = method === 'POST' ? http.post(base + path, '{}', params) : http.get(base + path, params);
  if (!check(response, { [`${role}: request succeeded`]: r => r.status === 200 })) failures.add(1);
  sleep(10);
}

export function customer() { run('customer', Number(exec.scenario.name.split('_')[1]), '/rest/v1/rides?select=id%2Cstatus&limit=10', 'GET'); }
export function captain() { run('captain', Number(exec.scenario.name.split('_')[1]), '/rest/v1/rpc/captain_open_offer', 'POST'); }
