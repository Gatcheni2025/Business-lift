#!/bin/bash
set -euo pipefail
umask 077
[[ $EUID == 0 && -t 0 ]]
exec 9>/run/teyza-preview167.lock
flock -n 9
N=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node
SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
[[ "$SITE" == /etc/nginx/sites-available/teyza-main-domain.conf ]]
S=teyza-preview167.service
D=/opt/teyza-preview167
C=/etc/teyza-preview167
U=/etc/systemd/system/$S
for f in "$D" "$C" "$U"; do test ! -L "$f"; done
test -x "$N"
test -r /opt/teyza-domestic-165/teyza-supplier-catalogue/commerce-165/domestic.cjs
getent group teyza-supplier-quote >/dev/null
nginx -t
W=$(mktemp -d /root/preview167.XXXXXXXX)
trap 'rm -rf "$W"' EXIT
cat >"$W/preview.cjs" <<'SERVER'
'use strict';
const fs=require('node:fs'), http=require('node:http');
const {createHash,timingSafeEqual}=require('node:crypto');
const route='/api/teyza-rate-preview-167';
const positive=n=>Number.isSafeInteger(n)&&n>0;
function check(ok,status=400){
 if(!ok)throw Object.assign(new Error('Preview unavailable'),{status});
}
function pack({address:a,items},products){
 check(a&&Array.isArray(items)&&items.length>0&&items.length<=100);
 for(const k of ['line1','suburb','city','province','postalCode'])
  check(typeof a[k]==='string'&&a[k].trim()&&a[k].length<=160&&!/[\x00-\x1F]/.test(a[k]));
 check(/^\d{4}$/.test(a.postalCode)&&['residential','business'].includes(a.addressType));
 const seen=new Set();
 let total=0;
 const lines=items.map(line=>{
  check(line&&typeof line.productId==='string'&&positive(line.quantity));
  const {productId:id,quantity}=line,p=products.get(id);
  check(p&&!seen.has(id)&&positive(p.price)&&positive(p.stock)&&quantity<=p.stock,409);
  seen.add(id);
  total+=quantity*p.price;
  check(positive(total));
  return {sku:id,description:p.title,quantity,price:p.price/100,
   weight_kg:1,length_cm:25,width_cm:18,height_cm:8};
 });
 return {total,body:{collection_address:{street_address:'1 Palm Boulevard',local_area:'Umhlanga Ridge',
  city:'Durban',code:'4319',zone:'KwaZulu-Natal',country:'ZA',type:'business'},
  delivery_address:{street_address:a.line1,local_area:a.suburb,city:a.city,zone:a.province,
   code:a.postalCode,country:'ZA',type:a.addressType},items:lines,order_total_price:total/100,delivery_type:['door']}};
}
async function quote(input,products,key,send=fetch){
 const {body,total}=pack(input,products);
 const r=await send('https://api.bobgo.co.za/v2/rates-at-checkout',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(18000),
  headers:{Authorization:'Bearer '+key,Accept:'application/json','Content-Type':'application/json'},
  body:JSON.stringify(body)});
 check(![401,403].includes(r.status),502);
 check(r.ok,503);
 const {rates}=await r.json();
 let fee=Infinity;
 for(const v of Array.isArray(rates)?rates:[]){
  if(v?.type!=='door'||v.currency!=='ZAR'||!positive(v.id)||!Number.isFinite(v.total_price)||
    !/^bobgo_[a-zA-Z0-9_-]{1,80}$/.test(v.service_code))continue;
  const n=Math.round(v.total_price*100);
  if(positive(n)&&Math.abs(v.total_price*100-n)<1e-6)fee=Math.min(fee,n);
 }
 check(positive(fee),422);
 return {mode:'rates_only',shippingCents:fee,subtotalCents:total};
}
function serve({key,hash,expires},inventory,send){
 const digest=Buffer.from(hash,'hex');
 check(digest.length===32&&key&&positive(expires));
 let requests=[],running=0;
 return http.createServer({requestTimeout:25000},async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','application/json');
  try{
   check(req.method==='POST'&&req.url===route,404);
   const token=req.headers['x-teyza-preview']||'';
   check(Date.now()<expires&&/^[A-F0-9]{24}$/.test(token)&&
    timingSafeEqual(createHash('sha256').update(token).digest(),digest),403);
   requests=requests.filter(t=>Date.now()-t<60000);
   check(requests.length<12&&running<2,429);
   requests.push(Date.now());
   let s='';
   req.setEncoding('utf8');
   for await(const chunk of req){s+=chunk;check(s.length<=16384,413);}
   let input;
   try{input=JSON.parse(s)}catch{check(false)}
   check(input&&typeof input==='object');
   const {products}=inventory();
   if(input.probe===true){
    input={items:[{productId:products.keys().next().value,quantity:1}],address:{
     line1:'83 Rivonia Road',suburb:'Sandhurst',city:'Sandton',province:'Gauteng',postalCode:'2196',addressType:'business'}};
   }
   running++;
   try{res.end(JSON.stringify(await quote(input,products,key,send)))}
   finally{running--}
  }catch(e){
   res.statusCode=[400,403,404,409,413,422,429,502,503].includes(e.status)?e.status:503;
   res.end('{"ok":false}');
  }
 });
}
if(require.main===module){
 const {inventory}=require('/opt/teyza-domestic-165/teyza-supplier-catalogue/commerce-165/domestic.cjs');
 const config=JSON.parse(fs.readFileSync(process.env.CREDENTIALS_DIRECTORY+'/preview','utf8'));
 serve(config,inventory).listen(18867,'127.0.0.1');
}
module.exports={pack,quote,serve,route};

