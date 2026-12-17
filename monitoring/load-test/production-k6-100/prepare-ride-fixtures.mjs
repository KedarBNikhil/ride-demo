// Prepares labeled synthetic onboarding for the requested number of test Captains.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const ref='wgvzmgyyoboyxdusoent', f=JSON.parse(readFileSync('monitoring/load-test/production-k6-100/credentials.json','utf8'));
const count=Number(process.argv[2]);if(f.project!==ref||!Number.isInteger(count)||count<1||count>50)throw Error('Invalid input');
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(x=>x.name==='service_role')?.api_key;if(!service)throw Error('Missing service credential');
const a=createClient(`https://${ref}.supabase.co`,service,{auth:{persistSession:false,autoRefreshToken:false}});
const check=(r,name)=>{if(r.error)throw Error(`${name}: ${r.error.message}`);return r.data};
const captains=f.accounts.filter(x=>x.role==='captain').slice(0,count);
for(const [i,c] of captains.entries()){
 const u=check(await a.auth.admin.getUserById(c.id),'identity').user;
 if(u.email!==c.email||u.user_metadata?.purpose!=='sawaari_reusable_production_load_test'||u.user_metadata?.run!==f.run)throw Error('Synthetic identity mismatch');
 let app=check(await a.from('captain_onboarding_applications').select('id,status,full_name').eq('user_id',c.id).maybeSingle(),'application');
 if(!app){app=check(await a.from('captain_onboarding_applications').insert({user_id:c.id,full_name:`SYNTHETIC TEST ${f.run} ${i}`,preferred_language:'en',vehicle_type:'bike',payout_method:'upi',payout_details:{upi_id:'synthetic-test@invalid'},status:'approved',reviewed_at:new Date().toISOString(),review_note:'SYNTHETIC TEST ONLY'}).select('id,status,full_name').single(),'create synthetic application');}
 if(app.status!=='approved'||!app.full_name.startsWith('SYNTHETIC TEST '))throw Error('Unexpected existing application');
 const existing=check(await a.from('captain_onboarding_documents').select('document_type,verification_status').eq('user_id',c.id),'test docs');
 const missing=['license','rc','aadhar'].filter(type=>!existing.some(d=>d.document_type===type));
 if(missing.length)check(await a.from('captain_onboarding_documents').insert(missing.map(type=>({application_id:app.id,user_id:c.id,document_type:type,storage_path:`synthetic/${f.run}/${c.id}/${type}-front`,back_storage_path:`synthetic/${f.run}/${c.id}/${type}-back`,verification_status:'verified',verified_at:new Date().toISOString(),review_note:'SYNTHETIC TEST; NO ACTUAL DOCUMENT'}))),'synthetic doc records');
 const docs=check(await a.from('captain_onboarding_documents').select('document_type,verification_status').eq('user_id',c.id),'verify docs');
 if(docs.length!==3||docs.some(d=>d.verification_status!=='verified'))throw Error('Synthetic document eligibility invalid');
 if((i+1)%10===0||i+1===count)console.log(`Prepared ${i+1}/${count} synthetic Captain fixtures`);
}
