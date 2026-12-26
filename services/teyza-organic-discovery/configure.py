import pathlib,sys,re,json
P=pathlib.Path
d=P(sys.argv[1])
cfg=(d/'billing.mjs').read_text().split('const config={',1)[1].split('}',1)[0]
config=dict(re.findall(r"([A-Za-z]+):\s*'([^']+)'",cfg))
assert set(config)=={'apiKey','authDomain','projectId','appId'} and config['projectId']=='business-lift-3c19c' and config['authDomain']=='business-lift-3c19c.firebaseapp.com'
js=(d/'checkout.js').read_text().replace('/*PUBLIC_CONFIG*/{}',json.dumps(config))
assert '</script' not in js.lower()
html=(d/'checkout.html').read_text().replace('@@SCRIPT@@',js)
(d/'checkout.html').write_text(html)
src=(d/'original.cjs').read_text()
needle='try{history.replaceState'
assert src.count(needle)==1
route="""try{const w=JSON.parse(sessionStorage.getItem('teyza-web174')||'null');if(w&&/^teyza-supplier-[0-9a-f-]{36}$/.test(w.reference)&&/^[0-9a-f]{64}$/.test(w.product)){const a=document.getElementById('open');a.href='/products/order/';a.textContent='Check your payment online';document.querySelector('h1').textContent='Checking payment status';document.querySelector('p').textContent='Return to Teyza to verify the payment before trying again.';}}catch{}"""
(d/'web.cjs').write_text(src.replace(needle,route+needle))
