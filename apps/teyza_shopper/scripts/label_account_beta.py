"""Truthful scope evidence for signed account + discovery beta."""
import hashlib
import json
import sys
from pathlib import Path
import plistlib
out=Path('build/release')
path=out/'release-manifest.json'
old=json.loads(path.read_text())
platform=sys.argv[1]
assert old['platform']==platform and old['signing']=='signed'
assert old['productionBackendGateVerified'] is False
assert old['googleLogin'] is True
if platform=='ios':
    options=plistlib.loads(Path('ios/ExportOptions.plist').read_bytes())
    assert options['method']=='app-store-connect'
    assert options.get('testFlightInternalTestingOnly',False) is False
manifest={
 'platform':platform,'version':old['version'],'signing':'signed','commit':old['commit'],
 'releasePurpose':'account_discovery_beta','productionBackendGateVerified':False,
 'storeSubmissionPermitted':False,'testFlightInternalOnly':False,
 'guestBrowsing':True,'mapboxEnabled':True,'directoryEndpoint':'https://api.teyza.co.za/v1/directory-search',
 'firebaseAuthentication':True,'googleLogin':True,'appleLoginImplemented':platform=='ios',
 'facebookLoginConfigured':True,'deviceLoginVerified':False,
 'businessSignupUrl':'https://teyza.co.za/business-register.html',
 'websiteRegistrationSubmissionVerified':False,'businessApprovalStatusConnected':False,
 'liveMerchantCatalogueEnabled':False,'ordersEnabled':False,'chatEnabled':False,'paymentsEnabled':False,
 'inAppDigitalSubscriptionPurchasesEnabled':False,
}
for k in ('applicationId','bundleId','androidStoreVerification','apkAlignment16KiBChecked','verifiedPlayUploadCertificateSha256'):
    if k in old:manifest[k]=old[k]
for n in ('README-RELEASE.md','README-QA-ONLY.txt','README-INTERNAL-ONLY.txt'):
    (out/n).unlink(missing_ok=True)
(out/'README-BETA.txt').write_text(
 'TEYZA SIGNED ACCOUNT AND DISCOVERY BETA\n'
 'Native social sign-in and live VPS directory. Business signup links to the website; '
 'registration submission, approval lookup, merchant services and payments are not connected.\n'
 'Device sign-in has not been verified by this packaging step. Standard TestFlight export; '
 'external testing requires Apple processing and applicable beta review. '
 'Do not submit this build to a public store track.\n')
manifest['sha256']={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in out.iterdir() if p.is_file() and p!=path}
path.write_text(json.dumps(manifest,indent=2)+'\n')
