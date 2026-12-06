import test from 'node:test';
import assert from 'node:assert/strict';
import {claimChoices,claimSelection} from './registration-claim.mjs';
const id='ovt_'+'a'.repeat(64);
test('Show Claim my business only from a completed server search',()=>{
 assert.throws(()=>claimChoices({schema:1,searchCompleted:false,candidates:[]}));
 const model=claimChoices({schema:1,searchCompleted:true,reviewRequired:true,candidates:[{
  placeId:id,name:'Example Market',address:'1 Example Road',distanceM:20,suggested:true}]});
 assert.equal(model.candidates[0].button,'Claim my business');
 assert.throws(()=>claimSelection(model,id,false));
 assert.deepEqual(claimSelection(model,id,true),{kind:'existing',placeId:id,ownerAuthorityDeclared:true});
 assert.match(model.reviewMessage,/Admin must verify/);
});
