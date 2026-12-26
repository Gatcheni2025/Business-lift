"""Narrow CSP repair for public organic product pages only."""
import pathlib,re,sys,urllib.parse
import patch
OLD="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
NEW=OLD.replace("img-src 'self' data:;","img-src 'self' data: https://gadgetgyz.com/wp-content/uploads/;")
VAR='$teyza_organic_image_csp'
MAP='''# Exact original security policy on every other URL.
map $request_uri $teyza_organic_image_csp {
    default "'''+OLD+'''";
    ~^/products/ "'''+NEW+'''";
}
'''
CSP=re.compile(r'(?im)^([ \t]*)add_header[ \t]+Content-Security-Policy[ \t]+"([^"\n]+)"[ \t]+always[ \t]*;[ \t]*$')
def transform(s):
    a,b,z,d,h=patch.target(s); body=s[b+1:z-1]
    patch.verify_home_layout(body)
    if VAR in s:raise ValueError('Image CSP already configured')
    if body.count('location ^~ /products/ {')!=1:raise ValueError('Exact organic product location missing')
    blocks=patch.structure('server {'+body+'}')
    product=[x for x in blocks if patch.clean_header(x[4])=='location ^~ /products/']
    if len(product)!=1:raise ValueError('Organic route not unique')
    pr=product[0]; direct=('server {'+body+'}')[pr[1]+1:pr[2]-1]
    if not re.search(r'proxy_pass\s+http://127\.0\.0\.1:18650;',direct) or re.search(r'(?i)\b(?:add_header|proxy_hide_header)\s+',direct):raise ValueError('Organic product proxy handlers changed')
    matches=list(CSP.finditer(body))
    if len(matches)!=1 or matches[0].group(2)!=OLD:raise ValueError('Exact observed CSP directive not found uniquely in catalogue server')
    m=matches[0]
    # Existing header must be server-level: no addition in another scope,
    # no replacement of an independent private route policy.
    pos=m.start()+8
    if any(x[3]>0 and x[1]<pos<x[2] for x in blocks):raise ValueError('CSP directive not at target server level')
    if re.search(r'(?im)^\s*add_header\s+Content-Security-Policy\s+',CSP.sub('',body)):raise ValueError('Unsupported alternate CSP directive')
    new=body[:m.start()]+m.group(1)+'add_header Content-Security-Policy '+VAR+' always;'+body[m.end():]
    return s[:b+1]+new+s[z-1:]
if __name__=='__main__':
    p=pathlib.Path(sys.argv[2]);out=transform(p.read_text())
    if sys.argv[1]=='inspect':print('Exact product proxy and original CSP confirmed; only /products/ will allow GadgetGyz public upload images.')
    elif sys.argv[1]=='write':
        pathlib.Path(sys.argv[3]).write_text(out);pathlib.Path(sys.argv[4]).write_text(MAP)
    else:raise SystemExit('inspect/write')
