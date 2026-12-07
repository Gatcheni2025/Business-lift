#!/usr/bin/env python3
"""Pure patch for the already installed full Admin portal. Not an installer."""
ACTIONS=['attestations','grant','list','view','review','membership-status','final-list','final-decide']
def one(source,old,new):
    if source.count(old)!=1:raise RuntimeError('Unexpected source anchor: '+old[:100])
    return source.replace(old,new,1)
def patch_admin(gateway,app,index,panel,ui):
    completion='src="/admin/staff-v72-completion-pilot.js"' in index
    imported="const {makeCompletionAdmin}=require('./synthetic-completion-service.cjs');" if completion else "const {makeIdentityReview}=require('./owner-intake-service.cjs');"
    instance=" const completionReview=makeCompletionAdmin(db);" if completion else " const ownerIdentityReview=makeIdentityReview(db);"
    gateway=one(gateway,imported,imported+"\nconst {makeReviewClient}=require('./public-review-transport.cjs');")
    gateway=one(gateway,instance,instance+"\n const genuineReview=makeReviewClient();")
    routes=','.join("'/admin/registrations/real/"+a+"'" for a in ACTIONS)
    gateway=one(gateway,"   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){",
      "   }else if(req.method==='POST'&&["+routes+"].includes(req.url)){\n"
      "      const id=await auth.session(token);requireAdmin(id);result=await genuineReview(id,token,req.url.split('/').pop(),await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');\n"
      "   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){")
    previous='completion-pilot' if completion else 'owner-review'
    previous_route="'/admin/staff-v72-"+previous+".js':['app-"+previous+".js','text/javascript; charset=utf-8']"
    gateway=one(gateway,previous_route,previous_route+",'/admin/staff-v72-real-review.js':['app-real-review.js','text/javascript; charset=utf-8']")
    reset="resetOwnerIntake();resetCompletionPilot();" if completion else "resetOwnerIntake();"
    load="loadVerification(0);loadOwnerIntake(0);loadCompletionPilot();" if completion else "loadVerification(0);loadOwnerIntake(0);"
    app=one(app,reset,reset+"resetRealReview();")
    app=one(app,load,load+"loadRealReview(0);")
    index=one(index,'<section id="verify-detail" hidden>',panel+'\n<section id="verify-detail" hidden>')
    index=one(index,'src="/admin/staff-v72-'+previous+'.js"','src="/admin/staff-v72-real-review.js"')
    return gateway,app+'\n'+ui,index
