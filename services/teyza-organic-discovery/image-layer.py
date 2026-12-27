# Keep a replacement only while the exact supplier ID and original image match.
photo_map=json.loads((ROOT/'photo-map.json').read_text())
photo_files={v[1] for v in photo_map.values()}
def apply_images(rows):
    for i,(old,name) in photo_map.items():
        if i in rows and rows[i]['imageUrl']==old:
            rows[i]['imageUrl']=c.BASE+'/products/photos/'+name
    return rows
base_render_photo=render
def render(path,*args):
    if path.startswith('/products/photos/'):
        name=path[len('/products/photos/'):]
        if name in photo_files and re.fullmatch(r'[a-f0-9]{64}\.jpg',name):
            return 200,'image/jpeg','index, follow',(ROOT/'photos'/name).read_bytes()
        return 404,'text/plain','noindex, nofollow','Not found'
    return base_render_photo(path,*args)
e.apply_images=apply_images
