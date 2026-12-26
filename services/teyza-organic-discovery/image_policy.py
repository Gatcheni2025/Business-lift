"""Narrow CSP repair for public organic product pages only."""
import pathlib,re,sys
import patch
OLD="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
IMAGE_SOURCE='https://gadgetgyz.com/wp-content/uploads/'
VAR='$teyza_organic_image_csp'
KNOWN_DIRECTIVES={'default-src','script-src','script-src-elem','script-src-attr','style-src','style-src-elem','style-src-attr','img-src','connect-src','object-src','base-uri','form-action','frame-ancestors','font-src','media-src','frame-src','child-src','worker-src','manifest-src','prefetch-src','sandbox','upgrade-insecure-requests','block-all-mixed-content','report-uri','report-to','require-trusted-types-for','trusted-types'}
def extend_policy(value):
    # Existing policy syntax and every non-image directive remain unchanged.
    # Only supported self/data image lists can be extended; reject unknown,
    # interpolated, duplicate or syntactically ambiguous directives.
    if not value or any(c in value for c in ('"', '\\', '$', '\n', '\r')):raise ValueError('Unsupported CSP syntax')
    parts=value.split(';');seen=set();found=False
    for i,part in enumerate(parts):
        if not part.strip():continue
        m=re.fullmatch(r'(\s*)([a-z][a-z0-9-]*)(?:([ \t]+)(.*?))?([ \t]*)',part,re.I)
        if not m or m[2].lower() not in KNOWN_DIRECTIVES or m[2].lower() in seen:raise ValueError('Unsupported/duplicate CSP directive')
        key=m[2].lower();seen.add(key)
        if key=='img-src':
            sources=(m[4] or '').split()
            if sources not in (["'self'"],["'self'","data:"]):raise ValueError('Unsupported CSP image sources')
            parts[i]=part.rstrip()+' '+IMAGE_SOURCE+part[len(part.rstrip()):]
            found=True
    if 'default-src' not in seen or not found:raise ValueError('Expected default-src and img-src missing')
    return ';'.join(parts)
NEW=extend_policy(OLD)
CSP=re.compile(r'(?im)^([ \t]*)add_header[ \t]+(Content-Security-Policy)[ \t]+"([^"\n]+)"([ \t]+always)?([ \t]*;[ \t]*(?:#[^\n]*)?)$')
ANY_CSP=re.compile(r'(?im)^\s*add_header\s+Content-Security-Policy\s+')
def make_map(policies):
    parts=['# Exact original security policy on every other URL.\n']
    for n,value in enumerate(policies,1):
        parts.append('map $request_uri '+VAR+'_'+str(n)+' {\n    default "'+value+'";\n    ~^/products/ "'+extend_policy(value)+'";\n}\n')
    return ''.join(parts)
MAP=make_map([OLD]) # fixture helper
def transform(s):
    a,b,z,d,h=patch.target(s); body=s[b+1:z-1]
    patch.verify_home_layout(body)
    if VAR in s:raise ValueError('Image CSP already configured')
    if body.count('location ^~ /products/ {')!=1:raise ValueError('Exact organic product location missing')
    wrapped='server {'+body+'}';blocks=patch.structure(wrapped)
    product=[x for x in blocks if patch.clean_header(x[4])=='location ^~ /products/']
    if len(product)!=1:raise ValueError('Organic route not unique')
    pr=product[0];direct=wrapped[pr[1]+1:pr[2]-1]
    if not re.search(r'proxy_pass\s+http://127\.0\.0\.1:18650;',direct) or re.search(r'(?i)\b(?:add_header|proxy_hide_header)\s+',direct):raise ValueError('Organic product proxy handlers changed')
    def at_server(pos):return not any(x[3]>0 and x[1]<pos+8<x[2] for x in blocks)
    matches=[m for m in CSP.finditer(body) if at_server(m.start())]
    all_direct=[m for m in ANY_CSP.finditer(body) if at_server(m.start())]
    if not matches or len(matches)!=len(all_direct):raise ValueError('Unsupported CSP directive in target server')
    policies=[m[3] for m in matches]
    mapped=make_map(policies) # validates every policy before any change
    new=body
    for n,m in reversed(list(enumerate(matches,1))):
        replacement=m[1]+'add_header '+m[2]+' '+VAR+'_'+str(n)+(m[4] or '')+m[5]
        new=new[:m.start()]+replacement+new[m.end():]
    return s[:b+1]+new+s[z-1:],mapped,len(matches)
if __name__=='__main__':
    p=pathlib.Path(sys.argv[2]);out,mapped,count=transform(p.read_text())
    if sys.argv[1]=='inspect':print('Exact product proxy and '+str(count)+' existing CSP directive(s) confirmed; only /products/ will allow GadgetGyz public upload images.')
    elif sys.argv[1]=='write':
        pathlib.Path(sys.argv[3]).write_text(out);pathlib.Path(sys.argv[4]).write_text(mapped)
    else:raise SystemExit('inspect/write')
