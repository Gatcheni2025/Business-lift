import unittest
from teyza_directory_gate import RELEASE, verify_directory


class DirectoryReleaseTest(unittest.TestCase):
    def setUp(self):
        self.health = dict(service='teyza-places', ok=True, dataReady=True, rows=398712,
                           provider='overture_maps', release=RELEASE, directoryScope='national')
        self.page = dict(ok=True, provider='overture_maps', release=RELEASE,
                         directoryScope='national', searchScope='admin-local-v1',
                         entries=[dict(origin='overture_maps', placeId='ovt_' + 'a' * 64)])
        self.paths = []

    def fetch(self, path):
        self.paths.append(path)
        return self.health if path == '/health' else self.page

    def test_checks_real_listing_using_directory_only_route(self):
        verify_directory(self.fetch)
        self.assertEqual(self.paths[0], '/health')
        self.assertTrue(self.paths[1].startswith('/directory-search?'))

    def test_legacy_and_pilot_services_stop_before_search(self):
        for field, value in [('provider', 'firebase-functions'), ('directoryScope', 'pilot'), ('rows', 0)]:
            with self.subTest(field=field):
                original = self.health[field]
                self.health[field] = value
                self.paths.clear()
                with self.assertRaises(ValueError):
                    verify_directory(self.fetch)
                self.assertEqual(self.paths, ['/health'])
                self.health[field] = original

    def test_empty_directory_fails_even_with_healthy_metadata(self):
        self.page['entries'] = []
        with self.assertRaises(ValueError):
            verify_directory(self.fetch)


if __name__ == '__main__':
    unittest.main()
