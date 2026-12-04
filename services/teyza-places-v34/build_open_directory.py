#!/usr/bin/env python3
"""Build a local South African Overture Places SQLite snapshot. No Google credentials.
Pinned source: November 18, 2026, Overture Places schema v2.
A country-tagged extract is deliberately conservative; untagged records are counted,
not silently assigned to South Africa. This is not a merchant verification service.
"""
import argparse, collections, datetime, hashlib, json, math, os, pathlib, re, sqlite3, sys
RELEASE = "2026-11-18.0"
SOURCE = f"s3://overturemaps-us-west-2/release/{RELEASE}/theme=places/type=place/*"
SA = (16.0, -35.0, 34.0, -22.0)
SCHEMA = pathlib.Path(__file__).with_name("open-directory-schema.sql")
CHAIN = re.compile(r"\b(checkers|spar|superspar|kwikspar|shoprite|pick\s*n\s*pay|pnp|woolworths|food\s*lovers|makro|game|boxer|ok\s*foods)\b", re.I)
LOCAL = re.compile(r"\b(spaza|tuck\s*shop|mini\s*market|superette|general\s*dealer|corner\s*shop|kiosk|neighbourhood\s*shop)\b", re.I)
WHOLESALE = re.compile(r"wholesal|cash\s*(?:&|and|n)\s*carry|bulk\s*(?:food|grocer|suppl)|food\s*distribut|trading\s*depot", re.I)
PROVINCES = dict(zip(["ZA-EC","ZA-FS","ZA-GP","ZA-KZN","ZA-LP","ZA-MP","ZA-NC","ZA-NW","ZA-WC"],["Eastern Cape","Free State","Gauteng","KwaZulu-Natal","Limpopo","Mpumalanga","Northern Cape","North West","Western Cape"]))
def clean(v, n):
    return " ".join(v.split())[:n] if isinstance(v, str) else ""
def j(v):
    return json.dumps(v,ensure_ascii=False,separators=(",",":"))
def as_list(v):
    return v if isinstance(v,list) else []
def normalize_phone(value):
    if not isinstance(value,str): return ""
    s=re.sub(r"[\s().-]","",value)
    if re.fullmatch(r"0[1-9][0-9]{8}",s): s="+27"+s[1:]
    elif re.fullmatch(r"27[1-9][0-9]{8}",s): s="+"+s
    elif re.fullmatch(r"0027[1-9][0-9]{8}",s): s="+"+s[2:]
    return s if re.fullmatch(r"\+27[1-9][0-9]{8}",s) else ""
def phone(v):
    return next((n for value in as_list(v) if (n:=normalize_phone(value))),"")
def email(v):
    for value in as_list(v):
        if isinstance(value,str) and len(value)<=254 and re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+",value): return value
    return ""
def website(v):
    from urllib.parse import urlsplit
    for value in as_list(v):
        if not isinstance(value,str) or len(value)>500: continue
        try:
            u=urlsplit(value)
            if u.scheme in ("https","http") and u.hostname and not u.username and not u.password and u.port in (None,80,443):
                return value
        except ValueError: pass
    return ""
def category(name,tax,basic):
    primary=clean(tax.get("primary"),100)
    # v2 hierarchy and basic category are the main classification evidence.
    # Alternate taxonomy labels may represent secondary activities; never use
    # them alone to turn a fuel station, mall or restaurant into a spaza.
    tokens={primary,clean(basic,100),*(clean(x,100) for x in as_list(tax.get("hierarchy")))}
    if WHOLESALE.search(name) or any("wholesal" in t or t=="warehouse_store" for t in tokens):
        return "wholesale",["wholesaler"]
    if not CHAIN.search(name) and (LOCAL.search(name) or tokens & {"convenience_store","kiosk","corner_store","small_grocery_store"}):
        return "spaza",["convenience_store"]
    mapping={
        "salon":"beauty_salon","hair_salon":"hair_care","beauty_salon":"beauty_salon","barber_shop":"barber_shop",
        "restaurant":"restaurant","fast_food_restaurant":"fast_food_restaurant","bakery":"bakery","coffee_shop":"coffee_shop",
        "furniture_store":"furniture_store","hardware_store":"hardware_store","plumber":"plumber","electrician":"electrician",
        "clothing_store":"clothing_store","supermarket":"supermarket","grocery_store":"grocery_store","shopping_mall":"shopping_mall",
        "car_wash":"car_wash","auto_repair":"car_repair","laundry":"laundry","dry_cleaner":"dry_cleaner",
    }
    types=sorted({mapping[t] for t in tokens if t in mapping})
    if types or tokens & {"shopping","food_and_drink","services_and_business","lifestyle_services","retail","personal_care"}:
        return "variety",types or [primary or clean(basic,100) or "local_business"]
    return None,[]
