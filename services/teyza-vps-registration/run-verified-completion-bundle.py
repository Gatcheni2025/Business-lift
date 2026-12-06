#!/usr/bin/env python3
"""Short pinned Windows SSH bootstrap for the combined completion installer."""
import argparse,hashlib,io,re,subprocess,sys,tempfile,zipfile
from pathlib import Path
MEMBER='services/teyza-vps-registration/deploy-completion-pilot.py'
def main():
    p=argparse.ArgumentParser()
    p.add_argument('bundle',type=Path);p.add_argument('--expected-sha256',required=True)
    modes=p.add_mutually_exclusive_group(required=True);modes.add_argument('--check-bundle',action='store_true');modes.add_argument('--preflight',action='store_true');modes.add_argument('--apply',action='store_true')
    a=p.parse_args()
    with a.bundle.open('rb') as stream:raw=stream.read(2_000_001)
    if not raw or len(raw)>2_000_000 or not re.fullmatch('[a-f0-9]{64}',a.expected_sha256) or hashlib.sha256(raw).hexdigest()!=a.expected_sha256:raise ValueError('Archive mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        matches=[x for x in z.infolist() if x.filename==MEMBER]
        if len(matches)!=1 or matches[0].file_size>300000 or matches[0].is_dir():raise ValueError('Missing installer')
        source=z.read(matches[0])
    with tempfile.TemporaryDirectory(prefix='teyza-completion-verified-',dir='/tmp') as td:
        folder=Path(td);script=folder/'installer.py';archive=folder/'release.zip'
        for file,data in ((script,source),(archive,raw)):
            file.write_bytes(data);file.chmod(0o600)
        print('VERIFIED COMPLETION ARCHIVE / SHORT SSH TRANSPORT: PASSED',flush=True)
        mode='--apply' if a.apply else '--preflight' if a.preflight else '--check-bundle'
        return subprocess.run([sys.executable,'-I',str(script),str(archive),'--expected-sha256',a.expected_sha256,mode],cwd=folder).returncode
if __name__=='__main__':
    try:sys.exit(main())
    except (ValueError,OSError,zipfile.BadZipFile):
        print('STOPPED: verified completion transport failed',flush=True);sys.exit(1)
