// Provision explicitly labelled synthetic identities. No application code changes.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const ref = 'wgvzmgyyoboyxdusoent', url = `https://${ref}.supabase.co`;
const fixture = '/private/tmp/sawaari-production-load-test-fixture.json';
const keys = JSON.parse(execFileSync('supabase', ['projects','api-keys','--project-ref',ref,'--reveal','-o','json'], { encoding:'utf8', stdio:['ignore','pipe','pipe'] }));
const service = keys.find(x=>x.name==='service_role')?.api_key, anon = keys.find(x=>x.name==='anon')?.api_key;
if (!service || !anon) throw new Error('Missing production API credentials');
const admin = createClient(url, service, {auth:{persistSession:false,autoRefreshToken:false}});
const count = Number(process.argv[2]);
if (!Number.isInteger(count) || count < 1 || count > 50) throw new Error('Account count must be 1–50');
const data = existsSync(fixture) ? JSON.parse(readFileSync(fixture,'utf8')) : {ref, run: randomBytes(4).toString('hex'), accounts: []};
if (data.ref !== ref) throw new Error('Unexpected fixture project');
const save = () => writeFileSync(fixture, JSON.stringify(data), {mode:0o600});
const check = (result, label) => { if (result.error) throw new Error(`${label}: ${result.error.message}`); return result.data; };
for (let i=data.accounts.length; i<count; i++) {
  const role = i % 5 < 2 ? 'customer' : 'captain';
  const phone = `910000${String(Number.parseInt(data.run,16)%10000).padStart(4,'0')}${String(i).padStart(2,'0')}`;
  const email = `production-load-${data.run}-${i}@example.invalid`;
  const password = randomBytes(24).toString('base64url');
  const created = check(await admin.auth.admin.createUser({phone,email,password,phone_confirm:true,email_confirm:true,user_metadata:{full_name:`LOAD TEST ${data.run} ${role} ${i}`,purpose:'production_load_test'}}), 'create test user');
  const account = {id:created.user.id,role,email,password,phone,configured:false}; data.accounts.push(account); save();
  check(await admin.from('user_app_roles').insert({user_id:account.id,app_variant:role}), 'register app role');
  if (role === 'captain') {
    check(await admin.from('captain_profiles').insert({user_id:account.id,vehicle_type:'bike'}), 'create test captain profile');
    check(await admin.from('captain_training_completion').insert(['onboarding','go_online','ride_earnings'].map(video_id=>({captain_id:account.id,video_id}))), 'record synthetic training');
  }
  account.configured=true; save();
  console.log(`Prepared ${i+1}/${count} synthetic accounts`);
}
if (data.accounts.some(a=>!a.configured)) throw new Error('An account was only partly prepared; inspect the fixture before resuming');
