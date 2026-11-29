import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';

const ref = 'jhfjcujaspnkxznwytmb';
const base = `https://${ref}.supabase.co`;
const file = '/private/tmp/sawaari-load-test-credentials.json';
const tokensFile = '/private/tmp/sawaari-load-test-tokens.json';
const keys = JSON.parse(execFileSync('supabase', ['projects', 'api-keys', '--project-ref', ref, '--reveal', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const service = keys.find(k => k.name === 'service_role')?.api_key;
const anon = keys.find(k => k.name === 'anon')?.api_key;
if (!service || !anon) throw new Error('Staging API keys unavailable');

const accounts = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : Array.from({ length: 5 }, (_, i) => ({
  role: i < 2 ? 'customer' : 'captain',
  phone: `91000000000${i + 1}`,
  password: randomBytes(24).toString('base64url'),
  label: `Load Test ${i < 2 ? 'Customer' : 'Captain'} ${i < 2 ? i + 1 : i - 1}`,
}));
writeFileSync(file, JSON.stringify(accounts, null, 2), { mode: 0o600, flag: 'w' });
const tokens = [];
for (const account of accounts) {
  if (!account.id) {
    const res = await fetch(`${base}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: account.phone, password: account.password, phone_confirm: true, user_metadata: { full_name: account.label, purpose: 'sawaari_staging_load_test' } }) });
    if (!res.ok) throw new Error(`Creating ${account.label} failed: HTTP ${res.status}; no existing accounts were changed`);
    const user = await res.json();
    account.id = user.id;
    writeFileSync(file, JSON.stringify(accounts, null, 2), { mode: 0o600, flag: 'w' });
  }
  const res = await fetch(`${base}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: account.phone, password: account.password }) });
  if (!res.ok) throw new Error(`Signing in ${account.label} failed: HTTP ${res.status}`);
  const session = await res.json();
  if (session.user.id !== account.id) throw new Error('Session identity mismatch');
  tokens.push({ role: account.role, token: session.access_token });
  console.log(`${account.label}: created and signed in (${account.id})`);
}
writeFileSync(tokensFile, JSON.stringify(tokens, null, 2), { mode: 0o600, flag: 'w' });
console.log('Staging-only session file ready with five accounts.');
