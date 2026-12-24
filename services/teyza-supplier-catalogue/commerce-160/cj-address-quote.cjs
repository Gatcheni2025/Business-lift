'use strict';
// Accurate full-address CJ freight trial; no order creation or supplier balance
// endpoints. Product logistics attributes must be confirmed independently.
// https://developers.cjdropshipping.com/en/api/api2/api/logistic.html section 1.2.
const {cents}=require('../catalogue.cjs');
const {addressHash,address:checkedAddress}=require('./cart-quote.cjs');
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const str=(v,max=200)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max;
const qty=v=>typeof v==='string'&&/^\d{1,9}$/.test(v)?Number(v):v;
function days(raw){
 if(typeof raw!=='string')return null;
 const m=raw.match(/^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/);
 if(!m)return null; const min=+m[1],max=+(m[2]??m[1]);return min>=1&&max>=min?{min,max}:null;
}
const isoDay=(now,d)=>{const a=new Date(now);a.setUTCDate(a.getUTCDate()+d);return a.toISOString().slice(0,10);};
function makeCjAddressQuote({lookup,clock=Date.now}){
 if(typeof lookup!=='function')throw Error('Trusted CJ lookup required');
 return async({product,quantity,address,policy})=>{
  const a=checkedAddress(address),l=policy?.logistics;
  if(product?.approved!==true||product.provider!=='cj'||!str(product.vendorId)||!str(product.sku)||!str(product.parentId)||
   !int(quantity,1,100)||!l||l.confirmed!==true||!str(l.warehouseId)||!str(l.stockId)||l.originCountry!=='CN'||!int(l.unitWeightGrams,1,500000)||
   !int(l.parcelWeightGrams,1,5000000)||l.parcelWeightGrams<l.unitWeightGrams*quantity||!int(l.parcelVolumeCm3,1,500000000)||
   !int(l.unitVolumeCm3,1,500000000)||!str(l.hsCode,20)||!Array.isArray(l.productProperties)||l.productProperties.length<1||
   l.productProperties.length>10||l.productProperties.some(v=>!str(v,60))||l.quantity!==quantity||
   !Array.isArray(l.trackedCarrierNames)||l.trackedCarrierNames.length<1||l.trackedCarrierNames.length>20||l.trackedCarrierNames.some(v=>!str(v,100))||
   !int(policy.processingMinDays,0,20)||!int(policy.processingMaxDays,policy.processingMinDays,20)||
   policy.importCostTreatmentConfirmed!==true)throw Error('Verified logistics and import-cost evidence required');
  const start=clock(),variant=await lookup('/product/variant/queryByVid',{query:{vid:product.vendorId,features:'enable_inventory'}});
  const unit=cents(variant?.variantSellPrice);
  if(variant?.vid!==product.vendorId||variant.variantSku!==product.sku||variant.pid!==product.parentId||unit!==product.unitCostCents)throw Error('Current variant price or identity changed');
  if(Number(variant.variantWeight)!==l.unitWeightGrams||Number(variant.variantVolume)!==l.unitVolumeCm3*1000)throw Error('Current variant dimensions differ from reviewed logistics');
  const inventories=variant.inventories;
  if(!Array.isArray(inventories))throw Error('Warehouse stock not confirmed');
  const matches=inventories.filter(v=>v.countryCode==='CN'&&String(v.verifiedWarehouse)==='1').flatMap(v=>Array.isArray(v.stock)?v.stock:[]).filter(v=>v.stockId===l.stockId);
  if(matches.length!==1||!int(qty(matches[0].inventory),quantity,1000000000))throw Error('Exact verified warehouse stock not confirmed');
  // Address consent must be obtained before this call; send necessary delivery
  // geography only. No email, name, phone, or Paystack details for a trial quote.
  const data=await lookup('/logistic/freightCalculateTip',{body:{reqDTOS:[{
   srcAreaCode:'CN',destAreaCode:'ZA',zip:a.postalCode,province:a.province,city:a.city,
   recipientAddress1:a.line1,recipientAddress2:a.line2,shippingMode:2,storageIdList:[l.warehouseId],
   weight:l.unitWeightGrams*quantity,wrapWeight:l.parcelWeightGrams,volume:l.parcelVolumeCm3,
   totalGoodsAmount:unit*quantity/100,productProp:l.productProperties,skuList:[product.sku],
   freightTrialSkuList:[{sku:product.sku,vid:product.vendorId,skuQuantity:quantity,
    skuWeight:l.unitWeightGrams,skuVolume:l.unitVolumeCm3,hscode:l.hsCode,productPropList:l.productProperties,productTypeList:['0']}]
  }]}});
  if(!Array.isArray(data))throw Error('Invalid freight trial');
  const good=[];
  for(const row of data){
   const transit=days(row?.arrivalTime),name=row?.option?.enName;
   if(!transit||transit.max+policy.processingMaxDays>21||!l.trackedCarrierNames.includes(name)||
     row.error||row.errorEn||row.message||row.dump===true||!Array.isArray(row.allRuleTips)||row.allRuleTips.length!==0)continue;
   if(row.srcArea?.shortCode!=='CN'||row.destArea?.shortCode!=='ZA')continue;
   const total=cents(row.totalPostageFee,true);
   if(total===null)continue;
   // Do not silently double count CJ customs components or assume DDP; the
   // reviewed commercial evidence explicitly binds included amounts.
   const tax=cents(row.taxesFee??0,true),clearance=cents(row.clearanceOperationFee??0,true),tariff=cents(row.tariff??0,true);
   if([tax,clearance,tariff].some(x=>x===null)||tax!==policy.cjIncludedTaxUsdCents||clearance!==policy.cjIncludedClearanceUsdCents||tariff!==policy.cjIncludedTariffUsdCents)continue;
   good.push({total,transit,name,optionId:row.optionId});
  }
  good.sort((a,b)=>a.total-b.total||a.transit.max-b.transit.max);
  const selected=good[0];if(!selected||clock()>=start+900000)throw Error('No verified delivery option');
  return {addressHash:addressHash(a),vendorId:product.vendorId,quantity,currency:'USD',
   stockQuantity:qty(matches[0].inventory),shippingCents:selected.total,unitCostCents:unit,
   arrivalFrom:isoDay(start,selected.transit.min+policy.processingMinDays),
   arrivalTo:isoDay(start,selected.transit.max+policy.processingMaxDays),validUntil:start+900000,
   logisticName:selected.name,warehouseStorageId:l.warehouseId,supplierPayableUsdCents:unit*quantity+selected.total};
 };
}
module.exports={makeCjAddressQuote};
