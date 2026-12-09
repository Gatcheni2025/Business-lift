#!/usr/bin/env python3
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
p=Path(__file__).resolve()
spec=importlib.util.spec_from_file_location("release",p.with_name("install-admin-idle-10m.py"))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class SessionTest(unittest.TestCase):
    def test_auth_scope(self):
        old=r.AUTH_CONST+b"\nconst identity=r=>({"+r.AUTH_IDENTITY+b"});\nconst guard="+b"\x60"+r.OLD.encode()+b"\x60;"
        new=r.auth_candidate(old)
        self.assertIn(r.AUTH_NEW_IDENTITY,new);self.assertIn(r.NEW.encode(),new)
        self.assertEqual(r.auth_candidate(new),new)
        with self.assertRaises(RuntimeError):r.auth_candidate(old.replace(r.AUTH_CONST,b"const IDLE_MS=200000;"))
    def test_browser_patch_preserves_ad_code_and_poll(self):
        shell=b"\n".join([b"'use strict';",b"function login(){identity=r.identity;deadline=Date.now()+identity.idleMs;$('workspace').hidden=false;buildNav();}",b"function reset(){generation++;token=null;identity=null;deadline=0;}",r.MANUAL,r.COUNTDOWN,b"setInterval(()=>api('session'),15000);",b"// Session-bound Admin growth centre."])
        new=r.browser_candidate(shell,False)
        self.assertTrue(new.endswith(b"// Session-bound Admin growth centre."))
        self.assertIn(b"if(!event.isTrusted",new)
        self.assertIn(b"if(!fullAdminIdle())$('countdown')",new)
        self.assertIn(b"setInterval(()=>api('session'),15000);",new)
        with tempfile.TemporaryDirectory() as d:
            f=Path(d)/"app.cjs";f.write_bytes(new);subprocess.run(["node","--check",str(f)],check=True)
    def test_gateway_and_index(self):
        old=b"'"+r.OLD_ROUTE+b"':['"+r.OLD_ASSET.encode()+b"','text/javascript; charset=utf-8']"
        new=r.gateway_candidate(old);self.assertIn(r.OLD_ROUTE,new);self.assertIn(r.NEW_ROUTE,new)
        self.assertEqual(r.gateway_candidate(new),new)
        html=b'<span id="countdown"></span><button id="continue"></button><button id="logout"></button><script src="'+r.OLD_ROUTE+b'"></script>'
        self.assertIn(r.NEW_ROUTE,r.index_candidate(html))
        self.assertEqual(r.index_candidate(r.index_candidate(html)),r.index_candidate(html))
    def test_database_plan(self):
        rows=[dict(schema=s,name=n,oid=i,source=r.OLD,definition="CREATE OR REPLACE FUNCTION "+n+" AS $$"+r.OLD+"$$;") for i,(s,n) in enumerate(sorted(r.FUNCTIONS),1)]
        changed,needed=r.database_plan(rows);self.assertTrue(needed)
        self.assertTrue(all(x["source"]==r.NEW for x in changed))
        self.assertFalse(r.database_plan(changed)[1])
        with self.assertRaises(RuntimeError):r.database_plan(rows[:-1])
        with self.assertRaises(RuntimeError):r.database_plan(rows[:-1]+changed[-1:])
        self.assertIn(b"WHERE role='admin' AND last_activity_at",r.database_script(rows,changed,True))
        self.assertNotIn(b"UPDATE teyza.staff_sessions",r.database_script(changed,rows))
    @unittest.skipUnless(os.getenv("TEYZA_IDLE_TEST_DB"),"disposable Postgres required")
    def test_postgres_real_admin_and_shared_guards(self):
        url=os.environ["TEYZA_IDLE_TEST_DB"]
        def sql(s):
            return subprocess.run(["psql",url,"-X","-At","-v","ON_ERROR_STOP=1"],input=s.encode() if isinstance(s,str) else s,stdout=subprocess.PIPE,check=True).stdout.decode().strip()
        root=p.parents[2];sql((root/"services/teyza-vps-registration/staff-fixture.sql").read_bytes())
        text=(root/"services/teyza-vps-registration/001_registration_storage.sql").read_text()
        start=text.index("CREATE FUNCTION teyza_registration.active_admin")
        stop=text.index("END $fn$;",start)+len("END $fn$;")
        sql("CREATE SCHEMA teyza_registration;\n"+text[start:stop])
        for schema,name in sorted(r.FUNCTIONS-{("teyza_registration","active_admin")}):
            sql("CREATE FUNCTION "+schema+"."+name+"(p_token bytea) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM teyza.staff_sessions s WHERE token_hash=p_token AND absolute_expires_at>statement_timestamp() AND "+r.OLD+") $$;")
        before=json.loads(sql(r.INVENTORY));after,needed=r.database_plan(before);self.assertTrue(needed)
        sql(r.database_script(before,after,True));self.assertTrue(r.same_inventory(json.loads(sql(r.INVENTORY)),after))
        admin="decode(repeat('11',32),'hex')";nbc="decode(repeat('22',32),'hex')";expired="decode(repeat('33',32),'hex')"
        self.assertEqual(sql("SELECT teyza_registration.active_admin("+expired+") IS NULL;"),"t")
        sql("UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp()-interval '6 minutes' WHERE token_hash IN ("+admin+","+nbc+");")
        self.assertEqual(sql("SELECT teyza_registration.active_admin("+admin+") IS NOT NULL;"),"t")
        self.assertEqual(sql("SELECT teyza.crm_v7_list("+admin+"),teyza.crm_v7_list("+nbc+");"),"t|f")
        sql("UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp()-interval '10 minutes 1 second' WHERE token_hash="+admin+";")
        self.assertEqual(sql("SELECT teyza_registration.active_admin("+admin+") IS NULL;"),"t")
        sql("UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp(),absolute_expires_at=statement_timestamp()-interval '1 second' WHERE token_hash="+admin+";")
        self.assertEqual(sql("SELECT teyza_registration.active_admin("+admin+") IS NULL;"),"t")
        current=json.loads(sql(r.INVENTORY));sql(r.database_script(current,before));self.assertTrue(r.same_inventory(json.loads(sql(r.INVENTORY)),before))
if __name__=="__main__":unittest.main()
