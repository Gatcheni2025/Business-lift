"""Require a VPS-only Dart application and exclude native FlutterFire Messaging."""
from pathlib import Path
from zipfile import ZipFile
import sys, json
if sys.argv[1:]==['manifest']:
    p=Path('build/release/release-manifest.json')
    j=json.loads(p.read_text())
    assert j['version']=='1.0.158+180' and j['signing']=='signed' and j['releasePurpose']=='production_candidate'
    j.pop('mobileBackendVersionRequired',None)
    j.update(agentCommerceEnabled=False,agentPilotCertified=False,commerceBackend='Teyza VPS',
             checkoutCountries=['ZA'],firebaseScope='authentication',productionFirebaseAccountsAndData=False,
             pushAppConfigured=False,sellerNotificationsImplemented=False,storeSubmitted=False)
    p.write_text(json.dumps(j,indent=2)+chr(10))
    sys.exit()
if len(sys.argv)==1:
    packages=json.loads(Path('.dart_tool/package_config.json').read_text())['packages']
    names={p['name'] for p in packages}
    assert {'firebase_core','firebase_auth'} <= names
    assert not any(n.startswith('firebase_messaging') for n in names)
    print('Firebase Auth present and messaging absent in resolved dependencies.')
    sys.exit()
for path in sys.argv[1:]:
    with ZipFile(path) as archive:
        bins=[n for n in archive.namelist() if n.endswith(('/libapp.so','/App.framework/App'))]
        assert bins, path
        for name in bins:
            app=archive.read(name)
            for domain in (b'cloudfunctions.net', b'.a.run.app', b'firestore.googleapis.com', b'firebase_messaging', b'notification_device_save', b'native_selling_start', b'native_business_status', b'native_billing_begin'):
                if domain in app: raise SystemExit(f'Unexpected dependency {domain!r} in {name}')
            for marker in (b'teyza.co.za/api/commerce',b'identitytoolkit.googleapis.com'):
                assert marker in app, (name,marker)
            print('VPS and identity verified',name)
