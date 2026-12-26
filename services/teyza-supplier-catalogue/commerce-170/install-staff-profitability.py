#!/usr/bin/python3
import os,sys,stat,tempfile,shutil,subprocess,json,time,pwd,grp
from pathlib import Path as P
import re
def once(s,a,b):
 if s.count(a)!=1:raise ValueError('Unexpected site version near '+a[:45])
 return s.replace(a,b,1)
def client(s,script):
 s=once(s,"function reset(message=''){","function reset(message=''){profit170Close();")
 s=once(s,'function show(panel,title){','function show(panel,title){profit170Close();')
 s=once(s,"$('heading').textContent=title;","$('heading').textContent=title;if(panel==='profitability-170')void profit170Open();")
 s=once(s,"['supplier-catalogue-145','Supplier catalogue'],","['supplier-catalogue-145','Supplier catalogue'],['profitability-170','Profitability'],")
 s=once(s,'buildNav();syncAdminIdleControls();','buildNav();syncAdminIdleControls();profit170Link();')
 return once(s,'function supplier145Close(){','\n'+script+'\nfunction supplier145Close(){')
def gateway(s,addition):
 marker="   }else if(req.method==='POST'&&['/admin/supplier-catalogue/summary'"
 assert 'requireAdmin(id);' in s and 'same(await auth.session(token),id)' in s
 return once(s,marker,addition+'\n'+marker)
def nginx(s):
 routes=list(re.finditer(r'(?ms)^    location = /admin/profitability \{\n.*?^    \}\n',s))
 assert len(routes)==1 and 'alias /var/lib/teyza-margin170/dashboard.html;' in routes[0][0] and 'teyza-supplier-queue-161.htpasswd' in routes[0][0]
 return once(s,routes[0][0],"""    location = /admin/profitability {
        add_header Cache-Control "no-store" always;
        return 302 "/admin/#profitability";
    }
    location = /admin/profitability-170.css {
        alias /opt/teyza-margin170/profit.css;
        default_type text/css;
        add_header Cache-Control "no-store" always;
        limit_except GET { deny all; }
    }
""")

