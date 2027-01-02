"""Check app-only registration, published metadata and real local assets."""
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit
import json,subprocess,xml.etree.ElementTree as ET
ROOT=Path(__file__).resolve().parents[1]
PUBLIC=ROOT/'web/app-first/public'
# Local development may contain untracked, private Work backups or built bundles.
# Validate the Git-tracked website content that CI and release packaging use.
tracked_output=subprocess.check_output(
 ['git','-C',str(ROOT),'ls-files','-z','--','web/app-first/public'],
)
TRACKED_PUBLIC={ROOT/path for item in tracked_output.split(bytes([0])) if item
                for path in [Path(item.decode('utf-8'))]}
# Native agent sources are deployed by pinned VPS installers, not mirrored into
# the public marketing root. Keep an exact allowlist; no prefix exemptions.
# The two pre-native compatibility pages remain private VPS account pages.
NATIVE_PAGES=set(["agent-native-owner.html","agent-pilot-owner-evidence-v2.html","agent-pilot-owner-evidence-v3.html","agent-pilot-owner-evidence-v4.html","agent-pilot-owner-review-v5.html","agent-pilot-owner.html","agent-pilot-registration-evidence-v2.html","agent-pilot-registration-whatsapp-v1.html","agent-pilot-registration.html","agent-registration.html","agent-setup.html","agent-registration-owner.html","business-membership-activation.html"])
NATIVE_ASSETS=set(["assets/agent-native-wordmark.svg","assets/agent-registration.css","js/agent-assist-admin-native.mjs","js/agent-native-api.mjs","js/agent-native-evidence-capture.mjs","js/agent-native-evidence-capture.test.mjs","js/agent-native-existing-account.test.mjs","js/agent-native-owner-welcome.test.mjs","js/agent-native-owner.mjs","js/agent-native-pilot-owner-evidence-v2.mjs","js/agent-native-pilot-owner-evidence-v3.mjs","js/agent-native-pilot-owner-evidence-v4.mjs","js/agent-native-pilot-owner-review-v5.mjs","js/agent-native-release-owner-v1.mjs","js/agent-native-release-registration-v1.mjs","js/agent-native-pilot-owner.mjs","js/agent-native-pilot-registration-evidence-v2.mjs","js/agent-native-pilot-registration-evidence-v3.mjs","js/agent-native-pilot-registration-whatsapp-v1.mjs","js/agent-native-pilot-registration.mjs","js/agent-native-registration.mjs","js/agent-native-setup.mjs","js/agent-assist-admin.mjs","js/agent-registration.mjs","js/agent-registration-owner.mjs","js/business-membership-activation.mjs"])
NATIVE_LOGOS={'/assets/agent-native-wordmark.svg','/assets/app/wordmark.svg'}
def native_logo_dimensions(src):
 if src not in NATIVE_LOGOS:return False
 svg=ET.fromstring((PUBLIC/src.lstrip('/')).read_text(encoding='utf-8'))
 return svg.tag=='{http://www.w3.org/2000/svg}svg' and svg.get('viewBox')=='0 0 1280 370' and 'header img{width:120px;height:40px}' in (PUBLIC/'assets/agent-registration.css').read_text(encoding='utf-8')
class Page(HTMLParser):
 def __init__(self,native=False,legacy_checkout=False):super().__init__();self.native=native;self.legacy_checkout=legacy_checkout;self.links=[];self.meta={};self.headings=0;self.schemas=[];self.in_schema=False;self.buffer='';self.canonical=None
 def handle_starttag(self,tag,attrs):
  a=dict(attrs)
  if tag in ('a','link','img','script'):
   u=a.get('src',a.get('href',''));self.links.append(u)
   if self.native and not u:
    dynamic_whatsapp=tag=='a' and a.get('id')=='whatsapp' and a.get('target')=='_blank' and a.get('rel')=='noopener noreferrer'
    dynamic_checkout=self.legacy_checkout and tag=='a' and a.get('id')=='checkout' and 'hidden' in a and a.get('rel')=='noopener noreferrer'
    assert dynamic_whatsapp or dynamic_checkout,'Unexpected empty native resource'
  if tag=='img':
   assert a.get('alt'),'Missing image accessibility'
   # Business growth uploads have a hidden, empty image until a user selects a file.
   assert (a.get('width') and a.get('height')) or (self.native and native_logo_dimensions(a.get('src'))) or (a.get('id')=='previewImage' and 'hidden' in a and not a.get('src')),'Missing image dimensions'
  if tag=='meta':self.meta[a.get('name',a.get('property'))]=a.get('content')
  if tag=='link' and a.get('rel')=='canonical':self.canonical=a.get('href')
  if tag=='h1':self.headings+=1
  if tag=='script' and a.get('type')=='application/ld+json':self.in_schema=True;self.buffer=''
 def handle_data(self,data):
  if self.in_schema:self.buffer+=data
 def handle_endtag(self,tag):
  if tag=='script' and self.in_schema:self.schemas.append(json.loads(self.buffer));self.in_schema=False
