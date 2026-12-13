#!/usr/bin/env python3
"""Private Courier Guy live-rate onboarding. Quotes only; never creates shipments.
No app changes, no payment initiation, no PAXI contract assumptions.
"""
import argparse,decimal,getpass,http.client,json,os,re,stat,sys
from pathlib import Path

ROOT=Path("/etc/teyza-carriers")
KEY=ROOT/"courier-guy-live-key"
HOST="api.portal.thecourierguy.co.za"
ZONES={"Eastern Cape","Free State","Gauteng","KwaZulu-Natal","Limpopo","Mpumalanga","North West","Northern Cape","Western Cape"}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def secure_root():
 need(os.geteuid()==0,"Run as root")
 if not ROOT.exists():ROOT.mkdir(mode=0o700)
 s=ROOT.lstat();need(stat.S_ISDIR(s.st_mode) and s.st_uid==0 and stat.S_IMODE(s.st_mode)==0o700 and ROOT.resolve()==ROOT,"Carrier credential directory is not private")
def read_key():
 secure_root()
 s=KEY.lstat();need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and stat.S_IMODE(s.st_mode)==0o600 and KEY.resolve()==KEY,"Unsafe credential file")
 k=KEY.read_text().strip()
 need(10<=len(k)<=4096 and re.fullmatch(r"[!-~]+",k) is not None,"Invalid carrier credential")
 return k
def configure():
 secure_root()
 need(not os.path.lexists(KEY),"Credential already configured. Do not overwrite automatically.")
 need(sys.stdin.isatty(),"Use an interactive VPS terminal")
 k=getpass.getpass("Live Courier Guy API key (hidden): ").strip()
 need(10<=len(k)<=4096 and re.fullmatch(r"[!-~]+",k) is not None,"Invalid API key format")
 fd=os.open(KEY,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,"w") as f:f.write(k+"\n");f.flush();os.fsync(f.fileno())
 print("TCG_LIVE_KEY_STORED. No provider request made.")
def label(v,maxlen=160):
 need(isinstance(v,str) and 1<=len(v.strip())<=maxlen and all(ord(c)>=32 and ord(c)!=127 for c in v),"Invalid address or service text")
 return v.strip()
def positive(v,maximum):
 try:n=decimal.Decimal(str(v))
 except decimal.InvalidOperation:raise RuntimeError("Invalid parcel measurement")
 need(n.is_finite() and 0<n<=maximum and n.as_tuple().exponent>=-3,"Invalid parcel measurement")
 return float(n)
def address(title):
 print(title)
 a={k:label(input(prompt)) for k,prompt in (
 ("street_address","Street address: "),("local_area","Suburb: "),("city","Town/city: "),("zone","Province (full name): "),("code","Postal code: "))}
 need(a["zone"] in ZONES and re.fullmatch(r"[0-9]{4}",a["code"]) is not None,"Use South African province and four-digit postal code")
 kind=input("Address type (business/residential): ").strip().lower()
 need(kind in ("business","residential"),"Invalid address type")
 return {**a,"country":"ZA","type":kind}
def decimal_rate(v,field):
 need(isinstance(v,(int,str,decimal.Decimal)) and not isinstance(v,bool),"Invalid "+field+" type")
 try:n=decimal.Decimal(str(v))
 except decimal.InvalidOperation:raise RuntimeError("Invalid "+field+" amount")
 need(n.is_finite() and 0<n<=50000,"Invalid "+field+" amount")
 return n
def cents(v):
 n=decimal_rate(v,"VAT-inclusive rate")
 need(n*100==(n*100).to_integral_value(),"VAT-inclusive rate has fractional cents; compare with carrier portal")
 return int(n*100)
def safe_price(v):
 # Only numeric price fields are printed; never print the full provider response.
 if isinstance(v,(int,str,decimal.Decimal)) and not isinstance(v,bool):
  t=str(v)
  if len(t)<=64 and re.fullmatch(r"[+-]?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?",t):return t
 return None
