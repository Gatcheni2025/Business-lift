"""Compare the publicly served signup, account and admin UI to build 117. No sign-in or submission."""
import runpy
from pathlib import Path
import hashlib
release=runpy.run_path(str(Path(__file__).with_name('install-membership-117.py')))
checks={
    'business-registration-public.html':('Business Listing at R59','Business Plus','R0 today'),
    'registration-real-evidence.mjs':('Continue to card setup · R0 today','api.savePlan(selected)','Business Plus'),
    'registration-public-evidence.mjs':('savePlan:','za-membership-59-v1'),
    'registration-public-identity.mjs':('f.membership','m.checkoutUrl','manageMembership'),
    'admin-public-review-ui-gps-v2.js':('showPayment(','row.membership','First payment R59')
}
for name,url in release['URLS'].items():
    raw=release['get'](url)
    body=raw.decode()
    expected=checks[name]
    print(name, hashlib.sha256(raw).hexdigest()[:16],
        'membership 117 controls present' if all(k in body for k in expected) else 'membership 117 controls absent')
    if name=='business-registration-public.html':
        print('Live welcome voucher offer:', 'R1,188 VOUCHER' in body, '12 months free:', '12 months FREE' in body)
    if name=='registration-real-evidence.mjs':
        print('Live R0 submit with plan:', 'Continue to card setup · R0 today' in body, 'Card setup during signup:', 'api.startCard(' in body)
print('Read-only public checks. No access to merchant, delivery or private billing state.')
