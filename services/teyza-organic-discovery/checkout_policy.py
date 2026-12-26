"""Insert one narrower, hashed module policy before each existing product rule."""
from pathlib import Path
import sys,re,hashlib,base64
def digest(js):
    return 'sha256-'+base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
def policy(value,js):
    directives={}
    for part in value.split(';'):
        fields=part.strip().split()
        if not fields:continue
        name=fields[0]
        if name in directives or name in ('sandbox','script-src-elem','trusted-types','require-trusted-types-for'):raise ValueError('unexpected CSP')
        directives[name]=fields[1:]
    assert directives.get('default-src')==["'self'"] and directives.get('script-src')==["'self'","'unsafe-inline'"]
    assert directives.get('connect-src') in (["'none'"],["'self'"]) and 'https://gadgetgyz.com/wp-content/uploads/' in directives['img-src']
    assert directives.get('frame-src',[]) in ([],["'none'"],["'self'"])
    directives.update({'script-src':["'"+digest(js)+"'",'https://www.gstatic.com/firebasejs/12.17.1/','https://apis.google.com/js/','https://apis.google.com/_/'],
      'connect-src':["'self'",'https://identitytoolkit.googleapis.com','https://securetoken.googleapis.com','https://business-lift-3c19c.firebaseapp.com'],
      'frame-src':['https://business-lift-3c19c.firebaseapp.com'],
      'object-src':["'none'"],'base-uri':["'none'"],'frame-ancestors':["'none'"],'form-action':["'none'"]})
    return '; '.join(' '.join([k,*v]) for k,v in directives.items())
def patch(src,html):
    js,=re.findall('<script type="module">(.*?)</script>',html,re.S)
    maps=re.findall(r'(?m)^map \$request_uri \$teyza_organic_image_csp_\d+ \{$',src)
    if not maps or '/products/order' in src or src.count('map $')!=len(maps):raise ValueError('Unexpected CSP map. No changes')
    def add(m):
        return '    "~^/products/order/([0-9a-f]{64}/)?([?].*)?$" "'+policy(m[1],js)+'";\n'+m[0]
    new,n=re.subn(r'(?m)^    ~\^/products/ "([^"\n]+)";$',add,src)
    if n!=len(maps):raise ValueError('Unexpected product policies')
    return new
if __name__=='__main__':
    d=Path(sys.argv[1])
    (d/'next.conf').write_text(patch((d/'previous.conf').read_text(),(d/'checkout.html').read_text()))
