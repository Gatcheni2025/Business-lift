
// Read-only Admin finance panel. No card or provider credentials exposed.
// Keep provider lifecycle state separate from actual receipt totals.
function summarizeR99Subscriptions(rows){
 const all=rows.filter(x=>x.currency==='ZAR'&&x.interval==='monthly'&&x.amount===9900);
 const n=state=>all.filter(x=>x.status===state).length;
 const renewing=n('active'),attention=n('attention'),nonRenewing=n('non-renewing'),cancelled=n('cancelled'),completed=n('completed');
 return {total:all.length,renewing,attention,nonRenewing,cancelled,completed,
  other:all.length-renewing-attention-nonRenewing-cancelled-completed,
  scheduledCents:renewing*9900,atRiskCents:attention*9900};
}
var financeSeq=0;
function clearTeyzaFinance(){++financeSeq;$('teyza-finance-body').replaceChildren();$('teyza-finance-status').textContent='';}
async function loadTeyzaFinance(){
 if(!isVerificationAdmin()||$('business-verification').hidden)return;
 const seq=++financeSeq,g=generation,body=$('teyza-finance-body'),status=$('teyza-finance-status');
 const current=()=>seq===financeSeq&&g===generation&&isVerificationAdmin()&&!$('business-verification').hidden;
 body.replaceChildren();status.textContent='Loading private finance report…';
 const el=(tag,value,parent)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=String(value??'—');parent.append(e);return e;};
 const rand=n=>Number.isSafeInteger(n)?new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR'}).format(n/100):'Unavailable';
 const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'}):'—';
 function table(headers,rows){
  const wrap=el('div',undefined,body);wrap.style.overflowX='auto';const t=el('table',undefined,wrap),head=el('thead',undefined,t),h=el('tr',undefined,head);
  headers.forEach(x=>el('th',x,h));const b=el('tbody',undefined,t);
  for(const row of rows){const r=el('tr',undefined,b);row.forEach(x=>el('td',x,r));}
 }
 try{
  const d=await api('registrations/real/finance',{});if(!current())return;
  if(d?.schema!==1||!Array.isArray(d.accounts)||!Array.isArray(d.vpsMemberships))throw Error('Finance response unavailable');
  const p=d.provider,r=p?.receipts;
  if(r&&Array.isArray(p.subscriptions)){
   const monthly=summarizeR99Subscriptions(p.subscriptions);
   el('h4','Paystack revenue and subscriptions',body);
   for(const [label,val] of [['Successful receipts this month',rand(r.monthGrossCents)],['Historical successful receipts',rand(r.allTimeGrossCents)],['R99 payments this month',rand(r.monthR99GrossCents)],['Known processing fees',rand(r.knownFeesCents)],['Total recorded R99 subscriptions',monthly.total],['Active — renewing',monthly.renewing],['Payment attention required',monthly.attention],['Active — non-renewing',monthly.nonRenewing],['Cancelled subscriptions',monthly.cancelled],['Completed subscriptions',monthly.completed],['Other provider statuses',monthly.other],['Scheduled monthly R99 value',rand(monthly.scheduledCents)],['Monthly R99 value at risk',rand(monthly.atRiskCents)]]){const card=el('div',undefined,body);card.className='panel';el('p',label,card);el('h3',val,card);}
   el('p','Gross merchant receipts currently marked successful in ZAR, excluding R10 amounts and verification references. Not net profit, settlement totals or a complete refund ledger. R99 receipts can include different services.',body);
   el('p','Attention means the subscription remains open but a payment attempt failed. Scheduled and at-risk values are not confirmed receipts. Cancelled subscriptions do not renew.',body);
   el('p','Provider updated: '+date(d.providerObservedAt)+(d.providerFresh?'':' · Stale; refresh after sync'),body);
   table(['Plan','Subscriber','Amount','Status','Next payment','Reference'],p.subscriptions.map(s=>[s.plan,s.email,s.currency==='ZAR'?rand(s.amount):s.currency+' '+s.amount/100,s.status,date(s.nextPaymentAt),s.code]));
  }else el('p','Paystack sync not available yet. No revenue estimate substituted.',body);
  el('h4','Historical business accounts — private review',body);
  el('p','Imported: '+date(d.historyImportedAt)+' · Missing historical subscription references: '+d.missingLegacySubscriptions,body);
  el('p','Historical source coverage: '+(d.historyCoverageAccepted?'accepted':'review required')+' · Legacy source freeze: '+(d.sourceFreezeAccepted?'accepted':'review required'),body);
  const totals=d.historyTotals||{};el('p','Seller accounts: '+(totals.sellerOwners??'—')+' · Review candidates: '+(totals.manualReviewCandidates??'—')+' · Held identifiers: '+(totals.heldIdentifiers??'—'),body);
  table(['Business','Owner email','Identity','Review status'],d.accounts.map(a=>[a.name,a.email,a.authMatched?'Matched':'Unresolved',a.flags?.join(', ')||'Independent review required']));
  el('h4','New VPS listing memberships',body);
  el('p','Active voucher listings: '+(d.vpsCounts?.activeVouchers??0)+' · Active paid listings: '+(d.vpsCounts?.activePaidListings??0),body);
  table(['Business','Subscriber','Status','Paid until','Next due'],d.vpsMemberships.map(a=>[a.name||a.registrationId,a.email,a.cancelled?'Renewal cancelled':a.active?'Active':'Awaiting payment',date(a.paidUntil),a.cancelled?'—':date(a.nextDueAt)]));
  status.textContent='Private report loaded. Existing subscriptions are not modified.';
 }catch(e){if(current())handleError(e,'teyza-finance-status');}
}
$('teyza-finance-refresh').onclick=loadTeyzaFinance;
