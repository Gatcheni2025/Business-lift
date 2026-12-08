"""Record actual signed QA capabilities without claiming store approval."""
import hashlib,json,os,sys
from pathlib import Path
import plistlib
out=Path('build/release');path=out/'release-manifest.json'
old=json.loads(path.read_text());platform=sys.argv[1]
assert os.environ.get('QA_SIGNING_ONLY')=='true'
assert old['platform']==platform and old['signing']=='signed'
assert old['productionBackendGateVerified'] is False and old['googleLogin'] is True
if platform=='ios':
    options=plistlib.loads(Path('ios/ExportOptions.plist').read_bytes())
    assert options['method']=='app-store-connect'
    assert options.get('testFlightInternalTestingOnly',False) is False
manifest={
 'platform':platform,'version':old['version'],'signing':'signed','commit':old['commit'],
 'releasePurpose':'commerce_qa_only','productionBackendGateVerified':False,'storeSubmissionPermitted':False,
 'testFlightInternalOnly':False,'uploadedToTestFlight':False,'deviceLoginVerified':False,'guestBrowsing':True,
 'mapboxEnabled':True,'directoryEndpoint':'https://api.teyza.co.za/v1/directory-search',
 'commerceEndpoint':'https://teyza.co.za/api/commerce/v1','vpsCommerceBuildFlag':True,
 'liveMerchantCatalogueEnabled':True,'cashOrdersEnabled':True,'orderTrackingEnabled':True,
 'featureAccessRequiresVerifiedBusinessEntitlement':True,
 'businessSignupUrl':'https://teyza.co.za/business-register.html',
 'businessApprovalStatusConnected':True,'approvedLocationFollowupWebsiteLink':True,
 'growthPaymentsOnWebsite':True,'sellingMonthlyCents':9900,'advertisingSevenDaysCents':2900,
 'customerCardSettlementEnabled':False,'automaticAdvertisingDebitsEnabled':False,'physicalDeviceCommerceVerified':False,
 'inAppDigitalSubscriptionPurchasesEnabled':False
}
for k in ('applicationId','bundleId','androidStoreVerification','apkAlignment16KiBChecked','verifiedPlayUploadCertificateSha256'):
    if k in old:manifest[k]=old[k]
for n in ('README-RELEASE.md','README-QA-ONLY.txt','README-INTERNAL-ONLY.txt','README-BETA.txt'):
    (out/n).unlink(missing_ok=True)
(out/'README-COMMERCE-QA.txt').write_text(
 'TEYZA SIGNED COMMERCE QA ONLY\n'
 'Live VPS merchant APIs, cash orders and order tracking are enabled in this candidate. '
 'Account sign-in, business eligibility and actual device checkout still require device testing. '
 'Website R99 selling and fixed-duration advertising use live Paystack: never test with a real payment without explicit seller consent. '
 'Automatic advertising debits and customer card settlement are not enabled. '
 'No public store submission or TestFlight upload was performed by this workflow.\n')
manifest['sha256']={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in out.iterdir() if p.is_file() and p!=path}
path.write_text(json.dumps(manifest,indent=2)+'\n')
