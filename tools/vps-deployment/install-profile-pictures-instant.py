#!/usr/bin/env python3
"""Transactional upgrade for approved owners to publish pictures without review.

Install only on a VPS with the existing profile pictures upgrade. Old clients
must upgrade to build 113; their legacy save requests will not queue a review.
"""
import argparse
import fcntl
import os
import subprocess

SQL = r"""-- Upgrade existing profile pictures, without changing business approval or listing eligibility.
DO $check$
DECLARE source text;
BEGIN
 SELECT p.prosrc INTO source FROM pg_catalog.pg_proc p
 WHERE p.oid=to_regprocedure('tz_local.edit_picture_v1(text,text,text,text,text,text,text,bytea)')
   AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres';
 IF source IS DISTINCT FROM $old$
DECLARE k bytea; rev uuid; own uuid; current_pic bytea; candidate bytea; state text;
 pub_hash text; ver text; permitted boolean;
BEGIN
 IF uid IS NULL OR length(uid) NOT BETWEEN 1 AND 256 OR op IS NULL OR op NOT IN ('read','save','remove','cancel')
  OR (op='save')<>(pic IS NOT NULL) OR (pic IS NOT NULL AND
  (octet_length(pic) NOT BETWEEN 128 AND 1048576 OR substring(pic,1,3)<>decode('ffd8ff','hex')
    OR substring(pic,octet_length(pic)-1,2)<>decode('ffd9','hex')))
 THEN RETURN '{"code":400}'::jsonb; END IF;
 IF shop IS NULL THEN
  IF op='cancel' THEN RETURN '{"code":400}'::jsonb; END IF;
  k:=sha256(convert_to('account-photo:'||uid,'UTF8'));
  IF op<>'read' THEN PERFORM pg_advisory_xact_lock(hashtextextended(encode(k,'hex'),47)); END IF;
  SELECT p.revision,p.jpeg INTO rev,current_pic FROM tz_local.account_pictures p WHERE p.account_hash=k;
  IF op<>'read' THEN
   IF expected IS DISTINCT FROM coalesce(rev::text,'empty') THEN RETURN '{"code":409}'::jsonb; END IF;
   INSERT INTO tz_local.account_pictures(account_hash,jpeg) VALUES(k,pic)
    ON CONFLICT(account_hash) DO UPDATE SET jpeg=excluded.jpeg,revision=excluded.revision
    RETURNING revision,jpeg INTO rev,current_pic;
  END IF;
  ver:=coalesce(rev::text,'empty');
 ELSE
  IF tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop THEN RETURN '{"code":403}'::jsonb; END IF;
  SELECT a.owner_id,a.record#>>'{business,locationPublicationConsent}'='true' INTO own,permitted
   FROM teyza_registration.applications a WHERE a.registration_id=shop AND a.status='approved' FOR UPDATE;
  IF own IS NULL OR tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop
     OR (op='save' AND permitted IS NOT TRUE) THEN RETURN '{"code":403}'::jsonb; END IF;
  SELECT ph.jpeg,ph.sha256 INTO current_pic,pub_hash FROM teyza_registration.public_business_photos ph
    WHERE ph.registration_id=shop AND ph.owner_id=own;
  SELECT p.revision,p.jpeg,p.status INTO rev,candidate,state FROM tz_local.logo_proposals p
    WHERE p.registration_id=shop AND p.owner_id=own;
  ver:=coalesce(rev::text,'empty')||':'||coalesce(pub_hash,'');
  IF op<>'read' THEN
   IF expected IS DISTINCT FROM ver OR (op='cancel' AND candidate IS NULL) THEN RETURN '{"code":409}'::jsonb; END IF;
   IF op='remove' THEN
    DELETE FROM teyza_registration.public_business_photos WHERE registration_id=shop AND owner_id=own;
    current_pic:=NULL;pub_hash:=NULL;
   END IF;
   state:=CASE op WHEN 'save' THEN 'pending' WHEN 'cancel' THEN 'cancelled' ELSE 'removed' END;
   INSERT INTO tz_local.logo_proposals(registration_id,owner_id,jpeg,status,prior_hash)
    VALUES(shop,own,pic,state,pub_hash)
    ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,revision=excluded.revision,
      jpeg=excluded.jpeg,status=excluded.status,submitted=excluded.submitted,prior_hash=excluded.prior_hash
    RETURNING revision,jpeg INTO rev,candidate;
   INSERT INTO tz_local.logo_events(registration_id,owner_id,revision,action) VALUES(shop,own,rev,state);
   ver:=rev::text||':'||coalesce(pub_hash,'');
  END IF;
 END IF;
 RETURN jsonb_build_object('revision',ver,'photo',replace(encode(current_pic,'base64'),chr(10),''),
  'pending',replace(encode(candidate,'base64'),chr(10),''),'declined',coalesce(state='declined',false));
END $old$ AND source IS DISTINCT FROM $new$
DECLARE k bytea; rev uuid; own uuid; current_pic bytea; candidate bytea; state text;
 pub_hash text; ver text; permitted boolean; instant boolean:=false; published_ref uuid;
BEGIN
 IF uid IS NULL OR length(uid) NOT BETWEEN 1 AND 256 OR op IS NULL OR op NOT IN ('read','save','remove','cancel')
  OR (op='save')<>(pic IS NOT NULL) OR (pic IS NOT NULL AND
  (octet_length(pic) NOT BETWEEN 128 AND 1048576 OR substring(pic,1,3)<>decode('ffd8ff','hex')
    OR substring(pic,octet_length(pic)-1,2)<>decode('ffd9','hex')))
 THEN RETURN '{"code":400}'::jsonb; END IF;
 IF shop IS NULL THEN
  IF op='cancel' THEN RETURN '{"code":400}'::jsonb; END IF;
  k:=sha256(convert_to('account-photo:'||uid,'UTF8'));
  IF op<>'read' THEN PERFORM pg_advisory_xact_lock(hashtextextended(encode(k,'hex'),47)); END IF;
  SELECT p.revision,p.jpeg INTO rev,current_pic FROM tz_local.account_pictures p WHERE p.account_hash=k;
  IF op<>'read' THEN
   IF expected IS DISTINCT FROM coalesce(rev::text,'empty') THEN RETURN '{"code":409}'::jsonb; END IF;
   INSERT INTO tz_local.account_pictures(account_hash,jpeg) VALUES(k,pic)
    ON CONFLICT(account_hash) DO UPDATE SET jpeg=excluded.jpeg,revision=excluded.revision
    RETURNING revision,jpeg INTO rev,current_pic;
  END IF;
  ver:=coalesce(rev::text,'empty');
 ELSE
  IF tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop THEN RETURN '{"code":403}'::jsonb; END IF;
  SELECT a.owner_id,a.record#>>'{business,locationPublicationConsent}'='true' INTO own,permitted
   FROM teyza_registration.applications a WHERE a.registration_id=shop AND a.status='approved' FOR UPDATE;
  IF own IS NULL OR tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop
     OR (op='save' AND permitted IS NOT TRUE) THEN RETURN '{"code":403}'::jsonb; END IF;
  instant:=permitted IS TRUE AND teyza_registration.commerce_listing_active(shop) IS TRUE;
  IF op='save' AND NOT instant THEN RETURN '{"code":403}'::jsonb; END IF;
  SELECT ph.jpeg,ph.sha256 INTO current_pic,pub_hash FROM teyza_registration.public_business_photos ph
    WHERE ph.registration_id=shop AND ph.owner_id=own;
  SELECT p.revision,p.jpeg,p.status INTO rev,candidate,state FROM tz_local.logo_proposals p
    WHERE p.registration_id=shop AND p.owner_id=own;
  ver:=coalesce(rev::text,'empty')||':'||coalesce(pub_hash,'');
  IF op<>'read' THEN
   -- Only a client that explicitly requests a live update may publish. Old
   -- clients expected a pending review, so reject those saves rather than queue.
   IF expected IS DISTINCT FROM (CASE WHEN op='save' THEN 'live:'||ver ELSE ver END)
      OR (op='cancel' AND candidate IS NULL) THEN RETURN '{"code":409}'::jsonb; END IF;
   IF op='remove' THEN
    DELETE FROM teyza_registration.public_business_photos WHERE registration_id=shop AND owner_id=own;
    current_pic:=NULL;pub_hash:=NULL;
   END IF;
   IF op='save' THEN
    -- The owner and approved application were checked under an application lock.
    -- Store an owner-authorized audit event; reviewer_id is the legacy FK name.
    published_ref:=gen_random_uuid();
    pub_hash:=encode(sha256(pic),'hex');
    INSERT INTO teyza_registration.public_business_photo_audit
      (review_reference,registration_id,owner_id,reviewer_id,action,sha256,note,actor_kind)
      VALUES(published_ref,shop,own,own,'publish',pub_hash,'Verified owner published their public business picture.','owner');
    INSERT INTO teyza_registration.public_business_photos
      (registration_id,owner_id,review_reference,sha256,jpeg)
      VALUES(shop,own,published_ref,pub_hash,pic)
      ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,
       review_reference=excluded.review_reference,sha256=excluded.sha256,
       jpeg=excluded.jpeg,published_at=clock_timestamp();
    current_pic:=pic;
   END IF;
   state:=CASE op WHEN 'save' THEN 'published' WHEN 'cancel' THEN 'cancelled' ELSE 'removed' END;
   INSERT INTO tz_local.logo_proposals(registration_id,owner_id,jpeg,status,prior_hash)
    VALUES(shop,own,NULL,state,pub_hash)
    ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,revision=excluded.revision,
      jpeg=excluded.jpeg,status=excluded.status,submitted=excluded.submitted,prior_hash=excluded.prior_hash
    RETURNING revision,jpeg INTO rev,candidate;
   INSERT INTO tz_local.logo_events(registration_id,owner_id,revision,action) VALUES(shop,own,rev,state);
   ver:=rev::text||':'||coalesce(pub_hash,'');
  END IF;
 END IF;
 RETURN jsonb_build_object('revision',ver,'photo',replace(encode(current_pic,'base64'),chr(10),''),
  'pending',replace(encode(candidate,'base64'),chr(10),''),'declined',coalesce(state='declined',false),'instant',instant);
END $new$ THEN
  RAISE EXCEPTION 'Unexpected installed profile-picture function; no migration applied';
 END IF;
END $check$;
ALTER TABLE teyza_registration.public_business_photo_audit
 ADD COLUMN IF NOT EXISTS actor_kind text NOT NULL DEFAULT 'admin'
 CHECK(actor_kind IN ('admin','owner'));
CREATE OR REPLACE FUNCTION tz_local.edit_picture_v1(uid text,provider text,subject text,email text,shop text,op text,expected text,pic bytea)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE k bytea; rev uuid; own uuid; current_pic bytea; candidate bytea; state text;
 pub_hash text; ver text; permitted boolean; instant boolean:=false; published_ref uuid;
BEGIN
 IF uid IS NULL OR length(uid) NOT BETWEEN 1 AND 256 OR op IS NULL OR op NOT IN ('read','save','remove','cancel')
  OR (op='save')<>(pic IS NOT NULL) OR (pic IS NOT NULL AND
  (octet_length(pic) NOT BETWEEN 128 AND 1048576 OR substring(pic,1,3)<>decode('ffd8ff','hex')
    OR substring(pic,octet_length(pic)-1,2)<>decode('ffd9','hex')))
 THEN RETURN '{"code":400}'::jsonb; END IF;
 IF shop IS NULL THEN
  IF op='cancel' THEN RETURN '{"code":400}'::jsonb; END IF;
  k:=sha256(convert_to('account-photo:'||uid,'UTF8'));
  IF op<>'read' THEN PERFORM pg_advisory_xact_lock(hashtextextended(encode(k,'hex'),47)); END IF;
  SELECT p.revision,p.jpeg INTO rev,current_pic FROM tz_local.account_pictures p WHERE p.account_hash=k;
  IF op<>'read' THEN
   IF expected IS DISTINCT FROM coalesce(rev::text,'empty') THEN RETURN '{"code":409}'::jsonb; END IF;
   INSERT INTO tz_local.account_pictures(account_hash,jpeg) VALUES(k,pic)
    ON CONFLICT(account_hash) DO UPDATE SET jpeg=excluded.jpeg,revision=excluded.revision
    RETURNING revision,jpeg INTO rev,current_pic;
  END IF;
  ver:=coalesce(rev::text,'empty');
 ELSE
  IF tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop THEN RETURN '{"code":403}'::jsonb; END IF;
  SELECT a.owner_id,a.record#>>'{business,locationPublicationConsent}'='true' INTO own,permitted
   FROM teyza_registration.applications a WHERE a.registration_id=shop AND a.status='approved' FOR UPDATE;
  IF own IS NULL OR tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop
     OR (op='save' AND permitted IS NOT TRUE) THEN RETURN '{"code":403}'::jsonb; END IF;
  instant:=permitted IS TRUE AND teyza_registration.commerce_listing_active(shop) IS TRUE;
  IF op='save' AND NOT instant THEN RETURN '{"code":403}'::jsonb; END IF;
  SELECT ph.jpeg,ph.sha256 INTO current_pic,pub_hash FROM teyza_registration.public_business_photos ph
    WHERE ph.registration_id=shop AND ph.owner_id=own;
  SELECT p.revision,p.jpeg,p.status INTO rev,candidate,state FROM tz_local.logo_proposals p
    WHERE p.registration_id=shop AND p.owner_id=own;
  ver:=coalesce(rev::text,'empty')||':'||coalesce(pub_hash,'');
  IF op<>'read' THEN
   -- Only a client that explicitly requests a live update may publish. Old
   -- clients expected a pending review, so reject those saves rather than queue.
   IF expected IS DISTINCT FROM (CASE WHEN op='save' THEN 'live:'||ver ELSE ver END)
      OR (op='cancel' AND candidate IS NULL) THEN RETURN '{"code":409}'::jsonb; END IF;
   IF op='remove' THEN
    DELETE FROM teyza_registration.public_business_photos WHERE registration_id=shop AND owner_id=own;
    current_pic:=NULL;pub_hash:=NULL;
   END IF;
   IF op='save' THEN
    -- The owner and approved application were checked under an application lock.
    -- Store an owner-authorized audit event; reviewer_id is the legacy FK name.
    published_ref:=gen_random_uuid();
    pub_hash:=encode(sha256(pic),'hex');
    INSERT INTO teyza_registration.public_business_photo_audit
      (review_reference,registration_id,owner_id,reviewer_id,action,sha256,note,actor_kind)
      VALUES(published_ref,shop,own,own,'publish',pub_hash,'Verified owner published their public business picture.','owner');
    INSERT INTO teyza_registration.public_business_photos
      (registration_id,owner_id,review_reference,sha256,jpeg)
      VALUES(shop,own,published_ref,pub_hash,pic)
      ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,
       review_reference=excluded.review_reference,sha256=excluded.sha256,
       jpeg=excluded.jpeg,published_at=clock_timestamp();
    current_pic:=pic;
   END IF;
   state:=CASE op WHEN 'save' THEN 'published' WHEN 'cancel' THEN 'cancelled' ELSE 'removed' END;
   INSERT INTO tz_local.logo_proposals(registration_id,owner_id,jpeg,status,prior_hash)
    VALUES(shop,own,NULL,state,pub_hash)
    ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,revision=excluded.revision,
      jpeg=excluded.jpeg,status=excluded.status,submitted=excluded.submitted,prior_hash=excluded.prior_hash
    RETURNING revision,jpeg INTO rev,candidate;
   INSERT INTO tz_local.logo_events(registration_id,owner_id,revision,action) VALUES(shop,own,rev,state);
   ver:=rev::text||':'||coalesce(pub_hash,'');
  END IF;
 END IF;
 RETURN jsonb_build_object('revision',ver,'photo',replace(encode(current_pic,'base64'),chr(10),''),
  'pending',replace(encode(candidate,'base64'),chr(10),''),'declined',coalesce(state='declined',false),'instant',instant);
END $fn$;
REVOKE ALL ON FUNCTION tz_local.edit_picture_v1(text,text,text,text,text,text,text,bytea) FROM PUBLIC,teyza_staff_app;
GRANT EXECUTE ON FUNCTION tz_local.edit_picture_v1(text,text,text,text,text,text,text,bytea) TO teyza_local_api;
DO $verify$
BEGIN
 IF has_table_privilege('teyza_local_api','teyza_registration.public_business_photos','INSERT')
 OR has_table_privilege('teyza_local_api','teyza_registration.public_business_photo_audit','INSERT')
 OR has_function_privilege('teyza_staff_app','tz_local.edit_picture_v1(text,text,text,text,text,text,text,bytea)','EXECUTE')
 THEN RAISE EXCEPTION 'Invalid profile-picture permissions'; END IF;
END $verify$;
"""

