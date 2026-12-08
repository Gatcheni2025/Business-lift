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

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=("preflight","install-locked"))
    args=parser.parse_args()
    os.umask(0o077)
    need(os.geteuid()==0,"Root required")
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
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
            ROOT.mkdir(mode=0o755);ETC.mkdir(mode=0o700)
            release=ROOT/RELEASE;release.mkdir(mode=0o755)
            (release/"commerce").mkdir(mode=0o755)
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
