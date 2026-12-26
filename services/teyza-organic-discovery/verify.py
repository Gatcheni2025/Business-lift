"""Check the indexing safety boundary without reading private response bodies."""
import json,re,urllib.error,urllib.request,urllib.parse,subprocess,time
BASE='https://teyza.co.za'
API=('/api/gadgetgyz-catalogue-v1.json','/api/supplier-catalogue-v1.json')
PRIVATE=('/admin/','/agent-registration.html','/business-registration-public.html','/api/commerce/v1/supplier-checkout')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args): return None
def probe(path):
    request=urllib.request.Request(BASE+path,headers={'User-Agent':'TeyzaOrganicVerification/1.0'})
    opener=urllib.request.build_opener(NoRedirect())
    try: response=opener.open(request,timeout=15)
    except urllib.error.HTTPError as e: response=e
    with response:
        return response.code,','.join(response.headers.get_all('X-Robots-Tag') or [])
def classify(header):
    tokens=set(re.findall(r'(?<![a-z])(?:noindex|index)(?![a-z])',header.lower()))
    if 'noindex' in tokens:return 'noindex'
    if 'index' in tokens:return 'index'
    return 'unspecified'
def parse_curl_headers(raw):
    # Only status and robots headers are retained; no cookies or other values.
    blocks=re.split(r'\r?\n\r?\n',raw.strip())
    for block in reversed(blocks):
        lines=block.splitlines()
        if not lines or not lines[0].startswith('HTTP/'):continue
        status=int(lines[0].split()[1])
        headers=[x.split(':',1)[1].strip() for x in lines[1:] if x.lower().startswith('x-robots-tag:')]
        return status,','.join(headers)
    raise ValueError('No HTTP response from HTTPS listener')
def local_probe(path):
    r=subprocess.run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--silent','--show-error','--max-time','5','--dump-header','-','--output','/dev/null',BASE+path],capture_output=True,text=True)
    if r.returncode:raise ValueError('Local HTTPS listener did not answer')
    return parse_curl_headers(r.stdout)
def await_indexable(path,prober=local_probe,attempts=8,wait=lambda:time.sleep(2),label="Local"):
    last='unreachable'
    for n in range(attempts):
        try:
            status,header=prober(path);kind=classify(header)
            last=f'HTTP {status}, robots={kind}'
            if status==200 and kind=='index':return
        except (ValueError,OSError):last='unreachable'
        if n+1<attempts:wait()
    raise ValueError(label+' public header mismatch: '+path+' ('+last+')')
def private_safe(status,header):
    return status in (401,403,404,410) or classify(header)=='noindex'
def baseline(prober=probe):
    result={}
    for path in API:
        status,header=prober(path)
        kind=classify(header)
        if status!=200 or kind=='index':raise ValueError('Unexpected baseline API classification: '+path)
        result[path]=kind
    for path in PRIVATE:
        status,header=prober(path)
        # Known pre-existing public signup-page header gap: the global deny
        # robots policy still excludes it. Require explicit noindex afterward.
        if path=='/agent-registration.html' and status==200 and classify(header)=='unspecified':continue
        if not private_safe(status,header):raise ValueError('Private path baseline not confirmed restrictive: '+path)
    return result
def regression(before,prober=probe):
    after=baseline(prober)
    if before!=after:raise ValueError('API indexing classification changed')
    for path in PRIVATE:
        status,header=prober(path)
        if not private_safe(status,header):raise ValueError('Private path remains indexable: '+path)
def robot_rules(body):
    allow=[];deny=[]
    for line in body.splitlines():
        key,sep,val=line.partition(':')
        if key.lower()=='allow':allow.append(val.strip())
        if key.lower()=='disallow':deny.append(val.strip())
    if deny!=['/']:raise ValueError('Robots default must deny')
    allowed_expected={'/$','/download.html$','/products/','/assets/app-first.css$','/assets/app/wordmark-light.svg$','/sitemap.xml$'}
    if set(allow)!=allowed_expected or len(allow)!=len(allowed_expected):raise ValueError('Unexpected robots allow rules')
    return allow
def allowed(path,rules):
    return any((path==r[:-1] if r.endswith('$') else path.startswith(r)) for r in rules)
def verify_sitemap_robots(body,locations):
    rules=robot_rules(body)
    for location in locations:
        u=urllib.parse.urlsplit(location)
        if u.scheme!='https' or u.netloc!='teyza.co.za' or u.query or u.fragment or not allowed(u.path,rules):raise ValueError('Sitemap URL blocked by robots: '+location)
    for path in API+PRIVATE:
        if allowed(path,rules):raise ValueError('Restricted path allowed by robots: '+path)
