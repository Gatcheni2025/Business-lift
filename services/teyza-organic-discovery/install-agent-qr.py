"""Route only Teyza's existing agent print campaign. No application or data changes."""
import fcntl, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path
SITE=Path('/etc/nginx/sites-available/teyza-main-domain.conf')
HOST='https://teyza.co.za'
PATH='/download.html'
QR=PATH+'?utm_source=agent&utm_medium=qr&utm_campaign=teyza_local'
PLAY='https://play.google.com/store/apps/details?id=com.asiyedriver.asiye'
APPLE='https://apps.apple.com/za/app/id6827037733'
ANCHOR='location ^~ /products/ {'
START='# Teyza agent QR v1'
ANDROID='Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36'
IOS='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
DESKTOP='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130 Safari/537.36'
TESTS=[(QR,ANDROID,PLAY),(QR,IOS,APPLE),(QR,IOS.replace('iPhone','iPad'),APPLE),(QR,DESKTOP,None),(PATH,ANDROID,None),(PATH,IOS,None),(QR+'&other=1',ANDROID,None)]
def check(ok,msg):
    if not ok:raise RuntimeError(msg)
def pattern(device):
    return '^'+QR.replace('.','[.]').replace('?','[?]')+'[|].*'+device
def block():
    s=START+'\n    set $teyza_agent_qr "$request_uri|$http_user_agent";\n'
    for device,label,url in [('Android','play',PLAY),('(iPhone|iPad|iPod)','apple',APPLE)]:
        target='/_teyza_agent_qr_'+label
        s+=f'''    if ($teyza_agent_qr ~* "{pattern(device)}") {{
        rewrite ^/download[.]html$ {target}? last;
    }}
    location = {target} {{
        internal;
        add_header Cache-Control "private, no-store" always;
        add_header Vary "User-Agent" always;
        add_header Referrer-Policy "no-referrer" always;
        return 302 "{url}";
    }}
'''
    return s+'    # End Teyza agent QR v1\n    '
def edit(src):
    if START in src:
        check(src.count(block())==1,'Unexpected agent QR config')
        return src
    check(src.count(ANCHOR)==1 and '_teyza_agent_qr_' not in src and '$teyza_agent_qr' not in src,'Unexpected site configuration')
    return src.replace(ANCHOR,block()+ANCHOR)
def offline():
    s='server {\n    '+ANCHOR+' }\n}'
    check(edit(edit(s))==edit(s) and edit(s).replace(block(),'')==s,'Insertion failed')
    for path,ua,want in TESTS:
        got=[url for device,url in [('Android',PLAY),('(iPhone|iPad|iPod)',APPLE)] if re.search(pattern(device),path+'|'+ua,re.I)]
        check(got==([want] if want else []),'Incorrect routing')
    print('PASS offline campaign matching and repeat installation')
def verify(live):
    for path,ua,want in TESTS:
        result=subprocess.check_output(['curl','--disable','--proto','=https','-fsS','--max-time','20','--retry','1','-A',ua,'-D','-',HOST+path])
        header,_,body=result.replace(b'\r\n',b'\n').partition(b'\n\n')
        h=header.decode('latin1').lower()
        if live and want:
            check(' 302' in h.splitlines()[0] and ('Location: '+want).lower() in h.splitlines() and b'Cache-Control: private, no-store'.lower() in header.lower() and 'vary: user-agent' in h,'Redirect or cache check failed for '+want)
        else:
            check(' 200' in h.splitlines()[0] and PLAY.encode() in body and '6827037733' in body.decode(errors='ignore'),'Download fallback check failed')
    print('PASS HTTPS', 'Android, iOS and manual fallback' if live else 'existing download links')
def swap(data):
    fd,tmp=tempfile.mkstemp(dir=SITE.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(data);f.flush();os.fsync(f.fileno())
            st=SITE.stat();os.fchown(f.fileno(),st.st_uid,st.st_gid);os.fchmod(f.fileno(),st.st_mode&0o777)
        os.replace(tmp,SITE)
    finally:Path(tmp).unlink(missing_ok=True)
def reload():
    subprocess.run(['nginx','-t'],check=True)
    subprocess.run(['systemctl','reload','nginx'],check=True)
    time.sleep(2)
def main():
    offline()
    if sys.argv[1:]==['test']:return
    check(sys.argv[1:]==['install'] and os.geteuid()==0,'Run install as root')
    os.umask(0o077)
    lock=open('/run/teyza-organic-expand.lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    check(Path('/etc/nginx/sites-enabled/teyza-main-domain.conf').resolve(strict=True)==SITE and SITE.stat().st_uid==0 and not SITE.stat().st_mode&0o022,'Unexpected site')
    old=SITE.read_bytes();new=edit(old.decode()).encode()
    subprocess.run(['nginx','-t'],check=True)
    if old==new:return verify(True)
    verify(False)
    backup=Path(tempfile.mkdtemp(dir='/root',prefix='teyza-agent-qr-'))/'site'
    shutil.copy2(SITE,backup)
    print('Private backup',backup)
    check(backup.read_bytes()==SITE.read_bytes()==old,'Site changed during verification')
    try:
        swap(new);reload();verify(True)
    except BaseException:
        if SITE.read_bytes()==new:
            swap(old);reload();print('Previous configuration restored')
        raise
    print('TEYZA AGENT QR LIVE')
if __name__=='__main__':main()
