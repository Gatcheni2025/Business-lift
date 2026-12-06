// Candidate location-step UI. Consume an authenticated server search response;
// never convert a GPS/name suggestion into ownership or approval.
export function claimChoices(response){
 if(response?.schema!==1||response.searchCompleted!==true||response.reviewRequired!==true||
    !Array.isArray(response.candidates)||response.candidates.length>12)throw Error('Search your confirmed business location again.');
 const seen=new Set();
 const candidates=response.candidates.map(row=>{
  if(!row||!/^ovt_[a-f0-9]{64}$/.test(row.placeId)||seen.has(row.placeId)||
     typeof row.name!=='string'||!row.name.trim()||row.name.length>250||
     typeof row.address!=='string'||row.address.length>250||
     !Number.isInteger(row.distanceM)||row.distanceM<0||row.distanceM>1000||
     typeof row.suggested!=='boolean')throw Error('Business search results could not be verified.');
  seen.add(row.placeId);
  return {placeId:row.placeId,name:row.name,address:row.address,distanceM:row.distanceM,
   label:row.suggested?'Possible match nearby':'Nearby business',button:'Claim my business'};
 });
 return {candidates,reviewMessage:'Teyza Admin must verify your ownership before this business is approved.',
  newLabel:'My business is not listed'};
}
export function claimSelection(model,placeId,authorityDeclared){
 if(authorityDeclared!==true||!model?.candidates?.some(row=>row.placeId===placeId))
  throw Error('Choose your business and confirm that you are authorised to represent it.');
 return {kind:'existing',placeId,ownerAuthorityDeclared:true};
}
export function renderClaimChoices(container,response,onSelect){
 const model=claimChoices(response),doc=container.ownerDocument;
 if(typeof onSelect!=='function')throw Error('Authenticated claim save callback required.');
 container.replaceChildren();
 function element(tag,text,parent=container){const el=doc.createElement(tag);el.textContent=text;parent.append(el);return el;}
 element('h3',model.candidates.length?'Is this your business?':'No matching business found nearby');
 element('p',model.reviewMessage);
 if(model.candidates.length){
  const label=element('label','');
  const checkbox=doc.createElement('input');checkbox.type='checkbox';label.append(checkbox);
  label.append(doc.createTextNode(' I am authorised to represent this business.'));
  const buttons=[];
  for(const row of model.candidates){
   const card=element('article','');card.className='card';
   element('small',row.label,card);element('h4',row.name,card);
   element('p',[row.address,row.distanceM+' m away'].filter(Boolean).join(' · '),card);
   const button=element('button',row.button,card);button.type='button';button.className='primary';button.disabled=true;
   button.addEventListener('click',()=>onSelect(claimSelection(model,row.placeId,checkbox.checked)));
   buttons.push(button);
  }
  checkbox.addEventListener('change',()=>buttons.forEach(button=>button.disabled=!checkbox.checked));
 }
 const fresh=element('button',model.newLabel);fresh.type='button';fresh.className='secondary';
 fresh.addEventListener('click',()=>onSelect({kind:'new'}));
 return model;
}
