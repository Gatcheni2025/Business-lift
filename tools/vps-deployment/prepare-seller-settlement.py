#!/usr/bin/env python3
"""Prepare an independent seller settlement review ledger; card checkout stays off.

A Paystack subaccount must already exist and be verified. No provider write,
subscription, charge, bank validation request or transfer is made by this tool.
The private root operator must independently match consent and bank evidence.
"""
import argparse
import datetime
from decimal import Decimal, InvalidOperation
import fcntl
import getpass
import hashlib
import hmac
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys
import unicodedata
import uuid

MANAGER=Path("/opt/teyza-growth-admin")
LAUNCH=MANAGER/"prepare-commercial-launch.py"
LAUNCH_PIN="9666fd93af5bafd43dd6c67a9100f0daad2f1479"
ROOT=Path("/opt/teyza-seller-settlement-review")
KEY=ROOT/"fingerprint-key"
ENTRY=ROOT/"prepare-seller-settlement.py"
SQL_COMMIT="669181de619e3fc8d524a4ff38ed2280e0f0f849"
SQL_PIN="6871b343af54db7fdb1eb0f90de4d12506ab0b7b"
SQL_REL="services/teyza-vps-registration/commerce/009_seller_settlement_review.sql"
SIG="teyza_registration.seller_settlement_review_record(text,text,bigint,text,text,text,integer,timestamptz,uuid,text,boolean)"
ROLES=("teyza_real_review","teyza_staff_app","teyza_commerce_api","teyza_commerce_payment","teyza_commerce_moderator")
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(raw):
    return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def private(path,pin=None,mode=0o600):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Untrusted private file: "+path.name)
    for p in (path,*path.parents):
        st=p.stat();need(st.st_uid==0 and not st.st_mode&0o022,"Untrusted private path")
    need(stat.S_IMODE(path.stat().st_mode)==mode,"Unexpected file permissions")
    raw=path.read_bytes()
    if pin:need(blob(raw)==pin,"Pinned private source mismatch")
    return raw
def load():
    private(LAUNCH,LAUNCH_PIN)
    spec=importlib.util.spec_from_file_location("commercial",LAUNCH)
    launch=importlib.util.module_from_spec(spec);spec.loader.exec_module(launch)
    return launch.load_growth()

def code(v):
    return isinstance(v,str) and re.fullmatch(r"ACCT_[A-Za-z0-9]{1,100}",v) is not None
def text_norm(v):
    need(isinstance(v,str) and 1<=len(v)<=200 and not any(unicodedata.category(c).startswith("C") for c in v),"Invalid bank or holder name")
    result=" ".join(unicodedata.normalize("NFKC",v).casefold().split())
    need(bool(result),"Empty bank or holder name")
    return result
def bps(v):
    need(type(v) in (int,float,str,Decimal),"Invalid provider commission")
    try:n=Decimal(str(v))*100
    except InvalidOperation:raise RuntimeError("Invalid provider commission")
    need(n.is_finite() and 0<=n<=10000 and n==n.to_integral_value(),"Invalid provider commission")
    return int(n)
def provider_get(secret,subaccount):
    need(code(subaccount),"Invalid Paystack subaccount code")
    need(re.fullmatch(r"sk_live_[A-Za-z0-9]{20,128}",secret),"Live provider credential unavailable")
    conn=http.client.HTTPSConnection("api.paystack.co",timeout=20)
    try:
        conn.request("GET","/subaccount/"+subaccount,headers={"Authorization":"Bearer "+secret,"Accept":"application/json"})
        r=conn.getresponse();raw=r.read(1000001)
        need(r.status==200 and len(raw)<=1000000,"Paystack subaccount read HTTP "+str(r.status))
        obj=json.loads(raw)
        need(isinstance(obj,dict) and obj.get("status") is True and isinstance(obj.get("data"),dict),"Provider read not accepted")
        return obj["data"]
    finally:conn.close()
