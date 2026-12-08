import importlib.util
import subprocess
import os
import stat
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

here=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("installer",here/"install-combined-commerce-locked.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class InstallerTests(unittest.TestCase):
    def test_pins_and_migration_boundaries(self):
        base=here.parents[1]/"services/teyza-vps-registration"
        self.assertEqual(len(m.FILES),15)
        for file,sha in m.FILES.items():
            data=(base/file).read_bytes()
            self.assertEqual(m.blob(data),sha,file)
            if file.endswith(".sql"):
                body=m.migration_body(data)
                self.assertNotIn("\nCOMMIT;",body)
        with self.assertRaises(RuntimeError):m.migration_body(b"BEGIN;\nSELECT 1;\nCOMMIT;\nCOMMIT;\n")
        with self.assertRaises(RuntimeError):m.migration_body(b"SELECT 1;")
    def test_units_are_locked_no_secret_and_no_environment_override(self):
        base=here.parents[1]/"services/teyza-vps-registration"
        files={"commerce/"+u:(base/"commerce"/u).read_bytes() for u in m.UNITS}
        units=m.units(files,Path("/opt/teyza/runtime/node-v22/bin/node"),Path("/opt/teyza/node_modules"))
        for name,body in units.items():
            s=body.decode()
            self.assertIn("Environment=NODE_PATH=/opt/teyza/node_modules",s)
            self.assertIn("ExecStart=/opt/teyza/runtime/node-v22/bin/node ",s)
            self.assertNotIn("EnvironmentFile=",s)
            self.assertNotIn("LoadCredential=",s)
            self.assertNotIn("ENABLED=true",s)
            self.assertNotIn("ACCEPTED=true",s)
    def test_shared_dependency_uses_admin_node_path_not_payment_cwd(self):
        staff=Path("/opt/teyza-staff")
        modules=staff/"node_modules"
        node=Path("/opt/teyza/runtime/node/bin/node")
        entry=modules/"pg/lib/index.js"
        with patch.object(m,"output",return_value=str(staff)) as systemctl, \
             patch.object(m,"root_path",side_effect=lambda p:Path(p)), \
             patch.object(m.Path,"is_dir",return_value=True), \
             patch.object(m.Path,"is_file",return_value=True), \
             patch.object(m,"command",return_value=subprocess.CompletedProcess([],0,str(entry).encode(),b"")) as cmd:
            self.assertEqual(m.shared_modules(node),modules)
            self.assertEqual(systemctl.call_args.args[0],["systemctl","show","teyza-staff.service","-p","WorkingDirectory","--value"])
            argv=cmd.call_args.args[0]
            self.assertEqual(argv[:3],["/usr/bin/env","NODE_PATH="+str(modules),node])
            self.assertIn("require.resolve('pg')",argv[-1])
            self.assertNotIn("pg/package.json",argv[-1])
        with patch.object(m,"output",return_value=str(staff)), \
             patch.object(m,"root_path",side_effect=lambda p:Path(p)), \
             patch.object(m.Path,"is_dir",return_value=True), \
             patch.object(m.Path,"is_file",return_value=True), \
             patch.object(m,"command",return_value=subprocess.CompletedProcess([],0,b"/opt/other/pg.js",b"")):
            with self.assertRaisesRegex(RuntimeError,"outside the trusted"):
                m.shared_modules(node)
    def test_runtime_directory_mode_is_not_masked_by_private_umask(self):
        with tempfile.TemporaryDirectory() as tmp:
            original=os.umask(0o077)
            try:
                root=Path(tmp)/"runtime"
                m.make_runtime_dir(root)
                self.assertEqual(stat.S_IMODE(root.stat().st_mode),0o755)
                private=Path(tmp)/"private"
                private.mkdir(mode=0o700)
                self.assertEqual(stat.S_IMODE(private.stat().st_mode),0o700)
            finally:os.umask(original)
    def test_recovery_schema_manifest_matches_pinned_sources(self):
        base=here.parents[1]/"services/teyza-vps-registration"
        files={k:(base/k).read_bytes() for k in m.FILES}
        import re
        sql="\n".join(v.decode() for k,v in files.items() if k.endswith(".sql"))
        tables=sorted(set(re.findall(r"(?mi)^CREATE TABLE teyza_registration\.(commerce_[a-z0-9_]+)\s*\(",sql)))
        functions=sorted(set(re.findall(r"(?mi)^CREATE(?: OR REPLACE)? FUNCTION teyza_registration\.(commerce_[a-z0-9_]+)\s*\(",sql)))
        roles="\n".join([r+"|t|f|f|f|f|f|f" for r in m.ROLES]+["teyza_commerce_moderator|f|f|f|f|f|f|f"])
        with patch.object(m,"psql",side_effect=["\n".join(tables),"\n".join(functions),roles,"0"]):
            m.installed_schema(files)
        with patch.object(m,"psql",side_effect=["\n".join(tables[:-1]),"\n".join(functions)]):
            with self.assertRaisesRegex(RuntimeError,"incomplete or different"):
                m.installed_schema(files)
    def test_typed_empty_credentials_without_resident_unit_and_reject_nonempty(self):
        unit="teyza-commerce.service"
        obj="/org/freedesktop/systemd1/unit/teyza_2dcommerce_2eservice"
        signatures={"LoadCredential":"a(ss)","LoadCredentialEncrypted":"a(ss)",
                    "SetCredential":"a(say)","SetCredentialEncrypted":"a(say)",
                    "ImportCredential":"as","ImportCredentialEx":"a(ss)"}
        def fake(args,allow_fail=False):
            self.assertIn("get-property",args)
            self.assertIn(obj,args)
            self.assertNotIn("GetUnit",args)
            if args[-2:]==["Id","LoadState"]:
                return subprocess.CompletedProcess(args,0,('s "'+unit+'"\ns "loaded"\n').encode(),b"")
            self.assertEqual(args[-6:],list(signatures))
            return subprocess.CompletedProcess(args,0,("\n".join(s+" 0" for s in signatures.values())+"\n").encode(),b"")
        with patch.object(m,"command",side_effect=fake) as cmd:
            m.verify_no_credentials(unit)
            self.assertEqual(cmd.call_count,2)
        def nonempty(args,allow_fail=False):
            result=fake(args,allow_fail)
            if "LoadCredential" in args:
                result.stdout=result.stdout.replace(b'a(ss) 0',b'a(ss) 1 "example" "/private/file"',1)
            return result
        with patch.object(m,"command",side_effect=nonempty):
            with self.assertRaisesRegex(RuntimeError,"Nonempty or unexpected credential property"):
                m.verify_no_credentials(unit)
        def unavailable(args,allow_fail=False):
            if "LoadCredential" in args:
                return subprocess.CompletedProcess(args,1,b"",b"Unknown property")
            return fake(args,allow_fail)
        with patch.object(m,"command",side_effect=unavailable):
            with self.assertRaisesRegex(RuntimeError,"Cannot inspect effective systemd property"):
                m.verify_no_credentials(unit)
        def wrong_unit(args,allow_fail=False):
            result=fake(args,allow_fail)
            if args[-2:]==["Id","LoadState"]:
                result.stdout=b's "wrong.service"\ns "loaded"\n'
            return result
        with patch.object(m,"command",side_effect=wrong_unit):
            with self.assertRaisesRegex(RuntimeError,"Unexpected D-Bus service identity"):
                m.verify_no_credentials(unit)
    def test_public_proxy_is_exact_and_excludes_webhook(self):
        before=(b"server {\n    location = /business-growth.html { }\n"
                b"    location = /existing { limit_req zone=teyza_combined_evidence burst=12 nodelay; "
                b"limit_conn teyza_combined_evidence_connections 3; }\n}\n")
        after=m.proxy_candidate(before)
        for route,method,port in m.ROUTES:
            self.assertEqual(after.count(("location = "+route+" {").encode()),1)
            self.assertIn(("location = "+route+" {\n        limit_except "+method).encode(),after)
        self.assertNotIn(b"paystack-webhook",after)
        self.assertIn(b"proxy_pass http://127.0.0.1:18791;",after)
        self.assertIn(b"proxy_pass http://127.0.0.1:18792;",after)
        self.assertEqual(after[after.index(b"location = /business-growth.html"):],before[before.index(b"location = /business-growth.html"):])
        with self.assertRaisesRegex(RuntimeError,"Existing commerce proxy"):
            m.proxy_candidate(after)
    def test_selling_is_separate(self):
        self.assertNotEqual(m.HISTORICAL_PLAN,m.SELLING_PLAN)
        self.assertEqual(m.SELLING_PLAN,"PLN_jh46mc7utp2v2kh")
if __name__=="__main__":unittest.main()