def parse_rates(raw):
 need(isinstance(raw,dict) and isinstance(raw.get("rates"),list) and 0<len(raw["rates"])<=100,"Unrecognised or empty carrier rate contract")
 result=[];rejected=[];seen=set()
 for q in raw["rates"]:
  need(isinstance(q,dict) and isinstance(q.get("service_level"),dict),"Unrecognised service level contract")
  level=q["service_level"];code=label(level.get("code"),60);name=label(level.get("name"),160)
  need(re.fullmatch(r"[A-Za-z0-9 _-]{1,60}",code) is not None,"Invalid service code")
  need(code not in seen,"Ambiguous duplicate service rates");seen.add(code)
  try:
   amount=cents(q.get("rate"))
   # Ex-VAT amounts may have fractional cents. They are diagnostic only;
   # the carrier's gross rate must still be an exact positive cent amount.
   if "rate_excluding_vat" in q:
    net=decimal_rate(q["rate_excluding_vat"],"ex-VAT rate")
    need(net<=decimal.Decimal(amount)/100,"Invalid VAT relationship")
   result.append({"serviceCode":code,"serviceName":name,"currency":"ZAR","deliveryFeeCents":amount})
  except RuntimeError as e:
   rejected.append({"serviceCode":code,"rate":safe_price(q.get("rate")),"rate_excluding_vat":safe_price(q.get("rate_excluding_vat")),"reason":str(e)})
 return result,rejected
def quote():
 need(sys.stdin.isatty(),"Use an interactive VPS terminal")
 k=read_key()
 print("Enter actual dispatch and delivery addresses and one packed parcel. This calls live rates only; no shipment will be booked. Avoid using customer data unless authorized.")
 a=address("Collection address");b=address("Delivery address")
 need(a["street_address"]!=b["street_address"] or a["code"]!=b["code"],"Collection and delivery addresses must differ")
 p={k:positive(input(prompt),maxval) for k,prompt,maxval in (
 ("submitted_length_cm","Packed length (cm): ",300),("submitted_width_cm","Packed width (cm): ",300),
 ("submitted_height_cm","Packed height (cm): ",300),("submitted_weight_kg","Packed weight (kg): ",1000))}
 need(input("Send these parcel/address details to The Courier Guy for a live quote only? Type QUOTE: ")=="QUOTE","Quote cancelled")
 c=http.client.HTTPSConnection(HOST,timeout=25)
 try:
  c.request("POST","/rates",json.dumps({"collection_address":a,"delivery_address":b,"parcels":[p]}),{"Authorization":"Bearer "+k,"Accept":"application/json","Content-Type":"application/json"})
  res=c.getresponse();raw=res.read(2000001)
  need(res.status==200,"Live carrier quote rejected (HTTP "+str(res.status)+"); no booking attempted")
  need(len(raw)<=2000000,"Provider response too large")
  rates,rejected=parse_rates(json.loads(raw,parse_float=decimal.Decimal))
 finally:c.close()
 print("TCG_LIVE_RATE_RESPONSE",json.dumps(rates,ensure_ascii=True))
 if rejected:print("TCG_RATE_REVIEW_REQUIRED",json.dumps(rejected,ensure_ascii=True))
 need(bool(rates),"No exact positive VAT-inclusive rates; compare reported price fields with carrier portal")
 print("Quotes are not bookings or guaranteed final prices. No checkout or delivery activation.")
def self_test():
 assert cents("59.95")==5995
 def rate(gross,net,code="ECO"):
  return {"rate":gross,"rate_excluding_vat":net,"service_level":{"code":code,"name":"Economy"}}
 good,bad=parse_rates({"rates":[rate("100.00","86.956521739"),rate("115.00","100.00","EXP"),rate("0","0","ZERO"),rate("99.123","86.194","FRACTION")]})
 assert [r["deliveryFeeCents"] for r in good]==[10000,11500]
 assert [r["serviceCode"] for r in bad]==["ZERO","FRACTION"]
 assert bad[1]["rate"]=="99.123"
 assert parse_rates({"rates":[rate("100.00","101.00")]})[0]==[]
 for v in ("1.001","NaN","-1","0"):
  try:cents(v)
  except RuntimeError:pass
  else:raise RuntimeError("Invalid price fixture accepted")
 print("PASS: exact gross cents, fractional ex-VAT values, zero/fractional gross rejection and VAT relationship.")
if __name__=="__main__":
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["configure","quote","self-test"]);a=p.parse_args()
 try:os.umask(0o077);{"configure":configure,"quote":quote,"self-test":self_test}[a.operation]()
 except (RuntimeError,ValueError,OSError,TypeError,KeyError,http.client.HTTPException) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,file=sys.stderr);raise SystemExit(1)
