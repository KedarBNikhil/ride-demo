import {execFileSync,spawn} from 'node:child_process';
const ref='jhfjcujaspnkxznwytmb';
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const key=keys.find(k=>k.name==='anon')?.api_key;if(!key)throw Error('Missing staging anon key');
const child=spawn('k6',['run','--quiet','monitoring/load-test/staging-complete-ride/smoke.js'],{stdio:'inherit',env:{...process.env,SUPABASE_ANON_KEY:key,SAWAARI_STAGING_ONLY:'yes'}});
const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve)});process.exitCode=code;
