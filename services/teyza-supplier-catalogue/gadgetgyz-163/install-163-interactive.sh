#!/usr/bin/env bash
# Approved GadgetGyz own-store catalogue: domestic browse-only. No checkout or supplier orders.
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat
[ "$(id -u)" = 0 ] || { echo 'Run as root'; exit 1; }
REF=${1:?Pinned source commit required}
[[ "$REF" =~ ^[a-f0-9]{40}$ ]] || exit 1
CODE=/opt/teyza-gadgetgyz-163
DATA=/var/lib/teyza-gadgetgyz-163
CONFIG=/etc/teyza-gadgetgyz-163
DB=/var/lib/teyza-supplier-manager/catalogue.sqlite
SERVICE=teyza-gadgetgyz-163.service
TIMER=teyza-gadgetgyz-163.timer
SITE=$(readlink -f /etc/nginx/sites-enabled/teyza-main-domain.conf)
USER_NAME=teyza-cj-pilot
diagnose(){
 printf '%s\n' '=== GADGETGYZ SAFE INSTALL STATE (no credentials) ==='
 systemctl show "$SERVICE" -p LoadState -p ActiveState -p SubState -p Result --no-pager 2>/dev/null || true
 systemctl show "$TIMER" -p LoadState -p ActiveState -p SubState --no-pager 2>/dev/null || true
 for f in "$CODE" "$DATA" "$CONFIG" "$CONFIG/feed-url" "$DATA/private/current.csv" "$DATA/public/catalogue.json" "/etc/systemd/system/$SERVICE" "/etc/systemd/system/$TIMER"; do
  if [ -L "$f" ]; then printf '%s: symlink; stop\n' "$f";
  elif [ -e "$f" ]; then printf '%s: present\n' "$f";
  else printf '%s: absent\n' "$f"; fi
 done
 if nginx -T 2>/dev/null | grep -F 'location = /api/gadgetgyz-catalogue-v1.json' >/dev/null; then
  echo 'Public GadgetGyz nginx route: present'
 else
  echo 'Public GadgetGyz nginx route: not detected'
 fi
 echo 'No files or services changed by diagnosis.'
}
if [ "${2:-}" = diagnose ]; then diagnose; exit 0; fi
if [ "${2:-}" != "" ] && [ "${2:-}" != resume ]; then echo 'Unexpected argument'; exit 1; fi
RESUME=${2:-}
if [ ! -t 0 ]; then
 echo 'Run the installer in an interactive VPS SSH terminal without a heredoc. No files changed.'
 exit 1
