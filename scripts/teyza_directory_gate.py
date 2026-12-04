"""Read-only production check for the pinned Teyza national business directory."""
import json
import re
from urllib.request import urlopen

BASE = 'https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces'
RELEASE = '2026-11-18.0'


def read(path):
    with urlopen(BASE + path, timeout=30) as response:
        return json.load(response)


def verify_directory(fetch=read):
    health = fetch('/health')
    if (health.get('service') != 'teyza-places' or health.get('ok') is not True
            or health.get('dataReady') is not True or health.get('provider') != 'overture_maps'
            or health.get('release') != RELEASE or health.get('directoryScope') != 'national'
            or health.get('rows') != 398712):
        raise ValueError('The reviewed national directory is unavailable.')
    # This route does not exist on the old Google service.
    page = fetch('/directory-search?lat=-29.8579&lon=31.0292&radius=20000&category=variety&scope=admin-local-v1&limit=1')
    entries = page.get('entries')
    if (page.get('ok') is not True or page.get('provider') != 'overture_maps'
            or page.get('release') != RELEASE or page.get('directoryScope') != 'national'
            or page.get('searchScope') != 'admin-local-v1'
            or not isinstance(entries, list) or len(entries) != 1
            or entries[0].get('origin') != 'overture_maps'
            or not re.fullmatch(r'ovt_[a-f0-9]{64}', entries[0].get('placeId', ''))):
        raise ValueError('The independent Durban directory search did not return a current listing.')


if __name__ == '__main__':
    verify_directory()
