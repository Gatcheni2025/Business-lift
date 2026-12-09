#!/usr/bin/env python3
"""One-shot read-only address matching for approved Teyza businesses.
No GPS guesses, network requests, API keys, or writes. Candidates require
Admin confirmation using the existing audited verified-map publication action.
"""
import argparse
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import unicodedata
from urllib.parse import urlencode

SQL = """
SELECT coalesce(json_agg(json_build_object(
 'name', a.record#>>'{business,name}',
 'address', a.record#>>'{location,address}',
 'area', a.record#>>'{location,area}',
 'city', a.record#>>'{location,city}',
 'province', a.record#>>'{location,province}'
) ORDER BY a.registration_id),'[]'::json)::text
FROM teyza_registration.applications a
WHERE a.status='approved'
 AND teyza_registration.commerce_listing_active(a.registration_id)
 AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND (coalesce(a.record#>>'{location,mapPublicationPending}','false')='true'
 OR jsonb_typeof(a.record#>'{location,latitude}') IS DISTINCT FROM 'number'
 OR jsonb_typeof(a.record#>'{location,longitude}') IS DISTINCT FROM 'number')
"""
SUFFIXES = {"dr":"drive","rd":"road","st":"street","cres":"crescent","cr":"crescent",
            "ave":"avenue","av":"avenue","blvd":"boulevard","ln":"lane","pl":"place","ct":"court"}
def words(s):
    raw=unicodedata.normalize("NFKD",s or "").casefold()
    raw="".join(c for c in raw if not unicodedata.combining(c))
    return tuple(SUFFIXES.get(w,w) for w in re.findall(r"[^\W_]+",raw))
def contains(seq,part):
    return bool(part) and any(seq[i:i+len(part)]==part for i in range(len(seq)-len(part)+1))
def street(s):
    # Require a leading street number, not a suburb or a street midpoint.
    first=(s or "").split(",")[0].strip()
    seq=words(first)
    if len(seq)<3 or not re.fullmatch(r"[0-9]+[a-z]?",seq[0]):return ()
    return seq
def directory_connection(path):
    path=Path(path).resolve(strict=True)
    if not path.is_file():raise ValueError("Not a directory snapshot")
    db=sqlite3.connect(path.as_uri()+"?mode=ro",uri=True)
    try:
        db.execute("PRAGMA query_only=ON")
        meta=dict(db.execute("SELECT key,value FROM metadata"))
        if meta.get("schema_version")!="2" or meta.get("provider")!="overture_maps" or meta.get("country")!="ZA" or meta.get("scope")!="national":
            raise ValueError("Not a Teyza national directory snapshot")
        db.execute("SELECT address FROM place_text LIMIT 1").fetchone()
        return db
    except Exception:
        db.close()
        raise
def candidates(db, business):
    target=street(business.get("address"))
    area=words(business.get("area"));city=words(business.get("city"))
    if not target or not (area or city):return []
    # Parameterized FTS with literal street-name words. Suffix variants are
    # handled after lookup; exact street number + name are required below.
    terms=[target[0],*target[1:-1]]
    if len(terms)>12:return []
    query=" AND ".join('address:"'+w+'"' for w in terms)
    rows=db.execute("""SELECT p.name,p.address,p.area,p.province,p.latitude,p.longitude
      FROM place_text JOIN places p ON p.rowid=place_text.rowid
      WHERE place_text MATCH ? LIMIT 501""",(query,)).fetchall()
    # Excessively broad matches are not trusted as complete.
    if len(rows)>500:return []
    result=[];seen=set()
    for name,address,locality,province,lat,lon in rows:
        actual=words(address)
        if actual[:len(target)]!=target:continue
        # Compare complete normalized locality tokens, never a province-only
        # match. The saved province may need correction by a human.
        context=words(locality)+actual[len(target):]
        if not (contains(context,area) or contains(context,city)):continue
        if not isinstance(lat,(int,float)) or not isinstance(lon,(int,float)) or not math.isfinite(lat) or not math.isfinite(lon) or not(-35<=lat<=-22 and 16<=lon<=34):continue
        key=(round(lat,6),round(lon,6))
        if key in seen:continue
        seen.add(key)
        result.append(dict(name=name,address=address,area=locality,province=province,
          latitude=lat,longitude=lon,provinceConflict=bool(business.get("province") and province and words(business["province"])!=words(province)),
          map="https://www.openstreetmap.org/#map=19/"+str(lat)+"/"+str(lon)))
    return result
def saved_address(b):
    fields=[];seen=set()
    for field in ("address","area","city"):
        value=(b.get(field) or "").strip(" ,")
        key=words(value)
        if key and key not in seen:
            fields.append(value);seen.add(key)
    return ", ".join(fields+["South Africa"])
def inspect(db, rows):
    for b in rows:
        print("\nBUSINESS:",b.get("name"))
        print("SAVED ADDRESS:",saved_address(b))
        found=candidates(db,b) if db is not None else []
        if found:
            print("EXACT STREET/LOCALITY CANDIDATES:",len(found))
            for c in found[:10]:
                print("  ",c["name"],"|",c["address"],"|",c["area"],"|",c["province"])
                print("  ",c["map"])
                if c["provinceConflict"]:print("   WARNING: saved province differs; independently confirm.")
            print("ADMIN REVIEW REQUIRED: confirm actual premises before publishing; directory coordinates are suggestions.")
        else:
            print("NO CONFIRMED DIRECTORY MATCH; DO NOT GUESS THE PIN.")
        print("MANUAL MAP SEARCH:", "https://www.openstreetmap.org/search?"+urlencode({"query":saved_address(b)}))
    print("\nREAD-ONLY ADDRESS LOOKUP COMPLETE. NO COORDINATES, PAYMENTS OR PROFILES MODIFIED.")
def locate():
    # Only approved local directory snapshot filenames; never read arbitrary
    # application/evidence SQLite files. Deduplicate symlink targets.
    paths=set()
    for root in ("/opt","/srv","/var/lib"):
        if not Path(root).is_dir():continue
        for folder,dirs,files in os.walk(root,followlinks=False):
            dirs[:]=[x for x in dirs if x not in ("node_modules",".git","postgresql","private","backups") and not x.startswith("teyza-") or x.startswith("teyza-") and "backup" not in x]
            for name in ("open-directory.sqlite","sa.sqlite"):
                if name in files:
                    try:paths.add((Path(folder)/name).resolve(strict=True))
                    except OSError:pass
    good=[]
    for path in sorted(paths):
        try:
            db=directory_connection(path);db.close();good.append(path)
        except (sqlite3.Error,ValueError,OSError):pass
    return good
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory",type=Path,help="Explicit installed national SQLite snapshot")
    args=parser.parse_args()
    paths=[args.directory] if args.directory else locate()
    db=None
    if len(paths)==1:
        db=directory_connection(paths[0]);print("LOCAL NATIONAL DIRECTORY: VERIFIED")
    else:
        print("LOCAL DIRECTORY NOT UNIQUELY IDENTIFIED; manual saved-address map links only.")
        for path in paths:print("  Candidate snapshot:",path)
    try:
        cmd=["runuser","-u","postgres","--","psql","-X","-A","-t","-q","-v","ON_ERROR_STOP=1","-d","teyza_staff"]
        payload="BEGIN READ ONLY;\n"+SQL+";\nROLLBACK;\n"
        rows=json.loads(subprocess.run(cmd,input=payload,text=True,capture_output=True,check=True,timeout=30).stdout.strip())
        inspect(db,rows)
    finally:
        if db is not None:db.close()
if __name__=="__main__":main()
