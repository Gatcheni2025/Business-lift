#!/usr/bin/env python3
"""Follow-up for installed membership 117. No payment requests made by installer.
Preflight changes are rolled back; installation preserves existing membership records.
"""
from pathlib import Path
import fcntl, hashlib, os, stat, subprocess, sys, tempfile

SITE=Path('/opt/teyza-public-registration-site/registration-release/js')
PAY=Path('/opt/teyza-registration-payment')
PATCHES={
 SITE/'registration-real-evidence.mjs': [
  ("if(r.state==='pending_review'&&r.membership?.paymentState==='card_required'){",
   "if(r.state==='pending_review'&&r.membership&&(r.membership.paymentState!=='not_due'||r.membership.cardOnFile!==true)){"),
  ("Finish registration with Paystack. Only a verified card can go to final approval. No charge or hold today.",
   "Your registration is not complete until your payment card is verified at R0. No money is collected today. After approval, R59 will be collected automatically."),
  ("        showFinal(await api.finalSubmit(review.revision,services,description),true);",
   """        const staged=await api.finalSubmit(review.revision,services,description);
        if(staged.state!=='pending_review'||staged.membership?.tier!==selected)
         throw Error('Registration staging not confirmed');
        showFinal(staged,true);
        if(staged.membership.cardOnFile!==true||staged.membership.paymentState!=='not_due'){
         try{await api.startCard(selected);}
         catch{message.textContent='Registration is incomplete. Use Verify card at R0 to resume, or refresh if verification is already underway.';}
        }"""),
  ("Submission could not be confirmed. Refresh your status before trying again. No payment was requested.",
   "Registration could not be confirmed. Refresh your status before trying again. No membership fee is collected before approval.")
 ],
 SITE/'registration-public-identity.mjs': [
  ("if(f.state==='pending_review'&&f.membership?.paymentState==='card_required'){",
   "if(f.state==='pending_review'&&f.membership&&(f.membership.paymentState!=='not_due'||f.membership.cardOnFile!==true)){"),
  ("R0 today. After your bank confirms your card, refresh here to check your application. If you stopped during setup, wait 10 minutes before retrying.",
   "Registration is incomplete. Verify your payment card at R0 to finish. R59 will be collected automatically only after approval. If setup is underway, refresh before retrying."),
  ("      if(m.paymentState==='checkout'&&",
   """      if(m.cycle===0){
       add('p',m.cancelled?'Future payments cancelled.':m.paymentState==='failed'?'The automatic R59 collection failed. Contact Teyza support for assistance.':m.paymentState==='review'||m.paymentState==='checkout'?'Initial collection needs support review. Do not pay again.':'Your first R59 payment is collected automatically after approval. No payment action is required here.');
      }else if(m.paymentState==='checkout'&&""")
 ],
 PAY/'membership-worker.cjs': [
  (" return ['/transaction/initialize',{...body,channels:['card'],callback_url:'https://teyza.co.za/business-registration-public.html'}];",
   """ if(a.cycle===0)throw Error('First collection requires the verified R0 authorization');
 return ['/transaction/initialize',{...body,channels:['card'],callback_url:'https://teyza.co.za/business-registration-public.html'}];"""),
  ("Open Teyza to check your R59 activation payment.",
   "Your first R59 membership payment is collected automatically using your verified card."),
  ("Check your card and retry securely from your business dashboard.",
   "Your membership collection was unsuccessful. Check the status in Teyza or contact support before making another payment.")
 ]
}
SQL=r"""
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='40s';
SET LOCAL search_path=pg_catalog,teyza_registration,pg_temp;
-- Existing customer checkouts must be reconciled before retiring the old first-cycle path.
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM membership_attempts WHERE cycle=0 AND state IN ('queued','checkout')) THEN
  RAISE EXCEPTION 'Stop: reconcile existing initial queued or checkout attempts before applying';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION teyza_registration.member_registration_ready(who uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
 SELECT NOT EXISTS(SELECT FROM memberships m WHERE m.intake_id=who)
 OR EXISTS(SELECT FROM memberships m JOIN owner_intake o USING(intake_id)
 WHERE m.intake_id=who AND m.zero_proof IS NOT NULL AND m.zero_consent_at IS NOT NULL
 AND m.zero_verified_at IS NOT NULL AND m.zero_verified_at>=m.zero_consent_at
 AND m.authorization_box IS NOT NULL AND m.authorization_email=lower(btrim(o.verified_email))
 AND m.cancelled_at IS NULL);
$$;
REVOKE ALL ON FUNCTION teyza_registration.member_registration_ready(uuid) FROM PUBLIC;
-- Patch only the reviewed function fragments, preserving the other authorization checks.
CREATE FUNCTION pg_temp.change_r0_fn(sig regprocedure, anchor text, replacement text, hits integer DEFAULT 1)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');
BEGIN
 IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM hits+1 THEN
  RAISE EXCEPTION 'R0 flow migration stopped: unexpected function %',sig;
 END IF;
 EXECUTE replace(code,anchor,replacement);
END $$;
-- The existing pending row is a provisional payment-setup draft. It enters the
-- final approval queue only after the existing signed ADD_CARD proof is bound.
SELECT pg_temp.change_r0_fn('public_final_admin_queue(bytea,integer)',
 $a$WHERE teyza_registration.final_independent(f.intake_id,staff)$a$,
 $a$WHERE teyza_registration.final_independent(f.intake_id,staff)
 AND (f.state<>'pending_review' OR teyza_registration.member_registration_ready(f.intake_id))$a$,2);
SELECT pg_temp.change_r0_fn('public_final_admin_context(bytea,uuid,integer)',
 $a$IF NOT FOUND OR f.state<>'pending_review' OR f.revision IS DISTINCT FROM p_revision THEN$a$,
 $a$IF NOT FOUND OR f.state<>'pending_review' OR f.revision IS DISTINCT FROM p_revision
 OR NOT teyza_registration.member_registration_ready(p_intake) THEN$a$);
SELECT pg_temp.change_r0_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',
 $a$IF NOT FOUND OR f.state<>'pending_review' OR f.revision<>p_revision THEN$a$,
 $a$IF NOT FOUND OR f.state<>'pending_review' OR f.revision<>p_revision
 OR NOT teyza_registration.member_registration_ready(p_intake) THEN$a$);
SELECT pg_temp.change_r0_fn('member_summary(uuid,boolean)',
 $a$WHEN m.approved_at IS NULL AND m.authorization_box IS NULL THEN 'card_required'$a$,
 $a$WHEN m.approved_at IS NULL AND NOT teyza_registration.member_registration_ready(m.intake_id) THEN 'card_required'$a$);
SELECT pg_temp.change_r0_fn('member_summary(uuid,boolean)',
 $a$CASE WHEN owner_view AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url END$a$,
 $a$CASE WHEN owner_view AND a.cycle>0 AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url END$a$);
SELECT pg_temp.change_r0_fn('member_manage(text,text,text,text,text)',
 $a$ELSIF op='retry' THEN$a$,
 $a$ELSIF op='retry' THEN
  IF m.cycle=0 THEN RETURN jsonb_build_object('status',409); END IF;$a$);
-- Ensure the live first-payment gate still exists before installing.
DO $$
BEGIN
 IF position('m.zero_proof IS NULL' in pg_get_functiondef('membership_decision()'::regprocedure))=0
 OR position('due_at=clock_timestamp()' in pg_get_functiondef('membership_decision()'::regprocedure))=0
 OR position('x.zero_proof IS NOT NULL' in pg_get_functiondef('member_claim()'::regprocedure))=0 THEN
  RAISE EXCEPTION 'Expected membership 117 automatic collection gate not present';
 END IF;
END $$;
"""
def run(*args,data=None):
    p=subprocess.run([str(x) for x in args],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90,check=False)
    if p.returncode:
        raise RuntimeError(f'{args[0]} failed ({p.returncode}): '+p.stderr.decode(errors='replace')[-500:])
    return p.stdout
