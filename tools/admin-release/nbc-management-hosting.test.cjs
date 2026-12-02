'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {TARGETS,verifyScope,validApprovalScope,buildFiles,parseArgs,compareBaselineAsset,normalizeEol}=require('./nbc-management-hosting.cjs');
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

test('Inherited HTML and CSS allow only CRLF/LF equivalence; updated JS stays byte exact',()=>{
 const a=Buffer.from('<html>\n<script src="admin.js?v=original"></script>\n</html>\n'),win=Buffer.from(a.toString().replace(/\n/g,'\r\n'));
 for(const p of ['/admin.html','/assets/teyza-app-admin.css']){
  const same=compareBaselineAsset(p,a,a);assert.equal(same.pass,true);assert.equal(same.exact,true);assert.equal(same.lineEndingsOnly,false);
  const row=compareBaselineAsset(p,win,a);assert.equal(row.pass,true);assert.equal(row.exact,false);assert.equal(row.lineEndingsOnly,true);assert.equal(row.firstDifferentLine,null);assert.equal(row.normalizedLiveGitBlob,row.expectedGitBlob);
 }
 for(const p of ['/js/teyza-app-admin.js','/js/teyza-operations.js','/js/teyza-business-acquisition.js'])assert.equal(compareBaselineAsset(p,win,a).pass,false);
 for(const changed of [Buffer.from(a.toString().replace('original','unreviewed')),Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),a]),Buffer.from(a.toString().replace('</html>',' </html>')),Buffer.from(a.toString().replace('\n','\r')),Buffer.concat([a,Buffer.from('extra')])])assert.equal(compareBaselineAsset('/admin.html',changed,a).pass,false);
 assert.equal(compareBaselineAsset('/admin.html',Buffer.from(a.toString().replace('original','changed')),a).firstDifferentLine,2);
 assert.deepEqual(normalizeEol(Buffer.from([0xff,0x0d,0x0a,0x00])),Buffer.from([0xff,0x0a,0x00]));
});
