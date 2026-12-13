// Read-only production preflight. Never starts traffic or changes production.
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const ref = 'wgvzmgyyoboyxdusoent';
const keys = JSON.parse(execFileSync('supabase', ['projects', 'api-keys', '--project-ref', ref, '--reveal', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const service = keys.find(k => k.name === 'service_role')?.api_key;
if (!service) throw new Error('Production service key unavailable');
const client = createClient(`https://${ref}.supabase.co`, service, { auth: { persistSession: false, autoRefreshToken: false } });
for (const [name, query] of [
  ['online captains', client.from('captain_availability').select('captain_id', { count: 'exact', head: true }).eq('is_online', true)],
  ['active rides', client.from('rides').select('id', { count: 'exact', head: true }).in('status', ['requested', 'searching', 'accepted', 'arrived', 'in_progress'])],
  ['device tokens', client.from('push_device_tokens').select('user_id', { count: 'exact', head: true })],
]) {
  const { count, error } = await query;
  if (error) throw new Error(`${name}: ${error.message}`);
  console.log(`${name}: ${count}`);
  if (count !== 0) throw new Error(`Preflight stopped: ${name} is not empty`);
}
