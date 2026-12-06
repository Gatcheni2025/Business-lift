#!/usr/bin/env python3
"""Small SSH bootstrap: execute only the pinned, SHA-256 verified ZIP source."""
import argparse
import hashlib
import io
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile

MEMBER='services/teyza-vps-registration/deploy-synthetic-evidence-pilot.py'
LIMIT=2_000_000

def verified(path,digest):
    if not re.fullmatch('[a-f0-9]{64}',digest):
        raise ValueError('Invalid archive digest')
    with path.open('rb') as stream:
        data=stream.read(LIMIT+1)
    if not data or len(data)>LIMIT or hashlib.sha256(data).hexdigest()!=digest:
        raise ValueError('Archive SHA-256 or size mismatch')
    return data

def launch(args):
    release=verified(args.bundle,args.expected_sha256)
    previous=verified(args.previous_bundle,args.previous_sha256)
    # Both archives and the executable are copied from verified bytes into
    # one private temporary directory, so no uploaded file is executed by path.
    with tempfile.TemporaryDirectory(prefix='teyza-verified-release-',dir='/tmp') as work:
        root=Path(work)
        with zipfile.ZipFile(io.BytesIO(release)) as archive:
            matches=[x for x in archive.infolist() if x.filename==MEMBER]
            if len(matches)!=1 or matches[0].file_size>300_000 or matches[0].is_dir():
                raise ValueError('Unexpected installer archive member')
            source=archive.read(matches[0])
        installer=root/'installer.py'
        bundle=root/'release.zip'
        baseline=root/'previous.zip'
        for path,data in ((installer,source),(bundle,release),(baseline,previous)):
            path.write_bytes(data)
            path.chmod(0o600)
        print('VERIFIED ARCHIVES / SHORT SSH TRANSPORT: PASSED',flush=True)
        cmd=[sys.executable,'-I',str(installer),str(bundle),'--expected-sha256',args.expected_sha256,
             '--previous-bundle',str(baseline),'--previous-sha256',args.previous_sha256,
             '--check-bundle' if args.check_bundle else '--apply']
        if args.recover:cmd.append('--recover')
        return subprocess.run(cmd,cwd=root).returncode

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('bundle',type=Path)
    p.add_argument('--expected-sha256',required=True)
    p.add_argument('--previous-bundle',type=Path,required=True)
    p.add_argument('--previous-sha256',required=True)
    mode=p.add_mutually_exclusive_group(required=True)
    mode.add_argument('--apply',action='store_true')
    mode.add_argument('--check-bundle',action='store_true')
    p.add_argument('--recover',action='store_true')
    args=p.parse_args()
    if args.recover and not args.apply:p.error('--recover requires --apply')
    try:sys.exit(launch(args))
    except (ValueError,OSError,zipfile.BadZipFile):
        print('STOPPED: verified installer transport failed; no unverified source executed',flush=True)
        sys.exit(1)
