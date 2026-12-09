#!/usr/bin/env python3
"""Upgrade the already deployed Teyza Campaigns composer, not Zoho credentials."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

REPO="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"
BASE_COMMIT="4768ae1a57dbf4dd6c41f2e8a890f02f4e3cb3d8"
BASE_PIN="e110f817a055660b4532478da5d8513443f97cd5"
ASSET_COMMIT="10e73efaccf83f59edb516c0e92f4264600d7fb5"
PINS={
    "voucher-save-send-route.cjs":"6dc3f34d27450091ab9c095e5268d915b4c689a8",
    "voucher-save-send-ui.js":"e849f98b61a9a63e903d0d1e18261889a1ba5751",
    "voucher-save-send.sql":"d5e8a8d7d5741a43c67534cb567f5c34ef262b38",
    "voucher-dispatch.cjs":"41d37071fc0817a3fff5cb7d166286c228b30449",
    "contact-indicators.js":"bab8c76614c7357722df6f50b07eb5552dca5aad",
    "voucher-composer.js":"666b665f095ee0006e4bcb467011aef0fe55ddb7",
    "voucher-email-v2.js":"8fd9d06595eebc3145e17552340c1e8916d7428c",
}
OLD_ADAPTER="15f147fd5547bd3f94168b1232347425c86821f4"
DIRECTORY=b"result={...result,outreach:state};"
DIRECTORY_NEW=b"require('./voucher-save-send-route.cjs').remember(token,state?.entry?.placeId,d);"+DIRECTORY
QUEUE_NEW=b"""const data=await jsonBody(req);
     only(data,['placeId','recipient','subject','body','action','evidence','attested']);
     result=await require('./voucher-save-send-route.cjs').run({db,token,id,data,ops,contacts,auth,same,requireAdmin});"""
FUNCTIONS=["voucher_campaign_state(bytea,text,text)",
           "voucher_campaign_eligible(bytea,text,text)",
           "voucher_campaign_reserve(bytea,text,text,text,text,text)",
           "voucher_campaign_reserve_one_click(bytea,text,text,text,text)"]
PREPARE="teyza.voucher_campaign_prepare(bytea,text,text,jsonb,text)"
ACTOR="teyza.voucher_campaign_actor(bytea)"

def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
def download(commit,path,pin):
    data=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45",REPO+commit+"/"+path],timeout=50)
    need(blob(data)==pin,"Source verification failed: "+path)
    return data
def module(root,name,content):
    p=root/(name+".py");p.write_bytes(content)
    spec=importlib.util.spec_from_file_location(name,p);obj=importlib.util.module_from_spec(spec);spec.loader.exec_module(obj);return obj
def replace(raw,old,new,name):
    need(raw.count(old)==1 and new not in raw,"Unexpected source: "+name)
    return raw.replace(old,new,1)
def server_candidate(raw,old_queue):
    raw=replace(raw,old_queue,QUEUE_NEW,"communications queue")
    return replace(raw,DIRECTORY,DIRECTORY_NEW,"directory contact")
def ui_candidate(raw,assets):
    old=assets["voucher-composer.js"]
    new=assets["contact-indicators.js"]+b"\n"+assets["voucher-save-send-ui.js"]
    hook=b"d=teyzaVoucherDrafts(currentContact.state);queueMicrotask(()=>refreshTeyzaVoucherSend());"
    need(raw.count(hook)==1,"Expected existing composer refresh hook")
    raw=replace(raw,old,new,"Campaigns composer")
    # A generated draft must not claim that a unique voucher was included
    # when the existing invitation workflow has not issued one yet.
    original=assets["voucher-email-v2.js"]
    revised=replace(original,b"your included voucher is redeemed",b"your issued voucher is redeemed","voucher terms")
    revised=replace(revised,b"Use your included voucher and complete business verification.",b"Contact our team to request your voucher reference and complete business verification.","voucher instructions")
    return replace(raw,original,revised,"voucher template")
def sql_run(m,data):
    m.command(m.PSQL+["-w","-f","-"],data=data,timeout=60)
def install(root,base,loc,apply):
    loc.trusted(base.SECRET);loc.trusted(base.DROPIN)
    need(base.SECRET.stat().st_mode & 0o077 == 0,"Campaign credentials must be root-only")
    _,g=loc.load();m=g.m;g.wait_staff()
    need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
    assets={name:download(ASSET_COMMIT,"services/teyza-staff-campaigns/"+name,pin) for name,pin in PINS.items()}
    plan={};routes={}
    gw=loc.STAFF/"gateway.cjs";raw=loc.trusted(gw)
    plan[gw]=(raw,server_candidate(raw,base.NEW),gw.stat())
    path=loc.STAFF/"voucher-dispatch.cjs";raw=loc.trusted(path)
    need(blob(raw)==OLD_ADAPTER,"Unexpected existing Campaigns adapter")
    plan[path]=(raw,assets[path.name],path.stat())
    path=loc.STAFF/"voucher-save-send-route.cjs"
    need(not os.path.lexists(path),"Save & Send route already exists; do not reinstall blindly")
    plan[path]=(None,assets[path.name],gw.stat())
    for key,(name,route) in loc.BUNDLES.items():
        path=loc.STAFF/name
        if key!="v5" and not os.path.lexists(path):continue
        raw=loc.trusted(path)
        need(g.checked_admin_probe(route,200)==raw,"Existing Admin asset differs")
        plan[path]=(raw,ui_candidate(raw,assets),path.stat());routes[path]=route
    html=loc.trusted(loc.STAFF/"index.html")
    need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs")
    pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Staff service inactive")
    node=m.root_path(Path("/proc")/pid/"exe")
    for i,(_,(_,new,_)) in enumerate(plan.items()):
        p=root/(str(i)+".cjs");p.write_bytes(new);m.command([node,"--check",p])
    need(m.psql("SELECT obj_description(to_regprocedure('teyza.voucher_campaign_state(bytea,text,text)'),'pg_proc')")==base.PERSISTENT_PINS["voucher-send-status.sql"],"Existing Campaigns state differs")
    need(m.psql("SELECT (to_regprocedure('"+PREPARE+"') IS NULL AND to_regprocedure('"+ACTOR+"') IS NULL)::int")=="1","Save & Send database migration already present")
    # Test the migration in a transaction that is rolled back before deployment.
    sql=assets["voucher-save-send.sql"]
    need(sql.endswith(b"COMMIT;\n") and sql.count(b"COMMIT;")==1,"Unexpected migration boundary")
    sql_run(m,sql.replace(b"COMMIT;",b"ROLLBACK;"))
    print("PASS: Live source anchors, JavaScript syntax and rolled-back schema validation",flush=True)
    if not apply:
        print("PREFLIGHT COMPLETE. No emails sent or production assets changed.",flush=True);return
    backup=Path(tempfile.mkdtemp(prefix="teyza-save-send-backup-",dir="/root"))
    for i,(path,(old,_,_)) in enumerate(plan.items()):
        if old is not None:m.write_private(backup/str(i),old)
    m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
    definitions=[]
    for sig in FUNCTIONS:
        definition=m.psql("SELECT pg_get_functiondef('teyza."+sig+"'::regprocedure)")
        need(definition.startswith("CREATE OR REPLACE FUNCTION "),"Could not back up "+sig)
        definitions.append(definition.rstrip().rstrip(";")+";\n")
    restore=("BEGIN;\n"+"".join(definitions)+"DROP FUNCTION "+PREPARE+";\nDROP FUNCTION "+ACTOR+";\nCOMMIT;\n").encode()
    m.write_private(backup/"restore-functions.sql",restore)
    migration=sql.replace(b"COMMIT;",("COMMENT ON FUNCTION "+PREPARE+" IS '"+PINS["voucher-save-send.sql"]+"';\nCOMMIT;").encode())
    changed=[];migrated=False
    try:
        sql_run(m,migration);migrated=True
        for path,(old,new,meta) in plan.items():
            need((loc.trusted(path) if os.path.lexists(path) else None)==old,"Concurrent source change: "+path.name)
            g.atomic(path,new,meta);changed.append(path)
        m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
        for path,route in routes.items():
            need(g.checked_admin_probe(route,200)==plan[path][1],"New Admin composer is not served")
        need(g.checked_admin_probe("/admin/",200)==html,"Admin page changed")
        g.checked_admin_probe("/admin/communications/queue",401,post=True)
        need(m.psql("SELECT obj_description(to_regprocedure('"+PREPARE+"'),'pg_proc')")==PINS["voucher-save-send.sql"],"Save & Send schema marker missing")
    except BaseException:
        # Stop the new gateway before restoring the prior functions and files.
        if changed:m.command(["systemctl","stop",g.STAFF_UNIT],timeout=60)
        for path in reversed(changed):
            old,new,meta=plan[path]
            need(loc.trusted(path)==new,"Concurrent source change; backup: "+str(backup))
            if old is None:path.unlink()
            else:g.atomic(path,old,meta)
        if migrated:sql_run(m,restore)
        if changed:m.command(["systemctl","start",g.STAFF_UNIT],timeout=60);g.wait_staff()
        print("RESTORED PREVIOUS ADMIN RELEASE. Backup:",backup,flush=True);raise
    print("SAVE & SEND INSTALLED. No external email was sent. Backup:",backup,flush=True)
def main():
    parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["preflight","install"]);args=parser.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized VPS root operator required")
    with tempfile.TemporaryDirectory(prefix="teyza-save-send-",dir="/root") as tmp:
        root=Path(tmp)
        base=module(root,"campaigns",download(BASE_COMMIT,"tools/vps-deployment/install-voucher-campaigns.py",BASE_PIN))
        loc=module(root,"location",download(base.LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",base.LOCATION_PIN))
        with open("/run/lock/teyza-commerce-install.lock","a") as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            install(root,base,loc,args.operation=="install")
if __name__=="__main__":
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