def evidence(p,subaccount,business,holder,bank,number,commission,key):
    need(isinstance(key,bytes) and len(key)==32,"Settlement fingerprint key unavailable")
    need(isinstance(p,dict) and code(subaccount) and p.get("subaccount_code")==subaccount
       and p.get("domain")=="live" and p.get("currency")=="ZAR" and p.get("active") is True and p.get("is_verified") is True
       and p.get("settlement_schedule")=="AUTO" and p.get("product")=="collection"
       and type(p.get("id")) is int and 0<p["id"]<2**63
       and type(p.get("integration")) is int and p["integration"]>0
       and type(p.get("managed_by_integration")) is int and p["managed_by_integration"]==p["integration"]
       and type(p.get("bank")) is int and p["bank"]>0,"Subaccount is not independently verified, active, live ZAR collection settlement")
    need(isinstance(number,str) and re.fullmatch(r"[0-9]{5,20}",number) and p.get("account_number")==number,
       "Provider account number does not match independent owner evidence")
    need(text_norm(p.get("business_name"))==text_norm(business),"Provider business name does not match approved Teyza business")
    need(text_norm(p.get("account_name"))==text_norm(holder),"Provider account holder does not match independent bank evidence")
    need(text_norm(p.get("settlement_bank"))==text_norm(bank),"Provider bank does not match independent bank evidence")
    charge=bps(p.get("percentage_charge"))
    need(charge==bps(commission),"Provider commission differs from owner's agreed rate")
    canonical={"domain":"live","currency":"ZAR","id":p["id"],"code":subaccount,"integration":p["integration"],
       "bank":p["bank"],"bankName":text_norm(bank),"holder":text_norm(holder),"account":number,
       "business":text_norm(business),"commissionBps":charge,"settlement":"AUTO"}
    def fingerprint(label,data):
        return hmac.new(key,label+b"\0"+json.dumps(data,sort_keys=True,separators=(",",":"),ensure_ascii=True).encode(),hashlib.sha256).hexdigest()
    return {"providerId":p["id"],"providerFingerprint":fingerprint(b"provider-v1",canonical),
            "bankFingerprint":fingerprint(b"bank-v1",{"bank":p["bank"],"account":number}),
            "last4":number[-4:],"commissionBps":charge}

def schema(g):
    m=g.m
    sql=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","100000",
      "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+SQL_COMMIT+"/"+SQL_REL],timeout=50).stdout
    need(blob(sql)==SQL_PIN,"Settlement review source differs")
    exists=m.psql("SELECT (to_regclass('teyza_registration.seller_settlement_reviews') IS NOT NULL)::int,(to_regprocedure('"+SIG+"') IS NOT NULL)::int")
    if exists=="0|0":m.command(m.PSQL+["-w","-f","-"],data=sql,timeout=45)
    else:need(exists=="1|1","Partial settlement schema; manual review required")
    body=re.search(rb"CREATE FUNCTION teyza_registration\.seller_settlement_review_record\(.*?AS \$fn\$(.*?)\$fn\$;",sql,re.S)
    need(body is not None,"Unexpected settlement review function source")
    check=m.psql("SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),(NOT p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND p.proconfig=ARRAY['search_path=pg_catalog, teyza_registration, teyza, pg_temp'] AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner))::text FROM pg_proc p WHERE p.oid='"+SIG+"'::regprocedure")
    need(check==hashlib.sha256(body.group(1)).hexdigest()+"|true","Settlement review function body or permissions differ")
    need(m.psql("SELECT (c.relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner))::text FROM pg_class c WHERE c.oid='teyza_registration.seller_settlement_reviews'::regclass")=="true","Settlement table must remain private")
    for role in ROLES:
        need(m.psql("SELECT (has_table_privilege('"+role+"','teyza_registration.seller_settlement_reviews','SELECT,INSERT,UPDATE,DELETE') OR has_function_privilege('"+role+"','"+SIG+"','EXECUTE'))::text")=="false","Unexpected settlement runtime privilege")
    print("PRIVATE SELLER SETTLEMENT REVIEW SCHEMA: VERIFIED",flush=True)

def status(g):
    result=json.loads(g.m.psql("""SELECT jsonb_build_object(
       'approvedActiveSellingAccounts',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_selling_active(a.registration_id)),
       'recordedSettlementReviews',(SELECT count(*) FROM teyza_registration.seller_settlement_reviews),
       'activeReviewedAccounts',(SELECT count(*) FROM teyza_registration.seller_settlement_reviews s WHERE s.revoked_at IS NULL AND teyza_registration.commerce_selling_active(s.registration_id)),
       'cardCheckoutEnabled',false)::text"""))
    print("SELLER SETTLEMENT READINESS:",json.dumps(result,sort_keys=True),flush=True)

