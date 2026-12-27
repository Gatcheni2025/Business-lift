export const VERSION = '1.1.0';
export const labels = {
 visibility:'Visibility', enquiries:'Customer enquiries', conversion:'Sales conversion', profitability:'Costs and contribution', capacity:'Capacity and fulfilment', retention:'Customer retention', expansion:'Market expansion', review:'Clarify the business needs'
};
const rands = n => Math.round(n * 100);
const value = s => typeof s === 'number' ? s : typeof s === 'string' && s.trim() !== '' ? Number(s) : NaN;
const valid = s => Number.isFinite(value(s)) && value(s) >= 0 && value(s) <= 100000000;
export function calculate(a) {
 if (!a.financial) return {status:'not-entered'};
 const keys=['price','materials','packing','processing','deliveryCost','otherDirect'];
 if(!keys.every(k=>valid(a[k])) || value(a.price)<=0) return {status:'incomplete'};
 const p=rands(value(a.price)), cost=keys.slice(1).reduce((v,k)=>v+rands(value(a[k])),0), c=p-cost;
 const expense=valid(a.expense)?rands(value(a.expense)):null;
 return {status:'complete',price:p/100,cost:cost/100,contribution:c/100,percentage:c/p*100,expense:expense===null?null:expense/100,additional:expense!==null&&c>0?Math.ceil(expense/c):null};
}
const REC={
 visibility:{title:'Improve discoverability',actions:['Correct business name, category, location, hours and contact details.','Prepare clear descriptions and genuine photos of selected offers.','Pilot an appropriate discovery channel with a clearly defined audience.'],measure:'Relevant new enquiries and profile interactions',tool:'Explore Teyza business discovery and an accurate business profile if available and eligible.'},
 enquiries:{title:'Make the offer easier to enquire about',actions:['Define the ideal customer and the problem the offer solves.','Clarify the benefit, availability, price or quotation basis.','Provide an appropriate contact route and explain response times.'],measure:'Relevant enquiries through the agreed contact route',tool:'Explore available profile, catalogue and customer contact options if suitable.'},
 conversion:{title:'Turn existing enquiries into buying decisions',actions:['Identify common reasons customers do not purchase.','Prepare complete product/service descriptions, prices or quotes, photos and availability.','Clarify delivery or collection and follow up on enquiries promptly.'],measure:'Enquiries resulting in orders or accepted quotes, where recorded',tool:'Explore suitable catalogue and enquiry tools; additional advertising is not the first step.'},
 profitability:{title:'Verify costs and sustainable pricing',actions:['Choose one representative product or service and list all relevant direct costs.','Check contribution, overheads and unknown cost inputs using owner-confirmed figures.','Review pricing, sourcing or the offer before spending on expansion; seek professional advice where needed.'],measure:'Verified contribution per selected offer; outstanding costs resolved',tool:'No paid growth service recommended until costs and contribution are understood.'},
 capacity:{title:'Stabilise capacity and fulfilment',actions:['Check stock, supply, available booking slots and order backlog.','Define manageable lead times, service area, collection and delivery arrangements.','Resolve late orders or service issues before increasing customer demand.'],measure:'On-time fulfilment and available capacity for selected offers',tool:'Defer demand-generating or selling recommendations until capacity is suitable.'},
 retention:{title:'Strengthen customer experience and retention',actions:['Ask customers for genuine feedback with permission and identify recurring concerns.','Improve service consistency, communication and follow-up.','Agree on a consented approach to encouraging repeat business.'],measure:'Repeat customer activity and resolved service issues',tool:'Consider suitable customer contact features only after checking current availability.'},
 expansion:{title:'Pilot a controlled expansion',actions:['Choose a manageable selection of reliable, positively contributing products or services.','Confirm availability, delivery area, response time and target customers.','Pilot an additional discovery or eligible selling channel in one target market, then review.'],measure:'Relevant new-market enquiries, actual orders and on-time fulfilment',tool:'Explore eligible Teyza discovery and selling features only after reviewing live capabilities and official terms.'},
 review:{title:'Clarify the opportunity before recommending a service',actions:['Confirm the owner’s goal and any unknown answers.','Choose one offer and identify its customer, current enquiry route and capacity.','Agree the first improvement and review the findings together.'],measure:'Missing information confirmed and a first action agreed',tool:'No Teyza service recommended at this stage.'}
};
// Match the business diagnosis to Teyza capabilities; do not infer availability or promise outcomes.
export function matchTeyza(a, r) {
 const model=a.businessModel||'unknown', service=model==='services', mixed=model==='both', product=model==='products';
 const offer=service?'services':product?'products':mixed?'products and services':'selected offers';
 const profile='Teyza business listing & discovery';
 const contact='Teyza customer enquiries and contact';
 const catalogue=service?'Teyza service profile & eligible bookings':product?'Teyza product catalogue & eligible selling':mixed?'Teyza product catalogue & service enquiries':'Teyza offer catalogue & customer enquiries';
 const registration=a.teyzaStatus==='active'?'Review the existing Teyza business profile; do not create a duplicate account.':a.teyzaStatus==='pending'?'Check the existing application and verification status before starting another registration.':'If the owner agrees, open the official app-first business registration and verification process.';
 const info={
  visibility:{title:profile,reason:'Make the business discoverable to nearby and relevant customers through an accurate profile and category, rather than relying only on existing customer channels.',benefit:'More opportunities for relevant customers to find the business and make contact.',actions:['Demonstrate the business search and map discovery experience in the Teyza app.','Prepare genuine business photos, correct location, trading hours, category and a clear description.',registration],add: 'After visibility is established, review enquiry quality before considering selling or advertising.'},
  enquiries:{title:contact,reason:'The opportunity is to turn existing visibility into genuine enquiries by making the offer and supported contact routes clearer.',benefit:'Easier customer enquiries and a clearer path from discovery to conversation.',actions:['Show how a clear Teyza profile helps customers understand the offer and find the available contact methods.','Add a concise description of '+offer+', availability, service area and response expectations.',registration],add:'Confirm which chat, phone or WhatsApp options are enabled for this business.'},
  conversion:{title:catalogue,reason:'The business needs to help interested customers make a decision, not simply attract more traffic.',benefit:'Customers can better understand the offer, price or quotation, availability and fulfilment before buying or booking.',actions:['Prepare a small selection of '+offer+' with real photos, useful descriptions and clear prices or quotation terms.','Demonstrate the relevant product or service enquiry, order or booking workflow only if currently enabled.',registration],add:'Do not recommend paid advertising first; measure how many existing enquiries become sales or bookings.'},
  retention:{title:contact,reason:'The business needs stronger customer communication and consistent service to encourage repeat purchases.',benefit:'A clearer, more reliable customer contact experience and better opportunities for repeat business.',actions:['Review the business profile and available customer contact options with the owner.','Maintain accurate availability, response expectations and service information; only follow up with customer permission.',registration],add:'Teyza is not a substitute for resolving complaints or improving service quality.'},
  expansion:{title:catalogue+' + business discovery',reason:'The owner wants a wider market and reports the capacity and contribution needed for a controlled pilot.',benefit:'An additional discovery and enquiry or selling channel for a selected offer in a manageable market.',actions:['Agree one target area and a small selection of '+offer+' with confirmed availability and contribution.','Demonstrate Teyza discovery and the relevant enabled order, booking or enquiry feature; agree delivery or service limits.',registration],add:'Consider eligible advertising only after a successful pilot, clear budget and verified current terms.'},
  review:{title:'Teyza discovery consultation',reason:'The assessment does not yet establish which Teyza service is suitable.',benefit:'The owner can understand how Teyza works without an unsuitable commitment.',actions:['Confirm missing interview answers with the owner.','Demonstrate discovery only if the owner wishes, without activating a paid service.','Reassess before recommending registration or activation.'],add:'No Teyza service recommended at this stage.'}
 };
 if(r.blocked){
   const blockers=r.primary.label;
   return {status:'Prepare first',title:'Teyza profile readiness & guided consultation',reason:'The key finding is '+blockers.toLowerCase()+'. Increasing demand or committing to a paid service before resolving the constraints could make the problem worse.',benefit:'Prepare an accurate profile and identify the appropriate Teyza pathway without promising more orders.',actions:['Review the identified constraints with the owner and use the growth plan to resolve them.','Prepare business details and selected offer information; optionally demonstrate the app without activating a paid service.','Reassess readiness before suggesting listing, selling, bookings or advertising.'],add:'No paid or demand-generating Teyza service recommended at this stage. Independent sign-up exploration remains optional.',registration};
 }
 const m=info[r.primary.key]||info.review;
 return {...m,status:'Recommended pathway',registration};
}
export function recommend(a) {
 const finance=calculate(a), hits=new Map(), unknown=[];
 function add(k,why,priority){if(!hits.has(k)) hits.set(k,{key:k,priority,reasons:[]});const h=hits.get(k);h.priority=Math.max(h.priority,priority);if(!h.reasons.includes(why))h.reasons.push(why);}
 const choice=(k,v)=>a[k]===v;
 const costBlocked=choice('costStatus','unknown')||choice('costStatus','weak')||finance.status==='incomplete'||finance.status==='complete'&&finance.contribution<=0;
 const capacityBlocked=choice('capacity','limited')||choice('supply','unreliable')||choice('fulfilment','problems');
 const readinessUnknown=['capacity','supply','fulfilment'].filter(k=>!a[k]||a[k]==='unknown');
 if(a.costStatus==='unknown'||!a.costStatus)unknown.push('Contribution and relevant costs are not confirmed.');
 if(finance.status==='incomplete')unknown.push('The optional cost calculation has incomplete or invalid inputs.');
 if(readinessUnknown.length)unknown.push('Some supply, capacity or fulfilment details are not confirmed.');
 if(a.discovery==='unknown'||!a.discovery)unknown.push('Customer discovery is not confirmed.');
 if(a.enquiry==='unknown'||!a.enquiry)unknown.push('Enquiry activity is not confirmed.');
 if(a.conversion==='unknown'||!a.conversion)unknown.push('Conversion is not confirmed.');
 if(a.retention==='unknown'||!a.retention)unknown.push('Repeat-customer activity is not confirmed.');
 if(costBlocked) add('profitability',finance.status==='complete'&&finance.contribution<=0?'The selected offer has zero or negative contribution.':finance.status==='incomplete'?'The selected offer has missing cost inputs.':a.costStatus==='weak'?'The owner reports weak contribution or difficulty covering costs.':'The owner has not confirmed the cost and contribution position.',100);
 if(capacityBlocked) add('capacity',[a.capacity==='limited'?'Limited capacity':null,a.supply==='unreliable'?'Unreliable stock or supply':null,a.fulfilment==='problems'?'Fulfilment problems':null].filter(Boolean).join('; ')+'.',110);
 if(a.discovery==='low')add('visibility','The owner reports that too few intended customers find the business.',70);
 if(a.profile==='incomplete')add('visibility','The current business information or photos are incomplete.',50);
 if(a.enquiry==='low'&&a.discovery==='good')add('enquiries','Customers find the business, but few make contact.',76);
 if(a.enquiry==='low'&&a.discovery!=='good')add('enquiries','The owner reports few enquiries; confirm discoverability and the contact route.',58);
 if(a.conversion==='low')add('conversion','The owner reports that enquiries rarely become purchases or accepted quotes.',85);
 if(a.barriers?.length) {
  const reasons=a.barriers.filter(x=>x!=='unknown');
  if(reasons.length) add('conversion','Reported barriers: '+reasons.join(', ')+'.',78);
 }
 if(a.retention==='low')add('retention','The owner reports weak repeat business or service concerns.',74);
 if(labels[a.challenge]&&a.challenge!=='expansion'&&a.challenge!=='review')add(a.challenge,'The owner selected this as the main challenge.',82);
 const wantsExpansion=a.challenge==='expansion'||a.goalType==='expansion';
 const positive=finance.status==='complete'?finance.contribution>0:a.costStatus==='positive';
 const ready=!costBlocked&&!capacityBlocked&&!readinessUnknown.length&&positive&&a.profile==='complete'&&a.capacity==='ready'&&a.supply==='reliable'&&a.fulfilment==='clear'&&a.conversion!=='low'&&!(a.barriers||[]).filter(x=>x!=='unknown').length;
 if(wantsExpansion&&ready)add('expansion','The owner wants a new market and reports reliable supply, clear offer, positive contribution and capacity.',83);
 else if(wantsExpansion&&!ready){
  if(!positive&&!costBlocked)add('profitability','Confirm positive contribution before a market expansion pilot.',94);
  if(readinessUnknown.length&&!capacityBlocked)add('capacity','Confirm supply, capacity and fulfilment before expansion.',95);
  if(a.profile!=='complete')add('visibility','Complete business information before piloting a new market.',73);
 }
 if(hits.size===0)add('review','The answers do not establish a clear primary growth challenge yet.',10);
 const sorted=[...hits.values()].sort((x,y)=>y.priority-x.priority);
 const chosen=sorted.slice(0,3).map(h=>({...h,...REC[h.key],label:labels[h.key]}));
 const primary=chosen[0],blocked=costBlocked||capacityBlocked||primary.key==='profitability'||primary.key==='capacity'||primary.key==='review'||!positive||readinessUnknown.length>0;
 if((a.costStatus==='positive'&&finance.status==='complete'&&finance.contribution<=0)||(a.challenge==='expansion'&&!ready))unknown.push('The expansion or positive-contribution answer conflicts with incomplete or adverse readiness findings; review with the owner.');
 const provisional=unknown.length>0||primary.key==='review';
 const plan=[
  {week:'Week 1',title:'Confirm the diagnosis',detail:'Review the findings and unknowns with the owner. Agree which offer to start with and a measurable three-month objective.'},
  {week:'Week 2',title:primary.title,detail:primary.actions[0]+' '+primary.actions[1]},
  {week:'Week 3',title:'Implement the agreed improvement',detail:primary.actions[2]+(chosen[1]&&!blocked?' If capacity allows, begin the secondary priority: '+chosen[1].actions[0]:'')},
  {week:'Week 4',title:'Review actual progress',detail:'Compare the agreed indicator with the starting position. Check constraints and agree what to do next.'}
 ];
 const output={version:VERSION,finance,primary,secondary:chosen.slice(1),provisional,unknown:[...new Set(unknown)],blocked,ready,plan,teyza:blocked?'No paid or demand-generating Teyza service recommended at this stage. If the owner independently chooses to explore Teyza, review official terms and readiness first.':primary.tool,measure:primary.measure};
 output.solution=matchTeyza(a,output);return output;
}