SERVER
cat >"$W/preview.test.cjs" <<'TEST'
const {test}=require('node:test'),assert=require('node:assert/strict');
const {pack,quote,serve,route}=require('./preview.cjs');
const products=new Map([['a',{price:42900,title:'A',stock:12}],['b',{price:38900,title:'B',stock:19}]]);
const input={address:{line1:'15 Test Street',suburb:'Berea',city:'Durban',province:'KwaZulu-Natal',addressType:'residential',postalCode:'4001',phone:'secret',unit:'secret'},
 items:[{productId:'a',quantity:2,price:1},{productId:'b',quantity:1}]};
const v={service_code:'bobgo_x_0',type:'door',currency:'ZAR',id:1,total_price:92.12};
const expected={mode:'rates_only',shippingCents:9212,subtotalCents:124700};
async function mock(url,opts){
 assert.equal(url,'https://api.bobgo.co.za/v2/rates-at-checkout');
 assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');
 assert.equal(opts.headers.Authorization,'Bearer test');
 assert(!opts.body.includes('secret'));
 const req=JSON.parse(opts.body);
 assert.equal(req.order_total_price,1247);assert.equal(req.delivery_address.code,'4001');
 return Response.json({rates:[{...v,id:0,total_price:1},{...v,type:'pickup-point',total_price:2},v,{...v,total_price:104}]});
}
test('restrict to live rate POST, server prices, cheapest valid door fee and limited delivery fields',async()=>{
 assert.deepEqual(await quote(input,products,'test',mock),expected);
});
test('reject missing, duplicate or excess inventory and invalid address',()=>{
 for(const items of [[],[input.items[0],input.items[0]],[{productId:'cj',quantity:1}],[{productId:'a',quantity:13}]]){
  assert.throws(()=>pack({...input,items},products));
 }
 assert.throws(()=>pack({...input,address:{}},products));
});
test('no usable rate means no preview',async()=>{
 for(const rates of [null,[],[{...v,id:0}],[{...v,currency:'USD'}],[{...v,total_price:-1}]]){
  await assert.rejects(quote(input,products,'test',async()=>Response.json({rates})),{status:422});
 }
});
const code='A'.repeat(24),hash=require('node:crypto').createHash('sha256').update(code).digest('hex');
for(const expired of [true,false])test('HTTP pairing, expiry and route isolation expired='+expired,async t=>{
 let count=0;
 const server=serve({hash,key:'test',expires:Date.now()+(expired?-100:30000)},()=>({products}),(...a)=>{count++;return mock(...a)});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));t.after(()=>server.close());
 const post=(token,path=route)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'X-Teyza-Preview':token},body:JSON.stringify(input)});
 assert.equal((await post(code,'/checkout')).status,404);
 assert.equal((await post('B'.repeat(24))).status,403);
 assert.equal(count,0);
 const result=await post(code);
 if(expired)assert.equal(result.status,403);
 else assert.deepEqual(await result.json(),expected);
 assert.equal(count,expired?0:1);
});

TEST
"$N" --test "$W/preview.test.cjs"
cp -p "$SITE" "$W/site"
python3 -I - "$W" <<'PY'
import pathlib,sys,re
w=pathlib.Path(sys.argv[1])
s=(w/'site').read_text()
starts=list(re.finditer(r'(?m)^[ \t]*server\s*\{',s))
matches=[]
for i,m in enumerate(starts):
 b=s[m.end():starts[i+1].start() if i+1<len(starts) else len(s)]
 if not re.search(r'(?m)^\s*listen\s+(?:[^\s;]+:)?443\b',b):continue
 for n in re.finditer(r'(?m)^[ \t]*server_name\s+([^;]+);[^\n]*\n',b):
  if 'teyza.co.za' in n[1].split():matches.append(m.end()+n.end())
if len(matches)!=1:sys.exit('Expected one Teyza HTTPS vhost. No changes.')
at=matches[0]
route="""    location = /api/teyza-rate-preview-167 {
        access_log off;
        client_max_body_size 16k;
        proxy_pass_request_headers off;
        proxy_set_header X-Teyza-Preview $http_x_teyza_preview;
        proxy_set_header Content-Type application/json;
        proxy_read_timeout 24s;
        proxy_pass http://127.0.0.1:18867;
    }
"""
if '/api/teyza-rate-preview-167' in s:
 if route not in s:sys.exit('Unexpected preview route')