for p in PUBLIC.glob('*.html'):
 if p not in TRACKED_PUBLIC:continue
 page=Page(p.name in NATIVE_PAGES,p.name=='business-membership-activation.html');text=p.read_text(encoding='utf-8');page.feed(text)
 if p.name in NATIVE_PAGES:
  assert page.meta.get('robots')=='noindex,nofollow' and page.meta.get('referrer')=='no-referrer',p.name
  assert page.headings==1 and '<form' in text and 'type="module"' in text,p.name
  assert '/assets/agent-registration.css' in page.links,p.name
  assert not any(x in text.lower() for x in ('checkout.paystack.com','<iframe','analytics')),p.name
  for u in page.links:
   if u in ('','/','mailto:support@teyza.co.za'):continue
   assert u.startswith('/') and not u.startswith('//') and (PUBLIC/u.lstrip('/')).is_file(),(p.name,u)
   assert u.lstrip('/') in NATIVE_PAGES|NATIVE_ASSETS or u in NATIVE_LOGOS,(p.name,u)
  continue
 if p.name in ('a.html','i.html'):
  target={'a.html':'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye','i.html':'https://apps.apple.com/za/app/teyza/id6827037733'}[p.name]
  assert page.meta.get('robots')=='noindex,nofollow' and page.meta.get('referrer')=='no-referrer' and target in page.links and page.headings==1 and '<script' not in text and ('0;url='+target) in text,p.name
  continue
 if p.name in ('business-listing.html','business-listing-pay.html'):
  assert page.meta.get('robots')=='noindex,nofollow' and page.meta.get('referrer')=='no-referrer',p.name
  assert page.headings==1 and '<form' not in text,p.name
  if p.name=='business-listing.html':
   assert '<script' not in text,p.name
   assert all(v in text for v in ['R99 per month','R1,188','14 days','12 calendar months','listing-12m-complimentary-v1-20261204','enhanced-listing-card-verification-v1-20261203','complimentary enhanced-listing campaign and paid checkout are separate','Paid enrollment is available only to eligible verified new business owners when the paid intake is open','No card or automatic paid renewal','Statutory cancellation']),p.name
   assert not any(u in page.links for u in ('/pay','/business-listing-pay.html')),p.name
   assert 'checkout.paystack.com' not in text,p.name
  else:
   assert '/js/enhanced-listing-web.mjs' in page.links and 'type="module"' in text,p.name
   assert '/business-listing.html' in page.links and 'checkout.paystack.com' not in text,p.name
   assert all('id="'+v+'"' in text for v in ('google','apple','facebook','own','agree','checkout','refresh','cancel')),p.name
   assert 'id="checkout" type="button" disabled' in text,p.name
  for u in page.links:
   if u.startswith('/'):assert (PUBLIC/u.lstrip('/')).exists() or u in ['/privacy.html','/terms.html'],(p.name,u)
  continue
 if p.name=='business-register.html':
  # Independent business account candidate; do not replace app registration,
  # marketing redirects or either original approved payment source.
  assert page.meta.get('robots')=='noindex,nofollow' and page.meta.get('referrer')=='no-referrer',p.name
  assert page.headings==2 and 'id="workspace" class="workspace" hidden' in text,p.name
  assert all('id="'+x+'"' in text for x in ['registerForm','identityForm','otpForm','completeForm','listingCancel','sellingManage','documentList']),p.name
  assert all(x not in text for x in ['checkout.paystack.com','<iframe','analytics']),p.name
  for u in page.links:
   route=urlsplit(u)
   if u.startswith('/') and route.path!='/':assert (PUBLIC/route.path.lstrip('/')).exists() or route.path in ['/pay','/privacy.html','/terms.html','/data-deletion.html'],(p.name,u)
  continue
 if p.name=='claim.html':
  assert page.meta.get('robots')=='noindex,nofollow' and page.meta.get('referrer')=='no-referrer',p.name
  assert page.headings==1 and '<form' not in text and 'type="module"' in text,p.name
  assert 'https://apps.apple.com/za/app/id6827037733' in page.links and 'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye' in page.links,p.name
  assert 'teyza://open' in page.links and '/js/listing-claim.mjs' in page.links,p.name
  assert (PUBLIC/'js/listing-claim.mjs').exists() and 'analytics' not in text.lower(),p.name
  continue
 if p.name=='order-payment-return.html':
  assert page.meta.get('robots')=='noindex,nofollow' and page.meta.get('referrer')=='no-referrer',p.name
  assert page.headings==1 and 'teyza://open' in page.links and '<form' not in text,p.name
  assert 'This page does not confirm a charge.' in text,p.name
  continue
 if p.name in ["business-growth.html","business-growth-v3.html","business-registration-entry.html","business-registration-form.html","business-registration-pilot.html","business-registration-public.html","business-registration-real.html","referral.html","agent-owner-entry-127.html"]:
  # These deliberately scoped account/entry pages are not marketing pages.
  # Require non-indexing and validate checked-in local resources without
  # forcing account forms to obey public marketing-page restrictions.
  assert 'noindex' in page.meta.get('robots','').split(','),p.name
  if p.name.startswith('business-registration-') or p.name in ('referral.html','agent-owner-entry-127.html'):
   assert page.meta.get('referrer')=='no-referrer',p.name
  assert page.headings==1,p.name
  for u in page.links:
   route=urlsplit(u)
   if not route.scheme and not route.netloc and route.path not in ('','/'):
    local=route.path.lstrip('/').removeprefix('./')
    assert (PUBLIC/local).is_file() or route.path in ['/pay','/privacy.html','/terms.html','/data-deletion.html','/admin'],(p.name,u)
  continue
 if p.name in ['agents.html','work.html','owner-confirm.html']:
  assert 'https://apps.apple.com/za/app/id6827037733' in page.links and 'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye' in page.links,p.name
  assert not any(u.startswith('/download.html') for u in page.links),p.name
 if p.name in ['work.html','owner-confirm.html','pay.html']:
  assert page.meta.get('robots')=='noindex,nofollow',p.name
  assert 'type="module"' in text,p.name
  if p.name=='pay.html':
   # Google, Facebook, Apple are the primary sign-in methods; existing
   # email-only sellers retain a collapsed, explicit legacy sign-in so that
   # they can link another provider without losing the original Firebase UID.
   assert '<details id="webLegacyAccess"' in text and 'id="webEmailForm"' in text,p.name
   assert all('id="'+value+'"' in text for value in (
       'webGoogle','webFacebook','webApple','webShopUid','webCheckout')),p.name
   assert text==(PUBLIC/'pay/index.html').read_text(encoding='utf-8'),'Pay clean-url alias has diverged'
  else:
   assert '<form' in text,p.name
  continue
 assert page.headings==1,p.name
 assert page.meta['description'] and page.canonical.startswith('https://teyza.co.za/'),p.name
 assert page.meta.get('og:image')=='https://teyza.co.za/assets/app/social-preview.jpg'
 if p.name=='seller-subscriptions.html':
  # Informational plans refer to the separate web-only /pay checkout portal.
  assert 'href="/pay"' in text
  assert 'id="webCheckout"' not in text
  assert 'seller-web-billing.mjs' not in text
  assert not any(s in text for s in ['data-open-register','landing-auth.js','auth=register']),p.name
 else:
  assert not any(s in text for s in ['data-open-register','landing-auth.js','<form','auth=register']),p.name
 for u in page.links:
  route=urlsplit(u)
  if u.startswith('/') and route.path!='/':assert (PUBLIC/route.path.lstrip('/')).exists() or route.path in ['/privacy.html','/terms.html','/data-deletion.html','/admin'],(p.name,u)
  if 'apps.apple.com' in u:assert u=='https://apps.apple.com/za/app/id6827037733',(p.name,u)
  if 'play.google.com/store/apps/details' in u:assert u=='https://play.google.com/store/apps/details?id=com.asiyedriver.asiye',(p.name,u)
 if p.name=='index.html':
  assert page.schemas and 'aggregateRating' not in text
  assert 'actual' in text.lower() and 'class="p-hero"' in text
  assert 'p-cta-band' in text and 'p-feature-grid' in text
  assert 'Field team' not in text and 'href="/agents.html"' not in text
  assert 'Get the Teyza app ↗' not in text
  assert 'https://apps.apple.com/za/app/id6827037733' in page.links
  assert 'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye' in page.links
  assert 'iPhone release coming soon' not in text
 if p.name=='download.html':
  assert 'https://apps.apple.com/za/app/id6827037733' in page.links
  assert 'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye' in page.links
  assert 'App Store release coming soon' not in text
