// Dashboard read only; all values come from the authenticated aggregate endpoint.
var teyzaAcquisitionOverviewSeq=0;
function teyzaOverviewPanel(){
 let panel=$('teyza-acquisition-overview');
 if(panel)return panel;
 const grid=$('dash-sent')?.closest('.communication-metrics');if(!grid)return null;
 panel=document.createElement('section');panel.id='teyza-acquisition-overview';panel.className='card teyza-acquisition-overview';
 const h=document.createElement('h3');h.textContent='National acquisition performance';panel.append(h);
 const note=document.createElement('p');note.className='small muted';note.textContent='All-time recorded outreach. One introduction per business and channel; replies count distinct businesses.';panel.append(note);
 const cards=document.createElement('div');cards.className='teyza-acquisition-metrics';
 for(const [key,label,description] of [
  ['emailsSent','Emails sent','Recorded or provider-accepted introductions'],
  ['whatsappSent','WhatsApp sent','Recorded introductions'],
  ['provinceLeading','Province leading','Most email and WhatsApp introductions'],
  ['areasAdded','Areas added','Distinct localities in saved outreach records'],
  ['responseLeading','Response leading','Area with most responding businesses'],
  ['provinceResponding','Province responding','Province with most responding businesses']
 ]){
  const card=document.createElement('div');card.className='teyza-acquisition-metric';
  const title=document.createElement('span');title.textContent=label;
  const value=document.createElement('strong');value.id='teyza-overview-'+key;value.textContent='—';
  const detail=document.createElement('small');detail.textContent=description;
  card.append(title,value,detail);cards.append(card);
 }
 panel.append(cards);const status=document.createElement('p');status.id='teyza-overview-status';status.className='small muted';status.setAttribute('role','status');panel.append(status);grid.after(panel);return panel;
}
function teyzaResetAcquisitionOverview(){
 teyzaAcquisitionOverviewSeq++;
 const panel=$('teyza-acquisition-overview');if(panel)panel.remove();
}
async function teyzaLoadAcquisitionOverview(){
 if(!token||identity?.role!=='admin'||identity.scope!=='full')return;
 const g=generation,seq=++teyzaAcquisitionOverviewSeq,panel=teyzaOverviewPanel();if(!panel)return;
 const live=()=>g===generation&&seq===teyzaAcquisitionOverviewSeq&&!!token&&$('teyza-acquisition-overview')===panel;
 $('teyza-overview-status').textContent='Loading saved records…';
 const keys=['emailsSent','whatsappSent','areasAdded'],leads=['provinceLeading','responseLeading','provinceResponding'];
 for(const k of [...keys,...leads])$('teyza-overview-'+k).textContent='—';
 try{
  const r=await api('crm/list',{acquisitionOverview:true});
  if(!live())return;
  if(!keys.every(k=>Number.isSafeInteger(r?.[k])&&r[k]>=0)||!leads.every(k=>r[k]===null||(typeof r[k]?.name==='string'&&Number.isSafeInteger(r[k].count)&&r[k].count>0&&Number.isSafeInteger(r[k].ties)&&r[k].ties>=1)))throw Error('Overview unavailable.');
  for(const k of keys)$('teyza-overview-'+k).textContent=r[k].toLocaleString('en-ZA');
  for(const k of leads){const v=r[k];$('teyza-overview-'+k).textContent=v?v.name+' · '+v.count.toLocaleString('en-ZA')+(v.ties>1?' ('+v.ties+' tied)':''):'No recorded activity';}
  $('teyza-overview-status').textContent='Recorded responding businesses: '+r.respondingBusinesses.toLocaleString('en-ZA');
 }catch(e){if(live()){if(e.status===401)reset('Session expired. Sign in again.');else $('teyza-overview-status').textContent='Acquisition overview unavailable. Refresh Dashboard to retry.';}}
}
