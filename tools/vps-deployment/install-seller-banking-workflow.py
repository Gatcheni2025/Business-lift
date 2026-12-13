#!/usr/bin/env python3
"""Install isolated seller banking and settlement review; shopper cards stay disabled.
No live provider POST, fee policy publication, subscription change or transfer.
"""
import argparse,fcntl,grp,hashlib,json,os,pwd,re,secrets,stat,subprocess,tempfile,time,uuid
from pathlib import Path
REF="20df1f7ff1d9979ebd8e7ae995bb2f2d58f77058"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+REF+"/services/teyza-vps-registration/commerce/"
PINS={
 "003_orders_and_ads.sql":"7e5cca3b0e94a99bfe7bdcd1cd224e5b844e7bf0",
 "021_shopper_card_order_ledger.sql":"26592675363aa3612c0641441a04f8205254312f",
 "022_shopper_card_checkout.sql":"15a715198443c568bcee28d0cade1488e047a33f",
 "023_seller_bank_intake.sql":"f62fafd389253d94f0ab5e72f4aa18575eb89ceb",
 "024_admin_shopper_commerce_overview.sql":"14aa94db4c5d46871db241059c19053d7a10a92c",
 "025_seller_settlement_workflow.sql":"220d2da0e9e41a7513a5e000779b45a2243bc528",
 "seller-bank-intake.cjs":"493b247e6ae798b94770fd2e1995cc3564259b48",
 "seller-bank-review.cjs":"21a8acb61013a4e43cc7e8df7f27fcd5cde504a7",
 "seller-settlement-provider.cjs":"5277c99c0274d320b0afcd47845d66d2c2dbebce",
 "shopper-card-checkout.cjs":"2ede9747852b803fd20cfc686240ded2b21946ac",
 "shopper-card-provider.cjs":"aef43f05916be3d04fcc0ca60cbaaf15c369f034",
 "seller-banking-runtime.cjs":"95d1ad88dca2c68baeeba364b12f80bada8ff31a",
 "seller-bank-review-runtime.cjs":"76cd76924cd0507b526f5b6f475db11cad17cf36",
 "admin-seller-bank-client.cjs":"c039514752662e42d58abf813bb47cc2523c4a97",
 "admin-seller-bank-ui.js":"e0ef4bfc78210ff08c3a5187f0c9de3f55f17894",
 "seller-bank-review.test.cjs":"990cf605f2b77f2a7e1696d2fc8a77fe8fe74f1d",
 "shopper-commerce-release.test.cjs":"ff0d129c9a16c4137d35d165429f33b8016d4f41"}
ROOT=Path("/opt/teyza-seller-banking")
ETC=Path("/etc/teyza-seller-banking")
FP=Path("/opt/teyza-seller-settlement-review/fingerprint-key")
SECRET=Path("/opt/teyza-registration-payment/private/paystack-secret")
STAFF=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
SITE=Path("/etc/nginx/sites-enabled/teyza-main-domain.conf")
UNITS=Path("/etc/systemd/system")
API="teyza_seller_bank_api";REVIEW="teyza_seller_bank_reviewer"
BANK="teyza-seller-banking.service";SOCKET="teyza-seller-bank-review.socket";WORKER="teyza-seller-bank-review.service"
PUBLIC="https://teyza.co.za";ADMIN="https://admin.teyza.co.za"
ROUTE="/api/commerce/v1/banking"
NEW_ROUTE="/admin/staff-v72-seller-banking-v1.js"
NEW_FILE="app-seller-banking-v1.js"
D2=b"if(input.referralReview!==undefined){only(input,['referralReview']);requireAdmin(id);result=await require('./referral-admin-client.cjs').call(token,input.referralReview);}else "
DISPATCH=b"if(input.sellerBankReview!==undefined){only(input,['sellerBankReview']);requireAdmin(id);result=await require('./admin-seller-bank-client.cjs').call(token,input.sellerBankReview);}else if(input.shopperCommerceOverview===true){only(input,['shopperCommerceOverview']);requireAdmin(id);result=(await db.query('SELECT teyza_registration.staff_shopper_commerce_overview($1) AS r',[require('node:crypto').createHash('sha256').update(token).digest()])).rows[0]?.r;if(!result)throw err(503,'Commercial overview unavailable.');}else "
def need(x,msg):
 if not x:raise RuntimeError(msg)
