from pathlib import Path
import runpy,subprocess
r=runpy.run_path('tools/vps-deployment/install-business-review.py')
photos=runpy.run_path('tools/vps-deployment/install-profile-pictures.py')
fetch=r['fetch']
h=fetch(r['ADMIN']+'/admin/').decode()
j=fetch(r['ADMIN']+r['APP']).decode()
theme=fetch(r['ADMIN']+r['STYLE']).decode()
web=fetch(r['FORM']).decode()
assert 'Selected in the Teyza app' in web and r['APP'] in h and r['STYLE'] in h
if photos['ADMIN_JS'] not in j:
    j,theme=photos['render'](j,theme)
assert photos['ADMIN_JS'] in j and '#business-photos canvas' in theme
ui=j[j.index('// Lives inside the existing signed-in staff bundle.'):]
base=fetch(r['ADMIN']+'/admin/staff-v72.css')
p=Path('services/teyza-vps-registration/benefits')
Path('actions.cjs').write_bytes((p/'actions.cjs').read_bytes())
for name,code in [('admin.js',j),('claim.mjs',web),('ui.js',ui),('test-server.cjs',photos['service']((p/'server.cjs').read_text()))]:
    Path(name).write_text(code)
    subprocess.run(['node','--check',name],check=True)
Path('shell.html').write_text(h)
Path('base.css').write_bytes(base)
Path('review.css').write_text(theme)
Path('inbox.sql').write_text(r['SQL'])
Path('pictures.sql').write_text(photos['SQL'])
instant=runpy.run_path('tools/vps-deployment/install-profile-pictures-instant.py')
Path('instant-pictures.sql').write_text(instant['SQL'])
p=Path('services/teyza-vps-registration/commerce')
s=(p/'010_public_business_photos.sql').read_text()
t=(p/'017_public_profile_studio.sql').read_text()
Path('test-existing-photos.sql').write_text(s[s.index('CREATE TABLE'):s.rindex('COMMIT;')]+t[t.index('CREATE FUNCTION teyza_registration.admin_public_storefront'):t.index('REVOKE ALL ON FUNCTION')])
raw="""const table={'/admin/staff-v72-seller-banking-v1.js':['app-seller-banking-v1.js','text/javascript; charset=utf-8']};
async function test(input,token){const id=await auth.session(token);let result;
if(input.referralOverview===true){result=1;}else throw Error('Invalid command');
if(!same(await auth.session(token),id))throw Error('Changed');return result;}"""
Path('stub.cjs').write_text(photos['gateway'](r['gateway'](raw)))
subprocess.run(['node','--check','stub.cjs'],check=True)
