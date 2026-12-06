#!/usr/bin/env python3
"""Pure source patcher for the already installed V7.2 verification portal.
Not a production installer. Source anchors must each match once.
"""
def one(source,old,new):
    if source.count(old)!=1:
        raise RuntimeError('Unexpected source anchor: '+old[:100])
    return source.replace(old,new,1)

def patch_sources(gateway,app,index,panel,ui):
    gateway=one(gateway,"const {makeVerification}=require('./verification.cjs');",
        "const {makeVerification}=require('./verification.cjs');\nconst {makeIdentityReview}=require('./owner-intake-service.cjs');")
    gateway=one(gateway," const verification=makeVerification(db);",
        " const verification=makeVerification(db);\n const ownerIdentityReview=makeIdentityReview(db);")
    gateway=one(gateway,"   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){",
        "   }else if(req.method==='POST'&&req.url==='/admin/registrations/identity/list'){\n"
        "      const id=await auth.session(token);requireAdmin(id);result=await ownerIdentityReview(id,token,'list',await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');\n"
        "   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){")
    gateway=one(gateway,"'/admin/staff-v72-verification.js':['app-verification.js','text/javascript; charset=utf-8']",
        "'/admin/staff-v72-verification.js':['app-verification.js','text/javascript; charset=utf-8'],'/admin/staff-v72-owner-review.js':['app-owner-review.js','text/javascript; charset=utf-8']")
    app=one(app,"function resetVerification(){","function resetVerification(){\n resetOwnerIntake();")
    app=one(app,"if(panel==='business-verification')loadVerification(0);",
        "if(panel==='business-verification'){loadVerification(0);loadOwnerIntake(0);}")
    # Existing verification detail and form stay unchanged.
    index=one(index,'<section id="verify-detail" hidden>',panel+'\n<section id="verify-detail" hidden>')
    index=one(index,'src="/admin/staff-v72-verification.js"','src="/admin/staff-v72-owner-review.js"')
    return {'gateway.cjs':gateway,'app-owner-review.js':app+'\n'+ui,'index.html':index}
