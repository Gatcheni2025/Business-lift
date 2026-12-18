#!/usr/bin/env python3
"""Install only private agent-assist storage. No services, grants or accounts changed."""
import argparse, hashlib, os, re, subprocess, sys
from pathlib import Path

DB=['runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-']
def run(args,data=None):
    r=subprocess.run(args,input=data,capture_output=True,timeout=45)
    if r.returncode: raise RuntimeError('Command failed: '+args[0]+': '+r.stderr.decode(errors='replace')[:300])
    return r.stdout
def require(x,msg):
    if not x: raise RuntimeError(msg)
def sql(s):return run(DB,s.encode() if isinstance(s,str) else s).decode().strip()
def main():
    p=argparse.ArgumentParser();p.add_argument('ref');p.add_argument('mode',choices=['preflight','install']);a=p.parse_args()
    require(os.geteuid()==0,'Run on the VPS as root')
    require(re.fullmatch('[0-9a-f]{40}',a.ref),'Use full commit SHA')
    raw=run(['curl','--disable','--proto','=https','-fsS','--max-time','30','--max-filesize','20000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+a.ref+'/services/teyza-vps-registration/agent-assist/schema.sql'])
    require(hashlib.sha256(raw).hexdigest()=='f0f52dc8348fab4135ddb8769374963beff9bcb4c7edd2d1f4c3f4b1b84fa6fc','Schema checksum differs')
    require(raw.strip().endswith(b'COMMIT;'),'Schema transaction boundary absent')
    require(sql("SELECT to_regnamespace('teyza_agent_assist') IS NULL;")=='t','Agent schema already exists; do not overwrite')
    sql(raw.strip()[:-7]+b'ROLLBACK;\n')
    print('Dry run passed. Existing registration tables and service rules unchanged.',flush=True)
    if a.mode=='install':
        sql(raw)
        names=sql("SELECT count(*) FROM information_schema.tables WHERE table_schema='teyza_agent_assist' AND table_type='BASE TABLE'")
        require(names=='6','Unexpected schema table count; inspect before retrying')
        print('Installed 6 private agent tables. No runtime grants, agent accounts, SMS, or payments enabled.',flush=True)
    # Only service names and file metadata; never print environment, credentials, logs, IDs, or customer records.
    print('=== EXISTING INTEGRATION COMPONENTS (names only) ===')
    services=run(['systemctl','list-unit-files','--no-pager','--no-legend']).decode().splitlines()
    for line in services:
        fields=line.split()
        if fields and re.match(r'teyza.*(staff|admin|auth|phone|evidence|registration|membership|payment|agent).*\.service$',fields[0]):print(fields[0])
    for root in (Path('/opt/teyza-registration-live-services/services/teyza-vps-registration'),Path('/opt/teyza-staff-v72-email-411566186bb8da63'),Path('/opt/teyza-registration-payment')):
        if root.is_dir():
            for f in sorted(root.iterdir()):
                if f.is_file() and f.suffix in ('.js','.mjs','.cjs') and re.search('auth|phone|admin|gateway|agent|membership|staff|server|review|firebase',f.name,re.I):
                    if f.stat().st_size<=2_000_000:print(str(f),hashlib.sha256(f.read_bytes()).hexdigest()[:16])
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,subprocess.SubprocessError) as e:sys.exit('STOPPED: '+str(e))