js='let profit170Version=0,profit170Timer;\nfunction profit170Close(){\n ++profit170Version;\n clearInterval(profit170Timer);\n const pane=$(\'profitability-170\');\n if(pane)pane.remove();\n}\nasync function profit170Open(){\n if(!isVerificationAdmin())return;\n const version=profit170Version,g=generation;\n const panel=document.createElement(\'section\');\n panel.id=\'profitability-170\';\n $(\'overview\').parentElement.append(panel);\n const root=panel.attachShadow({mode:\'closed\'});\n const current=()=>panel.isConnected&&version===profit170Version&&generation===g&&isVerificationAdmin();\n root.textContent=\'Loading product profitability…\';\n try{\n  const r=await api(\'supplier-catalogue/profitability\',{});\n  if(!current())return;\n  const data=r.report;\n  root.innerHTML="<link rel=\\"stylesheet\\" href=\\"/admin/profitability-170.css\\"><main><div class=\\"row\\"><h1>Product profitability</h1><span class=\\"tag\\" id=\\"status\\"></span></div>\\n<p>GadgetGyz \\u00b7 Manual fulfilment \\u00b7 Build 170 test prices</p>\\n<div class=\\"grid\\">\\n<article><small>Approved at \\u2265 7% gross</small><b id=\\"count\\"></b></article>\\n<article><small>Average gross margin</small><b id=\\"avg\\"></b></article>\\n<article><small>Rounding corrections</small><b id=\\"fix\\"></b></article>\\n<article><small>Held for review</small><b id=\\"held\\"></b></article>\\n</div>\\n<section id=\\"calc\\"><div class=\\"row\\"><h2>Order calculator</h2><select id=\\"method\\"><option value=\\"290\\">Local card</option><option value=\\"200\\">Capitec Pay / Ozow EFT</option><option value=\\"310\\">International card</option></select></div>\\n<p id=\\"product\\"></p>\\n<div class=\\"grid fields\\">\\n<label>Units<input type=\\"number\\" id=\\"qty\\" value=\\"1\\" min=\\"1\\" step=\\"1\\"></label>\\n<label>Unit cost (R)<input id=\\"cost\\" type=\\"number\\" step=\\"0.01\\" min=\\"0\\"></label>\\n<label>Delivery charged (R)<input id=\\"ship\\" type=\\"number\\" step=\\"0.01\\" min=\\"0\\" value=\\"0\\"></label>\\n<label>Courier cost (R)<input id=\\"courier\\" type=\\"number\\" step=\\"0.01\\" min=\\"0\\" placeholder=\\"Same as charged\\"></label>\\n<label>Actual fee (R)<input id=\\"actual\\" type=\\"number\\" step=\\"0.01\\" min=\\"0\\" placeholder=\\"Use estimate\\"></label></div>\\n<div id=\\"summary\\" class=\\"row\\" aria-live=\\"polite\\"></div>\\n<p id=\\"note\\"></p><p>Estimates include 15% VAT on Paystack fees and use the full customer total. Enter an actual fee to replace the estimate. Calculator changes stay on this page.</p>\\n</section>\\n<section><div class=\\"row\\"><h2>Catalogue</h2><input id=\\"search\\" type=\\"search\\" placeholder=\\"Find a product or SKU\\" aria-label=\\"Find a product or SKU\\">\\n<select id=\\"filter\\" aria-label=\\"Filter catalogue\\"><option value=\\"all\\">All approved items</option><option value=\\"fixed\\">Rounding corrections</option><option value=\\"promo\\">Promotions</option><option value=\\"low\\">Under R5 after fee</option></select></div>\\n<p>Select a product for the calculator. Table estimates assume one unit with no delivery charge.</p>\\n<div class=\\"scroll\\"><table><thead><tr><th>Product / SKU</th><th>Cost</th><th>Original</th><th>Teyza</th><th>Gross</th><th>Margin</th><th>Est. fee</th><th>After fee</th></tr></thead><tbody id=\\"items\\"></tbody></table></div>\\n<div class=\\"row\\"><button id=\\"prev\\">Previous</button><span id=\\"pages\\"></span><button id=\\"next\\">Next</button></div></section>\\n<footer>Gross margin is product revenue less supplier cost, divided by product revenue. Contribution excludes overhead, refunds, income tax and VAT adjustments on sales. These are projections from the current feed, not settled earnings. <a href=\\"https://paystack.com/za/pricing\\" rel=\\"noreferrer\\">Paystack rates</a> \\u00b7 <button id=\\"refresh170\\">Refresh</button></footer></main>";\n  root.querySelector(\'#refresh170\').onclick=()=>show(\'profitability-170\',\'Profitability\');\n  \n\nconst el=id=>root.getElementById(id),rows=data.rows;\nconst rand=n=>(n<0?\'−\':\'\')+\'R\'+(Math.abs(n)/100).toFixed(2);\nconst percent=n=>n.toFixed(2)+\'%\';\nconst value=(id,txt)=>el(id).textContent=txt;\nfunction fee(cents){\n const bps=Number(el(\'method\').value),flat=bps===310||(bps===290&&cents>=1000)?100:0;\n return Math.floor(((cents*bps+flat*10000)*115+500000)/1000000);\n}\nlet page=0,chosen=rows[0];\nfunction status(){\n const stale=Date.now()>=Date.parse(data.validUntil);\n el(\'status\').classList.toggle(\'bad\',stale);\n value(\'status\',(stale?\'Expired · refresh\':\'Updated\')+\' \'+new Date(data.generatedAt).toLocaleString(\'en-ZA\',{timeZone:\'Africa/Johannesburg\'})+\' SAST\');\n}\nstatus();profit170Timer=setInterval(status,15000);\nvalue(\'count\',rows.length);value(\'held\',data.held);\nvalue(\'fix\',rows.filter(r=>r[4]>r[3]).length);\nvalue(\'avg\',percent(rows.reduce((s,r)=>s+100*(r[5]-r[2])/r[5],0)/rows.length));\nfunction calc(){\n const units=Number(el(\'qty\').value);\n const cents=id=>Math.round(Number(el(id).value)*100);\n const cost=cents(\'cost\'),delivery=cents(\'ship\'),carrier=el(\'courier\').value===\'\'?delivery:cents(\'courier\');\n const total=chosen[5]*units+delivery,estimated=el(\'actual\').value===\'\',processing=estimated?fee(total):cents(\'actual\');\n const gross=(chosen[5]-cost)*units,left=gross+delivery-carrier-processing;\n el(\'summary\').replaceChildren();\n if([...root.querySelectorAll(\'#calc input\')].some(x=>!x.validity.valid)||!el(\'cost\').value||units<1||![cost,delivery,carrier,total,processing,units].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000000)){\n  value(\'note\',\'Check quantity and rand amounts.\');return;\n }\n for(const [label,x] of [[\'Customer total\',total],[\'Gross profit\',gross],[estimated?\'Estimated fee\':\'Entered fee\',processing],[\'Contribution\',left]]){\n  const div=document.createElement(\'div\'),b=document.createElement(\'b\');div.textContent=label+\' \';b.textContent=rand(x);\n  if(x<0)b.className=\'bad\';div.append(b);el(\'summary\').append(div);\n }\n value(\'note\',\'Product margin \'+percent(100*(chosen[5]-cost)/chosen[5])+(cost*100>chosen[5]*93?\' · Below the 7% minimum\':\'\')+\' · Delivery difference \'+rand(delivery-carrier));\n}\nfunction choose(r){\n chosen=r;value(\'product\',r[1]+\' · \'+rand(r[5])+\' each\');\n el(\'cost\').value=(r[2]/100).toFixed(2);el(\'actual\').value=\'\';calc();\n}\nfunction render(){\n const q=el(\'search\').value.toLowerCase(),mode=el(\'filter\').value;\n const matches=rows.filter(r=>(r[0]+\' \'+r[1]).toLowerCase().includes(q)&&(mode===\'all\'||mode===\'fixed\'&&r[4]>r[3]||mode===\'promo\'&&r[5]<r[3]||mode===\'low\'&&r[5]-r[2]-fee(r[5])<500));\n const body=el(\'items\');body.replaceChildren();\n page=Math.max(0,Math.min(page,Math.ceil(matches.length/40)-1));\n for(const r of matches.slice(page*40,page*40+40)){\n  const tr=body.insertRow(),name=tr.insertCell(),button=document.createElement(\'button\'),sku=document.createElement(\'small\');\n  if(r===chosen)tr.className=\'active\';\n  button.textContent=r[1];sku.textContent=r[0];name.append(button,sku);\n  button.onclick=()=>{choose(r);render();el(\'calc\').scrollIntoView()};\n  const g=r[5]-r[2],f=fee(r[5]);\n  for(const t of [rand(r[2]),rand(r[3]),rand(r[5]),rand(g),percent(100*g/r[5]),rand(f),rand(g-f)])tr.insertCell().textContent=t;\n }\n value(\'pages\',matches.length?(page*40+1)+\'–\'+Math.min(matches.length,(page+1)*40)+\' of \'+matches.length:\'No matches\');\n el(\'prev\').disabled=page===0;el(\'next\').disabled=(page+1)*40>=matches.length;\n root.querySelector(\'.scroll\').scrollTop=0;\n}\nfor(const x of root.querySelectorAll(\'#calc input\'))x.oninput=calc;\nfor(const id of [\'filter\',\'search\',\'method\'])el(id).oninput=()=>{page=0;calc();render()};\nel(\'next\').onclick=()=>{page++;render()};el(\'prev\').onclick=()=>{page--;render()};\nchoose(chosen);render();\n\n }catch(e){\n  if(!current())return;\n  if(e.status===401){reset(\'Sign in again to continue.\');return;}\n  root.textContent=\'Profitability unavailable. Check your administrator access and the price refresh, then retry.\';\n }\n}\nfunction profit170Link(){\n if(location.hash===\'#profitability\'&&isVerificationAdmin()){\n  history.replaceState(null,\'\',location.pathname+location.search);\n  show(\'profitability-170\',\'Profitability\');\n }\n}\nwindow.addEventListener(\'hashchange\',profit170Link);\n'
css='\n*{box-sizing:border-box}:host{display:block;min-width:0;margin:0;background:#f3f6f6;font:15px/1.5 system-ui;color:#122f30;font-variant-numeric:tabular-nums}\nmain,nav{max-width:1220px;padding:0 4%;margin:auto}header{background:#063d38;color:white}nav,.row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}nav{padding-block:18px}nav strong{font-size:21px;letter-spacing:-.6px}nav span{color:#e9ca82}a{color:#076554}nav a{color:white}main{padding-block:30px}h1,h2,p{margin:0}h1{font-size:32px;letter-spacing:-1px}h2{font-size:19px}small,p,label{color:#536867;font-size:13px}section,article{background:white;border-radius:16px;border:1px solid #dbe6e2;padding:20px;min-width:0}section,.grid{margin:18px 0}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}article b{display:block;font-size:25px;letter-spacing:-.6px;color:#075646}article:first-child{background:#0b5149}article:first-child *{color:white}input,select,button{font:inherit;color:#123d39;background:white;border:1px solid #bfcecb;border-radius:9px;padding:10px;max-width:100%;min-width:0}input,select{width:100%}label{display:grid;gap:5px}button{cursor:pointer;background:#0b5149;color:white}button:hover{background:#087863}.scroll{overflow:auto;max-height:525px;margin:15px -10px 0}table{border-collapse:collapse;font-size:13px;width:100%;text-align:right;white-space:nowrap}td,th{padding:12px 10px;border-bottom:1px solid #e0e9e5}th{position:sticky;top:0;color:#47615a;background:#f1f6f4}td:first-child,th:first-child{text-align:left;white-space:normal;min-width:230px}td button{text-align:left;padding:0;border:0;background:none;color:#065f50;font-weight:600}td button:hover{background:#f0faf7}td small{display:block}tr.active{background:#ecf8f4}.tag{padding:6px 10px;border-radius:8px;background:#e3f6ee;color:#11614a;font-size:13px}.bad{color:#a93722!important}#calc{border-top:4px solid #c7a45d}#product{font-weight:650;color:#075646;margin-top:8px}#summary{font-size:16px;padding:12px 0}#summary b{font-size:21px}#search{width:255px}.fields{grid-template-columns:1fr 1fr 1fr 1fr 1fr}footer{color:#57716a;font-size:13px;padding:8px}\n@media(max-width:800px){.grid{grid-template-columns:1fr 1fr}article,section{padding:14px}article b{font-size:20px}h1{font-size:26px}#search{width:100%}}@media(max-width:375px){.grid{grid-template-columns:1fr}}\n\n#method,#filter{width:auto}\n'
gate="   }else if(req.method==='POST'&&req.url==='/admin/supplier-catalogue/profitability'){\n      const id=await auth.session(token);requireAdmin(id);\n      if(id?.role!=='admin'||id.scope!=='full')throw err(403,'Administrator access required.');\n      await jsonBody(req);\n      const fs170=require('node:fs');\n      const fh170=await fs170.promises.open('/var/lib/teyza-profit-staff170/report.json',fs170.constants.O_RDONLY|fs170.constants.O_NOFOLLOW);\n      try{\n       const st=await fh170.stat();\n       if(!st.isFile()||st.size>4194304||(st.mode&0o027))throw err(503,'Report unavailable.');\n       const report=JSON.parse(await fh170.readFile('utf8'));\n       if(!Array.isArray(report.rows)||!report.rows.length||!(Date.parse(report.validUntil)>Date.now()))throw err(503,'Waiting for a fresh price report.');\n       if(!same(await auth.session(token),id))throw err(403,'Session changed.');\n       result={ok:true,report};\n      }finally{await fh170.close();}\n"
assert os.geteuid()==0
os.umask(0o077)
def run(*args):return subprocess.check_output(args,text=True).strip()
def prop(name):return run('systemctl','show','teyza-staff.service','-p',name,'--value')
def secure(f):
 assert f.is_file() and f.resolve()==f and f.stat().st_uid==0 and not f.stat().st_mode&0o022,str(f)
