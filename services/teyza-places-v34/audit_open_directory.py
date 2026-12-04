#!/usr/bin/env python3
"""Read-only, aggregate directory audit. No provider requests, Firebase writes or contact sends."""
import argparse, collections, difflib, json, math, pathlib, re, sqlite3, unicodedata
from build_open_directory import normalize_phone, phone, email, website, category, PROVINCES, SA
from urllib.parse import urlsplit
P=tuple(PROVINCES.values())
COMMUNITIES=[("KwaZulu-Natal","KwaMashu"),("KwaZulu-Natal","Umlazi"),("Gauteng","Soweto"),("Eastern Cape","Mdantsane"),("Western Cape","Khayelitsha"),("Free State","Botshabelo"),("Limpopo","Seshego"),("Mpumalanga","KaNyamazane"),("North West","Ikageng"),("Northern Cape","Galeshewe")]
FIELDS=("phone","email","website")
def norm(s):
    return re.sub(r"[\W_]+","",unicodedata.normalize("NFKD",str(s or "")).casefold(),flags=re.UNICODE)
def province(value):
    return PROVINCES.get(str(value or "").upper(),next((p for p in P if norm(p)==norm(value)),""))
def meters(a,b):
    lat,lon,la,lo=map(math.radians,[a["latitude"],a["longitude"],b["latitude"],b["longitude"]])
    x=math.sin((la-lat)/2)**2+math.cos(lat)*math.cos(la)*math.sin((lo-lon)/2)**2
    return 12742000*math.asin(math.sqrt(max(0,min(1,x))))
def urlkey(v):
    try:
        u=urlsplit(v)
        return (u.hostname.removeprefix("www.")+u.path.rstrip("/")).lower() if u.hostname and u.scheme in ("http","https") else ""
    except ValueError: return ""
def assess(a,b):
    """Candidates are review recommendations only, never automatic merges."""
    if a["province"] and b["province"] and a["province"]!=b["province"]: return None
    d=meters(a,b)
    if d>=75: return None
    na,nb=norm(a["name"]),norm(b["name"])
    similarity=difflib.SequenceMatcher(None,na,nb,autojunk=False).ratio() if na and nb else 0
    pa,pb=normalize_phone(a["phone"]),normalize_phone(b["phone"])
    wa,wb=urlkey(a["website"]),urlkey(b["website"])
    same_phone=bool(pa and pa==pb)
    same_website=bool(wa and wa==wb)
    # Shared switchboards and franchise sites are weak alone. Require name
    # evidence in every candidate, even with co-located shops and shared contacts.
    if not (len(na)>=5 and len(nb)>=5 and (similarity>=.94 or (similarity>=.8 and (same_phone or same_website)))):
        return None
    return {"distance_m":round(d,1),"name_similarity":round(similarity,3),
            "phone_match":same_phone,"website_match":same_website,
            "category_conflict":a["category"]!=b["category"],
            "conflicting_fields":[k for k in FIELDS if a[k] and b[k] and (normalize_phone(a[k])!=normalize_phone(b[k]) if k=="phone" else urlkey(a[k])!=urlkey(b[k]) if k=="website" else a[k].casefold()!=b[k].casefold())]}
def open_snapshot(path):
    db=sqlite3.connect(path.resolve().as_uri()+"?mode=ro",uri=True);db.row_factory=sqlite3.Row
    db.execute("PRAGMA query_only=ON")
    meta=dict(db.execute("SELECT key,value FROM metadata"))
    count=db.execute("SELECT count(*) FROM places").fetchone()[0]
    if meta.get("provider")!="overture_maps" or meta.get("country")!="ZA" or meta.get("schema_version")!="2" or int(meta.get("rows","0"))!=count or count<1:
        db.close();raise ValueError("Use a complete rebuilt schema-2 Overture snapshot")
    return db,meta
def counts(rows):
    return dict(rows=int(rows["n"] or 0),phone=int(rows["phone"] or 0),email=int(rows["email"] or 0),website=int(rows["website"] or 0))
AGG="count(*) AS n,sum(phone<>'') AS phone,sum(email<>'') AS email,sum(website<>'') AS website"
def coverage(db,meta):
    by_province=[]
    for p in (*P,""):
        c=counts(db.execute(f"SELECT {AGG} FROM places WHERE province=?",(p,)).fetchone())
        c["province"]=p or "Unknown / not supplied"
        c["categories"]={k:n for k,n in db.execute("SELECT category,count(*) FROM places WHERE province=? GROUP BY category",(p,))}
        c["phone_pct"]=round(100*c["phone"]/c["rows"],2) if c["rows"] else None
        c["email_pct"]=round(100*c["email"]/c["rows"],2) if c["rows"] else None
        c["website_pct"]=round(100*c["website"]/c["rows"],2) if c["rows"] else None
        by_province.append(c)
    names=collections.Counter()
    for r in db.execute("SELECT province,area,"+AGG+" FROM places GROUP BY province,area"):
        for k,v in counts(r).items(): names[(r["province"],norm(r["area"]),k)]+=v
    localities=[dict(province=p,community=t,**{k:names[(p,norm(t),k)] for k in ("rows",*FIELDS)}) for p,t in COMMUNITIES]
    return dict(scope=meta["scope"],release=meta["release"],bounds=json.loads(meta["bounds"]),total=counts(db.execute("SELECT "+AGG+" FROM places").fetchone()),provinces=by_province,locality_labels=localities,
                limitations=["Province and locality counts are based on supplied address tags, not verified geographic boundaries.","Zero labelled records means no matching address labels in this snapshot, not absence of businesses.","Pilot extracts do not measure national coverage. Untagged records were excluded by the importer."])
