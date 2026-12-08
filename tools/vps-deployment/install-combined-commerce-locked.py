#!/usr/bin/env python3
"""Root-operator-only additive installation of the tested commerce candidate.
No live charge, public proxy, existing unit, webhook, or billing configuration change.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import shlex
import stat
import subprocess
import tempfile
import time

RELEASE = "35e8a5a0ab40263da010e6b50c4ca36b41fd1d72"
RAW = "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/" + RELEASE + "/services/teyza-vps-registration/"
FILES = {
  "commerce/001_growth_checkout.sql": "7a8b0f8be9bbb8f036d9f3ecb36836bd3a33ad82",
  "commerce/002_merchant_catalogue.sql": "4ec6d9522c2293cd66a8d20b14f9b1be9c16854d",
  "commerce/003_orders_and_ads.sql": "7e5cca3b0e94a99bfe7bdcd1cd224e5b844e7bf0",
  "commerce/004_merchant_runtime.sql": "44f199a3b7a13887961ff2046b764f09595930a5",
  "commerce/005_selling_subscription.sql": "83b9641ae5fd3289e06c8027eeb3d2fbab21528c",
  "commerce/006_payment_runtime.sql": "4f04bd5754488098f54ed7073883475410922089",
  "commerce/growth-checkout.cjs": "f4e79fde1b4506a60dd916105e9664d1ee1dee34",
  "commerce/merchant-gateway.cjs": "5b5cbc3d59378ed691eb8c199d13516700935eab",
  "commerce/merchant-runtime.cjs": "1665e1ecbb7adbd115cb3e84b740f25950d3979e",
  "commerce/order-policy.cjs": "b36e61617b482fb7d7d7489f4829394427858778",
  "commerce/payment-runtime.cjs": "aa6f1b19cde4983abe9b21f35047de1a2c79480a",
  "commerce/selling-checkout.cjs": "1012259235729abe9f14d04e3330225ee333948d",
  "commerce/teyza-commerce-payment.service": "bf0b0cded6576cc182d3b5744f2199a09f5edbe3",
  "commerce/teyza-commerce.service": "a56b10f4c96fa45b7f6dd55dc9deb85aa12b40bc",
  "owner-auth-compat.cjs": "5a73c62fecc5c4c14ebb8f460e3ce4a718aca6e9"
}
HISTORICAL_PLAN = "PLN_ud5m0sza4kmr31f"
SELLING_PLAN = "PLN_jh46mc7utp2v2kh"
ROOT = Path("/opt/teyza-commerce")
ETC = Path("/etc/teyza-commerce")
UNITS = ("teyza-commerce.service", "teyza-commerce-payment.service")
ROLES = ("teyza_commerce_api", "teyza_commerce_payment")
PSQL = ["runuser","-u","postgres","--","psql","-X","-v","ON_ERROR_STOP=1","-d","teyza_staff"]
REQUIRED = (
    "public_owner_growth(text,text,text,text,integer,jsonb)",
    "public_owner_operations(text,text,text,text,integer,jsonb)",
    "public_final_status(text,text,text,text)"
)

def need(value, msg):
    if not value:
        raise RuntimeError(msg)

def command(args, data=None, timeout=40, allow_fail=False):
    p = subprocess.run([str(a) for a in args], input=data, stdout=subprocess.PIPE,
                       stderr=subprocess.PIPE, timeout=timeout, check=False, cwd="/",
                       env={"PATH":"/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin","LANG":"C.UTF-8"})
    if p.returncode and not allow_fail:
        # Do not emit SQL text, credential values or customer data.
        raise RuntimeError("Command failed: " + Path(str(args[0])).name + " (" + str(p.returncode) + ")")
    return p

def output(args, **kw):
    return command(args, **kw).stdout.decode().strip()

def psql(sql):
    return output(PSQL + ["-At","-c",sql])

def blob(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()

def root_path(p):
    p=Path(p).resolve(strict=True)
    for parent in (p,*p.parents):
        st=parent.stat()
        need(st.st_uid==0 and not(st.st_mode & 0o022),"Untrusted filesystem owner or permissions")
    return p

def fetch():
    files={}
    for name,sha in FILES.items():
        data=command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2",
                      "-fsS","--max-time","45","--max-filesize","500000",RAW+name],timeout=50).stdout
        need(0<len(data)<500000 and blob(data)==sha,"Pinned source mismatch: "+name)
        files[name]=data
    return files

def migration_body(data):
    text=data.decode("utf8")
    # Exactly one outer transaction per source. The installer wraps ALL six in
    # one transaction, so no partially committed migration sequence is possible.
    begin=re.search(r"(?m)^BEGIN;\s*$",text)
    end=re.search(r"(?m)^COMMIT;\s*\Z",text)
    need(begin and end and begin.end()<end.start(),"Unexpected migration boundaries")
    body=text[begin.end():end.start()].strip()
    need(not re.search(r"(?mi)^\s*(?:BEGIN|COMMIT|ROLLBACK)\s*;\s*$",body),"Nested migration transaction")
    return body

def units(files,node,modules):
    result={}
    for name in UNITS:
        raw=files["commerce/"+name].decode()
        need(raw.count("ExecStart=/usr/bin/node ")==1,"Unexpected runtime unit template")
        raw=raw.replace("ExecStart=/usr/bin/node ","ExecStart="+str(node)+" ",1)
        raw=raw.replace("[Service]\n","[Service]\nEnvironment=NODE_PATH="+str(modules)+"\n",1)
        # Environment files are deliberately not permitted to override locked
        # settings in the initial installation.
        raw=re.sub(r"(?m)^EnvironmentFile=-/etc/teyza-commerce/[^\n]+\n","",raw)
        need("TEYZA_COMMERCE_ACCEPTED=false" in raw or "TEYZA_COMMERCE_PAYMENT_ENABLED=false" in raw,"Payment lock missing")
        need(not any(v in raw for v in ("LoadCredential=","TEYZA_COMMERCE_ACCEPTED=true","TEYZA_COMMERCE_PAYMENT_ENABLED=true")),"Unsafe unit configuration")
        result[name]=raw.encode()
    return result

def locked_health():
    merchant=json.loads(output(["curl","--disable","--noproxy","*","-fsS","--max-time","5","http://127.0.0.1:18791/api/commerce/v1/health"]))
    pay=json.loads(output(["curl","--disable","--noproxy","*","-fsS","--max-time","5","http://127.0.0.1:18792/api/commerce/v1/payment/health"]))
    need(merchant.get("ok") is True and merchant.get("merchantEnabled") is False and merchant.get("paymentsEnabled") is False,"Merchant did not start locked")
    need(pay.get("ok") is True and pay.get("checkoutReady") is False and pay.get("testReady") is False and pay.get("provider")=="paystack","Payment did not start locked")
    print("MERCHANT LOOPBACK: HEALTHY, LOCKED",flush=True)
    print("PAYSTACK LOOPBACK: HEALTHY, LOCKED",flush=True)

def public_baseline():
    for service in ("teyza-staff.service","teyza-approved-listings.service","teyza-public-payment.service","teyza-public-evidence.service","nginx.service"):
        need(output(["systemctl","is-active",service])=="active","Existing service is not active: "+service)
    for route,expected in (("/business-growth.html","200"),("/pay/","503"),("/ads/","503")):
        status=output(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1",
                        "-sS","--max-time","10","-o","/dev/null","-w","%{http_code}","https://teyza.co.za"+route])
        need(status==expected,"Existing public route differs: "+route)
    return hashlib.sha256(command(["nginx","-T"]).stdout).hexdigest()

def shared_modules(node):
    staff_value=output(["systemctl","show","teyza-staff.service","-p","WorkingDirectory","--value"])
    need(re.fullmatch(r"/opt/[A-Za-z0-9_./-]+",staff_value),"Unexpected installed Admin working directory")
    staff=root_path(Path(staff_value))
    need(staff.is_dir(),"Admin working directory missing")
    modules=root_path(staff/"node_modules")
    need(modules.is_dir() and modules.name=="node_modules" and re.fullmatch(r"/opt/[A-Za-z0-9_./-]+",str(modules)),"Unexpected shared pg dependency path")
    need(re.fullmatch(r"/[A-Za-z0-9_./-]+",str(node)),"Unexpected Node path")
    probe=command(["/usr/bin/env","NODE_PATH="+str(modules),node,"-e",
                   "const p=require.resolve('pg');if(typeof require('pg').Pool!=='function')process.exit(2);process.stdout.write(p)"],allow_fail=True)
    need(probe.returncode==0,"Existing Admin NODE_PATH cannot load pg; verify shared dependency")
    entry=root_path(Path(probe.stdout.decode().strip()))
    need(entry.is_file() and entry.is_relative_to(modules),"pg resolved outside the trusted shared dependency directory")
    return modules

def preflight():
    need(os.geteuid()==0,"Authorized root operator required")
    for exe in ("curl","runuser","psql","pg_dump","systemctl","systemd-analyze","nginx","useradd","getent","ss"):
        need(shutil.which(exe) is not None,"Missing installed command: "+exe)
    need(not ROOT.exists() and not ROOT.is_symlink() and not ETC.exists() and not ETC.is_symlink(),"Commerce installation already present; inspect before retry")
    for unit in UNITS:
        need(command(["systemctl","cat",unit],allow_fail=True).returncode!=0,"Commerce unit already exists")
    for role in (*ROLES,"teyza_commerce_moderator"):
        need(psql("SELECT count(*) FROM pg_roles WHERE rolname='"+role+"'")=="0","Commerce role already exists; inspect before retry")
    for role in ROLES:
        need(command(["getent","passwd",role],allow_fail=True).returncode!=0,"Commerce OS user already exists")
        need(command(["getent","group",role],allow_fail=True).returncode!=0,"Commerce OS group already exists")
    need(psql("SELECT count(*) FROM pg_tables WHERE schemaname='teyza_registration' AND tablename LIKE 'commerce_%'")=="0","Commerce tables already exist")
    for sig in REQUIRED:
        need(psql("SELECT (to_regprocedure('teyza_registration."+sig+"') IS NOT NULL)::text")=="true","Required deployed registration function missing: "+sig)
    need(psql("SELECT (to_regclass('teyza_registration.owner_growth_drafts') IS NOT NULL)::text")=="true","Growth schema missing")
    ports=output(["ss","-H","-ltn"])
    need(not re.search(r":(?:18791|18792)\s",ports),"Commerce loopback port is in use")
    pid=output(["systemctl","show","teyza-public-payment.service","-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Existing payment runtime PID unavailable")
    node=root_path(Path("/proc")/pid/"exe")
    need(re.fullmatch(r"v22\.\d+\.\d+",output([node,"--version"])),"Existing Node 22 runtime required")
    # The existing registration installer sets NODE_PATH to the Admin
    # service's shared modules. The payment working directory is not the
    # package root. Use the same source, without reading secret environments.
    modules=shared_modules(node)
    print("EXISTING NODE AND SHARED POSTGRESQL DEPENDENCY: VERIFIED",flush=True)
    nginx=public_baseline()
    size=int(psql("SELECT pg_database_size(current_database())"))
    need(shutil.disk_usage("/root").free > size*2+100_000_000,"Insufficient private backup space")
    print("EXISTING PRODUCTION BASELINE: PASSED",flush=True)
    return node,modules,nginx

def write_private(path,data,mode=0o600):
    with open(path,"xb") as f:
        os.fchmod(f.fileno(),mode)
        f.write(data)

def make_runtime_dir(directory):
    # umask 077 is required for backups and credentials. Runtime paths
    # are root-owned public source directories, not secret directories.
    directory.mkdir(mode=0o755)
    directory.chmod(0o755)

def verify_existing_release():
    release=ROOT/RELEASE
    for folder in (ROOT,release,release/"commerce",ETC):
        need(not folder.is_symlink() and root_path(folder)==folder and folder.is_dir(),
             "Unexpected existing commerce directory")
    need(stat.S_IMODE(ETC.stat().st_mode)==0o700,"Private configuration permissions differ")
    need(set(p.name for p in ROOT.iterdir())=={RELEASE,"current"},"Unexpected commerce root entries")
    need((ROOT/"current").is_symlink() and os.readlink(ROOT/"current")==RELEASE,"Installed release pointer differs")
    need(set(p.name for p in ETC.iterdir())=={"RELEASE","historical-plan","selling-plan"},
         "Additional payment configuration exists; manual review required")
    for name,value in (("RELEASE",RELEASE),("historical-plan",HISTORICAL_PLAN),("selling-plan",SELLING_PLAN)):
        p=ETC/name
        need(not p.is_symlink() and root_path(p)==p and p.is_file() and stat.S_IMODE(p.stat().st_mode)==0o600
             and p.read_bytes()==(value+"\n").encode(),"Stored release or plan configuration differs: "+name)
    files={}
    for name,sha in FILES.items():
        p=release/name
        need(not p.is_symlink() and root_path(p)==p and p.is_file() and stat.S_IMODE(p.stat().st_mode)==0o644,
             "Unexpected installed source permissions: "+name)
        data=p.read_bytes()
        need(0<len(data)<500000 and blob(data)==sha,"Installed source mismatch: "+name)
        files[name]=data
    expected=set(FILES)|{"commerce"}
    actual={str(p.relative_to(release)) for p in release.rglob("*")}
    need(actual==expected,"Unexpected additional files in release")
    return release,files

def installed_schema(files):
    sql="\n".join(v.decode("utf8") for k,v in files.items() if k.endswith(".sql"))
    tables=set(re.findall(r"(?mi)^CREATE TABLE teyza_registration\.(commerce_[a-z0-9_]+)\s*\(",sql))
    functions=set(re.findall(r"(?mi)^CREATE(?: OR REPLACE)? FUNCTION teyza_registration\.(commerce_[a-z0-9_]+)\s*\(",sql))
    need(len(tables)==9 and len(functions)==30,"Pinned schema manifest differs")
    actual_tables=set(psql("SELECT tablename FROM pg_tables WHERE schemaname='teyza_registration' AND left(tablename,9)='commerce_'").splitlines())
    actual_functions=psql("SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='teyza_registration' AND left(p.proname,9)='commerce_'").splitlines()
    need(actual_tables==tables and set(actual_functions)==functions and len(actual_functions)==len(functions),
         "Existing commerce schema is incomplete or different; do not rerun migrations")
    role_rows=psql("SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,rolinherit FROM pg_roles WHERE left(rolname,15)='teyza_commerce_'").splitlines()
    expected_roles={r+"|t|f|f|f|f|f|f" for r in ROLES}|{"teyza_commerce_moderator|f|f|f|f|f|f|f"}
    need(set(role_rows)==expected_roles,"Existing commerce roles or privileges differ")
    need(psql("SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE left(r.rolname,15)='teyza_commerce_'")=="0",
         "Commerce role membership requires review")
    print("EXISTING COMMERCE SCHEMA: 9 TABLES, 30 FUNCTIONS, 3 RESTRICTED ROLES VERIFIED",flush=True)

def verify_no_credentials(unit):
    # systemctl show can format even empty structured arrays as a
    # non-empty placeholder. Query the real D-Bus array and require zero
    # elements, instead of treating its formatted text as a credential.
    destination="org.freedesktop.systemd1"
    object_path="/org/freedesktop/systemd1"
    # GetUnit only works for objects already resident in PID 1. An inactive
    # unit can be garbage collected between separate busctl processes.
    # The unit-path property interface instead loads the named unit from
    # disk on demand (systemd find_unit / manager_load_unit_from_dbus_path).
    # Read the expected unit identity and its typed credential properties
    # directly: no prerequisite GetUnit or transient in-memory reference.
    need(unit in UNITS,"Unexpected credential inspection unit")
    expected_path=object_path+"/unit/"+re.sub(r"[^A-Za-z0-9]",lambda m:"_"+format(ord(m.group()),"02x"),unit)
    def get(interface,*properties):
        result=command(["busctl","--system","--no-pager","get-property",destination,expected_path,
                        destination+interface,*properties],allow_fail=True)
        # Do not output raw bus properties or stderr, which could contain
        # credential data. Report the precise failed inspection instead.
        need(result.returncode==0,"Cannot inspect effective systemd property: "+unit+" "+",".join(properties)+" (exit "+str(result.returncode)+")")
        return result.stdout.decode().splitlines()
    identity=get(".Unit","Id","LoadState")
    need(identity==['s "'+unit+'"','s "loaded"'],"Unexpected D-Bus service identity or load state: "+unit)
    properties={
        "LoadCredential":"a(ss)", "LoadCredentialEncrypted":"a(ss)",
        "SetCredential":"a(say)", "SetCredentialEncrypted":"a(say)",
        "ImportCredential":"as", "ImportCredentialEx":"a(ss)"
    }
    values=get(".Service",*properties)
    need(len(values)==len(properties),"Unexpected credential property count: "+unit)
    for (prop,signature),value in zip(properties.items(),values):
        # Never print the returned data: a configured credential might
        # include a secret. Reject all nonempty or unexpected responses.
        need(value.split()==[signature,"0"],
             "Nonempty or unexpected credential property: "+unit+" "+prop)
    print("EFFECTIVE CREDENTIAL ARRAYS: "+unit+" EMPTY",flush=True)

def verify_locked_units(files,node,modules,active=False):
    expected=units(files,node,modules)
    for index,unit in enumerate(UNITS):
        target=Path("/etc/systemd/system")/unit
        need(not target.is_symlink() and root_path(target)==target and target.read_bytes()==expected[unit],
             "Installed unit differs from pinned locked configuration: "+unit)
        need(output(["systemctl","show",unit,"-p","FragmentPath","--value"])==str(target),"Unexpected effective unit location")
        for prop in ("DropInPaths","EnvironmentFiles","PassEnvironment"):
            need(not output(["systemctl","show",unit,"-p",prop,"--value"]),"Unexpected service override: "+unit+" "+prop)
        verify_no_credentials(unit)
        need(output(["systemctl","show",unit,"-p","NeedDaemonReload","--value"])=="no","Pending systemd configuration changes; review before starting")
        actual=set(shlex.split(output(["systemctl","show",unit,"-p","Environment","--value"])))
        wanted={"NODE_PATH="+str(modules)}
        if index==0:wanted.add("TEYZA_COMMERCE_ACCEPTED=false")
        else:wanted.update({"TEYZA_COMMERCE_PAYMENT_ENABLED=false","TEYZA_COMMERCE_PAYMENT_ENVIRONMENT=test"})
        need(actual==wanted,"Effective service environment differs from payment locks")
        need(output(["systemctl","show",unit,"-p","ActiveState","--value"]) in (("active",) if active else ("inactive","failed")),
             "Unexpected commerce service state; inspect before proceeding")
    print("EXISTING SERVICE CONFIGURATION: VERIFIED LOCKED, NO CREDENTIAL LOAD",flush=True)

def restricted_probes(release,node,modules):
    for index,role in enumerate(ROLES):
        # Run the real startup privilege check as the restricted OS user,
        # including node-postgres socket authentication. No business data,
        # token or provider secret is read.
        runtime=release/"commerce"/("merchant-runtime.cjs" if index==0 else "payment-runtime.cjs")
        js=("const role=process.argv[1];const {Pool}=require('pg');"
            "const db=new Pool({user:role,database:'teyza_staff',host:'/var/run/postgresql',"
            "max:1,connectionTimeoutMillis:4000,statement_timeout:8000});"
            "(async()=>{try{await require(process.argv[2]).checkRole(db);"
            "process.stdout.write('ROLE_OK');}catch(e){"
            "process.stdout.write('ROLE_ERROR:'+(typeof e.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(e.code)?e.code:'PRIVILEGE_CHECK'));"
            "process.exitCode=1;}finally{await db.end();}})();")
        probe=command(["runuser","-u",role,"--","/usr/bin/env","NODE_PATH="+str(modules),node,"-e",js,role,runtime],
                      timeout=25,allow_fail=True)
        result=probe.stdout.decode().strip()
        if probe.returncode or result!="ROLE_OK":
            detail=result if re.fullmatch(r"ROLE_ERROR:[A-Z0-9_]{1,40}",result) else "RUNTIME_LOAD_FAILED"
            need(False,"Restricted startup probe failed: "+role+" "+detail)
        print("RESTRICTED STARTUP PROBE: "+role+" PASSED",flush=True)

def resume_locked():
    release,files=verify_existing_release()
    print("INSTALLED RELEASE AND PAYSTACK PLAN FILES: VERIFIED",flush=True)
    installed_schema(files)
    nginx=public_baseline()
    pid=output(["systemctl","show","teyza-public-payment.service","-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Existing payment runtime PID unavailable")
    node=root_path(Path("/proc")/pid/"exe")
    need(re.fullmatch(r"v22\.\d+\.\d+",output([node,"--version"])),"Existing Node 22 runtime required")
    modules=shared_modules(node)
    verify_locked_units(files,node,modules)
    need(not re.search(r":(?:18791|18792)\s",output(["ss","-H","-ltn"])),"Commerce loopback port already in use")
    for role in ROLES:
        need(command(["getent","passwd",role],allow_fail=True).returncode==0 and
             command(["getent","group",role],allow_fail=True).returncode==0,"Existing OS identity missing: "+role)
    # Fix only three pinned application directories, never the private
    # configuration directory or existing production service paths.
    for folder in (ROOT,release,release/"commerce"):
        before=stat.S_IMODE(folder.stat().st_mode)
        need(before in (0o700,0o755),"Unexpected runtime directory mode: "+str(folder))
    for folder in (ROOT,release,release/"commerce"):
        before=stat.S_IMODE(folder.stat().st_mode)
        folder.chmod(0o755)
        print("RUNTIME DIRECTORY MODE: "+str(folder)+" "+oct(before)+" -> 0o755",flush=True)
    restricted_probes(release,node,modules)
    need(public_baseline()==nginx,"Existing public configuration changed")
    try:
        command(["systemctl","reset-failed",*UNITS],allow_fail=True)
        command(["systemctl","start",*UNITS],timeout=60)
        for attempt in range(10):
            try:locked_health();break
            except (RuntimeError,ValueError,subprocess.TimeoutExpired):
                if attempt==9:raise RuntimeError("Locked loopback health did not pass")
                time.sleep(2)
        need(public_baseline()==nginx,"Existing public configuration changed")
        command(["systemctl","enable",*UNITS],timeout=60)
    except BaseException:
        command(["systemctl","stop",*UNITS],allow_fail=True)
        for unit in UNITS:
            details=output(["systemctl","show",unit,"-p","Result","-p","ExecMainStatus","-p","ActiveState"])
            print(unit,details,flush=True)
        print("RECOVERY STOPPED; NEW SERVICES STOPPED; DATABASE PRESERVED",flush=True)
        raise
    print("LOCKED COMMERCE INSTALLATION: PASSED (RECOVERED)",flush=True)
    print("NO MIGRATIONS RERUN; PRIVATE CONFIGURATION REMAINS PROTECTED",flush=True)
    print("NO PUBLIC ROUTES OR EXISTING PAYMENT SETTINGS CHANGED",flush=True)
    print("CUSTOMER CHARGES INITIATED: NONE",flush=True)

# Separate public merchant activation: no provider key, live charge or
# webhook route is added. Preserve the existing registration payment system.
SITE=Path("/etc/nginx/sites-enabled/teyza-main-domain.conf")
GROWTH=Path("/opt/teyza-business-growth-site")
ASSETS={
    "growth-page":("business-growth.html","ec5bb1d44e071fc3a4b754377cc8c427bdc99435","b0c975b81568d7c723a0f4e398be745cee47d6a4"),
    "growth-js":("js/business-growth.mjs","12c430e2bda2de052773221d7002a6281bfa81c7","5b53bb0274413274282471e7c67a7242979b2c96"),
    "growth-auth":("js/business-growth-auth.mjs","433db9cadb4b6e08294152a7e1ccd1d95be93cd8","433db9cadb4b6e08294152a7e1ccd1d95be93cd8"),
    "growth-css":("assets/business-growth.css","8cb312c46493f6f9595e1cef1c3d2cc45f5fb65a","8cb312c46493f6f9595e1cef1c3d2cc45f5fb65a"),
}
ROUTE="/api/commerce/v1"
ROUTES=((ROUTE,"POST",18791),(ROUTE+"/health","GET",18791),
        (ROUTE+"/catalogue","GET",18791),(ROUTE+"/ads","GET",18791),
        (ROUTE+"/payment","POST",18792),(ROUTE+"/payment/health","GET",18792))
DROPIN=Path("/etc/systemd/system/teyza-commerce.service.d")

def proxy_candidate(raw):
    # The growth page is an exact location in the already deployed HTTPS
    # registration vhost. Require a single anchor and no previous commerce route.
    anchor=b"location = /business-growth.html "
    need(raw.count(anchor)==1,"Unexpected HTTPS growth route anchor")
    need(ROUTE.encode() not in raw,"Existing commerce proxy requires review")
    need(b"limit_req zone=teyza_combined_evidence " in raw and
         b"limit_conn teyza_combined_evidence_connections " in raw,
         "Existing rate limit configuration differs")
    lines=[]
    for route,method,port in ROUTES:
        lines.append("location = "+route+" {\n"
                     "        limit_except "+method+" { deny all; }\n"
                     "        client_max_body_size 16k;\n"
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
                     "        proxy_pass http://127.0.0.1:"+str(port)+";\n"
                     "    }")
    block="\n    ".join(lines).encode()
    return raw.replace(anchor,block+b"\n    "+anchor,1)

def atomic_public(path,data,mode):
    fd,name=tempfile.mkstemp(prefix=".teyza-commerce-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchmod(f.fileno(),mode);f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.lexists(name):os.unlink(name)

def assets_plan():
    need(root_path(GROWTH)==GROWTH and GROWTH.is_dir(),"Existing growth site missing")
    result={}
    for key,(relative,oldsha,newsha) in ASSETS.items():
        path=GROWTH/key
        need(not path.is_symlink() and root_path(path)==path and path.is_file(),
             "Unexpected growth asset: "+key)
        before=path.read_bytes()
        need(blob(before) in (oldsha,newsha),"Unknown existing growth asset: "+key)
        new=command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2",
                     "-fsS","--max-time","45","--max-filesize","500000",
                     "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+RELEASE+"/web/app-first/public/"+relative],timeout=50).stdout
        need(blob(new)==newsha,"Growth asset pin mismatch: "+key)
        result[key]=(path,before,new)
    auth=result["growth-auth"][2]
    found=re.findall(rb"apiKey:'(AIza[A-Za-z0-9_-]{30,80})'",auth)
    need(len(found)==1,"Pinned existing Firebase web key unavailable")
    return result,found[0].decode()

def http_probe(path,public=True,method="GET",body=None,origin=None):
    args=["curl","--disable","--noproxy","*","-sS","--max-time","12","--request",method,"-w","\n%{http_code}"]
    if public:
        args+=["--resolve","teyza.co.za:443:127.0.0.1"]
        url="https://teyza.co.za"+path
    else:
        port=18792 if path.startswith(ROUTE+"/payment") else 18791
        url="http://127.0.0.1:"+str(port)+path
    if body is not None:args+=["-H","Content-Type: application/json","--data",body]
    if origin is not None:args+=["-H","Origin: "+origin]
    raw=command(args+[url],timeout=15).stdout
    content,status=raw.rsplit(b"\n",1)
    return int(status),content

def verify_public_commerce(public):
    for path,field,value in ((ROUTE+"/health","merchantEnabled",True),(ROUTE+"/payment/health","checkoutReady",False)):
        status,raw=http_probe(path,public)
        data=json.loads(raw)
        need(status==200 and data.get("ok") is True and data.get(field) is value,"Unexpected health response: "+path)
        if path.endswith("/payment/health"):
            need(data.get("testReady") is False and data.get("provider")=="paystack" and data.get("customerCardPaymentsReady") is False,"Payment lock changed")
        else:need(data.get("paymentsEnabled") is False and data.get("customerCardPaymentsEnabled") is False,"Merchant payment lock changed")
    query="?latitude=-29.85&longitude=31.02&radius=3000"
    for route,field in ((ROUTE+"/catalogue","entries"),(ROUTE+"/ads","ads")):
        status,raw=http_probe(route+query,public)
        data=json.loads(raw)
        need(status==200 and data.get("ok") is True and isinstance(data.get(field),list),"Public commerce feed unavailable: "+route)
        print(("PUBLIC" if public else "LOOPBACK")+" "+field.upper()+" FEED: "+str(len(data[field]))+" returned",flush=True)
    for route,status,origin in ((ROUTE,401,None),(ROUTE,403,"https://example.invalid"),(ROUTE+"/payment",503,None)):
        actual,_=http_probe(route,public,"POST","{}",origin)
        need(actual==status,"Commerce authentication or payment lock differs: "+route+" HTTP "+str(actual))
    print(("PUBLIC" if public else "LOOPBACK")+" COMMERCE HEALTH AND AUTHENTICATION: VERIFIED; PAYMENT LOCKED",flush=True)

def activate_merchant():
    release,files=verify_existing_release()
    installed_schema(files)
    nginx=public_baseline()
    pid=output(["systemctl","show","teyza-public-payment.service","-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Existing payment runtime PID unavailable")
    node=root_path(Path("/proc")/pid/"exe")
    modules=shared_modules(node)
    verify_locked_units(files,node,modules,active=True)
    locked_health()
    restricted_probes(release,node,modules)
    site=root_path(SITE)
    need(site.is_file(),"Nginx site missing")
    raw=site.read_bytes()
    dump=command(["nginx","-T"]).stdout
    need(hashlib.sha256(dump).hexdigest()==nginx and dump.count(raw)==1,"Nginx baseline changed")
    need(ROUTE.encode() not in dump,"Commerce routing already configured elsewhere")
    candidate=proxy_candidate(raw)
    expected_hash=hashlib.sha256(dump.replace(raw,candidate,1)).hexdigest()
    assets,key=assets_plan()
    need(not os.path.lexists(DROPIN),"Merchant service override already exists")
    backup=Path(tempfile.mkdtemp(prefix="teyza-commerce-public-backup-",dir="/root"))
    write_private(backup/"nginx-original.conf",raw)
    for name,(_,before,_) in assets.items():write_private(backup/name,before)
    print("PRIVATE ROUTING AND WEBSITE BACKUP:",backup,flush=True)
    changed_assets=[];changed_proxy=False;created_drop=False
    try:
        need(public_baseline()==nginx and site.read_bytes()==raw,"Concurrent Nginx change")
        make_runtime_dir(DROPIN);created_drop=True
        # Existing public web API key, NOT a Paystack secret; no Google
        # project/billing change. Do not load any payment credentials.
        conf=("[Service]\nEnvironment=TEYZA_COMMERCE_ACCEPTED=true\n"
              "Environment=TEYZA_FIREBASE_WEB_API_KEY="+key+"\n").encode()
        write_private(DROPIN/"10-merchant-accepted.conf",conf,0o644)
        command(["systemctl","daemon-reload"])
        command(["systemctl","restart",UNITS[0]],timeout=60)
        for attempt in range(10):
            try:verify_public_commerce(False);break
            except (RuntimeError,ValueError,subprocess.TimeoutExpired):
                if attempt==9:raise
                time.sleep(3)
        need(public_baseline()==nginx and site.read_bytes()==raw,"Concurrent Nginx change")
        for name,(path,before,new) in assets.items():
            need(path.read_bytes()==before,"Concurrent growth website change")
            if before!=new:
                atomic_public(path,new,0o644);changed_assets.append(name)
        atomic_public(site,candidate,stat.S_IMODE(site.stat().st_mode));changed_proxy=True
        command(["nginx","-t"])
        need(hashlib.sha256(command(["nginx","-T"]).stdout).hexdigest()==expected_hash,"Unexpected Nginx configuration diff")
        command(["systemctl","reload","nginx"],timeout=60)
        time.sleep(3)
        verify_public_commerce(True)
        for name,(path,_,new) in assets.items():
            status,body=http_probe("/"+ASSETS[name][0])
            need(status==200 and body==new,"Growth website HTTP asset differs: "+name)
        need(public_baseline()==expected_hash,"Existing public routes or configuration changed")
    except BaseException:
        if changed_proxy:
            need(site.read_bytes()==candidate,"Concurrent proxy change; private backup requires manual recovery")
            atomic_public(site,raw,stat.S_IMODE(site.stat().st_mode))
            command(["nginx","-t"]);command(["systemctl","reload","nginx"],timeout=60)
        for name in reversed(changed_assets):
            path,before,new=assets[name]
            need(path.read_bytes()==new,"Concurrent website change; private backup requires manual recovery")
            atomic_public(path,before,0o644)
        if created_drop:
            (DROPIN/"10-merchant-accepted.conf").unlink(missing_ok=True)
            DROPIN.rmdir()
            command(["systemctl","daemon-reload"])
            command(["systemctl","restart",UNITS[0]],timeout=60)
        print("PUBLIC MERCHANT ACTIVATION STOPPED; ORIGINAL ROUTING AND LOCKED SERVICES RESTORED",flush=True)
        raise
    print("PUBLIC MERCHANT COMMERCE AND GROWTH WEBSITE: LIVE",flush=True)
    print("PAYSTACK CHECKOUT REMAINS LOCKED; NO WEBHOOK OR HISTORICAL BILLING CHANGE",flush=True)
    print("CUSTOMER CHARGES INITIATED: NONE",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=("preflight","install-locked","resume-locked","activate-merchant"))
    args=parser.parse_args()
    os.umask(0o077)
    need(os.geteuid()==0,"Root required")
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.operation=="resume-locked":
            resume_locked();return
        if args.operation=="activate-merchant":
            activate_merchant();return
        node,modules,nginx=preflight()
        files=fetch()
        prepared=units(files,node,modules)
        migrations=[n for n in sorted(files) if n.endswith(".sql")]
        need(len(migrations)==6,"Six migrations required")
        sql="SET LOCAL lock_timeout='8s';\nSET LOCAL statement_timeout='60s';\n"
        sql+="\n".join(migration_body(files[n]) for n in migrations)
        for role in ROLES:
            sql+="\nALTER ROLE "+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL;\nGRANT CONNECT ON DATABASE teyza_staff TO "+role+";\n"
        with tempfile.TemporaryDirectory(dir="/root",prefix="teyza-commerce-check-") as tmp:
            for name,data in files.items():
                if name.endswith(".cjs"):
                    p=Path(tmp)/Path(name).name;p.write_bytes(data)
                    command([node,"--check",p])
        need(psql("SELECT count(*) FROM pg_tables WHERE schemaname='teyza_registration' AND tablename LIKE 'commerce_%'")=="0","Concurrent schema change")
        need(public_baseline()==nginx,"Concurrent proxy change")
        print("PINNED COMMERCE SOURCE AND LOCKED UNIT CHECKS: PASSED",flush=True)
        if args.operation=="preflight":
            print("PREFLIGHT ONLY: NO INSTALLATION OR BILLING CHANGES",flush=True);return

        backup=Path(tempfile.mkdtemp(prefix="teyza-commerce-backup-",dir="/root"))
        print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
        # Root writes the archive, postgres only reads the database.
        with open(backup/"teyza_staff.dump","xb") as f:
            p=subprocess.run(["runuser","-u","postgres","--","pg_dump","-Fc","-d","teyza_staff"],
                             stdout=f,stderr=subprocess.PIPE,timeout=1800,check=False)
            need(p.returncode==0 and f.tell()>0,"Database backup failed")
        command(["pg_restore","--list",backup/"teyza_staff.dump"],timeout=90)
        print("PRIVATE DATABASE BACKUP: VERIFIED",flush=True)
        installed=[]
        try:
            for role in ROLES:
                command(["useradd","--system","--user-group","--no-create-home","--shell","/usr/sbin/nologin",role])
            # Verify the actual shared package can be resolved by the unprivileged
            # runtime accounts. No credential is read or copied.
            for role in ROLES:
                probe=command(["runuser","-u",role,"--","/usr/bin/env","NODE_PATH="+str(modules),
                               node,"-e","if(typeof require('pg').Pool!=='function')process.exit(2)"],allow_fail=True)
                need(probe.returncode==0,"Restricted commerce account cannot load existing pg dependency: "+role)
            make_runtime_dir(ROOT);ETC.mkdir(mode=0o700)
            release=ROOT/RELEASE;make_runtime_dir(release)
            make_runtime_dir(release/"commerce")
            for name,data in files.items():
                target=release/name
                write_private(target,data,0o644)
            (ROOT/"current").symlink_to(RELEASE,target_is_directory=True)
            write_private(ETC/"historical-plan",(HISTORICAL_PLAN+"\n").encode())
            write_private(ETC/"selling-plan",(SELLING_PLAN+"\n").encode())
            write_private(ETC/"RELEASE",(RELEASE+"\n").encode())
            for unit,data in prepared.items():
                target=Path("/etc/systemd/system")/unit
                write_private(target,data,0o644);installed.append(unit)
            command(["systemd-analyze","verify",*[str(Path("/etc/systemd/system")/u) for u in UNITS]],timeout=60)
            need(public_baseline()==nginx,"Concurrent proxy change")
            # One PostgreSQL transaction; a failure leaves the original schema unchanged.
            command(PSQL+["--single-transaction","-f","-"],data=sql.encode(),timeout=180)
            print("COMMERCE MIGRATIONS 001-006: COMMITTED TOGETHER",flush=True)
            for role in ROLES:
                actual=output(["runuser","-u",role,"--","psql","-X","-w","-v","ON_ERROR_STOP=1","-h","/var/run/postgresql","-U",role,"-d","teyza_staff","-Atc","SELECT current_user"])
                need(actual==role,"Commerce peer authentication failed")
            command(["systemctl","daemon-reload"])
            command(["systemctl","start",*UNITS],timeout=60)
            for attempt in range(10):
                try:locked_health();break
                except (RuntimeError,ValueError,subprocess.TimeoutExpired):
                    if attempt==9:raise
                    time.sleep(2)
            need(public_baseline()==nginx,"Existing production configuration changed")
            command(["systemctl","enable",*UNITS],timeout=60)
            print("LOCKED COMMERCE INSTALLATION: PASSED",flush=True)
            print("NO PUBLIC ROUTES OR EXISTING PAYMENT SETTINGS CHANGED",flush=True)
            print("CUSTOMER CHARGES INITIATED: NONE",flush=True)
        except BaseException:
            if installed:
                command(["systemctl","stop",*installed],allow_fail=True)
                command(["systemctl","disable",*installed],allow_fail=True)
            print("INSTALLATION STOPPED; NEW SERVICES STOPPED",flush=True)
            print("PRESERVE PRIVATE BACKUP AND ANY COMMITTED ADDITIVE SCHEMA; DO NOT RERUN BLINDLY",flush=True)
            raise

if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,subprocess.TimeoutExpired) as e:
        print("STOPPED:", str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True)
        raise SystemExit(1)
