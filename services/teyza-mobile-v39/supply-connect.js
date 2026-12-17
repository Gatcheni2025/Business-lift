'use strict';
const crypto=require('node:crypto'),D=require('./domain');
const catalogue=require('./catalogue');
const categoryFor=Object.freeze({'Fruit & Veg':'Fruit & vegetables','Dairy & Eggs':'Dairy & eggs','Bakery':'Bread & bakery','Meat':'Meat & seafood','Pantry':'Groceries & FMCG','Tea & Coffee':'Beverages','Drinks':'Beverages','Snacks':'Confectionery & snacks','Personal Care':'Cosmetics & personal care','Household':'Household goods','Baby Care':'Other products','General Goods':'Other products','Stationery':'Stationery','Pet Care':'Other products'});
const categories=Object.freeze([
  "Groceries & FMCG",
  "Bread & bakery",
  "Dairy & eggs",
  "Fruit & vegetables",
  "Meat & seafood",
  "Beverages",
  "Frozen food",
  "Confectionery & snacks",
  "Food ingredients",
  "Food packaging",
  "Restaurant equipment",
  "Catering services",
  "Hair & beauty",
  "Cosmetics & personal care",
  "Salon equipment",
  "Cleaning supplies",
  "Cleaning services",
  "Laundry & dry cleaning",
  "Clothing & footwear",
  "Textiles & fabric",
  "Uniforms & workwear",
  "Jewellery & accessories",
  "Mobile accessories",
  "Electronics",
  "Computers & IT equipment",
  "IT support",
  "Telecommunications",
  "Office supplies",
  "Printing & signage",
  "Marketing & design",
  "Furniture & fittings",
  "Household goods",
  "Appliances",
  "Hardware & tools",
  "Building materials",
  "Plumbing supplies",
  "Electrical supplies",
  "Solar & energy equipment",
  "Construction services",
  "Maintenance & repairs",
  "Automotive parts",
  "Tyres & batteries",
  "Lubricants & fluids",
  "Vehicle servicing",
  "Transport & logistics",
  "Warehousing & storage",
  "Agricultural inputs",
  "Animal feed",
  "Farm equipment",
  "Horticulture",
  "Industrial supplies",
  "Manufacturing materials",
  "Machinery & equipment",
  "Safety & PPE",
  "Security services",
  "Hospitality supplies",
  "Accommodation",
  "Event supplies",
  "Event services",
  "Education & training",
  "Childcare supplies",
  "Sports & fitness",
  "Art & crafts",
  "Stationery",
  "Professional services",
  "Accounting & bookkeeping",
  "Business software",
  "Waste management",
  "Recycling services",
  "Water & sanitation",
  "Property maintenance",
  "Other products",
  "Other business services"
]);
const actions=new Set(['supply_connect_list','supply_connect_save','supply_connect_remove','supply_connect_match','ops_supply_connect_report']);
const collection='teyzaSupplyConnectRecords';
const clean=v=>String(v||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const key=(...v)=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function integer(v,label,min,max){if(!Number.isSafeInteger(v)||v<min||v>max)D.fail(422,'Enter a valid '+label+'.');return v;}
function validate(input,account,draft){
 const kind=input.kind;if(!['demand','offer'].includes(kind))D.fail(422,'Choose purchasing or supplying.');
 const category=D.text(input.category,'category',80);
 if(!categories.includes(category))D.fail(422,'Choose a catalogue category.');
 const name=D.text(input.name,'product or service',120),unit=D.text(input.unit,'pack size or service unit',100);
 const brand=D.text(input.brand||'','brand or specification',100,false);
 const area=D.text(input.area,'delivery locality',120);
 const quantity=integer(input.quantity,'quantity',1,1000000);
 const cents=input.priceCents==null&&kind==='demand'?null:integer(input.priceCents,'unit price in cents',1,99999900);
 const deliveryCents=kind==='offer'?integer(input.deliveryCents,'delivery fee in cents',0,99999900):null;
 const period=kind==='demand'?input.period:'order';
 if(kind==='demand'&&!['daily','weekly','monthly','once'].includes(period))D.fail(422,'Choose a purchasing frequency.');
 const productId=input.productId==null?null:D.id(input.productId);
 let sellingCents=null;
 if(productId){
  if(kind!=='demand'||!draft||draft.ownerUid!==account.uid||draft.status!=='draft')D.fail(403,'Choose your own existing product.');
  sellingCents=integer(draft.priceCents,'selling price',1,99999900);
 }
 // Never match generic names alone. Unit, category, locality and brand/spec are all part of the exact key.
 const matchKey=key(clean(category),clean(name),clean(unit),clean(brand),clean(area));
 return {kind,category,name,unit,brand,area,quantity,priceCents:cents,period,deliveryCents,productId,sellingCents,matchKey};
}
function catalogueDemand(account,row,input,stamp){
 const t=catalogue.templateFor(row.id);
 if(!t||row.saleUnit!=='original_pack')D.fail(422,'Purchasing cost must refer to the original pack. Add other purchasing units in Supply Connect.');
 const value=validate({kind:'demand',category:categoryFor[t.category]||'Other products',name:t.name,unit:t.unit,brand:input.brand||'',area:input.area,quantity:input.quantity,priceCents:input.priceCents??null,period:'monthly',productId:row.id},account,{...row,ownerUid:account.uid,status:'draft'});
 const id=key(account.uid,value.kind,value.matchKey,value.productId);
 return {id,record:{...value,ownerUid:account.uid,businessName:String(account.shopName||'').slice(0,140),updatedAt:stamp}};
}
function safeOwnerRow(id,r){return {id,kind:r.kind,category:r.category,name:r.name,unit:r.unit,brand:r.brand,area:r.area,quantity:r.quantity,period:r.period,priceCents:r.priceCents,deliveryCents:r.deliveryCents,productId:r.productId,sellingCents:r.sellingCents,updatedAt:r.updatedAt};}
function createSupplyConnect({db,clock=Date.now,rate,workspaceScope}){
 const rows=db.collection(collection);
 const read=async path=>{const s=await db.doc(path).get();return s.exists?s.data():null;};
 async function liveOwner(uid){const [a,closure]=await Promise.all([read('teyzaSellerAccounts/'+uid),read('teyzaAccountDeletionRequests/'+uid)]);if(!a||a.uid!==uid||a.approvalStatus!=='approved'||a.deletionPending===true||(closure&&closure.status!=='completed'))return null;return a;}
 async function match(uid,r){
    const opposite=r.kind==='demand'?'offer':'demand';
    const matches=await rows.where('matchKey','==',r.matchKey).limit(51).get();
    const candidates=matches.docs.map(x=>x.data()).filter(x=>x.kind===opposite&&x.ownerUid!==uid&&(r.kind==='demand'?x.quantity<=r.quantity:r.quantity<=x.quantity));
    const owners=[...new Set(candidates.map(x=>x.ownerUid))];
    const approved=await Promise.all(owners.map(async owner=>Boolean(await liveOwner(owner))));
    return {matches:approved.filter(Boolean).length,matchSampleLimited:matches.docs.length===51};
 }
 async function execute(auth,action,data={}){
  const uid=D.id(auth.uid);
  if(action==='ops_supply_connect_report'){
   if(workspaceScope(auth)!=='full')D.fail(403,'Full Admin access is required.');
   let query=rows.orderBy('__name__').limit(101);if(data.after)query=query.startAfter(D.id(data.after));
   const snap=await query.get(),page=snap.docs.slice(0,100);
   return {records:page.map(d=>({...safeOwnerRow(d.id,d.data()),businessName:d.data().businessName,ownerUid:d.data().ownerUid})),next:snap.docs.length>100?page[99].id:null,categories};
  }
  const account=await read('teyzaSellerAccounts/'+uid);
  D.seller(account,uid);
  if(account.deletionPending===true||account.approvalStatus==='rejected')D.fail(403,'Business access is unavailable.');
  if(action==='supply_connect_save'){
   await rate(uid,'supply-connect-write',40,60000);
   const draft=data.productId?await read('teyzaDraftProducts/'+uid+'/items/'+D.id(data.productId)):null;
   const value=validate(data,account,draft);
   if(value.kind==='offer'&&!await liveOwner(uid))D.fail(403,'Verify your supplying business first.');
   const id=key(uid,value.kind,value.matchKey,value.productId||'');
   await rows.doc(id).set({...value,ownerUid:uid,businessName:String(account.shopName||'').slice(0,140),updatedAt:clock()});
   return {saved:true,id,...await match(uid,value)};
  }
  if(action==='supply_connect_match'){
   await rate(uid,'supply-connect-match',20,60000);
   const snap=await rows.doc(D.id(data.id)).get();
   if(!snap.exists||snap.data().ownerUid!==uid)D.fail(404,'Record not found.');
   return match(uid,snap.data());
  }
  if(action==='supply_connect_remove'){
   const ref=rows.doc(D.id(data.id));await db.runTransaction(async tx=>{const s=await tx.get(ref);if(!s.exists||s.data().ownerUid!==uid)D.fail(404,'Record not found.');tx.delete(ref);});return {removed:true};
  }
  if(action==='supply_connect_list'){
   await rate(uid,'supply-connect-list',20,60000);
   const [own,drafts]=await Promise.all([rows.where('ownerUid','==',uid).limit(201).get(),db.collection('teyzaDraftProducts/'+uid+'/items').limit(200).get()]);
   const records=own.docs.slice(0,200).map(d=>safeOwnerRow(d.id,d.data()));
   return {categories,records,limited:own.docs.length>200,products:drafts.docs.filter(d=>d.data().ownerUid===uid&&d.data().status==='draft').map(d=>({id:d.id,name:d.data().name,unit:catalogue.templateFor(d.id)?.unit||'',priceCents:d.data().priceCents}))};
  }
  D.fail(404,'Unknown purchasing operation.');
 }
 return {execute};
}
module.exports={categories,actions,validate,catalogueDemand,createSupplyConnect};