def run(args,data=None,timeout=60,check=True,env=None):
 p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout,env=env)
 if check and p.returncode:
  # Only emit SQL diagnostics during migration; never secrets or configuration.
  if args[0]=="runuser" and data is not None:
   print(p.stderr.decode(errors="replace")[-2200:],flush=True)
  raise RuntimeError("Command failed: "+str(args[0])+" ("+str(p.returncode)+")")
 return p
def out(args,**kw):return run(args,**kw).stdout.decode().strip()
def show(unit,k):return out(["systemctl","--no-pager","show",unit,"-p",k,"--value"])
def sql(s,user="postgres",timeout=90):
 return out(["runuser","-u",user,"--","psql","-X","-qAt","-w","-v","ON_ERROR_STOP=1","-d","teyza_staff","-f","-"],data=s.encode(),timeout=timeout)
def trusted(p):
 p=p.resolve(strict=True)
 for a in (p,*p.parents):
  st=a.stat();need(st.st_uid==0 and not st.st_mode&0o022,"Untrusted path: "+a.name)
 return p
def private(p,length=None):
 need(not p.is_symlink() and trusted(p)==p and p.is_file() and stat.S_IMODE(p.stat().st_mode)==0o600,"Private credential differs: "+p.name)
 b=p.read_bytes();need(length is None or len(b)==length,"Credential size differs")
 return b
