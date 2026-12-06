#!/usr/bin/env python3
"""Read-only public auth readiness, no login/user creation/SMS or billing."""
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def get(url, body=None):
    req=urllib.request.Request(url,data=body,headers={'Content-Type':'application/json','Referer':'https://teyza.co.za/'})
    try:
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=15) as r:
            return r.status,json.loads(r.read(262145))
    except urllib.error.HTTPError as e:
        try: return e.code,json.loads(e.read(262145))
        except Exception: return e.code,{}
    except Exception:
        return None,{}

config=(Path(__file__).resolve().parents[2]/'web/app-first/public/js/work-auth.mjs').read_text()
key=re.search(r"apiKey:'(AIza[A-Za-z0-9_-]{30,80})'",config)
if not key:raise SystemExit('Existing public Auth configuration not found.')
base='https://identitytoolkit.googleapis.com/v1/'
suffix='?'+urllib.parse.urlencode({'key':key.group(1)})
status,doc=get(base+'projects'+suffix)
domains=doc.get('authorizedDomains',[])
print('PUBLIC AUTH PROJECT CONFIG HTTP:',status)
print('TEYZA WEBSITE AUTHORIZED DOMAIN:', isinstance(domains,list) and 'teyza.co.za' in domains)
status,doc=get('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com')
print('AUTH TOKEN SIGNING CERTIFICATES HTTP:',status)
print('PUBLIC CERTIFICATE SET AVAILABLE:',status==200 and isinstance(doc,dict) and bool(doc))
# This is informational, not proof that real social sign-in is accepted.
# No tokens or account lookup are requested and no SMS is sent.
print('LIVE PROVIDER LOGIN / SMS / IDENTITY RECONCILIATION: NOT TESTED')
