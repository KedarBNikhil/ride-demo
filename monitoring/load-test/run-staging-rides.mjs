import { createClient } from '@supabase/supabase-js';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const ref='jhfjcujaspnkxznwytmb', base=`https://${ref}.supabase.co`;
const sessions=JSON.parse(readFileSync('/private/tmp/sawaari-load-test-tokens.json','utf8'));
const quotes=JSON.parse(readFileSync('/private/tmp/sawaari-staging-load-quotes.json','utf8'));
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const key=keys.find(k=>k.name==='anon')?.api_key;
if(!key || sessions.length!==5) throw new Error('Missing staging credentials');
const accounts=sessions.map(a=>{
  const p=JSON.parse(Buffer.from(a.token.split('.')[1],'base64url').toString());
  if(p.iss!==`${base}/auth/v1` || p.exp*1000<=Date.now()) throw new Error('Invalid staging token');
  const quote=quotes.find(q=>q.customer_id===p.sub)?.id;
  if(a.role==='customer' && !quote) throw new Error('Missing synthetic customer quote');
  return {...a,id:p.sub,...(quote?{quote}:{})};
});
if(accounts.filter(x=>x.role==='customer').length!==2||accounts.filter(x=>x.role==='captain').length!==3)throw new Error('Expected exactly 2 Customers and 3 Captains');
writeFileSync('/private/tmp/sawaari-staging-run-fixture.json',JSON.stringify({accounts}),{mode:0o600});
const clients=[], counts=accounts.map(()=>0);
try {
  await Promise.all(accounts.map(async (a,i)=>{
    const c=createClient(base,key,{accessToken:async()=>a.token,auth:{persistSession:false,autoRefreshToken:false}});clients.push(c);
    await c.realtime.setAuth(a.token);
    const table=a.role==='customer'?'rides':'ride_offers';
    const filter=`${a.role==='customer'?'customer_id':'captain_id'}=eq.${a.id}`;
    const channel=c.channel(`staging-load-${i}`).on('postgres_changes',{event:'*',schema:'public',table,filter},()=>{counts[i]++});
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error(`Realtime subscription ${i+1} timed out`)),20000);
      channel.subscribe(status=>{if(status==='SUBSCRIBED'){clearTimeout(timer);resolve()}else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'){clearTimeout(timer);reject(new Error(`Realtime ${status}`))}});
    });
  }));
  console.log('All five staging Realtime subscriptions connected.');
  const code=await new Promise((resolve,reject)=>{const p=spawn('k6',['run','--quiet','monitoring/load-test/staging-rides.js'],{stdio:'inherit',env:{...process.env,SUPABASE_ANON_KEY:key,SAWAARI_STAGING_TEST:'isolated'}});p.on('error',reject);p.on('close',resolve)});
  await new Promise(resolve=>setTimeout(resolve,3000));
  console.log(`Realtime events per account: ${counts.join(', ')}`);
  if(code!==0)throw new Error(`k6 exited with status ${code}`);
  if(counts.some(x=>x===0))throw new Error('At least one test account received no Realtime event');
} finally { await Promise.all(clients.map(c=>c.removeAllChannels())); }
