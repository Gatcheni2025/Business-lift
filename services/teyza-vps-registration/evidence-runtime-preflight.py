#!/usr/bin/env python3
"""Read-only prerequisite inventory. No photos/documents, secret values,
network requests, database writes, package installation or service changes.
"""
import importlib.util
import os
from pathlib import Path
import shutil
import socket
import stat
import subprocess
import sys

def run(args):
    try:
        p=subprocess.run(args,capture_output=True,text=True,timeout=8,check=False)
        return p.returncode,p.stdout.strip()
    except (OSError,subprocess.TimeoutExpired):
        return 1,''
def command(path,name):
    try:
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as sock:
            sock.settimeout(4);sock.connect(str(path));sock.sendall(b'z'+name+b'\0')
            result=b''
            while len(result)<1024 and b'\0' not in result:
                part=sock.recv(256)
                if not part:break
                result+=part
            if result.count(b'\0')==1 and result.endswith(b'\0'):
                return result[:-1].decode('ascii','replace')
    except OSError:
        pass
    return ''
def main():
    print('=== TEYZA PRIVATE EVIDENCE RUNTIME: READ-ONLY PREFLIGHT ===')
    release={}
    try:
        for line in Path('/etc/os-release').read_text().splitlines():
            if '=' in line:
                k,v=line.split('=',1);release[k]=v.strip('"')
    except OSError:
        pass
    print('OS:',release.get('PRETTY_NAME','unknown'))
    print('PYTHON:',sys.version.split()[0])
    try:
        from PIL import Image,features,__version__
        print('PILLOW:',__version__)
        print('JPEG / PNG SUPPORT:', 'YES' if features.check_codec('jpg') and features.check_codec('zlib') else 'NO')
    except Exception:
        print('PILLOW: NOT AVAILABLE IN SYSTEM PYTHON')
    print('CLAMSCAN:', 'AVAILABLE' if shutil.which('clamscan') else 'NOT FOUND')
    print('CLAMD:', 'AVAILABLE' if shutil.which('clamd') else 'NOT FOUND')
    for service in ('clamav-daemon','clamav-freshclam','teyza-identity-pilot','nginx'):
        rc,state=run(['systemctl','is-active',service])
        print(service.upper()+':',state if state in ('active','inactive','failed','activating','deactivating','unknown') else 'NOT OBSERVED')
    cfg=Path('/etc/clamav/clamd.conf')
    sockets=[Path('/run/clamav/clamd.ctl'),Path('/run/clamav/clamd.sock')]
    try:
        for line in cfg.read_text().splitlines():
            fields=line.strip().split()
            if len(fields)==2 and fields[0]=='LocalSocket' and fields[1].startswith('/'):
                sockets.insert(0,Path(fields[1]))
    except OSError:
        pass
    found=False
    for path in dict.fromkeys(sockets):
        try:
            if not stat.S_ISSOCK(path.stat().st_mode):continue
        except OSError:
            continue
        found=True
        print('LOCAL SCANNER SOCKET:',str(path))
        print('LOCAL SCANNER PING:', 'PONG' if command(path,b'PING')=='PONG' else 'UNAVAILABLE')
        version=command(path,b'VERSION')
        import re
        print('SCANNER VERSION / SIGNATURES:',version if re.fullmatch(r'ClamAV [A-Za-z0-9 .:+/-]{1,160}',version) else 'UNAVAILABLE')
    if not found:print('LOCAL SCANNER SOCKET: NOT FOUND')
    try:
        mem={}
        for line in Path('/proc/meminfo').read_text().splitlines():
            fields=line.split()
            if fields[0] in ('MemTotal:','MemAvailable:'):mem[fields[0]]=int(fields[1])//1024
        print('RAM TOTAL / AVAILABLE (MiB):',mem.get('MemTotal:','unknown'),'/',mem.get('MemAvailable:','unknown'))
    except (OSError,ValueError,IndexError):
        print('RAM: UNKNOWN')
    path=Path('/opt/teyza-registration-pilot')
    print('PRIVATE PILOT ROOT:', 'PRESENT' if path.is_dir() else 'MISSING')
    print('AVAILABLE STORAGE (MiB):',shutil.disk_usage(path if path.is_dir() else '/opt').free//(1024*1024))
    rc,pid=run(['systemctl','show','teyza-identity-pilot.service','-p','MainPID','--value'])
    if rc==0 and pid.isdigit() and int(pid)>1:
        try:
            node=Path(os.readlink('/proc/'+pid+'/exe'))
            rc,result=run([str(node),'-e',"const c=require('node:crypto');process.stdout.write(c.getCiphers().includes('aes-256-gcm')?'YES':'NO')"])
            print('NODE AES-256-GCM:',result if rc==0 and result in ('YES','NO') else 'UNAVAILABLE')
        except OSError:print('NODE AES-256-GCM: UNAVAILABLE')
    else:print('NODE AES-256-GCM: UNAVAILABLE')
    print('READ-ONLY PREFLIGHT COMPLETE. No evidence collected or services changed.')
if __name__=='__main__':main()
