#!/usr/bin/env python3
"""Prepare a versioned source-only combined release on the VPS.
No schema migration, service restart, credential copy, route opening,
customer mutation or payment operation is performed.
"""
import argparse, hashlib, io, json, os, re, shutil, stat, subprocess, tempfile, zipfile
from pathlib import Path

FILES=set(["services/teyza-mobile-v39/business-types.js","services/teyza-vps-registration/016_real_business_attestation.sql","services/teyza-vps-registration/017_public_contact_admission.sql","services/teyza-vps-registration/018_public_evidence_integration.sql","services/teyza-vps-registration/019_public_membership_selection.sql","services/teyza-vps-registration/020_vps_paystack_verification.sql","services/teyza-vps-registration/021_public_final_approval.sql","services/teyza-vps-registration/022_approved_nearby.sql","services/teyza-vps-registration/023_listing_billing.sql","services/teyza-vps-registration/024_history_finance.sql","services/teyza-vps-registration/025_combined_registration_readiness.sql","services/teyza-vps-registration/026_manual_location_review.sql","services/teyza-vps-registration/027_admin_location_assistance.sql","services/teyza-vps-registration/028_saved_address_review.sql","services/teyza-vps-registration/029_welcome_listing_voucher.sql","services/teyza-vps-registration/030_teyza_service_selection.sql","services/teyza-vps-registration/031_final_registration_workflow.sql","services/teyza-vps-registration/032_registration_decision_delivery.sql","services/teyza-vps-registration/033_final_document_review.sql","services/teyza-vps-registration/034_pending_legacy_registration.sql","services/teyza-vps-registration/registration-decision-worker.cjs","services/teyza-vps-registration/teyza-registration-notifier.service","services/teyza-vps-registration/teyza-registration-notifier.timer","services/teyza-vps-registration/REGISTRATION-DECISION-DELIVERY.md","services/teyza-vps-registration/README.md","services/teyza-vps-registration/REGISTRATION-FORM-CONTRACT.md","services/teyza-vps-registration/admin-finance-panel.html","services/teyza-vps-registration/admin-finance-ui.js","services/teyza-vps-registration/admin-public-review-panel.html","services/teyza-vps-registration/admin-public-review-ui.js","services/teyza-vps-registration/approved-listings-runtime.cjs","services/teyza-vps-registration/combined-production-files.json","services/teyza-vps-registration/combined-registration-gate.cjs","services/teyza-vps-registration/directory-claim.cjs","services/teyza-vps-registration/finance-provider-sync.cjs","services/teyza-vps-registration/fix-pilot-csp.py","services/teyza-vps-registration/identity-pilot-gateway.cjs","services/teyza-vps-registration/listing-billing-runtime.cjs","services/teyza-vps-registration/listing-billing-worker.cjs","services/teyza-vps-registration/owner-auth-compat.cjs","services/teyza-vps-registration/owner-intake-service.cjs","services/teyza-vps-registration/patch-admin-finance.py","services/teyza-vps-registration/patch-public-review-admin.py","services/teyza-vps-registration/paystack-reconciliation-worker.cjs","services/teyza-vps-registration/paystack-vps-verification.cjs","services/teyza-vps-registration/prepare-combined-production.ps1","services/teyza-vps-registration/public-contact-gateway.cjs","services/teyza-vps-registration/public-contact-runtime.cjs","services/teyza-vps-registration/public-evidence-gateway.cjs","services/teyza-vps-registration/public-evidence-runtime.cjs","services/teyza-vps-registration/public-final-review.cjs","services/teyza-vps-registration/public-payment-runtime.cjs","services/teyza-vps-registration/public-payment-transport.cjs","services/teyza-vps-registration/public-review-runtime.cjs","services/teyza-vps-registration/public-review-transport.cjs","services/teyza-vps-registration/real-business-attestation.cjs","services/teyza-vps-registration/real-evidence-admin.cjs","services/teyza-vps-registration/real-evidence-crypto.cjs","services/teyza-vps-registration/real-evidence-gateway.cjs","services/teyza-vps-registration/real-evidence-location.cjs","services/teyza-vps-registration/real-evidence-worker-client.cjs","services/teyza-vps-registration/real-evidence-worker.py","services/teyza-vps-registration/registration-policy.cjs","services/teyza-vps-registration/stage-combined-production.py","services/teyza-vps-registration/teyza-payment-reconciliation.service","services/teyza-vps-registration/teyza-payment-reconciliation.timer","services/teyza-vps-registration/twilio-phone-service.cjs","web/app-first/public/business-registration-form.css","web/app-first/public/business-registration-public.html","web/app-first/public/business-registration-real.css","web/app-first/public/js/registration-form-model.mjs","web/app-first/public/js/registration-pilot-firebase.mjs","web/app-first/public/js/registration-public-contact.mjs","web/app-first/public/js/registration-public-evidence.mjs","web/app-first/public/js/registration-public-identity.mjs","web/app-first/public/js/registration-real-entry.mjs","web/app-first/public/js/registration-real-evidence.mjs"])
MANIFEST='services/teyza-vps-registration/combined-production-files.json'
ROOT=Path('/opt/teyza-combined-candidates')
SERVICES=('nginx.service','teyza-staff.service','teyza-public-contact.service','teyza-public-evidence.service','teyza-public-review.service','teyza-approved-listings.service','teyza-finance-sync.timer','teyza-payment-reconciliation.timer')
LOCKS=(('public-intake/readiness','GET'),('public-intake/intake','POST'),('public-evidence/entry-readiness','GET'),('public-evidence/card-start','POST'),('public-evidence/final-submit','POST'))

