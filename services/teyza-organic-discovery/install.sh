#!/usr/bin/env bash
set -euo pipefail
umask 077
REF="${1:?pinned commit required}"
MODE="${2:-inspect}"
[[ "$REF" =~ ^[0-9a-f]{40}$ && "$MODE" =~ ^(inspect|install)$ ]] || exit 2
[[ $(id -u) == 0 ]] || { echo 'Run on existing VPS with sudo'; exit 2; }
SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
[[ "$SITE" == /etc/nginx/sites-available/teyza-main-domain.conf ]]
MAP=/etc/nginx/conf.d/teyza-organic-discovery.conf
DEST=/opt/teyza-organic-discovery
UNIT=/etc/systemd/system/teyza-organic-discovery.service
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-organic-discovery"
W=$(mktemp -d /tmp/teyza-organic-XXXXXX)
B=''
AGENT=''
CHANGED=0
cleanup(){
 rc=$?
 if [ "$rc" -ne 0 ] && [ "$CHANGED" -eq 1 ]; then
    systemctl disable --now teyza-organic-discovery.service >/dev/null 2>&1 || true
    cp -a "$B/site.conf" "$SITE"
    if [ -n "$AGENT" ]; then cp -a "$B/agent.conf" "$AGENT"; fi
    rm -f "$MAP" "$UNIT"
    rm -rf "$DEST"
    systemctl daemon-reload
    nginx -t && systemctl reload nginx || true
    echo "ORGANIC DISCOVERY ROLLED BACK; prior site saved in $B"
 fi
 rm -rf "$W"
}
trap cleanup EXIT
fetch(){
 curl --disable --proto '=https' -fsS --max-time 40 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
}
fetch catalogue.py 09cd7d82698e6594ad84908a5279b0852a39d966
fetch allowlist.json 4a9ac75ea9c54f3f055db01948462565883bd03b
fetch patch.py e0549dd09a1d06264432f50fd1b5767d606105ae
fetch verify.py 8332150fe5d77e407a1d357c7cf63451cf2c221a
fetch test.py fcff1d46c1e527fd9a161e0a00629283cdc02f87
(cd "$W" && python3 -E -s test.py)
nginx -t
for path in "$MAP" "$DEST" "$UNIT"; do test ! -e "$path" && test ! -L "$path"; done
[[ -z "$(ss -H -ltn 'sport = :18650')" ]]
python3 -I "$W/patch.py" inspect "$SITE"
python3 -I "$W/patch.py" write "$SITE" "$W/site.new" "$W/map.new" "$W/agent.path" "$W/agent.new"
if [ -f "$W/agent.path" ]; then AGENT=$(cat "$W/agent.path"); fi
python3 -I - "$W" <<'PY'
import sys,pathlib,json,datetime as dt
sys.path.insert(0,sys.argv[1]); import catalogue as c
p=c.load_allowlist();r=c.available(json.loads(c.FEED.read_text()),p,dt.datetime.now(dt.timezone.utc))
print('Currently eligible pinned products:',len(r),'of 50')
if len(r)!=50:raise SystemExit('STOPPED: exact current 50 unavailable; no site changes')
PY
python3 -I - "$W" <<'PYBASE'
import sys,pathlib,json
sys.path.insert(0,sys.argv[1]);import verify
b=verify.baseline()
pathlib.Path(sys.argv[1],'baseline.json').write_text(json.dumps(b))
print('Protected API and representative private-route baseline:',json.dumps(b))
PYBASE
if [ "$MODE" = inspect ]; then echo 'READ-ONLY PREFLIGHT PASSED; no files/services changed'; exit 0; fi
# Ensure the production root matches the existing deployment, not Firebase or another vhost.
grep -Eq '^[[:space:]]*root /var/www/teyza-launch-82f91ae4871a4ae38c119ae42f5e0dfa;' "$SITE"
B=$(mktemp -d /root/teyza-organic-backup-XXXXXX)
cp -a "$SITE" "$B/site.conf"
if [ -n "$AGENT" ]; then cp -a "$AGENT" "$B/agent.conf"; printf '%s\n' "$AGENT" > "$B/agent.path"; fi
CHANGED=1
install -d -o root -g root -m 0755 "$DEST"
install -o root -g root -m 0644 "$W/catalogue.py" "$W/allowlist.json" "$DEST/"
cat > "$UNIT" <<'UNIT'
[Unit]
Description=Teyza public organic product discovery (browse only)
After=network.target
[Service]
Type=simple
DynamicUser=yes
ExecStart=/usr/bin/python3 -I /opt/teyza-organic-discovery/catalogue.py
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
RestrictAddressFamilies=AF_INET AF_UNIX
IPAddressDeny=any
IPAddressAllow=localhost
CapabilityBoundingSet=
[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 "$UNIT"
systemctl daemon-reload
systemctl start teyza-organic-discovery.service
for i in {1..15}; do curl --disable -fsS --max-time 2 http://127.0.0.1:18650/products/ >/dev/null && break; sleep 1; done
curl --disable -fsS --max-time 10 http://127.0.0.1:18650/products/ >/dev/null
install -o root -g root -m 0644 "$W/map.new" "$MAP"
# Atomic replacement retaining known file attributes.
cp -a "$SITE" "$SITE.organic-new"
cat "$W/site.new" > "$SITE.organic-new"
mv -f "$SITE.organic-new" "$SITE"
if [ -n "$AGENT" ]; then
    cp -a "$AGENT" "$AGENT.organic-new"
    cat "$W/agent.new" > "$AGENT.organic-new"
    mv -f "$AGENT.organic-new" "$AGENT"
fi
nginx -t
systemctl reload nginx
# Verify the actual public routes, every pinned canonical page, and preserved restricted API.
python3 -I - "$W" <<'PY'
import sys,urllib.request,xml.etree.ElementTree as ET
sys.path.insert(0,sys.argv[1]);import catalogue as c, verify, pathlib, json
def req(path):
    q=urllib.request.Request(c.BASE+path,headers={'User-Agent':'TeyzaOrganicVerification/1.0'})
    with urllib.request.urlopen(q,timeout=15) as r:
        if r.status!=200 or r.geturl()!=c.BASE+path:raise ValueError('unexpected status/redirect: '+path)
        return r.headers,r.read(2_000_000).decode()
def index(path):
    h,b=req(path);t=','.join(h.get_all('X-Robots-Tag') or []).lower()
    if 'noindex' in t or 'index' not in t:raise ValueError('External public indexing header mismatch: '+path+' (robots='+verify.classify(t)+')')
    return b
for p in c.INFO: verify.await_indexable(p)
print('Local HTTPS public headers verified after reload.')
for p in c.INFO: verify.await_indexable(p, verify.probe, label="External")
print('External public headers verified after reload.')
for p in c.INFO: index(p)
h,b=req('/robots.txt')
robots=b
if 'Disallow: /\n' not in b or 'Sitemap: '+c.BASE+'/sitemap.xml' not in b or 'Allow: /api' in b or 'Allow: /admin' in b:raise ValueError('robots')
h,b=req('/sitemap.xml')
loc={x.text for x in ET.fromstring(b).iter('{http://www.sitemaps.org/schemas/sitemap/0.9}loc')}
pinned=c.load_allowlist()
exp={c.BASE+p for p in [*c.INFO,'/products/',*(c.path_for(i,pinned) for i in pinned)]}
if loc!=exp:raise ValueError('sitemap must contain exact 50 products and 3 public pages')
verify.verify_sitemap_robots(robots,loc)
index('/products/')
for i in pinned:
    path=c.path_for(i,pinned); b=index(path)
    if 'Item-only listed price, excluding delivery.' not in b or 'not accept orders or payment' not in b:raise ValueError('browse-only product page missing notices')
verify.regression(json.loads(pathlib.Path(sys.argv[1],'baseline.json').read_text()))
print('VERIFIED: 50 current public browse-only products, directory, sitemap, public robots and restricted API.')
PY
systemctl enable teyza-organic-discovery.service
echo "ORGANIC DISCOVERY LIVE; MERCHANT CENTER HELD; NO PAYMENT CHANGE. Rollback copy: $B/site.conf"