else:s=s[:at]+route+s[at:]
(w/'next').write_text(s)
PY
install -d -m 0700 "$C"
install -d -m 0755 "$D"
cat >"$W/setup.py" <<'PY'
import hashlib,getpass,json,pathlib,re,time,sys,os
w=pathlib.Path(sys.argv[1])
p=pathlib.Path('/etc/teyza-preview167/config')
if p.is_symlink():sys.exit('Invalid file')
import unicodedata
def clean(value):
 return ''.join(c for c in unicodedata.normalize('NFKC',value)
  if not c.isspace() and unicodedata.category(c) not in ('Cf','Pd')).upper()
print("On Teyza VPS Test open Checkout > Pair phone with VPS. Only digits and letters A-F.")
print("Paste all 24 characters, or type 6 at a time and press Enter after each group.")
print("Input is hidden. Enter R to start over. Do not enter the Bob Go key here.")
code=''
while len(code)<24:
 part=clean(getpass.getpass('Phone code (%d of 24 accepted): '%len(code)))
 if part=='R':
  code=''
  continue
 if not re.fullmatch('[0-9A-F]+',part):
  print('Nothing added. Use only 0-9 and A-F. Check for O instead of zero or I instead of one.')
  continue
 if len(part)+len(code)>24:
  print('Too many characters. Nothing added. Enter R to reset.')
  continue
 code+=part
 if (len(code)>12 and code[12]!='4') or (len(code)>16 and code[16] not in '89AB'):
  print('Unexpected Build 167 code format. Check the phone and start again.')
  code=''
print('Phone code format accepted. Now use the LIVE Bob Go key.')
key=getpass.getpass('Bob Go LIVE API key (hidden)'+(' or Enter to reuse saved key' if p.exists() else '')+': ').strip()
if not key and p.exists():key=json.loads(p.read_text())['key']
if not re.fullmatch('[!-~]{12,2048}',key):sys.exit('Invalid key format')
(w/'phone').write_text(code)
tmp=p.with_name('new')
with tmp.open('x') as f:json.dump(dict(hash=hashlib.sha256(code.encode()).hexdigest(),key=key,expires=int(time.time()+604800)*1000),f)
os.replace(tmp,p)
PY
python3 -I "$W/setup.py" "$W"
install -m 0644 "$W/preview.cjs" "$D/preview.cjs"
cat >"$U" <<'UNIT'
[Unit]
Description=Teyza paired phone delivery preview
After=network-online.target
[Service]
DynamicUser=yes
SupplementaryGroups=teyza-supplier-quote
LoadCredential=preview:/etc/teyza-preview167/config
ExecStart=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-preview167/preview.cjs
Restart=on-failure
RestartSec=4
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
NoNewPrivileges=yes
LimitCORE=0
UMask=0077
[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 "$U"
changed=0
rollback(){
 if ((changed));then cp -p "$W/site" "$SITE"; nginx -t && systemctl reload nginx;fi
 systemctl disable --now "$S" || true
 echo 'Preview stopped. Saved credential can be reused on retry.'
}
trap 'rollback' ERR
systemctl daemon-reload
systemctl restart "$S"
cat >"$W/check.py" <<'PY'
import http.client as h,json,sys,pathlib,time
local=sys.argv[1]=='local'
def call(token):
 conn=h.HTTPConnection('127.0.0.1',18867,timeout=23) if local else h.HTTPSConnection('teyza.co.za',timeout=28)
 try:
  conn.request('POST','/api/teyza-rate-preview-167',b'{"probe":true}',{'X-Teyza-Preview':token,'Content-Type':'application/json'})
  res=conn.getresponse()
  return res.status,res.read()
 finally:conn.close()
for i in range(25):
 try:
  status,_=call('invalid')
  break
 except ConnectionRefusedError:
  if not local or i==24:sys.exit('Preview listener unavailable')
  time.sleep(.4)
if status!=403:sys.exit('Private route check failed HTTP '+str(status))
status,data=call(pathlib.Path(__file__).with_name('phone').read_text())
if status!=200:sys.exit('Preview HTTP %s '%status+{502:'Check Bob Go live key and API access',422:'No qualifying door rate. Check Bob Go checkout rules',503:'Check current GadgetGyz feed, service permissions and Bob Go availability'}.get(status,'Check preview route'))
q=json.loads(data)
if q.get('mode')!='rates_only' or not q.get('shippingCents',0)>0:sys.exit('Invalid rate')
print(sys.argv[1],'paired rate test passed. Sample delivery R%.2f'%(q['shippingCents']/100))
PY
python3 -I "$W/check.py" local
cmp "$SITE" "$W/site"
if ! cmp -s "$W/next" "$SITE";then
 changed=1
 cat "$W/next" > "$SITE"
 nginx -t
 systemctl reload nginx
 sleep 2
fi
python3 -I "$W/check.py" https
systemctl enable "$S"
trap - ERR
echo 'PHONE PAIRED for 7 days. Live rate estimates only. No payment or order.'
