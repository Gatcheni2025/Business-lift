#!/usr/bin/env python3
"""Pure candidate source integration. No live installation or configuration.
Keep accepted v8 files unchanged in GitHub for existing deployment archives.
"""
def one(source,old,new):
    if source.count(old)!=1:raise RuntimeError('Unexpected completion anchor: '+old[:100])
    return source.replace(old,new,1)
def patch_gateway(source):
    source=one(source,"const {createEvidenceLocation}=require('./pilot-evidence-location.cjs');","const {createEvidenceLocation}=require('./pilot-evidence-location.cjs');\nconst {createCompletion}=require('./synthetic-completion-service.cjs');")
    source=one(source,'service,fixtures,clock=Date.now','service,fixtures,completion=null,clock=Date.now')
    source=one(source,"   if(!['readiness','status','sample','upload','search','claim'].includes(action))return denied(404);",
      "   const completionActions={'completion-status':'status','completion-membership':'membership','completion-submit':'submit'};\n   const isCompletion=Object.hasOwn(completionActions,action);\n   if(isCompletion&&typeof completion!=='function')return denied(404);\n   if(!isCompletion&&!['readiness','status','sample','upload','search','claim'].includes(action))return denied(404);")
    source=one(source,"   const fields={status:[],sample:['slot'],search:['location'],claim:['searchId','kind','placeId','ownerAuthorityDeclared']}[action];",
      "   const fields={status:[],sample:['slot'],search:['location'],claim:['searchId','kind','placeId','ownerAuthorityDeclared'],'completion-status':[],'completion-membership':['mode','code','testOnly','revision'],'completion-submit':['testOnly','revision']}[action];")
    source=one(source,"   if(action==='sample'){","   if(isCompletion)return ok(await completion(completionActions[action],{idToken,input:body}));\n   if(action==='sample'){")
    source=one(source," const handle=createGateway({verify,allowedUidHash:hash,invitation,service,fixtures});",
      " const completion=createCompletion({db,verify,allowedUidHash:hash});\n const handle=createGateway({verify,allowedUidHash:hash,invitation,service,fixtures,completion});")
    return source
def patch_browser(source,identity,html):
    source="import {mountCompletion,checkedCompletion} from './registration-completion-pilot.mjs?v=9';\n"+source
    source=one(source,"  saveClaim:async(searchId,kind,placeId,ownerAuthorityDeclared)=>checkedDraft(await gated('claim',{searchId,kind,placeId,ownerAuthorityDeclared}))};",
      "  saveClaim:async(searchId,kind,placeId,ownerAuthorityDeclared)=>checkedDraft(await gated('claim',{searchId,kind,placeId,ownerAuthorityDeclared})),\n  completionStatus:async()=>checkedCompletion(await gated('completion-status',{})),\n  completionMembership:async input=>checkedCompletion(await gated('completion-membership',input)),\n  completionSubmit:async input=>checkedCompletion(await gated('completion-submit',input))};")
    source=one(source,"  test.addEventListener('click',()=>void run(find));",
      "  test.addEventListener('click',()=>void run(find));\n  if(draft.location){const next=el('section');void mountCompletion(next,{api,onStage}).catch(()=>{next.textContent='Test membership is not available. Your claim is saved.';});}")
    identity=one(identity,"registration-evidence-location-pilot.mjs?v=8","registration-evidence-location-pilot.mjs?v=9")
    identity=one(identity,"(step>=5?3:step>=3?2:Math.min(step,1))","(step>=6?4:step>=5?3:step>=3?2:Math.min(step,1))")
    identity=one(identity,"'STEP 6 · LOCATION AND BUSINESS CLAIM';}","step===5?'STEP 6 · LOCATION AND BUSINESS CLAIM':step===6?'STEP 7 · MEMBERSHIP AND VOUCHER':'STEP 8 · ADMIN TEST REVIEW';}")
    html=one(html,"registration-identity-pilot.mjs?v=8","registration-identity-pilot.mjs?v=9")
    html=one(html,"Private pilot only. The remaining registration steps are not yet open.","Private synthetic pilot only. No actual voucher redemption, payment or business approval.")
    return source,identity,html
def patch_admin(gateway,app,index,panel,ui):
    gateway=one(gateway,"const {makeIdentityReview}=require('./owner-intake-service.cjs');",
      "const {makeIdentityReview}=require('./owner-intake-service.cjs');\nconst {makeCompletionAdmin}=require('./synthetic-completion-service.cjs');")
    gateway=one(gateway," const ownerIdentityReview=makeIdentityReview(db);"," const ownerIdentityReview=makeIdentityReview(db);\n const completionReview=makeCompletionAdmin(db);")
    gateway=one(gateway,"   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){",
      "   }else if(req.method==='POST'&&['/admin/registrations/synthetic/list','/admin/registrations/synthetic/review'].includes(req.url)){\n      const id=await auth.session(token);requireAdmin(id);result=await completionReview(id,token,req.url.split('/').pop(),await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');\n   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){")
    gateway=one(gateway,"'/admin/staff-v72-owner-review.js':['app-owner-review.js','text/javascript; charset=utf-8']",
      "'/admin/staff-v72-owner-review.js':['app-owner-review.js','text/javascript; charset=utf-8'],'/admin/staff-v72-completion-pilot.js':['app-completion-pilot.js','text/javascript; charset=utf-8']")
    app=one(app,"function resetVerification(){\n resetOwnerIntake();","function resetVerification(){\n resetOwnerIntake();resetCompletionPilot();")
    app=one(app,"if(panel==='business-verification'){loadVerification(0);loadOwnerIntake(0);}","if(panel==='business-verification'){loadVerification(0);loadOwnerIntake(0);loadCompletionPilot();}")
    index=one(index,'<section id="verify-detail" hidden>',panel+'\n<section id="verify-detail" hidden>')
    index=one(index,'src="/admin/staff-v72-owner-review.js"','src="/admin/staff-v72-completion-pilot.js"')
    return gateway,app+'\n'+ui,index
