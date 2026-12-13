#!/usr/bin/env python3
"""Replace the exact retired migration notice with accurate launch messaging.
No changes to Nginx routing, application registration, payments or billing.
Unknown source, unexpected markup or concurrent changes cause a safe stop.
"""
import argparse
import fcntl
from html.parser import HTMLParser
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile

SITE=Path("/etc/nginx/sites-enabled/teyza-main-domain.conf")
BASE="https://teyza.co.za"
NOTICE=("Teyza is moving to its independent South African data centre. "
        "This public site provides information, support and official download links. "
        "Registration, app transactions, payments, vouchers and staff access are not yet restored. "
        "For assistance, email Teyza support.")
MARKER="Teyza is moving to its independent South African data centre."
REPLACEMENT=('<aside class="migration-notice" aria-label="Teyza service information"><p>'
             'Discover local businesses with Teyza. <a href="/download.html">Download Teyza</a> from the official app stores. '
             'Open Share &amp; Earn in the app to track invitations and submit eligible purchase claims. '
             'Shopper online card checkout is not yet available; use cash where offered by participating businesses. '
             'Business selling and advertising have separate checkout processes. For assistance, '
             '<a href="mailto:support@teyza.co.za">email Teyza support</a>.</p></aside>')
PAGES=("/", "/index.html", "/how-it-works.html", "/for-shop-owners.html",
       "/seller-subscriptions.html", "/download.html", "/support.html",
       "/privacy.html", "/terms.html", "/data-deletion.html",
       "/business-register.html", "/business-growth.html", "/register.html")
VOID=set("area base br col embed hr img input link meta param source track wbr".split())
WRAPPERS={"aside","div","p","section","header"}

def need(ok,msg):
    if not ok:raise RuntimeError(msg)

def norm(s):
    return " ".join(s.split())

class NoticeParser(HTMLParser):
    def __init__(self,s):
        super().__init__(convert_charrefs=True)
        self.s=s
        self.lines=[0]
        for line in s.splitlines(keepends=True):
            self.lines.append(self.lines[-1]+len(line))
        self.stack=[]
        self.matches=[]
    def pos(self):
        line,col=self.getpos()
        return self.lines[line-1]+col
    def handle_starttag(self,tag,attrs):
        if tag not in VOID:
            self.stack.append((tag,self.pos(),[]))
        elif tag=="br":
            self.handle_data(" ")
    def handle_startendtag(self,tag,attrs):
        if tag=="br":self.handle_data(" ")
    def handle_data(self,data):
        for _,_,parts in self.stack:parts.append(data)
    def handle_endtag(self,tag):
        indexes=[i for i,x in enumerate(self.stack) if x[0]==tag]
        if not indexes:return
        i=indexes[-1]
        t,start,parts=self.stack[i]
        self.stack=self.stack[:i]
        if t in WRAPPERS and norm("".join(parts))==NOTICE:
            end=self.s.find(">",self.pos())
            need(end>=0,"Incomplete notice closing tag")
            self.matches.append((start,end+1))

def remove_notice(raw):
    s=raw.decode("utf-8")
    if MARKER not in s:return raw
    parser=NoticeParser(s)
    parser.feed(s);parser.close()
    need(bool(parser.matches),"Notice exists but exact safe HTML wrapper could not be identified")
    start,end=max(parser.matches,key=lambda x:x[1]-x[0])
    need(all(start<=a and b<=end for a,b in parser.matches),"Multiple independent notice wrappers; inspect manually")
    output=s[:start]+REPLACEMENT+s[end:]
    need(MARKER not in output,"Notice not uniquely removed")
    need("<html" in output.lower() and "<body" in output.lower(),"Invalid resulting HTML")
    return output.encode("utf-8")

def test():
    notice=NOTICE.replace("email Teyza support",'<a href="mailto:support@teyza.co.za">email Teyza support</a>')
    sample=('<!doctype html><html><body><div class="migration"><p>'+notice+'</p></div>'
            '<header>Real navigation</header><main>Registration status is shown here.</main></body></html>').encode()
    expected=('<!doctype html><html><body>'+REPLACEMENT+'<header>Real navigation</header><main>Registration status is shown here.</main></body></html>').encode()
    need(remove_notice(sample)==expected,"Exact notice removal regression")
    need(remove_notice(expected)==expected,"Idempotence regression")
    for bad in (sample.replace(b"not yet restored",b"currently unavailable"),sample.replace(b'<header>',b'<div>'+notice.encode()+b'</div><header>')):
        try:remove_notice(bad)
        except RuntimeError:pass
        else:raise RuntimeError("Unknown or duplicate notice was accepted")
    print("NOTICE TRANSFORM TESTS PASSED",flush=True)

def run(args,timeout=30):
    p=subprocess.run([str(x) for x in args],capture_output=True,timeout=timeout)
    need(p.returncode==0,"Command failed: "+str(args[0]))
    return p.stdout

