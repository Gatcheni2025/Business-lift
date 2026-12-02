'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {probes,controls,decode,functionView,TARGETS}=require('./nbc-production-readiness.cjs');
test('All probes are production-pinned plan-only queries; work queue preserves both equality filters',()=>{
 const p=probes();assert(p.length>=20);for(const [_,q] of p){assert(q.parent.startsWith('/projects/business-lift-3c19c/databases/(default)/documents'));assert.deepEqual(q.body.explainOptions,{analyze:false});assert(q.body.structuredQuery.limit>0);}
 const work=p.find(([n])=>n==='Assigned open work')[1].body.structuredQuery;
 assert.deepEqual(work.where.compositeFilter.filters.map(x=>x.fieldFilter.field.fieldPath),['assignedTo','status']);
 assert.equal(work.orderBy[0].field.fieldPath,'__name__');
});
test('Control summary suppresses identifiers and does not treat absent controls as enabled',()=>{
 const decoded=decode({mapValue:{fields:{enabled:{booleanValue:true},entries:{arrayValue:{values:[{mapValue:{fields:{sender:{stringValue:'PRIVATE-SENDER'},uid:{stringValue:'PRIVATE-UID'},active:{booleanValue:false}}}}]}}}}});
 const d=controls({manualSenders:decoded,whatsappInbox:{centralNumber:'27798261972',phoneNumberId:'12345678',prospectIds:['PRIVATE-PROSPECT'],consultantUids:['PRIVATE-UID']}});
 assert.equal(d.manualSenders.entries,1);assert.equal(d.manualSenders.active,0);assert(!d.scope.operationalPilotEnabled);
 assert(!JSON.stringify(d).includes('PRIVATE'));assert(!JSON.stringify(d).includes('12345678'));
});
test('Worker readiness requires active function, exact trigger, required bindings and same configured Meta number ID',()=>{
 const n='teyzaNbcWhatsAppReply',spec=TARGETS[n],id='12345678';
 const good={state:'ACTIVE',serviceConfig:{environmentVariables:{TEYZA_WHATSAPP_PHONE_NUMBER_ID:id,UNRELATED:'PRIVATE'},secretEnvironmentVariables:spec.secrets.map(k=>({key:k,secret:k,version:'1'}))},eventTrigger:{eventType:spec.event,eventFilters:[{attribute:'document',value:spec.document},{attribute:'database',value:'(default)'}]}};
 assert(functionView(n,good,id).ready);assert(!functionView(n,good,'87654321').ready);assert(!functionView(n,null,id).ready);
 assert(!functionView(n,{...good,eventTrigger:{...good.eventTrigger,eventType:'wrong'}},id).ready);assert(!JSON.stringify(functionView(n,good,id)).includes('PRIVATE'));
});

test('Production operational team control is included in redacted readiness inventory',()=>{const d=controls({scope:{enforce:true,operationalTeam:{enabled:true,consultantUids:['PRIVATE-UID']}}});assert.equal(d.scope.operationalTeamEnabled,true);assert.equal(d.scope.teamAllowedCount,1);assert(!JSON.stringify(d).includes('PRIVATE-UID'));});

test('Predeploy outbox read is bounded to a single status-only result and never returns content in report',()=>{const {outboxProbe}=require('./nbc-production-readiness.cjs');const q=outboxProbe();assert.equal(q.body.structuredQuery.from[0].collectionId,'teyzaNbcWhatsAppOutbox');assert.equal(q.body.structuredQuery.limit,1);assert.deepEqual(q.body.structuredQuery.select.fields,[{fieldPath:'status'}]);assert.deepEqual(q.body.structuredQuery.where.fieldFilter.value.arrayValue.values,[{stringValue:'queued'},{stringValue:'sending'}]);});
