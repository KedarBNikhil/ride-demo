// Authenticate synthetic accounts gradually and retain renewable sessions privately.
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const ref='wgvzmgyyoboyxdusoent',base=`https://${ref}.supabase.co`,f=JSON.parse(readFileSync('monitoring/load-test/production-k6-100/credentials.json','utf8'));
const file='/private/tmp/sawaari-prod-ride-load-sessions.json';
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const key=keys.find(k=>k.name==='anon')?.api_key;if(!key||f.project!==ref||f.accounts.length!==100)throw Error('Invalid fixture');
const state=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{project:ref,fixtureRun:f.run,accounts:[]};
if(state.project!==ref||state.fixtureRun!==f.run)throw Error('Unexpected session file');
const completed=new Set(state.accounts.map(a=>a.id));
for(const a of f.accounts){
 if(completed.has(a.id))continue;
 const client=createClient(base,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const result=await client.auth.signInWithPassword({email:a.email,password:a.password});
 if(result.error)throw Error(`Synthetic sign-in stopped: ${result.error.message}`);
 const s=result.data.session,u=result.data.user;
 if(!s||u.id!==a.id||u.user_metadata?.purpose!=='sawaari_reusable_production_load_test'||u.user_metadata?.run!==f.run)throw Error('Synthetic identity mismatch');
 state.accounts.push({id:a.id,role:a.role,token:s.access_token,refresh:s.refresh_token,expires:s.expires_at});
 writeFileSync(file,JSON.stringify(state),{mode:0o600});
 if(state.accounts.length%20===0)console.log(`Prepared ${state.accounts.length}/100 renewable synthetic sessions`);
 await new Promise(resolve=>setTimeout(resolve,3000));
}
console.log('All 100 renewable sessions prepared');