def trusted(path):
    path=path.resolve(strict=True)
    for p in (path,*path.parents):
        m=p.stat()
        need(m.st_uid==0 and not m.st_mode&0o022,"Untrusted path: "+str(p))
    need(path.is_file(),"Not a regular file: "+str(path))
    return path

def fetch(route):
    raw=run(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1",
             "--max-time","15","--silent","--show-error","-H","Accept-Encoding: identity",
             "-w","\n%{http_code}",BASE+route],timeout=20)
    body,status=raw.rsplit(b"\n",1)
    return int(status),body

def roots(config):
    # Limit to explicit absolute static roots/aliases in the existing Teyza
    # site, never sweep the server or modify an unknown/proxied response.
    pattern=rb'(?:^|[;{}\n])\s*(?:root|alias)\s+(?:"([^"]+)"|\'([^\']+)\'|([^;\s]+))\s*;'
    paths=set()
    for m in re.finditer(pattern,config):
        value=next(x for x in m.groups() if x is not None).decode("utf-8")
        if not value.startswith("/") or "$" in value:continue
        p=Path(value)
        if any(p.is_relative_to(Path(r)) for r in ("/var/www","/srv","/opt","/usr/share/nginx/html")):
            paths.add(p)
    return paths

def candidates(config,route):
    rel="index.html" if route=="/" else route[1:]
    paths=set()
    for root in roots(config):
        p=root/rel if root.is_dir() else root
        if not p.is_file() or p.suffix.lower()!=".html":continue
        if p.name!=rel:continue
        try:paths.add(trusted(p))
        except RuntimeError:continue
    return paths

def atomic(path,data,meta):
    fd,name=tempfile.mkstemp(prefix=".teyza-notice-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchown(f.fileno(),meta.st_uid,meta.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(meta.st_mode))
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.lexists(name):os.unlink(name)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("operation",choices=["test","preflight","install"])
    a=ap.parse_args()
    test()
    if a.operation=="test":return
    need(os.geteuid()==0,"Root operator required")
    os.umask(0o077)
    with open("/run/lock/teyza-public-notice.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        site=trusted(SITE)
        config=site.read_bytes()
        dump=run(["nginx","-T"])
        need(dump.count(config)==1,"Active Teyza site configuration not verified")
        status,health=fetch("/api/commerce/v1/payment/health")
        import json
        need(status==200 and json.loads(health).get("customerCardPaymentsReady") is False,"Shopper payment readiness differs; review website wording")
        status,download=fetch("/download.html")
        need(status==200 and bool(download.strip()),"Website download page unavailable")
        planned={}
        routes={}
        for route in PAGES:
            code,body=fetch(route)
            if code!=200 or MARKER.encode() not in body:
                if route=="/":need(code==200,"Home page unavailable")
                continue
            updated=remove_notice(body)
            found=[p for p in candidates(config,route) if p.read_bytes()==body]
            need(len(found)==1,"No unique trusted static source matching served notice at "+route+
                 ". Inspect exact Nginx root/alias or sub_filter; nothing modified.")
            path=found[0]
            planned[path]=(body,updated,path.stat())
            routes[route]=path
            print("VERIFIED NOTICE SOURCE:",route,str(path),flush=True)
        print("NOTICE PREFLIGHT PASSED:",len(planned),"public HTML files",flush=True)
        if a.operation=="preflight" or not planned:return
        backup=Path(tempfile.mkdtemp(prefix="teyza-notice-backup-",dir="/root"))
        changed=[]
        try:
            need(run(["nginx","-T"])==dump,"Concurrent Nginx configuration change")
            for i,(path,(old,new,meta)) in enumerate(planned.items()):
                need(path.read_bytes()==old,"Concurrent public page change")
                save=backup/(str(i)+"-"+path.name)
                save.write_bytes(old)
                with (backup/"paths.txt").open("a") as f:f.write(str(save)+" "+str(path)+"\n")
                atomic(path,new,meta)
                changed.append(path)
            for route,path in routes.items():
                code,body=fetch(route)
                need(code==200 and body==planned[path][1],"Served HTML verification failed at "+route)
            need(run(["nginx","-T"])==dump,"Nginx configuration changed")
        except BaseException:
            for path in reversed(changed):
                old,new,meta=planned[path]
                need(path.read_bytes()==new,"Concurrent page change; inspect private backup")
                atomic(path,old,meta)
            print("Original pages restored. Private backup:",backup,flush=True)
            raise
        print("PUBLIC SERVICE NOTICE UPDATED AND VERIFIED:",len(routes),"public routes",flush=True)
        print("No payment, registration, routing or app settings changed.",flush=True)

if __name__=="__main__":
    try:main()
    except Exception as exc:
        print("STOPPED:",str(exc),flush=True)
        raise SystemExit(1)