def fsq_rows(file):
    # The approved company account exports the official OS Places Parquet locally.
    # No embedded token, network call or third-party API lookup in this audit.
    import duckdb
    con=duckdb.connect()
    try:
        query=con.execute("""SELECT fsq_place_id,name,latitude,longitude,address,locality,region,
           country,date_closed,tel,email,website,fsq_category_labels,unresolved_flags
           FROM read_parquet(?) WHERE upper(country)='ZA'""",[str(file.resolve())])
        cols=[c[0] for c in query.description]
        while batch:=query.fetchmany(2000):
            for row in batch: yield dict(zip(cols,row))
    finally: con.close()
def label_tokens(labels):
    return [re.sub(r"[^a-z0-9]+","_",x.strip().lower()).strip("_") for s in (labels or []) if isinstance(s,str) for x in s.split(">")]
def fsq_assessment(db,meta,rows):
    summary=collections.defaultdict(collections.Counter)
    seen=set(); claimed=collections.defaultdict(list)
    bounds=json.loads(meta["bounds"])
    for r in rows:
        s=summary[province(r.get("region")) or "Unknown / not supplied"];s["source_rows"]+=1
        pid=r.get("fsq_place_id")
        if not isinstance(pid,str) or not pid or pid in seen:
            s["missing_or_duplicate_source_id"]+=1;continue
        seen.add(pid)
        if str(r.get("country","")).upper()!="ZA" or r.get("date_closed") or r.get("unresolved_flags"):
            s["closed_flagged_or_non_za"]+=1;continue
        try: lat,lon=float(r["latitude"]),float(r["longitude"])
        except (TypeError,ValueError,KeyError): s["missing_coordinates"]+=1;continue
        if not(math.isfinite(lat) and math.isfinite(lon) and bounds[1]<=lat<=bounds[3] and bounds[0]<=lon<=bounds[2]):
            s["outside_snapshot"]+=1;continue
        name=str(r.get("name") or "").strip()
        kind,_=category(name,{"primary":"","hierarchy":label_tokens(r.get("fsq_category_labels"))},"")
        if not name or not kind: s["unclassified"]+=1;continue
        row=dict(name=name,province=province(r.get("region")),latitude=lat,longitude=lon,category=kind,phone=normalize_phone(r.get("tel")),email=email([r.get("email")]),website=website([r.get("website")]))
        s["eligible"]+=1
        for k in FIELDS: s["with_"+k]+=bool(row[k])
        dy=.001;dx=.0015
        possible=[]
        for candidate in db.execute("""SELECT p.* FROM place_bounds b JOIN places p ON p.rowid=b.rowid
          WHERE b.max_lat>=? AND b.min_lat<=? AND b.max_lon>=? AND b.min_lon<=?""",(lat-dy,lat+dy,lon-dx,lon+dx)):
            e=assess(row,candidate)
            if e: possible.append((candidate,e))
        if not possible:
            s["no_match_found"]+=1;continue
        if len(possible)!=1:
            s["ambiguous_review"]+=1;continue
        candidate,e=possible[0]
        if e["category_conflict"] or e["conflicting_fields"]:
            s["conflicting_review"]+=1;continue
        s["possible_match"]+=1
        claimed[candidate["id"]].append((s,row,dict(candidate)))
    # Count enrichment at most once per existing Overture record. Multiple FSQ
    # candidates for one record are ambiguous, not evidence of extra contacts.
    for entries in claimed.values():
        if len(entries)!=1:
            for s,_,_ in entries: s["possible_match"]-=1;s["ambiguous_review"]+=1
            continue
        s,r,existing=entries[0]
        for k in FIELDS:
            if not existing[k] and r[k]: s["potential_additional_"+k]+=1
    return {"provinces":[dict(province=p,**s) for p,s in sorted(summary.items())],
            "notice":"No match found is not a confirmed unique business. Category mappings and all identity matches require review. Additional contact counts are potential enrichment, not permission. No rows are merged or published."}
def main():
    p=argparse.ArgumentParser();p.add_argument("snapshot",type=pathlib.Path);p.add_argument("--fsq-parquet",type=pathlib.Path,help="Local, authorised Foursquare OS Places export");a=p.parse_args()
    db,meta=open_snapshot(a.snapshot)
    try:
        report=coverage(db,meta)
        if a.fsq_parquet: report["foursquare_preview"]=fsq_assessment(db,meta,fsq_rows(a.fsq_parquet))
        print(json.dumps(report,ensure_ascii=False,indent=2))
    finally: db.close()
if __name__=="__main__": main()
