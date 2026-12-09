#!/usr/bin/env python3
"""Install individually reviewed Zoho Campaigns dispatch on Teyza Staff V7.2."""
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

LOCATION_COMMIT = "142b6b0a3bc2624a41677fb56474af2881585309"
LOCATION_PIN = "9b1cda290bcac2a4c29b703fc19440ac684a9571"
CAMPAIGN_COMMIT = "20f35c907e1ab6099ff205e38d21bf77d415dd93"
EMAIL_COMMIT = "0fb07e54ddd246337732c4c4ef5f17299176a064"
EMAIL_PIN = "032dec349c15f0ce7741dfe6b5f27e307ae0421d"
OLD_EMAIL_COMMIT = "cb51934d7778658abd6eafdbf9e5632d9c36d584"
OLD_EMAIL_PIN = "885bc2e99894e6b8365c12d0dd68c09a108cb014"
PINS = {'voucher-dispatch.sql': '29abcb30b250b5480b45594c5a841be9917366b9', 'voucher-dispatch.cjs': 'c3896431683c7ae93ffaf25f09354a95712cecb1', 'voucher-composer.js': '53b2fd7cbc63da38ec71b52d321e2d4fa0e478de'}
SECRET = Path("/etc/teyza/teyza-campaigns.json")
DROPIN = Path("/etc/systemd/system/teyza-staff.service.d/90-voucher-campaigns.conf")
OLD = b"await jsonBody(req);throw err(403,'Marketing email dispatch requires a dedicated campaign provider; existing mailbox sending is disabled.');"
NEW = b"""const data=await jsonBody(req);
     only(data,['placeId','recipient','subject','body','evidence','attested','artwork']);
     await ops.run(id,token,'saved_details',{placeId:data.placeId});
     const contact=await contacts.lookup(id,token,{placeId:data.placeId},true);
     if(!same(await auth.session(token),id))throw err(403,'Session changed.');
     result=await require('./voucher-dispatch.cjs').dispatch(db,token,data,contact.contacts.email);"""

def require(ok, message):
    if not ok:
        raise RuntimeError(message)

def download(commit, path, pin):
    uri = "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+path
    data = subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45",uri],timeout=50)
    digest = hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
    require(digest == pin, "Source verification failed for "+path)
    return data

def server_candidate(raw):
    if raw.count(NEW)==1 and OLD not in raw: return raw
    require(raw.count(OLD)==1 and NEW not in raw, "Installed staff queue route differs")
    return raw.replace(OLD,NEW)

def ui_candidate(raw,script,old_email,new_email):
    # Replace the exact previously installed template, never an unknown variant.
    if raw.count(new_email)==1 and old_email not in raw:
        pass
    else:
        require(raw.count(old_email)==1 and new_email not in raw,"Installed voucher email template differs")
        raw=raw.replace(old_email,new_email,1)
    anchor=b"// Teyza Staff email composer."
    require(raw.count(anchor)==1,"Install the signup GPS and NBC voucher composer update first")
    if script in raw:
        require(raw.count(script)==1,"Duplicate campaign composer")
        return raw
    return raw.replace(anchor,script+b"\n"+anchor,1)

def index_candidate(raw):
    updates = {
        "Promotional dispatch and voucher redemption remain disabled.":
            "Staff can review voucher introductions in Business Acquisition. Voucher redemption remains disabled.",
        "Marketing email dispatch requires a dedicated campaign provider.":
            "Open a contact to review and send a voucher introduction via Zoho Campaigns.",
        "Campaign email sending is not connected yet. Prepare the message here and use an approved marketing service only for consenting recipients.":
            "Use Business Acquisition to review each introduction and send it via Zoho Campaigns to a business with recorded email permission.",
        "Campaign sending not connected": "Voucher introductions via Zoho Campaigns",
        "Prepare personalised messages from Business Acquisition. Direct marketing dispatch requires the approved campaign provider. Nothing is counted as sent until provider acceptance or an actual recorded send.":
            "Review each personalised voucher introduction in Business Acquisition. Check delivery and bounces in Zoho Campaigns.",
        "Direct campaign sending is not connected. You can copy the draft for an approved campaign provider after recording actual email permission. Opening the provider does not send an email.":
            "Review the address and message, then confirm the recorded email permission. Clicking Send submits this introduction to Zoho Campaigns.",
        "Copy approved draft": "Send voucher email via Zoho Campaigns",
    }
    for old, new in updates.items():
        raw = raw.replace(old.encode(), new.encode())
    return raw

