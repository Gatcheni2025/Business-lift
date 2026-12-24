#!/usr/bin/env python3
"""Prepare existing browse-only preview grants + separate estimate grants.
No production writes. Only private report, exact current DB evidence, and
operator-confirmed CJ HTTPS images. No sale or real price approval."""
import datetime as dt
import hashlib, io, json, os, pathlib, re, sqlite3, stat, sys, urllib.parse, urllib.request, warnings
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageOps
DB="/var/lib/teyza-supplier-manager/catalogue.sqlite"
GRANT="/etc/teyza-public-preview-157.json"
PUBLIC_IMAGES=pathlib.Path("/var/lib/teyza-public-catalogue-151/images")
RIGHTS="Teyza operator confirmation 2026-12-22: CJ listing and photo permission for browse-only launch"
NOW=dt.datetime.now(dt.timezone.utc)
HEX=re.compile(r'^[a-f0-9]{64}$')
IMG=re.compile(r'^[a-f0-9]{64}\.(?:jpg|jpeg|png|webp)$')
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args,**kwargs): return None
def when(s): return dt.datetime.fromisoformat(s.replace("Z","+00:00"))
def fresh(s):
 try: return dt.timedelta(0)<=NOW-when(s)<dt.timedelta(hours=24)
 except Exception:return False
def read_private(path,max_bytes=1024*1024,root=False):
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
 try:
  st=os.fstat(fd)
  if not stat.S_ISREG(st.st_mode) or st.st_mode&0o077 or st.st_size>max_bytes or (root and st.st_uid!=0):raise ValueError("Unsafe input file")
  with os.fdopen(fd,"r",encoding="utf8",closefd=False) as f:return f.read(max_bytes+1)
 finally:os.close(fd)
def hash_image(p):
 try:
  s=p.lstat()
  if not stat.S_ISREG(s.st_mode) or s.st_uid!=0 or s.st_mode&0o022 or s.st_size>8*1024*1024:return False
  return hashlib.sha256(p.read_bytes()).hexdigest()==p.stem
 except OSError:return False
def approved_jpeg(url,dest):
 u=urllib.parse.urlsplit(url);host=u.hostname or ""
 if u.scheme!="https" or not (host=="cjdropshipping.com" or host.endswith(".cjdropshipping.com")) or u.port not in (None,443) or u.username or u.password or u.query or u.fragment: raise ValueError("Unapproved image host")
 opener=urllib.request.build_opener(NoRedirect())
 with opener.open(urllib.request.Request(url,headers={"User-Agent":"Teyza-browse-estimate/160"}),timeout=20) as r:
  if r.status!=200 or r.geturl()!=url:raise ValueError("Unexpected image response")
  raw=r.read(8*1024*1024+1)
 if len(raw)>8*1024*1024:raise ValueError("Image too large")
 with Image.open(io.BytesIO(raw)) as im:
  if im.format not in ("JPEG","PNG","WEBP"):raise ValueError("Invalid image format")
  im=ImageOps.exif_transpose(im).convert("RGB")
  im.thumbnail((1200,1200));buf=io.BytesIO();im.save(buf,format="JPEG",quality=88)
 data=buf.getvalue();name=hashlib.sha256(data).hexdigest()+".jpg"
 out=dest/name
 try:
  with out.open("xb") as f:f.write(data)
 except FileExistsError:
  if out.read_bytes()!=data:raise
 return name