sitemap=ET.fromstring((PUBLIC/'sitemap.xml').read_text(encoding='utf-8'))
urls=[e.text for e in sitemap.iter('{http://www.sitemaps.org/schemas/sitemap/0.9}loc')]
assert len(urls)==len(set(urls))==9
assert not any('/agents.html' in u or '/work-privacy.html' in u for u in urls)
assert not any(u.endswith('/work.html') or 'owner-confirm' in u for u in urls)
assert not any('register' in u or 'admin' in u or 'claim.html' in u or 'business-listing' in u for u in urls)
assert 'Sitemap: https://teyza.co.za/sitemap.xml' in (PUBLIC/'robots.txt').read_text(encoding='utf-8')
for p in PUBLIC.rglob('*'):
 if p.is_file() and p in TRACKED_PUBLIC:
  relative=p.relative_to(PUBLIC)
  if relative.as_posix() in NATIVE_PAGES|NATIVE_ASSETS:continue
  # Dedicated /pay is deployed from the scoped Hosting overlay only.
  # All existing root-mirrored marketing pages remain parity checked.
  if relative in [Path('pay.html'),Path('claim.html'),Path('business-listing.html'),Path('business-listing-pay.html'),Path('js/enhanced-listing-web.mjs'),Path('a.html'),Path('i.html'),Path('js/listing-claim.mjs'),Path('business-register.html'),Path('assets/business-account.css'),Path('js/business-account.mjs'),Path('js/business-account-core.mjs')] or relative.parts[0]=='pay':continue
  # Account, registration, growth and referral sources belong solely to the
  # separately scoped Hosting overlay. Keep this explicit allowlist; shared
  # marketing assets and pages still require exact root/mirror parity.
  if relative.as_posix() in ["assets/business-growth-v3.css","assets/business-growth.css","business-growth-v3.html","business-growth.html","business-registration-entry.css","business-registration-entry.html","business-registration-form.css","business-registration-form.html","business-registration-pilot.html","business-registration-public.html","business-registration-real.css","business-registration-real.html","js/business-growth-auth.mjs","js/business-growth-v3.mjs","js/business-growth.mjs","js/referral-entry.js","js/referral-entry.test.cjs","js/registration-business-pilot.test.mjs","js/registration-claim.mjs","js/registration-claim.test.mjs","js/registration-completion-pilot.mjs","js/registration-evidence-location-pilot.mjs","js/registration-evidence-location-pilot.test.mjs","js/registration-firebase.mjs","js/registration-form-model.mjs","js/registration-form-model.test.mjs","js/registration-form.mjs","js/registration-identity-pilot-model.mjs","js/registration-identity-pilot-model.test.mjs","js/registration-identity-pilot.mjs","js/registration-pilot-firebase.mjs","js/registration-public-contact.mjs","js/registration-public-contact.test.mjs","js/registration-public-evidence.mjs","js/registration-public-evidence.test.mjs","js/registration-public-identity.mjs","js/registration-real-entry.mjs","js/registration-real-entry.test.mjs","js/registration-real-evidence-gps-v2.mjs","js/registration-real-evidence.mjs","js/registration-real-evidence.test.mjs","js/registration-real-identity.mjs","js/registration-whatsapp-pilot.test.mjs","js/registration-wizard.mjs","js/registration-wizard.test.mjs","referral.css","referral.html","agent-owner-entry-127.html","js/agent-owner-entry-127.mjs","js/agent-owner-entry-127.test.mjs"]:continue
  if relative==Path('work.html'):
   # The public app-first Work overlay is deliberately map-enabled while the
   # root Work entry is independently managed. Do not force-copy either page:
   # doing so could replace a newer React-based workspace in deployment.
   overlay=p.read_text(encoding='utf-8')
   # Validate the committed root entry rather than an uncommitted local
   # React Work replacement. The latter is not part of this PR or deployment.
   root_work=subprocess.check_output(
    ['git','-C',str(ROOT),'show','HEAD:work.html'],
   ).decode('utf-8')
   for name,page in [('overlay',overlay),('root',root_work)]:
    assert 'noindex,nofollow' in page,(name,'Work must stay private')
    assert all(marker in page for marker in ('id="google"', 'id="apple"', 'id="facebook"', 'id="applyForm"')),(name,'Work sign-in or application controls missing')
    assert all(marker not in page for marker in ('id="loginForm"', 'id="signInPhone"', 'id="resetPassword"')),(name,'Legacy Work sign-in is visible')
    assert '/work-privacy.html' in page,(name,'Work privacy notice missing')
   assert '/assets/agent-map-first.css' in overlay,'Map-first Work overlay missing stylesheet'
   assert '/js/work.js' in overlay,'Map-first Work overlay missing authenticated script'
   continue
  assert p.read_bytes()==(ROOT/relative).read_bytes(),p
print('Marketing pages, links, image metadata, JSON-LD, sitemap, registration removal and root/overlay parity pass.')
