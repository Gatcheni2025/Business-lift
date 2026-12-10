import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-admin-inactivity-policy");old=load("install-admin-idle-10m")
class Tests(unittest.TestCase):
 def test_auth_both_baselines(self):
  raw=old.AUTH_CONST+b"\nconst identity=r=>({"+old.AUTH_IDENTITY+b"});\nconst guard="+b"\x60"+old.OLD.encode()+b"\x60;"
  new=m.auth_candidate(raw,old)
  self.assertIn(m.AUTH_CONST,new);self.assertIn(m.GUARD.encode(),new)
  self.assertEqual(m.auth_candidate(old.auth_candidate(raw),old),new)
  self.assertEqual(m.auth_candidate(new,old),new)
  with self.assertRaises(RuntimeError):m.auth_candidate(b"unknown",old)
 def test_browser_preserves_current_communications(self):
  raw=b"\n".join([b"function login(){identity=r.identity;deadline=Date.now()+identity.idleMs;$('workspace').hidden=false;buildNav();}",b"function reset(){generation++;token=null;identity=null;deadline=0;}",old.MANUAL,old.COUNTDOWN,b"setInterval(()=>api('session'),15000);",b"// Session-bound Admin growth centre.",b"// latest email, WhatsApp and directory code"])
  new=m.browser_candidate(raw,old)
  self.assertEqual(m.browser_candidate(old.browser_candidate(raw,False),old),new)
  self.assertEqual(m.browser_candidate(new,old),new)
  self.assertTrue(new.endswith(b"// latest email, WhatsApp and directory code"))
  self.assertIn(b"setInterval(()=>api('session'),15000);",new)
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"app.cjs";p.write_bytes(new);subprocess.run(["node","--check",p],check=True)
 def test_genuine_visible_activity_renews_for_all_roles(self):
  js=r"""
const assert=require('node:assert/strict'),vm=require('node:vm');
(async()=>{
 for(const role of ['admin','nbc','support']){
 let now=100000,calls=0,loggedOut=false;
 const listeners={},ctx=vm.createContext({
  Date:{now:()=>now},token:'t',identity:{role,scope:'scope',idleMs:600000},generation:1,activityId:0,deadline:now+600000,
  document:{visibilityState:'visible',addEventListener:(name,fn)=>listeners[name]=fn},
  setTimeout:()=>1,clearTimeout(){},api:async(action,data,t)=>{assert.equal(action,'activity');assert.equal(t,'t');assert.ok(data.activityId>0);calls++;return {identity:{role,scope:'scope',idleMs:600000}};},
  signOut:()=>{loggedOut=true;ctx.token=null;},handleError:e=>{throw e;}
 });
 vm.runInContext(HELPER,ctx);
 const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
 assert.ok(listeners.pointermove&&listeners.keydown&&listeners.wheel);
 listeners.keydown({isTrusted:false});await settle();assert.equal(calls,0);
 now+=10000;ctx.document.visibilityState='hidden';listeners.pointerdown({isTrusted:true});await settle();assert.equal(calls,0);
 ctx.document.visibilityState='visible';listeners.visibilitychange();assert.equal(calls,0);
 now+=10000;listeners.keydown({isTrusted:true});await settle();assert.equal(calls,1);assert.equal(ctx.deadline,now+600000);
 now+=590000;listeners.pointermove({isTrusted:true});await settle();assert.equal(calls,2);assert.equal(ctx.deadline,now+600000);assert.equal(loggedOut,false);
 now+=600001;listeners.visibilitychange();assert.equal(loggedOut,true);assert.equal(calls,2);
 }
})().catch(e=>{console.error(e);process.exitCode=1});
"""
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"test.cjs";p.write_text("const HELPER="+json.dumps(m.helper(old).decode())+";\n"+js);subprocess.run(["node",p],check=True)
 @unittest.skipUnless(os.getenv("TEYZA_IDLE_TEST_DB"),"isolated database required")
 def test_postgres_all_roles_and_absolute_expiry(self):
  url=os.environ["TEYZA_IDLE_TEST_DB"]
  def sql(s):
   return subprocess.run(["psql",url,"-X","-At","-v","ON_ERROR_STOP=1"],input=s.encode() if isinstance(s,str) else s,stdout=subprocess.PIPE,check=True).stdout.decode().strip()
  root=HERE.parent.parent
  sql((root/"services/teyza-vps-registration/staff-fixture.sql").read_bytes())
  text=(root/"services/teyza-vps-registration/001_registration_storage.sql").read_text()
  a=text.index("CREATE FUNCTION teyza_registration.active_admin");b=text.index("END $fn$;",a)+len("END $fn$;")
  sql("CREATE SCHEMA teyza_registration;\n"+text[a:b])
  for schema,name in sorted((old.FUNCTIONS|{("teyza","voucher_campaign_actor")})-{("teyza_registration","active_admin")}):
   sql("CREATE FUNCTION "+schema+"."+name+"(p_token bytea) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM teyza.staff_sessions s WHERE token_hash=p_token AND absolute_expires_at>statement_timestamp() AND "+old.OLD+") $$;")
  before=json.loads(sql(old.INVENTORY));after=m.database_plan(before,old)
  self.assertEqual(len(after),11)
  sql(m.db_script(old,before,after,old.AUTH_CONST,True))
  self.assertTrue(old.same_inventory(json.loads(sql(old.INVENTORY)),after))
  admin="decode(repeat('11',32),'hex')";nbc="decode(repeat('22',32),'hex')";expired="decode(repeat('33',32),'hex')"
  self.assertEqual(sql("SELECT teyza_registration.active_admin("+expired+") IS NULL;"),"t")
  sql("UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp()-interval '9 minutes 50 seconds' WHERE token_hash IN ("+admin+","+nbc+");")
  self.assertEqual(sql("SELECT teyza.crm_v7_list("+admin+"),teyza.voucher_campaign_actor("+nbc+");"),"t|t")
  sql("UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp()-interval '10 minutes 1 second' WHERE token_hash IN ("+admin+","+nbc+");")
  self.assertEqual(sql("SELECT teyza.crm_v7_list("+admin+"),teyza.voucher_campaign_actor("+nbc+");"),"f|f")
  sql("UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp(),absolute_expires_at=statement_timestamp()-interval '1 second' WHERE token_hash="+admin+";")
  self.assertEqual(sql("SELECT teyza.crm_v7_list("+admin+");"),"f")
if __name__=="__main__":unittest.main()