fi
test "$(systemctl show teyza-supplier-manager.service -p User --value)" = "$USER_NAME"
test -f "$DB" && test ! -L "$DB"
test -f "$SITE" && [[ "$SITE" == /etc/nginx/* ]]
test "$(stat -c %u "$SITE")" = 0
for f in "/etc/systemd/system/$SERVICE" "/etc/systemd/system/$TIMER"; do
 if [ -e "$f" ] || [ -L "$f" ]; then echo 'Unit remnant detected; stop and inspect'; diagnose; exit 1; fi
done
if [ "$RESUME" = resume ]; then
 # Exact remnants from a rollback before successful import only. Unknown
 # data/config/service remnants are never deleted, moved or overwritten.
 checkdir(){ test -d "$1" && test ! -L "$1" && test "$(stat -c '%U:%G:%a' "$1")" = "$2"; }
 only(){ test "$(find "$1" -mindepth 1 -maxdepth 1 -printf '%f\n' | LC_ALL=C sort)" = "$2"; }
 checkfile(){ test -f "$1" && test ! -L "$1" && test "$(stat -c '%U:%G:%a:%h' "$1")" = root:root:644:1 && test "$(git hash-object "$1")" = "$2"; }
 checkdir "$CODE" root:root:755
 checkdir "$CODE/gadgetgyz-163" root:root:755
 checkdir "$DATA" root:root:755
 checkdir "$DATA/private" "$USER_NAME:$USER_NAME:700"
 checkdir "$DATA/public" "$USER_NAME:$USER_NAME:755"
 checkdir "$CONFIG" root:root:700
 only "$CODE" "$(printf '%s\n' catalogue.cjs gadgetgyz-163 manager.cjs)"
 only "$CODE/gadgetgyz-163" sync.cjs
 only "$DATA" "$(printf '%s\n' private public)"
 only "$DATA/private" ''
 only "$DATA/public" ''
 only "$CONFIG" ''
 checkfile "$CODE/catalogue.cjs" 0bf83bb90b9949b8b5add23fb0703d9467cda6c5
 checkfile "$CODE/manager.cjs" 9e974b792db68779955d9dd11b9b4a56f187070a
 if ! checkfile "$CODE/gadgetgyz-163/sync.cjs" 615158239cbb2471d0ff0e24db73d525fb02d55d && ! checkfile "$CODE/gadgetgyz-163/sync.cjs" 2e73d9c3f528bbab0112966f38667298d0d9e12f; then echo 'Unknown prior code; stop'; exit 1; fi
 echo 'Verified only exact empty rollback directories and known code; preserving prior backup.'
else
 for f in "$CODE" "$DATA" "$CONFIG"; do
  if [ -e "$f" ] || [ -L "$f" ]; then echo 'Existing installation detected; use explicitly verified resume only.'; diagnose; exit 1; fi
 done
fi
nginx -t
nginx -T 2>/dev/null | grep -F 'location = /api/supplier-catalogue-v1.json' >/dev/null
if nginx -T 2>/dev/null | grep -F 'location = /api/gadgetgyz-catalogue-v1.json' >/dev/null; then echo 'Existing GadgetGyz route; stop and inspect'; exit 1; fi
W=$(mktemp -d /tmp/teyza-gadgetgyz-163-XXXXXX)
P=$(mktemp -d /root/teyza-gadgetgyz-163-backup-XXXXXX)
CHANGED=0
INSTALLED=0
cleanup(){
 rc=$?
 if [ "$rc" -ne 0 ]; then
  if [ "$INSTALLED" -eq 1 ]; then
   systemctl disable --now "$TIMER" >/dev/null 2>&1 || true
   systemctl stop "$SERVICE" >/dev/null 2>&1 || true
   rm -f "/etc/systemd/system/$SERVICE" "/etc/systemd/system/$TIMER"
   systemctl daemon-reload || true
   # Preserve private imported evidence for operator review. Remove public file and revoke supplier feed credential.
   rm -f "$DATA/public/catalogue.json" "$CONFIG/feed-url"
  fi
  if [ "$CHANGED" -eq 1 ]; then
   cp -p "$P/nginx.conf" "$SITE"
   nginx -t && systemctl reload nginx || true
  fi
  echo "GADGETGYZ INSTALL STOPPED; existing CJ checkout untouched. Private backup: $P"
 fi
 rm -rf -- "$W"
}
trap cleanup EXIT
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
mkdir "$W/gadgetgyz-163"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 45 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
}
fetch catalogue.cjs 0bf83bb90b9949b8b5add23fb0703d9467cda6c5
fetch manager.cjs 9e974b792db68779955d9dd11b9b4a56f187070a
fetch gadgetgyz-163/sync.cjs 2e73d9c3f528bbab0112966f38667298d0d9e12f
fetch gadgetgyz-163/sync.test.cjs ab25a5d647556ef976a7048b8cc5a944a9c5f374
node --test "$W/gadgetgyz-163/sync.test.cjs"
printf '\nPaste the private GadgetGyz CSV feed URL from My Account and press Enter (hidden; 120-second timeout): ' >/dev/tty
if ! IFS= read -r -s -t 120 URL </dev/tty; then
 printf '\nPrivate URL not received; no installation changes made.\n' >/dev/tty
 unset URL
 exit 1
fi
printf '\n' >/dev/tty
[[ "$URL" =~ ^https://gadgetgyz\.com/dropshipper-feed/[A-Za-z0-9_-]{32}\.csv$ ]] || { unset URL; echo 'Not the private GadgetGyz CSV URL'; exit 1; }
echo 'CSV link format accepted. Installing isolated catalogue service.'
cp -p "$SITE" "$P/nginx.conf"
if [ "$RESUME" = resume ]; then cp -a "$CODE" "$P/previous-code"; fi
INSTALLED=1
install -d -o root -g root -m 0755 "$CODE" "$CODE/gadgetgyz-163" "$DATA"
install -d -o "$USER_NAME" -g "$USER_NAME" -m 0700 "$DATA/private"
install -d -o "$USER_NAME" -g "$USER_NAME" -m 0755 "$DATA/public"
install -d -o root -g root -m 0700 "$CONFIG"
printf '%s\n' "$URL" > "$CONFIG/feed-url"
chmod 0600 "$CONFIG/feed-url"
unset URL
for src in catalogue.cjs manager.cjs gadgetgyz-163/sync.cjs; do
 install -o root -g root -m 0644 "$W/$src" "$CODE/$src"
done
cat > "/etc/systemd/system/$SERVICE" <<'UNIT'
[Unit]
Description=Teyza GadgetGyz authorised domestic catalogue and browse projection
After=network-online.target teyza-supplier-manager.service
Wants=network-online.target
[Service]
Type=oneshot
User=teyza-cj-pilot
Group=teyza-cj-pilot
UMask=0077
LoadCredential=feed-url:/etc/teyza-gadgetgyz-163/feed-url
ExecStart=/usr/bin/node /opt/teyza-gadgetgyz-163/gadgetgyz-163/sync.cjs sync %d/feed-url /var/lib/teyza-gadgetgyz-163/private /var/lib/teyza-gadgetgyz-163/public/catalogue.json /var/lib/teyza-supplier-manager/catalogue.sqlite
TimeoutStartSec=200
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
NoNewPrivileges=true
ReadWritePaths=/var/lib/teyza-gadgetgyz-163 /var/lib/teyza-supplier-manager
InaccessiblePaths=-/var/lib/teyza-cj-pilot-144 -/var/lib/teyza-supplier-manager/dashboard.key
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UNIT
cat > "/etc/systemd/system/$TIMER" <<'UNIT'
[Unit]
Description=Refresh GadgetGyz complete feed every 15 minutes
[Timer]
OnBootSec=2min
OnUnitInactiveSec=15min
AccuracySec=30s
Persistent=true
Unit=teyza-gadgetgyz-163.service
[Install]
WantedBy=timers.target
UNIT
chmod 0644 "/etc/systemd/system/$SERVICE" "/etc/systemd/system/$TIMER"
systemctl daemon-reload
echo 'Starting first full catalogue import (up to 200 seconds).'
systemctl start "$SERVICE"
echo 'First full import completed. Verifying publication and scheduling.'
test -s "$DATA/public/catalogue.json"
# Under umask 077 Node 0644 becomes 0600 unless explicitly chmod after open. Only the exact projection is public.
chmod 0644 "$DATA/public/catalogue.json"
node - "$DATA/public/catalogue.json" <<'JS'
const j=require(process.argv[2]);
if(j.schema!==1||j.scope!=='gadgetgyz_domestic_browse'||j.orderable!==false||j.checkoutEnabled!==false||!j.entries.length||j.entries.some(x=>x.orderable!==false||x.source!=='gadgetgyz_domestic_browse'||'sku' in x||'unitCostCents' in x))throw Error('Unsafe public projection');
console.log(JSON.stringify({browseEligible:j.entries.length,checkoutEnabled:false,source:'GadgetGyz'}));
JS
cmp -s "$P/nginx.conf" "$SITE"
python3 -I - "$SITE" <<'PY'
import sys,stat,os,tempfile
p=sys.argv[1];original=open(p,'rb').read();anchor=b'location = /api/supplier-catalogue-v1.json {'
if original.count(anchor)!=1:raise SystemExit('Expected unique existing supplier route')
route=b'''location = /api/gadgetgyz-catalogue-v1.json {
        alias /var/lib/teyza-gadgetgyz-163/public/catalogue.json;
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header X-Content-Type-Options "nosniff" always;
        limit_except GET { deny all; }
    }
    '''
fd,tmp=tempfile.mkstemp(prefix='.gadgetgyz-163-',dir=os.path.dirname(p))
try:
 os.fchmod(fd,stat.S_IMODE(os.stat(p).st_mode))
 with os.fdopen(fd,'wb') as f:f.write(original.replace(anchor,route+anchor,1))
 os.replace(tmp,p)
finally:
 if os.path.exists(tmp):os.unlink(tmp)
PY
CHANGED=1
nginx -t
systemctl reload nginx
curl --disable --proto '=https' -fsS --max-time 35 https://teyza.co.za/api/gadgetgyz-catalogue-v1.json -o "$P/live.json"
node - "$P/live.json" "$DATA/public/catalogue.json" <<'JS'
const fs=require('fs'),a=JSON.parse(fs.readFileSync(process.argv[2])),b=JSON.parse(fs.readFileSync(process.argv[3]));
if(a.scope!=='gadgetgyz_domestic_browse'||a.checkoutEnabled!==false||a.entries.length!==b.entries.length||!a.entries.length||a.entries.some(x=>x.orderable!==false||'sku' in x||'unitCostCents' in x)||a.generatedAt!==b.generatedAt)throw Error('Public projection mismatch');
console.log(JSON.stringify({verifiedPublic:a.entries.length,validUntil:a.validUntil,checkoutEnabled:false}));
JS
systemctl enable --now "$TIMER"
systemctl is-active "$TIMER"
echo 'GADGETGYZ DOMESTIC CATALOGUE LIVE; BROWSE-ONLY; AUTOMATIC STOCK SYNC ENABLED'
echo "Private backup: $P"