def row(p,bounds,stats):
    stats["source_rows"]+=1
    pid=clean(p.get("id"),300)
    names=p.get("names") or {};name=clean(names.get("primary"),120) if isinstance(names,dict) else ""
    coords=p.get("coordinates")
    if not pid or not name or not isinstance(coords,(list,tuple)) or len(coords)!=2:
        stats["missing_name_or_coordinates"]+=1;return
    try: lon,lat=map(float,coords)
    except (ValueError,TypeError): stats["missing_name_or_coordinates"]+=1;return
    if not (math.isfinite(lat) and math.isfinite(lon) and bounds[0]<=lon<=bounds[2] and bounds[1]<=lat<=bounds[3]):
        stats["outside_bounds"]+=1;return
    addresses=[a for a in as_list(p.get("addresses")) if isinstance(a,dict)]
    countries={str(a.get("country") or "").upper() for a in addresses}-{""}
    if countries!={"ZA"}:
        stats["not_confirmed_za"]+=1;return
    a=next((a for a in addresses if a.get("country")=="ZA" and clean(a.get("freeform"),250)),None) or next(a for a in addresses if str(a.get("country","")).upper()=="ZA")
    status=clean(p.get("operating_status"),40)
    if status in ("permanently_closed","temporarily_closed") or p.get("confidence")==0:
        stats["closed_or_zero_confidence"]+=1;return
    tax=p.get("taxonomy") or {}
    kind,types=category(name,tax if isinstance(tax,dict) else {},p.get("basic_category"))
    if not kind: stats["not_business_category"]+=1;return
    # Source records and attribution remain separate from legacy Google data.
    sources=as_list(p.get("sources"))
    if not sources or any(not isinstance(s,dict) or "google" in str(s.get("dataset","")).lower() for s in sources):
        stats["unreviewed_source"]+=1;return
    address=clean(a.get("freeform"),250);area=clean(a.get("locality"),130)
    province=PROVINCES.get(str(a.get("region","")).upper(),"")
    confidence=p.get("confidence")
    if not isinstance(confidence,(int,float)) or not math.isfinite(confidence) or not 0<=confidence<=1: confidence=None
    return ("ovt_"+hashlib.sha256(pid.encode()).hexdigest(),pid,name,address,area,province,lat,lon,kind,j(types),phone(p.get("phones")),email(p.get("emails")),website(p.get("websites")),j(sources),confidence,status)
