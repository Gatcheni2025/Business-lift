#!/usr/bin/env python3
"""Conservative vhost transform. Unknown structures stop before installation."""
import pathlib,re,sys,glob,subprocess,os
ANCHOR='location = /api/gadgetgyz-catalogue-v1.json {'
HDR=re.compile(r'(?im)^([ \t]*)add_header[ \t]+X-Robots-Tag[ \t]+(["\'])(noindex,\s*nofollow)\2[ \t]+always[ \t]*;[ \t]*$')
MAP='''# Teyza organic discovery: default remains private.
map $request_uri $teyza_organic_robots {
    default "noindex, nofollow";
    "/" "index, follow";
    "/download.html" "index, follow";
    ~^/products/ "";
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
def reinforce_scoped_headers(old, required=True):
    # Agent registration is the sole observed page lacking the noindex header.
    # Do not alter unrelated location handlers or security header sets.
    wrapped='server {'+old+'}'
    scopes=structure(wrapped)
    roots=[x for x in scopes if clean_header(x[4])=='location = /agent-registration.html']
    if len(roots)>1:raise ValueError('Multiple agent registration routes require review')
    if not roots:
        if required:raise ValueError('Agent registration location not explicit; review static routing before applying')
        return old
    root=roots[0]
    insert=[]
    for a,b,z,d,h in scopes:
        if not root[1]<=b<root[2]:continue
        direct=wrapped[b+1:z-1]
        for q in sorted((x for x in scopes if x[3]==d+1 and b<x[1]<z),reverse=True):
            start=max(0,q[0]-b-1);end=q[2]-b-1
            direct=direct[:start]+'\n'+direct[end:]
        # If there are no local add_header directives inheritance already
        # supplies the restrictive server map for this route.
        if re.search(r'(?im)(?:^|;)\s*add_header\s+',direct) and not re.search(r'(?im)(?:^|;)\s*add_header\s+X-Robots-Tag\s+',direct):
            insert.append(b-8+1)
    for pos in sorted(insert,reverse=True):
        old=old[:pos]+'\n        add_header X-Robots-Tag "noindex, nofollow" always;'+old[pos:]
    return old
def patch(s, require_agent=True):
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
    old=reinforce_scoped_headers(old,require_agent)
    old += route('= /robots.txt')+route('= /sitemap.xml')+route('^~ /products/')
    return s[:b+1]+old+s[z-1:]
def source_paths(config_dump):
    return {pathlib.Path(x).resolve() for x in re.findall(r'(?m)^# configuration file (.+):$',config_dump)}
def include_paths(s,config_root=pathlib.Path("/etc/nginx")):
    result=[]
    for m in re.finditer(r'(?m)(?:^|[;{}])\s*include\s+([^;\n]+);',s):
        raw=m.group(1).strip().strip('"').strip("'")
        if not raw or '$' in raw:continue
        pattern=raw if raw.startswith('/') else str(config_root / raw)
        result.extend(pathlib.Path(x).resolve() for x in glob.glob(pattern))
    return result
def verify_home_layout(body):
    # Confirm we're patching the same serving block as the VPS home diagnostic,
    # not another HTTPS/redirect server with the same name.
    wrapped='server {'+body+'}'
    for name,expected in [('location = /','limit_except GET { deny all; } try_files /index.html =404;'),('location /','limit_except GET { deny all; } try_files $uri $uri.html =404;')]:
        routes=[x for x in structure(wrapped) if clean_header(x[4])==name]
        if len(routes)!=1:raise ValueError('Observed static home route not in catalogue server: '+name)
        x=routes[0]; got=' '.join(clean_header(wrapped[x[1]+1:x[2]-1]).split())
        if got!=expected:raise ValueError('Observed static home handler changed: '+name)
def plan(main,config_dump,config_root=pathlib.Path("/etc/nginx"),expected_uid=0):
    s=main.read_text()
    a,b,z,d,h=target(s); body=s[b+1:z-1]
    verify_home_layout(body)
    explicit=[x for x in structure('server {'+body+'}') if clean_header(x[4])=='location = /agent-registration.html']
    if explicit:
        return patch(s),None,None
    active=source_paths(config_dump)
    # Restrict search to includes reachable from this target server. A candidate
    # must be an active config file under /etc/nginx and uniquely referenced.
    pending=include_paths(body,config_root); reached=set()
    while pending:
        q=pending.pop()
        if q in reached:continue
        if q not in active or not q.is_relative_to(config_root) or not q.is_file() or q.stat().st_uid!=expected_uid:raise ValueError('Unexpected include source; review config')
        reached.add(q);pending.extend(include_paths(q.read_text(),config_root))
    candidates=[]
    for q in reached:
        txt=q.read_text()
        if any(clean_header(x[4])=='location = /agent-registration.html' for x in structure(txt)):
            candidates.append(q)
    if len(candidates)!=1:raise ValueError('Exact agent registration include not uniquely identified; review static routing before applying')
    q=candidates[0]
    if q!=config_root/'teyza-agent-native-125-location.conf':raise ValueError('Unexpected agent registration config source')
    refs=sum(include_paths(p.read_text(),config_root).count(q) for p in active if p.is_file())
    if refs!=1:raise ValueError('Agent registration include shared or ambiguous')
    old=q.read_text(); new=reinforce_scoped_headers(old)
    if new==old:raise ValueError('Agent location has no header override to correct')
    return patch(s,False),q,new
if __name__=='__main__':
    p=pathlib.Path(sys.argv[2]); s=p.read_text()
    dump=subprocess.run(['nginx','-T'],capture_output=True,text=True,check=True).stdout
    out,agent,new=plan(p,dump)
    if sys.argv[1]=='inspect':
        print('Exact catalogue HTTPS server, explicit private default and public route transform validated. No files changed.')
        print('Agent noindex source:',agent or p)
        print('Verified exact root and default static routes in same catalogue server; mapped noindex directives:',len(HDR.findall(s[target(s)[1]+1:target(s)[2]-1])))
    elif sys.argv[1]=='write':
        pathlib.Path(sys.argv[3]).write_text(out);pathlib.Path(sys.argv[4]).write_text(MAP)
        if agent:
            pathlib.Path(sys.argv[5]).write_text(str(agent));pathlib.Path(sys.argv[6]).write_text(new)
    else:raise SystemExit('inspect/write')
