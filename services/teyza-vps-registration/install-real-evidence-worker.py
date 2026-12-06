#!/usr/bin/env python3
"""Install the isolated scanner socket only; no public route or registration DB writes."""
import argparse,hashlib,io,os,pwd,re,shutil,socket,struct,subprocess,sys,zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
ROOT=Path('/opt/teyza-real-evidence-worker')
UNITS=Path('/etc/systemd/system')
SOCKET=UNITS/'teyza-real-evidence-worker.socket'
SERVICE=UNITS/'teyza-real-evidence-worker@.service'
ROLE='teyza_real_evidence'
SOCKET_PATH='/run/teyza-real-evidence/image.sock'
FILES={P+'pilot-evidence-image.py',P+'real-evidence-worker.py'}
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args, data=None, timeout=60):
    r=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    if r.returncode:raise RuntimeError('Command failed: '+str(args[0])+' '+str(args[1]))
    return r.stdout
def main():
    a=argparse.ArgumentParser();a.add_argument('archive',type=Path);a.add_argument('--sha256',required=True);args=a.parse_args()
    need(os.geteuid()==0,'Sudo required')
    with args.archive.open('rb') as stream:raw=stream.read(500001)
    need(len(raw)<=500000 and re.fullmatch('[a-f0-9]{64}',args.sha256) and hashlib.sha256(raw).hexdigest()==args.sha256,'Archive digest mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        files=[x for x in z.infolist() if not x.is_dir()]
        need(len(files)==len(FILES) and {x.filename for x in files}==FILES and all(x.file_size<100000 for x in files),'Unexpected archive contents')
        sources={Path(n).name:z.read(n) for n in FILES}
    for n,b in sources.items():compile(b,n,'exec')
    need(all(not x.exists() and not x.is_symlink() for x in (ROOT,SOCKET,SERVICE,Path('/run/teyza-real-evidence'))),'Existing worker installation requires inspection')
    for entry in ['passwd','group']:
        need(subprocess.run(['getent',entry,ROLE],stdout=subprocess.DEVNULL).returncode!=0,'Existing worker account or group requires inspection')
    for unit in ('teyza-identity-pilot.service','teyza-evidence-pilot.service','teyza-staff.service','nginx.service','clamav-daemon.service','clamav-freshclam.service'):
        need(run(['systemctl','is-active',unit]).strip()==b'active','Required service inactive: '+unit)
    config=Path('/etc/clamav/clamd.conf').read_text()
    need(not any(x.strip().split()[:1]==['TCPSocket'] for x in config.splitlines()),'Unexpected TCP scanner')
    created=False
    try:
        run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',ROLE]);created=True
        ROOT.mkdir(mode=0o755)
        for n,b in sources.items():
            q=ROOT/n;q.write_bytes(b);q.chmod(0o644)
        SOCKET.write_text('[Unit]\nDescription=Teyza isolated real image scanner socket\n[Socket]\nListenStream='+SOCKET_PATH+'\nAccept=yes\nSocketUser=root\nSocketGroup='+ROLE+'\nSocketMode=0660\nDirectoryMode=0755\nRemoveOnStop=yes\nMaxConnections=2\n[Install]\nWantedBy=sockets.target\n')
        SERVICE.write_text('[Unit]\nDescription=Teyza isolated image worker\n[Service]\nType=exec\nDynamicUser=yes\nSupplementaryGroups=clamav\nStandardInput=socket\nStandardOutput=inherit\nStandardError=journal\nExecStart=/usr/bin/python3 -I '+str(ROOT/'real-evidence-worker.py')+'\nNoNewPrivileges=yes\nPrivateNetwork=yes\nRestrictAddressFamilies=AF_UNIX\nProtectSystem=strict\nProtectHome=yes\nPrivateTmp=yes\nPrivateDevices=yes\nProtectKernelTunables=yes\nProtectKernelModules=yes\nProtectControlGroups=yes\nCapabilityBoundingSet=\nRestrictSUIDSGID=yes\nMemoryMax=768M\nTasksMax=8\nRuntimeMaxSec=60\nUMask=0077\n')
        for q in (SOCKET,SERVICE):q.chmod(0o644)
        run(['systemd-analyze','verify',str(SOCKET),str(SERVICE)])
        run(['systemctl','daemon-reload']);run(['systemctl','start',SOCKET.name])
        # A valid synthetic PNG exercises the same frame and worker that
        # future real uploads use, as the dedicated unprivileged gateway user.
        from PIL import Image
        b=io.BytesIO();Image.new('RGB',(640,480),'white').save(b,format='PNG')
        raw=b.getvalue()
        client="""import socket,sys
s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM);s.settimeout(55)
s.connect('/run/teyza-real-evidence/image.sock')
s.sendall(sys.stdin.buffer.read(10485765));s.shutdown(socket.SHUT_WR)
out=bytearray()
while len(out)<=10485764:
 c=s.recv(65536)
 if not c:break
 out.extend(c)
s.close()
sys.stdout.buffer.write(out)
"""
        cmd=['runuser','-u',ROLE,'--','/usr/bin/python3','-I','-c',client]
        reply=run(cmd,struct.pack('>BI',2,len(raw))+raw,75)
        need(len(reply)>4 and struct.unpack('>I',reply[:4])[0]==len(reply)-4,'Worker frame invalid')
        with Image.open(io.BytesIO(reply[4:])) as im:
            im.load();need(im.format=='JPEG' and im.size==(640,480) and not im.getexif(),'Normalized image invalid')
        print('ISOLATED SCANNER SOCKET / SYNTHETIC IMAGE: PASSED',flush=True)
        bad=run(cmd,struct.pack('>BI',2,4)+b'fake',75)
        need(bad==b'\0'*4,'Malformed image was not rejected')
        print('MALFORMED IMAGE REJECTION: PASSED',flush=True)
        # Other service accounts have no socket access.
        denied=subprocess.run(['runuser','-u','teyza_evidence_pilot','--','/usr/bin/python3','-I','-c',"import socket;s=socket.socket(socket.AF_UNIX);s.connect('/run/teyza-real-evidence/image.sock')"],capture_output=True,timeout=10)
        need(denied.returncode!=0 and b'PermissionError' in denied.stderr,'Synthetic role can access real scanner')
        print('SYNTHETIC SERVICE SOCKET ACCESS: DENIED',flush=True)
        run(['systemctl','enable',SOCKET.name])
        need(run(['systemctl','is-active',SOCKET.name]).strip()==b'active','Worker socket inactive')
        print('PRIVATE REAL EVIDENCE SCANNER SOCKET: INSTALLED',flush=True)
        print('NO PUBLIC ROUTES, DATABASE MIGRATIONS, REAL EVIDENCE OR PAYMENTS ENABLED',flush=True)
    except Exception:
        subprocess.run(['systemctl','disable','--now',SOCKET.name],capture_output=True)
        # Only paths whose absence was verified above belong to this install.
        for q in (SOCKET,SERVICE):q.unlink(missing_ok=True)
        subprocess.run(['systemctl','daemon-reload'],capture_output=True)
        if ROOT.exists():shutil.rmtree(ROOT)
        if created:subprocess.run(['userdel',ROLE],capture_output=True)
        print('WORKER INSTALLATION ROLLED BACK; NO REGISTRATION DATA CHANGED',flush=True)
        raise
if __name__=='__main__':
    try:main()
    except Exception as exc:
        print('WORKER INSTALL STOPPED: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True);sys.exit(1)