def execute(sql):
    result = subprocess.run(
        ['runuser', '-u', 'postgres', '--', 'psql', '-X', '-qAt', '-w',
         '-v', 'ON_ERROR_STOP=1', '-d', 'teyza_staff', '-f', '-'],
        input=sql, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        timeout=60,
    )
    if result.returncode:
        raise RuntimeError('Database migration failed; transaction not committed. '
                           + result.stderr.strip())
    return result.stdout.strip()

def transaction(end):
    return ("BEGIN; SET LOCAL lock_timeout='4s'; SET LOCAL statement_timeout='15s';\n"
            + SQL + "\n" + end + ";\n")

def main(apply):
    if os.geteuid() != 0:
        raise RuntimeError('Run on the Teyza VPS using sudo.')
    os.umask(0o077)
    with open('/run/teyza-review-desk.lock', 'a') as lock, \\
         open('/run/teyza-local-install.lock', 'a') as lock2:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        fcntl.flock(lock2, fcntl.LOCK_EX | fcntl.LOCK_NB)
        execute(transaction('ROLLBACK'))
        print('PREFLIGHT PASSED: instant picture migration and permissions checked.', flush=True)
        if apply:
            execute(transaction('COMMIT'))
            print('INSTANT BUSINESS PICTURES ACTIVE. Approved eligible owners can save directly.')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['preflight', 'install'])
    main(parser.parse_args().action == 'install')
