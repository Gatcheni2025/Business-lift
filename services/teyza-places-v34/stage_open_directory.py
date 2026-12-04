#!/usr/bin/env python3
"""Local candidate package inspection, not a cloud deployment or a public dataset export."""
import argparse, collections, hashlib, json, pathlib, sqlite3, subprocess, zipfile, os
from audit_open_directory import open_snapshot
HERE=pathlib.Path(__file__).resolve().parent
ROOT=HERE.parent.parent
FILES=("index.js","open-directory.js","package.json")
EXPECTED_RELEASE="2026-11-18.0"
def sha256(path):
    h=hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(1024*1024),b""): h.update(chunk)
    return h.hexdigest()
def inventory(db):
    sources=collections.Counter()
    # Only source dataset names and aggregate counts leave this inspection.
    # Never print contact details, source record IDs or raw source metadata.
    for (raw,) in db.execute("SELECT source_records FROM places"):
        records=json.loads(raw)
        if not isinstance(records,list) or not records: raise ValueError("Missing source provenance")
        names=set()
        for s in records:
            if not isinstance(s,dict) or not isinstance(s.get("dataset"),str) or not s["dataset"].strip():
                raise ValueError("Missing source dataset identifier")
            name=s["dataset"].strip()
            if len(name)>120 or "google" in name.casefold() or any(ord(c)<32 for c in name):
                raise ValueError("Unexpected source identifier; review provenance offline")
            names.add(name)
        sources.update(names)
    return dict(sorted(sources.items()))
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot",type=pathlib.Path)
    parser.add_argument("--output",type=pathlib.Path,required=True,help="Fresh local staging folder; no network or cloud writes")
    args=parser.parse_args()
    snapshot=args.snapshot.resolve(strict=True)
    output=args.output.resolve()
    if snapshot.suffix.lower()!=".sqlite" or any(pathlib.Path(str(snapshot)+x).exists() for x in ("-wal","-shm","-journal")):
        raise ValueError("Use a closed, checkpointed SQLite snapshot with no journal sidecars")
    if output.exists(): raise FileExistsError("Choose a new staging directory; never overwrite")
    # Explicitly keep this large business dataset outside any git staging process.
    commit=subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip()
    if subprocess.check_output(["git","status","--porcelain","--untracked-files=no"],cwd=ROOT,text=True).strip():
        raise ValueError("Tracked source modifications present")
    db,meta=open_snapshot(snapshot)
    try:
        if meta["scope"]!="national" or meta["release"]!=EXPECTED_RELEASE or json.loads(meta["bounds"])!=[16,-35,34,-22]:
            raise ValueError("Exact national Overture snapshot required")
        if db.execute("PRAGMA quick_check").fetchone()[0]!="ok": raise ValueError("SQLite quick_check failed")
        count=db.execute("SELECT count(*) FROM place_bounds").fetchone()[0]
        if count!=int(meta["rows"]): raise ValueError("Spatial index row count mismatch")
        missing=db.execute("SELECT count(*) FROM places p LEFT JOIN place_bounds b ON p.rowid=b.rowid WHERE b.rowid IS NULL").fetchone()[0]
        if missing: raise ValueError("Missing spatial index rows")
        counts={p:n for p,n in db.execute("SELECT province,count(*) FROM places GROUP BY province")}
        sources=inventory(db)
    finally: db.close()
    initial_hash=sha256(snapshot)
    output.mkdir(parents=True)
    archive=output/"LOCAL-CANDIDATE-NOT-FOR-DEPLOYMENT.zip"
    with zipfile.ZipFile(archive,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for name in FILES: z.write(HERE/name,name)
        z.write(snapshot,"data/open-directory.sqlite")
        z.writestr("NOT-FOR-DEPLOYMENT.txt","Local candidate inspection only. Full source attribution, license texts, Foursquare NOTICE, runtime lockfile, Google cost controls, existing function configuration and Admin/mobile acceptance remain required. Do not deploy or upload this archive to GitHub.")
    with zipfile.ZipFile(archive) as z:
        expected={*FILES,"data/open-directory.sqlite","NOT-FOR-DEPLOYMENT.txt"}
        if len(z.namelist())!=len(expected) or set(z.namelist())!=expected or z.testzip() is not None: raise ValueError("Candidate archive verification failed")
        h=hashlib.sha256()
        with z.open("data/open-directory.sqlite") as f:
            for chunk in iter(lambda:f.read(1024*1024),b""): h.update(chunk)
        if h.hexdigest()!=initial_hash or sha256(snapshot)!=initial_hash: raise ValueError("Snapshot changed or archive content differs")
    report=dict(status="LOCAL_DIRECTORY_PACKAGE_VERIFIED",deployable=False,commit=commit,release=meta["release"],
        rows=int(meta["rows"]),database_bytes=snapshot.stat().st_size,database_sha256=initial_hash,
        candidate_archive_bytes=archive.stat().st_size,candidate_archive_sha256=sha256(archive),
        source_files=list(FILES),sources_by_listing=sources,unlabelled_province=counts.get("",0),
        pending=["Review source licenses and publish attribution and NOTICE","Pin and verify runtime dependencies","Verify both Google Places quota configurations and remaining address paths","Restore linked billing account","Compare live function and preserve configuration, then stage production candidate","Full Admin/mobile and production acceptance"],
        google_places_requests=0,production_writes=0)
    (output/"candidate-manifest.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(report,indent=2))
if __name__=="__main__": main()
