#!/usr/bin/env python3
"""Add the existing owner-invitation route to Teyza's current Apple association.
Only the verified live, root-managed JSON file is modified. No credentials,
messages, registrations, payments, or Android certificate bindings are changed.
"""
import argparse
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import time

ROUTE='/agent-native-owner.html'
NAME='apple-app-site-association'
BUNDLE='za.co.teyza.shopper'
URL='https://teyza.co.za/.well-known/'+NAME

def require(ok, msg):
    if not ok:
        raise RuntimeError(msg)

def run(args):
    r=subprocess.run(args,capture_output=True,timeout=30)
    require(r.returncode==0,args[0]+' failed')
    return r.stdout

def live():
    return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--proto','=https','-fsS','--max-time','15',URL])

def patch(raw):
    d=json.loads(raw)
    require(isinstance(d,dict),'Unexpected association')
    details=d.get('applinks',{}).get('details',[])
    require(isinstance(details,list),'Unexpected applinks details')
    matches=[x for x in details if isinstance(x,dict) and isinstance(x.get('appID'),str)
             and re.fullmatch(r'[A-Z0-9]{10}\.'+re.escape(BUNDLE),x['appID'])]
    require(len(matches)==1,'Exactly one existing Teyza application identity required')
    entry=matches[0]
    require('components' not in entry and isinstance(entry.get('paths'),list)
            and all(isinstance(x,str) for x in entry['paths']),'Unexpected Apple path rules')
    if ROUTE in entry['paths']:
        return raw
    require(not any(x.startswith('NOT ') for x in entry['paths']),'Existing exclusion requires review')
    entry['paths'].append(ROUTE)
    return (json.dumps(d,ensure_ascii=False,indent=2)+'\n').encode()

def locate(raw):
    # Use only literal alias/root directives from the active nginx config.
    # Never print the config (which includes private ingress header values).
    cfg=run(['nginx','-T']).decode()
    dirs=re.findall(r'(?m)(?:^|[;{])\s*root\s+(/[^;\s$"\']+);',cfg)
    aliases=re.findall(r'(?m)(?:^|[;{])\s*alias\s+(/[^;\s$"\']+);',cfg)
    def valid(p):
        try:
            st=p.lstat()
            return p.name==NAME and p.resolve()==p and st.st_uid==0 and stat.S_ISREG(st.st_mode) and not st.st_mode&0o022 and p.read_bytes()==raw
        except OSError:
            return False
    direct={Path(p) for p in aliases if p.endswith('/'+NAME)}
    matched={p for p in direct if valid(p)}
    if not matched:
        possibles={Path(p)/'.well-known'/NAME for p in dirs+aliases}|{Path(p)/NAME for p in aliases if p.endswith('/.well-known/') or p.endswith('/.well-known')}
        matched={p for p in possibles if valid(p)}
    require(len(matched)<=1,'Multiple live association file candidates; no change')
    return matched.pop() if matched else None

def inline_patch(source, raw, updated):
    # Inline nginx JSON is a single-quoted return body. Restrict replacement to
    # the exact public AASA location and match its decoded object to live HTTPS.
    marker=re.compile(rb'(?m)^([ \t]*)location[ \t]+=[ \t]+/\.well-known/apple-app-site-association[ \t]*\{[ \t]*\r?\n')
    matches=list(marker.finditer(source))
    require(len(matches)==1,'Expected exactly one inline Apple association location')
    entry=matches[0]
    end=re.search(rb'(?m)^'+re.escape(entry.group(1))+rb'\}[ \t]*\r?$',source[entry.end():])
    require(end is not None,'Inline Apple association location boundary differs')
    finish=entry.end()+end.end()
    block=source[entry.start():finish]
    returns=list(re.finditer(rb"(?m)^[ \t]*return[ \t]+200[ \t]+'([^'\r\n]+)'[ \t]*;",block))
    require(len(returns)==1,'Expected one literal inline JSON return')
    value=returns[0]
    require(json.loads(value.group(1))==json.loads(raw),'Inline Apple association differs from live HTTPS')
    replacement=json.dumps(json.loads(updated),ensure_ascii=True,separators=(',',':')).encode()
    require(b"'" not in replacement and b'\\' not in replacement and b'$' not in replacement,
            'Unexpected nginx interpolation characters in association')
    start=entry.start()+value.start(1)
    stop=entry.start()+value.end(1)
    return source[:start]+replacement+source[stop:]

def locate_inline(raw,updated):
    config=run(['nginx','-T'])
    markers=list(re.finditer(rb'(?m)^# configuration file ([^\r\n]+):\r?$',config))
    found=[]
    for i,m in enumerate(markers):
        chunk=config[m.end():markers[i+1].start() if i+1<len(markers) else len(config)]
        if not re.search(rb'(?m)^[ \t]*location[ \t]+=[ \t]+/\.well-known/apple-app-site-association[ \t]*\{',chunk):
            continue
        p=Path(os.fsdecode(m.group(1))).resolve()
        require(p.is_relative_to('/etc/nginx'),'Inline config outside nginx directory')
        st=p.lstat()
        require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,'Unsafe inline config')
        old=p.read_bytes()
        out=inline_patch(old,raw,updated)
        found.append((p,old,out))
    require(len(found)==1,'Live inline association config not uniquely identified')
    return found[0]

def write(p,raw,st):
    fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.aasa-127-')
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(raw)
            f.flush()
            os.fchown(f.fileno(),st.st_uid,st.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(st.st_mode))
            os.fsync(f.fileno())
        os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

def wait_public(expected):
    deadline=time.monotonic()+20
    while time.monotonic()<deadline:
        try:
            if json.loads(live())==json.loads(expected):
                return
        except (RuntimeError,ValueError):
            pass
        time.sleep(1)
    raise RuntimeError('Published association not verified')

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('action',choices=['preflight','install','verify'])
    a=ap.parse_args()
    require(os.geteuid()==0,'Run as root')
    os.umask(0o077)
    raw=live()
    new=patch(raw)
    if a.action=='verify':
        require(new==raw,'Invitation path not installed')
        print('APPLE_OWNER_INVITATION_ASSOCIATION_VERIFIED; DEVICE_TEST_PENDING')
        return
    if new==raw:
        print('APPLE_OWNER_INVITATION_ASSOCIATION_ALREADY_PRESENT; DEVICE_TEST_PENDING')
        return
    p=locate(raw)
    inline=p is None
    if inline:
        p,old,out=locate_inline(raw,new)
    else:
        old,out=raw,new
    print('Verified live association source:',p)
    if a.action=='preflight':
        print('APPLE_ASSOCIATION_PREFLIGHT_PASSED; NO_CHANGE')
        return
    st=p.lstat()
    backup=Path(tempfile.mkdtemp(prefix='teyza-owner-association-127-',dir='/root'))
    (backup/p.name).write_bytes(old)
    require(p.read_bytes()==old and live()==raw,'Concurrent association change')
    try:
        write(p,out,st)
        if inline:
            run(['nginx','-t'])
            run(['systemctl','reload','nginx'])
        wait_public(new)
    except Exception:
        write(p,old,st)
        if inline:
            run(['nginx','-t'])
            run(['systemctl','reload','nginx'])
        wait_public(raw)
        print('PREVIOUS_ASSOCIATION_RESTORED')
        raise
    print('Private rollback backup:',backup)
    print('APPLE_OWNER_INVITATION_ASSOCIATION_VERIFIED; DEVICE_TEST_PENDING')

if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        raise SystemExit('STOPPED: '+str(exc))
