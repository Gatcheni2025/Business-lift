import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const PROJECT='business-lift-3c19c';
export const RULESET='projects/'+PROJECT+'/rulesets/0f907aae-553d-42d2-b60f-e475627bfcad';
export const SOURCE_HASH='196e7c5ee814a9f57bcad9b3254eb4b371c6ff0114de59ca2bbe2778320638e1';
const hash=source=>crypto.createHash('sha256').update(source,'utf8').digest('hex');
const fixturePath=new URL('./nbc-reviewed-live.fixture.rules',import.meta.url);
const normalize=source=>source.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/[ \t]+$/gm,'').trim();
export function prepareCandidate(source,{reviewFixture=fs.readFileSync(fixturePath,'utf8')}={}){
 // The immutable live ruleset/hash is verified by the caller; this second
 // guard matches the full operator-supplied reviewed transcript, ignoring
 // only line endings, BOM, and surrounding/trailing whitespace.
 if(normalize(source)!==normalize(reviewFixture))throw Error('Source does not match the reviewed live rules transcript.');
 const fragments=[
  'return request.auth != null && request.auth.uid == uid;',
  '&& request.auth.uid == sellerId'
 ];
 let output=source;
 const additions=[
  "return request.auth != null && request.auth.uid == uid\n          && request.auth.token.get('teyzaNbcOnboarding', false) != true;",
  "&& request.auth.uid == sellerId\n          && request.auth.token.get('teyzaNbcOnboarding', false) != true"
 ];
 const newline=source.includes('\r\n')?'\r\n':'\n';
 for(let i=0;i<fragments.length;i++){
  if(output.split(fragments[i]).length!==2)throw Error('Unexpected owner predicate. No candidate prepared.');
  output=output.replace(fragments[i],additions[i].replace(/\n/g,newline));
 }
 return output;
}
export function checkedLiveRules(release,ruleset){
 if(release?.rulesetName!==RULESET)throw Error('Active Firestore ruleset changed. Review again.');
 const files=ruleset?.source?.files;
 if(!Array.isArray(files)||files.length!==1||typeof files[0].content!=='string')throw Error('Unexpected live rules source.');
 const source=files[0].content;
 if(hash(source)!==SOURCE_HASH)throw Error('Unexpected live rules hash.');
 return source;
}
async function main(){
 const cliRoot=path.resolve(fileURLToPath(new URL('../admin-release/node_modules/firebase-tools/package.json',import.meta.url)));
 const require=createRequire(cliRoot);
 const {getGlobalDefaultAccount,setActiveAccount}=require('./lib/auth');
 const {requireAuth}=require('./lib/requireAuth');
 const {Client}=require('./lib/apiv2');
 const options={project:PROJECT,nonInteractive:true};
 const account=getGlobalDefaultAccount();if(account)setActiveAccount(options,account);
 await requireAuth(options);
 const client=new Client({urlPrefix:'https://firebaserules.googleapis.com',apiVersion:'v1'});
 const get=async p=>(await client.request({method:'GET',path:p,timeout:30000})).body;
 const releasePath='/projects/'+PROJECT+'/releases/cloud.firestore';
 const release=await get(releasePath);
 if(release.rulesetName!==RULESET)throw Error('Live ruleset changed.');
 const source=checkedLiveRules(release,await get('/'+RULESET));
 const candidate=prepareCandidate(source);
 if((await get(releasePath)).rulesetName!==RULESET)throw Error('Live rules changed during review.');
 const folder=path.join(os.homedir(),'Teyza-NBC-Release-Evidence','rules-'+Date.now());
 fs.mkdirSync(folder,{recursive:true});
 fs.writeFileSync(path.join(folder,'production-before.rules'),source,{flag:'wx',mode:0o600});
 fs.writeFileSync(path.join(folder,'registration-candidate.rules'),candidate,{flag:'wx',mode:0o600});
 const report={ruleset:RULESET,liveSha256:hash(source),candidateSha256:hash(candidate),reviewedPredicates:2,folder,scope:'LOCAL_ONLY',deployAuthorized:false};
 fs.writeFileSync(path.join(folder,'rules-review.json'),JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
 console.log(JSON.stringify(report,null,2));
 console.log('Two NBC-only guards prepared. All other source bytes preserved. No rules published.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error('Rules review stopped: '+e.message);process.exitCode=1;});
