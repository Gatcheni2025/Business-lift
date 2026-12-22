import importlib.util, pathlib, unittest
spec=importlib.util.spec_from_file_location('recover',pathlib.Path(__file__).with_name('install-public-catalogue-recovery-152.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
 def probe(self,*responses):
  it=iter(responses)
  return lambda _:next(it)
 def test_reload_race(self):
  self.assertEqual(m.wait_http('https://teyza.co.za/api/supplier-catalogue-v1.json',{'entries':[]},probe=self.probe((404,b''),(502,b''),(200,b'{"entries":[]}')),sleep=lambda _:None),b'{"entries":[]}')
 def test_wrong_json_or_html_not_accepted(self):
  with self.assertRaisesRegex(RuntimeError,'body did not match'):
   m.wait_http('https://teyza.co.za/api/test',{'entries':[]},attempts=2,probe=self.probe((200,b'<html>'),(200,b'{"entries":[1]}')),sleep=lambda _:None)
 def test_http_error_shown_not_hidden(self):
  with self.assertRaisesRegex(RuntimeError,'HTTP 403'):
   m.wait_http('https://teyza.co.za/api/test',attempts=1,probe=self.probe((403,b'private body')))
 def test_redirect_not_success(self):
  with self.assertRaisesRegex(RuntimeError,'HTTP 301'):
   m.wait_http('https://teyza.co.za/api/test',attempts=1,probe=self.probe((301,b'')))
if __name__=='__main__':unittest.main()
