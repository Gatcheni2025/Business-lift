import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-admin-session-restoration")
idle=load("install-admin-inactivity-policy")
old=load("install-admin-idle-10m")
SERVER=(HERE/"admin-session-cookie-gateway.cjs").read_bytes()
BROWSER=(HERE/"admin-session-cookie-browser.js").read_bytes()
class Tests(unittest.TestCase):
 def test_pins(self):
  self.assertEqual(m.blob(SERVER),m.SERVER_PIN)
  self.assertEqual(m.blob(BROWSER),m.BROWSER_PIN)
 def check_js(self,source):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"check.cjs";p.write_bytes(source);subprocess.run(["node","--check",str(p)],check=True)
 def test_auth_preserves_identity_and_read_only_timing(self):
  raw=b"\n".join([old.AUTH_CONST,b"const identity=r=>({"+old.AUTH_IDENTITY+b"});",b"const guard=\x60"+old.OLD.encode()+b"\x60;",m.AUTH_SIG,b"const {rows:[row]}=await db.query(\x60"+m.AUTH_SELECT+b" WHERE s.token_hash=$1\x60,[token]);",m.AUTH_RETURN,b"}"])
  new=m.auth_candidate(raw,idle,old)
  self.assertIn(m.AUTH_COLUMNS,new)
  self.assertIn(m.AUTH_TIMING,new)
  self.assertNotIn(b"UPDATE",new)
  self.assertEqual(m.auth_candidate(new,idle,old),new)
  self.check_js(new)
 def test_gateway_anchors_and_cookie_only_opt_in(self):
  raw=b"\n".join([b"'use strict';",b"async function example(req,res,auth){",b"if(req.headers.host!==HOST)throw Error();",b"if(req.headers['x-teyza-admin']!=='1')throw Error();",b"if(req.method==='POST'&&req.headers.origin!==ORIGIN)throw Error();",m.TOKEN,b"let result;const i={};const d={};",b"if(req.url==='/admin/login'){"+m.LOGIN+b"}",b"else if(req.url==='/admin/session'){"+m.SESSION+b"}",b"else if(req.url==='/admin/activity'){"+m.ACTIVITY+b"}",b"else{"+m.LOGOUT+b"}",b"}"])
  new=m.gateway_candidate(raw,SERVER)
  self.assertEqual(m.gateway_candidate(new,SERVER),new)
  self.assertIn(b"teyzaSetSessionCookie(res,i.sessionToken)",new)
  self.assertIn(b"teyzaClearSessionCookie(res)",new)
  self.check_js(new)
  with self.assertRaises(RuntimeError):m.gateway_candidate(raw.replace(b"req.headers.host!==HOST",b"false"),SERVER)
 def test_browser_preserves_suffix_and_both_idle_baselines(self):
  raw=b"\n".join([b"let token=null,identity=null,deadline=0,activityId=0,generation=0;",b"async function api(route,data,authToken=token){"+m.HEADER+b"return fetch('/admin/'+route,{cache:'no-store',redirect:'error'});}",m.LOGIN_START+b"const current=++generation;"+m.LOGIN_REQUEST+b"if(generation!==current)return;token=r.sessionToken;identity=r.identity;deadline=Date.now()+identity.idleMs;activityId=0;$('password').value='';$('login').hidden=true;$('workspace').hidden=false;buildNav();});",b"function reset(){generation++;token=null;identity=null;deadline=0;}",old.MANUAL,old.COUNTDOWN,m.POLL,b"// Session-bound Admin growth centre.",b"// email status, WhatsApp, and search preserved"])
  new=m.browser_candidate(raw,idle,old,BROWSER)
  self.assertEqual(m.browser_candidate(idle.browser_candidate(raw,old),idle,old,BROWSER),new)
  self.assertEqual(m.browser_candidate(new,idle,old,BROWSER),new)
  self.assertIn(b"// email status, WhatsApp, and search preserved",new)
  self.assertIn(m.BOOT,new);self.assertIn(m.HEADER_NEW,new)
  self.assertNotIn(b"token=r.sessionToken;",new)
  self.assertNotIn(b"headers.Authorization=",new)
  self.check_js(new)
if __name__=="__main__":unittest.main()
