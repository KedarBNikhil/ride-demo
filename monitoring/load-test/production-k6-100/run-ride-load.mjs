import {execFileSync,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const ref='wgvzmgyyoboyxdusoent',base=`https://${ref}.supabase.co`,f=JSON.parse(readFileSync('monitoring/load-test/production-k6-100/credentials.json','utf8'));
if(f.project!==ref||f.accounts.length!==100||f.accounts.some(x=>!x.configured))throw Error('Invalid reusable fixture');
const pairs=Number(process.argv[2]||50);if(!Number.isInteger(pairs)||pairs<1||pairs>50)throw Error('Invalid pair count');
const customers=f.accounts.filter(x=>x.role==='customer').slice(0,pairs),captains=f.accounts.filter(x=>x.role==='captain').slice(0,pairs),ids=new Set([...customers,...captains].map(x=>x.id)),run=randomBytes(8).toString('hex');
if(customers.length!==pairs||captains.length!==pairs||ids.size!==pairs*2)throw Error('Invalid test users');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(x=>x.name==='service_role')?.api_key,anon=keys.find(x=>x.name==='anon')?.api_key;if(!service||!anon)throw Error('Credentials unavailable');
const admin=createClient(base,service,{auth:{persistSession:false,autoRefreshToken:false}}),check=(r,label)=>{if(r.error)throw Error(`${label}: ${r.error.message}`);return r.data;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let child=null,stopReason=null,busy=false,timer=null,metricsTimer=null,samples=[],prevCpu=null,highCpu=0;
async function guard(){
 if(busy)return;busy=true;
 try{
  const [online,rides,push,fcm]=await Promise.all([
   admin.from('captain_availability').select('captain_id').eq('is_online',true),
   admin.from('rides').select('id,customer_id,captain_id').in('status',['requested','searching','accepted','arrived','in_progress']),
   admin.from('push_device_tokens').select('user_id').in('user_id',[...ids]),
   admin.from('captain_fcm_device_tokens').select('user_id').in('user_id',[...ids])]);
  const o=check(online,'online guard'),r=check(rides,'ride guard');
  if(o.some(x=>!ids.has(x.captain_id))||r.some(x=>!ids.has(x.customer_id)||(x.captain_id&&!ids.has(x.captain_id)))||check(push,'push guard').length||check(fcm,'fcm guard').length)throw Error('Real activity or a test device token detected');
 }catch(e){stopReason=e.message;if(child)child.kill('SIGINT');else throw e;}finally{busy=false;}
}
async function metrics(){
 try{const r=await fetch(`${base}/customer/v1/privileged/metrics`,{headers:{Authorization:`Basic ${Buffer.from(`service_role:${service}`).toString('base64')}`},signal:AbortSignal.timeout(9000)});if(!r.ok)throw Error(`Metrics HTTP ${r.status}`);
  const t=await r.text(),m=t.match(/^node_memory_MemAvailable_bytes(?:\{[^\n]*\})?\s+([0-9.eE+-]+)/m);if(!m||!Number.isFinite(Number(m[1])))throw Error('Memory metric unavailable');
  const mib=Math.round(Number(m[1])/1048576);let cpu=null,all=0,idle=0;const lines=t.split('\n').filter(l=>l.startsWith('node_cpu_seconds_total{'));
  for(const l of lines){const v=Number(l.trim().split(/\s+/).at(-1));if(Number.isFinite(v)){all+=v;if(/mode="idle"/.test(l))idle+=v;}}
  if(prevCpu&&all>prevCpu.all)cpu=100*(1-(idle-prevCpu.idle)/(all-prevCpu.all));if(lines.length)prevCpu={all,idle};
  highCpu=cpu!==null&&cpu>90?highCpu+1:0;samples.push({time:new Date().toISOString(),availableMiB:mib,cpuPercent:cpu===null?null:Math.round(cpu)});
  if(mib<150||highCpu>=3)throw Error(mib<150?'Low available memory':'Sustained high CPU');
 }catch(e){stopReason=e.message;if(child)child.kill('SIGINT');else throw e;}
}
await guard();await metrics();
const sessionFile='/private/tmp/sawaari-prod-ride-load-sessions.json',sessions=JSON.parse(readFileSync(sessionFile,'utf8'));
if(sessions.project!==ref||sessions.fixtureRun!==f.run||sessions.accounts.length!==100||sessions.accounts.some(s=>!s.refresh))throw Error('Synthetic sessions incomplete');
const byId=new Map(sessions.accounts.filter(s=>ids.has(s.id)).map(s=>[s.id,s]));
if(byId.size!==pairs*2)throw Error('Missing or duplicate synthetic sessions');
let chain=Promise.resolve(),lastRefresh=0;
async function tokenFor(id){
 const s=byId.get(id);if(!s)throw Error('Unknown account');
 if(s.expires-Date.now()/1000>45)return {token:s.token,expires:s.expires};
 if(s.inflight)return s.inflight;
 s.inflight=(async()=>{
  let release;const prior=chain;chain=new Promise(resolve=>{release=resolve});await prior;
  try{
   if(s.expires-Date.now()/1000>45)return {token:s.token,expires:s.expires};
   await sleep(Math.max(0,2200-(Date.now()-lastRefresh)));
   const client=createClient(base,anon,{auth:{persistSession:false,autoRefreshToken:false}});
   const v=check(await client.auth.refreshSession({refresh_token:s.refresh}),'synthetic refresh');lastRefresh=Date.now();
   if(v.user.id!==id)throw Error('Refreshed session identity mismatch');
   s.token=v.session.access_token;s.refresh=v.session.refresh_token;s.expires=v.session.expires_at;
   writeFileSync(sessionFile,JSON.stringify({project:ref,fixtureRun:f.run,accounts:sessions.accounts.map(({inflight,...a})=>a)}),{mode:0o600});
   return {token:s.token,expires:s.expires};
  }finally{release();}
 })();
 try{return await s.inflight}finally{delete s.inflight;}
}
const brokerSecret=randomBytes(24).toString('hex');
const completedIds=new Set();
const broker=createServer(async(req,res)=>{
 if(req.headers.authorization!==`Bearer ${brokerSecret}`){res.writeHead(403).end();return;}
 if(req.url==='/progress'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({completed:completedIds.size}));return;}
 if(/^\/completed\/[a-f0-9-]{36}$/.test(req.url||'')&&req.method==='POST'){completedIds.add(req.url.slice(11));res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({completed:completedIds.size}));return;}
 if(!/^\/token\/[a-f0-9-]{36}$/.test(req.url||'')||req.method!=='GET'){res.writeHead(403).end();return;}
 try{const value=await tokenFor(req.url.slice(7));res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(value));}
 catch(e){stopReason=`Session refresh: ${e.message}`;if(child)child.kill('SIGINT');res.writeHead(503).end();}
});
await new Promise((resolve,reject)=>{broker.on('error',reject);broker.listen(0,'127.0.0.1',resolve)});
await guard();await metrics();
const pickup={latitude:15.477,longitude:78.483},drop={latitude:15.478,longitude:78.484};
const quotes=check(await admin.from('google_route_quotes').insert(customers.map(c=>({customer_id:c.id,pickup_latitude:pickup.latitude,pickup_longitude:pickup.longitude,drop_latitude:drop.latitude,drop_longitude:drop.longitude,distance_meters:1200,duration_seconds:300,encoded_polyline:'??'}))).select('id,customer_id'),'synthetic quotes');
if(quotes.length!==pairs)throw Error('Quote preparation incomplete');
const file='/private/tmp/sawaari-prod-ride-load-fixture.json';
writeFileSync(file,JSON.stringify({project:ref,run,deadline:Date.now()+300000,customers:customers.map(c=>({id:c.id,quote:quotes.find(q=>q.customer_id===c.id)?.id})),captains:captains.map(c=>({id:c.id})),pickup,drop}),{mode:0o600});
writeFileSync('/private/tmp/sawaari-prod-ride-load-manifest.json',JSON.stringify({run,customerIds:customers.map(c=>c.id),captainIds:captains.map(c=>c.id),quotes},null,2),{mode:0o600});
try{await guard();}catch(e){broker.close();writeFileSync('/private/tmp/sawaari-prod-ride-load-result.json',JSON.stringify({run,rides:[],quotes,result:{code:1},stopReason:e.message,samples}),{mode:0o600});throw e;}
try{
 child=spawn('k6',['run','--quiet','--summary-export','/private/tmp/sawaari-prod-ride-load-summary.json','monitoring/load-test/production-k6-100/ride-load.js'],{stdio:'inherit',env:{...process.env,SUPABASE_ANON_KEY:anon,SAWAARI_PRODUCTION_TEST:'approved',SAWAARI_PAIRS:String(pairs),SAWAARI_BROKER:`http://127.0.0.1:${broker.address().port}`,SAWAARI_BROKER_SECRET:brokerSecret}});
 timer=setInterval(()=>void guard(),2000);metricsTimer=setInterval(()=>void metrics(),10000);
 const result=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',(code,signal)=>resolve({code,signal}));});
 clearInterval(timer);clearInterval(metricsTimer);child=null;broker.close();
 const off=await admin.from('captain_availability').update({is_online:false}).in('captain_id',captains.map(c=>c.id));if(off.error)throw Error(`Offline synthetic Captains: ${off.error.message}`);
 const rides=check(await admin.from('rides').select('id,status,customer_id,captain_id,pickup_address').in('customer_id',customers.map(c=>c.id)).like('pickup_address',`K6 TEST ${run}%`),'test rides');
 writeFileSync('/private/tmp/sawaari-prod-ride-load-result.json',JSON.stringify({run,rides,quotes,result,stopReason,samples},null,2),{mode:0o600});
 console.log(JSON.stringify({result,stopReason,rides:rides.length,completed:rides.filter(r=>r.status==='completed').length,memorySamples:samples.length}));
 if(stopReason||result.code!==0)process.exitCode=1;
}catch(e){clearInterval(timer);clearInterval(metricsTimer);broker.close();if(child)child.kill('SIGINT');await admin.from('captain_availability').update({is_online:false}).in('captain_id',captains.map(c=>c.id));throw e;}
