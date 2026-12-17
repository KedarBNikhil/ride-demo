// Starts only the bounded read-only k6 scenario and stops on monitoring failures.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const ref='wgvzmgyyoboyxdusoent', base=`https://${ref}.supabase.co`;
let fixture='/private/tmp/sawaari-k6-100-session-fixture-20261216.json';
const mode=process.argv[2]; if(!['smoke','full'].includes(mode))throw Error('Choose smoke or full');
const state=JSON.parse(readFileSync(fixture,'utf8'));
if(state.project!==ref||state.accounts?.length!==100)throw Error('100 test sessions required');
if(state.accounts.some(a=>!a.refresh_token || !a.expires_at))throw Error('Renewable synthetic sessions required');
if(mode==='smoke'){
  // Exercise refresh explicitly. The first two users must be signed in again before the full run.
  state.accounts[0].expires_at=1;state.accounts[1].expires_at=1;
  fixture='/private/tmp/sawaari-k6-100-smoke-fixture-20261216.json';
  writeFileSync(fixture,JSON.stringify(state),{mode:0o600});
}
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(x=>x.name==='service_role')?.api_key,anon=keys.find(x=>x.name==='anon')?.api_key;
if(!service||!anon)throw Error('Required credentials unavailable');
const report=`/private/tmp/sawaari-k6-${mode}-summary-20261216.json`, metrics=[];
let stopReason=null, child=null, timer=null, checking=false, previousCpu=null, highCpuSamples=0;
async function sample(){
 if(checking)return;checking=true;
 try{
  const r=await fetch(`${base}/customer/v1/privileged/metrics`,{headers:{Authorization:`Basic ${Buffer.from(`service_role:${service}`).toString('base64')}`},signal:AbortSignal.timeout(9000)});
  if(!r.ok)throw Error(`metrics HTTP ${r.status}`);
  const txt=await r.text();
  const read=name=>{const m=txt.match(new RegExp(`^${name}(?:\\{[^\\n]*\\})?\\s+([0-9.eE+-]+)`, 'm'));return m?Number(m[1]):null;};
  const available=read('node_memory_MemAvailable_bytes'),total=read('node_memory_MemTotal_bytes');
  if(!Number.isFinite(available)||!Number.isFinite(total)||total<=0)throw Error('Memory metrics unavailable');
  const cpuLines=txt.split('\n').filter(line=>line.startsWith('node_cpu_seconds_total{'));
  let cpu=null;
  if(cpuLines.length){
    let all=0,idle=0;for(const line of cpuLines){const value=Number(line.trim().split(/\s+/).at(-1));if(!Number.isFinite(value))continue;all+=value;if(/mode="idle"/.test(line))idle+=value;}
    if(previousCpu && all>previousCpu.all)cpu=100*(1-(idle-previousCpu.idle)/(all-previousCpu.all));
    previousCpu={all,idle};
    highCpuSamples=cpu!==null&&cpu>90?highCpuSamples+1:0;
  }
  metrics.push({time:new Date().toISOString(),availableMiB:Math.round(available/1048576),totalMiB:Math.round(total/1048576),cpuPercent:cpu===null?null:Math.round(cpu)});
  if(available<150*1048576)throw Error('Available memory below 150 MiB');
  if(highCpuSamples>=3)throw Error('CPU above 90% for three samples');
 }catch(e){stopReason=e.message;if(child)child.kill('SIGINT');else throw e;}
 finally{checking=false;}
}
await sample();
const env={...process.env,SAWAARI_PRODUCTION_READONLY:'yes',SAWAARI_TEST_FIXTURE:fixture,SUPABASE_ANON_KEY:anon,SAWAARI_SMOKE:mode==='smoke'?'yes':'no'};
child=spawn('k6',['run','--summary-export',report,'monitoring/load-test/production-k6-100/readonly.js'],{env,stdio:'inherit'});
timer=setInterval(()=>void sample(),10000);
const result=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',(code,signal)=>resolve({code,signal}));});
clearInterval(timer);
writeFileSync(`/private/tmp/sawaari-k6-${mode}-monitor-20261216.json`,JSON.stringify({metrics,stopReason,result},null,2),{mode:0o600});
console.log(JSON.stringify({mode,...result,stopReason,samples:metrics.length,minAvailableMiB:Math.min(...metrics.map(x=>x.availableMiB)),report}));
if(stopReason||result.code!==0)process.exitCode=1;
