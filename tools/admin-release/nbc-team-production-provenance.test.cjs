'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {checkCandidatePaths,ASSETS}=require('./nbc-team-production-provenance.cjs');
test('Team deployment preflight allows only the four reviewed Admin assets, not a broad Hosting or rules release',()=>{
 assert.equal(ASSETS.length,4);assert(checkCandidatePaths(ASSETS.map(p=>'web/teyza-admin/public'+p)));
 for(const p of ['web/teyza-admin/public/admin.html','web/teyza-admin/public/js/unrelated.js','firestore.rules','firestore.indexes.json','firebase.json','web/app-first/public/index.html','mobile/app.js'])assert(!checkCandidatePaths([p]),p);
 assert(checkCandidatePaths(['services/teyza-mobile-v39/nbc-management.js','docs/release.md']));
});
