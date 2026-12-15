#!/usr/bin/env python3
"""Upgrade the installed verification desk and Local API for private photos and reviewed logos."""
import argparse,fcntl,hashlib,json,os,stat,subprocess,tempfile,time
from pathlib import Path
LOCAL=Path('/opt/teyza-local')
LOCAL_UNIT='teyza-local.service'
EDIT='tz_local.edit_picture_v1(text,text,text,text,text,text,text,bytea)'
REVIEW='teyza_registration.staff_logo_v1(bytea,text,uuid,integer)'
SERVER_HASH='d928d4ccba28fc7d2eba7bf8029a81d1b36be944fc426e3a40c9940cf543e686'
ACTIONS_HASH='315327557aef9133131216fcc6fb1857ddd927f2b9efd15463f969f72ff25f83'
ROOT=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
UNIT='teyza-staff.service'
ADMIN='https://admin.teyza.co.za'
APP='/admin/staff-business-review-110.js'
STYLE='/admin/staff-business-review-110.css'
JS='app-business-review-110.js'
CSS='app-business-review-110.css'
CSS_HASH='011a31756d38641a301868a9b61e76e7c840e27555f177de13478c14a5e0ca53'
UI_HASH='572575809bc6b0dadaa007ac1b945395df179e1dc22c3d7708d9e29971b6677c'
AUTH_HASH='6c60080da9513015aa0efe28af929781d2d505d9c489ddb1acf9889e3633b08c'
HANDLER=r"""   const picture=action==='profilePicture';
   if(picture){
    const save=data.op==='save', business=Object.hasOwn(data,'owner');
    check(!Array.isArray(data)&&['read','save','cancel','remove'].includes(data.op));
    const keys=['op',...(business?['owner']:[]),...(data.op==='read'?[]:['revision']),...(save?['media']:[])];
    check(keys.length===Object.keys(data).length&&keys.every(k=>Object.hasOwn(data,k)));
    if(business)id(data.owner);
    if(data.op!=='read')check(typeof data.revision==='string'&&data.revision.length<=110);
    if(save){
     check(typeof data.media==='string'&&data.media.length<=3000000&&/^iVBORw0KGgo/.test(data.media),'Choose a square photo and try again.');
     const header=Buffer.from(data.media.slice(0,40),'base64');
     check(header.length>=24&&header.toString('hex',0,8)==='89504e470d0a1a0a'&&header.toString('ascii',12,16)==='IHDR'&&header.readUInt32BE(16)===640&&header.readUInt32BE(20)===640,'Use the photo editor and try again.');
     if(business){
      const access=await pool.query('SELECT tz_local.owner_id($1,$2,$3,$4) shop',[v.firebaseUid,v.providerId,v.providerSubject,v.email]);
      check(access.rows[0].shop===data.owner,'Only the verified business owner can change this picture.',403);
     }
    }
   }
"""
RESULT=r"""   let result;
   if(picture){
    check(!media||media.mime==='image/jpeg'&&media.bytes.length<=1048576,'Try another picture.',422);
    const row=await db.query('SELECT tz_local.edit_picture_v1($1,$2,$3,$4,$5,$6,$7,$8) result',
     [v.firebaseUid,v.providerId,v.providerSubject,v.email,data.owner??null,data.op,data.revision??null,media?.bytes??null]);
    result=row.rows[0].result;
    if(result?.code===403)check(false,'Check your approved business and listing status.',403);
    if(result?.code===409)check(false,'This picture has changed. Refresh before trying again.',409);
    check(result&&typeof result.revision==='string','Could not save this image. Please retry.',422);
   }else result=await execute(db,v,action,data,media);
"""
GATEWAY=r"""if(input.profileReview!==undefined){
 only(input,['profileReview']);requireAdmin(id);
 const o=input.profileReview;
 if(!o||typeof o!=='object'||Array.isArray(o))throw err(400,'Invalid review');
 if(o.op==='list'){
  only(o,['op','offset']);
  if(!Number.isSafeInteger(o.offset)||o.offset<0||o.offset>1000000)throw err(400,'Invalid page');
 }else{
  only(o,['op','revision','confirmed']);
  if(!['preview','approve','decline'].includes(o.op)||typeof o.revision!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(o.revision)||o.confirmed!==(o.op!=='preview'))throw err(400,'Invalid review');
 }
 result=(await db.query('SELECT teyza_registration.staff_logo_v1($1,$2,$3,$4) AS r',[require('node:crypto').createHash('sha256').update(token).digest(),o.op,o.revision??null,o.offset??0])).rows[0]?.r;
 if(result?.code===409)throw err(409,'This submission has changed');
 if(!result||result.code)throw err(403,'Review unavailable');
}else 
"""
ADMIN_JS=r""" const photos=el('section',root,null,'br-locations');
 photos.id='business-photos';
 const hot=el('div',photos,null,'br-toolbar');
 el('h3',hot,'Business photos and logos');
 const photoStatus=el('p',photos,null,'br-status');
 photoStatus.setAttribute('role','status');
 const photoList=el('div',photos,null,'br-list');
 let photoSeq=0,photoPage=0,deciding=false;
 const photoNav=el('div',photos,null,'br-pager');
 const beforePhotos=btn(photoNav,'Previous',()=>void loadPhotos(Math.max(0,photoPage-15)));
 const afterPhotos=btn(photoNav,'Next',()=>void loadPhotos(photoPage+15));
 const reloadPhotos=btn(hot,'Refresh photos',()=>void loadPhotos(0));
 function resetPhotos(){
  photoSeq++;photoPage=0;photoList.replaceChildren();photoStatus.textContent='';
  buttons.get('photos').textContent='Photos';
 }
 async function loadPhotos(offset,summaryOnly=false,message=''){
  if(!current()||deciding)return;
  const g=generation,number=++photoSeq;
  const live=()=>current()&&generation===g&&number===photoSeq;
  const viewing=()=>live()&&root.dataset.desk==='photos';
  const request=profileReview=>api('crm/list',{profileReview});
  if(!summaryOnly){
   beforePhotos.disabled=afterPhotos.disabled=true;photoList.replaceChildren();
   photoStatus.textContent='Checking submissions…';
  }
  try{
   const data=await request({op:'list',offset});
   if(!live())return;
   if(!Array.isArray(data?.items)||!Number.isSafeInteger(data.total))throw Error();
   buttons.get('photos').textContent='Photos ('+data.total+')';
   if(summaryOnly||!viewing())return;
   if(!data.items.length&&offset)return loadPhotos(0,false,message);
   photoPage=offset;
   photoStatus.textContent=message+(data.total?data.total+' awaiting review. Open a photo to compare it with the business name.':'No business photos awaiting review.');
   beforePhotos.disabled=offset===0;afterPhotos.disabled=offset+data.items.length>=data.total;
   for(const r of data.items){
    const line=el('article',photoList,null,'br-row'),body=el('div',line,null),side=el('div',line,null,'br-side');
    el('strong',body,r.name);el('p',body,[r.area,date(r.submitted)].filter(Boolean).join(' · '));
    const preview=btn(side,'Review photo',async()=>{
     if(!viewing()||deciding)return;
     preview.disabled=true;
     try{
      const result=await request({op:'preview',revision:r.revision,confirmed:false});
      if(!viewing())return;
      const bin=Uint8Array.from(atob(result.image),c=>c.charCodeAt(0));
      const image=await createImageBitmap(new Blob([bin],{type:'image/jpeg'}));
      if(!viewing()){image.close();return;}
      const canvas=el('canvas',body,null);
      canvas.width=canvas.height=360;canvas.setAttribute('aria-label','Submitted public picture for '+r.name);
      canvas.getContext('2d').drawImage(image,0,0,360,360);image.close();preview.remove();
      const decisions=el('div',side,null,'br-side');
      for(const [op,title] of [['approve','Publish photo'],['decline','Decline photo']]){
       btn(decisions,title,async()=>{
        if(!viewing()||deciding||!confirm(title+' for '+r.name+'?'))return;
        deciding=true;reloadPhotos.disabled=true;
        let msg='';
        try{
         const done=await request({op,revision:r.revision,confirmed:true});
         if(done?.state!==op)throw Error();
         msg=op==='approve'?'Photo published. ':'Photo declined. ';
        }catch(_){msg='Could not confirm this decision. Check that this is the latest photo and another Admin is reviewing it. ';}
        finally{deciding=false;reloadPhotos.disabled=false;}
        if(viewing())void loadPhotos(offset,false,msg);
       });
      }
     }catch(_){if(viewing()){preview.disabled=false;photoStatus.textContent='Cannot open this photo. Refresh or ask another Admin to review.';}}
    });
   }
  }catch(_){if(live()){buttons.get('photos').textContent='Photos · Retry';if(viewing())photoStatus.textContent='Could not load photos. Refresh or sign in again.';}}
 }
"""
SQL=r"""-- Private photos and pending public proposals use separate tables. The public
-- listing still only reads photographs signed off by the existing reviewer.
CREATE TABLE tz_local.account_pictures(
 account_hash bytea PRIMARY KEY CHECK(octet_length(account_hash)=32),
 revision uuid NOT NULL DEFAULT gen_random_uuid(),
 jpeg bytea CHECK(octet_length(jpeg) BETWEEN 128 AND 1048576)
);
CREATE TABLE tz_local.logo_proposals(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE CASCADE,
 owner_id uuid NOT NULL, revision uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 jpeg bytea CHECK(octet_length(jpeg) BETWEEN 128 AND 1048576),
 status text NOT NULL CHECK(status IN ('pending','declined','published','removed','cancelled')),
 prior_hash text, submitted timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((status='pending')=(jpeg IS NOT NULL))
);
CREATE TABLE tz_local.logo_events(
 registration_id text NOT NULL, owner_id uuid NOT NULL, reviewer uuid, revision uuid NOT NULL,
 action text NOT NULL, recorded timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON tz_local.account_pictures,tz_local.logo_proposals,tz_local.logo_events FROM PUBLIC,teyza_local_api,teyza_staff_app;

CREATE FUNCTION tz_local.edit_picture_v1(uid text,provider text,subject text,email text,shop text,op text,expected text,pic bytea)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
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
END $fn$;
REVOKE ALL ON FUNCTION tz_local.edit_picture_v1(text,text,text,text,text,text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tz_local.edit_picture_v1(text,text,text,text,text,text,text,bytea) TO teyza_local_api;

CREATE FUNCTION teyza_registration.staff_logo_v1(token bytea,op text,request uuid,start_at integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE reviewer_id uuid; p tz_local.logo_proposals%ROWTYPE; answer jsonb; reg text; owner_key uuid;
BEGIN
 reviewer_id:=teyza_registration.active_admin(token);
 IF token IS NULL OR reviewer_id IS NULL THEN RETURN '{"code":403}'::jsonb; END IF;
 IF op='list' AND start_at BETWEEN 0 AND 1000000 THEN
  WITH waiting AS (
   SELECT p1.revision,p1.submitted,a.record#>>'{business,name}' AS name,a.record#>>'{location,area}' AS area
    FROM tz_local.logo_proposals p1 JOIN teyza_registration.applications a USING(registration_id)
    WHERE p1.status='pending' AND a.status='approved' AND p1.owner_id=a.owner_id
  ), slice AS (SELECT * FROM waiting ORDER BY submitted,revision LIMIT 15 OFFSET start_at)
  SELECT jsonb_build_object('total',(SELECT count(*) FROM waiting),'items',
   coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.submitted,s.revision),'[]'::jsonb)) INTO answer FROM slice s;
  RETURN answer;
 END IF;
 IF op IS NULL OR op NOT IN ('preview','approve','decline') OR request IS NULL THEN RETURN '{"code":400}'::jsonb; END IF;
 SELECT registration_id INTO reg FROM tz_local.logo_proposals WHERE revision=request AND status='pending';
 SELECT owner_id INTO owner_key FROM teyza_registration.applications WHERE registration_id=reg AND status='approved' FOR UPDATE;
 SELECT * INTO p FROM tz_local.logo_proposals WHERE registration_id=reg AND revision=request AND status='pending' FOR UPDATE;
 IF NOT FOUND OR owner_key IS DISTINCT FROM p.owner_id THEN RETURN '{"code":409}'::jsonb; END IF;
 IF reviewer_id=p.owner_id THEN RETURN '{"code":403}'::jsonb; END IF;
 IF op='preview' THEN RETURN jsonb_build_object('image',replace(encode(p.jpeg,'base64'),chr(10),'')); END IF;
 IF op='approve' THEN
  IF p.prior_hash IS DISTINCT FROM (SELECT sha256 FROM teyza_registration.public_business_photos WHERE registration_id=reg)
   THEN RETURN '{"code":409}'::jsonb; END IF;
  answer:=teyza_registration.admin_public_storefront(token,reg,request,p.jpeg,'Owner submitted a business logo or public shop photo. Reviewed by Admin.',true);
  IF answer->>'status' IS DISTINCT FROM '200' OR answer#>>'{result,state}' IS DISTINCT FROM 'published'
   THEN RETURN '{"code":403}'::jsonb; END IF;
 END IF;
 UPDATE tz_local.logo_proposals SET jpeg=NULL,status=CASE WHEN op='approve' THEN 'published' ELSE 'declined' END,
   revision=gen_random_uuid() WHERE revision=request;
 INSERT INTO tz_local.logo_events(registration_id,owner_id,reviewer,revision,action)
  VALUES(reg,owner_key,reviewer_id,request,op);
 RETURN jsonb_build_object('state',op);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.staff_logo_v1(bytea,text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.staff_logo_v1(bytea,text,uuid,integer) TO teyza_staff_app;
"""
def check(ok,msg):
    if not ok: raise RuntimeError(msg)
