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
ONE_CLICK_COMMIT = "3447b263f8b09832820823b121895074bdb4cb9d"
ONE_CLICK_PINS = {"voucher-one-click.sql": "ff3091dd3b7757ba24b73984c80b977dfcba8273", "voucher-dispatch.cjs": "e0f61e535b57e4f0425d69d7e7ee575413b96e30", "voucher-composer.js": "bba70e966e257b0e1d89d34140040870a8fcee29"}
PERSISTENT_COMMIT = "7e6e44d30511044611518253037dd9a89e1b68c3"
PERSISTENT_PINS = {"voucher-send-status.sql": "709cc300ba143a1c621fe815ae20f1ab4068e419", "voucher-dispatch.cjs": "15f147fd5547bd3f94168b1232347425c86821f4", "voucher-composer.js": "666b665f095ee0006e4bcb467011aef0fe55ddb7"}
EMAIL_COMMIT = "a455a55a368ed3f5185442f414616e43b4940f4d"
EMAIL_PIN = "8fd9d06595eebc3145e17552340c1e8916d7428c"
OLD_EMAIL_COMMIT = "cb51934d7778658abd6eafdbf9e5632d9c36d584"
OLD_EMAIL_PIN = "885bc2e99894e6b8365c12d0dd68c09a108cb014"
PINS = {'voucher-dispatch.sql': '29abcb30b250b5480b45594c5a841be9917366b9', 'voucher-dispatch.cjs': 'c3896431683c7ae93ffaf25f09354a95712cecb1', 'voucher-composer.js': '53b2fd7cbc63da38ec71b52d321e2d4fa0e478de'}
SECRET = Path("/etc/teyza/teyza-campaigns.json")
DROPIN = Path("/etc/systemd/system/teyza-staff.service.d/90-voucher-campaigns.conf")
OLD = b"await jsonBody(req);throw err(403,'Marketing email dispatch requires a dedicated campaign provider; existing mailbox sending is disabled.');"
PREVIOUS = b"""const data=await jsonBody(req);
     only(data,['placeId','recipient','subject','body','evidence','attested','artwork']);
     await ops.run(id,token,'saved_details',{placeId:data.placeId});
     const contact=await contacts.lookup(id,token,{placeId:data.placeId},true);
     if(!same(await auth.session(token),id))throw err(403,'Session changed.');
     result=await require('./voucher-dispatch.cjs').dispatch(db,token,data,contact.contacts.email);"""
ONE_CLICK = PREVIOUS.replace(b"'subject','body','evidence','attested','artwork'",b"'subject','body'")
NEW = ONE_CLICK.replace(b"'subject','body'",b"'subject','body','action'").replace(b"await ops.run(id,token,'saved_details'",b"if(data.action!=='status')await ops.run(id,token,'saved_details'")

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
    known=(OLD,PREVIOUS,ONE_CLICK)
    if raw.count(NEW)==1 and not any(old in raw for old in known): return raw
    matches=[old for old in known if raw.count(old)==1]
    require(len(matches)==1 and NEW not in raw, "Installed staff queue route differs")
    return raw.replace(matches[0],NEW,1)

def ui_candidate(raw,script,old_scripts,old_emails,new_email):
    # Replace the exact previously installed template, never an unknown variant.
    if raw.count(new_email)!=1 or any(old in raw for old in old_emails):
        matches=[old for old in old_emails if raw.count(old)==1]
        require(len(matches)==1 and new_email not in raw,"Installed voucher email template differs")
        raw=raw.replace(matches[0],new_email,1)
    anchor=b"// Teyza Staff email composer."
    require(raw.count(anchor)==1,"Install the signup GPS and NBC voucher composer update first")
    render=b"d=teyzaVoucherDrafts(currentContact.state);"
    hook=render+b"queueMicrotask(()=>refreshTeyzaVoucherSend());"
    if hook not in raw:
        require(raw.count(render)==1,"Existing voucher composer rendering differs")
        raw=raw.replace(render,hook,1)
    require(raw.count(hook)==1,"Duplicate voucher status refresh")
    if script in raw:
        require(raw.count(script)==1 and not any(old in raw for old in old_scripts),"Duplicate campaign composer")
        return raw
    matches=[old for old in old_scripts if old in raw]
    require(len(matches)<=1,"Mixed previous composers")
    if matches:
        require(raw.count(matches[0])==1,"Duplicate previous composer")
        return raw.replace(matches[0],script,1)
    return raw.replace(anchor,script+b"\n"+anchor,1)

