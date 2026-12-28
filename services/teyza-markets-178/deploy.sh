#!/bin/bash
set -Eeuo pipefail
umask 077
test "$(id -u)" = 0
D=$(mktemp -d /root/teyza178.XXXXXX)
trap 'rm -rf "$D"' EXIT
cd "$D"
cat > manifest <<'HASHES'
6a262cb1c4b14fe0b3f3a8c9c88a207261746ca199b1d6e48c525c1b3543bfb0  countries.json
551d69a53b1981f41155a136d38799074df1fabbdc4657ef04f6ace364171381  install.py
80a6bf2d51df51f9be7d856f743ecc29831954147c3adfb9afb74499b2a5088b  markets.py
d71875af9034e9c8bca53d6a2183cbd6bf2585bf7ba9bcaba7c7de2295f8a532  test_markets.py
6775c68db21642a7f5579aa27f0da2376aab89f9a26b1dcec6ac6d84308692b7  bridge.js
3fc0b1c9a7bb8365bfc295d47d1abc67fabd29256fd727c63286677ee3a1515b  panel.js
a5d7ef72523cd67d84277cb6824af366d7d99bfab4469023a590f9c80ecf0c39  test_bridge.cjs
f32ad3b979b947fd600d2b6eeeac99bec8d52f5f851ce05288c9dde553030bbe  README.md
HASHES
while read -r checksum name; do
 curl --disable -fsS --proto '=https' --retry 3 --max-time 50 "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/f10b3da47cd324dac853094e11995434ed88bfed/services/teyza-markets-178/$name" -o "$name"
done < manifest
sha256sum -c manifest
python3 -m unittest -v
/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node test_bridge.cjs
python3 -I -u install.py
