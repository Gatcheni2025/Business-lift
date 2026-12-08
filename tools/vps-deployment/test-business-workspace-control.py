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

    def test_restarts_are_restricted(self):
        with patch.object(c,"run") as run:
            with self.assertRaisesRegex(RuntimeError,"Unexpected"):c.workspace_restart("nginx.service")
            run.assert_not_called()

if __name__=="__main__":main()
