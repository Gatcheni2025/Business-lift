#!/usr/bin/env python3
"""Private, read-only metadata; never updates or copies evidence documents."""
import json, os, subprocess, tempfile, stat, grp, sys
from pathlib import Path
DIR=Path('/var/lib/teyza-business-corrections-154')
SQL="""BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
WITH eligible AS (
 SELECT a.registration_id AS id, a.record#>>'{business,name}' AS name,
 coalesce(a.record#>>'{business,businessType}','') AS type,
 coalesce(a.record#>>'{business,category}','') AS category,
 coalesce(nullif(a.record#>>'{location,area}',''),a.record#>>'{location,city}','') AS area,
 coalesce(a.record#>>'{location,province}','') AS province,
 coalesce(a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text,false) AS evidence,
 coalesce(a.record#>>'{business,locationPublicationConsent}'='true',false) AS consent,
 EXISTS (SELECT 1 FROM teyza_registration.public_final_submissions f WHERE f.registration_id=a.registration_id AND f.state='approved') AS final,
 EXISTS (SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp()) AS active,
 md5(a.record::text || ':' || coalesce(a.evidence_revision::text,'')) AS fingerprint
 FROM teyza_registration.applications a
 WHERE a.status='approved' AND a.registration_id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 AND length(btrim(a.record#>>'{business,name}')) BETWEEN 1 AND 250
 AND a.record#>>'{business,name}' !~* '(test|dummy|mock|example|meva essentials|demonstration|sample store)'
 ORDER BY a.registration_id LIMIT 10001
)
SELECT jsonb_build_object('schema',1,'source','canonical_read_only','observedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'entries',coalesce(jsonb_agg(jsonb_build_object('businessId',id,'name',name,'category',category,'businessType',type,'area',area,'province',province,'evidenceCurrent',evidence,'publicationConsent',consent,'finalApproved',final,'listingActive',active,'fingerprint',md5(fingerprint || ':' || active::text || ':' || final::text)) ORDER BY id),'[]'::jsonb)) FROM eligible;
ROLLBACK;"""
def main():
 if os.geteuid()!=0 or sys.argv[1:] not in [['inspect'],['export']]:raise RuntimeError('Root and valid mode required')
 os.umask(0o077)
 p=subprocess.run(['runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff'],input=SQL,text=True,capture_output=True,timeout=30)
 if p.returncode:raise RuntimeError('Read-only projection failed')
 a=json.loads(p.stdout)
 if len(a['entries'])>10000:raise RuntimeError('Projection limit exceeded')
 if sys.argv[1]=='export':
  gid=grp.getgrnam('teyza-cj-pilot').gr_gid;st=DIR.lstat()
  if not stat.S_ISDIR(st.st_mode) or st.st_uid!=0 or st.st_gid!=gid or stat.S_IMODE(st.st_mode)!=0o750 or DIR.resolve()!=DIR:raise RuntimeError('Unsafe projection directory')
  fd,tmp=tempfile.mkstemp(dir=DIR)
  try:
   with os.fdopen(fd,'w') as f:json.dump(a,f);f.flush();os.fsync(f.fileno())
   os.chown(tmp,0,gid);os.chmod(tmp,0o640);os.replace(tmp,DIR/'approved.json')
  finally:
   if os.path.exists(tmp):os.unlink(tmp)
 print(json.dumps({'approvedRealRecords':len(a['entries']),'canonicalChanged':False}))
if __name__=='__main__':main()
