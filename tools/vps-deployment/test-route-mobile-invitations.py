"""Exercise the exact production migration with an unprivileged temporary Nginx."""
import http.client
from pathlib import Path
import runpy
import socket
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace

here = Path(__file__).resolve().parent

def script(name):
    return SimpleNamespace(**runpy.run_path(str(here / (name + ".py"))))

installer = script("route-mobile-invitations")
h = installer.load_helpers(here / "install-smart-referral-links.py")
original = script("install-share10-referrals")
local = script("install-local-benefits")
base = (b"# limit_req zone=teyza_combined_evidence \n# limit_conn teyza_combined_evidence_connections \n"
        b"    location = /business-growth.html { return 200 'unchanged'; }\n")
raw = original.proxy_candidate(base)
assets = [(h.AASA, h.apple_association(installer.APPLE_ID)),
          (h.DAL, h.android_association([installer.ANDROID]))]
raw = h.add_routes(raw, assets)
new = installer.candidate(raw, h)
assert installer.candidate(new, h) == new
assert installer.candidate(local.site_config(raw), h) == local.site_config(new)
for malformed in (b"", raw * 2, raw + b"\n location = /referrals.html { }",
                  raw.replace(b"alias /opt", b"alias /other"), raw.replace(b"302 /download", b"302 /other")):
    try:
        installer.candidate(malformed, h)
        raise AssertionError("Unexpected configuration accepted")
    except RuntimeError:
        pass

print("Exact migration, /local/ compatibility, repeat install and drift tests passed")
if "--config-only" in sys.argv:
    raise SystemExit(0)

with tempfile.TemporaryDirectory() as temp:
    tmp = Path(temp)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    config = tmp / "nginx.conf"
    # Drop the unrelated production upstream and rate-limit locations.
    routes = new[new.index(b"location ^~ /i/"):]
    lines = f"""daemon off;
pid {tmp}/nginx.pid;
error_log stderr;
events {{}}
http {{
  access_log off;
  client_body_temp_path {tmp}/client;
  proxy_temp_path {tmp}/proxy;
  fastcgi_temp_path {tmp}/fastcgi;
  scgi_temp_path {tmp}/scgi;
  uwsgi_temp_path {tmp}/uwsgi;
  server {{
    listen 127.0.0.1:{port};
    {routes.decode()}
  }}
}}
"""
    config.write_text(lines)
    nginx = ["/usr/sbin/nginx", "-p", temp, "-c", str(config)]
    subprocess.run(nginx + ["-t"], check=True)
    server = subprocess.Popen(nginx)

    def probe(path, agent="Teyza-Test", method="GET"):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            conn.request(method, path, headers={"User-Agent": agent})
            response = conn.getresponse()
            if response.status == 302:
                assert response.getheader("Cache-Control") == "no-store"
                assert response.getheader("Vary") == "User-Agent"
                assert response.getheader("Referrer-Policy") == "no-referrer"
            return response.status, response.getheader("Location", ""), response.read()
        finally:
            conn.close()

    try:
        for _ in range(60):
            try:
                assert probe("/business-growth.html") == (200, "", b"unchanged")
                break
            except ConnectionRefusedError:
                time.sleep(0.05)
        else:
            raise AssertionError("Nginx did not start")
        h.verify_routes.__globals__["probe"] = probe
        h.verify_routes()
        installer.associations(h)
        installer.check_links(h, probe)
        for path in ("/referral.html?code=", "/referrals.html?code=", "/i/"):
            assert probe(path + "f"*32, "Android", "HEAD") == (302, h.PLAY + "&referrer=teyza_invite%3D" + "f"*32, b"")
        print("Nginx verified all 36 store destinations, HEAD, POST, invalid codes, duplicate arguments and app associations.")
    finally:
        server.terminate()
        server.wait(timeout=5)
