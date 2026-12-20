#!/usr/bin/env python3
"""Verify approved utility templates and real Verify delivery before binding owner messaging.
No public release, account creation, payment, or verification-control changes."""
import argparse
import datetime
import re
from urllib.parse import urlencode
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
def recent_delivery(v,c):
    # Reuse recent successful provider records from this rollout. A week
    # covers deployments spanning several days without claiming automatic
    # fallback. Keep exact account/service, verification, delivered status
    # and South African destination checks; never print personal details.
    good={'whatsapp':set(),'sms':set()}
    rejected={'identity':0,'delivery':0,'age':0,'format':0}
    now=datetime.datetime.now(datetime.timezone.utc)
    for ch in good:
        query={'VerifyServiceSid':v['SERVICE'],'PageSize':100,'Channel':ch,'Status':'converted'}
        rows=v['request'](c,v['VERIFY']+'/Attempts?'+urlencode(query)).get('attempts')
        need(isinstance(rows,list),'Provider attempt list unavailable')
        for row in rows:
            data=row.get('channel_data') or {}
            ve=row.get('verification_sid') or data.get('verification_sid')
            if row.get('channel')!=ch or row.get('account_sid')!=c['accountSid'] or row.get('service_sid')!=v['SERVICE'] or not v['sid']('VE',ve):
                rejected['identity']+=1;continue
            if row.get('conversion_status')!='converted' or str(data.get('message_status')).lower() not in ('delivered','read'):
                rejected['delivery']+=1;continue
            try:
                age=(now-datetime.datetime.fromisoformat(row['date_created'].replace('Z','+00:00'))).total_seconds()
                v['normalize'](data.get('to',''))
            except (ValueError,TypeError,KeyError,AttributeError,RuntimeError):
                rejected['format']+=1;continue
            if not 0<=age<=7*86400:
                rejected['age']+=1;continue
            good[ch].add(ve)
    print('Converted delivered verifications within 7 days: WhatsApp',len(good['whatsapp']),'SMS',len(good['sms']),flush=True)
    print('Excluded record counts:',json.dumps(rejected,sort_keys=True),flush=True)
    need(any(w!=s for w in good['whatsapp'] for s in good['sms']),'Independent WhatsApp and SMS evidence not found within 7 days; no message sent')
    print('INDEPENDENT_PRIOR_WHATSAPP_AND_SMS_VERIFIED; AUTOMATIC_FALLBACK_NOT_PROVEN',flush=True)

