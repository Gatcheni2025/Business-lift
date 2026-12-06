#!/usr/bin/env python3
"""One connection, one image. Run only under an isolated non-root identity."""
import importlib.util
from pathlib import Path
import os,resource,signal,struct,sys
MAX=10*1024*1024
def exact(n):
    data=sys.stdin.buffer.read(n)
    if len(data)!=n:raise ValueError('Invalid frame')
    return data
def main():
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    resource.setrlimit(resource.RLIMIT_CPU,(15,15))
    resource.setrlimit(resource.RLIMIT_AS,(512*1024*1024,512*1024*1024))
    os.umask(0o077);signal.alarm(45)
    mime,n=struct.unpack('>BI',exact(5))
    if mime not in (1,2) or not 1<=n<=MAX:raise ValueError('Invalid frame')
    raw=exact(n)
    if sys.stdin.buffer.read(1):raise ValueError('Trailing bytes')
    spec=importlib.util.spec_from_file_location('evidence_image',Path(__file__).with_name('pilot-evidence-image.py'))
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    clean=m.normalize(raw,'image/jpeg' if mime==1 else 'image/png',lambda b:m.scan_local('/run/clamav/clamd.ctl',b))
    sys.stdout.buffer.write(struct.pack('>I',len(clean))+clean);sys.stdout.buffer.flush()
if __name__=='__main__':
    try:main()
    except Exception:
        sys.stdout.buffer.write(b'\0'*4);sys.stdout.buffer.flush()
        sys.exit(1)