def once(s,a,b):
    check(s.count(a)==1,'Source check failed for '+a[:50])
    return s.replace(a,b,1)
def run(*args,data=None):
    p=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=50)
    check(p.returncode==0,'Check failed: '+str(args[0])+' ('+str(p.returncode)+')')
    return p.stdout
def fetch(url):
    return run('curl','--disable','--proto','=https','-fsS','--max-time','25','-H','Cache-Control: no-cache',url)
def sql(q):
    return run('runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-',data=q.encode()).decode().strip()
def read(p):
    m=p.lstat()
    check(p.resolve()==p and stat.S_ISREG(m.st_mode) and m.st_uid==0 and not m.st_mode&0o022,'Unexpected file permissions for '+p.name)
    return p.read_bytes()
def write(p,b,m):
    fd,name=tempfile.mkstemp(dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(b);f.flush()
            os.fchown(f.fileno(),m.st_uid,m.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(m.st_mode))
            os.fsync(f.fileno())
        os.replace(name,p)
    finally:
        if os.path.exists(name):os.unlink(name)
def probe():
    code=run('curl','--disable','--proto','=https','-sS','--max-time','15','-o','/dev/null','-w','%{http_code}','-H','Content-Type: application/json','--data','{"businessInbox":{"filter":"pending","offset":0}}',ADMIN+'/admin/crm/list')
    check(code in (b'401',b'403'),'Anonymous access was not denied')
def verify(files):
    for attempt in range(8):
        try:
            check(all(fetch(url)==b for url,b in files),'Served content does not match')
            probe()
            return
        except RuntimeError:
            if attempt==7:raise
            time.sleep(1)
def service(s):
    check(hashlib.sha256(s.encode()).hexdigest()==SERVER_HASH,'Unexpected Local service version')
    s=once(s,'   let media;',HANDLER+'   let media;')
    s=once(s,"check(action==='post'&&data.kind==='status'&&len<=11210000);","check(picture||(action==='post'&&data.kind==='status'&&len<=11210000));")
    start=s.index('    const owner=await pool.query(')
    end=s.index('    check(!converting',start)
    s=s[:start]+"    if(!picture){\n"+s[start:end]+"    }\n"+s[end:]
    return once(s,'   const result=await execute(db,v,action,data,media);',RESULT)
def render(js,css):
    check(hashlib.sha256(css.encode()).hexdigest()==CSS_HASH,'Admin theme changed')
    ix=js.index('// Lives inside the existing signed-in staff bundle.')
    check(hashlib.sha256(js[ix:].strip().encode()).hexdigest()==UI_HASH,'Verification desk changed')
    js=once(js,"['locations','Locations'],","['locations','Locations'],['photos','Photos'],")
    js=once(js,' let seq=0,offset=0,active=false;',ADMIN_JS+' let seq=0,offset=0,active=false;')
    js=once(js,'   active=false;seq++;offset=0;', '   resetPhotos();active=false;seq++;offset=0;')
    js=once(js,"root.dataset.desk=k;tools.open=!['applications','locations'].includes(k);",
     "root.dataset.desk=k;tools.open=!['applications','locations','photos'].includes(k);\n   if(k==='photos')void loadPhotos(0);else{photoSeq++;photoList.replaceChildren();}")
    js=once(js,"reset();active=true;choose('applications');void read(0);","reset();active=true;choose('applications');void read(0);void loadPhotos(0,true);")
    css=once(css,'#business-verification:is([data-desk=applications],[data-desk=locations]) #real-review-support-tools,',
      '#business-verification[data-desk]:not([data-desk=photos]) #business-photos,\n#business-verification:is([data-desk=applications],[data-desk=locations],[data-desk=photos]) #real-review-support-tools,')
    return js,css+'\n#business-photos canvas{display:block;width:220px;max-width:100%;height:auto;border:1px solid #d9e7e3;border-radius:14px;margin:12px 0}\n'
def gateway(s):
    for anchor in ['const id=await auth.session(token);','if(!same(await auth.session(token),id))','if(input.businessInbox!==undefined){']:
        check(s.count(anchor)>=1,'Staff authentication or inbox changed')
    return once(s,'if(input.businessInbox!==undefined){',GATEWAY+'if(input.businessInbox!==undefined){')
def healthy():
    for origin in ['http://127.0.0.1:18813','https://teyza.co.za']:
        for attempt in range(12):
            try:
                opts=['curl','--disable','--noproxy','*','-sS','--max-time','10']
                check(json.loads(run(*opts,origin+'/local/health')).get('ok') is True,'Local unavailable')
                code=run(*opts,'-o','/dev/null','-w','%{http_code}','-H','Content-Type: application/json','--data','{"action":"profilePicture","data":{"op":"read"}}',origin+'/local/v1')
                check(code==b'401','Unsigned photo access was not denied')
                break
            except (RuntimeError,ValueError):
                if attempt==11:raise
                time.sleep(1)
def main(apply):
    check(os.geteuid()==0,'Run on the Teyza VPS using sudo.')
    os.umask(0o077)
    lock=open('/run/teyza-review-desk.lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    lock2=open('/run/teyza-local-install.lock','a')
    fcntl.flock(lock2,fcntl.LOCK_EX|fcntl.LOCK_NB)
    nodes=[]
    for svc,root in [(UNIT,ROOT),(LOCAL_UNIT,LOCAL)]:
        def prop(k):return run('systemctl','show',svc,'-p',k,'--value').decode().strip()
        check(prop('WorkingDirectory')==str(root) and prop('ActiveState')=='active' and root.resolve()==root,'Unexpected service '+svc)
        pid=prop('MainPID')
        check(pid.isdigit() and int(pid)>1,'Inactive service '+svc)
        nodes.append('/proc/'+pid+'/exe')
    check(hashlib.sha256(read(ROOT/'auth.cjs')).hexdigest()==AUTH_HASH,'Staff authentication changed')
    check(hashlib.sha256(read(LOCAL/'actions.cjs')).hexdigest()==ACTIONS_HASH,'Local API changed')
    files=[LOCAL/'server.cjs',ROOT/'gateway.cjs',ROOT/JS,ROOT/CSS]
    orig=[read(p) for p in files]
    server,gw,js,css=[b.decode() for b in orig]
    def check_live(raw):
        verify([(ADMIN+APP,raw[2]),(ADMIN+STYLE,raw[3])]);healthy()
    check_live(orig)
    installed=sql("SELECT count(*) FROM pg_proc WHERE oid IN (to_regprocedure('"+EDIT+"'),to_regprocedure('"+REVIEW+"'));")
    if HANDLER in server:
        check(installed=='2' and RESULT in server and GATEWAY in gw and ADMIN_JS in js and '#business-photos canvas' in css,'Incomplete upgrade')
        print('PROFILE PICTURES ACTIVE. Already installed and served.');return
    check(installed=='0' and Path('/usr/bin/ffmpeg').is_file(),'Existing database upgrade or missing image converter')
    out=[s.encode() for s in (service(server),gateway(gw),*render(js,css))]
    for i in (0,1,2):run(nodes[1 if i==0 else 0],'--check','-',data=out[i])
    check(sql("SELECT (to_regprocedure('tz_local.owner_id(text,text,text,text)') IS NOT NULL AND to_regprocedure('teyza_registration.admin_public_storefront(bytea,text,uuid,bytea,text,boolean)') IS NOT NULL AND to_regclass('teyza_registration.public_business_photos') IS NOT NULL)::int;")=='1','Required public listing or owner checks unavailable')
    smoke="""
SELECT ph.sha256,ph.jpeg,a.owner_id FROM teyza_registration.public_business_photos ph JOIN teyza_registration.applications a USING(registration_id) LIMIT 0;
DO $$ BEGIN
 IF (teyza_registration.staff_logo_v1(NULL,'list',NULL,0)->>'code') IS DISTINCT FROM '403'
 OR has_table_privilege('teyza_staff_app','tz_local.account_pictures','SELECT')
 OR has_table_privilege('teyza_local_api','tz_local.logo_proposals','SELECT')
 OR has_function_privilege('teyza_local_api','teyza_registration.staff_logo_v1(bytea,text,uuid,integer)','EXECUTE')
 THEN RAISE EXCEPTION 'Invalid permissions'; END IF;
END $$;
SET LOCAL ROLE teyza_local_api;
SELECT (tz_local.edit_picture_v1(gen_random_uuid()::text,'','','',NULL,'read',NULL,NULL)->>'revision'='empty')::int;
"""
    begin="BEGIN;SET LOCAL lock_timeout='4s';SET LOCAL statement_timeout='10s';\n"
    check(sql(begin+SQL+smoke+'ROLLBACK;')=='1','Private account checks failed')
    print('Preflight passed. Authenticated owner and review routes ready.',flush=True)
    if not apply:return
    backup=Path(tempfile.mkdtemp(prefix='teyza-photos-',dir='/root'))
    print('Private backup:',backup,flush=True)
    stats=[p.stat() for p in files]
    for p,b in zip(files,orig):(backup/p.name).write_bytes(b)
    changed=[]
    sql(begin+SQL+'COMMIT;')
    try:
        for i in [3,2,1,0]:
            check(read(files[i])==orig[i],'Concurrent change. Check backup.')
            write(files[i],out[i],stats[i]);changed.append(i)
        run('systemctl','restart',UNIT,LOCAL_UNIT)
        check_live(out)
    except BaseException:
        for i in reversed(changed):
            check(read(files[i])==out[i],'Concurrent change during restore. Check private backup.')
            write(files[i],orig[i],stats[i])
        if changed:run('systemctl','restart',UNIT,LOCAL_UNIT)
        check_live(orig)
        # Only roll back empty, newly created tables. Never remove live picture data.
        sql(begin+"""LOCK TABLE tz_local.account_pictures,tz_local.logo_proposals,tz_local.logo_events IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS(SELECT FROM tz_local.account_pictures) OR EXISTS(SELECT FROM tz_local.logo_proposals) OR EXISTS(SELECT FROM tz_local.logo_events)
THEN RAISE EXCEPTION 'Existing pictures preserved. Inspect before retrying.';END IF;END $$;
DROP FUNCTION """+EDIT+','+REVIEW+';DROP TABLE tz_local.account_pictures,tz_local.logo_proposals,tz_local.logo_events;COMMIT;')
        print('Original files restored.');raise
    print('PROFILE PICTURES ACTIVE. Private shopper photos and seller uploads enabled. Review public submissions under Business verification > Photos.')
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['preflight','install'])
    main(parser.parse_args().action=='install')
