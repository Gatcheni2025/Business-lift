import importlib.util
from pathlib import Path
from unittest import TestCase,main
from unittest.mock import patch

spec=importlib.util.spec_from_file_location("controller",Path(__file__).with_name("teyza-github-business-workspace-control.py"))
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)

class WorkspaceTests(TestCase):
    def test_exact_sql_state_transitions(self):
        payload={k:b"fixture" for k in ("ws-old-sql","ws-036","ws-037","ws-038")}
        payload["ws-old-sql"]=b"old"
        with patch.object(c,"named_body",side_effect=lambda data,sig: "old" if data==b"old" else sig),patch.object(c,"workspace_function",side_effect=["old",None,None]),patch.object(c,"psql",return_value="false"):
            self.assertFalse(c.workspace_sql_state(payload))
        with patch.object(c,"named_body",side_effect=lambda data,sig: "old" if data==b"old" else sig),patch.object(c,"workspace_function",side_effect=[c.WORKSPACE_PROFILE,c.WORKSPACE_SEARCH,c.WORKSPACE_OPS]),patch.object(c,"psql",return_value="true"):
            self.assertTrue(c.workspace_sql_state(payload))
        with patch.object(c,"named_body",return_value="old"),patch.object(c,"workspace_function",side_effect=["old","partial",None]),patch.object(c,"psql",return_value="true"):
            with self.assertRaisesRegex(RuntimeError,"partial"):c.workspace_sql_state(payload)
    def test_unknown_function_never_reaches_database(self):
        with patch.object(c,"psql") as q:
            with self.assertRaisesRegex(RuntimeError,"Unexpected"):c.workspace_function("arbitrary()")
            q.assert_not_called()
    def test_old_and_new_file_hashes(self):
        path=Path("/fixture")
        with patch.object(c,"secure_read",return_value=b"old"):
            self.assertEqual(c.workspace_old_file(path,c.blob(b"old"),b"new"),(b"old",b"new"))
            with self.assertRaisesRegex(RuntimeError,"baseline"):c.workspace_old_file(path,c.blob(b"different"),b"new")
    def test_public_search_rejects_private_projection(self):
        body=b'{"schema":1,"provider":"teyza_verified_search","entries":[{"teyzaVerified":true,"ownerEmail":"private"}]}'
        with patch.object(c,"workspace_listing_probe",return_value=(200,body)):
            with self.assertRaisesRegex(RuntimeError,"privacy"):c.workspace_listing_check(True)
    def test_listing_service_matches_original_isolated_installation(self):
        self.assertEqual(c.WORKSPACE_LISTING_RUNTIME,Path('/opt/teyza-approved-listings/approved-listings-runtime.cjs'))
        self.assertEqual(dict(c.WORKSPACE_SERVICES)['teyza-approved-listings.service'],c.WORKSPACE_LISTING_RUNTIME)
        self.assertNotEqual(c.WORKSPACE_LISTING_RUNTIME.parent,c.WORKSPACE_ROOT)
        def run(args):
            if args[1]=='is-active':return b'active'
            return ('{ path='+c.NODE+' ; argv[]='+c.NODE+' '+str(dict(c.WORKSPACE_SERVICES)[args[2]])+' ; }').encode()
        with patch.object(c,'run',side_effect=run):
            c.workspace_service_contract()
        with patch.object(c,'run',side_effect=[b'active',str(c.WORKSPACE_SERVICES[0][1]).encode(),b'active',b'/wrong/approved-listings-runtime.cjs']):
            with self.assertRaisesRegex(RuntimeError,'Unexpected service executable'):c.workspace_service_contract()

    def proxy_fixture(self):
        return ("""server {
    location = """+c.OWNER_STATUS_ROUTE+""" {
        satisfy all; allow all;
        proxy_set_header Authorization $http_authorization;
        proxy_set_header Origin $http_origin;
        proxy_set_header X-Forwarded-For "";
        access_log off;
        client_max_body_size 4k;
        limit_req_status 429;
        limit_req zone=teyza_combined_evidence burst=12 nodelay;
        limit_conn teyza_combined_evidence_connections 3;
        limit_conn_status 429;
        proxy_pass http://unix:/run/teyza-public-evidence/evidence.sock:;
    }
    location = /api/registration/v1/public-evidence/card-start { return 503; }
}
""").encode()
    def test_exact_proxy_addition_and_idempotency(self):
        raw=self.proxy_fixture()
        updated=c.workspace_proxy_candidate(raw)
        self.assertNotEqual(raw,updated)
        self.assertEqual(updated.count(c.OWNER_OPERATIONS_ROUTE.encode()),1)
        import re
        added=re.search(rb"\n    location = "+c.OWNER_OPERATIONS_ROUTE.encode()+rb"\s*\{[^{}]*\}",updated)
        self.assertIsNotNone(added)
        self.assertEqual(updated[:added.start()]+updated[added.end():],raw)
        self.assertEqual(c.workspace_proxy_candidate(updated),updated)
    def test_proxy_rejects_unknown_or_weakened_routes(self):
        raw=self.proxy_fixture()
        for damaged in (raw.replace(b"access_log off;",b"access_log on;"),raw.replace(b"burst=12",b"burst=999"),
                        raw.replace(b"satisfy all; allow all;",b"satisfy any; allow all;"),raw+b"\n# "+c.OWNER_OPERATIONS_ROUTE.encode()):
            with self.assertRaises(RuntimeError):c.workspace_proxy_candidate(damaged)
        updated=c.workspace_proxy_candidate(raw)
        with self.assertRaises(RuntimeError):c.workspace_proxy_candidate(updated.replace(b"limit_conn_status 429;",b"limit_conn_status 503;",1))
    def test_proxy_plan_checks_whole_nginx_config(self):
        raw=self.proxy_fixture();dump=b"# config\n"+raw+b"\n# next\n"
        with patch.object(c,"CONFIG",Path(__file__)),patch.object(c,"secure_read",return_value=raw),patch.object(c,"run",return_value=dump):
            _,old,new,expected=c.workspace_proxy_plan(c.hashlib.sha256(dump).hexdigest())
            self.assertEqual(old,raw)
            self.assertEqual(expected,c.hashlib.sha256(dump.replace(raw,new,1)).hexdigest())
        with patch.object(c,"CONFIG",Path(__file__)),patch.object(c,"secure_read",return_value=raw),patch.object(c,"run",return_value=dump+b"# "+c.OWNER_OPERATIONS_ROUTE.encode()):
            with self.assertRaisesRegex(RuntimeError,"Concurrent"):c.workspace_proxy_plan(c.hashlib.sha256(dump).hexdigest())
    def test_owner_auth_checks_never_accept_unauthenticated_success(self):
        with patch.object(c,"route_probe",side_effect=["401","401","403"]) as probe:
            c.workspace_owner_route_check()
            self.assertEqual(probe.call_count,3)
        with patch.object(c,"route_probe",return_value="200"):
            with self.assertRaisesRegex(RuntimeError,"HTTP 200"):c.workspace_owner_route_check()
        with patch.object(c,"run",side_effect=[b"401",b"401",b"403"]) as run:
            c.workspace_owner_route_check(private=True)
            self.assertEqual(run.call_count,3)
            self.assertIn("--unix-socket",run.call_args_list[0].args[0])

    def test_restarts_are_restricted(self):
        with patch.object(c,"run") as run:
            with self.assertRaisesRegex(RuntimeError,"Unexpected"):c.workspace_restart("nginx.service")
            run.assert_not_called()

if __name__=="__main__":main()