def install(g):
    pay=g.duration.verified_live()
    schema(g)
    if not os.path.lexists(ROOT):ROOT.mkdir(mode=0o700)
    need(not ROOT.is_symlink() and g.m.root_path(ROOT)==ROOT and stat.S_IMODE(ROOT.stat().st_mode)==0o700,"Untrusted settlement review directory")
    if not os.path.lexists(KEY):
        need(g.m.psql("SELECT count(*) FROM teyza_registration.seller_settlement_reviews")=="0","Existing settlement fingerprints require original key")
        g.m.write_private(KEY,secrets.token_bytes(32))
    need(len(private(KEY))==32,"Invalid existing settlement fingerprint key")
    own=Path(__file__).resolve()
    data=private(own)
    if not os.path.lexists(ENTRY):g.m.write_private(ENTRY,data)
    else:need(private(ENTRY)==data,"Existing settlement review manager differs")
    need(g.duration.verified_live()==pay,"Existing live payment service changed")
    status(g)
    print("SETTLEMENT REVIEW MANAGER:",ENTRY,flush=True)
    print("NO PROVIDER WRITES, CHARGES OR CARD CHECKOUT ACTIVATION",flush=True)

def literal(s):
    need(isinstance(s,str) and "\x00" not in s,"Invalid review argument")
    return "'"+s.replace("'","''")+"'"
def valid_uuid(v):
    try:return str(uuid.UUID(v))==v
    except (TypeError,AttributeError,ValueError):return False

def record(g,registration,subaccount):
    need(sys.stdin.isatty() and sys.stderr.isatty(),"Interactive private VPS terminal required")
    need(valid_uuid(registration) and code(subaccount),"Invalid business or subaccount identifier")
    key=private(KEY)
    reg=literal(registration)
    info=json.loads(g.m.psql("SELECT coalesce((SELECT jsonb_build_object('business',a.record#>>'{business,name}','selling',teyza_registration.commerce_selling_active(a.registration_id)) FROM teyza_registration.applications a WHERE registration_id="+reg+" AND a.status='approved'),'{}'::jsonb)::text"))
    need(info.get("selling") is True and isinstance(info.get("business"),str),"First verified active selling subscription is required")
    print("Review only. Obtain documented owner consent and independently verify the actual bank proof before proceeding.",flush=True)
    print("Approved business:",info["business"],flush=True)
    reviewer=input("Independent active Admin login email: ").strip()
    need(re.fullmatch(r"[^@\s]{1,128}@[^@\s]{1,125}",reviewer) is not None,"Invalid Admin email")
    consent=input("Reference UUID of separately retained documented owner consent: ").strip()
    need(valid_uuid(consent),"Valid documented consent reference UUID required")
    bank=getpass.getpass("Bank name from independent bank evidence (hidden): ")
    holder=getpass.getpass("Account holder from independent bank evidence (hidden): ")
    number=getpass.getpass("Account number from independent bank evidence (hidden): ")
    commission=input("Owner-agreed platform percentage already configured in Paystack (e.g. 0): ").strip()
    need(input("Confirmed owner consent, ownership, bank proof and approved commission? Type VERIFIED: ")=="VERIFIED","Independent verification not confirmed")
    secret=g.live.trusted(g.duration.stage.SECRET,mode=0o600).decode().strip()
    p=provider_get(secret,subaccount)
    checked=datetime.datetime.now(datetime.timezone.utc).isoformat()
    e=evidence(p,subaccount,info["business"],holder,bank,number,commission,key)
    # Only keyed fingerprints, last four digits and audit metadata enter SQL.
    sql="SET standard_conforming_strings=on;\nSELECT teyza_registration.seller_settlement_review_record("+",".join([
      reg,literal(subaccount),str(e["providerId"]),literal(e["providerFingerprint"]),literal(e["bankFingerprint"]),
      literal(e["last4"]),str(e["commissionBps"]),literal(checked)+"::timestamptz",literal(consent)+"::uuid",
      literal(reviewer),"true"])+")::text;\n"
    # Pass SQL via stdin rather than the process argument list.
    out=g.m.command(g.m.PSQL+["-qAt","-w","-f","-"],data=sql.encode(),timeout=20).stdout.decode().strip()
    result=json.loads(out.splitlines()[-1])
    need(result.get("status")==200 and result.get("result",{}).get("cardCheckoutEnabled") is False,"Settlement review not accepted; no existing binding overwritten")
    print("SELLER SETTLEMENT REVIEW RECORDED; CARD CHECKOUT REMAINS LOCKED",flush=True)
    status(g)

def main():
    ap=argparse.ArgumentParser();ap.add_argument("operation",choices=["install","status","review"]);ap.add_argument("--business");ap.add_argument("--subaccount")
    a=ap.parse_args();os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    g=load()
    if a.operation=="review":
        need(a.business and a.subaccount,"Business UUID and existing Paystack subaccount code required")
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if a.operation=="install":install(g)
        elif a.operation=="status":status(g)
        else:record(g,a.business,a.subaccount)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,IndexError,InvalidOperation,subprocess.TimeoutExpired,http.client.HTTPException) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