def main():
 if os.geteuid()!=0 or len(sys.argv)!=3:raise ValueError("Operator invocation required")
 source=pathlib.Path(sys.argv[1]);work=pathlib.Path(sys.argv[2])
 if not work.is_dir() or work.is_symlink() or work.stat().st_uid!=0 or work.stat().st_mode&0o077:raise ValueError("Private work directory required")
 records=[json.loads(line) for line in read_private(source).splitlines() if line.strip()]
 if not records or records[0].get("verifiedVariants")!=len(records)-1 or not 1<=len(records)-1<=100:raise ValueError("Report count mismatch")
 rows=records[1:]
 if len({p.get("variant") for p in rows})!=len(rows) or len({p.get("parentId") for p in rows})!=records[0].get("verifiedDistinctParents"):raise ValueError("Report identities mismatch")
 old=json.loads(read_private(GRANT,128000,True))
 if old.get("schema")!=1 or old.get("enabled") is not True or not old.get("entries"):raise ValueError("Existing approved CJ preview permission required")
 # Reuse the exact recorded operator CJ browse-only permission, never claim
 # that it additionally authorises paid resale.
 expires=min(when(e["expiresAt"]) for e in old["entries"] if e.get("listingEvidence")==RIGHTS and e.get("imageRightsEvidence")==RIGHTS)
 if expires<=NOW:raise ValueError("Existing listing/photo approval has expired")
 existing={e["key"]:e for e in old["entries"]}
 accepted=[];reasons={}
 def reject(reason):reasons[reason]=reasons.get(reason,0)+1
 c=sqlite3.connect("file:"+DB+"?mode=ro",uri=True)
 try:
  c.execute("PRAGMA query_only=ON")
  for t in rows:
   if not isinstance(t.get("variant"),str) or not isinstance(t.get("parentId"),str) or not t["parentId"] or not HEX.fullmatch(t.get("fingerprint","")) or not fresh(t.get("parentObservedAt","")):
    reject("parent_evidence_invalid");continue
   key=hashlib.sha256(("cj\0live\0"+t["variant"]).encode()).hexdigest()
   r=c.execute("SELECT fingerprint,review,data FROM products WHERE key=?",(key,)).fetchone()
   if not r or r[0]!=t["fingerprint"] or r[1] in ("hold","rejected"):
    reject("record_changed_or_held");continue
   p=json.loads(r[2]);s=p.get("shipping") or {}
   if p.get("vendorId")!=t["variant"] or p.get("sku")!=t.get("sku") or p.get("provider")!="cj" or p.get("mode")!="live" or p.get("currency")!="USD":
    reject("identity_changed");continue
   if not fresh(p.get("observedAt","")) or not fresh(s.get("quotedAt","")) or p.get("stockQuantity",0)<10 or not 1<=s.get("maximumDays",0)<=21 or s.get("postalCode")!=t.get("postcode"):
    reject("stock_freight_stale_or_ineligible");continue
   # Do not publicly imply unverified medical/electricity-saving efficacy or
   # hair composition. Keep these in the private indicative report until proof.
   if re.search(r"radiation protection|electricity saving|power saver|human hair",p["title"],re.I):
    reject("unverified_product_claim");continue
   accepted.append((key,r[0],p,t))
 finally:c.close()
 destination=work/"images";destination.mkdir(mode=0o700)
 Image.MAX_IMAGE_PIXELS=20000000
 warnings.simplefilter('error',Image.DecompressionBombWarning)
 def validate_image(row):
  key,fingerprint,p,t=row;before=existing.get(key)
  if before and before.get("fingerprint")==fingerprint and IMG.fullmatch(before.get("imageFile","")) and hash_image(PUBLIC_IMAGES/before["imageFile"]):
   return row,before["imageFile"]
  try:return row,approved_jpeg(p["imageUrl"],destination)
  except Exception:return row,None
 estimates=[]
 with ThreadPoolExecutor(max_workers=4) as pool:
  for row,name in pool.map(validate_image,accepted):
   key,fingerprint,p,t=row
   if not name:reject("image_not_confirmed");continue
   existing[key]={"key":key,"fingerprint":fingerprint,"imageFile":name,"listingEvidence":RIGHTS,"imageRightsEvidence":RIGHTS,"expiresAt":expires.isoformat()}
   estimates.append({"key":key,"fingerprint":fingerprint,"parentGroup":hashlib.sha256(("cj-parent\0"+t["parentId"]).encode()).hexdigest(),"expiresAt":expires.isoformat()})
 if not estimates or len(existing)>100:raise ValueError("No eligible previews or preview grant limit")
 (work/"preview.json").write_text(json.dumps({"schema":1,"enabled":True,"entries":list(existing.values())}))
 (work/"estimate.json").write_text(json.dumps({"schema":1,"enabled":True,"fxCents":1800,"paymentFeeBps":334,"fixedFeeCents":115,"marginBps":2500,"importPending":True,"entries":estimates}))
 print(json.dumps({"reportVariants":len(rows),"approvedBrowseEstimates":len(estimates),"distinctParents":len({r["parentGroup"] for r in estimates}),"withheld":reasons,"checkoutEnabled":False}))
if __name__=="__main__":
 try:main()
 except Exception as e:print("Estimate preparation stopped: "+str(e),file=sys.stderr);sys.exit(1)
