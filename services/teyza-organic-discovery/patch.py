#!/usr/bin/env python3
"""Conservative vhost transform. Unknown structures stop before installation."""
import pathlib,re,sys
ANCHOR='location = /api/gadgetgyz-catalogue-v1.json {'
HDR=re.compile(r'(?im)^([ \t]*)add_header[ \t]+X-Robots-Tag[ \t]+(["\'])(noindex,\s*nofollow)\2[ \t]+always[ \t]*;[ \t]*$')
MAP='''# Teyza organic discovery: default remains private.
map "$status:$request_uri" $teyza_organic_robots {
    default "noindex, nofollow";
    "200:/" "index, follow";
    "200:/download.html" "index, follow";
    ~^200:/products/ "";
}
'''
def structure(s):
    # Lexer handles comments, quoted strings, escapes, and variables.
    tok=re.compile(r'#([^\n]*)|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|\$\{[^}]*\}|[{};]')
    stack=[]; blocks=[]; start=0
    for m in tok.finditer(s):
        x=m.group()
        if x=='{':
            stack.append((start,m.start(),len(stack)));start=m.end()
        elif x=='}':
            if not stack:raise ValueError('unbalanced configuration')
            a,b,d=stack.pop();blocks.append((a,b,m.end(),d,s[a:b].strip()));start=m.end()
        elif x==';': start=m.end()
    if stack: raise ValueError('unbalanced configuration')
    return blocks
def clean_header(s):return re.sub(r'(?m)^\s*#.*$','',s).strip()
def target(s):
    if s.count(ANCHOR)!=1:raise ValueError('exact catalogue anchor not found once')
    p=s.index(ANCHOR)
    b=[x for x in structure(s) if x[0]<=p<x[2] and clean_header(x[4])=='server']
    if len(b)!=1:raise ValueError('one exact HTTPS server required')
    return b[0]
def route(path):
    return '\n    location '+path+' {\n        proxy_pass http://127.0.0.1:18650;\n        proxy_connect_timeout 2s;\n        proxy_read_timeout 5s;\n        proxy_set_header Host teyza.co.za;\n    }\n'
def patch(s):
    a,b,z,d,_=target(s)
    old=s[b+1:z-1]
    if not re.search(r'(?m)^\s*server_name\s+[^;]*\bteyza\.co\.za\b[^;]*;',old):raise ValueError('unexpected server_name')
    if not HDR.search(old):raise ValueError('expected explicit noindex/nofollow always header absent')
    if re.search(r'(?im)^\s*add_header\s+X-Robots-Tag\s+',HDR.sub('',old)):raise ValueError('unsupported alternate robots header')
    if '$teyza_organic_robots' in s or '127.0.0.1:18650' in s:raise ValueError('SEO already configured')
    if re.search(r'(?i)location\s+[^\n{]*(?:/sitemap\.xml|/products/)',old):raise ValueError('existing sitemap/product routes require review')
    # Only replace an existing exact robots location if it is a simple public return.
    rb=[x for x in structure('server {'+old+'}') if clean_header(x[4])=='location = /robots.txt']
    if len(rb)>1: raise ValueError('multiple robots routes')
    if rb:
        x=rb[0];start=x[0]-8;end=x[2]-8
        body=old[x[1]-8+1:end-1]
        # This limited shape is deliberately fail-closed, not a general Nginx parser.
        if not re.search(r'return\s+200\s+["\']User-agent:\s*\*(?:\\n|\s)+Disallow:\s*/(?:\\n|\s)*["\']\s*;',body,re.I):raise ValueError('unsupported existing robots route')
        stripped=re.sub(r'(?is)return\s+200\s+["\']User-agent:.*?["\']\s*;','',body)
        stripped=HDR.sub('',stripped)
        stripped=re.sub(r'(?im)^\s*default_type\s+text/plain\s*;','',stripped)
        if clean_header(stripped):raise ValueError('robots location contains extra directives')
        old=old[:start]+old[end:]
    old=HDR.sub(r'\1add_header X-Robots-Tag $teyza_organic_robots always;',old)
    old += route('= /robots.txt')+route('= /sitemap.xml')+route('^~ /products/')
    return s[:b+1]+old+s[z-1:]
if __name__=='__main__':
    p=pathlib.Path(sys.argv[2]); s=p.read_text()
    if sys.argv[1]=='inspect':
        target(s); out=patch(s); print('Exact catalogue HTTPS server, explicit private default and public route transform validated. No files changed.')
    elif sys.argv[1]=='write':
        pathlib.Path(sys.argv[3]).write_text(patch(s));pathlib.Path(sys.argv[4]).write_text(MAP)
    else:raise SystemExit('inspect/write')