def remote(bounds):
    import duckdb
    db=duckdb.connect()
    try:
        db.execute("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
        result=db.execute(f"""SELECT id,CAST(names AS JSON),basic_category,CAST(taxonomy AS JSON),
             confidence,operating_status,CAST(addresses AS JSON),CAST(phones AS JSON),
             CAST(emails AS JSON),CAST(websites AS JSON),CAST(sources AS JSON),
             ST_X(geometry),ST_Y(geometry)
             FROM read_parquet('{SOURCE}',hive_partitioning=1)
             WHERE bbox.xmin BETWEEN ? AND ? AND bbox.ymin BETWEEN ? AND ?""",
             [bounds[0],bounds[2],bounds[1],bounds[3]])
        def decode(v): return json.loads(v) if v is not None else None
        while batch:=result.fetchmany(2000):
            for r in batch:
                yield dict(id=r[0],names=decode(r[1]),basic_category=r[2],taxonomy=decode(r[3]),confidence=r[4],operating_status=r[5],addresses=decode(r[6]),phones=decode(r[7]),emails=decode(r[8]),websites=decode(r[9]),sources=decode(r[10]),coordinates=[r[11],r[12]])
    finally: db.close()
def local(path):
    # For synthetic fixtures or separately reviewed Overture GeoJSON. Never accept legacy Google exports.
    with open(path,encoding="utf-8") as f: obj=json.load(f)
    if obj.get("type")!="FeatureCollection": raise ValueError("GeoJSON FeatureCollection required")
    for feature in obj["features"]:
        if feature.get("geometry",{}).get("type")!="Point": continue
        yield dict(feature.get("properties",{}),id=feature.get("id") or feature.get("properties",{}).get("id"),coordinates=feature["geometry"]["coordinates"])
def main():
    ap=argparse.ArgumentParser()
    scope=ap.add_mutually_exclusive_group(required=True)
    scope.add_argument("--bbox",help="west,south,east,north for a pilot")
    scope.add_argument("--national",action="store_true",help="explicit national bounding-box extraction")
    ap.add_argument("--output",required=True,type=pathlib.Path)
    ap.add_argument("--input",type=pathlib.Path,help="offline Overture GeoJSON preview; not approved for production")
    args=ap.parse_args()
    bounds=SA if args.national else tuple(map(float,args.bbox.split(",")))
    if len(bounds)!=4 or not all(map(math.isfinite,bounds)) or not(SA[0]<=bounds[0]<bounds[2]<=SA[2] and SA[1]<=bounds[1]<bounds[3]<=SA[3]): raise ValueError("Invalid South African bounding box")
    out=args.output.resolve();out.parent.mkdir(parents=True,exist_ok=True)
    tmp=out.with_suffix(out.suffix+".partial")
    if out.exists() or tmp.exists(): raise FileExistsError("Choose a new output path; existing directory is never replaced")
    stats=collections.Counter();counts=collections.Counter();db=sqlite3.connect(tmp)
    try:
        db.executescript(SCHEMA.read_text(encoding="utf-8"))
        for p in local(args.input) if args.input else remote(bounds):
            values=row(p,bounds,stats)
            if not values: continue
            cur=db.execute("""INSERT OR IGNORE INTO places(id,source_id,name,address,area,province,latitude,longitude,category,types,phone,email,website,source_records,confidence,operating_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",values)
            if not cur.rowcount: stats["duplicate_id"]+=1;continue
            stats["accepted"]+=1
            counts[(values[5] or "Province not supplied",values[8])]+=1
            for key,value in [("with_address",values[3]),("with_phone",values[10]),("with_email",values[11]),("with_website",values[12])]:
                if value: stats[key]+=1
        if not stats["accepted"]: raise ValueError("No eligible directory rows; do not deploy an empty directory")
        meta=dict(schema_version="2",provider="overture_maps",country="ZA",scope="pilot" if args.input or not args.national else "national",release="local-preview" if args.input else RELEASE,bounds=j(bounds),rows=str(stats["accepted"]),source_url="local-reviewed-preview" if args.input else SOURCE,generated_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),license_url="https://docs.overturemaps.org/attribution/")
        db.executemany("INSERT INTO metadata VALUES(?,?)",meta.items());db.commit()
        db.execute("INSERT INTO place_text(place_text) VALUES('integrity-check')");db.commit()
        if db.execute("PRAGMA integrity_check").fetchone()[0]!="ok": raise ValueError("SQLite integrity check failed")
        db.execute("VACUUM");db.close();os.replace(tmp,out)
    except BaseException:
        db.close();tmp.unlink(missing_ok=True);raise
    print(j(dict(database=str(out),scope=meta["scope"],release=meta["release"],counts=dict(stats),province_category_counts=[dict(province=p,category=k,rows=v) for (p,k),v in sorted(counts.items())],bytes=out.stat().st_size,notice="Coverage and contacts require independent review; not verified merchants.")))
if __name__=="__main__": main()
