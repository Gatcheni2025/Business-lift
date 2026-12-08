#!/usr/bin/env python3
"""Publish separate owner-authorized storefront photos, never private evidence.
Existing Paystack, merchant, GPS and historical subscription logic is unchanged.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import stat
import struct
import subprocess
import sys
import tempfile
import time
import uuid

MANAGER=Path("/opt/teyza-growth-admin")
LAUNCH=MANAGER/"prepare-commercial-launch.py"
LAUNCH_PIN="9666fd93af5bafd43dd6c67a9100f0daad2f1479"
ROOT=Path("/opt/teyza-public-business-photos")
ENTRY=ROOT/"install-public-business-photos.py"
INBOX=Path("/root/teyza-public-photo-inbox")
READER=Path("/opt/teyza-approved-listings/approved-listings-runtime.cjs")
UNIT="teyza-approved-listings.service"
SOCKET=Path("/run/teyza-real-evidence/image.sock")
COMMIT="c458ef110f8e7d086ee7724cef056294bf5a483e"
P="services/teyza-vps-registration/"
PINS={
 "sql":(P+"commerce/010_public_business_photos.sql","e44c92ab746415f1f3d1ade2ef722759fdad03e8"),
 "reader":(P+"approved-listings-runtime.cjs","c7394398f063d365171c3ea9315ba4170b3da0e1"),
 "previous":(P+"039_public_listing_cards.sql","38e3c1e4e567bb4fc1e5156f1b7a925b036798f4")
}
OLD_READER="bc20f17977ef7be6622cae4a1dfba2da550fbad6"
TABLES=("public_business_photo_audit","public_business_photos")
MANAGE="public_business_photo_manage(text,text,bytea,uuid,text,text,boolean)"
READ="public_business_photo_read(text,text)"
FIELDS="listing_card_public_fields(text)"
UUID=r"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"
MAX_INPUT=10*1024*1024
MAX_OUTPUT=1048576
ROUTE="/public-business-logos/"
BLOCK=rb'''    location /public-business-logos/ { return 404; }
    location ~ "^/public-business-logos/[a-f0-9-]{36}-[a-f0-9]{64}[.]jpg$" {
        limit_except GET { deny all; }
        limit_req zone=teyza_approved_listings burst=20 nodelay;
        limit_req_status 429;
        proxy_connect_timeout 3s;
        proxy_read_timeout 12s;
        proxy_http_version 1.1;
        proxy_set_header Connection close;
        proxy_set_header Authorization "";
        proxy_set_header Cookie "";
        proxy_pass http://127.0.0.1:8794;
        access_log off;
    }
'''
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(b):return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def load():
    need(LAUNCH.is_file() and not LAUNCH.is_symlink() and LAUNCH.resolve()==LAUNCH,"Unexpected commercial manager")
    for p in (LAUNCH,*LAUNCH.parents):
        st=p.stat();need(st.st_uid==0 and not st.st_mode&0o022,"Untrusted commercial manager")
    need(stat.S_IMODE(LAUNCH.stat().st_mode)==0o600 and blob(LAUNCH.read_bytes())==LAUNCH_PIN,"Existing commercial manager source differs")
    spec=importlib.util.spec_from_file_location("commercial",LAUNCH)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    return mod.load_growth()
def source(m,key):
    relative,pin=PINS[key]
    data=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",
      "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+COMMIT+"/"+relative],timeout=50).stdout
    need(blob(data)==pin,"Pinned public photo source differs: "+key)
    return data
def candidate(raw):
    if BLOCK in raw:
        need(raw.count(BLOCK)==1 and raw.count(ROUTE.encode())==2,"Unexpected public photo route duplication")
        return raw
    need(ROUTE.encode() not in raw,"Unexpected existing public photo route")
    anchors=list(re.finditer(rb"(?m)^[ \t]*location = /api/registration/v1/approved-listings \{",raw))
    need(len(anchors)==1,"Existing approved-listings route not recognized")
    i=anchors[0].start()
    segment=raw[i:i+1600]
    need(b"proxy_pass http://127.0.0.1:8794;" in segment and b"teyza_approved_listings" in segment,"Unexpected approved-listings proxy")
    return raw[:i]+BLOCK+raw[i:]
def function_body(sql,name):
    pat=rb"CREATE(?: OR REPLACE)? FUNCTION teyza_registration\."+name.encode()+rb"\(.*?AS \$fn\$(.*?)\$fn\$;"
    matches=re.findall(pat,sql,re.S)
    need(len(matches)==1,"Unexpected photo function source: "+name)
    return hashlib.sha256(matches[0]).hexdigest()
def body_hash(m,signature):
    return m.psql("SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='teyza_registration."+signature+"'::regprocedure")
def schema(m,sql,previous):
    exists=m.psql("SELECT "+",".join("(to_regclass('teyza_registration."+n+"') IS NOT NULL)::int" for n in TABLES)+
      ",(to_regprocedure('teyza_registration."+MANAGE+"') IS NOT NULL)::int,(to_regprocedure('teyza_registration."+READ+"') IS NOT NULL)::int")
    if exists=="0|0|0|0":
        need(body_hash(m,FIELDS)==function_body(previous,"listing_card_public_fields"),"Existing card projection differs; no schema change")
        m.command(m.PSQL+["-w","-f","-"],data=sql,timeout=45)
    else:need(exists=="1|1|1|1","Partial public photo schema")
    for sig in (MANAGE,READ,FIELDS):
        need(body_hash(m,sig)==function_body(sql,sig.split("(")[0]),"Public photo function body differs: "+sig)
    for name in TABLES:
        need(m.psql("SELECT (relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='teyza_registration."+name+"'::regclass")=="true","Public photo table permissions differ")
    for role in ("teyza_approved_listing_reader","teyza_real_review","teyza_staff_app","teyza_commerce_api","teyza_commerce_payment","teyza_commerce_moderator"):
        allowed="true" if role=="teyza_approved_listing_reader" else "false"
        need(m.psql("SELECT (has_function_privilege('"+role+"','teyza_registration."+READ+"','EXECUTE')="+allowed+" AND NOT has_function_privilege('"+role+"','teyza_registration."+MANAGE+"','EXECUTE'))::text")=="true","Unexpected photo role grant")
    print("PRIVATE PHOTO STORAGE AND PUBLIC READ-ONLY FUNCTION: VERIFIED",flush=True)
def status(g):
    result=json.loads(g.m.psql("""SELECT jsonb_build_object(
     'approvedListings',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id)),
     'publishedPhotos',(SELECT count(*) FROM teyza_registration.public_business_photos p JOIN teyza_registration.applications a USING(registration_id) WHERE p.owner_id=a.owner_id AND teyza_registration.commerce_listing_active(a.registration_id)),
     'publicCallEnabled',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id) AND teyza_registration.listing_card_public_fields(a.registration_id)->>'publicPhone' IS NOT NULL),
     'publicWhatsAppEnabled',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id) AND teyza_registration.listing_card_public_fields(a.registration_id)->>'publicWhatsApp' IS NOT NULL),
     'mapLocationPending',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id) AND a.record#>>'{location,mapPublicationPending}'='true')
     )::text"""))
    print("PUBLIC BUSINESS PROFILE READINESS:",json.dumps(result,sort_keys=True),flush=True)
def probe(g):
    raw=g.duration.checked_probe("/api/registration/v1/approved-listings?q=Teyza",200)
    value=json.loads(raw)
    need(value.get("provider")=="teyza_verified_search" and isinstance(value.get("entries"),list),"Approved listing search differs")
    unknown=ROUTE+"00000000-0000-4000-8000-000000000000-"+"0"*64+".jpg"
    g.duration.checked_probe(unknown,404)
    print("PUBLIC BUSINESS DIRECTORY AND PHOTO ROUTE: VERIFIED",flush=True)
def install(g):
    m=g.m;live=g.live
    pay=g.duration.verified_live()
    merchant=m.output(["systemctl","show",m.UNITS[0],"-p","MainPID","--value"])
    baseline=m.public_baseline()
    need(m.output(["systemctl","show",UNIT,"-p","WorkingDirectory","--value"])==str(READER.parent),"Unexpected directory reader root")
    need(str(READER) in m.output(["systemctl","show",UNIT,"-p","ExecStart","--value"]),"Unexpected directory reader executable")
    old=live.trusted(READER,mode=0o644)
    need(m.blob(old) in (OLD_READER,PINS["reader"][1]),"Existing directory reader source differs: "+m.blob(old))
    pid=m.output(["systemctl","show",UNIT,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Existing directory reader not active")
    node=m.root_path(Path("/proc")/pid/"exe")
    data={k:source(m,k) for k in PINS}
    site=m.root_path(m.SITE);before=site.read_bytes();after=candidate(before)
    dump=m.command(["nginx","-T"]).stdout
    need(hashlib.sha256(dump).hexdigest()==baseline and dump.count(before)==1,"Unexpected Nginx configuration")
    expected=hashlib.sha256(dump.replace(before,after,1)).hexdigest()
    with tempfile.TemporaryDirectory(prefix="teyza-photo-syntax-",dir="/root") as folder:
        f=Path(folder)/"reader.cjs";f.write_bytes(data["reader"]);m.command([node,"--check",f])
    # No published photos exist before first install. New projection is backward
    # compatible with the previous reader until an authorized photo is recorded.
    schema(m,data["sql"],data["previous"])
    backup=Path(tempfile.mkdtemp(prefix="teyza-public-photo-backup-",dir="/root"))
    m.write_private(backup/"reader.cjs",old);m.write_private(backup/"nginx.conf",before)
    reader_changed=False;site_changed=False
    try:
        need(READER.read_bytes()==old and site.read_bytes()==before and g.duration.verified_live()==pay,"Concurrent production change")
        if old!=data["reader"]:
            m.atomic_public(READER,data["reader"],0o644);reader_changed=True
            m.command(["systemctl","restart",UNIT],timeout=60)
        for attempt in range(15):
            try:
                need(m.output(["systemctl","is-active",UNIT])=="active","Reader inactive")
                raw=m.command(["curl","--disable","--noproxy","*","-fsS","--max-time","5","http://127.0.0.1:8794/health"]).stdout
                need(json.loads(raw).get("approvedListingsReady") is True,"Reader not ready")
                break
            except (RuntimeError,ValueError,OSError):
                if attempt==14:raise
                time.sleep(2)
        if after!=before:
            m.atomic_public(site,after,stat.S_IMODE(site.stat().st_mode));site_changed=True
            m.command(["nginx","-t"])
            need(hashlib.sha256(m.command(["nginx","-T"]).stdout).hexdigest()==expected,"Unexpected Nginx changes")
            m.command(["systemctl","reload","nginx"],timeout=60);time.sleep(2)
        probe(g)
        need(g.duration.verified_live()==pay and m.public_baseline()==expected and m.output(["systemctl","show",m.UNITS[0],"-p","MainPID","--value"])==merchant,"Existing payment or merchant service changed")
    except BaseException:
        if site_changed:
            need(site.read_bytes()==after,"Concurrent routing change; inspect backup")
            m.atomic_public(site,before,stat.S_IMODE(site.stat().st_mode));m.command(["nginx","-t"]);m.command(["systemctl","reload","nginx"],timeout=60)
        if reader_changed:
            need(READER.read_bytes()==data["reader"],"Concurrent reader change; inspect backup")
            m.atomic_public(READER,old,0o644);m.command(["systemctl","restart",UNIT],timeout=60)
        print("DIRECTORY AND ROUTING RESTORED; ADDITIVE SCHEMA RETAINED; PRIVATE BACKUP:",backup,flush=True)
        raise
    for directory in (ROOT,INBOX):
        if not os.path.lexists(directory):directory.mkdir(mode=0o700)
        need(not directory.is_symlink() and m.root_path(directory)==directory and stat.S_IMODE(directory.stat().st_mode)==0o700,"Unexpected private public-photo inbox")
    own=Path(__file__).resolve();need(m.root_path(own)==own and stat.S_IMODE(own.stat().st_mode)==0o600,"Untrusted installer source")
    if not os.path.lexists(ENTRY):m.write_private(ENTRY,own.read_bytes())
    else:need(live.trusted(ENTRY,mode=0o600)==own.read_bytes(),"Existing photo manager differs")
    status(g)
    print("PUBLIC BUSINESS PHOTO SUPPORT: LIVE; NO PRIVATE REGISTRATION PHOTOS PUBLISHED",flush=True)
    print("OWNER-CONSENTED PUBLIC IMAGE INBOX:",INBOX,flush=True)
    print("PHOTO REVIEW MANAGER:",ENTRY,flush=True)
    print("GPS, MERCHANT AND LIVE PAYSTACK SERVICES UNCHANGED",flush=True)
def exact(sock,n):
    data=bytearray()
    while len(data)<n:
        chunk=sock.recv(min(65536,n-len(data)))
        need(bool(chunk),"Incomplete isolated image response")
        data.extend(chunk)
    return bytes(data)
def photo_type(raw):
    if raw.startswith(b"\xff\xd8\xff"):return 1
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):return 2
    raise RuntimeError("Supply a JPEG or PNG storefront photograph")
def scan(raw):
    need(0<len(raw)<=MAX_INPUT,"Photo exceeds 10 MB")
    mime=photo_type(raw)
    st=SOCKET.lstat()
    need(stat.S_ISSOCK(st.st_mode) and st.st_uid==0 and stat.S_IMODE(st.st_mode)==0o660,"Isolated image scanner socket unavailable")
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
        client.settimeout(55);client.connect(str(SOCKET))
        client.sendall(struct.pack(">BI",mime,len(raw))+raw);client.shutdown(socket.SHUT_WR)
        n=struct.unpack(">I",exact(client,4))[0]
        need(n>0,"Isolated scanner rejected the photo")
        need(128<=n<=MAX_OUTPUT,"Normalized image exceeds 1 MB; choose a smaller photo")
        jpeg=exact(client,n)
        need(not client.recv(1) and jpeg.startswith(b"\xff\xd8\xff") and jpeg.endswith(b"\xff\xd9"),"Unexpected isolated image response")
        return jpeg
def literal(v):
    need(isinstance(v,str) and "\0" not in v,"Invalid audit input")
    return "'"+v.replace("'","''")+"'"
def canonical_uuid(v):
    try:return str(uuid.UUID(v))==v
    except (ValueError,TypeError,AttributeError):return False
def review(g,a):
    m=g.m
    need(sys.stdin.isatty() and sys.stderr.isatty(),"Use the private interactive VPS terminal")
    need(canonical_uuid(a.business),"Invalid business registration ID")
    reg=literal(a.business)
    business=json.loads(m.psql("SELECT coalesce((SELECT jsonb_build_object('name',record#>>'{business,name}','active',teyza_registration.commerce_listing_active(registration_id)) FROM teyza_registration.applications WHERE registration_id="+reg+"),'{}'::jsonb)::text"))
    need(isinstance(business.get("name"),str) and (a.operation=="withdraw" or business.get("active") is True),"Active approved business required")
    jpeg=None
    if a.operation=="publish":
        need(a.image is not None,"Supply a separately owner-authorized public storefront photo")
        p=Path(a.image)
        need(p.parent==INBOX and not p.is_symlink() and m.root_path(p)==p and stat.S_IMODE(p.stat().st_mode)==0o600 and p.is_file(),"Photo must be a root-owned 0600 file in the separate public image inbox")
        with p.open("rb") as stream:raw=stream.read(MAX_INPUT+1)
        jpeg=scan(raw)
    print("Business:",business["name"],flush=True)
    print("Use only a separately selected public storefront photograph; never a selfie, ID or private verification evidence.",flush=True)
    reviewer=input("Independent active Admin login email: ").strip()
    need(re.fullmatch(r"[^@\s]{1,128}@[^@\s]{1,125}",reviewer) is not None,"Invalid Admin login")
    ref=input("Documented owner photo consent/removal request UUID: ").strip()
    need(canonical_uuid(ref),"Valid documented owner request required")
    note=input("Independent review note (12-500 characters): ").strip()
    need(12<=len(note)<=500 and not any(ord(ch)<32 or ord(ch)==127 for ch in note),"Review note required")
    need(input("Confirmed the owner requested this exact public photo action? Type VERIFIED: ")=="VERIFIED","Owner request not confirmed")
    expr="NULL" if jpeg is None else "decode('"+jpeg.hex()+"','hex')"
    sql="SET standard_conforming_strings=on;\nSELECT teyza_registration.public_business_photo_manage("+",".join([reg,literal(a.operation),expr,literal(ref)+"::uuid",literal(reviewer),literal(note),"true"])+")::text;\n"
    result=json.loads(m.command(m.PSQL+["-qAt","-w","-f","-"],data=sql.encode(),timeout=30).stdout.decode().strip().splitlines()[-1])
    expected="published" if a.operation=="publish" else "withdrawn"
    need(result.get("status")==200 and result.get("result",{}).get("state")==expected,"Photo action not accepted; do not overwrite the existing image")
    if jpeg is not None:
        digest=hashlib.sha256(jpeg).hexdigest()
        received=g.duration.checked_probe(ROUTE+a.business+"-"+digest+".jpg",200)
        need(received==jpeg,"Publication recorded but public image verification failed")
    print("PUBLIC STOREFRONT PHOTO "+expected.upper()+"; NO PAYMENT CHANGE",flush=True)
    status(g)
def main():
    ap=argparse.ArgumentParser();ap.add_argument("operation",choices=["install","status","publish","withdraw"]);ap.add_argument("--business");ap.add_argument("--image")
    a=ap.parse_args();os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    g=load()
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if a.operation=="install":install(g)
        elif a.operation=="status":status(g)
        else:review(g,a)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,IndexError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