def replace(f,content,mode):
 with tempfile.NamedTemporaryFile('w',dir=f.parent,delete=False) as t:
  t.write(content);t.flush()
  if f.exists():os.fchown(t.fileno(),f.stat().st_uid,f.stat().st_gid)
  os.fchmod(t.fileno(),mode);os.fsync(t.fileno())
 os.replace(t.name,f)
assert prop('ActiveState')=='active' and prop('User')==prop('Group')=='teyza_staff_app'
root=P(prop('WorkingDirectory'))
assert str(root).startswith('/opt/teyza-staff-') and root.resolve()==root and root.stat().st_uid==0 and not root.stat().st_mode&0o022
gw=root/'gateway.cjs'
secure(gw)
src=gw.read_text()
assert 'profit-staff170' not in src,'Staff update already present'
names=re.findall(r"""['"]/admin/staff-business-review-110\.js['"]\s*:\s*\[\s*['"]([\w.-]+\.js)['"]""",src)
assert len(names)==1,'Staff UI script mapping changed'
ui=root/names[0]
directory=P('/opt/teyza-margin170')
gen=directory/'generate.py'
style=directory/'profit.css'
drop=P('/etc/systemd/system/teyza-margin170.service.d')
override=drop/'profitability-staff.conf'
target=P('/var/lib/teyza-profit-staff170')
assert not any(p.exists() or p.is_symlink() for p in (style,override,target))
assert not drop.is_symlink()
sites={p.resolve() for p in P('/etc/nginx/sites-enabled').iterdir() if p.is_file() and 'location = /admin/profitability {' in p.read_text()}
assert len(sites)==1
site=sites.pop()
assert site.is_relative_to('/etc/nginx')
for f in (site,gen,ui):secure(f)
data={f:f.read_text() for f in (gw,ui,site,gen)}
modes={f:stat.S_IMODE(f.stat().st_mode) for f in data}
new={gw:gateway(src,gate),ui:client(data[ui],js),site:nginx(data[site]),
 gen:once(data[gen]," print('Approved',"," try:write(P('/var/lib/teyza-profit-staff170/report.json'),data,0o640)\n except OSError:print('Staff profitability report write failed')\n print('Approved',")}
