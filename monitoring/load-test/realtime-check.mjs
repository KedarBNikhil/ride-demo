import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const base = 'https://jhfjcujaspnkxznwytmb.supabase.co';
const key = process.env.SUPABASE_ANON_KEY;
if (!key) throw new Error('Missing staging publishable key');
const accounts = JSON.parse(readFileSync('/private/tmp/sawaari-load-test-tokens.json', 'utf8'));
if (accounts.length !== 5 || accounts.filter(a => a.role === 'customer').length !== 2 || accounts.filter(a => a.role === 'captain').length !== 3) throw new Error('Expected two Customers and three Captains');
const clients = [];
try {
  await Promise.all(accounts.map((account, index) => new Promise((resolve, reject) => {
    const payload = JSON.parse(Buffer.from(account.token.split('.')[1], 'base64url').toString());
    if (payload.iss !== `${base}/auth/v1` || !payload.sub || payload.exp * 1000 <= Date.now()) return reject(new Error('Invalid or expired staging session'));
    const client = createClient(base, key, { accessToken: async () => account.token, auth: { persistSession: false, autoRefreshToken: false } });
    clients.push(client);
    const filter = account.role === 'customer' ? `customer_id=eq.${payload.sub}` : `captain_id=eq.${payload.sub}`;
    const channel = client.channel(`load-test-check-${index}`).on('postgres_changes', { event: '*', schema: 'public', table: account.role === 'customer' ? 'rides' : 'ride_offers', filter }, () => {});
    const timeout = setTimeout(() => reject(new Error(`Subscription timed out for ${account.role} ${index + 1}`)), 15000);
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') { clearTimeout(timeout); console.log(`${account.role} ${index + 1}: subscribed`); resolve(); }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(timeout); reject(new Error(`Subscription ${status} for ${account.role} ${index + 1}`)); }
    });
  })));
  console.log('All five staging Realtime subscriptions joined successfully.');
} finally {
  await Promise.all(clients.map(client => client.removeAllChannels()));
}
