"""Replace generic release metadata with truthful directory-preview evidence."""
import hashlib
import json
import sys
from pathlib import Path

out = Path('build/release')
path = out / 'release-manifest.json'
old = json.loads(path.read_text())
platform = sys.argv[1]
if old.get('platform') != platform or old.get('signing') != 'signed':
    raise SystemExit('Expected a signed preview artifact.')
if old.get('productionBackendGateVerified') is not False:
    raise SystemExit('Preview must not claim production readiness.')
manifest = {
    'platform': platform, 'version': old['version'], 'signing': old['signing'],
    'commit': old['commit'], 'releasePurpose': 'directory_internal_preview_only',
    'productionBackendGateVerified': False, 'storeSubmissionPermitted': False,
    'guestBrowsing': True, 'mapboxEnabled': True,
    'directoryEndpoint': 'https://api.teyza.co.za/v1/directory-search',
    'productionFirebaseAccountsAndDataUsed': False,
    'accountLoginEnabled': False, 'liveMerchantCatalogueEnabled': False,
    'ordersEnabled': False, 'chatEnabled': False, 'paymentsEnabled': False,
    'inAppDigitalSubscriptionPurchasesEnabled': False,
    'testFlightInternalOnly': platform == 'ios',
    'deviceLoginVerified': False, 'devicePaymentVerified': False,
}
for key in ('applicationId','bundleId','androidStoreVerification',
            'apkAlignment16KiBChecked','verifiedPlayUploadCertificateSha256'):
    if key in old:
        manifest[key] = old[key]
for name in ('README-RELEASE.md','README-QA-ONLY.txt'):
    (out / name).unlink(missing_ok=True)
(out/'README-INTERNAL-ONLY.txt').write_text(
    'TEYZA INTERNAL DIRECTORY PREVIEW ONLY\n'
    'The production backend is not verified. No account, live catalogue, chat, '
    'booking, order or payment functions are connected in this preview.\n'
    'Do not submit the Android AAB to a public Play track. iOS export is '
    'restricted to TestFlight Internal Only. Do not distribute externally.\n')
manifest['sha256'] = {f.name:hashlib.sha256(f.read_bytes()).hexdigest()
                      for f in out.iterdir() if f.is_file() and f != path}
path.write_text(json.dumps(manifest,indent=2)+'\n')
