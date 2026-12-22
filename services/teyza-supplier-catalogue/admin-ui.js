// TEYZA_SUPPLIER_ADMIN_UI_150
var supplier145Cleanup;
function supplier145Close(){if(supplier145Cleanup){supplier145Cleanup();supplier145Cleanup=null;}}
function supplier145Ensure(){let root=$('supplier-catalogue-145');if(!root){root=document.createElement('section');root.id='supplier-catalogue-145';root.hidden=true;$('overview').parentElement.append(root);}return root;}
// Decimal currency/percentage entry -> existing integer cents/basis-points API. Blank is never zero.
function supplier148Hundredths(v){if(!/^\d+(?:\.\d{1,2})?$/.test(v))return null;const [w,f='']=v.split('.');const n=Number(w)*100+Number(f.padEnd(2,'0'));return Number.isSafeInteger(n)?n:null;}
function supplier145Open(){
 const root=supplier145Ensure(),g=generation,t=token;
 if(!t||identity?.role!=='admin'||identity.scope!=='full')return;
 const panel=document.createElement('section');panel.className='tp';root.append(panel);
 const live=()=>!!t&&token===t&&generation===g&&identity?.role==='admin'&&identity.scope==='full'&&!root.hidden&&!$('workspace').hidden&&panel.isConnected;
 const el=(tag,txt,p=panel,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;p.append(n);return n;};
 const request=async(action,data={})=>{if(!live())throw Error();const r=await api('supplier-catalogue/'+action,data,t);if(!live())throw Error();return r;};
 const human=s=>String(s??'').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
 const money=(c,currency='ZAR')=>Number.isFinite(c)?(currency==='ZAR'?'R':currency+' ')+(c/100).toFixed(2):'—';
 const pill=(txt,p,tone)=>{const n=el('span',txt,p,'tp-pill');if(tone)n.dataset.tone=tone;return n;};
 const hero=el('div',null,panel,'tp-hero'),ht=el('div',null,hero);el('h2','Marketplace catalogue',ht);el('p','Manage supplier products, prices and local service providers.',ht);pill('Private · not on sale',hero);
 const status=el('p','Loading catalogue…',panel,'tp-status');status.setAttribute('role','status');
 const info=el('div',null,panel,'tp-kpis');
 const supply=el('details',null,panel,'tp-box');const supplyTitle=el('summary','Supplier connections',supply);const suppliersGrid=el('div',null,supply,'tp-suppliers');
 const nav=el('div',null,panel,'tp-tabs');nav.setAttribute('aria-label','Catalogue sections');
 const content=el('div',null,panel,'tp-box');
 let busy=false,offset=0,q='',state='',provider='',mode='products',providersData=[];
 const button=(text,fn,p=nav,cls)=>{const b=el('button',text,p,cls);b.type='button';b.onclick=()=>{if(live()&&!busy)void fn();};return b;};
 const input=(label,p,name,type='text')=>{const l=el('label',label,p,type==='checkbox'?'tp-check':undefined),n=el('input',null,l);n.name=name;n.type=type;if(type==='number'){n.min='0';n.step='0.01';n.inputMode='decimal';}return n;};
 const select=(label,p,options)=>{const l=el('label',label,p),n=el('select',null,l);for(const [v,txt] of options){const o=el('option',txt,n);o.value=v;}return n;};
 const metric=(p,label,value)=>{const m=el('div',null,p,'tp-metric');el('span',label,m,'tp-label');el('strong',value,m);};
 const kpi=(label,value)=>{const c=el('div',null,info,'tp-kpi');el('span',label,c,'tp-muted');el('strong',String(value),c);};
 async function work(fn){if(busy||!live())return;busy=true;panel.setAttribute('aria-busy','true');status.textContent='Loading…';try{await fn();if(live())status.textContent='Catalogue up to date.';}catch(e){if(live())status.textContent=e?.message==='Check pricing inputs'?'Complete all pricing fields and confirm costs for each selected product.':'Could not complete the request. Refresh and try again.';}finally{busy=false;panel.setAttribute('aria-busy','false');}}
 async function summary(){const s=await request('summary');info.replaceChildren();suppliersGrid.replaceChildren();const real=s.counts.filter(r=>r.mode!=='sandbox'),count=a=>a.reduce((n,r)=>n+r.count,0);kpi('Real product candidates',count(real));kpi('Awaiting review',count(real.filter(r=>r.review==='pending')));kpi('Prepared for review',count(real.filter(r=>r.review==='prepared')));kpi('Stale (all records)',s.stale);providersData=s.suppliers;supplyTitle.textContent='Supplier connections · '+s.suppliers.length;for(const [name,id,description] of s.suppliers){const n=count(real.filter(r=>r.provider===id));const c=el('div',null,suppliersGrid,'tp-supplier');el('strong',name,c);pill(n+' real products',c,n?'':'warn');el('span',description,c,'tp-muted');}}
 let correctionQuery='',correctionOffset=0;
 const tabs={};function tab(label,key,fn){tabs[key]=button(label,()=>work(async()=>{mode=key;for(const [k,b] of Object.entries(tabs))b.setAttribute('aria-pressed',String(k===mode));await fn();}));tabs[key].setAttribute('aria-pressed',String(key===mode));}
 async function products(){
  const r=await request('list',{q,state,provider,offset});content.replaceChildren();
  el('h3','Product review',content);
  const controls=el('div',null,content,'tp-controls');const search=input('Search products',controls,'q');search.value=q;search.placeholder='Product name or category';
  const filter=select('Review status',controls,[['','All decisions'],['pending','Awaiting review'],['prepared','Prepared'],['hold','On hold'],['rejected','Rejected']]);filter.value=state;
  const listSupplier=select('Supplier',controls,[['','All suppliers'],...providersData.map(([n,id])=>[id,n])]);listSupplier.value=provider;
  const refresh=()=>work(async()=>{q=search.value;state=filter.value;provider=listSupplier.value;offset=0;await summary();await products();});
  button('Search / refresh',refresh,controls,'tp-primary');search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void refresh();}};
  el('p',r.total+' matching products · Select individual products to record a review decision.',content,'tp-muted');
  const list=el('div',null,content,'tp-list'),selected=new Map();
  const actions=el('div',null,content,'tp-actions'),chosen=el('strong','0 selected',actions),buttons=[];
  const update=()=>{chosen.textContent=selected.size+' selected';for(const b of buttons)b.disabled=!selected.size;};
  for(const x of r.entries){
   const card=el('article',null,list,'tp-product'),head=el('div',null,card,'tp-product-top');
   const check=input('Select',head,'select','checkbox');check.setAttribute('aria-label','Select '+x.title);
   el('strong',x.title,head,'tp-product-title');pill(human(x.review),head,x.review==='pending'?'warn':x.review==='rejected'?'bad':undefined);
   el('p',(providersData.find(z=>z[1]===x.provider)?.[0]||x.provider)+' · '+human(x.mode)+(x.category?' · '+x.category:''),card,'tp-muted');
   const metrics=el('div',null,card,'tp-metrics');metric(metrics,'Supplier cost',money(x.unitCostCents,x.currency));metric(metrics,'Shipping cost',x.shipping?money(x.shipping.costCents,x.currency):'Not confirmed');metric(metrics,'Available stock',String(x.stockQuantity));metric(metrics,'Delivery estimate',x.shipping?x.shipping.estimatedDays+' days':'Not confirmed');
   if(x.shipping)el('p','Shipping quote to postcode '+x.shipping.postalCode,card,'tp-muted');
   if(x.price)metric(card,'Proposed selling price',money(x.price.retailCents));
   if(x.qualification){const a=x.qualification;const qual=el('div',null,card,'tp-note');pill('Qualification: '+human(a.state),qual,a.state==='not_suitable'?'bad':a.state==='needs_review'?'warn':undefined);const reasons=[...a.blockers,...a.warnings].map(human);el('p',reasons.join(' · ')||'All advisory checks passed',qual);if(a.shippingShareBps!==null)el('p','Shipping share: '+(a.shippingShareBps/100).toFixed(1)+'%',qual);if(a.contributionCents!==null)el('p','Estimated contribution: '+money(a.contributionCents),qual);}
   const detail=el('details',null,card,'tp-detail');el('summary','Review pricing and landed costs',detail);el('p','Product key: '+x.key,detail,'tp-muted');const grid=el('div',null,detail,'tp-fields'),fields={};
   for(const [k,label] of [['fxCents','Exchange rate (rand per '+x.currency+')'],['extraCents','Additional landed costs (R)'],['markupBps','Markup (%)'],['paymentFeeBps','Payment fee (%)'],['fixedFeeCents','Fixed fee (R)']])fields[k]=input(label,grid,k,'number');
   if(x.currency==='ZAR')fields.fxCents.value='1.00';if(x.qualification)fields.markupBps.value=(x.qualification.suggestedMarkupBps/100).toFixed(2);
   const benchmarkPrice=input('Comparable delivered price (R, optional)',grid,'benchmarkPrice','number');
   const benchmarkRef=input('Comparable product evidence reference',grid,'benchmarkRef');
   const benchmarkDate=input('Comparable quote date and time (ISO UTC)',grid,'benchmarkDate');benchmarkDate.placeholder='YYYY-MM-DDTHH:mm:ssZ';
   const benchmarkMatch=input('Same variant and delivery postcode; delivered price confirmed',detail,'benchmarkMatch','checkbox');
   const confirmed=input('I confirmed the actual costs and shipping quote',detail,'confirmed','checkbox');
   check.onchange=()=>{if(check.checked)selected.set(x.key,{x,fields,confirmed,benchmarkPrice,benchmarkRef,benchmarkDate,benchmarkMatch});else selected.delete(x.key);update();};
  }
  if(!r.entries.length)el('p','No products match your filters.',list,'tp-empty');
  for(const decision of ['hold','rejected','prepared'])buttons.push(button(decision==='prepared'?'Prepare selected':decision==='hold'?'Hold selected':'Reject selected',()=>work(async()=>{
   if(!selected.size||!window.confirm('Record '+decision+' for '+selected.size+' products? This does not publish products.'))return;
   const items=[...selected.values()].map(({x,fields,confirmed,benchmarkPrice,benchmarkRef,benchmarkDate,benchmarkMatch})=>({key:x.key,fingerprint:x.fingerprint,pricing:{...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,supplier148Hundredths(v.value)])),confirmed:confirmed.checked,...(benchmarkPrice.value||benchmarkRef.value||benchmarkDate.value||benchmarkMatch.checked?{benchmark:{priceCents:supplier148Hundredths(benchmarkPrice.value),reference:benchmarkRef.value,observedAt:benchmarkDate.value,postalCode:x.shipping?.postalCode,sameVariantAndDelivered:benchmarkMatch.checked}}:{})}}));
   if(decision==='prepared'&&items.some(i=>!i.pricing.confirmed||['fxCents','extraCents','markupBps','paymentFeeBps','fixedFeeCents'].some(k=>i.pricing[k]===null)))throw Error('Check pricing inputs');
   await request('bulk-review',{decision,items});await summary();await products();
  }),actions,decision==='prepared'?'tp-primary':decision==='rejected'?'tp-danger':undefined));
  update();const pages=el('div',null,content,'tp-controls');if(offset>0)button('Previous page',()=>work(async()=>{offset-=30;await products();}),pages);if(offset+30<r.total)button('Next page',()=>work(async()=>{offset+=30;await products();}),pages);
 }
 let providerOffset=0,providerQuery='';
 async function services(){
  const r=await request('services',{offset:providerOffset,q:providerQuery});content.replaceChildren();el('h3','Service providers',content);
  el('p','Listing eligibility is not service licensing, owner consent, availability or booking approval.',content,'tp-note');
  const source=r.canonical;el('p',source?.state==='available'?source.total+' eligible approved businesses · '+source.observedAt:'Approved-business source unavailable or expired.',content,'tp-muted');
  const controls=el('div',null,content,'tp-controls'),search=input('Search services or area',controls,'providerQuery');search.value=providerQuery;
  button('Search providers',()=>work(async()=>{providerQuery=search.value;providerOffset=0;await services();}),controls,'tp-primary');
  if(source?.state==='available'){
   const list=el('div',null,content,'tp-list');
   for(const x of source.entries){const c=el('div',null,list,'tp-product');el('strong',x.name,c,'tp-product-title');el('p',human(x.businessType)+' · '+x.area+' · '+x.province,c,'tp-muted');pill('Eligible for private review',c);}
   if(!source.entries.length)el('p','No eligible providers match this search.',list,'tp-empty');
   const form=el('form',null,content,'tp-box');el('h3','Prepare a service offering',form);
   const business=select('Approved business',form,[['','Choose approved business'],...source.entries.map(x=>[x.businessId,x.name+' · '+human(x.businessType)+' · '+x.area])]);business.required=true;
   const grid=el('div',null,form,'tp-fields'),title=input('Service title',grid,'title'),coverage=input('Service area / coverage',grid,'coverage'),evidence=input('Review evidence reference',grid,'evidence');for(const x of [title,coverage,evidence])x.required=true;
   const pricing=select('Pricing method',grid,[['quote','Request a quotation'],['fixed','Fixed price draft']]);const price=input('Fixed price (R, only when fixed)',grid,'price','number');price.disabled=true;pricing.onchange=()=>{price.disabled=pricing.value==='quote';price.required=pricing.value==='fixed';};
   const requestMode=select('Request type',grid,[['request_only','Enquiry request'],['appointment_request','Appointment request draft']]);
   const save=el('button','Save private service draft',form,'tp-primary');save.type='submit';
   form.onsubmit=e=>{e.preventDefault();void work(async()=>{await request('service-add',{source:'canonical',businessId:business.value,offer:{title:title.value,coverage:coverage.value,evidenceRef:evidence.value,pricingMode:pricing.value,priceCents:pricing.value==='quote'?null:supplier148Hundredths(price.value),requestMode:requestMode.value}});await services();});};
   if(providerOffset>0)button('Previous providers',()=>work(async()=>{providerOffset-=50;await services();}),content);
   if(providerOffset+50<source.matching)button('Next providers',()=>work(async()=>{providerOffset+=50;await services();}),content);
  }
  el('h3','Private service drafts',content);
  for(const x of r.entries){const c=el('div',null,content,'tp-product');el('strong',x.name,c);el('p',human(x.category)+' · '+x.area+' · '+human(x.state),c,'tp-muted');pill(x.listingEligible?'Listing eligible':'No current canonical match',c,x.listingEligible?'':'warn');if(x.draft){const d=JSON.parse(x.draft);el('p',d.title+' · '+human(d.pricingMode)+' · '+human(d.requestMode)+' · Private, not bookable',c);}const a=el('div',null,c,'tp-controls');for(const decision of ['hold','rejected'])button(human(decision),()=>work(async()=>{if(window.confirm('Record '+decision+' for this private service draft?')){await request('service-review',{id:x.id,decision});await services();}}),a);}
  if(!r.entries.length)el('p','No private service drafts yet.',content,'tp-empty');
 }
 async function preview(){const r=await request('preview');content.replaceChildren();el('h3','Prepared catalogue preview',content);el('p','Private preview only. Products are not published or orderable.',content,'tp-note');for(const x of r.entries){const c=el('div',null,content,'tp-product');el('strong',x.title,c);el('p',money(x.priceCents)+' · '+x.deliveryEstimate+' days to '+x.quotePostalCode,c);}if(!r.entries.length)el('p','No fresh prepared products. Review products and confirm their costs first.',content,'tp-empty');}
 async function commercial(){
  const r=await request('commercial-policy');content.replaceChildren();el('h3','Pricing & commissions',content);el('p','Private proposed rates. Supplier suggestions apply to future reviews. Seller and service commissions do not change existing agreements or collect money.',content,'tp-note');
  const form=el('form',null,content,'tp-box'),grid=el('div',null,form,'tp-fields'),fields={};const policy=JSON.parse(JSON.stringify(r.policy));
  for(const [k,label] of [['defaultMarkupBps','Default supplier markup (%)'],['sellerCommissionBps','Independent seller commission (%)'],['serviceCommissionBps','Service commission (%)'],['paymentFeeBps','Estimated payment fee (%)'],['fixedFeeCents','Estimated fixed payment fee (R)']]){fields[k]=input(label,grid,k,'number');fields[k].value=(policy[k]/100).toFixed(2);fields[k].required=true;}
  el('h3','Supplier markup overrides',form);el('p','Product key takes precedence over category, then supplier, then default. Match the exact supplier ID, category or product key.',form,'tp-muted');
  const overrides=el('div',null,form,'tp-list');
  function renderOverrides(){overrides.replaceChildren();for(const k of ['supplierMarkup','categoryMarkup','productMarkup'])for(const [key,value] of Object.entries(policy[k])){const line=el('div',null,overrides,'tp-controls');el('strong',human(k)+' · '+key+' · '+(value/100).toFixed(2)+'%',line);button('Remove',()=>{delete policy[k][key];renderOverrides();},line,'tp-danger');}}
  renderOverrides();const row=el('div',null,form,'tp-controls'),scope=select('Override scope',row,[['supplierMarkup','Supplier ID'],['categoryMarkup','Exact category'],['productMarkup','Exact product key']]),key=input('Exact identifier',row,'overrideKey'),rate=input('Markup (%)',row,'overrideRate','number');
  button('Add / replace',()=>{const n=supplier148Hundredths(rate.value),id=key.value.trim();if(n===null||n>10000||!id||id.length>200||['__proto__','constructor','prototype'].includes(id)){status.textContent='Enter a valid exact identifier and markup.';return;}policy[scope.value][id]=n;key.value='';rate.value='';renderOverrides();},row);
  const reason=input('Reason for change',form,'reason');reason.required=true;const confirm=input('I understand these are private proposed rates, not payout instructions',form,'confirm','checkbox');confirm.required=true;
  const save=el('button','Save proposed rates',form,'tp-primary');save.type='submit';form.onsubmit=e=>{e.preventDefault();void work(async()=>{if(!window.confirm('Save a new policy revision? Existing agreements and transactions will not change.'))return;for(const [k,v] of Object.entries(fields))policy[k]=supplier148Hundredths(v.value);await request('commercial-save',{expectedRevision:r.revision,reason:reason.value,confirm:confirm.checked,policy});await commercial();});};
  el('p','Policy revision '+r.revision+(r.savedAt?' · '+r.savedAt:' · default suggestions'),content,'tp-muted');
  const calc=el('form',null,content,'tp-box');el('h3','Settlement & selling price estimate',calc);el('p','Not a payment or settlement instruction. No transaction is created.',calc,'tp-muted');
  const cg=el('div',null,calc,'tp-fields'),kind=select('Transaction type',cg,[['seller','Independent product seller'],['service','Service provider'],['direct','Teyza supplier product']]),amount=input('Merchandise / service value, or direct supplier cost (R)',cg,'amount','number'),delivery=input('Separately itemised delivery (R)',cg,'delivery','number'),refund=input('Merchandise refund (R)',cg,'refund','number'),deliveryRefund=input('Delivery refund (R)',cg,'deliveryRefund','number');
  for(const f of [amount,delivery,refund,deliveryRefund])f.required=true;for(const f of [delivery,refund,deliveryRefund])f.value='0';
  const supplier=input('Supplier ID (optional for direct costing)',cg,'source'),category=input('Category (optional for direct costing)',cg,'category'),product=input('Product key (optional for direct costing)',cg,'product');
  const submit=el('button','Calculate estimate',calc,'tp-primary');submit.type='submit';const result=el('div',null,calc,'tp-metrics');
  calc.onsubmit=e=>{e.preventDefault();void work(async()=>{const data=await request('commercial-estimate',{kind:kind.value,amountCents:supplier148Hundredths(amount.value),deliveryCents:supplier148Hundredths(delivery.value),refundedCents:supplier148Hundredths(refund.value),deliveryRefundedCents:supplier148Hundredths(deliveryRefund.value),supplier:supplier.value,category:category.value,productKey:product.value});result.replaceChildren();for(const [k,l] of [['customerCents','Customer total'],['landedCents','Landed cost'],['markupCents','Markup'],['commissionCents','Commission'],['commissionReversalCents','Commission reversal'],['sellerSettlementEstimateCents','Estimated seller settlement'],['paymentFeeEstimateCents','Estimated payment fee'],['contributionEstimateCents','Estimated contribution']])if(Number.isFinite(data[k]))metric(result,l,money(data[k]));});};
  const history=el('details',null,content,'tp-box');el('summary','Rate revision history',history);for(const h of r.history)el('p','Revision '+h.revision+' · '+h.savedAt+' · '+h.reason,history,'tp-muted');if(!r.history.length)el('p','No revisions saved.',history,'tp-muted');
 }
 async function corrections(){
 const r=await request('correction-list',{q:correctionQuery,offset:correctionOffset});content.replaceChildren();
 el('h3','Business corrections',content);el('p','Private correction requests. Ready for review means handoff to the existing verification process, not an applied change. Original evidence and owner confirmation are required; no map pins, memberships or payments are changed here.',content,'tp-note');
 const search=input('Find business by name or area',content,'correction-search');search.value=correctionQuery;
 button('Search',()=>work(async()=>{correctionQuery=search.value;correctionOffset=0;await corrections();}),content,'tp-primary');
 if(!r.available){el('p','Canonical snapshot unavailable or stale. Correction actions are locked.',content,'tp-note');return;}
 el('p',r.total+' approved real businesses · Refreshed '+r.observedAt,content,'tp-muted');
 for(const b of r.entries){
 const box=el('article',null,content,'tp-product');el('h3',b.name,box);el('p',[b.businessType,b.category,b.area,b.province].filter(Boolean).join(' · '),box);
 el('p','Listing '+(b.listingActive?'active':'not active')+' · Evidence '+(b.evidenceCurrent?'current':'needs review')+' · Final approval '+(b.finalApproved?'present':'missing')+' · Publication consent '+(b.publicationConsent?'recorded':'missing'),box,'tp-muted');
 for(const c of b.corrections){const row=el('div',null,box,'tp-box');el('strong',human(c.kind)+' · '+human(c.state)+(c.stale?' · Source changed':''),row);el('p',c.proposal,row);el('p','Evidence reference: '+c.evidence_ref+' · '+c.reason,row,'tp-muted');
 if(['pending','hold','ready_for_existing_review'].includes(c.state)){
 const reason=input('Review reason',row,'review-reason');const verified=input('Original evidence checked and ready for existing verification review',row,'evidence-confirm','checkbox');
 for(const [decision,label] of [['ready_for_existing_review','Ready for verification review'],['hold','Hold'],['rejected','Close / reject']]){if(decision===c.state)continue;const btn=button(label,()=>work(async()=>{await request('correction-review',{businessId:b.businessId,fingerprint:b.fingerprint,id:c.id,expectedRevision:c.revision,decision,reason:reason.value,confirm:verified.checked});await corrections();}),row);if(decision==='ready_for_existing_review'&&(c.stale||!b.evidenceCurrent||!b.finalApproved||!b.publicationConsent))btn.disabled=true;}
 }}
 const form=el('form',null,box,'tp-controls');const kind=select('Correction type',form,[['classification','Business classification'],['map_location','Map / address verification'],['listing_entitlement','Listing entitlement review'],['business_identity','Business identity / duplicate review']]);const proposal=input('Proposed correction (no private documents or coordinates)',form,'proposal');const evidence=input('Existing evidence reference (not a document or secret)',form,'evidence');const reason=input('Reason for correction',form,'reason');
 for(const f of [proposal,evidence,reason])f.required=true;
 const save=el('button','Create private correction request',form,'tp-primary');save.type='submit';form.onsubmit=e=>{e.preventDefault();void work(async()=>{await request('correction-add',{businessId:b.businessId,fingerprint:b.fingerprint,kind:kind.value,proposal:proposal.value,evidenceRef:evidence.value,reason:reason.value});await corrections();});};
 }
 if(correctionOffset>0)button('Previous',()=>work(async()=>{correctionOffset=Math.max(0,correctionOffset-30);await corrections();}),content);
 if(correctionOffset+30<r.total)button('Next',()=>work(async()=>{correctionOffset+=30;await corrections();}),content);
 }
 async function launch(){
 const r=await request('launch-readiness');content.replaceChildren();el('h3','Marketplace launch & financial reconciliation',content);
 el('p','Existing live card order ledger only. No new provider call, payout, publication, or seller term change. Figures are recorded ledger amounts, not net profit.',content,'tp-note');
 const grid=el('div',null,content,'tp-metrics');metric(grid,'Real product candidates',String(r.products.total));metric(grid,'Prepared candidates',String(r.products.prepared));metric(grid,'Commercially recommended',String(r.products.qualified));metric(grid,'Stale candidates',String(r.products.stale));metric(grid,'Eligible service businesses',r.services.eligible===null?'Unavailable':String(r.services.eligible));metric(grid,'Private service drafts',String(r.services.privateDrafts));
 el('h3','Existing live seller terms',content);const f=r.finance;el('p','Proposed seller commission '+(r.proposal.sellerCommissionBps/100).toFixed(2)+'% · proposed service commission '+(r.proposal.serviceCommissionBps/100).toFixed(2)+'%',content,'tp-muted');
 if(f.state==='available'){
 el('p','Ledger snapshot '+f.observedAt,content,'tp-muted');for(const p of f.policy)el('p','Current new-seller policy: '+(p.commissionBps/100).toFixed(2)+'% · fee bearer '+human(p.feeBearer),content);
 if(!f.policy.length)el('p','No active seller policy recorded.',content,'tp-note');pill(r.proposal.matchingActiveSellerPolicy?'Proposed seller rate matches active policy and platform fee bearer':'Proposed rate or fee bearer differs from active seller policy; do not change existing agreements',content,r.proposal.matchingActiveSellerPolicy?'':'warn');
 for(const x of f.sellerRates)el('p',(x.commissionBps/100).toFixed(2)+'% · '+human(x.feeBearer)+' · '+x.consented+' consented terms · '+x.ready+' currently eligible for card checkout',content);
 el('h3','Recorded live transactions (all time)',content);const g=el('div',null,content,'tp-metrics'),o=f.orders;
 for(const [k,l] of [['verified_orders','Verified payment records'],['verified_gross_cents','Original gross payment total'],['merchandise_cents','Merchandise / service subtotal'],['delivery_cents','Delivery recorded'],['locked_platform_cents','Original platform allocation (not realised revenue)'],['recorded_refunded_cents','Refund amounts recorded'],['settlement_verified_orders','Provider settlement recorded'],['unchecked_orders','Without reconciliation record'],['stale_reconciliations','Reconciliation over 24h old'],['refund_related_orders','Refund-related orders']])metric(g,l,k.endsWith('_cents')?money(o[k]):String(o[k]));
 el('p','Original allocations are not adjusted net earnings. Actual processing costs and refund allocation must be reconciled independently.',content,'tp-muted');
 }else el('p','Financial snapshot unavailable or stale. No amount is assumed to be zero.',content,'tp-note');
 el('h3','Outstanding publication & transaction gates',content);for(const b of r.blockers)el('p',human(b),content,'tp-note');
 button('Refresh launch readiness',()=>work(launch),content,'tp-primary');
 }
 tab('Products','products',async()=>{await summary();await products();});tab('Services','services',services);tab('Prepared preview','preview',preview);tab('Pricing & commissions','commercial',commercial);tab('Launch & reconciliation','launch',launch);tab('Business corrections','corrections',corrections);
 supplier145Cleanup=()=>{panel.replaceChildren();panel.remove();};
 void work(async()=>{await summary();await products();});
}
