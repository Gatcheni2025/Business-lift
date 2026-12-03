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

test('Manual voucher pilot requires operational province scope and never fabricates a Google Place ID',async()=>{
 const {readFileSync}=await import('node:fs');
 const source=readFileSync(new URL('./public/js/teyza-business-acquisition.js',import.meta.url),'utf8');
 const {manualVoucherTarget}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const values={name:'Tester',address:'10 Test Road',province:'KwaZulu-Natal',channel:'whatsapp'},scope={reviewedProvinceOnly:true,primary:'KwaZulu-Natal',provinces:['KwaZulu-Natal']};
 assert.deepEqual(manualVoucherTarget(values,scope,true),{business:{manualVoucher:true,name:'Tester',address:'10 Test Road'},area:{province:'KwaZulu-Natal',area:''},channel:'whatsapp'});
 assert.throws(()=>manualVoucherTarget(values,scope,false));
 assert.throws(()=>manualVoucherTarget(values,{...scope,reviewedProvinceOnly:false},true));
 assert.throws(()=>manualVoucherTarget({...values,province:'Gauteng'},scope,true));
 assert.throws(()=>manualVoucherTarget({...values,name:''},scope,true));
 assert.throws(()=>manualVoucherTarget({...values,channel:'sms'},scope,true));
 assert(!Object.hasOwn(manualVoucherTarget(values,scope,true).business,'placeId'));
 assert(source.includes('r.directListingAcceptancePilot===true'));
 assert(source.includes("p.manualVoucher===true?{}:{placeId:p.placeId}"));
});

test('Code-free introduction preview and server draft exclude voucher and claim link',async()=>{
 const {readFileSync}=await import('node:fs');
 const source=readFileSync(new URL('./public/js/teyza-business-acquisition.js',import.meta.url),'utf8');
 const {listingInvitationExample,validatePreparedIntroduction}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const caption=listingInvitationExample({name:'Synthetic Shop'},true);
 for(const phrase of ['Hi Synthetic Shop,','reach more customers near you','where selling is enabled','future business finance opportunities where available','giving away *R1,188 in free credit*','12 months of enhanced business listing after approval','reply to this message to receive your exclusive voucher','Android: https://teyza.co.za/a.html','iPhone: https://teyza.co.za/i.html','Reply STOP'])assert(caption.includes(phrase),phrase);
 assert(!/claim\.html|exclusive registration reference|Use ref \*|R99|R29|thousands of people/i.test(caption));
 const draft={purpose:'listing_introduction',channel:'whatsapp',sender:'+27820000001',recipient:'+27820000002',text:caption};
 assert.equal(validatePreparedIntroduction(draft,'whatsapp'),caption);
 for(const bad of [{...draft,code:'example'},{...draft,claimLink:'example'},{...draft,text:caption+'\nhttps://teyza.co.za/claim.html#example'},{...draft,purpose:'listing_offer'},{...draft,recipient:''}])assert.throws(()=>validatePreparedIntroduction(bad,'whatsapp'));
});
