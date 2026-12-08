import importlib.util, unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("controller",Path(__file__).with_name("teyza-github-registration-control.py"))
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
def fixture():
    blocks=[]
    for group,actions in (("public-intake",c.CONTACT),("public-evidence",c.EVIDENCE)):
        for a in actions:
            common=' proxy_set_header Authorization $http_authorization; proxy_set_header Origin $http_origin; proxy_set_header X-Forwarded-For ""; access_log off; limit_req_status 429; '
            if group=="public-intake":extra='client_max_body_size 2k; limit_req zone=teyza_public_contact burst=8 nodelay; proxy_pass http://127.0.0.1:8793;'
            else:extra='client_max_body_size '+('10m' if a=='upload' else '4k')+'; limit_req zone=teyza_combined_evidence burst=12 nodelay; limit_conn teyza_combined_evidence_connections 3; limit_conn_status 429; proxy_pass http://unix:/run/teyza-public-evidence/evidence.sock:;'
            blocks.append('location = '+c.PREFIX+group+'/'+a+' { '+(c.OPEN if a=='final-status' else c.GUARD)+common+extra+' }')
    blocks += ['location = '+c.PREFIX+'public-evidence/card-start { return 503; }','location /admin/ { deny all; }']
    return ('\n'.join(blocks)+'\n').encode()
class ControllerTests(unittest.TestCase):
    def test_fixed_routes_only(self):
        old=fixture();new=c.config_plan(old)
        self.assertEqual(new,old.replace(c.GUARD.encode(),c.OPEN.encode()))
        self.assertEqual(c.config_plan(new),new)
        self.assertIn(b'card-start { return 503; }',new)
        self.assertIn(b'location /admin/ { deny all; }',new)
    def test_reject_unknown(self):
        for old in (fixture().replace(b'limit_req_status 429;',b'limit_req_status 400;',1),fixture().replace(c.GUARD.encode(),b'allow 192.0.2.1; deny all;',1),fixture().replace(b'client_max_body_size 2k;',b'client_max_body_size 20m;',1)):
            with self.assertRaises(RuntimeError):c.config_plan(old)
    def test_admin_upgrade(self):
        old=b'function resetRealReview(){\n old();\n}\n'
        cur=old.replace(b'old();',b'current();')
        new=cur.replace(b'current();',b'next();')
        base=b'// prefix\n'+old+b'// suffix\n'
        live=base.replace(old,cur)
        with patch.object(c,'LIVE_ADMIN_BASELINE',c.blob(c.norm(base))):
            updated=c.admin_upgrade(live,old,cur,new)
            self.assertEqual(updated,base.replace(old,new))
            self.assertEqual(c.admin_upgrade(updated,old,cur,new),updated)
            with self.assertRaises(RuntimeError):c.admin_upgrade(live+b'unknown',old,cur,new)
    def test_no_remote_stage(self):
        with patch.object(c.os,'geteuid',return_value=0),patch.dict(c.os.environ,{'SUDO_USER':c.USER}):
            with self.assertRaises(RuntimeError):c.stage_registration()
    def test_actual_pinned_sources(self):
        data=c.fetch_sources()
        self.assertNotEqual(c.sql_body(data['document-sql-old']),c.sql_body(data['document-sql-new']))
        self.assertIn(b'Viewed and accepted',data['document-ui'])
        self.assertIn(b'TEYZA_FINAL_REVIEW_FAILED',data['document-bridge-new'])
if __name__=='__main__':unittest.main()
