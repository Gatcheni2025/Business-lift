#!/usr/bin/env python3
"""Route legacy invitations through the same Teyza app-store fallback as /i/.
The OS can open installed apps before HTTP. No database or app-service changes.
"""
import argparse
import fcntl
import hashlib
import os
from pathlib import Path
import re
import runpy
import stat
import subprocess
import tempfile
import time
from types import SimpleNamespace

SOURCE = ("https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"
          "21b369779548daeb9d1d38c947fe5300e41c9800/tools/vps-deployment/install-smart-referral-links.py")
DIGEST = "7c86394466e4a47a36e8e8d1d8cec19f599f46d8d5a9f4028e03e13670b82c54"
ANDROID = "e7aa9602193078e8279614f0bdb361830696a0ac1821e22077ecf8e692c199b7"
APPLE_ID = "AC775BUGG5.za.co.teyza.shopper"
ORIGINAL = b"""location = /referral.html {
        limit_except GET { deny all; }
        alias /opt/teyza-referrals/site/referral.html;
        default_type text/html;
        add_header Referrer-Policy no-referrer always;
        add_header X-Content-Type-Options nosniff always;
        add_header Cache-Control no-store always;
        access_log off;
    }"""
# The trailing ? removes the original arguments before the internal rewrite.
TEMPLATE = br"""location = /NAME.html {
        access_log off;
        add_header Cache-Control "no-store" always;
        add_header Referrer-Policy "no-referrer" always;
        if ($request_method !~ "^(GET|HEAD)$") { return 405; }
        if ($args = "") { rewrite ^ /i/? last; }
        if ($args !~ "^code=[a-f0-9]{32}$") { return 400; }
        rewrite ^ /i/$arg_code? last;
    }"""
LEGACY = b"\n    ".join(TEMPLATE.replace(b"NAME", name) for name in (b"referral", b"referrals"))


def require(ok, detail):
    if not ok:
        raise RuntimeError(detail)


def load_helpers(path):
    require(hashlib.sha256(path.read_bytes()).hexdigest() == DIGEST, "Helper checksum mismatch")
    return SimpleNamespace(**runpy.run_path(str(path)))


def candidate(raw, helper):
    old = helper.ROUTE
    updated = old.replace(b"return 302 /download.html;",
                          b"return 302 " + helper.PLAY.encode() + b"$teyza_smart_referrer;")
    updated = updated.replace(b'add_header Vary "User-Agent" always;',
                              b'add_header Vary "User-Agent" always;\n        add_header Referrer-Policy "no-referrer" always;')
    require(updated != old and b"/download.html" not in updated, "Unknown short-link fallback")
    locations = re.findall(rb"""(?m)^\s*location\s+(?:[=^~*]+\s+)?["']?/(referrals?\.html|i/)(?=["'\s{])""", raw)
    if raw.count(updated) == raw.count(LEGACY) == 1:
        require(sorted(locations) == [b"i/", b"referral.html", b"referrals.html"], "Duplicate invitation locations")
        return raw
    require(raw.count(old) == raw.count(ORIGINAL) == 1 and
            sorted(locations) == [b"i/", b"referral.html"], "Unexpected invitation routes. No change made.")
    return raw.replace(old, updated, 1).replace(ORIGINAL, LEGACY, 1)


def associations(h):
    android = h.existing_json(h.DAL)
    apple = h.existing_json(h.AASA)
    require(h.android_matches(android, h.android_association([ANDROID])), "Signed Android APK association missing")
    require(h.apple_matches(apple, h.apple_association(APPLE_ID)) and any(
        isinstance(entry, dict) and entry.get("appID") == APPLE_ID and
        {"/i/*", "/referral.html", "/referrals.html"}.issubset(entry.get("paths", []))
        for entry in apple["applinks"]["details"]), "Apple invitation paths missing")
    return android, apple


def check_links(h, probe):
    code = "0a1b2c3d4e5f6789" * 2
    personal = h.PLAY + "&referrer=teyza_invite%3D" + code
    for path, keyed in [("/i/", "/i/" + code),
                        ("/referral.html", "/referral.html?code=" + code),
                        ("/referrals.html", "/referrals.html?code=" + code)]:
        for agent in ("Android", "Mozilla/5.0 (Linux; Android 13; wv) WhatsApp/2",
                      "iPhone", "iPad", "Macintosh", "Windows NT 10.0"):
            apple = agent in ("iPhone", "iPad", "Macintosh")
            for url, expected in [(path, h.PLAY), (keyed, personal)]:
                status, target, _ = probe(url, agent)
                require((status, target) == (302, h.APPLE if apple else expected),
                        f"Unexpected destination for {path} on {agent}, HTTP {status}")
        require(probe(keyed, "Android", "POST")[0] == 405, "POST must be blocked on " + path)
        if path != "/i/":
            for query in ("?code=bad", "?code=" + code + "&code=" + code,
                          "?code=" + code + "&url=https://example.invalid", "?url=https://example.invalid"):
                require(probe(path + query, "Android")[:2] == (400, ""), "Unexpected query accepted on " + path)


def apply(h, install):
    site = h.trusted(h.SITE)
    raw = site.read_bytes()
    mode = stat.S_IMODE(site.stat().st_mode)
    before = h.run(["nginx", "-T"])
    require(before.count(raw) == 1, "Active site could not be verified")
    new = candidate(raw, h)
    health = h.health()
    assets = associations(h)
    h.verify_routes()
    print("Invitation preflight passed. Referral service and associations verified.", flush=True)
    if not install:
        return
    changed = False
    try:
        if new != raw:
            backup = Path(tempfile.mkdtemp(prefix="teyza-invitation-backup-", dir="/root")) / "nginx.conf"
            backup.write_bytes(raw)
            print("Private backup:", backup, flush=True)
            require(site.read_bytes() == raw and h.run(["nginx", "-T"]) == before, "Concurrent site change")
            h.atomic(site, new, mode)
            changed = True
            h.run(["nginx", "-t"])
            require(h.run(["nginx", "-T"]) == before.replace(raw, new, 1), "Unexpected nginx changes")
            h.run(["systemctl", "reload", "nginx"])
            time.sleep(2)
        h.verify_routes()
        check_links(h, h.probe)
        require(associations(h) == assets, "App association changed")
        require(h.health() == health, "Referral health changed")
    except BaseException:
        if changed:
            require(site.read_bytes() == new, "Concurrent change. Inspect private backup.")
            h.atomic(site, raw, mode)
            h.run(["nginx", "-t"])
            h.run(["systemctl", "reload", "nginx"])
            print("Previous invitation routes restored.", flush=True)
        raise
    print("ALL THREE INVITATION ROUTES VERIFIED. Android referrer preserved. Apple store fallback verified.")
    print("App opening and sign-in attribution still need a device test.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("preflight", "install"), nargs="?", default="preflight")
    args = parser.parse_args()
    require(os.geteuid() == 0, "Run on the Ubuntu VPS as root")
    os.umask(0o077)
    os.chdir("/")
    with open("/run/lock/teyza-referrals-install.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(dir="/root") as directory:
            path = Path(directory) / "smart.py"
            subprocess.run(["curl", "--disable", "--proto", "=https", "--max-time", "45", "--max-filesize",
                            "100000", "-fsS", SOURCE, "-o", str(path)], check=True, timeout=50)
            apply(load_helpers(path), args.mode == "install")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("STOPPED:", exc)
        raise SystemExit(1)
