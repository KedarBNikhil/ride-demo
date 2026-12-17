import {execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const ref='wgvzmgyyoboyxdusoent',base=`https://${ref}.supabase.co`,dir='monitoring/load-test/production-k6-100';
const f=JSON.parse(readFileSync(`${dir}/credentials.json`,'utf8'));
const sessionFile='/private/tmp/sawaari-prod-ride-load-sessions.json',sessions=JSON.parse(readFileSync(sessionFile,'utf8'));
const customers=f.accounts.filter(a=>a.role==='customer'),captains=f.accounts.filter(a=>a.role==='captain');
const ids=new Set([...customers,...captains].map(a=>a.id)),captainIds=new Set(captains.map(a=>a.id));
if(f.project!==ref||f.accounts.length!==100||ids.size!==100||customers.length!==50||captains.length!==50||sessions.project!==ref||sessions.fixtureRun!==f.run||sessions.accounts.length!==100)throw Error('Invalid retained fixture');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(x=>x.name==='service_role')?.api_key,anon=keys.find(x=>x.name==='anon')?.api_key;if(!service||!anon)throw Error('Credentials unavailable');
const admin=createClient(base,service,{auth:{persistSession:false,autoRefreshToken:false}}),check=(r,l)=>{if(r.error)throw Error(`${l}: ${r.error.message}`);return r.data;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let child=null,stopReason=null,busy=false,samples=[],previous=null,high=0,timer,metricTimer,broker;
async function guard(){
 if(busy)return null;busy=true;try{
 const [o,r,p,q]=await Promise.all([admin.from('captain_availability').select('captain_id').eq('is_online',true),admin.from('rides').select('id,customer_id,captain_id').in('status',['requested','searching','accepted','arrived','in_progress']),admin.from('push_device_tokens').select('user_id').in('user_id',[...ids]),admin.from('captain_fcm_device_tokens').select('user_id').in('user_id',[...ids])]);
 const online=check(o,'online'),rides=check(r,'rides');if(online.some(x=>!captainIds.has(x.captain_id))||rides.some(x=>!ids.has(x.customer_id)||(x.captain_id&&!captainIds.has(x.captain_id)))||check(p,'push').length||check(q,'fcm').length)throw Error('Real activity or synthetic device token detected');return online;
 }catch(e){stopReason=e.message;if(child)child.kill('SIGINT');throw e;}finally{busy=false;}
}
async function metrics(){try{const r=await fetch(`${base}/customer/v1/privileged/metrics`,{headers:{Authorization:`Basic ${Buffer.from(`service_role:${service}`).toString('base64')}`},signal:AbortSignal.timeout(9000)});if(!r.ok)throw Error(`Metrics HTTP ${r.status}`);const t=await r.text(),m=t.match(/^node_memory_MemAvailable_bytes(?:\{[^\n]*\})?\s+([0-9.eE+-]+)/m);if(!m)throw Error('Memory metric unavailable');const memory=Math.round(Number(m[1])/1048576);let all=0,idle=0;for(const l of t.split('\n').filter(x=>x.startsWith('node_cpu_seconds_total{'))){const v=Number(l.trim().split(/\s+/).at(-1));if(Number.isFinite(v)){all+=v;if(/mode="idle"/.test(l))idle+=v;}}let cpu=previous&&all>previous.all?100*(1-(idle-previous.idle)/(all-previous.all)):null;if(all)previous={all,idle};high=cpu!==null&&cpu>90?high+1:0;samples.push({time:new Date().toISOString(),availableMiB:memory,cpuPercent:cpu===null?null:Math.round(cpu)});if(memory<150||high>=3)throw Error('Resource stop condition');}catch(e){stopReason=e.message;if(child)child.kill('SIGINT');throw e;}}
await guard();await metrics();
const byId=new Map(sessions.accounts.map(s=>[s.id,s]));if(byId.size!==100||[...ids].some(id=>!byId.get(id)?.refresh))throw Error('Missing synthetic sessions');
let lastAuth=0;
let refreshQueue=Promise.resolve();
async function tokenFor(id,minLife=40){
 const s=byId.get(id);if(!s)throw Error('Unknown synthetic session');
 if(s.expires-Date.now()/1000>minLife)return {token:s.token,expires:s.expires};
 let unlock;const previousRefresh=refreshQueue;refreshQueue=new Promise(resolve=>{unlock=resolve});await previousRefresh;
 try{if(s.expires-Date.now()/1000>minLife)return {token:s.token,expires:s.expires};await sleep(Math.max(0,2200-(Date.now()-lastAuth)));lastAuth=Date.now();
 const client=createClient(base,anon,{auth:{persistSession:false,autoRefreshToken:false}}),v=check(await client.auth.refreshSession({refresh_token:s.refresh}),'session refresh');if(v.user.id!==id)throw Error('Session identity mismatch');s.token=v.session.access_token;s.refresh=v.session.refresh_token;s.expires=v.session.expires_at;writeFileSync(sessionFile,JSON.stringify(sessions),{mode:0o600});return {token:s.token,expires:s.expires};
 }finally{unlock();}
}
for(let i=0;i<f.accounts.length;i++){
 if(i&&i%10===0){await guard();console.log(`Refreshed ${i} of 100 synthetic sessions`);}
 const a=f.accounts[i],s=byId.get(a.id);if(s.expires-Date.now()/1000>235)continue;await sleep(Math.max(0,2200-(Date.now()-lastAuth)));lastAuth=Date.now();
 const client=createClient(base,anon,{auth:{persistSession:false,autoRefreshToken:false}});let refreshed=await client.auth.refreshSession({refresh_token:s.refresh});
 if(refreshed.error&&/Revoked by Newer Login/i.test(refreshed.error.message)){await sleep(Math.max(0,2200-(Date.now()-lastAuth)));lastAuth=Date.now();refreshed=await client.auth.signInWithPassword({email:a.email,password:a.password});}
 const v=check(refreshed,'session refresh');
 if(v.user.id!==a.id)throw Error('Session identity mismatch');s.token=v.session.access_token;s.refresh=v.session.refresh_token;s.expires=v.session.expires_at;
 writeFileSync(sessionFile,JSON.stringify(sessions),{mode:0o600});
}
console.log('Prepared 100 synthetic sessions');await guard();await metrics();
const run=randomBytes(8).toString('hex'),pickup={latitude:15.477,longitude:78.483},drop={latitude:15.478,longitude:78.484};
const quotes=check(await admin.from('google_route_quotes').insert(customers.map(c=>({customer_id:c.id,pickup_latitude:pickup.latitude,pickup_longitude:pickup.longitude,drop_latitude:drop.latitude,drop_longitude:drop.longitude,distance_meters:1200,duration_seconds:300,encoded_polyline:'??'}))).select('id,customer_id'),'quotes');
const secret=randomBytes(24).toString('hex'),ready=new Set(),finishReady=new Set();let releaseAt=null,finishAt=null,preparingFinish=false;
writeFileSync('/private/tmp/sawaari-prod-ride-load-manifest.json',JSON.stringify({run,customerIds:customers.map(c=>c.id),captainIds:[...captainIds],quotes}),{mode:0o600});
writeFileSync('/private/tmp/sawaari-booking-burst-fixture.json',JSON.stringify({project:ref,run,pickup,drop,customers:customers.map(c=>({id:c.id,token:byId.get(c.id).token,quote:quotes.find(q=>q.customer_id===c.id)?.id})),captains:captains.map(c=>({id:c.id,token:byId.get(c.id).token}))}),{mode:0o600});
let result={code:1},rides=[];
try{
 if(quotes.length!==50)throw Error('Incomplete quotes');
 broker=createServer(async(req,res)=>{if(req.headers.authorization!==`Bearer ${secret}`){res.writeHead(403).end();return;}
  if(req.method==='POST'&&req.url?.startsWith('/ready/')){const id=req.url.slice(7);if(!captainIds.has(id)){res.writeHead(403).end();return;}ready.add(id);res.writeHead(200).end('{}');if(ready.size===50&&!releaseAt){try{while(busy)await sleep(100);const online=await guard();await metrics();if(online.length!==50||Math.min(...sessions.accounts.map(s=>s.expires))-Date.now()/1000<30)throw Error('Readiness or session expiry safeguard');releaseAt=Date.now()+5000;console.log('All 50 Captains ready; synchronized booking burst scheduled');}catch(e){stopReason=e.message;if(child)child.kill('SIGINT');}}return;}
  if(req.method==='GET'&&req.url?.startsWith('/token/')){try{const value=await tokenFor(req.url.slice(7));res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(value));}catch(e){stopReason=e.message;if(child)child.kill('SIGINT');res.writeHead(503).end();}return;}
  if(req.method==='POST'&&req.url?.startsWith('/finishready/')){const id=req.url.slice(13);if(!captainIds.has(id)){res.writeHead(403).end();return;}finishReady.add(id);res.writeHead(200).end('{}');if(finishReady.size===50&&!preparingFinish){preparingFinish=true;try{
   console.log('All 50 rides started; checking completion readiness');
   for(const captain of captains)await tokenFor(captain.id,140);
   while(busy)await sleep(100);await guard();await metrics();
   const inProgress=check(await admin.from('rides').select('id,customer_id,captain_id,status').in('customer_id',customers.map(c=>c.id)).like('pickup_address',`K6 TEST ${run}%`).eq('status','in_progress'),'completion readiness');
   if(inProgress.length!==50||new Set(inProgress.map(x=>x.captain_id)).size!==50||inProgress.some(x=>!captainIds.has(x.captain_id))||Math.min(...captains.map(c=>byId.get(c.id).expires))-Date.now()/1000<30)throw Error('Completion readiness safeguard');
   finishAt=Date.now()+5000;console.log('All 50 in-progress rides verified; synchronized completion scheduled');
  }catch(e){stopReason=e.message;if(child)child.kill('SIGINT');}}return;}
  if(req.method==='GET'&&req.url==='/finishbarrier'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({finishAt,ready:finishReady.size,abort:!!stopReason}));return;}
  if(req.method==='GET'&&req.url==='/barrier'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({releaseAt,abort:!!stopReason}));return;}res.writeHead(404).end();});
 await new Promise((resolve,reject)=>{broker.on('error',reject);broker.listen(0,'127.0.0.1',resolve)});await guard();
 child=spawn('k6',['run','--quiet','--summary-export','/private/tmp/sawaari-complete-burst-summary.json',`${dir}/complete-burst.js`],{stdio:'inherit',env:{...process.env,SUPABASE_ANON_KEY:anon,SAWAARI_PRODUCTION_TEST:'approved',SAWAARI_BROKER:`http://127.0.0.1:${broker.address().port}`,SAWAARI_BROKER_SECRET:secret}});
 timer=setInterval(()=>void guard().catch(()=>{}),2000);metricTimer=setInterval(()=>void metrics().catch(()=>{}),10000);
 result=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',(code,signal)=>resolve({code,signal}));});child=null;
}catch(e){stopReason=e.message;console.error(`Test stopped: ${e.message}`);}finally{
 clearInterval(timer);clearInterval(metricTimer);if(child)child.kill('SIGINT');if(broker)broker.close();
 const off=await admin.from('captain_availability').update({is_online:false}).in('captain_id',[...captainIds]);if(off.error)console.error(`Offline failed: ${off.error.message}`);
 await sleep(35000);
 const off2=await admin.from('captain_availability').update({is_online:false}).in('captain_id',[...captainIds]);if(off2.error)console.error(`Second offline failed: ${off2.error.message}`);
 rides=check(await admin.from('rides').select('id,status,customer_id,captain_id,pickup_address').in('customer_id',customers.map(c=>c.id)).like('pickup_address',`K6 TEST ${run}%`),'discover test rides');
 writeFileSync('/private/tmp/sawaari-prod-ride-load-result.json',JSON.stringify({run,rides,quotes,result,stopReason,samples,releaseAt},null,2),{mode:0o600});
 console.log(JSON.stringify({result,stopReason,rides:rides.length,samples:samples.length,releaseAt}));
}
if(stopReason||result.code!==0)process.exitCode=1;