compile(new[gen],'generate.py','exec')
w=P(tempfile.mkdtemp(prefix='teyza-staff-profit-',dir='/root'))
print('Private backup',w,flush=True)
node='/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node'
for f in data:
 shutil.copy2(f,w/f.name)
 if f in (gw,ui):
  test=w/('new-'+f.name)
  test.write_text(new[f])
  run(node,'--check',str(test))
run('nginx','-t')
def http(path,post=False):
 args=['curl','--disable','--proto','=https','-sS','-o','/dev/null','-w','%{http_code}','--max-time','12']
 if post:args+=['-H','X-Teyza-Admin: 1','-H','Content-Type: application/json','--data','{}']
 return run(*args,'https://admin.teyza.co.za/admin/'+path)
assert http('')=='200' and http('profitability')=='401' and http('supplier-orders')=='401'
changed=[]
try:
 target.mkdir()
 os.chown(target,pwd.getpwnam('teyza-cj-pilot').pw_uid,grp.getgrnam('teyza_staff_app').gr_gid)
 target.chmod(0o2750)
 drop.mkdir(mode=0o755,exist_ok=True)
 replace(override,'[Service]\nReadWritePaths=/var/lib/teyza-profit-staff170\n',0o644)
 replace(style,css,0o644)
 run('systemctl','daemon-reload')
 for f in (gen,gw,ui,site):
  assert f.read_text()==data[f]
  replace(f,new[f],modes[f]);changed.append(f)
 run('nginx','-t')
 for attempt in range(2):
  run('systemctl','start','teyza-margin170.service')
  if (target/'report.json').is_file():break
 run('runuser','-u','teyza_staff_app','--','test','-r',str(target/'report.json'))
 run('systemctl','restart','teyza-staff.service')
 time.sleep(3)
 assert http('')=='200'
 assert http('supplier-catalogue/profitability',True) in ('401','403'),'Staff session gate failed'
 run('systemctl','reload','nginx')
 time.sleep(2)
 assert http('profitability')=='302' and http('profitability-170.css')=='200'
 assert http('supplier-orders')=='401'
 assert http('supplier-catalogue/profitability',True) in ('401','403')
 print('PASS: Profitability uses the staff dashboard. Signed-out requests denied. Supplier desk unchanged.')
except BaseException:
 for f in changed:replace(f,data[f],modes[f])
 for f in (override,style):f.unlink(missing_ok=True)
 for args in [('daemon-reload',),('restart','teyza-staff.service'),('reload','nginx')]:subprocess.run(['systemctl',*args])
 (target/'report.json').unlink(missing_ok=True)
 if target.exists():target.rmdir()
 print('Restored previous configuration. Backup',w)
 raise
