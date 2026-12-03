import test from 'node:test';import assert from 'node:assert/strict';import {cents,statementRows} from './public/js/teyza-operations-model.mjs';
test('Rand input is converted exactly and rejects malformed or fractional-cent entries',()=>{assert.equal(cents('99'),9900);assert.equal(cents('99.50'),9950);for(const v of ['0','-2','99.999','1e3','NaN','1,000','<script>'])assert.throws(()=>cents(v));});
test('Statement descriptions are plain cell values, never interpolated as HTML',()=>{const rows=statementRows([{createdAt:1000,description:'<img onerror=alert(1)>',debitCents:9900,balanceCents:9900}]);assert.equal(rows[0][1],'<img onerror=alert(1)>');assert.equal(rows[0].length,7);});

test('Admin agent approval identifies Firebase account and requires inspected documents',async()=>{
 const {readFileSync}=await import('node:fs');
 const script=readFileSync(new URL('./public/js/teyza-field-admin.js',import.meta.url),'utf8');
 assert(script.includes('Agent sign-in: '));
 assert(script.includes('Account ID ending '));
 assert(script.includes('Approve this exact agent account'));
 assert(script.includes('Open the current ID/passport and CV before approving'));
 assert(script.includes("api('agent_admin_profile_decide'"));
 assert(script.includes('Check approval on work.html'));
});

test('Prepared invitation copy requires a genuine matching code, exact claim link, short store links and current expiry',async()=>{
 const {readFileSync}=await import('node:fs');
 const source=readFileSync(new URL('./public/js/teyza-business-acquisition.js',import.meta.url),'utf8');
 const {validatePreparedListingDraft,listingInvitationExample}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const code='SYNTHETIC_REFERENCE_01',now=Date.now(),claim='https://teyza.co.za/claim.html#'+code;
 const d={purpose:'listing_offer',channel:'whatsapp',sender:'+27820000001',recipient:'+27820000002',code,expiresAt:now+3600000,subject:'Synthetic offer',text:['Hi Synthetic Shop,','Use ref *'+code+'* before your invitation expires.','Claim your free listing: '+claim,'Android: https://teyza.co.za/a.html','iPhone: https://teyza.co.za/i.html'].join('\n\n')};
 assert.equal(code.length,22);assert.equal(validatePreparedListingDraft(d,'whatsapp',now),claim);
 assert.equal(validatePreparedListingDraft({...d,channel:'email'},'email',now),claim);
 for(const bad of [{...d,code:'placeholder'},{...d,expiresAt:now},{...d,text:d.text.replace(claim,claim+'X')},{...d,text:d.text.replace('Use ref *'+code+'*','Use ref [generated on preparation]')},{...d,text:d.text+'\n[generated on preparation]'},{...d,recipient:''},{...d,channel:'email'}])assert.throws(()=>validatePreparedListingDraft(bad,'whatsapp',now));
 assert.throws(()=>validatePreparedListingDraft({...d,channel:'email',subject:''},'email',now));
 const sample=listingInvitationExample({name:'Synthetic Shop'},true);
 assert(!sample.includes('[generated on preparation]'));assert(!sample.includes('claim.html#'));assert.throws(()=>validatePreparedListingDraft({...d,text:sample},'whatsapp',now));
});
