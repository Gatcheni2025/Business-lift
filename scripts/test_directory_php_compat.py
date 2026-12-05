"""Exercise the old PHP URLs on localhost without following any redirects."""
import http.client
import pathlib
import socket
import subprocess
import time
import unittest
from urllib.parse import parse_qs, urlsplit


class DirectoryBridge(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = pathlib.Path(__file__).resolve().parents[1]
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            cls.port = probe.getsockname()[1]
        server = subprocess.Popen(['php', '-S', f'127.0.0.1:{cls.port}', '-t', str(root)],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        def stop():
            server.terminate()
            server.wait(timeout=5)
        cls.addClassCleanup(stop)
        for _ in range(100):
            try:
                with socket.create_connection(('127.0.0.1', cls.port), timeout=.1):
                    return
            except OSError:
                if server.poll() is not None:
                    break
                time.sleep(.05)
        raise RuntimeError('Local PHP server did not start')

    def fetch(self, path, method='GET'):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=4)
        try:
            conn.request(method, '/api/' + path)
            reply = conn.getresponse()
            reply.read()
            return reply.status, reply.getheader('Location')
        finally:
            conn.close()

    def test_search_uses_only_fixed_directory_and_supported_parameters(self):
        status, target = self.fetch('shopper-discover.php?lat=-29.85&lon=31.02&category=variety&q=Test%20Store&key=discard&url=discard')
        self.assertEqual(status, 307)
        url = urlsplit(target)
        self.assertEqual((url.scheme, url.netloc, url.path), ('https', 'us-central1-business-lift-3c19c.cloudfunctions.net', '/teyzaPlaces/directory-search'))
        self.assertEqual(parse_qs(url.query), {'lat': ['-29.85'], 'lon': ['31.02'], 'category': ['variety'], 'q': ['Test Store']})

    def test_old_photos_and_invalid_search_never_redirect(self):
        self.assertEqual(self.fetch('shopper-place-photo.php?ref=historical'), (410, None))
        self.assertEqual(self.fetch('shopper-discover.php?area=Durban'), (400, None))
        self.assertEqual(self.fetch('shopper-discover.php?lat=40&lon=31'), (400, None))
        self.assertEqual(self.fetch('shopper-discover.php', 'POST'), (405, None))


if __name__ == '__main__':
    unittest.main()
