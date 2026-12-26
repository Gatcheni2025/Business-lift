"""Load eight different public, current GadgetGyz items for a local UI render."""
import json
from pathlib import Path
from urllib.request import urlopen, Request, HTTPRedirectHandler, build_opener
from urllib.parse import urlsplit
import re

folder=Path('build/photo166')
folder.mkdir(exist_ok=True,parents=True)
with urlopen('https://teyza.co.za/api/gadgetgyz-catalogue-v1.json',timeout=20) as r:
    feed=json.load(r)
opener=build_opener(type('NoRedirect',(HTTPRedirectHandler,),{'redirect_request':lambda *args:None})())
rows=[]
categories=set()
tries=0
entries=feed['entries']
examples=[]
for keyword in ['wireless headphones','backpack','bluetooth speaker','kettle','gaming mouse','power bank','earbuds','watch']:
    selected=next((p for p in entries if keyword in p['title'].lower() and 'cable' not in p['title'].lower()),None)
    if selected:examples.append(selected)
for p in examples + entries[::max(1,len(entries)//40)]:
    if p['category'] in categories or not re.fullmatch('[a-f0-9]{64}',p['id']):continue
    u=urlsplit(p['imageUrl'])
    if u.scheme!='https' or u.netloc!='gadgetgyz.com' or not u.path.startswith('/wp-content/uploads/') or u.query:continue
    tries+=1
    if tries>16:break
    try:
        with opener.open(Request(p['imageUrl']),timeout=8) as r:
            if not r.headers.get_content_type().startswith('image/'):continue
            b=r.read(6000001)
            if len(b)>6000000:continue
    except OSError:
        continue
    rows.append(p)
    categories.add(p['category'])
    (folder/p['id']).write_bytes(b)
    if len(rows)==8:break
print('Public photos available',len(rows))
assert len(rows)>=4
feed['entries']=rows
(folder/'feed.json').write_text(json.dumps(feed))