def atomic(p,b,mode=0o644,meta=None):
 fd,n=tempfile.mkstemp(prefix=".teyza-bank-",dir=p.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   if meta:os.fchown(f.fileno(),meta.st_uid,meta.st_gid)
   os.fchmod(f.fileno(),stat.S_IMODE(meta.st_mode) if meta else mode)
   f.write(b);f.flush();os.fsync(f.fileno())
  os.replace(n,p)
 finally:
  if os.path.exists(n):os.unlink(n)
def swap(raw,old,new):
 need(raw.count(old)==1,"Expected unique integration anchor missing: "+old[:75].decode(errors="replace"))
 return raw.replace(old,new,1)
def blob(b):return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def fetch_all():
 files={}
 for name,pin in PINS.items():
  b=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",BASE+name]).stdout
  need(blob(b)==pin,"Source pin differs: "+name);files[name]=b
 return files
def http(domain,route,method="GET",body=None,expected=None):
 args=["curl","--disable","--noproxy","*","--resolve",domain.split("://")[1]+":443:127.0.0.1","--max-time","15","-sS","-X",method,"-H","Accept-Encoding: identity","-w","\n%{http_code}",domain+route]
 if body is not None:args+=["-H","Content-Type: application/json","--data",body]
 raw=run(args,timeout=20).stdout;b,status=raw.rsplit(b"\n",1)
 if expected is not None:need(int(status)==expected,"Unexpected HTTP status at "+route+": "+status.decode())
 return int(status),b
def wait_http(domain,route,expected=200):
 for i in range(18):
  try:return http(domain,route,expected=expected)[1]
  except (RuntimeError,subprocess.SubprocessError):
   if i==17:raise
   time.sleep(1)
def protected():
 for unit in ("teyza-commerce-payment.service","teyza-commerce.service","teyza-staff.service","teyza-advertising-admission.timer"):
  need(out(["systemctl","is-active",unit])=="active","Protected service inactive: "+unit)
 p=json.loads(http(PUBLIC,"/api/commerce/v1/payment/health",expected=200)[1])
 need(p.get("checkoutReady") is True and p.get("customerCardPaymentsReady") is False and p.get("sellingMonthlyCents")==9900 and p.get("advertisingSevenDaysCents")==2900,"Existing payment readiness differs")
def admin_plan(files):
 need(show("teyza-staff.service","WorkingDirectory")==str(STAFF),"Unexpected Admin root")
 gw=trusted(STAFF/"gateway.cjs");html=trusted(STAFF/"index.html")
 g,h=gw.read_bytes(),html.read_bytes()
 auth=trusted(STAFF/"auth.cjs").read_bytes()
 need(hashlib.sha256(auth).hexdigest()=="6c60080da9513015aa0efe28af929781d2d505d9c489ddb1acf9889e3633b08c","Admin auth differs")
 candidates=[("/admin/staff-v72-launch-centre-v1.js","app-launch-centre-v1.js"),("/admin/staff-v72-advertising-studio-v5.js","app-advertising-studio-v5.js")]
 active=[(route,n) for route,n in candidates if h.count(b'src="'+route.encode()+b'"')==1]
 need(len(active)==1,"Cannot identify current Admin bundle")
 route,n=active[0];old=trusted(STAFF/n);u=old.read_bytes()
 need(http(ADMIN,"/admin/",expected=200)[1]==h and http(ADMIN,route,expected=200)[1]==u,"Served Admin source differs")
 need(b"function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}" in u,"Full Admin session guard differs")
 nav=b"['advertising-studio','Advertising Studio']"
 nu=swap(u,nav,nav+b",['seller-bank-review','Banking & settlements']")
 loops=re.findall(rb"for\(const id of \[[^\]\r\n]*'overview'[^\]\r\n]*'advertising-studio'[^\]\r\n]*\]\)",nu)
 need(len(loops)==1,"Navigation visibility loop differs")
 nu=swap(nu,loops[0],loops[0][:-2]+b",'seller-bank-review'])")
 start=b"function show(panel,title){closeMail();closeContact();"
 nu=swap(nu,start,start+b"if(panel!=='seller-bank-review')teyzaResetSellerBankReview();if(panel==='seller-bank-review'&&!isVerificationAdmin())return;")
 hook=b"if(panel==='advertising-studio'){initGrowthAdmin();void loadGrowthAdmin();}"
 nu=swap(nu,hook,hook+b"if(panel==='seller-bank-review')void teyzaLoadSellerBankReview();")
 reset=b"teyzaResetAcquisitionOverview();teyzaResetReferralOverview();"
 nu=swap(nu,reset,reset+b"teyzaResetSellerBankReview();")
 nu+=b"\n"+files["admin-seller-bank-ui.js"]
 nh=swap(h,b'<section class="card" id="roster" hidden>',b'<section class="card" id="seller-bank-review" hidden><h2>Banking &amp; settlements</h2><p>Independent seller bank review and verified Paystack settlements.</p></section>\n<section class="card" id="roster" hidden>')
 nh=swap(nh,b'src="'+route.encode()+b'"',b'src="'+NEW_ROUTE.encode()+b'"')
 asset=b"'"+route.encode()+b"':['"+n.encode()+b"','text/javascript; charset=utf-8']"
 new_asset=b"'"+NEW_ROUTE.encode()+b"':['"+NEW_FILE.encode()+b"','text/javascript; charset=utf-8']"
 ng=swap(swap(g,asset,asset+b","+new_asset),D2,DISPATCH+D2)
 return [(gw,g,ng),(html,h,nh)],[(STAFF/NEW_FILE,nu,old.stat()),(STAFF/"admin-seller-bank-client.cjs",files["admin-seller-bank-client.cjs"],None)],auth
def nginx_plan():
 p=trusted(SITE);b=p.read_bytes();dump=run(["nginx","-T"]).stdout
 need(dump.count(b)==1 and ROUTE.encode() not in b,"Active Nginx banking route differs")
 need(b"limit_req zone=teyza_combined_evidence " in b and b"limit_conn teyza_combined_evidence_connections " in b,"Existing rate-limit rules differ")
 blocks=[]
 for suffix,method in (("","POST"),("/health","GET")):
  blocks.append("location = "+ROUTE+suffix+" {\n"
   "        limit_except "+method+" { deny all; }\n"
   "        client_max_body_size 8k;\n"
   "        limit_req zone=teyza_combined_evidence burst=12 nodelay;\n"
   "        limit_req_status 429;\n"
   "        limit_conn teyza_combined_evidence_connections 3;\n"
   "        limit_conn_status 429;\n"
   "        proxy_http_version 1.1;\n"
   "        proxy_set_header Host teyza.co.za;\n"
   "        proxy_set_header Authorization $http_authorization;\n"
   "        proxy_set_header Origin $http_origin;\n"
   "        proxy_set_header Cookie \"\";\n"
   "        proxy_set_header X-Forwarded-For \"\";\n"
   "        proxy_set_header X-Real-IP \"\";\n"
   "        proxy_set_header Connection close;\n"
   "        proxy_connect_timeout 3s;\n"
   "        proxy_read_timeout 35s;\n"
   "        proxy_request_buffering on;\n"
   "        access_log off;\n"
   "        proxy_pass http://127.0.0.1:18795;\n"
   "    }")
 anchor=b"location = /api/commerce/v1/payment {"
 return p,b,swap(b,anchor,"\n    ".join(blocks).encode()+b"\n    "+anchor)
def migration(files):
 base=files["003_orders_and_ads.sql"]
 for name,signature in (("commerce_order_projection","teyza_registration.commerce_order_projection(teyza_registration.commerce_orders)"),("commerce_order_update","teyza_registration.commerce_order_update(text,text,text,text,uuid,text)")):
  m=re.search(rb"CREATE FUNCTION teyza_registration\."+name.encode()+rb"\(.*?AS \$fn\$(.*?)\$fn\$;",base,re.S)
  need(m is not None,"Original order function source unavailable")
  expected=hashlib.sha256(m[1]).hexdigest()
  actual=sql("SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('"+signature+"');")
  need(actual==expected,"Live order function differs; do not overwrite "+name)
 parts=[]
 for n in sorted(k for k in files if re.match(r"02[1-5]_.*\.sql$",k)):
  s=files[n].decode();need(s.count("\nBEGIN;\n")==1 and s.count("\nCOMMIT;")==1,"Unexpected SQL transaction: "+n)
  parts.append(s.replace("\nBEGIN;\n","\n",1).replace("\nCOMMIT;","\n",1))
 return "BEGIN;\nSET LOCAL lock_timeout='8s';\nSET LOCAL statement_timeout='60s';\n"+"\n".join(parts)
ACL="""DO $check$
BEGIN
 IF teyza_registration.shopper_card_release_ready() IS DISTINCT FROM false OR
 EXISTS(SELECT 1 FROM teyza_registration.seller_settlement_policy) OR
 NOT has_function_privilege('teyza_seller_bank_api','teyza_registration.seller_bank_submit_v2(text,text,text,text,text,uuid,text,text,bytea,text,uuid)','EXECUTE') OR
 has_function_privilege('teyza_seller_bank_api','teyza_registration.seller_bank_review_claim(bytea,uuid,text,boolean)','EXECUTE') OR
 has_function_privilege('teyza_seller_bank_reviewer','teyza_registration.seller_bank_submit_v2(text,text,text,text,text,uuid,text,text,bytea,text,uuid)','EXECUTE') OR
 has_table_privilege('teyza_staff_app','teyza_registration.seller_bank_intake','SELECT,INSERT,UPDATE,DELETE') THEN
 RAISE EXCEPTION 'Seller banking privilege or release gate mismatch'; END IF;
END $check$;
SET LOCAL ROLE teyza_seller_bank_reviewer;
DO $$ BEGIN
 BEGIN PERFORM teyza_registration.seller_bank_review_queue(decode(repeat('00',32),'hex'));
 RAISE EXCEPTION 'Unauthenticated bank review was accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
"""
def account(user):
 try:pwd.getpwnam(user);raise RuntimeError("Unexpected existing system account: "+user)
 except KeyError:pass
 run(["useradd","--system","--user-group","--no-create-home","--shell","/usr/sbin/nologin",user])
def unit_text(node,modules,key,staff_user,staff_group):
 common=("After=postgresql.service network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\n"
         "WorkingDirectory="+str(ROOT)+"\nEnvironment=NODE_PATH="+modules+"\n"
         "LoadCredential=paystack-secret:"+str(SECRET)+"\nLoadCredential=seller-bank-intake-key:"+str(ETC/"intake-key")+"\n"
         "NoNewPrivileges=true\nPrivateTmp=true\nProtectSystem=strict\nProtectHome=true\nPrivateDevices=true\n"
         "ProtectKernelTunables=true\nProtectKernelModules=true\nProtectControlGroups=true\nCapabilityBoundingSet=\n"
         "RestrictSUIDSGID=true\nRestrictAddressFamilies=AF_UNIX AF_INET AF_INET6\nUMask=0077\n")
 api=("[Unit]\nDescription=Teyza separate seller banking API\n"+common+"User="+API+"\nGroup="+API+
      "\nEnvironment=TEYZA_FIREBASE_WEB_API_KEY="+key+"\nExecStart="+node+" "+str(ROOT/"seller-banking-runtime.cjs")+
      "\nRestart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=multi-user.target\n")
 worker=("[Unit]\nDescription=Teyza private Admin seller settlement reviewer\n"+common+"User="+REVIEW+"\nGroup="+REVIEW+
         "\nLoadCredential=seller-settlement-fingerprint-key:"+str(FP)+"\nEnvironment=TEYZA_SELLER_PROVIDER_WRITES_ACCEPTED=true\nExecStart="+node+" "+str(ROOT/"seller-bank-review-runtime.cjs")+"\n")
 socket=("[Unit]\nDescription=Teyza private Admin settlement review socket\n\n[Socket]\nListenStream=/run/teyza-seller-bank-review.sock\nSocketMode=0600\nSocketUser="+staff_user+"\nSocketGroup="+staff_group+"\nRemoveOnStop=true\n\n[Install]\nWantedBy=sockets.target\n")
 return {UNITS/BANK:api.encode(),UNITS/WORKER:worker.encode(),UNITS/SOCKET:socket.encode()}
def resume_schema(files,backup):
 need(backup==Path("/root/teyza-seller-banking-backup-uy5ysvyl") and trusted(backup)==backup and stat.S_IMODE(backup.stat().st_mode)==0o700,"Unexpected recovery backup")
 # Match the exact already committed migrations, not the pre-migration order functions.
 parts=[]
 for n in sorted(k for k in files if re.match(r"02[1-5]_.*\.sql$",k)):
  src=files[n].decode()
  need(src.count("\nBEGIN;\n")==1 and src.count("\nCOMMIT;")==1,"Unexpected SQL transaction: "+n)
  parts.append(src.replace("\nBEGIN;\n","\n",1).replace("\nCOMMIT;","\n",1))
 expected="BEGIN;\nSET LOCAL lock_timeout='8s';\nSET LOCAL statement_timeout='60s';\n"+"\n".join(parts)
 need(private(backup/"migration.sql")== (expected+"\nCOMMIT;").encode(),"Recovery migration differs")
 # The last definition wins for the functions refined by later migrations.
 definitions={}
 for src in parts:
  for m in re.finditer(r"CREATE(?: OR REPLACE)? FUNCTION teyza_registration\.([a-z_0-9]+)\(.*?AS \$fn\$(.*?)\$fn\$;",src,re.S):
   definitions[m[1]]=hashlib.sha256(m[2].encode()).hexdigest()
 need(len(definitions)>=20,"Incomplete migration function inventory")
 for name,digest in definitions.items():
  match=sql("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='teyza_registration' AND p.proname='"+name+"' AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='"+digest+"';")
  need(match=="1","Installed function differs: "+name)
 tables=("shopper_order_payments","shopper_card_terms","shopper_card_release","seller_bank_intake","seller_settlement_policy","seller_bank_terms_consent","seller_settlement_attempts","seller_settlement_audit")
 for n in tables:
  need(sql("SELECT count(*) FROM teyza_registration."+n+";")=="0","Existing banking or card records: "+n)
 need(sql("SELECT count(*) FROM pg_trigger WHERE tgrelid='teyza_registration.commerce_orders'::regclass AND tgname='shopper_card_order_guard' AND tgenabled='O';")=="1","Order guard missing")
 sql("BEGIN;\n"+ACL+"\nROLLBACK;")
 for user in (API,REVIEW):
  need(sql("SELECT count(*) FROM pg_roles r WHERE rolname='"+user+"' AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid);")=="1","Unexpected database role: "+user)
  u=pwd.getpwnam(user)
  need(u.pw_uid>0 and u.pw_shell=="/usr/sbin/nologin" and not any(user in g.gr_mem and g.gr_gid!=u.pw_gid for g in grp.getgrall()),"Unexpected system account: "+user)
 for p in (STAFF/"gateway.cjs",STAFF/"index.html"):
  need(p.read_bytes()==private(backup/p.name),"Admin asset changed since interrupted installation: "+p.name)
 need(trusted(SITE).read_bytes()==private(backup/"nginx-site.conf"),"Nginx changed since interrupted installation")
 print("PASS: committed migration and both restricted service accounts verified; no migration rerun.",flush=True)
def main(resume=False,runtime_resume=False):
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 protected()
 if runtime_resume:
  need(resume and ROOT.is_dir() and ETC.is_dir() and not ROOT.is_symlink() and not ETC.is_symlink(),"Missing interrupted runtime")
  need(trusted(ROOT)==ROOT and trusted(ETC)==ETC,"Untrusted runtime or credential path")
  need(stat.S_IMODE(ROOT.stat().st_mode) in (0o700,0o755) and stat.S_IMODE(ETC.stat().st_mode)==0o700,"Unexpected banking directory modes")
 else:
  need(not ROOT.exists() and not ETC.exists(),"Existing seller banking install; do not replace")
 if not resume:need(sql("SELECT (to_regclass('teyza_registration.shopper_order_payments') IS NULL AND to_regclass('teyza_registration.seller_bank_intake') IS NULL AND to_regclass('teyza_registration.seller_settlement_policy') IS NULL AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('"+API+"','"+REVIEW+"')))::int;")=="1","Existing or partial schema; inspect before retry")
 secret=private(SECRET).decode().strip();need(re.fullmatch(r"sk_live_[A-Za-z0-9]{20,128}",secret),"Live payment credential unavailable");del secret
 payment_pid=show("teyza-commerce-payment.service","MainPID");need(payment_pid.isdigit() and int(payment_pid)>1,"Payment PID unavailable")
 proc=Path("/proc")/payment_pid
 node=str(trusted((proc/"exe").resolve(strict=True)))
 env=dict(x.split(b"=",1) for x in (proc/"environ").read_bytes().split(b"\0") if b"=" in x)
 modules=env.get(b"NODE_PATH",b"").decode();key=env.get(b"TEYZA_FIREBASE_WEB_API_KEY",b"").decode()
 need(re.fullmatch(r"/[A-Za-z0-9_./-]+",modules) and trusted(Path(modules)).is_dir(),"Existing node modules path unavailable")
 need(re.fullmatch(r"AIza[A-Za-z0-9_-]{30,80}",key),"Existing social authentication key unavailable");del env
 staff_user=show("teyza-staff.service","User");staff_group=show("teyza-staff.service","Group") or grp.getgrgid(pwd.getpwnam(staff_user).pw_gid).gr_name
 need(staff_user and staff_user!="root" and re.fullmatch(r"[a-zA-Z0-9_-]+",staff_user) and re.fullmatch(r"[a-zA-Z0-9_-]+",staff_group),"Staff socket ownership differs")
 if not resume:
  for user in (API,REVIEW):
   try:pwd.getpwnam(user);raise RuntimeError("Existing system account: "+user)
   except KeyError:pass
 for p in (UNITS/BANK,UNITS/WORKER,UNITS/SOCKET,STAFF/NEW_FILE,STAFF/"admin-seller-bank-client.cjs"):
  if runtime_resume and p.parent==UNITS:
   need(p.is_file() and not p.is_symlink() and trusted(p)==p,"Unexpected installed unit: "+p.name)
  else:need(not os.path.lexists(p),"Existing installation file: "+p.name)
 files=fetch_all()
 changes,created_admin,auth=admin_plan(files);nginx=nginx_plan()
 for _,_,raw in changes:
  if raw.startswith(b"<!") or raw.lstrip().startswith(b"<"):continue
  run([node,"--check","-"],raw)
 for p,raw,_ in created_admin:run([node,"--check","-"],raw)
 if resume:
  backup=Path("/root/teyza-seller-banking-backup-uy5ysvyl")
  resume_schema(files,backup)
 else:
  with tempfile.TemporaryDirectory(prefix="teyza-bank-test-",dir="/root") as tmp:
   tmp=Path(tmp)
   for n,b in files.items():
    if n.endswith((".cjs",".js")):(tmp/n).write_bytes(b);run([node,"--check",tmp/n])
   p=run([node,"--test",tmp/"seller-bank-review.test.cjs",tmp/"shopper-commerce-release.test.cjs"])
   print(p.stdout.decode(),flush=True)
  mig=migration(files)
  sql(mig+"\n"+ACL+"\nROLLBACK;")
  print("PASS: new settlement workflow, database role isolation and existing order function checks.",flush=True)
  backup=Path(tempfile.mkdtemp(prefix="teyza-seller-banking-backup-",dir="/root"))
  for p,b,_ in changes:(backup/p.name).write_bytes(b)
  (backup/"nginx-site.conf").write_bytes(nginx[1]);(backup/"migration.sql").write_text(mig+"\nCOMMIT;")
  print("Private recovery backup:",backup,flush=True)
  # DB migration is additive and card gate remains closed. If later routing fails,
  # retain the schema rather than risk deleting any bank or payment records.
  sql(mig+"\n"+ACL+"\nCOMMIT;")
  account(API);account(REVIEW)
 # Database CONNECT is distinct from schema USAGE and function EXECUTE.
 # Grant only these two service roles access to this one database.
 sql("GRANT CONNECT ON DATABASE teyza_staff TO "+API+", "+REVIEW+";")
 print("CONNECT granted only to the two banking service roles.",flush=True)
 for user in (API,REVIEW):need(sql("SELECT current_user;",user=user)==user,"New database peer authentication unavailable")
 units=unit_text(node,modules,key,staff_user,staff_group)
 runtime_files={n:b for n,b in files.items() if n.endswith(".cjs") and not n.endswith(".test.cjs") and not n.startswith("admin-")}
 if runtime_resume:
  need({p.name for p in ROOT.iterdir()}==set(runtime_files),"Unexpected banking runtime contents")
  need({p.name for p in ETC.iterdir()}=={"intake-key"},"Unexpected credential directory contents")
  for n,b in runtime_files.items():
   p=ROOT/n
   need(not p.is_symlink() and trusted(p)==p and p.is_file() and p.read_bytes()==b and stat.S_IMODE(p.stat().st_mode)==0o644,"Existing banking source differs: "+n)
  private(ETC/"intake-key",32);private(FP,32)
  for p,b in units.items():
   need(not p.is_symlink() and trusted(p)==p and p.read_bytes()==b,"Existing service unit differs: "+p.name)
   need(show(p.name,"DropInPaths")=="","Unexpected banking service override: "+p.name)
   need(show(p.name,"ActiveState") in ("inactive","failed"),"Banking service still running: "+p.name)
  print("PASS: existing runtime files, service units and original private encryption keys verified.",flush=True)
 else:
  ROOT.mkdir(mode=0o755);ETC.mkdir(mode=0o700)
  atomic(ETC/"intake-key",secrets.token_bytes(32),0o600)
  if FP.exists():private(FP,32)
  else:
   need(sql("SELECT count(*) FROM teyza_registration.seller_settlement_reviews;")=="0","Existing settlement fingerprints require original key")
   FP.parent.mkdir(mode=0o700,exist_ok=True);need(trusted(FP.parent)==FP.parent and stat.S_IMODE(FP.parent.stat().st_mode)==0o700,"Settlement key directory differs")
   atomic(FP,secrets.token_bytes(32),0o600)
  for n,b in runtime_files.items():atomic(ROOT/n,b)
  for p,b in units.items():atomic(p,b)
 # mkdir respects umask 077; explicitly set the intended mode for code only.
 # All files here are hash-verified application source; credentials are elsewhere.
 os.chmod(ROOT,0o755)
 need(stat.S_IMODE(ETC.stat().st_mode)==0o700,"Credential directory permissions changed")
 for user,source in ((API,"seller-bank-intake.cjs"),(REVIEW,"seller-bank-review.cjs")):
  cmd=["runuser","-u",user,"--","/usr/bin/env","--chdir="+str(ROOT),"NODE_PATH="+modules,node,"-e","require('pg');require(process.argv[1]);require(process.argv[2]);console.log('runtime access verified')",str(ROOT/source),"/opt/teyza-commerce/current/owner-auth-compat.cjs"]
  p=run(cmd,check=False,timeout=20)
  if p.returncode:
   print("Runtime access probe failed for "+user+": "+p.stderr.decode(errors="replace")[-1600:],flush=True)
   raise RuntimeError("Banking runtime dependency access failed; no routing changes")
  print("PASS: "+user+" can enter the runtime and load its dependencies.",flush=True)
 print("Application directory permissions corrected; private credentials unchanged.",flush=True)
 changed=[];new=[];started=False;reloaded=False
 try:
  run(["systemd-analyze","verify",*units])
  run(["systemctl","daemon-reload"])
  started=True
  run(["systemctl","start",BANK,SOCKET])
  for i in range(15):
   try:
    h=json.loads(run(["curl","--disable","--noproxy","*","-fsS","--max-time","3","http://127.0.0.1:18795"+ROUTE+"/health"]).stdout)
    need(h.get("bankingServiceReady") is True,"Banking not ready");break
   except (RuntimeError,subprocess.SubprocessError):
    if i==14:raise
    time.sleep(1)
  # Verify actual socket activation and invalid-token denial as existing staff user.
  denial=run(["runuser","-u",staff_user,"--","curl","--disable","--unix-socket","/run/teyza-seller-bank-review.sock","-sS","--max-time","15","-o","/dev/null","-w","%{http_code}","-H","Content-Type: application/json","--data",json.dumps({"tokenHash":"00"*32,"request":{"action":"list"}}),"http://localhost/review"],timeout=20).stdout
  need(denial==b"403","Private review authorization probe failed")
  for p,b,meta in created_admin:need(not os.path.lexists(p),"Concurrent new Admin asset");atomic(p,b,meta=meta);new.append(p)
  for p,b,a in changes:
   meta=p.stat();need(p.read_bytes()==b,"Concurrent Admin edit");atomic(p,a,meta=meta);changed.append((p,b,a,meta))
  run(["systemctl","restart","teyza-staff.service"])
  need(wait_http(ADMIN,NEW_ROUTE)==created_admin[0][1] and http(ADMIN,"/admin/",expected=200)[1]==changes[1][2],"New Admin assets not served")
  p,b,a=nginx;meta=p.stat();need(p.read_bytes()==b,"Concurrent Nginx change");atomic(p,a,meta=meta);changed.append((p,b,a,meta))
  run(["nginx","-t"]);run(["systemctl","reload","nginx"]);reloaded=True
  need(json.loads(wait_http(PUBLIC,ROUTE+"/health")).get("bankingServiceReady") is True,"Public banking health failed")
  http(PUBLIC,ROUTE,"POST",'{"action":"seller_bank_status","data":{}}',expected=401)
  protected();need((STAFF/"auth.cjs").read_bytes()==auth,"Admin auth unexpectedly changed")
  need(sql("SELECT teyza_registration.shopper_card_release_ready()::text;")=="false","Card release gate unexpectedly open")
  run(["systemctl","enable",BANK,SOCKET])
 except BaseException:
  for service in (BANK,WORKER):
   p=run(["journalctl","-u",service,"-n","15","--no-pager","-o","cat"],check=False)
   # Runtime errors are generic by design. Do not emit credential or configuration files.
   print(service+":\n"+p.stdout.decode(errors="replace")[-2600:],flush=True)
  for p,b,a,meta in reversed(changed):
   need(p.read_bytes()==a,"Concurrent change; inspect recovery backup");atomic(p,b,meta=meta)
  if any(p==nginx[0] for p,_,_,_ in changed):run(["nginx","-t"]);run(["systemctl","reload","nginx"])
  if any(p==changes[0][0] for p,_,_,_ in changed):run(["systemctl","restart","teyza-staff.service"])
  for p in reversed(new):p.unlink()
  if started:run(["systemctl","disable","--now",BANK,SOCKET,WORKER],check=False)
  print("Routing rollback attempted. Additive schema and private keys retained; card collection remains disabled. Backup:",backup,flush=True);raise
 print("SELLER_BANKING_AND_ADMIN_REVIEW_INSTALLED",flush=True)
 print("Existing selling/advertising checkout preserved. No provider POST, charges or transfers initiated.",flush=True)
 print("Settlement policy unpublished; seller submissions require published owner-approved terms. Shopper card release remains disabled.",flush=True)
def publish_policy(a):
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 need(a.confirm_policy=="PUBLISH-SELLER-TERMS","Explicit commercial policy confirmation required")
 need(a.commission_bps is not None and 0<=a.commission_bps<=9999 and a.fee_bearer in ("account","subaccount"),"Specify commission and processing-fee payer")
 protected()
 need(out(["systemctl","is-active",BANK])=="active" and out(["systemctl","is-active",SOCKET])=="active","Seller banking workflow not active")
 need(json.loads(http(PUBLIC,ROUTE+"/health",expected=200)[1]).get("bankingServiceReady") is True,"Seller banking health unavailable")
 current=sql("SELECT jsonb_build_object('id',policy_id,'commissionBps',commission_bps,'feeBearer',fee_bearer,'validationFeeCents',validation_fee_cents)::text FROM teyza_registration.seller_settlement_policy WHERE retired_at IS NULL;")
 if current:
  p=json.loads(current)
  need(p.get("commissionBps")==a.commission_bps and p.get("feeBearer")==a.fee_bearer and p.get("validationFeeCents")==300,"Different published policy exists; no overwrite")
  print("SELLER_SETTLEMENT_POLICY_ALREADY_PUBLISHED",json.dumps(p,sort_keys=True),flush=True);return
 pid=str(uuid.uuid4())
 # Only the operator's explicit chosen terms enter the DB. No Paystack request.
 sql("BEGIN; LOCK TABLE teyza_registration.seller_settlement_policy IN EXCLUSIVE MODE; INSERT INTO teyza_registration.seller_settlement_policy(policy_id,commission_bps,fee_bearer,validation_fee_cents) VALUES('"+pid+"'::uuid,"+str(a.commission_bps)+",'"+a.fee_bearer+"',300); COMMIT;")
 print("SELLER_SETTLEMENT_POLICY_PUBLISHED",json.dumps({"id":pid,"commissionBps":a.commission_bps,"feeBearer":a.fee_bearer,"validationFeeCents":300},sort_keys=True),flush=True)
 print("Sellers must accept terms before submitting banking details. Each bank validation requires independent Admin authorization. No charges initiated.",flush=True)
if __name__=="__main__":
 try:
  p=argparse.ArgumentParser()
  p.add_argument("operation",choices=["install","resume","resume-runtime","publish-policy"],nargs="?",default="install")
  p.add_argument("--commission-bps",type=int)
  p.add_argument("--fee-bearer",choices=["account","subaccount"])
  p.add_argument("--confirm-policy")
  a=p.parse_args()
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
   if a.operation=="publish-policy":publish_policy(a)
   else:main(resume=a.operation in ("resume","resume-runtime"),runtime_resume=a.operation=="resume-runtime")
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
