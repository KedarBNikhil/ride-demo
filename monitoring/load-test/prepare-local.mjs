import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const status = JSON.parse(execFileSync('supabase', ['status', '--workdir', 'monitoring/load-test/local', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }));
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(status.API_URL)) throw new Error('Refusing a non-local API');
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const accounts = [];
const runId = randomBytes(4).toString('hex');
for (let i = 0; i < 5; i++) {
  const role = i < 2 ? 'customer' : 'captain';
  const phone = `91${String(Number.parseInt(runId, 16) * 10 + i).slice(-10).padStart(10, '0')}`;
  const email = `local-load-${runId}-${i}@example.invalid`;
  const password = randomBytes(24).toString('base64url');
  const { data, error } = await admin.auth.admin.createUser({ phone, email, password, phone_confirm: true, email_confirm: true, user_metadata: { full_name: `Local Test ${role} ${i + 1}` } });
  if (error) throw new Error(`Create ${role}: ${error.message}`);
  const id = data.user.id;
  const { error: roleError } = await admin.from('user_app_roles').insert({ user_id: id, app_variant: role });
  if (roleError) throw new Error(`Register role: ${roleError.message}`);
  if (role === 'captain') {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid local user ID');
    const sql = `insert into public.captain_profiles(user_id,vehicle_type) values ('${id}','bike'); insert into public.captain_onboarding_applications(user_id,full_name,preferred_language,vehicle_type,status,reviewed_at,payout_method,payout_details,review_note) values ('${id}','Local Test Captain','en','bike','approved',now(),'upi','{"upi_id":"local-test@invalid"}'::jsonb,'Synthetic local test');`;
    execFileSync('docker', ['exec', 'supabase_db_local', 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-c', sql], { stdio: 'ignore' });
    const documents = `insert into public.captain_onboarding_documents(application_id,user_id,document_type,storage_path,verification_status,verified_at) select a.id,a.user_id,t.doc,'local-synthetic/' || a.user_id::text || '/' || t.doc,'verified',now() from public.captain_onboarding_applications a cross join (values ('license'),('rc'),('aadhar')) as t(doc) where a.user_id='${id}';`;
    execFileSync('docker', ['exec', 'supabase_db_local', 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-c', documents], { stdio: 'ignore' });
  }
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const login = await client.auth.signInWithPassword({ email, password });
  if (login.error) throw new Error(`Sign in ${role}: ${login.error.message}`);
  accounts.push({ role, id, token: login.data.session.access_token });
}
writeFileSync('/private/tmp/sawaari-local-load-fixture.json', JSON.stringify({ url: status.API_URL, anon: status.ANON_KEY, service: status.SERVICE_ROLE_KEY, accounts }), { mode: 0o600 });
console.log('Created two local Customers and three local Captains with authenticated sessions.');
