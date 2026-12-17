// Staging only: re-establish sessions for existing registered synthetic users.
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const ref='jhfjcujaspnkxznwytmb',base=`https://${ref}.supabase.co`;
const users=[['4acedc74-236f-41c0-ab45-f2e1b1c35085','customer'],['bbefd616-dcaa-4131-8d9a-1bd0f0cb5aa9','customer'],['f69127b9-16d6-45b6-8c88-8e98d24094c1','captain'],['133a269e-a357-4c6f-b6b5-bcb09889b223','captain'],['3aa206a1-a070-471e-919c-189593573688','captain']];
const keys=JSON.parse(execFileSync('supabase',['projects','api-keys','--project-ref',ref,'--reveal','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const service=keys.find(x=>x.name==='service_role')?.api_key, anon=keys.find(x=>x.name==='anon')?.api_key;if(!service||!anon)throw Error('Missing staging credentials');
const admin=createClient(base,service,{auth:{persistSession:false,autoRefreshToken:false}});
const check=(r,label)=>{if(r.error)throw Error(`${label}: ${r.error.message}`);return r.data};
const accounts=[];
for(const [id,role] of users){
 const user=check(await admin.auth.admin.getUserById(id),'get test user').user;
 if(user.user_metadata?.purpose!=='sawaari_staging_load_test'||!user.user_metadata?.full_name?.startsWith('Load Test ')||!user.phone)throw Error('Unexpected staging identity');
 const roles=check(await admin.from('user_app_roles').select('app_variant').eq('user_id',id),'get role');
 if(roles.length!==1||roles[0].app_variant!==role)throw Error('Unexpected role');
 const password=randomBytes(24).toString('base64url');
 check(await admin.auth.admin.updateUserById(id,{password}),'reset test-only password');
 const client=createClient(base,anon,{auth:{persistSession:false,autoRefreshToken:false}});
 const login=check(await client.auth.signInWithPassword({phone:user.phone,password}),'sign in');
 if(login.user.id!==id)throw Error('Incorrect session identity');
 accounts.push({id,role,token:login.session.access_token});
}
const pickup={latitude:15.477,longitude:78.483},drop={latitude:15.478,longitude:78.484};
const quote=check(await admin.from('google_route_quotes').insert({customer_id:accounts[0].id,pickup_latitude:pickup.latitude,pickup_longitude:pickup.longitude,drop_latitude:drop.latitude,drop_longitude:drop.longitude,distance_meters:1200,duration_seconds:300,encoded_polyline:'??'}).select('id').single(),'create staged synthetic quote');
writeFileSync('/private/tmp/sawaari-staging-complete-fixture.json',JSON.stringify({project:ref,accounts,quote:quote.id,pickup,drop}),{mode:0o600});
console.log('Five existing isolated staging identities signed in; one synthetic route quote created');
