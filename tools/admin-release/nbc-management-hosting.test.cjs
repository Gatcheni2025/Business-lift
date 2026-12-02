'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {TARGETS,verifyScope,validApprovalScope,buildFiles,parseArgs}=require('./nbc-management-hosting.cjs');
test('Five exact managed assets; other 165 hashes and hosting settings must be preserved',()=>{
 const before=new Map([...TARGETS.map(p=>[p,'old'+p]),...Array.from({length:165},(_,i)=>['/unrelated'+i,'old'+i])]);
 const files=buildFiles(p=>Buffer.from('candidate '+p)),after=new Map(before);
 for(const [p,f] of files)after.set(p,f.hash);
 assert.doesNotThrow(()=>verifyScope(before,after,files,{rewrites:[]},{rewrites:[]}));
 assert.throws(()=>verifyScope(before,new Map([...after,['/unrelated0','changed']]),files,{},{}));
 assert.throws(()=>verifyScope(before,after,files,{rewrites:[]},{rewrites:[{glob:'**'}]}));
 assert.throws(()=>verifyScope(before,after,new Map([...files,['/unrelated0',{hash:'changed'}]]),{},{}));
});
test('Accept permanent approval directory with existing approved employees; reject old pilot and invalid directories',()=>{
 const s={enforce:true,operationalTeam:{enabled:true,geographyPolicy:'admin-reviewed-provinces-v2',consultantUids:['one','two']}};
 assert(validApprovalScope(s));assert(validApprovalScope({...s,operationalTeam:{...s.operationalTeam,consultantUids:[]}}));
 assert(!validApprovalScope({...s,operationalPilot:{enabled:true}}));assert(!validApprovalScope({...s,enforce:false}));
 assert(!validApprovalScope({...s,operationalTeam:{...s.operationalTeam,consultantUids:['one','one']}}));
 assert(!validApprovalScope({...s,operationalTeam:{...s.operationalTeam,consultantUids:Array.from({length:51},(_,i)=>'u'+i)}}));
});

test('Accept the exact CLI invocations without an extra placeholder; fail closed without confirmation',()=>{
 const folder='C:\\Users\\PC\\Teyza-NBC-Release-Evidence',confirm='--confirm-five-hosting-files-only';
 const argv=(...args)=>['node','nbc-management-hosting.cjs',...args].slice(2);
 assert.deepEqual(parseArgs(argv('--check',folder)),{mode:'--check',folder});
 assert.deepEqual(parseArgs(argv('--publish',folder,confirm)),{mode:'--publish',folder});
 for(const args of [[],['--check'],['--check',folder,'extra'],['--publish',folder],['--publish',folder,'RELEASE'],['--publish',folder,confirm,'extra'],['--check',''],['--check','--publish'],['--publish',' ',confirm],['--other',folder]])assert.throws(()=>parseArgs(argv(...args)),/Use --check/);
});
