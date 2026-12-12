#!/usr/bin/env python3
"""Publish a CI-verified direct-install candidate and narrow Android App Links.
Requires the operator-transferred GitHub artifact and independently verified
archive SHA256. Does not modify registration, payments, auth, or referral data.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import stat
import subprocess
import tempfile
import zipfile

REPO="Gatcheni2025/Business-lift"
ORIGINAL="bf824d2f2d753117d5158a55bdc2618dc0695f5b"
HELPER="tools/vps-deployment/install-share10-referrals.py"
HELPER_PIN="3baa33c51daaba56243543df623db4e0bd7bc184"
WEB_PINS={
 "referral.html":"2b3b45b4e30e7fe045411e9c40d5ada24b00dd24",
 "js/referral-entry.js":"fcc331e1f23ba79cd83e67623a4b839de7429a45",
}
VERSION="1.0.88+100"
SUPPORTED_VERSIONS=("1.0.87+99",VERSION)
APK_NAME="teyza-"+VERSION.replace("+","-")+"-signed.apk"
DOMAIN="https://teyza.co.za"
PACKAGE="com.asiyedriver.asiye"
APK_PATH="/app/teyza.apk"
ASSOCIATION="/.well-known/assetlinks.json"

def need(condition,message):
    if not condition:raise RuntimeError(message)

def sha(path):
    with path.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()

def blob(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()

def download(commit,path,pin):
    data=subprocess.check_output(["curl","--disable","--noproxy","*","--proto","=https","-fsS","--max-time","40",
      f"https://raw.githubusercontent.com/{REPO}/{commit}/{path}"],timeout=45)
    need(blob(data)==pin,"Source fingerprint differs: "+path)
    return data

def validate_archive(archive,expected,commit,staged,version=VERSION):
    need(version in SUPPORTED_VERSIONS,"Unsupported release version")
    apk_name="teyza-"+version.replace("+","-")+"-signed.apk"
    need(re.fullmatch(r"[a-f0-9]{64}",expected or "") and sha(archive)==expected,
      "Artifact ZIP must match the SHA256 published by the successful GitHub run")
    with zipfile.ZipFile(archive) as z:
        need(sorted(z.namelist())==sorted([apk_name,"release-manifest.json"]),"Unexpected direct-install archive contents")
        info=z.getinfo("release-manifest.json")
        need(info.file_size<=100000 and not stat.S_ISLNK(info.external_attr>>16),"Invalid release manifest")
        m=json.loads(z.read(info))
        need(m.get("platform")=="android" and m.get("signing")=="signed" and m.get("commit")==commit
         and m.get("version")==version and m.get("releasePurpose")=="commerce_qa_only"
         and m.get("applicationId")==PACKAGE and m.get("apkAlignment16KiBChecked") is True,
          "Artifact is not the exact verified signed Android candidate")
        v=m.get("androidStoreVerification",{})
        cert=v.get("certificateSha256","")
        need(v.get("applicationId")==PACKAGE and v.get("versionName")==version.split("+")[0]
          and v.get("versionCode")==int(version.split("+")[1]) and re.fullmatch(r"[a-f0-9]{64}",cert),
          "APK identity or signing certificate evidence differs")
        info=z.getinfo(apk_name)
        need(1000000<=info.file_size<=400000000 and not stat.S_ISLNK(info.external_attr>>16),"Invalid APK archive entry")
        with z.open(info) as src,staged.open("wb") as out:
            while chunk:=src.read(1024*1024):out.write(chunk)
        digest=sha(staged)
        need(m.get("sha256",{}).get(apk_name)==digest,"APK hash differs from the verified signing manifest")
        return cert,digest

def fingerprint(value):
    s=value.replace(":","").strip().lower()
    need(re.fullmatch(r"[a-f0-9]{64}",s),"Expected a public SHA256 signing certificate fingerprint")
    return ":".join(s[i:i+2].upper() for i in range(0,64,2))

def public_get(path):
    return subprocess.check_output(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1",
      "-fsS","--max-time","20",DOMAIN+path],timeout=25)

def candidate_proxy(raw,root):
    anchor=b"location = /referral.html "
    need(raw.count(anchor)==1,"Referral landing route not uniquely located")
    need(APK_PATH.encode() not in raw and ASSOCIATION.encode() not in raw and b"location = /referrals.html " not in raw,
      "APK or association already configured; inspect before replacing")
    prefix=f"""location = /referrals.html {{
        return 302 /referral.html$is_args$args;
    }}
    location = {APK_PATH} {{
        limit_except GET {{ deny all; }}
        alias {root}/site/app/teyza.apk;
        default_type application/vnd.android.package-archive;
        types {{}}
        add_header Content-Disposition 'attachment; filename="teyza.apk"' always;
        add_header X-Content-Type-Options nosniff always;
        add_header Cache-Control "no-store" always;
    }}
    location = {ASSOCIATION} {{
        limit_except GET {{ deny all; }}
        alias {root}/site/assetlinks.json;
        default_type application/json;
        types {{}}
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options nosniff always;
    }}
    """.encode()
    return raw.replace(anchor,prefix+anchor,1)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["preflight","install"])
    parser.add_argument("--commit",required=True)
    parser.add_argument("--artifact",required=True,type=Path)
    parser.add_argument("--artifact-sha256",required=True)
    parser.add_argument("--version",choices=SUPPORTED_VERSIONS,default=VERSION)
    parser.add_argument("--play-signing-sha256",default="",help="Optional separate public Play app-signing SHA256 from Play Console")
    args=parser.parse_args()
    os.umask(0o077)
    need(os.geteuid()==0 and re.fullmatch(r"[a-f0-9]{40}",args.commit),"Root operator and exact successful commit required")
    with open("/run/lock/teyza-referrals-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix="teyza-apk-stage-",dir="/root") as work:
            work=Path(work)
            helper=work/"helper.py";helper.write_bytes(download(ORIGINAL,HELPER,HELPER_PIN))
            m=runpy.run_path(str(helper))
            run,text=m["run"],m["text"]
            root=m["ROOT"];site=m["trusted"](m["SITE"])
            for unit in ["nginx.service",m["UNIT"],"teyza-commerce.service","teyza-staff.service"]:
                need(text(["systemctl","is-active",unit])=="active",unit+" unavailable")
            # Upgrade the live reward ledger separately using the earlier reviewed
            # schema-3 migration before replacing its pinned web assets.
            health=json.loads(public_get("/api/referrals/v1/health"))
            need(health.get("schema")==3 and health.get("continuingRewards") is True and health.get("automaticPayouts") is False,
              "Upgrade the existing referral service to schema 3 before publishing the new APK")
            raw=site.read_bytes();dump=run(["nginx","-T"])
            need(dump.count(raw)==1,"Unexpected active nginx site")
            # Reconstruct the exact managed block for subsequent signed updates.
            anchor=b"location = /referral.html "
            empty=anchor+b"{"
            managed=candidate_proxy(empty,root).removesuffix(empty)
            alias=b"location = /referrals.html {\n        return 302 /referral.html$is_args$args;\n    }\n    "
            legacy=managed.removeprefix(alias)
            updating=raw.count(managed)==1 or raw.count(legacy)==1
            if updating:
                original=raw.replace(managed,b"",1) if raw.count(managed)==1 else raw.replace(legacy,b"",1)
                candidate=candidate_proxy(original,root)
                need(dump.count(b"location = /app/teyza.apk")==1 and dump.count(b"location = /.well-known/assetlinks.json")==1,
                  "Unexpected duplicate managed download routes")
            else:
                need(b"location = /app/teyza.apk" not in dump and b"location = /.well-known/assetlinks.json" not in dump,
                  "Existing exact download/association route requires inspection")
                candidate=candidate_proxy(raw,root)
            # Preserve other website associations rather than silently replacing them.
            response=subprocess.run(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1",
                "-sS","--max-time","12","-w","\n%{http_code}",DOMAIN+ASSOCIATION],capture_output=True,timeout=15)
            need(response.returncode==0,"Existing association could not be checked")
            data,code=response.stdout.rsplit(b"\n",1)
            existing=[]
            if code==b"200":
                try: existing=json.loads(data)
                except ValueError:existing=None
                need(updating or existing==[] or existing is None,
                  "Existing Digital Asset Links must be preserved; review manually")
            if updating:
                need(code==b"200" and isinstance(existing,list) and len(existing)==1 and isinstance(existing[0],dict),
                  "Existing managed association could not be verified")
                target=existing[0].get("target",{})
                need(existing[0].get("relation")==["delegate_permission/common.handle_all_urls"] and
                  target.get("namespace")=="android_app" and target.get("package_name")==PACKAGE and
                  isinstance(target.get("sha256_cert_fingerprints"),list) and target["sha256_cert_fingerprints"],
                  "Existing association is not a managed Teyza association")
            staged=work/"verified.apk"
            cert,digest=validate_archive(args.artifact.resolve(strict=True),args.artifact_sha256,args.commit,staged,args.version)
            fingerprints=[fingerprint(cert)]
            if updating:
                previous=[fingerprint(x) for x in target["sha256_cert_fingerprints"]]
                need(fingerprints[0] in previous,"APK signing certificate changed; manual review required")
                fingerprints=list(dict.fromkeys(previous+fingerprints))
            if args.play_signing_sha256:
                other=fingerprint(args.play_signing_sha256)
                if other not in fingerprints:fingerprints.append(other)
            association=json.dumps([{"relation":["delegate_permission/common.handle_all_urls"],"target":{
                "namespace":"android_app","package_name":PACKAGE,"sha256_cert_fingerprints":fingerprints}}],indent=2).encode()+b"\n"
            web={root/"site"/name:download(args.commit,"web/app-first/public/"+name,pin) for name,pin in WEB_PINS.items()}
            # Do not overwrite an unexpected, manually edited landing page.
            prior={"referral.html":"0c4bf120e450695c950b14d1757dccd8689c82c8",
             "js/referral-entry.js":"5d43a56d85135c49f392378ff63e552f0a1194a7"}
            for name,pin in prior.items():
                target=m["trusted"](root/"site"/name)
                need(blob(target.read_bytes()) in ([pin,WEB_PINS[name]] if updating else [pin]),"Existing referral page differs: "+name)
            for file,data in web.items():
                if file.suffix==".js":
                    pid=text(["systemctl","show",m["UNIT"],"-p","MainPID","--value"])
                    node=m["trusted"](Path("/proc")/pid/"exe")
                    run([node,"--check","-"],data)
            apk=root/"site/app/teyza.apk";asset=root/"site/assetlinks.json"
            if updating:
                m["trusted"](apk);m["trusted"](asset)
                need(json.loads(asset.read_bytes())==existing,"Existing association file differs")
                need(apk.is_file() and 1000000<=apk.stat().st_size<=400000000,"Existing APK invalid")
            else:
                need(not os.path.lexists(apk.parent) and not os.path.lexists(asset),"Direct-install storage already exists; review manually")
            print("PREFLIGHT PASSED: exact signed APK and referral schema 3 verified.",flush=True)
            print("APK SHA256:",digest,flush=True)
            print("APK signing SHA256:",fingerprints[0],flush=True)
            if args.operation=="preflight":return
            backup=Path(tempfile.mkdtemp(prefix="teyza-referral-apk-backup-",dir="/root"))
            (backup/"nginx.conf").write_bytes(raw)
            old={path:(path.read_bytes(),stat.S_IMODE(path.stat().st_mode)) for path in web}
            for i,(path,(data,mode)) in enumerate(old.items()):(backup/("web-"+str(i))).write_bytes(data)
            proxy_changed=False
            if updating:
                import shutil
                shutil.copyfile(apk,backup/"previous.apk")
                (backup/"previous-assetlinks.json").write_bytes(asset.read_bytes())
            try:
                apk.parent.mkdir(mode=0o755,exist_ok=updating);apk.parent.chmod(0o755)
                # Publish only the checked binary. No ZIP or private data exposed.
                fd,tmp=tempfile.mkstemp(prefix=".apk-",dir=apk.parent)
                try:
                    with os.fdopen(fd,"wb") as out,staged.open("rb") as src:
                        while chunk:=src.read(1024*1024):out.write(chunk)
                        out.flush();os.fsync(out.fileno());os.fchmod(out.fileno(),0o644)
                    os.replace(tmp,apk)
                finally:
                    if os.path.lexists(tmp):os.unlink(tmp)
                m["atomic"](asset,association,0o644)
                need(site.read_bytes()==raw and run(["nginx","-T"])==dump,"Concurrent nginx modification")
                m["atomic"](site,candidate,stat.S_IMODE(site.stat().st_mode));proxy_changed=True
                run(["nginx","-t"])
                need(run(["nginx","-T"])==dump.replace(raw,candidate,1),"Unexpected nginx changes")
                run(["systemctl","reload","nginx"])
                need(json.loads(public_get(ASSOCIATION))==json.loads(association),"Android association mismatch")
                # Verify a complete download through HTTPS, not merely local storage.
                served=work/"served.apk"
                subprocess.check_call(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1",
                  "-fsS","--max-time","120","-o",str(served),DOMAIN+APK_PATH],timeout=125)
                need(sha(served)==digest,"Served APK does not match signed CI artifact")
                for path,data in web.items():m["atomic"](path,data,old[path][1])
                for name in WEB_PINS:
                    need(public_get("/"+name)==web[root/"site"/name],"Public referral asset differs: "+name)
                need(json.loads(public_get("/api/referrals/v1/health")).get("schema")==3,"Referral service changed")
            except BaseException:
                for path,(data,mode) in old.items():m["atomic"](path,data,mode)
                if proxy_changed:
                    need(site.read_bytes()==candidate,"Concurrent nginx change; inspect private backup")
                    m["atomic"](site,raw,stat.S_IMODE(site.stat().st_mode))
                    run(["nginx","-t"]);run(["systemctl","reload","nginx"])
                if updating:
                    import shutil
                    fd,tmp=tempfile.mkstemp(prefix=".restore-",dir=apk.parent)
                    try:
                        with os.fdopen(fd,"wb") as out,(backup/"previous.apk").open("rb") as src:
                            shutil.copyfileobj(src,out);out.flush();os.fsync(out.fileno());os.fchmod(out.fileno(),0o644)
                        os.replace(tmp,apk)
                    finally:
                        if os.path.lexists(tmp):os.unlink(tmp)
                    m["atomic"](asset,(backup/"previous-assetlinks.json").read_bytes(),0o644)
                else:
                    apk.unlink(missing_ok=True);asset.unlink(missing_ok=True)
                    if apk.parent.exists():apk.parent.rmdir()
                print("Publication stopped. Previous public routes restored. Backup:",backup,flush=True)
                raise
            print("DIRECT APK AND REFERRAL ROUTING VERIFIED:",DOMAIN+APK_PATH,flush=True)
            print("Physical-device verification remains required; this is a signed direct-install QA candidate.",flush=True)

if __name__=="__main__":
    try:main()
    except Exception as exc:
        print("STOPPED:",exc)
        raise SystemExit(1)
