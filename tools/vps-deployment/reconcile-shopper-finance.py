#!/usr/bin/env python3
"""Read-only Paystack reconciliation for the dedicated Teyza shopper ledger.
Never initializes a payment, issues a refund, or transfers funds.
"""
import argparse,datetime,fcntl,http.client,json,os,re,stat,subprocess,time,urllib.parse
from pathlib import Path
SECRET=Path("/opt/teyza-registration-payment/private/paystack-secret")
STATES={"pending","processing","needs-attention","failed","processed"}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def sql(q):
 p=subprocess.run(["runuser","-u","postgres","--","psql","-X","-qAt","-w","-v","ON_ERROR_STOP=1","-d","teyza_staff","-f","-"],input=q.encode(),capture_output=True,timeout=30)
 need(p.returncode==0,"Reconciliation database operation failed")
 return p.stdout.decode().strip()
def ident(x):
 need(type(x) in (str,int) and re.fullmatch(r"[1-9][0-9]{0,19}",str(x)) is not None,"Invalid provider identifier")
 return str(x)
def money(x):
 need(type(x)==int and 0<=x<=5000000,"Invalid provider amount")
 return x
def quote(x):
 need(isinstance(x,str) and re.fullmatch(r"[A-Za-z0-9_-]+",x) is not None,"Unexpected database value")
 return "'"+x+"'"
def key():
 need(SECRET.is_file() and not SECRET.is_symlink() and SECRET.resolve()==SECRET,"Invalid credential path")
 for p in (SECRET,*SECRET.parents):
  s=p.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted credential path")
 need(stat.S_IMODE(SECRET.stat().st_mode)==0o600,"Invalid credential mode")
 s=SECRET.read_text().strip();need(re.fullmatch(r"sk_live_[A-Za-z0-9]{20,128}",s) is not None,"Live credential missing")
 return s
class Provider:
 def __init__(self,secret):self.secret=secret;self.calls=0
 def get(self,path,params):
  need(path in ("/refund","/settlement","/transaction") or re.fullmatch(r"/settlement/[1-9][0-9]{0,19}/transactions",path),"Unexpected provider route")
  need(self.calls<120,"Reconciliation request budget reached");self.calls+=1
  c=http.client.HTTPSConnection("api.paystack.co",timeout=12)
  try:
   c.request("GET",path+"?"+urllib.parse.urlencode(params),headers={"Authorization":"Bearer "+self.secret,"Accept":"application/json"})
   res=c.getresponse();raw=res.read(4000001)
   need(res.status==200 and len(raw)<=4000000,"Provider read failed: HTTP "+str(res.status))
   x=json.loads(raw);need(isinstance(x,dict) and x.get("status") is True and isinstance(x.get("data"),list),"Unexpected provider list")
   return x
  finally:c.close()
 def pages(self,path,params):
  seen=set();previous_total=None
  for page in range(1,21):
   x=self.get(path,{**params,"perPage":100,"page":page});rows=x["data"];meta=x.get("meta")
   need(len(rows)<=100,"Invalid page size")
   for row in rows:
    need(isinstance(row,dict),"Invalid provider row")
    i=ident(row.get("id"));need(i not in seen,"Duplicate provider record across pages");seen.add(i)
    yield row
   if isinstance(meta,dict) and type(meta.get("pageCount"))==int:
    total=meta.get("total");count=meta["pageCount"]
    need(meta.get("page")==page and 0<=count<=20 and (count>=page or count==0 and page==1 and not rows),"Inconsistent provider pagination")
    if type(total)==int:
     need(total>=0 and (previous_total is None or previous_total==total),"Provider list changed during scan");previous_total=total
    if page>=count:
     if previous_total is not None:need(len(seen)==previous_total,"Incomplete provider pagination")
     return
   else:
    # Some documented refund responses omit metadata. Read until an empty
    # page rather than assume a short page proves the complete history.
    if not rows:return
  raise RuntimeError("Provider pagination limit reached")
def refund_result(rows,tx,amount):
 processed=0;ids=[];active=set()
 for x in rows:
  transaction=x.get("transaction");transaction=transaction.get("id") if isinstance(transaction,dict) else transaction
  need(ident(transaction)==tx and x.get("domain")=="live" and x.get("currency")=="ZAR","Refund transaction binding differs")
  i=ident(x.get("id"));need(i not in ids,"Duplicate refund")
  ids.append(i);n=money(x.get("amount"));need(0<n<=amount,"Refund amount differs")
  status=x.get("status");need(status in STATES,"Unknown refund status")
  if status=="processed":processed+=n
  else:active.add(status)
 need(processed<=amount,"Refund total exceeds original payment")
 if processed==amount:
  need(not active.intersection({"pending","processing","needs-attention"}),"Conflicting refund state")
  return "processed",processed,ids
 if "needs-attention" in active:return "needs_attention",processed,ids
 if "processing" in active:return "processing",processed,ids
 if "pending" in active:return "pending",processed,ids
 if processed:return "partial",processed,ids
 if "failed" in active:return "failed",0,ids
 return "none",0,ids
