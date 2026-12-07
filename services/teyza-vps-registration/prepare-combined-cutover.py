#!/usr/bin/env python3
"""Prepare (never apply) the combined public website/service cutover configuration.
Uses existing installed routes and preserves their security headers. Does not
change systemd, NGINX, group membership, provider credentials, or database flags.
"""
import argparse, hashlib, importlib.util, json, os, re
from pathlib import Path

HERE=Path(__file__).resolve().parent
def load(name,filename):
    spec=importlib.util.spec_from_file_location(name,HERE/filename)
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
contact=load('contact_patch','install-public-contact-runtime.py')
headers=load('registration_csp','fix-pilot-csp.py')
PREFIX='/api/registration/v1/public-evidence/'
EVIDENCE=('entry-readiness','readiness','entry-status','entry-save','entry-withdraw','status','review-status','search','claim','submit','withdraw','upload','membership-status','membership-choose','card-status','card-start','final-status','final-submit','billing-status','billing-cancel')
FLAGS=('TEYZA_PUBLIC_COMBINED_RELEASE_ACCEPTED','TEYZA_PUBLIC_RETENTION_ACCEPTED','TEYZA_PUBLIC_PAYMENT_LIVE_ACCEPTED','TEYZA_PUBLIC_BILLING_SUPPORT_ACCEPTED')
CONFIG=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
MODULES='/opt/teyza-staff-v72-email-411566186bb8da63/node_modules'
PROXY_GROUP='teyza_evidence_proxy'
SOCKET='/run/teyza-public-evidence/evidence.sock'
def need(ok,message):
    if not ok:raise RuntimeError(message)

def route_plan(old,public_headers,pilot_headers):
    need(PREFIX not in old,'Evidence routes already present; do not overwrite')
    patched,target=contact.patch_config(old,headers,public_headers,pilot_headers)
    need(patched.count(contact.BLOCK)==1,'Unexpected public route lock')
    routes=[]
    for action in EVIDENCE:
        # Keep sensitive uploads streaming; the runtime enforces size and
        # content length before reading the body. All other routes are small.
        size='10m' if action=='upload' else '4k'
        buffering='off' if action=='upload' else 'on'
        routes.append(
            'location = '+PREFIX+action+' { client_max_body_size '+size+
            '; limit_req zone=teyza_combined_evidence burst=12 nodelay; limit_req_status 429;'
            ' limit_conn teyza_combined_evidence_connections 3; limit_conn_status 429;'
            ' proxy_connect_timeout 3s; proxy_read_timeout 60s; proxy_send_timeout 30s;'
            ' proxy_request_buffering '+buffering+'; proxy_http_version 1.1;'
            ' proxy_set_header Connection close; proxy_set_header Authorization $http_authorization;'
            ' proxy_set_header Origin $http_origin; proxy_set_header X-Forwarded-For "";'
            ' proxy_pass http://unix:'+SOCKET+':; access_log off; }')
    return patched.replace(contact.BLOCK,'\n    '.join(routes)+'\n    '+contact.BLOCK,1),target

def service_plan():
    flags='\n'.join('Environment='+f+'=true' for f in FLAGS)+'\n'
    return {
     'contact-activation.env':'TEYZA_PUBLIC_CONTACT_ENABLED=true\n',
     'contact.conf':'[Service]\n'+flags+'EnvironmentFile=/etc/teyza/combined-registration/contact-activation.env\n',
     'evidence.conf':'[Service]\n'+flags+'Environment=TEYZA_PUBLIC_EVIDENCE_PROXY_ACCEPTED=true\nGroup='+PROXY_GROUP+'\nRuntimeDirectoryMode=0750\n',
     'review.conf':'[Service]\n'+flags+'Environment=TEYZA_PUBLIC_MEMBERSHIP_REVIEW_ACCEPTED=true\nEnvironment=TEYZA_PUBLIC_FINAL_REVIEW_ACCEPTED=true\n',
     'payment.conf':'[Service]\nEnvironment=TEYZA_PUBLIC_PAYMENT_LOCKED_SOCKET=false\nEnvironment=TEYZA_PUBLIC_PAYMENT_ENABLED=true\nEnvironment=TEYZA_PUBLIC_PAYMENT_LIVE_ACCEPTED=true\nEnvironment=NODE_PATH='+MODULES+'\nEnvironmentFile=/opt/teyza-registration-live-services/private/evidence.env\nLoadCredential=authorization-key:/opt/teyza-registration-payment/private/authorization-key.v1\nLoadCredential=paystack-secret:/opt/teyza-registration-payment/private/paystack-secret\nRestrictAddressFamilies=\nRestrictAddressFamilies=AF_UNIX AF_INET AF_INET6\nIPAddressDeny=\n',
     'rate-zones.conf':'limit_req_zone $binary_remote_addr zone=teyza_public_contact:10m rate=12r/m;\nlimit_req_zone $binary_remote_addr zone=teyza_combined_evidence:10m rate=30r/m;\nlimit_conn_zone $binary_remote_addr zone=teyza_combined_evidence_connections:10m;\n'
    }
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output',type=Path,required=True)
    args=ap.parse_args()
    need(os.geteuid()==0,'Root is needed to inspect the installed NGINX configuration')
    need(args.output.is_absolute() and args.output.parent==Path('/root') and re.fullmatch('teyza-cutover-plan-[a-z0-9-]+',args.output.name),'Expected a new protected /root cutover plan directory')
    need(not args.output.exists() and not args.output.is_symlink(),'Cutover plan already exists')
    old=CONFIG.read_text()
    status,public=headers.headers('teyza.co.za',contact.SITE)
    pilot_status,pilot=headers.headers('teyza.co.za','/business-registration-pilot.html')
    need(status==200 and pilot_status==200,'Public/pilot registration documents unavailable')
    candidate,target=route_plan(old,public,pilot)
    files={**service_plan(),'nginx-main-domain.candidate':candidate,'expected-registration-headers.json':json.dumps(target,indent=2)+'\n'}
    files['PLAN-RECEIPT.json']=json.dumps({'schema':1,'activationAuthorized':False,'currentNginxSha256':hashlib.sha256(old.encode()).hexdigest(),'requiredBeforeActivation':['verified legacy write freeze and fresh historical audit','verified off-server backup and retention','live payment and cancellation acceptance','dedicated evidence proxy group and actual NGINX worker membership','NGINX and systemd validation; rollback and live end-to-end acceptance'],'renewalTimerMustRemainDisabled':True},indent=2)+'\n'
    args.output.mkdir(mode=0o700)
    for name,body in files.items():
        f=args.output/name
        fd=os.open(f,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w',encoding='utf-8') as out:out.write(body)
    print('COMBINED CUTOVER CONFIGURATION PREPARED:',args.output)
    print('29 EXACT PUBLIC CONTACT AND EVIDENCE ROUTES PLANNED')
    print('NO CONFIGURATION INSTALLED; NO REGISTRATION OR PAYMENT ACTIVATED')
if __name__=='__main__':main()