def index_candidate(raw):
    updates = {
        "Promotional dispatch and voucher redemption remain disabled.":
            "Send voucher introductions in Business Acquisition to businesses with recorded permission.",
        "Marketing email dispatch requires a dedicated campaign provider.":
            "Open a contact and send a voucher introduction via Zoho Campaigns.",
        "Campaign email sending is not connected yet. Prepare the message here and use an approved marketing service only for consenting recipients.":
            "Use Business Acquisition to review each introduction and send it via Zoho Campaigns to a business with recorded email permission.",
        "Campaign sending not connected": "Voucher introductions via Zoho Campaigns",
        "Prepare personalised messages from Business Acquisition. Direct marketing dispatch requires the approved campaign provider. Nothing is counted as sent until provider acceptance or an actual recorded send.":
            "Send individual voucher introductions in Business Acquisition. Check confirmed sending and bounces in Zoho Campaigns.",
        "Direct campaign sending is not connected. You can copy the draft for an approved campaign provider after recording actual email permission. Opening the provider does not send an email.":
            "Click Send to submit the email to Zoho Campaigns. Recorded permission is checked on the server.",
        "Review &amp; send": "Send",
        "Review & send": "Send",
        "Copy approved draft": "Send",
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
    original={name:download(CAMPAIGN_COMMIT,"services/teyza-staff-campaigns/"+name,pin) for name,pin in PINS.items()}
    one_click={name:download(ONE_CLICK_COMMIT,"services/teyza-staff-campaigns/"+name,pin) for name,pin in ONE_CLICK_PINS.items()}
    assets={**original,**one_click,**{name:download(PERSISTENT_COMMIT,"services/teyza-staff-campaigns/"+name,pin) for name,pin in PERSISTENT_PINS.items()}}
    old_email=download(OLD_EMAIL_COMMIT,"services/teyza-vps-registration/nbc-voucher-email.js",OLD_EMAIL_PIN)
    previous_email=download("54ee677301b979e74650ace21271566d16598a75","services/teyza-staff-campaigns/voucher-email-v2.js","abfc3d289ba2392eb41372d82a2de245dc62802e")
    app_first_email=download("0fb07e54ddd246337732c4c4ef5f17299176a064","services/teyza-staff-campaigns/voucher-email-v2.js","032dec349c15f0ce7741dfe6b5f27e307ae0421d")
    new_email=download(EMAIL_COMMIT,"services/teyza-staff-campaigns/voucher-email-v2.js",EMAIL_PIN)
    gw=loc.STAFF/"gateway.cjs"
    gateway=loc.trusted(gw)
    plan={gw:(gateway,server_candidate(gateway),gw.stat())}
    runtime=loc.STAFF/"voucher-dispatch.cjs"
    previous=loc.trusted(runtime) if os.path.lexists(runtime) else None
    require(previous in (None,original[runtime.name],one_click[runtime.name],assets[runtime.name]),"Unexpected Campaigns adapter")
    plan[runtime]=(previous,assets[runtime.name],gw.stat())
    routes={}
    for key,(name,route) in loc.BUNDLES.items():
        path=loc.STAFF/name
        if key!="v5" and not os.path.lexists(path):continue
        raw=loc.trusted(path)
        require(g.checked_admin_probe(route,200)==raw,"Existing staff asset differs")
        plan[path]=(raw,ui_candidate(raw,assets["voucher-composer.js"],(original["voucher-composer.js"],one_click["voucher-composer.js"]),(old_email,previous_email,app_first_email),new_email),path.stat())
        routes[path]=route
    # Use the same trusted Node executable as the active staff service.
    # Its runtime may not be installed on root's interactive PATH.
    pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
    require(pid.isdigit() and int(pid)>1,"Staff service inactive")
    node=m.root_path(Path("/proc")/pid/"exe")
    for i,(_,(_,new,_)) in enumerate(plan.items()):
        js=root/(str(i)+".cjs");js.write_bytes(new)
        m.command([node,"--check",js])
    print("PASS: Campaigns JavaScript validated using active staff runtime",flush=True)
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
    one_click_table="to_regclass('teyza.voucher_campaign_permission')"
    one_click_marker=ONE_CLICK_PINS["voucher-one-click.sql"]
    if m.psql("SELECT ("+one_click_table+" IS NULL)::int")=="1":
        migration=assets["voucher-one-click.sql"].replace(b"COMMIT;",("COMMENT ON TABLE teyza.voucher_campaign_permission IS '"+one_click_marker+"';\nCOMMIT;").encode())
        m.command(m.PSQL+["-w","-f","-"],data=migration,timeout=60)
    require(m.psql("SELECT obj_description("+one_click_table+",'pg_class')")==one_click_marker,"Unexpected one-click permission schema version")
    state_proc="to_regprocedure('teyza.voucher_campaign_state(bytea,text,text)')"
    state_marker=PERSISTENT_PINS["voucher-send-status.sql"]
    if m.psql("SELECT ("+state_proc+" IS NULL)::int")=="1":
        migration=assets["voucher-send-status.sql"].replace(b"COMMIT;",("COMMENT ON FUNCTION teyza.voucher_campaign_state(bytea,text,text) IS '"+state_marker+"';\nCOMMIT;").encode())
        m.command(m.PSQL+["-w","-f","-"],data=migration,timeout=60)
    require(m.psql("SELECT obj_description("+state_proc+",'pg_proc')")==state_marker,"Unexpected persistent voucher status schema")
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
    except FileNotFoundError as e:
        # Report missing path names without logging configuration or credentials.
        name=Path(os.fsdecode(e.filename)).name if e.filename else "unknown"
        print("STOPPED: Required file or executable not found:",name,flush=True);raise SystemExit(1)
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__);raise SystemExit(1)
