import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('verify',Path(__file__).with_name('verify-pilot-invitation.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def test_empty_http_body(self):
        self.assertEqual(m.split_http('\n404'),(404,''))
        self.assertEqual(m.split_http('{"ok":true}\n200'),(200,'{"ok":true}'))
        self.assertEqual(m.split_http('hello\nworld\n503'),(503,'hello\nworld'))
    def test_key_not_in_process_arguments(self):
        key='a'*64
        with patch.object(m,'run',return_value='{}\n200') as run:
            m.request('https://teyza.co.za'+m.PATH,key,True)
            args,data=run.call_args.args
            self.assertNotIn(key,' '.join(args))
            self.assertIn(key,data)
    def test_failure_label_contains_only_status(self):
        with patch.object(m,'request',return_value=(404,'secret response')):
            with self.assertRaisesRegex(RuntimeError,'LOOPBACK rejected valid invitation'):
                m.verify('LOOPBACK','http://127.0.0.1', 'a'*64)
if __name__=='__main__':unittest.main()