def need(ok,message):
    if not ok: raise RuntimeError(message)
def run(args,timeout=25):
    proc=subprocess.run([str(x) for x in args],capture_output=True,timeout=timeout)
    need(proc.returncode==0,Path(str(args[0])).name+' check failed')
    return proc.stdout.decode().strip()
def archive(path,digest,commit):
    need(re.fullmatch('[a-f0-9]{64}',digest) and re.fullmatch('[a-f0-9]{40}',commit),'Invalid release identifiers')
    f=Path(path)
    need(f.is_file() and not f.is_symlink(),'Expected regular release archive')
    with f.open('rb') as inp: raw=inp.read(4_000_001)
    need(len(raw)<=4_000_000 and hashlib.sha256(raw).hexdigest()==digest,'Release checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        need(z.comment==commit.encode(),'Archive commit does not match validated release')
        entries=z.infolist()
        dirs={str(parent)+'/' for name in FILES for parent in Path(name).parents if str(parent)!='.'}
        need(len(entries)==len({e.filename for e in entries}),'Duplicate archive entries')
        need(all(e.filename in dirs and e.file_size==0 for e in entries if e.is_dir()),'Unexpected archive directory')
        members=[e for e in entries if not e.is_dir()]
        need({e.filename for e in members}==FILES and len(members)==len(FILES),'Unexpected release files')
        need(all(e.file_size<=500000 and stat.S_IFMT(e.external_attr>>16) in (0,stat.S_IFREG) for e in members),'Invalid archive member')
        need(sum(e.file_size for e in members)<=5_000_000,'Release archive too large')
        result={e.filename:z.read(e) for e in members}
    need(json.loads(result[MANIFEST])==sorted(FILES),'Release manifest mismatch')
    return result

def sql(q):
    return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',q],45)

def status(suffix,method):
    return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','10','-o','/dev/null','-w','%{http_code}','-X',method,'https://teyza.co.za/api/registration/v1/'+suffix],15)

def preflight():
    run(['nginx','-t'])
    for service in SERVICES:
        need(run(['systemctl','is-active',service])=='active','Required service not active: '+service)
    timer=subprocess.run(['systemctl','is-enabled','teyza-listing-billing.timer'],capture_output=True,text=True,timeout=10)
    need(timer.stdout.strip()=='disabled','New R99 renewal timer must remain disabled')
    timer_active=subprocess.run(['systemctl','is-active','teyza-listing-billing.timer'],capture_output=True,text=True,timeout=10)
    need(timer_active.stdout.strip()=='inactive','New R99 renewal timer is not inactive')
    for suffix,method in LOCKS:
        need(status(suffix,method)=='503','Unexpected public route state: '+suffix)
    state=json.loads(sql("""SELECT json_build_object(
      'historyAccounts',jsonb_array_length(h.data->'accounts'),
      'historySubscriptionCodes',jsonb_array_length(h.data->'subscriptionCodes'),
      'matchedSubscriptions',(SELECT count(*) FROM jsonb_array_elements_text(h.data->'subscriptionCodes') c WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(f.data->'subscriptions') s WHERE s->>'code'=c.value)),
      'coverageAccepted',h.coverage_accepted,'sourceFreezeAccepted',h.source_freeze_accepted,
      'financeFresh',f.observed_at>clock_timestamp()-interval '1 hour',
      'duplicateGuards',(SELECT count(*) FROM pg_trigger WHERE (tgname,tgrelid) IN
       (('guard_live_card_history','teyza_registration.public_card_verifications'::regclass),
        ('guard_final_history','teyza_registration.public_final_submissions'::regclass),
        ('guard_renewal_history','teyza_registration.public_listing_charges'::regclass)) AND tgenabled='O'),
      'pendingCombinedMigration',to_regprocedure('teyza_registration.combined_history_ready()') IS NULL
      ) FROM teyza_registration.legacy_review_registry h CROSS JOIN teyza_registration.finance_provider_snapshot f WHERE h.singleton AND f.singleton;"""))
    need(state['duplicateGuards']==3,'Historical duplicate-payment and approval guards not verified')
    print('PRODUCTION BASELINE: ACTIVE SERVICES AND CLOSED REGISTRATION ROUTES VERIFIED',flush=True)
    print('HISTORICAL READINESS (COUNTS ONLY): '+json.dumps(state,separators=(',',':')),flush=True)
    return state

def stage(src,commit,digest,state):
    if not ROOT.exists(): ROOT.mkdir(mode=0o700)
    need(ROOT.is_dir() and not ROOT.is_symlink() and ROOT.stat().st_uid==0 and stat.S_IMODE(ROOT.stat().st_mode)==0o700,'Protected staging root not accepted')
    target=ROOT/commit
    need(not target.exists() and not target.is_symlink(),'Candidate already staged; inspect before replacing')
    temp=Path(tempfile.mkdtemp(prefix='.candidate-',dir=ROOT))
    try:
        for name,data in src.items():
            dest=temp/name
            dest.parent.mkdir(parents=True,exist_ok=True)
            with dest.open('xb') as out: out.write(data)
            dest.chmod(0o600)
        receipt={'schema':1,'commit':commit,'archiveSha256':digest,'baseline':state,'activationAuthorized':False}
        (temp/'STAGING-RECEIPT.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
        (temp/'STAGING-RECEIPT.json').chmod(0o600)
        temp.rename(target)
    finally:
        if temp.exists(): shutil.rmtree(temp)
    print('COMBINED SOURCE CANDIDATE STAGED: '+str(target),flush=True)
    print('NO MIGRATIONS APPLIED; NO ROUTES OR SERVICES CHANGED; NO PAYMENTS INITIATED',flush=True)
    print('PUBLIC REGISTRATION AND NEW R99 RENEWALS REMAIN LOCKED',flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('archive')
    parser.add_argument('--sha256',required=True)
    parser.add_argument('--commit',required=True)
    parser.add_argument('--check-bundle',action='store_true')
    args=parser.parse_args()
    src=archive(args.archive,args.sha256,args.commit)
    if args.check_bundle:
        print('COMBINED RELEASE EXACT FILES AND SHA256 VERIFIED')
        return
    need(os.geteuid()==0,'Sudo required')
    state=preflight()
    stage(src,args.commit,args.sha256,state)
if __name__=='__main__':
    main()
