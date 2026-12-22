#!/usr/bin/env python3
"""Immutable, private projection of the existing approved listing gate. No database writes."""
import argparse, json, os, re, stat, subprocess, tempfile
from pathlib import Path
TYPES=('salon','barber','beauty_nails','tailoring','laundry','upholstery','car_wash','mechanic','tyre_repair','phone_repair','printing','cleaning','plumber','electrician','building','photography','catering','professional_services','tech_services','logistics','education_training','events','accommodation')
DIR=Path('/var/lib/teyza-service-providers-147')
SQL="""BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
WITH approved AS (
 SELECT a.registration_id AS id, a.record#>>'{business,name}' AS name,
 a.record#>>'{business,businessType}' AS type,
 coalesce(nullif(btrim(a.record#>>'{location,area}'),''),nullif(btrim(a.record#>>'{location,city}'),'')) AS area,
 a.record#>>'{location,province}' AS province
 FROM teyza_registration.applications a
 WHERE a.status='approved'
 AND EXISTS (SELECT 1 FROM teyza_registration.public_final_submissions f WHERE f.registration_id=a.registration_id AND f.state='approved')
 AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
 AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND EXISTS (SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp())
 AND a.record#>>'{business,category}'='retail'
 AND a.record#>>'{business,businessType}' IN ("""+','.join("'"+t+"'" for t in TYPES)+""")
 AND length(btrim(a.record#>>'{business,name}')) BETWEEN 1 AND 250
 AND a.record#>>'{business,name}' !~* '(test|dummy|mock|example|meva essentials|demonstration|sample store)'
), valid AS (
 SELECT * FROM approved WHERE id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 AND length(area) BETWEEN 1 AND 100 AND length(btrim(province)) BETWEEN 1 AND 80
 ORDER BY id LIMIT 10001
)
SELECT jsonb_build_object('schema',1,'source','canonical_approved_listing_snapshot','observedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'publicationAllowed',false,'bookable',false,
 'entries',coalesce(jsonb_agg(jsonb_build_object('businessId',id,'name',name,'businessType',type,'area',area,'province',province,'listingEligible',true) ORDER BY id),'[]'::jsonb))
 FROM valid;
ROLLBACK;"""
def run():
 if os.geteuid()!=0:raise RuntimeError('Root required')
 result=subprocess.run(['runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff'],input=SQL,text=True,capture_output=True,timeout=30)
 if result.returncode:raise RuntimeError('Approved listing read failed; inspect schema without changing permissions')
 a=json.loads(result.stdout)
 if len(a['entries'])>10000:raise RuntimeError('Projection limit exceeded')
 if len({p['businessId'] for p in a['entries']})!=len(a['entries']):raise RuntimeError('Duplicate listing identity')
 for p in a['entries']:
  if any(not isinstance(p[k],str) or re.search(r'[\x00-\x1f\x7f]',p[k]) for k in ['businessId','name','businessType','area','province']):raise RuntimeError('Invalid public field')
 return a
def main():
 os.umask(0o077)
 parser=argparse.ArgumentParser();parser.add_argument('mode',choices=['inspect','export']);args=parser.parse_args()
 a=run()
 counts={}
 for p in a['entries']:counts[p['businessType']]=counts.get(p['businessType'],0)+1
 if args.mode=='export':
  import grp
  gid=grp.getgrnam('teyza-cj-pilot').gr_gid
  st=DIR.lstat()
  if not stat.S_ISDIR(st.st_mode) or st.st_uid!=0 or st.st_gid!=gid or stat.S_IMODE(st.st_mode)!=0o750 or DIR.resolve()!=DIR:raise RuntimeError('Unsafe export directory')
  path=DIR/'approved.json'
  fd,tmp=tempfile.mkstemp(dir=DIR,prefix='.approved-')
  try:
   with os.fdopen(fd,'w') as f:json.dump(a,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
   os.chown(tmp,0,gid);os.chmod(tmp,0o640);os.replace(tmp,path)
  finally:
   if os.path.exists(tmp):os.unlink(tmp)
 print(json.dumps({'mode':args.mode,'eligibleServiceBusinesses':len(a['entries']),'byType':counts,'observedAt':a['observedAt'],'publicationAllowed':False,'bookable':False}))
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:', str(e) if isinstance(e,RuntimeError) else type(e).__name__);raise SystemExit(1)
