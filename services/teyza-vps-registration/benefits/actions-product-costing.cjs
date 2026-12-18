'use strict';
const {randomBytes,createHash}=require('node:crypto');
const day="(now() AT TIME ZONE 'Africa/Johannesburg')::date";
const active="NOT p.withdrawn AND p.expires>now() AND NOT EXISTS (SELECT 1 FROM flags WHERE kind='post' AND object_id=p.id GROUP BY object_id HAVING count(*)>=3)";
const notHidden="NOT EXISTS (SELECT 1 FROM flags WHERE kind='review' AND object_id=r.order_id GROUP BY object_id HAVING count(*)>=3)";
function check(test,message='Check the information and try again.',status=400){
 if(!test)throw Object.assign(new Error(message),{status});
}
const denied=()=>check(false,'This action is unavailable for your account.',403);
const conflict=()=>check(false,'This item has changed or is no longer available. Refresh and try again.',409);
function id(s){check(typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s));return s;}
function str(s,max=120,min=1){
 check(typeof s==='string'&&s.trim().length>=min&&s.trim().length<=max&&!/[\x00-\x1f\x7f\u202e]/u.test(s));
 return s.trim();
}
function clean(s,max=120,min=1){
 const a=str(s,max,min);
 check(!/https?:|www\.|@|(?:\d[\s().+-]*){9}/i.test(a),'Leave contact details and links out of public text.');
 return a;
}
function number(n,min=1,max=5000000){check(Number.isSafeInteger(n)&&n>=min&&n<=max);return n;}
function bool(n){check(typeof n==='boolean');return n;}
function choice(n,values){check(values.includes(n));return n;}
function position(d){
 check(Number.isFinite(d.lat)&&Number.isFinite(d.lon)&&d.lat>=-35&&d.lat<=-22&&d.lon>=16&&d.lon<=34,'Choose a location in South Africa.');
 return [d.lat,d.lon,choice(d.km,[1,3,5,10,20,30,50])];
}
const hash=s=>createHash('sha256').update(s).digest('hex');
const distance='12742*asin(sqrt(least(1,greatest(0,power(sin(radians(s.lat-$1::float8)/2),2)+cos(radians(s.lat))*cos(radians($1::float8))*power(sin(radians(s.lon-$2::float8)/2),2)))))';
const listing='s.id,s.name,s.lat,s.lon,s.area,s.city,s.province,s.address,s.phone,s.logo,s.about,s.category,s.selling,s.pickup,t.opens,t.closes,t.days,t.wholesale,t.tagline';
const spotlight="EXISTS(SELECT 1 FROM featured f WHERE f.shop=s.id AND f.product IS NULL AND f.post IS NULL AND now() BETWEEN f.starts AND f.ends)";
const posts="p.id,p.shop,p.kind,p.title,p.price,p.created,p.expires,p.mime,EXISTS(SELECT 1 FROM featured f WHERE f.shop=p.shop AND f.post=p.id AND now() BETWEEN f.starts AND f.ends) promoted";
const common=" FROM shops s LEFT JOIN settings t ON t.shop=s.id ";
const within="s.lat BETWEEN -35 AND -22 AND s.lon BETWEEN 16 AND 34 AND abs(s.lat-$1::float8)<=$3::float8/109 AND abs(s.lon-$2::float8)<=$3::float8/88 AND "+distance+"<=$3";
const ratings="(SELECT round(avg(r.stars),1)::float8 FROM reviews r JOIN orders o ON o.id=r.order_id AND o.eligible WHERE r.shop=s.id AND "+notHidden+") rating";
const todayBirthday="EXISTS (SELECT FROM birthdays WHERE customer=$1 AND md=to_char("+day+",'MM-DD'))";
function tx(q){
 const all=async(sql,...params)=>(await q.query(sql,params)).rows;
 const one=async(...args)=>(await all(...args))[0];
 const must=async(...args)=>(await one(...args))||conflict();
 const lock=async name=>one("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",'local:'+name);
 return {all,one,must,lock};
}
async function publicPage(q,shop){
 const {all,must}=tx(q);
 const info=await must('SELECT '+listing+','+ratings+common+'WHERE s.id=$1 AND t.online',id(shop));
 const products=await all('SELECT name,price,category FROM stock WHERE shop=$1 AND stock>0 ORDER BY name LIMIT 100',shop);
 const offers=await all('SELECT '+posts+' FROM posts p WHERE p.shop=$1 AND '+active+" AND kind='deal' ORDER BY promoted DESC,p.created DESC LIMIT 20",shop);
 return {info,products,offers};
}
async function execute(q,v,action,d,media){
 check(d&&typeof d==='object'&&!Array.isArray(d));
 const {all,one,must,lock}=tx(q);
 const u=v.firebaseUid;
 const owner=async()=>{
  const {shop}=await one('SELECT owner_id($1,$2,$3,$4) shop',u,v.providerId,v.providerSubject,v.email);
  if(!shop||shop!==d.owner)denied();
  return shop;
 };
 const ready=async shop=>must('SELECT id FROM shops WHERE id=$1',id(shop));
 const near=async()=>{
  // Public address and public business contact fields only. No user coordinates in response.
  const args=position(d);
  const term=str(d.search??'',80,0);
  const found=term.length>=3;
  const shops=await all('SELECT '+listing+','+ratings+','+spotlight+' promoted,round(('+distance+')::numeric,1)::float8 km,'+
   'EXISTS(SELECT 1 FROM follows WHERE customer=$4 AND shop=s.id) following'+common+
   'WHERE s.lat IS NOT NULL AND s.lon IS NOT NULL AND NOT EXISTS (SELECT FROM muted WHERE customer=$4 AND shop=s.id) AND ('+within+' OR ($5 AND (strpos(lower(s.name),lower($6))>0 OR strpos(lower(concat_ws(chr(32),s.area,s.city,s.province)),lower($6))>0))) '+
   'AND (NOT $5 OR strpos(lower(s.name),lower($6))>0 OR strpos(lower(concat_ws(chr(32),s.area,s.city,s.province)),lower($6))>0) ORDER BY promoted DESC,km,s.id LIMIT 80',...args,u,found,term);
  const ids=shops.map(r=>r.id);
  const products=await all('SELECT p.id,p.name,p.shop,p.price,p.category,p.stock>0 available,EXISTS(SELECT 1 FROM watches WHERE customer=$1 AND product=p.id) watching,'+
   'EXISTS(SELECT 1 FROM featured f WHERE f.shop=p.shop AND f.product=p.id AND now() BETWEEN f.starts AND f.ends) promoted FROM stock p WHERE p.shop=ANY($2::text[]) ORDER BY promoted DESC,p.name,p.price LIMIT 1200',u,ids);
  const feed=await all('SELECT '+posts+' FROM posts p WHERE p.shop=ANY($1::text[]) AND '+active+
   " AND NOT EXISTS(SELECT FROM flags WHERE customer=$2 AND object_id=p.id AND kind='post') ORDER BY promoted DESC,p.created DESC LIMIT 240",ids,u);
  const slots=await all("SELECT id,shop,title,price,start_at,end_at FROM slots WHERE shop=ANY($1::text[]) AND start_at>now() AND NOT cancelled AND customer IS NULL ORDER BY start_at LIMIT 320",ids);
  const reviews=await all('SELECT r.order_id id,r.shop,r.stars,r.detail,r.reply FROM reviews r JOIN orders o ON o.id=r.order_id AND o.eligible WHERE r.shop=ANY($1::text[]) AND '+notHidden+
   " AND NOT EXISTS(SELECT FROM flags WHERE customer=$2 AND object_id=r.order_id AND kind='review') ORDER BY r.created DESC LIMIT 240",ids,u);
  const cards=await all('SELECT id,shop,unit,target,reward FROM programs WHERE shop=ANY($1::text[]) AND ended IS NULL',ids);
  return {shops,products,feed,slots,reviews,cards};
 };
 const activity=async buyer=>{
  const params=buyer?[u,buyer]:[u];
  const where='a.customer=$1 AND '+(buyer?'a.buyer=$2':'a.buyer IS NULL');
  const requests=await all('SELECT a.id,a.title,a.qty,a.budget,a.topic,a.method,a.closed,a.selected,a.expires,a.expires>now() AND NOT a.closed live FROM requests a WHERE '+where+' ORDER BY a.created DESC LIMIT 100',...params);
  const quotes=await all('SELECT x.id,x.shop,s.name,s.lat,s.lon,x.request,x.amount,x.details,x.issued,x.invoiced,m.km FROM quotes x JOIN requests a ON a.id=x.request JOIN matches m ON m.shop=x.shop AND m.request=x.request JOIN shops s ON s.id=x.shop WHERE '+where+' ORDER BY x.amount LIMIT 400',...params);
  return {requests,quotes};
 };
 const newRequest=async buyer=>{
  const topic=buyer?'wholesale':choice(d.topic,['product','service']);
  const origin=buyer?await must('SELECT lat,lon FROM shops WHERE id=$1',buyer):d;
  const coords=position({lat:origin.lat,lon:origin.lon,km:d.km});
  const title=clean(d.title,160,3);
  await lock(u);
  check(!(await one("SELECT 1 FROM requests WHERE customer=$1 AND created>now()-interval '1 day' OFFSET 9",u)),'You can send ten requests in 24 hours.',429);
  const r=await must('INSERT INTO requests(customer,buyer,topic,title,qty,budget,method) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',u,buyer,topic,title,number(d.qty,1,1000000),d.budget==null?null:number(d.budget),choice(d.method,['Collect','Delivery','At business','On site']));
  const matches=await all('INSERT INTO matches(request,shop,km) SELECT $4,s.id,round(('+distance+')::numeric,1)'+common+'WHERE '+within+
   ' AND NOT EXISTS(SELECT FROM muted WHERE customer=$6 AND shop=s.id) AND ($5::text IS NULL OR (t.wholesale AND s.id<>$5)) ORDER BY '+distance+' LIMIT 50 RETURNING shop',...coords,r.id,buyer,u);
  check(matches.length,'No eligible businesses in this radius. Try a wider area.',409);
  return {id:r.id,count:matches.length};
 };
 if(action==='near')return near();
 if(action==='request')return newRequest(d.topic==='wholesale'?await owner():null);
 if(action==='mute'){
  const key=id(d.shop);
  if(bool(d.enabled)){
   await ready(key);
   await all('INSERT INTO muted VALUES ($1,$2) ON CONFLICT DO NOTHING',u,key);
   await all('DELETE FROM follows WHERE customer=$1 AND shop=$2',u,key);
   await all('DELETE FROM watches w USING stock p WHERE w.customer=$1 AND w.product=p.id AND p.shop=$2',u,key);
  }else await all('DELETE FROM muted WHERE customer=$1 AND shop=$2',u,key);
  return {};
 }
 if(action==='follow'||action==='watch'){
  const follow=action==='follow', key=id(d.id);
  if(bool(d.enabled)){
   if(follow)await ready(key);else await must('SELECT id FROM stock WHERE id=$1',key);
   await all(follow?'INSERT INTO follows(customer,shop) VALUES($1,$2) ON CONFLICT DO NOTHING':'INSERT INTO watches(customer,product) VALUES($1,$2) ON CONFLICT DO NOTHING',u,key);
  }else await all(follow?'DELETE FROM follows WHERE customer=$1 AND shop=$2':'DELETE FROM watches WHERE customer=$1 AND product=$2',u,key);
  return {};
 }
 if(action==='visit'){
  await ready(d.shop);
  await all('INSERT INTO visits(customer,shop,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',u,d.shop,choice(d.kind,['view','call','directions','chat']));
  return {};
 }
 if(action==='select'||action==='close'){
  const buyer=d.owner?await owner():null;
  const req=await must('SELECT id FROM requests WHERE customer=$1 AND id=$2 AND buyer IS NOT DISTINCT FROM $3 AND NOT closed AND expires>now() FOR UPDATE',u,id(d.id),buyer);
  const chosen=action==='select'?(await must('SELECT x.id FROM quotes x JOIN shops s ON s.id=x.shop WHERE request=$1 AND x.id=$2',req.id,id(d.quote))).id:null;
  await all('UPDATE requests SET selected=$1,closed=true WHERE id=$2',chosen,req.id);
  return {};
 }
 if(action==='book'){
  await must('UPDATE slots b SET customer=$1 FROM shops s WHERE b.shop=s.id AND b.id=$2 AND b.start_at>now() AND b.customer IS NULL AND NOT b.cancelled AND b.price=$3 RETURNING b.id',u,id(d.id),number(d.price,0));
  return {};
 }
 if(action==='cancel'){
  await must('UPDATE slots SET customer=NULL WHERE id=$1 AND customer=$2 AND start_at>now() AND NOT cancelled RETURNING id',id(d.id),u);
  return {};
 }
 if(action==='birthday'){
  if(d.md===null){await all('DELETE FROM birthdays WHERE customer=$1',u);return {};}
  const md=str(d.md,5,5),dt=new Date('2000-'+md+'T00:00:00Z');
  check(/^\d\d-\d\d$/.test(md)&&Number.isFinite(+dt)&&dt.toISOString().slice(5,10)===md,'Use a valid month and day.');
  await must("INSERT INTO birthdays(customer,md) VALUES($1,$2) ON CONFLICT(customer) DO UPDATE SET md=excluded.md,changed=now() WHERE birthdays.changed<now()-interval '365 days' OR birthdays.md=excluded.md RETURNING md",u,md);
  return {};
 }
 if(action==='birthday_claim'){
  const p=await must("SELECT p.title,p.shop FROM posts p JOIN shops s ON p.shop=s.id WHERE "+todayBirthday+" AND p.kind='birthday' AND p.id=$2 AND "+active,u,id(d.id));
  return must("INSERT INTO vouchers(shop,customer,birthday_year,benefit) VALUES($1,$2,extract(year FROM "+day+"),$3) ON CONFLICT DO NOTHING RETURNING id",p.shop,u,p.title);
 }
 if(action==='review'||action==='warranty'){
  const order=await must('SELECT shop FROM orders WHERE id=$1 AND customer=$2 AND eligible',id(d.id),u);
  if(action==='review'){
   await must('INSERT INTO reviews(order_id,shop,customer,stars,detail) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING order_id',d.id,order.shop,u,number(d.stars,1,5),clean(d.detail,300,2));
  }else{
   check(typeof d.expires==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d.expires));
   await all('INSERT INTO warranties(order_id,customer,note,expires) VALUES($1,$2,$3,$4) ON CONFLICT(order_id) DO UPDATE SET note=excluded.note,expires=excluded.expires WHERE warranties.customer=$2',d.id,u,str(d.note,300),d.expires);
  }
  return {};
 }
 if(action==='report'){
  const kind=choice(d.kind,['post','review']);
  await must(kind==='post'?'SELECT id FROM posts WHERE id=$1':'SELECT order_id FROM reviews WHERE order_id=$1',id(d.id));
  await all('INSERT INTO flags(customer,kind,object_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',u,kind,d.id);
  return {};
 }
 if(action==='family'){
  const code=randomBytes(12).toString('hex');
  await lock(id(d.id));
  await must("SELECT id FROM orders WHERE id=$1 AND customer=$2 AND mode='collection' AND paid AND status='ready'",d.id,u);
  if(d.revoke===true){await all('DELETE FROM pickup WHERE order_id=$1 AND used IS NULL',d.id);return {};}
  return {...await must("INSERT INTO pickup(order_id,code_hash,expires) VALUES($1,$2,now()+interval '24 hours') ON CONFLICT(order_id) DO UPDATE SET code_hash=$2,expires=excluded.expires WHERE pickup.used IS NULL RETURNING expires",d.id,hash(code)),code};
 }

 if(action==='mine'||action==='earn'){
  await lock('points:'+u);
  // Only completed, non-refunded orders after a card starts count. One stamp per order.
  await all("INSERT INTO stamps(program,customer,order_id,points) SELECT c.id,o.customer,o.id,CASE WHEN c.unit='visit' THEN 1 ELSE o.subtotal END FROM orders o JOIN programs c ON c.shop=o.shop AND o.updated_at>=c.started AND (c.ended IS NULL OR o.updated_at<c.ended) WHERE o.customer=$1 AND o.eligible ON CONFLICT DO NOTHING",u);
  const cards=await all("SELECT c.id,c.shop,s.name,c.reward,c.unit,c.target,c.ended,coalesce(sum(z.points) FILTER(WHERE o.eligible),0)::bigint::text points,(SELECT count(*)::int FROM vouchers v WHERE v.program=c.id AND v.customer=$1) issued FROM programs c JOIN shops s ON s.id=c.shop LEFT JOIN stamps z ON z.program=c.id AND z.customer=$1 LEFT JOIN orders o ON z.order_id=o.id WHERE EXISTS (SELECT FROM follows WHERE customer=$1 AND shop=c.shop AND c.ended IS NULL) OR z.program IS NOT NULL GROUP BY c.id,s.name ORDER BY c.started DESC",u);
  for(const c of cards){
   c.points=c.unit==='rand'?Math.floor(Number(c.points)/100):Number(c.points);
   c.available=Math.max(0,Math.floor(c.points/c.target)-c.issued);
  }
  if(action==='earn'){
   const c=cards.find(c=>c.id===id(d.id));
   if(!c?.available)conflict();
   return must('INSERT INTO vouchers(shop,customer,benefit,program,batch) VALUES($1,$2,$3,$4,$5) RETURNING id',c.shop,u,c.reward,c.id,c.issued+1);
  }
  const muted=await all('SELECT s.id,s.name FROM muted m JOIN shops s ON s.id=m.shop WHERE m.customer=$1',u);
  const favs=await all('SELECT '+listing+common+' JOIN follows f ON f.shop=s.id WHERE f.customer=$1 ORDER BY s.name',u);
  const watches=await all('SELECT p.id,p.name,p.price,p.shop,s.name business,p.stock>0 available FROM watches w JOIN stock p ON p.id=w.product JOIN shops s ON s.id=p.shop WHERE w.customer=$1',u);
  const notices=await all("SELECT "+posts+",s.name FROM posts p JOIN shops s ON s.id=p.shop JOIN follows f ON f.shop=p.shop AND f.customer=$1 WHERE "+active+" AND NOT EXISTS(SELECT FROM flags WHERE customer=$1 AND object_id=p.id AND kind='post') ORDER BY p.created DESC LIMIT 100",u);
  const newStock=await all("SELECT p.id,p.name,p.price,s.name business FROM stock p JOIN shops s ON s.id=p.shop JOIN follows f ON f.shop=p.shop AND f.customer=$1 WHERE p.stock>0 AND p.updated_at>greatest(f.created,now()-interval '7 days') ORDER BY p.updated_at DESC LIMIT 60",u);
  const receipts=await all("SELECT o.id,o.shop,s.name,o.items,o.subtotal,o.total,o.updated_at,o.status,o.mode,o.paid,o.eligible,r.stars,w.note,w.expires,k.used,k.expires AS code_expires FROM orders o LEFT JOIN shops s ON s.id=o.shop LEFT JOIN reviews r ON r.order_id=o.id LEFT JOIN warranties w ON w.order_id=o.id LEFT JOIN pickup k ON k.order_id=o.id WHERE o.customer=$1 AND (o.eligible OR o.mode='collection' AND o.status IN ('requested','confirmed','preparing','ready')) ORDER BY o.created_at DESC LIMIT 200",u);
  const vouchers=await all("SELECT v.id,v.shop,s.name,v.benefit,v.used,v.created FROM vouchers v JOIN shops s ON s.id=v.shop WHERE v.customer=$1 ORDER BY v.created DESC LIMIT 120",u);
  const bookings=await all("SELECT b.id,b.shop,s.name,b.title,b.start_at,b.end_at,b.price,b.cancelled FROM slots b LEFT JOIN shops s ON s.id=b.shop WHERE b.customer=$1 ORDER BY b.start_at DESC LIMIT 100",u);
  const bday=await one("SELECT md,md=to_char("+day+",'MM-DD') today FROM birthdays WHERE customer=$1",u);
  return {...await activity(null),muted,favs,watches,notices,newStock,cards,receipts,vouchers,bookings,bday};
 }
 const shop=await owner();
 // Costs are returned only after the same verified owner/active listing check
 // as other Local seller tools. Neither public feed nor buyer requests join this table.
 if(action==='sourcing_products'){
  return {shop,products:await all('SELECT id,catalogue_product AS "catalogueProduct",name,category,selling_cents AS "priceCents",cost_cents AS "costCents" FROM sourcing_products WHERE shop=$1 ORDER BY name,id LIMIT 500',shop)};
 }
 if(action==='sourcing_save'){
  await lock(shop);
  let catalogue=d.catalogueProduct==null?null:id(d.catalogueProduct);
  let name=clean(d.name,120,3),category=clean(d.category,80);
  const cost=number(d.costCents,0),price=number(d.priceCents);
  if(catalogue){
   const p=await must('SELECT name,category,price FROM stock WHERE shop=$1 AND id=$2',shop,catalogue);
   name=p.name;category=p.category;
   check(price===p.price,'The selling price has changed. Refresh your catalogue.',409);
  }
  if(d.id!=null){
   return must('UPDATE sourcing_products SET name=$3,category=$4,selling_cents=$5,cost_cents=$6,updated_at=now() WHERE id=$1 AND shop=$2 AND catalogue_product IS NOT DISTINCT FROM $7::uuid RETURNING id',id(d.id),shop,name,category,price,cost,catalogue);
  }
  check(!(await one('SELECT 1 FROM sourcing_products WHERE shop=$1 OFFSET 499 LIMIT 1',shop)),'Product limit reached.',409);
  return must('INSERT INTO sourcing_products(shop,catalogue_product,name,category,selling_cents,cost_cents) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(shop,catalogue_product) DO UPDATE SET name=excluded.name,category=excluded.category,selling_cents=excluded.selling_cents,cost_cents=excluded.cost_cents,updated_at=now() RETURNING id',shop,catalogue,name,category,price,cost);
 }
 if(action==='sourcing_remove'){
  return must('DELETE FROM sourcing_products WHERE shop=$1 AND id=$2 RETURNING id',shop,id(d.id));
 }
 if(action==='advert_product'){
  const p=await must('SELECT id,name,price FROM stock WHERE shop=$1 AND id=$2 AND stock>0',shop,id(d.id));
  return {shop,product:p};
 }
 if(action==='seller'){
  const info=await one('SELECT '+listing+',t.online,t.alert,'+ratings+common+' WHERE s.id=$1',shop);
  const feed=await all('SELECT '+posts+',p.withdrawn FROM posts p WHERE p.shop=$1 AND p.expires>now() AND NOT p.withdrawn ORDER BY p.created DESC',shop);
  const leads=await all("SELECT a.id,a.topic,a.title,a.qty,a.budget,a.method,m.km,a.expires,a.selected,x.amount,x.details,x.id quote,x.invoiced FROM matches m JOIN requests a ON a.id=m.request LEFT JOIN quotes x ON x.request=m.request AND x.shop=m.shop WHERE m.shop=$1 AND a.customer<>$2 AND (a.selected=x.id OR (a.expires>now() AND NOT a.closed)) ORDER BY a.created DESC LIMIT 150",shop,u);
  const slots=await all("SELECT id,title,price,start_at,end_at,customer IS NOT NULL booked FROM slots WHERE shop=$1 AND NOT cancelled AND end_at>now() ORDER BY start_at LIMIT 200",shop);
  const stock=await all('SELECT id,name,category,price,stock FROM stock WHERE shop=$1 ORDER BY stock,name',shop);
  const reviews=await all('SELECT r.order_id id,r.stars,r.detail,r.reply FROM reviews r JOIN orders o ON o.id=r.order_id AND o.eligible WHERE r.shop=$1 AND '+notHidden+' ORDER BY r.created DESC LIMIT 100',shop);
  const card=await one('SELECT id,reward,target,unit FROM programs WHERE shop=$1 AND ended IS NULL',shop);
  const customers=await all("WITH list AS (SELECT customer FROM follows WHERE shop=$1 UNION SELECT customer FROM orders WHERE shop=$1 AND eligible) SELECT l.customer, f.created IS NOT NULL following,count(o.id)::int purchases,max(o.updated_at) last FROM list l LEFT JOIN follows f ON f.shop=$1 AND f.customer=l.customer LEFT JOIN orders o ON o.customer=l.customer AND o.shop=$1 AND o.eligible GROUP BY l.customer,f.created ORDER BY purchases DESC LIMIT 150",shop);
  for(const row of customers){row.alias=hash(shop+':'+row.customer).slice(0,10);delete row.customer;}
  const stats=await one("SELECT count(*)::int orders,count(*) FILTER(WHERE eligible)::int completed,coalesce(sum(total) FILTER(WHERE eligible),0)::text sales,(SELECT count(*)::int FROM follows WHERE shop=$1) followers,(SELECT count(*)::int FROM matches m JOIN requests a ON m.request=a.id WHERE m.shop=$1 AND a.created>now()-interval '30 days' AND a.customer<>$2) enquiries,(SELECT count(*)::int FROM (SELECT customer FROM orders WHERE shop=$1 AND eligible GROUP BY customer HAVING count(*)>1) a) returning_count FROM orders WHERE shop=$1 AND created_at>now()-interval '30 days'",shop,u);
  for(const r of await all("SELECT kind,count(*)::int n FROM visits WHERE shop=$1 AND day>"+day+"-30 GROUP BY kind",shop))stats[r.kind]=r.n;
  const suppliers=await all('SELECT s.id,s.name,s.area,s.lat,s.lon FROM shops s JOIN settings t ON t.shop=s.id AND t.wholesale WHERE s.id<>$1 ORDER BY s.name LIMIT 150',shop);
  return {info,feed,leads,slots,stock,reviews,card,customers,stats,suppliers,...await activity(shop)};
 }
 if(action==='settings'){
  const days=d.days;check(Array.isArray(days)&&days.length<=7&&new Set(days).size===days.length);
  days.forEach(n=>number(n,1,7));
  await all('INSERT INTO settings(shop,opens,closes,days,wholesale,online,alert,tagline) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(shop) DO UPDATE SET opens=$2,closes=$3,days=$4,wholesale=$5,online=$6,alert=$7,tagline=$8',shop,number(d.opens,0,1439),number(d.closes,0,1439),days,bool(d.wholesale),bool(d.online),number(d.alert,0,9999),clean(d.tagline,180,0));
  return {};
 }
 if(action==='post'){
  const kind=choice(d.kind,['deal','status','birthday']);
  check(!media||kind==='status');
  await lock(shop);
  check(!await one("SELECT 1 FROM posts WHERE shop=$1 AND created>now()-interval '24 hours' OFFSET 19",shop),'Daily post limit reached.',429);
  const ttl=kind==='status'?24:number(d.hours,1,kind==='birthday'?24*365:24*7);
  const row=await one("INSERT INTO posts(shop,kind,title,price,expires,media,mime) VALUES($1,$2,$3,$4,now()+make_interval(hours=>$5::int),$6,$7) ON CONFLICT DO NOTHING RETURNING id",shop,kind,clean(d.title,240,3),kind==='deal'?number(d.price):null,ttl,media?.bytes,media?.mime);
  check(row,'One status per day. You can post another tomorrow.',409);
  return row;
 }
 if(action==='withdraw'){
  return must('UPDATE posts SET withdrawn=true,media=NULL,mime=NULL WHERE id=$1 AND shop=$2 RETURNING id',id(d.id),shop);
 }
 if(action==='quote'){
  await must("SELECT a.id FROM requests a JOIN matches m ON m.request=a.id WHERE a.id=$1 AND m.shop=$2 AND a.customer<>$3 AND NOT a.closed AND a.expires>now() FOR UPDATE OF a",id(d.id),shop,u);
  return must("INSERT INTO quotes(request,shop,amount,details) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",d.id,shop,number(d.amount),clean(d.details,340,2));
 }
 if(action==='invoice'){
  return must("UPDATE quotes x SET invoiced=now() FROM requests a WHERE x.id=$1 AND x.shop=$2 AND a.id=x.request AND a.selected=x.id AND x.invoiced IS NULL RETURNING x.id",id(d.id),shop);
 }
 if(action==='slot'){
  const at=number(d.start,1,4102444800000),minutes=number(d.minutes,10,720);
  await lock(shop);
  return must("WITH b AS (SELECT to_timestamp($3::float8/1000) a) INSERT INTO slots(shop,title,start_at,end_at,price) SELECT $1,$2,b.a,b.a+make_interval(mins=>$4::int),$5 FROM b WHERE b.a BETWEEN now() AND now()+interval '1 year' AND NOT EXISTS(SELECT 1 FROM slots WHERE shop=$1 AND NOT cancelled AND start_at<b.a+make_interval(mins=>$4::int) AND end_at>b.a) RETURNING id",shop,clean(d.title),at,minutes,number(d.price,0));
 }
 if(action==='remove_slot'){
  return must('UPDATE slots SET cancelled=true WHERE id=$1 AND shop=$2 AND start_at>now() AND NOT cancelled RETURNING id',id(d.id),shop);
 }
 if(action==='program'){
  await lock(shop);
  return must('INSERT INTO programs(shop,unit,target,reward) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',shop,choice(d.unit,['visit','rand']),number(d.target,1,100000),clean(d.reward));
 }
 if(action==='end_program'){
  return must('UPDATE programs SET ended=now() WHERE shop=$1 AND id=$2 AND ended IS NULL RETURNING id',shop,id(d.id));
 }
 if(action==='redeem'){
  // Recheck eligible orders at the counter, including any intervening refunds.
  const voucher=await must("SELECT * FROM vouchers WHERE shop=$1 AND id=$2 AND used IS NULL FOR UPDATE",shop,id(d.code));
  if(voucher.program){
   const card=await must("SELECT c.target,c.unit,COALESCE(sum(z.points) FILTER(WHERE o.eligible),0) AS points FROM programs c JOIN stamps z ON c.id=z.program JOIN orders o ON o.id=z.order_id WHERE c.id=$1 AND z.customer=$2 GROUP BY c.id",voucher.program,voucher.customer);
   if(Number(card.points)<card.target*(card.unit==='rand'?100:1)*voucher.batch)conflict();
  }
  return must('UPDATE vouchers SET used=now() WHERE id=$1 RETURNING benefit',d.code);
 }
 if(action==='collect'){
  check(typeof d.code==='string'&&/^[0-9a-f]{24}$/.test(d.code));
  const b=await must("SELECT k.order_id FROM pickup k JOIN orders o ON o.id=k.order_id WHERE code_hash=$1 AND o.shop=$2 AND o.status='ready' AND o.mode='collection' AND o.paid AND k.used IS NULL AND k.expires>now() FOR UPDATE OF k",hash(d.code),shop);
  return must("UPDATE pickup SET used=now() WHERE order_id=$1 AND used IS NULL RETURNING order_id",b.order_id);
 }
 if(action==='reply')return must('UPDATE reviews SET reply=$3 WHERE order_id=$1 AND shop=$2 RETURNING order_id',id(d.id),shop,clean(d.reply,300,2));
 denied();
}
module.exports={execute,check,id,publicPage,active};
