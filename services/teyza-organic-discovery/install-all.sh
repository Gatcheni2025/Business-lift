#!/bin/bash
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && $1 =~ ^[a-f0-9]{40}$ && ${2:-} =~ ^(install|verify|rollback)$ ]] || exit 2
exec 9>/run/teyza-organic-expand.lock
flock -n 9
D=/opt/teyza-organic-expand
OLD=/opt/teyza-organic-discovery
S=teyza-organic-discovery.service
T=teyza-organic-project
U=/etc/systemd/system
DROP=$U/$S.d/90-expanded.conf
OUT=/var/lib/teyza-organic-public
W=$(mktemp -d /root/teyza-organic-expand-XXXXXX)
echo "Update record $W"
BASE=https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$1/services/teyza-organic-discovery
cat > "$W/override" <<EOF
[Service]
ExecStart=
ExecStart=/usr/bin/python3 -I $D/expand.py
EOF
undo(){
 if [[ -e $DROP ]];then cmp "$W/override" "$DROP" || return 1; rm -f "$DROP";fi
 systemctl disable --now "$T.timer" || true
 systemctl stop "$T.service" || true
 for path in "$U/$T.timer" "$U/$T.service" "$D" "$OUT";do if [[ -e $path ]];then mv "$path" "$W/";fi;done
 systemctl daemon-reload
 systemctl restart "$S"
 echo 'Restored original catalogue'
}
if [[ $2 == rollback ]];then cmp "$W/override" "$DROP";undo;exit;fi
check(){
 systemctl is-active --quiet "$S"
 systemctl is-active --quiet "$T.timer"
 python3 -I "$D/verify_public.py"
}
if [[ -f $DROP ]];then cmp "$W/override" "$DROP";check;exit;fi
[[ $2 == install ]]
for path in "$U/$T.timer" "$U/$T.service" "$D" "$OUT" "$DROP";do [[ ! -e $path && ! -L $path ]] || exit 1;done
systemctl is-active --quiet "$S"
[[ $(systemctl show "$S" -p ExecStart --value) == *"$OLD/catalogue.py"* ]]
[[ $(git hash-object "$OLD/allowlist.json") == 4a9ac75ea9c54f3f055db01948462565883bd03b ]]
for n in expand.py project.py checks.py verify_public.py catalogue.py;do
 curl --disable --proto '=https' -fsS --retry 2 --max-time 60 "$BASE/$n" -o "$W/$n"
done
(cd "$W"; sha256sum -c - <<'HASH'
3efd4cbbc1b799618a69e15ac3937c7c94ffe3fe02457cc881d97b7d2c1a8ae0  expand.py
2bdfb7651170d4e2f21245481e6d66c47e68284e24ba87e706af48804c777d17  project.py
43ce59d320d403e6baa35cd40cedbf59ad8986ae93a2224ddae5c832a1a3ab08  checks.py
44c93f3c32ead5ad1c14bc89a5a2632aacc9a96e84e9de50048dd120df6b9d38  verify_public.py
681eb550f05b0815872cd55c8ab4b840bc1e49b89ba66e09d01e189e34e1a813  catalogue.py
HASH
)
cp "$OLD/allowlist.json" "$W/"
# Keep the deployed app-link mode for existing customers.
if ! grep -q '^EXACT_SHOP_ROUTE=True' "$OLD/catalogue.py";then
 sed -i 's/^EXACT_SHOP_ROUTE=True/EXACT_SHOP_ROUTE=False/' "$W/catalogue.py"
fi
python3 -I "$W/checks.py"
python3 -I - "$W" <<'PY'
import pathlib,sys
p=pathlib.Path(sys.argv[1])
sys.path.insert(0,str(p))
import catalogue,project
d=p/'preview.json'
project.refresh(catalogue,d)
count=len(project.read(d)['items'])
if count<50:raise SystemExit('Unexpected catalogue shrink; no changes')
PY
nginx -t
trap 'rc=$?; trap - EXIT; set +e; undo; exit "$rc"' EXIT
install -d -m755 "$D" "$OUT" "$U/$S.d"
install -m644 "$W/"*.py "$W/allowlist.json" "$D/"
cat > "$U/$T.service" <<EOF
[Unit]
Description=Teyza public prices and inventory projection
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 -I $D/project.py
UMask=0077
PrivateNetwork=yes
PrivateDevices=yes
PrivateTmp=yes
ProtectHome=yes
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=$OUT
CapabilityBoundingSet=CAP_DAC_READ_SEARCH
RestrictAddressFamilies=AF_UNIX
EOF
cat > "$U/$T.timer" <<EOF
[Unit]
Description=Refresh eligible public products
[Timer]
OnBootSec=10s
OnUnitInactiveSec=45s
AccuracySec=3s
[Install]
WantedBy=timers.target
EOF
chmod 644 "$U/$T.service" "$U/$T.timer"
systemctl daemon-reload
systemctl start "$T.service"
systemctl enable --now "$T.timer"
install -m644 "$W/override" "$DROP"
systemctl daemon-reload
systemctl restart "$S"
for i in {1..15};do if curl -fsS --max-time 4 http://127.0.0.1:18650/sitemap.xml -o "$W/live.xml" 2>/dev/null;then break;fi;sleep 1;done
check
trap - EXIT
echo 'PASS. Automatic price and stock refresh enabled. No checkout or payment changes.'
