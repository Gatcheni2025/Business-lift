// TEYZA_SUPPLIER_ADMIN_UI_146
var supplier145Cleanup;
function supplier145Close(){if(supplier145Cleanup){supplier145Cleanup();supplier145Cleanup=null;}}
function supplier145Ensure(){let root=$('supplier-catalogue-145');if(!root){root=document.createElement('section');root.id='supplier-catalogue-145';root.hidden=true;$('overview').parentElement.append(root);}return root;}
function supplier145Open(){
 const root=supplier145Ensure(),g=generation,t=token;
 const live=()=>!!t&&token===t&&generation===g&&identity?.role==='admin'&&identity.scope==='full'&&!root.hidden&&!$('workspace').hidden&&panel.isConnected;
 if(!t||identity?.role!=='admin'||identity.scope!=='full')return;
 const panel=document.createElement('section');panel.className='card';root.append(panel);
 const el=(tag,txt,p=panel)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;p.append(n);return n;};
 const request=async(action,data={})=>{if(!live())throw Error();const r=await api('supplier-catalogue/'+action,data,t);if(!live())throw Error();return r;};
 el('h2','Supplier catalogue');el('p','Private review · advisory qualification only · no customer publication or checkout');
 const status=el('p','Loading supplier records…');status.setAttribute('role','status');
 const info=el('div',null),nav=el('div',null),content=el('div',null);
 let busy=false,offset=0,q='',state='',provider='';
 const button=(text,fn,p=nav)=>{const b=el('button',text,p);b.type='button';b.onclick=()=>{if(live()&&!busy)void fn();};return b;};
 const input=(label,p,name,type='text')=>{const l=el('label',label,p),n=el('input',null,l);n.name=name;n.type=type;return n;};
 async function work(fn){if(busy||!live())return;busy=true;status.textContent='Working…';try{await fn();if(live())status.textContent='Private records loaded.';}catch{if(live())status.textContent='Request unavailable or product changed. Refresh and try again.';}finally{busy=false;}}
 async function summary(){const s=await request('summary');info.replaceChildren();const total=s.counts.reduce((n,r)=>n+r.count,0);el('h3',total+' candidates · '+s.stale+' stale',info);for(const [name,id,description] of s.suppliers){const n=s.counts.filter(r=>r.provider===id&&r.mode!=='sandbox').reduce((a,b)=>a+b.count,0);el('p',name+' · '+n+' real candidates · '+description,info);} }
 const search=input('Search products',nav,'q');const filter=el('select',null,nav);for(const v of ['','pending','prepared','hold','rejected']){const o=el('option',v||'All decisions',filter);o.value=v;}
 const providers=el('select',null,nav);for(const v of ['','cj','cobra','gadgetgyz']){const o=el('option',v||'All suppliers',providers);o.value=v;}
 async function products(){
  const r=await request('list',{q,state,provider,offset});content.replaceChildren();el('h3',r.total+' matching products',content);
  const selected=new Map();
  for(const x of r.entries){
   const card=el('section',null,content);card.className='card';
   const check=input('Select',card,'select','checkbox');el('strong',x.title,card);el('p',x.provider+' · '+x.mode+' · '+x.review+' · stock '+x.stockQuantity,card);
   el('p',x.currency+' '+(x.unitCostCents/100).toFixed(2)+' · '+(x.shipping?x.shipping.estimatedDays+' days to '+x.shipping.postalCode+' · shipping '+(x.shipping.costCents/100).toFixed(2):'Shipping unconfirmed'),card);
   if(x.price)el('p','Proposed price R'+(x.price.retailCents/100).toFixed(2),card);
   if(x.qualification){const a=x.qualification;el('strong','Qualification: '+a.state.replaceAll('_',' '),card);el('p', [...a.blockers,...a.warnings].map(v=>v.replaceAll('_',' ')).join(' · ')||'All advisory checks passed',card);if(a.shippingShareBps!==null)el('p','Shipping is '+(a.shippingShareBps/100).toFixed(1)+'% of supplier plus shipping cost',card);if(a.contributionCents!==null)el('p','Estimated contribution R'+(a.contributionCents/100).toFixed(2),card);}
   const detail=el('details',null,card);el('summary','Pricing assumptions',detail);const fields={};
   for(const [k,label] of [['fxCents','ZAR cents per source currency (100 for ZAR)'],['extraCents','Additional landed costs (cents)'],['markupBps','Markup basis points'],['paymentFeeBps','Payment fee basis points'],['fixedFeeCents','Fixed fee cents']])fields[k]=input(label,detail,k,'number');
   if(x.qualification)fields.markupBps.value=String(x.qualification.suggestedMarkupBps);
   const benchmarkPrice=input('Comparable delivered price in ZAR cents (optional)',detail,'benchmarkPrice','number');
   const benchmarkRef=input('Comparable product evidence reference',detail,'benchmarkRef');
   const benchmarkDate=input('Comparable quote observation date and time (ISO UTC)',detail,'benchmarkDate');
   const benchmarkMatch=input('Same variant and delivery postcode, delivered price confirmed',detail,'benchmarkMatch','checkbox');
   const confirmed=input('Confirmed actual costs and quote',detail,'confirmed','checkbox');
   check.onchange=()=>{if(check.checked)selected.set(x.key,{x,fields,confirmed,benchmarkPrice,benchmarkRef,benchmarkDate,benchmarkMatch});else selected.delete(x.key);};
  }
  for(const decision of ['hold','rejected','prepared'])button(decision==='prepared'?'Prepare selected':decision==='hold'?'Hold selected':'Reject selected',()=>work(async()=>{
   if(!selected.size||!window.confirm('Record '+decision+' for '+selected.size+' selected candidates? This does not publish products.'))return;
   const items=[...selected.values()].map(({x,fields,confirmed,benchmarkPrice,benchmarkRef,benchmarkDate,benchmarkMatch})=>({key:x.key,fingerprint:x.fingerprint,pricing:{...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,/^\d+$/.test(v.value)?Number(v.value):null])),confirmed:confirmed.checked,...(benchmarkPrice.value||benchmarkRef.value||benchmarkDate.value||benchmarkMatch.checked?{benchmark:{priceCents:/^\d+$/.test(benchmarkPrice.value)?Number(benchmarkPrice.value):null,reference:benchmarkRef.value,observedAt:benchmarkDate.value,postalCode:x.shipping?.postalCode,sameVariantAndDelivered:benchmarkMatch.checked}}:{})}}));
   await request('bulk-review',{decision,items});await summary();await products();
  }),content);
  if(offset>0)button('Previous page',()=>work(async()=>{offset-=30;await products();}),content);
  if(offset+30<r.total)button('Next page',()=>work(async()=>{offset+=30;await products();}),content);
 }
 button('Search / refresh',()=>work(async()=>{q=search.value;state=filter.value;provider=providers.value;offset=0;await summary();await products();}));
 button('Services review',()=>work(async()=>{
  const r=await request('services');content.replaceChildren();el('h3','Service provider candidates',content);el('p','Business and evidence references are reviewed privately. No provider is verified or bookable by this action.',content);
  const form=el('form',null,content);const fields={};for(const [name,label] of [['businessId','Existing business ID'],['name','Business name'],['category','Service category'],['area','Service area'],['evidenceRef','Evidence reference']]){fields[name]=input(label,form,name);fields[name].required=true;}
  const b=el('button','Submit candidate',form);b.type='submit';
  form.onsubmit=e=>{e.preventDefault();void work(async()=>{await request('service-add',Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])));form.reset();status.textContent='Candidate recorded; reopen Services review.';});};
  for(const x of r.entries){const c=el('section',null,content);c.className='card';el('strong',x.name,c);el('p',x.category+' · '+x.area+' · '+x.state,c);for(const decision of ['hold','rejected'])button(decision,()=>work(async()=>{await request('service-review',{id:x.id,decision});el('p','Decision recorded. Reopen Services review to refresh.',c);}),c);}
 }));
 button('Catalogue preview',()=>work(async()=>{const r=await request('preview');content.replaceChildren();el('h3','Prepared catalogue preview (private)',content);for(const x of r.entries)el('p',x.title+' · R'+(x.priceCents/100).toFixed(2)+' · '+x.deliveryEstimate+' days to '+x.quotePostalCode,content);if(!r.entries.length)el('p','No fresh prepared products.',content);}));
 supplier145Cleanup=()=>{panel.replaceChildren();panel.remove();};
 void work(async()=>{await summary();await products();});
}