def patch(path,raw):
    text=raw.decode().replace('\r\n','\n')
    for old,new in PATCHES[path]:
        if text.count(old)!=1 or new in text:
            raise RuntimeError(f'{path.name}: installed source differs; stop without changing anything')
        text=text.replace(old,new,1)
    updated=text.encode()
    run('node','--input-type='+('module' if path.suffix=='.mjs' else 'commonjs'),'--check',data=updated)
    return updated
def database(apply=False):
    run('runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-',
        data=('BEGIN;\n'+SQL+('\nCOMMIT;' if apply else '\nROLLBACK;')).encode())
def replace_file(path,data,meta):
    fd,name=tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as out:
            os.fchown(out.fileno(),meta.st_uid,meta.st_gid)
            os.fchmod(out.fileno(),stat.S_IMODE(meta.st_mode))
            out.write(data);out.flush();os.fsync(out.fileno())
        os.replace(name,path)
    finally:
        Path(name).unlink(missing_ok=True)
def prepare():
    for unit in ('teyza-membership-card.service','teyza-membership-117.timer','teyza-public-evidence.service'):
        run('systemctl','is-active','--quiet',unit)
    plans=[]
    for path in PATCHES:
        meta=path.lstat()
        if not stat.S_ISREG(meta.st_mode) or path.is_symlink() or meta.st_mode&0o022:
            raise RuntimeError(f'Unexpected file ownership/mode: {path}')
        original=path.read_bytes()
        if path.suffix=='.mjs':
            public=run('curl','--disable','--proto','=https','-fsS','--max-time','25',
                       '-H','Cache-Control: no-cache','https://teyza.co.za/registration-release/js/'+path.name)
            if public!=original:
                raise RuntimeError('Public and local registration source differ: '+path.name)
        updated=patch(path,original)
        plans.append((path,meta,original,updated))
        print(path.name,'compatible',hashlib.sha256(original).hexdigest()[:16],flush=True)
    database()
    print('SQL preflight passed and rolled back; no charge attempted.',flush=True)
    return plans
def main():
    if os.geteuid()!=0 or sys.argv[1:] not in (['preflight'],['install']):
        raise RuntimeError('Use sudo with preflight or install')
    os.umask(0o077)
    with open('/run/teyza-membership-117.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        plans=prepare()
        if sys.argv[1]=='preflight': return
        backup=Path(tempfile.mkdtemp(prefix='teyza-r0-first-',dir='/root'))
        changed=[]
        print('Backup:',backup,flush=True)
        try:
            for path,meta,original,updated in plans:
                if path.read_bytes()!=original: raise RuntimeError('Concurrent change: '+str(path))
                (backup/path.name).write_bytes(original)
                replace_file(path,updated,meta)
                changed.append((path,meta,original))
            database(True)
        except BaseException:
            for path,meta,original in reversed(changed): replace_file(path,original,meta)
            raise
        print('Installed registration R0 first, automatic R59 after approval, first-payment dashboard checkout disabled.')
        print('No payment requested by installer. Existing timer handles authorized collections. Test with provider-approved test registration.')
if __name__=='__main__':
    try: main()
    except Exception as exc:
        print('STOPPED:',exc,flush=True)
        sys.exit(1)