def settlement_result(provider,p):
 tx=ident(p["provider_transaction_id"]);sub=ident(p["subaccount_id"])
 # The provider's documented subaccount filter identifies the payout account.
 # A matching transaction must also be found inside the payout itself.
 paid=datetime.datetime.fromisoformat(p["paid_at"].replace("Z","+00:00"))
 start=(paid-datetime.timedelta(days=1)).astimezone(datetime.timezone.utc).isoformat()
 matches=[]
 for s in provider.pages("/settlement",{"subaccount":sub,"from":start}):
  if s.get("domain")!="live" or s.get("currency")!="ZAR":continue
  sid=ident(s["id"])
  provided=s.get("subaccount")
  if isinstance(provided,dict):provided=provided.get("id")
  if provided is not None:need(ident(provided)==sub,"Settlement account binding differs")
  state=s.get("status");need(state in ("success","pending","processing","failed"),"Unknown settlement state")
  for row in provider.pages("/settlement/"+sid+"/transactions",{}):
   if ident(row["id"])!=tx:continue
   need(row.get("reference")==p["reference"] and row.get("domain")=="live" and row.get("currency")=="ZAR" and money(row.get("amount"))==p["amount_cents"],"Settlement transaction binding differs")
   matches.append(("settled" if state=="success" else "failed" if state=="failed" else "pending",sid))
 successful=[v for v in matches if v[0]=="settled"]
 need(len(successful)<=1,"Multiple successful payouts for same payment")
 if successful:return successful[0]
 pending=[v for v in matches if v[0]=="pending"]
 need(len(pending)<=1,"Multiple pending payouts for same payment")
 if pending:return pending[0]
 if matches:return "failed",matches[-1][1]
 return "not_found",None
def process(provider,p):
 oid=p["order_id"];tx=ident(p["provider_transaction_id"]);amount=money(p["amount_cents"])
 need(re.fullmatch(r"[0-9a-f-]{36}",oid) is not None and re.fullmatch(r"TZO-[a-f0-9]{32}",p["reference"]) is not None,"Invalid local payment")
 state,cents,ids=refund_result(provider.pages("/refund",{"transaction":tx,"currency":"ZAR"}),tx,amount)
 # A previously verified payout remains verified; refund history is independent.
 if p.get("settlement_state")=="settled":
  settlement,sid="settled",ident(p["settlement_id"])
 else:settlement,sid=settlement_result(provider,p)
 arr="ARRAY["+(",".join(quote(i) for i in ids))+"]::text[]"
 args=",".join((quote(oid)+"::uuid",quote(tx),quote(state),str(cents),arr,quote(settlement),quote(sid) if sid else "NULL"))
 need(sql("SELECT teyza_registration.shopper_financial_record("+args+");")=="t","Financial evidence changed; independent review required")
 return state,settlement
def main():
 need(os.geteuid()==0,"Root required")
 p=argparse.ArgumentParser();p.add_argument("--order");p.add_argument("--limit",type=int,default=10);p.add_argument("--self-test",action="store_true");a=p.parse_args()
 if a.self_test:
  x={"id":123,"transaction":456,"domain":"live","currency":"ZAR","amount":1500,"status":"processed"}
  assert refund_result([x],"456",1500)==("processed",1500,["123"])
  assert refund_result([x],"456",2000)==("partial",1500,["123"])
  assert refund_result([{**x,"status":"pending"}],"456",1500)[0]=="pending"
  try:refund_result([x,x],"456",1500)
  except RuntimeError:pass
  else:raise RuntimeError("Duplicate refund fixture failed")
  try:refund_result([{**x,"transaction":999}],"456",1500)
  except RuntimeError:pass
  else:raise RuntimeError("Wrong transaction fixture failed")
  class Fake:
   def pages(self,path,params):
    if path=="/settlement":
     assert params["subaccount"]=="77"
     return iter([{"id":11,"domain":"live","currency":"ZAR","status":"success"}])
    return iter([{"id":456,"reference":"TZO-"+"a"*32,"domain":"live","currency":"ZAR","amount":1500}])
  assert settlement_result(Fake(),{"provider_transaction_id":"456","subaccount_id":77,"paid_at":"2026-12-13T10:00:00+00:00","reference":"TZO-"+"a"*32,"amount_cents":1500})==("settled","11")
  print("PASS: full/partial/pending refund, duplicate and wrong binding rejection, matched seller payout.")
  return
 need(1<=a.limit<=20,"Invalid batch size")
 extra=""
 if a.order:
  need(re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}",a.order) is not None,"Invalid order ID")
  extra=" AND p.order_id="+quote(a.order)+"::uuid"
 raw=sql("SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb)::text FROM (SELECT p.order_id,p.reference,p.provider_transaction_id,p.amount_cents,p.subaccount_id,p.paid_at,f.settlement_state,f.settlement_id FROM teyza_registration.shopper_order_payments p LEFT JOIN teyza_registration.shopper_financial_reconciliation f USING(order_id) WHERE p.environment='live' AND p.provider_transaction_id IS NOT NULL AND p.state IN ('paid','refund_review','refunded')"+extra+" ORDER BY f.checked_at NULLS FIRST,p.order_id LIMIT "+str(a.limit)+") q;")
 rows=json.loads(raw);need(isinstance(rows,list),"Invalid ledger response")
 if not rows:print("SHOPPER_RECONCILIATION_COMPLETE: no paid shopper orders; no provider requests.");return
 provider=Provider(key());errors=0
 for row in rows:
  try:
   result=process(provider,row);print(row["order_id"]+": refund="+result[0]+" payout="+result[1],flush=True)
  except (RuntimeError,ValueError,TypeError,KeyError,OSError,http.client.HTTPException) as e:
   errors+=1;print(row["order_id"]+": REVIEW REQUIRED ("+ (str(e) if type(e) is RuntimeError else type(e).__name__)+")",flush=True)
 print("SHOPPER_RECONCILIATION_COMPLETE: "+str(len(rows)-errors)+" recorded; "+str(errors)+" require review; "+str(provider.calls)+" GET requests; no provider writes.",flush=True)
 if errors:raise SystemExit(1)
if __name__=="__main__":
 try:
  with open("/run/lock/teyza-shopper-reconciliation.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);main()
 except (RuntimeError,OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