def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('preflight','install','verify'));p.add_argument('--ref',required=True);a=p.parse_args()
    need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned commit required')
    m=helper('/root/teyza-native-whatsapp-125.py');v=helper('/root/teyza-verify-delivery-125.py')
    o=helper('/root/teyza-owner-release-runtime-125.py');o['closed']()
    run=o['run'];service=o['SERVICE'];regular=o['regular']
    c=v['config']();sender=v['preflight'](c)
    need(templates(m,c),'Approved exact utility templates required')
    root='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+a.ref+'/services/teyza-vps-registration/agent-assist/'
    pins={'native-whatsapp.cjs':'b904fb894a046986871eec779b2a9259661cf3c0','native-manual-release-control.sql':'c7565984106a81b6d04aeb9fcb45d9da0d2e1740'}
    src={}
    for name,digest in pins.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45',root+name])
        need(hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()==digest,'Pinned source differs: '+name);src[name]=b
    db=['runuser','-u','postgres','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1']
    sql=src['native-manual-release-control.sql'];need(sql.count(b'\nCOMMIT;\n')==1,'SQL transaction differs')
    q="SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='teyza_agent_assist' AND table_name='native_release_control' AND column_name='manual_sms_fallback_verified')"
    installed=run(db+['-c',q]).strip()==b't'
    target=R/'native-whatsapp.cjs';mode=regular(target)
    def expected():
        return {'senderSid':SENDER,'sender':'whatsapp:'+sender,'inviteContentSid':INVITE,'welcomeContentSid':WELCOME,'verifyWhatsAppConfirmed':True,'verifySmsFallbackConfirmed':False,'verifySmsDeliveryConfirmed':True,'fallbackPolicy':'manual_available','welcomeLink':True}
    def verify():
        o['closed']()
        need(target.read_bytes()==src['native-whatsapp.cjs'] and v['config']().get('whatsapp')==expected() and m['live_marker'](),'Native WhatsApp runtime binding not verified')
        need(run(db+['-c',"SELECT NOT enabled AND NOT manual_sms_fallback_verified AND NOT whatsapp_fallback_verified FROM teyza_agent_assist.native_release_control WHERE singleton"]).strip()==b't','Release verification flags differ')
        print('WHATSAPP_MANUAL_POLICY_BOUND; AUTOMATIC_FALLBACK_UNVERIFIED; PUBLIC_REGISTRATION_CLOSED; NO_MESSAGE_SENT')
    if a.mode=='verify':verify();return
    need('whatsapp' not in c,'Existing WhatsApp configuration requires review')
    for name,path in o['SOURCES'].items():
        need(blob(R/name)==({'native-registration.cjs':'706ea47e15500c13c126e9940b1829587eaead80'}.get(name,o['PINS'][o['S']+path])),'Staged owner runtime differs: '+name)
    need(blob(R/'native-case-repository.cjs')=='3c898d8bb4c73b36d81e21aacce185c0112ded59','Manual SMS repository not staged')
    recent_delivery(v,c)
    if not installed:run(db,sql.replace(b'\nCOMMIT;\n',b'\nROLLBACK;\n'))
    else:need(run(db+['-c',"SELECT NOT enabled AND NOT manual_sms_fallback_verified AND NOT whatsapp_fallback_verified FROM teyza_agent_assist.native_release_control WHERE singleton"]).strip()==b't','Unexpected existing release controls')
    pid=o['prop']('MainPID');node=os.readlink('/proc/'+pid+'/exe')
    updated={**c,'whatsapp':expected()}
    script="""const fs=require('node:fs');const c=JSON.parse(fs.readFileSync(0,'utf8'));const {createWhatsAppNotifications}=require(process.argv[1]);(async()=>{const w=createWhatsAppNotifications({...c,config:c.whatsapp});if(!await w.preflight())process.exit(1);console.log('SENDER_AND_TEMPLATES_VERIFIED');})().catch(()=>process.exit(1));"""
    with tempfile.TemporaryDirectory() as d:
        stage=Path(d)
        (stage/'native-whatsapp.cjs').write_bytes(src['native-whatsapp.cjs'])
        (stage/'case-contract.cjs').write_bytes((R/'case-contract.cjs').read_bytes())
        need(run([node,'-e',script,stage/'native-whatsapp.cjs'],json.dumps(updated).encode(),timeout=65).strip()==b'SENDER_AND_TEMPLATES_VERIFIED','Provider template preflight failed')
    print('PREFLIGHT_PASSED; NO_MESSAGE_SENT; NO_PRODUCTION_CHANGE')
    if a.mode=='preflight':return
    need(input('Confirm previous WhatsApp delivery from sender 2960 and bind the manual policy (no OTP): type BIND MANUAL POLICY: ').strip()=='BIND MANUAL POLICY','Configuration not authorised')
    need(v['config']()==c and o['prop']('MainPID')==pid,'Concurrent credential/service change')
    cfg=v['CONFIG'];st=cfg.lstat();original=cfg.read_bytes();old=target.read_bytes()
    backup=Path(tempfile.mkdtemp(prefix='teyza-whatsapp-manual-policy-125-',dir='/root'))
    (backup/'twilio.json').write_bytes(original);(backup/'native-whatsapp.cjs').write_bytes(old)
    print('Private rollback backup:',backup,flush=True)
    if not installed:run(db,sql)
    try:
        run(['systemctl','stop',service])
        o['atom'](target,src['native-whatsapp.cjs'],mode)
        m['atom'](cfg,json.dumps(updated).encode()+b'\n',stat.S_IMODE(st.st_mode),st.st_gid)
        run(['systemctl','start',service]);time.sleep(35);verify()
    except BaseException:
        run(['systemctl','stop',service])
        o['atom'](target,old,mode);m['atom'](cfg,original,stat.S_IMODE(st.st_mode),st.st_gid)
        run(['systemctl','start',service]);print('PREVIOUS_CONFIGURATION_RESTORED; CLOSED_DATABASE_POLICY_RETAINED',flush=True);raise
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
