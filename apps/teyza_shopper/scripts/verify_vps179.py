"""Require a VPS-only Dart application and exclude native FlutterFire Messaging."""
from pathlib import Path
from zipfile import ZipFile
import sys, json
if len(sys.argv)==1:
    plugins=json.loads(Path('.flutter-plugins-dependencies').read_text())['plugins']
    for platform in ('ios','android'):
        assert not any(p['name']=='firebase_messaging' for p in plugins[platform])
    sys.exit()
for path in sys.argv[1:]:
    with ZipFile(path) as archive:
        bins=[n for n in archive.namelist() if n.endswith(('/libapp.so','/App.framework/App'))]
        assert bins, path
        for name in bins:
            app=archive.read(name)
            for domain in (b'cloudfunctions.net', b'.a.run.app', b'firestore.googleapis.com', b'firebase_messaging', b'notification_device_save'):
                if domain in app: raise SystemExit(f'Unexpected dependency {domain!r} in {name}')
            for marker in (b'teyza.co.za/api/commerce',b'identitytoolkit.googleapis.com'):
                assert marker in app, (name,marker)
            print('VPS and identity verified',name)
