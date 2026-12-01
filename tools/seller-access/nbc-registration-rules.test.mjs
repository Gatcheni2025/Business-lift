import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {prepareCandidate,checkedLiveRules,RULESET} from './nbc-registration-rules.mjs';
const source=fs.readFileSync(new URL('./nbc-reviewed-live.fixture.rules',import.meta.url),'utf8');
test('Only two NBC predicates are added; ordinary permissions and other bytes are preserved',()=>{
 // Construct representations from LF, not from the platform's checkout bytes.
 const lf=source.replace(/\r\n/g,'\n');
 const crlf=lf.replace(/\n/g,'\r\n');
 for(const original of [source,lf,crlf,lf+'\n',crlf+'\r\n']){
  const next=prepareCandidate(original);
  const guard=/\r?\n          && request\.auth\.token\.get\('teyzaNbcOnboarding', false\) != true/g;
  assert.equal([...next.matchAll(guard)].length,2);
  assert.equal(next.replaceAll(guard,''),original);
 }
});
test('Reject unreviewed source, altered predicates, repeated transformation and wrong live hash or ruleset',()=>{
 for(const changed of [source.replace('allow list: if false','allow list: if true'),source+'match /x/{id} { allow read: if true; }',prepareCandidate(source)])assert.throws(()=>prepareCandidate(changed));
 assert.throws(()=>checkedLiveRules({rulesetName:'unreviewed'},{source:{files:[{content:source}]}}));
 assert.throws(()=>checkedLiveRules({rulesetName:RULESET},{source:{files:[{content:source+'\n// deliberately altered hash'}]}}));
 const malformed=source.replace(/\r\n/g,'\n').replace(/\n/g,'\r\r\n');
 assert.throws(()=>prepareCandidate(malformed));
});
