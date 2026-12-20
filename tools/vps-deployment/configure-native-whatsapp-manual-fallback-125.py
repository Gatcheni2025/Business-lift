#!/usr/bin/env python3
"""Verify approved utility templates and real Verify delivery before binding owner messaging.
No public release, account creation, payment, or verification-control changes."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import stat
import sys
import tempfile
import time

HELPERS={
 '/root/teyza-native-whatsapp-125.py':'5a4f8ecb1bd891d9e7e933eedc97c539d7c6e677',
 '/root/teyza-verify-delivery-125.py':'174da78df7aa3c721da0575826bfeb3e6deb5cd8',
 '/root/teyza-owner-release-runtime-125.py':'935435e0544a93041a654c44c62b3cc4a6ceca75',
}
INVITE='HX776948d5f3a972d336ad874ae41ff315'
WELCOME='HX2dc2b8088119ea980fcf68138e221947'
SENDER='XE26abd53719c117327536cdd1dc5c4f56'
R=Path('/opt/teyza-agent-native-125')

def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(p):
    b=p.read_bytes()
    return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def helper(p):
    p=Path(p);s=p.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022 and p.resolve()==p and blob(p)==HELPERS[str(p)],'Pinned helper differs: '+p.name)
    return runpy.run_path(str(p))
def templates(m,c):
    results=[]
    for label,sid,body,url,title in [
        ('Invitation',INVITE,m['INVITE_BODY'],m['INVITE_URL'],'Complete registration'),
        ('Welcome password link',WELCOME,'Welcome to Teyza! Your mobile number has been verified. Click below to create your private password.','https://teyza.co.za/agent-native-owner.html#setup.{{1}}','Create password')]:
        row=m['provider'](c,m['CONTENT']+'/'+sid)
        need(row.get('sid')==sid and row.get('account_sid')==c['accountSid'],'Unexpected content ownership')
        t=row.get('types',{}).get('twilio/call-to-action',{})
        a=t.get('actions',[])
        need(t.get('body')==body and len(a)==1 and a[0].get('type')=='URL' and a[0].get('url')==url and a[0].get('title')==title,'Template wording or link differs: '+label)
        if label.startswith('Welcome'):need(set(row['types'])=={'twilio/call-to-action'},'Unexpected welcome content type')
        status,category=m['approval'](c,sid)
        print(label+':',status,category,flush=True)
        results.append(status=='approved' and category=='UTILITY')
    return all(results)
def main():
    os.umask(0o077)
    need(os.geteuid()==0 and len(sys.argv)==2 and sys.argv[1] in ('audit','test-and-configure'),'Use audit or test-and-configure as root')
    mode=sys.argv[1];m=helper('/root/teyza-native-whatsapp-125.py');v=helper('/root/teyza-verify-delivery-125.py')
    c=v['config']();sender=v['preflight'](c)
    approved=templates(m,c)
    print('WhatsApp configuration present:',isinstance(c.get('whatsapp'),dict))
    if mode=='audit':
        print('TEMPLATES_APPROVED' if approved else 'TEMPLATES_AWAITING_APPROVAL_OR_REVIEW')
        print('READ_ONLY_CHECK_COMPLETE; NO_MESSAGE_SENT');return
    need(approved,'Both exact utility templates must be approved before configuration')
    need('whatsapp' not in c,'Existing WhatsApp credential configuration requires review')
    o=helper('/root/teyza-owner-release-runtime-125.py');o['closed']()
    for name,path in o['SOURCES'].items():
        need(blob(R/name)==({'native-registration.cjs':'706ea47e15500c13c126e9940b1829587eaead80'}.get(name,o['PINS'][o['S']+path])),'Staged owner runtime differs: '+name)
    need(blob(R/'native-case-repository.cjs')=='3c898d8bb4c73b36d81e21aacce185c0112ded59','Manual SMS repository not staged')
    pid=o['prop']('MainPID')
    node=os.readlink('/proc/'+pid+'/exe')
    print('Two delivery tests require separate consenting recipients. Fallback for a recipient without WhatsApp must be enabled by Twilio Verify support. No existing sender or registration account will be modified.')
    v['run_test'](c,'whatsapp',sender)
    v['run_test'](c,'fallback',sender)
    need(templates(m,c),'Template approval changed')
    updated={**c,'whatsapp':{'senderSid':SENDER,'sender':'whatsapp:'+sender,'inviteContentSid':INVITE,'welcomeContentSid':WELCOME,'verifyWhatsAppConfirmed':True,'verifySmsFallbackConfirmed':True,'welcomeLink':True}}
    script="""const fs=require('node:fs');const c=JSON.parse(fs.readFileSync(0,'utf8'));const {createWhatsAppNotifications}=require(process.argv[1]);(async()=>{const w=createWhatsAppNotifications({...c,config:c.whatsapp});if(!await w.preflight())process.exit(1);console.log('SENDER_AND_TEMPLATES_VERIFIED');})().catch(()=>process.exit(1));"""
    need(o['run']([node,'-e',script,R/'native-whatsapp.cjs'],json.dumps(updated).encode(),timeout=65).strip()==b'SENDER_AND_TEMPLATES_VERIFIED','Staged runtime provider preflight failed')
    need(input('Type BIND VERIFIED WHATSAPP to restart the closed owner service: ').strip()=='BIND VERIFIED WHATSAPP','Configuration not authorised')
    o['closed']();need(v['config']()==c and o['prop']('MainPID')==pid,'Concurrent credential/service change')
    cfg=v['CONFIG'];s=cfg.lstat();original=cfg.read_bytes()
    backup=Path(tempfile.mkdtemp(prefix='teyza-whatsapp-release-125-',dir='/root'))
    (backup/'twilio.json').write_bytes(original)
    print('Private credential backup:',backup,flush=True)
    atom=m['atom'];run=o['run'];service=o['SERVICE']
    try:
        run(['systemctl','stop',service])
        atom(cfg,json.dumps(updated).encode()+b'\n',stat.S_IMODE(s.st_mode),s.st_gid)
        run(['systemctl','start',service])
        for _ in range(30):
            try:
                o['closed']()
                if m['live_marker']():break
            except Exception:pass
            time.sleep(1)
        else:raise RuntimeError('Live WhatsApp runtime readiness not confirmed')
    except BaseException:
        run(['systemctl','stop',service])
        atom(cfg,original,stat.S_IMODE(s.st_mode),s.st_gid)
        run(['systemctl','start',service])
        print('PREVIOUS_SMS_CONFIGURATION_RESTORED',flush=True)
        raise
    print('WHATSAPP_AND_SMS_FALLBACK_DELIVERY_CONFIRMED; OWNER_MESSAGING_BOUND; PUBLIC_REGISTRATION_CLOSED')
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr)
        sys.exit(1)
