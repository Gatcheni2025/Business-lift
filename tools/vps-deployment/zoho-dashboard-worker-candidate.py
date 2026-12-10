"""Exact source transformation for the already-pinned Brevo/Zoho worker.
No installation, secrets, database changes, or provider calls in this module."""
def candidate(helper,legacy,installed):
 expected=helper.worker_candidate(legacy)
 helper.need(installed==expected,"Unexpected live Brevo worker")
 changes=(
  (helper.NEW_PROVIDER,helper.NEW_PROVIDER+b"const dual=require('./zoho-dashboard-transport.cjs').transport({zoho:inbox,brevo:mail,value:(...args)=>value(...args),log:m=>console.error(m)});"),
  (helper.NEW_ACCEPT,b"const d=await dual.sendBusiness(job,a);status='accepted';providerId=d.providerId;mailId=d.mailId;"),
  (helper.NEW_FINISH,b"if(await value('SELECT teyza.mail_v6_dashboard_finish($1,$2,$3,$4) AS value',[job.id,status,providerId,mailId])!==true)throw Error('Reserved send completion not confirmed');"),
  (helper.NEW_MAIN,helper.NEW_MAIN.replace(b"Promise.resolve(run()).finally",b"Promise.resolve(run()).then(()=>dual.runTest()).finally",1)),
 )
 for old,new in changes:expected=helper.replace(expected,old,new)
 return expected
