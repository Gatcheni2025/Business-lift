'use strict';
const path=require('node:path');
const {connect}=require('./firebase-client.cjs');
const {overlay,registrationRoutes,patch,rollback}=require('./hosting-patch.cjs');

const accountFiles=['/business-register.html','/business-app.html','/assets/business-account.css',
 '/js/business-account.mjs','/js/business-account-core.mjs','/js/business-app.mjs'];
const entryFiles=['/register.html','/for-shop-owners.html','/claim.html','/js/listing-claim.mjs','/download.html'];
const root=path.resolve(__dirname,'../../web/app-first/public');
function registrationConfig(original){
 const config=structuredClone(original||{});
 config.redirects=[...registrationRoutes.map(glob=>({glob,location:'/business-register.html',statusCode:302})),
  ...(config.redirects||[]).filter(r=>!registrationRoutes.includes(r.glob))];
 return config;
}
function phaseOptions(phase){
 if(!['stage','activate'].includes(phase))throw Error('Unknown business website rollout phase.');
 return {root,backupPath:path.resolve('teyza-business-account-'+phase+'-backup.json'),
  releaseLabel:'TEYZA-BUSINESS-ACCOUNT-'+phase,
  message:phase==='stage'?'Stage seller sign-in and mobile app handoff':'Route seller registrations to the Business Account Centre',
  buildFiles(source,before){
   const account=overlay(source,accountFiles);
   if(phase==='stage')return account;
   for(const [p,content] of account)if(before.get(p)!==content.hash)
    throw Error('Stage and verify the current Business Account Centre before activating seller links: '+p);
   return overlay(source,entryFiles);
  },
  configure:phase==='stage'?config=>structuredClone(config||{}):registrationConfig};
}
async function main(mode){
 if(mode==='--check'){
  for(const [phase,files] of [['stage',accountFiles],['activate',entryFiles]]){
   for(const [p,file] of overlay(root,files))console.log(phase,p,file.hash);
  }
  return;
 }
 if(!['--stage','--activate','--rollback-stage','--rollback-activate'].includes(mode))
  throw Error('Choose --check, --stage, --activate, --rollback-stage or --rollback-activate.');
 const options={...phaseOptions(mode.split('-').at(-1)),client:await connect()};
 if(mode.startsWith('--rollback-'))await rollback(options);else await patch(options);
}
if(require.main===module)main(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={phaseOptions};