def install(root, loc):
    loc.trusted(SECRET)
    require(SECRET.stat().st_mode & 0o077 == 0, "Campaigns credential must be readable only by root")
    data=json.loads(SECRET.read_text())
    require(data.get("region") in ("com","eu","in","com.au","jp","ca") and
            all(isinstance(data.get(k),str) and re.fullmatch(r"[a-zA-Z0-9_-]{3,128}",data[k]) for k in ("topicId","listKey","workflowKey","triggerKey")) and
            all(isinstance(data.get(k),str) and len(data[k])>=8 for k in ("clientId","clientSecret","refreshToken")) and
            data.get("templateVersion")=="voucher-introduction-v1","Complete the Campaigns connection and voucher workflow template first")
    address,g=loc.load()
    m=g.m
    g.wait_staff()
    require(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
    assets={name:download(CAMPAIGN_COMMIT,"services/teyza-staff-campaigns/"+name,pin) for name,pin in PINS.items()}
    old_email=download(OLD_EMAIL_COMMIT,"services/teyza-vps-registration/nbc-voucher-email.js",OLD_EMAIL_PIN)
    new_email=download(EMAIL_COMMIT,"services/teyza-staff-campaigns/voucher-email-v2.js",EMAIL_PIN)
    gw=loc.STAFF/"gateway.cjs"
    gateway=loc.trusted(gw)
    plan={gw:(gateway,server_candidate(gateway),gw.stat())}
    runtime=loc.STAFF/"voucher-dispatch.cjs"
    previous=loc.trusted(runtime) if os.path.lexists(runtime) else None
    require(previous in (None,assets[runtime.name]),"Unexpected Campaigns adapter")
    plan[runtime]=(previous,assets[runtime.name],gw.stat())
    routes={}
    for key,(name,route) in loc.BUNDLES.items():
        path=loc.STAFF/name
        if key!="v5" and not os.path.lexists(path):continue
        raw=loc.trusted(path)
        require(g.checked_admin_probe(route,200)==raw,"Existing staff asset differs")
        plan[path]=(raw,ui_candidate(raw,assets["voucher-composer.js"],old_email,new_email),path.stat())
        routes[path]=route
    for i,(_,(_,new,_)) in enumerate(plan.items()):
        js=root/(str(i)+".cjs");js.write_bytes(new)
        m.command(["node","--check",js])
    index=loc.STAFF/"index.html"
    raw=loc.trusted(index)
    require(g.checked_admin_probe("/admin/",200)==raw,"Existing Admin page differs")
    plan[index]=(raw,index_candidate(raw),index.stat())
    routes[index]="/admin/"
    require(DROPIN.parent.is_dir() and DROPIN.parent.resolve()==DROPIN.parent and
            all(p.stat().st_uid==0 and not p.stat().st_mode & 0o022 for p in (DROPIN.parent,*DROPIN.parent.parents)),"Unexpected systemd configuration directory")
    credential_line=b"[Service]\nLoadCredential=teyza-campaigns.json:/etc/teyza/teyza-campaigns.json\n"
    previous=loc.trusted(DROPIN) if os.path.lexists(DROPIN) else None
    require(previous in (None,credential_line),"Existing credential mapping differs")
    plan[DROPIN]=(previous,credential_line,gw.stat())
    sql=assets["voucher-dispatch.sql"]
    marker=PINS["voucher-dispatch.sql"]
    table="to_regclass('teyza.voucher_campaign_attempt')"
    if m.psql("SELECT ("+table+" IS NULL)::int")=="1":
        migration=sql.replace(b"COMMIT;",("COMMENT ON TABLE teyza.voucher_campaign_attempt IS '"+marker+"';\nCOMMIT;").encode())
        m.command(m.PSQL+["-w","-f","-"],data=migration,timeout=60)
    require(m.psql("SELECT obj_description("+table+",'pg_class')")==marker,"Unexpected Campaigns schema version")
    backup=Path(tempfile.mkdtemp(prefix="teyza-voucher-campaigns-backup-",dir="/root"))
    for i,(path,(old,_,_)) in enumerate(plan.items()):
        if old is not None:m.write_private(backup/str(i),old)
    m.write_private(backup/"paths.json",json.dumps([str(path) for path in plan]).encode())
    changed=[]
    try:
        for path,(old,new,meta) in plan.items():
            if old==new:continue
            require((loc.trusted(path) if os.path.lexists(path) else None)==old,"Concurrent change to "+path.name)
            g.atomic(path,new,meta);changed.append(path)
        if changed:
            m.command(["systemctl","daemon-reload"]);m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
        g.wait_staff()
        for path,route in routes.items():
            require(g.checked_admin_probe(route,200)==plan[path][1],"New campaign composer is not served")
        g.checked_admin_probe("/admin/communications/queue",401,post=True)
    except BaseException:
        for path in reversed(changed):
            old,new,meta=plan[path]
            require(loc.trusted(path)==new,"Concurrent change during restore; backup "+str(backup))
            if old is None:path.unlink()
            else:g.atomic(path,old,meta)
        if changed:
            m.command(["systemctl","daemon-reload"]);m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
        raise
    print("CAMPAIGNS COMPOSER INSTALLED. No external email was sent. Backup:",backup)

def main():
    require(os.geteuid()==0,"Run from the authorized VPS root session")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="teyza-voucher-install-",dir="/root") as tmp:
        root=Path(tmp);module=root/"location.py"
        module.write_bytes(download(LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",LOCATION_PIN))
        spec=importlib.util.spec_from_file_location("location",module)
        loc=importlib.util.module_from_spec(spec);spec.loader.exec_module(loc)
        with open("/run/lock/teyza-commerce-install.lock","a") as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,loc)

if __name__=="__main__":
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__);raise SystemExit(1)
