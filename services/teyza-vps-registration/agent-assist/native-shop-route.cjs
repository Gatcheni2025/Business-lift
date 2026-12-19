'use strict';
const {createHash,randomUUID}=require('node:crypto');
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const bearerShape=/^vps1\.[A-Za-z0-9_-]{43}$/;
const deny=status=>({status,body:{ok:false,schema:1,error:'Shop request unavailable.'}});
function createNativeShopRoute({db,enabled=false}={}){
 if(typeof db?.query!=='function')throw Error('Native shop database required');
 return async({bearer,action,data}={})=>{
  try{
   if(!enabled)return deny(503);
   if(typeof bearer!=='string'||!bearerShape.test(bearer))return deny(401);
   const hash=createHash('sha256').update(bearer).digest('hex');
   let sql,args;
   if(action==='merchant_products'||action==='merchant_product_save'){
    sql='SELECT teyza_registration.native_shop_catalogue($1,$2::uuid,$3,$4::jsonb) AS response';
    if(action==='merchant_products'){
     if(!exact(data,[]))return deny(400);
     args=[hash,null,null,null];
    }else{
     if(!exact(data,['id','revision','product'])||!Number.isSafeInteger(data.revision)||data.revision<0||data.revision>999999999||
      !(data.id===null&&data.revision===0||uuid(data.id)&&data.revision>0)||!exact(data.product,['name','category','priceCents','stock','published']))return deny(400);
     const p=data.product;
     if(typeof p.name!=='string'||p.name.trim().length<1||p.name.trim().length>120||typeof p.category!=='string'||p.category.trim().length<1||p.category.trim().length>80||
      !Number.isInteger(p.priceCents)||p.priceCents<1||p.priceCents>5000000||!Number.isInteger(p.stock)||p.stock<0||p.stock>1000000||typeof p.published!=='boolean')return deny(400);
     args=[hash,data.id||randomUUID(),data.revision,JSON.stringify(p)];
    }
   }else if(action==='order_list'){
    if(!exact(data,['asOwner'])||data.asOwner!==true)return deny(400);
    sql='SELECT teyza_registration.native_shop_orders($1) AS response';args=[hash];
   }else if(action==='order_update'){
    if(!exact(data,['orderId','status'])||!uuid(data.orderId)||!['confirmed','preparing','ready','out_for_delivery','completed','cancelled'].includes(data.status))return deny(400);
    sql='SELECT teyza_registration.native_shop_order_update($1,$2::uuid,$3) AS response';args=[hash,data.orderId,data.status];
   }else return deny(404);
   const r=(await db.query(sql,args)).rows[0]?.response;
   if(r?.status!==200||!r.result||typeof r.result!=='object'||Array.isArray(r.result))return deny([400,401,403,404,409,429].includes(r?.status)?r.status:503);
   return {status:200,body:{...r.result,ok:true,schema:1}};
  }catch{return deny(503);}
 };
}
module.exports={createNativeShopRoute};
