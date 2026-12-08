import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("c",Path(__file__).with_name("teyza-github-business-growth-control.py"))
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
class GrowthTests(unittest.TestCase):
    def test_proxy_exact_addition_and_idempotence(self):
        raw=("server {\n    location = "+c.OWNER_OPERATIONS_ROUTE+" { proxy_pass http://localhost; }\n    location = /api/registration/v1/public-evidence/card-start { return 503; }\n}\n").encode()
        with patch.object(c,"workspace_proxy_candidate",side_effect=lambda r:r):
            new=c.growth_proxy_candidate(raw)
            self.assertEqual(new.replace(c.growth_routes_block()+b"\n    ",b"",1),raw)
            self.assertEqual(c.growth_proxy_candidate(new),new)
            self.assertIn(b"frame-ancestors 'none'",new)
            self.assertIn(b"same-origin-allow-popups",new)
            self.assertIn(b"limit_except GET { deny all; }",new)
            with self.assertRaises(RuntimeError):c.growth_proxy_candidate(new.replace(b"max-age=0",b"max-age=60",1))
            with self.assertRaises(RuntimeError):c.growth_proxy_candidate(raw+b"\n# /business-growth.html")
    def test_schema_requires_exact_full_migration(self):
        data={"growth-nearby-old":b"nearold","growth-039":b"new39","growth-040":b"new40"}
        prior={"ws-037":b"searchold"}
        f=lambda d,s: d.decode()+":"+s
        with patch.object(c,"named_body",side_effect=f),patch.object(c,"growth_body",side_effect=[f(data["growth-nearby-old"],c.GROWTH_NEARBY),f(prior["ws-037"],c.WORKSPACE_SEARCH),None,None,None]),patch.object(c,"psql",side_effect=["false","0"]):
            self.assertFalse(c.growth_sql_state(data,prior))
        new=[f(data["growth-039"],s) for s in c.GROWTH_SIGS[:-1]]+[f(data["growth-040"],c.GROWTH_DRAFTS)]
        with patch.object(c,"named_body",side_effect=f),patch.object(c,"growth_body",side_effect=new),patch.object(c,"psql",side_effect=["true","2"]):
            self.assertTrue(c.growth_sql_state(data,prior))
        with patch.object(c,"named_body",side_effect=f),patch.object(c,"growth_body",side_effect=new),patch.object(c,"psql",side_effect=["false","1"]):
            with self.assertRaises(RuntimeError):c.growth_sql_state(data,prior)
    def test_static_assets_readable_under_restrictive_umask(self):
        import tempfile,stat
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)/"growth"
            data={key:("fixture "+key).encode() for key,_,_ in c.GROWTH_ROUTES}
            with patch.object(c,"GROWTH_ROOT",root),patch.object(c,"growth_directory",side_effect=[False,True]),patch.object(c,"secure_read",side_effect=lambda p:p.read_bytes()):
                c.growth_publish_assets(data);c.growth_publish_assets(data)
                self.assertEqual(stat.S_IMODE(root.stat().st_mode),0o755)
                for key,_,_ in c.GROWTH_ROUTES:self.assertEqual(stat.S_IMODE((root/key).stat().st_mode),0o644)
    def test_actual_listing_must_exist(self):
        with patch.object(c,"workspace_listing_probe",return_value=(200,b'{"schema":1,"provider":"teyza_verified_search","entries":[]}')):
            with self.assertRaises(RuntimeError):c.growth_actual_listing(False)
    def test_growth_auth_never_accepts_unauthenticated_success(self):
        with patch.object(c,"run",side_effect=[b"401",b"401",b"403"]*2) as run:
            c.growth_route_auth()
            self.assertEqual(run.call_count,6)
        with patch.object(c,"run",return_value=b"200"):
            with self.assertRaises(RuntimeError):c.growth_route_auth()
if __name__=="__main__":unittest.main()
