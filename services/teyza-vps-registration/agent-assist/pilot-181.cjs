'use strict';
const {createHash,randomBytes}=require('node:crypto');
const {createTrial181,terms}=require('./trial-181.cjs');
const {trialStore}=require('./trial-store-181.cjs');
function zeroOnlyPilot(pool){
 const pg=trialStore(pool);
 const call=async(db,name,args)=>(await db.query('SELECT trial181.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS v',args)).rows[0]?.v;
 return {
  scoped:async uid=>{const v=await call(pool,'scoped',[uid]);if(typeof v!=='boolean')throw Error('Pilot unavailable');return v;},
  async owner(request){
   // Keep the ticket, consent and cancellation in the same locked transaction.
   let tx;
   const store={transaction:(id,run)=>pg.transaction(id,async(state,db)=>{tx=db;return run(state);})};
   const cards={domain:'live_zero_only',
    async begin(input){
     const token=randomBytes(32).toString('hex'),digest=createHash('sha256').update(token).digest('hex');
     const issued=await call(tx,'issue',[input.intake,input.uid,input.setup,digest,input.consentedAt]);
     if(issued!==true)throw Error('Check your previous card setup before retrying');
     return 'https://teyza.co.za/membership/trial-test#'+token;
    },
    async cancel(setup){if(await call(tx,'cancel',[setup])!==true)throw Error('Cancellation unavailable');},
    async read(setup){
     const v=await call(tx,'status',[setup]);
     return v?{...v,domain:'live',verifiedEmail:true,purpose:'ADD_CARD',currency:'ZAR',amount:0,
      active:true,reusable:true,recurringConsent:true,terms,verified:true}:null;
    }
   };
   const snapshot=({uid,digest})=>call(pool,'snapshot',[uid,digest]);
   return createTrial181({cards,store,snapshot,verify:(p,d)=>require('./geo-181.cjs').checkLocation(p,d,async(p,g)=>call(tx,'nearby',[p.id,g.latitude,g.longitude]))}).owner(request);
  }
 };
}
module.exports={zeroOnlyPilot};
