import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('fix',Path(__file__).with_name('fix-pilot-csp.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
BASE="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';"
class Tests(unittest.TestCase):
    def test_replaces_only_required_directives(self):
        before=m.parse_policy(BASE)
        after=m.parse_policy(m.pilot_policy(BASE))
        for n in before:
            if n not in ('connect-src','frame-src','script-src'):self.assertEqual(before[n],after[n])
        self.assertEqual(after['connect-src'],["'self'",*m.AUTH_CONNECT])
        self.assertEqual(after['script-src'],["'self'",*m.AUTH_SCRIPT])
        self.assertEqual(after['frame-src'],[m.AUTH])
        self.assertNotIn('*',after['connect-src'])
        self.assertNotIn("'unsafe-inline'",after['script-src'])
    def test_exact_location_and_security_header_inheritance(self):
        original='server { add_header Content-Security-Policy "'+BASE+'" always;\n'+m.LOCATION+'\nlocation / { try_files $uri =404; } }'
        headers={'content-security-policy':[BASE],'x-frame-options':['DENY'],'strict-transport-security':['max-age=31536000'],'cross-origin-opener-policy':['same-origin'],'content-type':['text/html'],'date':['today']}
        updated,target=m.build_patch(original,headers)
        self.assertIn('expires off;',updated)
        self.assertIn('add_header x-frame-options "DENY" always;',updated)
        self.assertIn('add_header strict-transport-security "max-age=31536000" always;',updated)
        self.assertIn('add_header cross-origin-opener-policy "same-origin-allow-popups" always;',updated)
        self.assertIn('add_header Content-Security-Policy "'+BASE+'" always;',updated)
        self.assertEqual(target['cache-control'],['no-store, max-age=0'])
        self.assertNotIn('date',target)
        self.assertIn('location / { try_files $uri =404; }',updated)
        with self.assertRaises(RuntimeError):m.build_patch(updated,headers)
        with self.assertRaises(RuntimeError):m.build_patch(original,{'content-security-policy':[BASE,BASE]})
    def test_header_parser(self):
        status,h=m.parse_headers('HTTP/1.1 200 OK\r\nContent-Security-Policy: '+BASE+'\r\nX-Frame-Options: DENY\r\n\r\n')
        self.assertEqual(status,200);self.assertEqual(h['content-security-policy'],[BASE])
    def test_reject_dynamic_or_unexpected_policy(self):
        with self.assertRaises(RuntimeError):m.pilot_policy("connect-src 'self';")
        with self.assertRaises(RuntimeError):m.header_value('$request_uri')
if __name__=='__main__':unittest.main()
