#!/usr/bin/env python3
def one(s,a,b):
    if s.count(a)!=1:raise RuntimeError('Unexpected deployed Admin source anchor: '+a[:80])
    return s.replace(a,b,1)
def patch_admin(gateway,app,index,panel,ui):
    gateway=one(gateway,"'/admin/registrations/real/final-decide'","'/admin/registrations/real/final-decide','/admin/registrations/real/finance'")
    app=one(app,'function resetRealReview(){','function resetRealReview(){\n clearTeyzaFinance();')
    # Load only on explicit refresh, rather than compete with the private
    # evidence queue for the two available concurrent review requests.
    index=one(index,'<section id="real-business-review" hidden class="panel">','<section id="real-business-review" hidden class="panel">\n'+panel)
    return gateway,app+'\n'+ui,index
