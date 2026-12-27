"""Recover only approved supplier images for the December Merchant diagnostics."""
import base64,hashlib,json,pathlib,re,subprocess,sys,urllib.parse,time
P=pathlib.Path
targets=["gg-BvzfOgFn0wp5cL6nYe5vv28mKG3oaKH-UtrSxMnQI2U","gg-Kn3-PBNiLcTiXXSCHHZhp-aJZ4kfpc--xPByGjkVkIo","gg-oBM1RbpJFBjJd8kLN8s7VvVTUGRhgghcHW0hhcnRVN4","gg-WO5F8usMiUTInFJTmZgaAfbsxTqenQy2OVRzEWWLz14","gg-hRZmGzpI-x8e_qaa31W_zVqwC3yuKw-aHYE8be6YVoA","gg-M_x1UbIPyxPK4qWk_CwH--WKUq4wRK3Iy6CV0LjueTc","gg-HhYlwbCKe8xcfbVEtES2S2nyY-MK8OVDRlMgSW31ycY","gg-gGsp1Q1OAR5hJKFMKxRB9Rx69LhqJmdB96ovQVOLfUI","gg-QlADHHNrQcY48gFw1mQc3PObn5__AEjLYcVrvhJFKP8","gg-neXZgJhWRfdyokHc3moCUWG1IASvEpzeikd-XPf9m80","gg-ClOB4uYLZ6RUW_OCWi40kaEgOGTdubWm7V7Bo-9umHE","gg-Wy7RiSziQdC5XgXzByeEYkfZVVUaGXOaYyhSMNTraRI","gg-t2F9RGTYhp5Iintaq1Uc9EObEUFVTPHwp-JplwU3v1M","gg-GSTrVDMC7B-I5PP997he6anwLQO5fq4Fi9-iLkI_L9g","gg-ui85Hd5UBUki96wExT9pTtX64x-DwZeJRFdbynW-qio","gg-9_deiMJmamuYo3t43InzrKjyc6opPTKZDQEkuDGzVO4"]
def target(i):
    return 'gg-'+base64.urlsafe_b64encode(bytes.fromhex(i)).decode().rstrip('=') in targets
def plan():
    public=json.loads(P('/var/lib/teyza-organic-public/items.json').read_text())['items']
    out={}
    for x in json.loads(P('/var/lib/teyza-gadgetgyz-163/checkout/stock.json').read_text())['products']:
        i=x['id']
        if i in public and target(i) and hashlib.sha256(('gadgetgyz-public\0'+x['sku']).encode()).hexdigest()==i and x['title']==public[i]['title']:
            out[i]=[x['sku'],x['title'],public[i]['imageUrl']]
    print(json.dumps(out))
def safe(u):
    return isinstance(u,str) and len(u)<800 and re.fullmatch(r'https://gadgetgyz\.com/wp-content/uploads/[a-zA-Z0-9_./+()%-]+\.(?:jpg|jpeg|webp|png)',u,re.I) and not re.search(r'\.\.|%2f|%5c|%25|%2e',u,re.I) and not re.search('placeholder|no-image|no_image',u,re.I)
def get(u):
    time.sleep(.35)
    return subprocess.run(['/usr/bin/curl','--disable','-fs','--proto','=https','--max-time','14','--max-filesize','12000000','-A','TeyzaCatalogue/1.0',u],check=True,stdout=subprocess.PIPE).stdout
def images(sku,title):
    for key,q in [('sku',sku),('search',sku),('search',' '.join(title.split()[:4]))]:
        try:
            data=json.loads(get('https://gadgetgyz.com/wp-json/wc/store/v1/products?'+urllib.parse.urlencode({key:q,'per_page':50})))
            hits=[p for p in data if p.get('sku')==sku]
            if len(hits)!=1:continue
            for img in hits[0]['images'][:8]:
                yield img.get('src')
                for part in reversed((img.get('srcset') or '').split(',')):
                    fields=part.split()
                    if len(fields)==2 and re.fullmatch(r'[0-9]+w',fields[1]) and int(fields[1][:-1])>=500: yield fields[0]
            return
        except Exception:continue
def fetch():
    from PIL import Image,ImageOps
    import io
    Image.MAX_IMAGE_PIXELS=20000000
    for i,(sku,title,original) in json.load(sys.stdin).items():
        seen=set()
        import itertools
        for u in itertools.chain(images(sku,title),[original]):
            if not safe(u) or u in seen:continue
            seen.add(u)
            if len(seen)>14:break
            try:
                im=Image.open(io.BytesIO(get(u)),formats=['JPEG','PNG','WEBP'])
                if min(im.size)<500 or im.width*im.height>20000000:continue
                im=ImageOps.exif_transpose(im).convert('RGBA')
                im.thumbnail((2400,2400))
                canvas=Image.new('RGB',im.size,'white')
                canvas.paste(im,mask=im.getchannel('A'))
                if max(b-a for a,b in canvas.getextrema())<12:continue
                canvas.save(i+'.jpg',quality=94)
                print('Recovered',i[:10],canvas.size,flush=True)
                break
            except Exception:continue
        if not P(i+'.jpg').exists():print('Unresolved',i[:10],title[:90].encode('ascii','replace').decode().replace('\n',' '),flush=True)
if __name__=='__main__':
    if sys.argv[1]=='plan':plan()
    elif sys.argv[1]=='fetch':fetch()
