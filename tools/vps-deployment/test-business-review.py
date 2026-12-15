from pathlib import Path
import runpy,subprocess,sys
r=runpy.run_path('tools/vps-deployment/install-business-review.py')
def get(u,k):
    return r['pinned'](k,r['fetch'](u))
h,j=r['layout'](get(r['ADMIN']+'/admin/','html'),get(r['ADMIN']+r['OLD'],'js'))
web=r['registration'](get(r['FORM'],'web'))
base=r['fetch'](r['ADMIN']+'/admin/staff-v72.css')
assert r['APP'] in h and r['STYLE'] in h
assert r['UI'] in j
for name,code in [('admin.js',j),('claim.mjs',web),('ui.js',r['UI'])]:
    Path(name).write_text(code)
    subprocess.run(['node','--check',name],check=True)
Path('shell.html').write_text(h)
Path('base.css').write_bytes(base)
Path('review.css').write_text(r['THEME'])
Path('inbox.sql').write_text(r['SQL'])
# Check the real hook against a non-production gateway fixture.
raw="""const table={'/admin/staff-v72-seller-banking-v1.js':['app-seller-banking-v1.js','text/javascript; charset=utf-8']};
async function test(input,token){const id=await auth.session(token);let result;
if(input.referralOverview===true){result=1;}else throw Error('Invalid command');
if(!same(await auth.session(token),id))throw Error('Changed');return result;}"""
Path('stub.cjs').write_text(r['gateway'](raw))
subprocess.run(['node','--check','stub.cjs'],check=True)
