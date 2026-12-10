// Refresh the authorization for a visible search row once, only after the
// explicit stale-page rejection. Never retry a send or an activity event.
async function teyzaLoadContact(e,saved,seq,g){
 const route=saved?'operations/contact':'directory/contact',data={placeId:e.placeId},t=token;
 const live=()=>!!t&&token===t&&g===generation&&seq===contactGeneration&&contactDialog.open;
 try{return await api(route,data);}
 catch(err){
  if(saved||err.status!==403||err.message!=='Search again and select a listing on the current page.'||!live())throw err;
  const query=lastQuery;
  const visible=()=>Array.from($('results').querySelectorAll('tr')).some(row=>row.dataset.teyzaPlaceId===e.placeId);
  const samePage=()=>live()&&query===lastQuery&&query?.province===$('province').value&&query?.area===$('locality').value&&query?.category===$('category').value&&query?.q===$('query').value;
  if(!samePage()||!visible()||$('search').disabled)throw err;
  const searchButton=$('search'),nextButton=$('next'),oldNext=nextButton.disabled;
  searchButton.disabled=true;nextButton.disabled=true;
  $('contact-status').textContent='Refreshing contact access…';
  try{
   const fresh=await api('directory/search',{...query});
   if(!samePage())throw err;
   if(!Array.isArray(fresh.entries)||fresh.entries.length>100)throw Error('Unable to refresh the directory page.');
   const matches=fresh.entries.filter(row=>row.placeId===e.placeId&&row.province===e.province);
   nextCursor=fresh.nextCursor;
   renderDirectoryRows(fresh.entries);
   $('search-status').textContent=fresh.entries.length+' listings on this page. '+(fresh.hasMore?'More available.':'End of results.');
   nextButton.hidden=!fresh.hasMore;
   if(matches.length!==1)throw Error('This listing is no longer available on the current page. Its completed or blocked outreach will not be reopened.');
   const flags=matches[0].channelStatus;
   if(!flags||flags.optOut===true||(flags.emailSent===true&&flags.whatsappSent===true))throw Error('No further outreach is available for this business.');
   if(!samePage()||!visible())throw err;
   return await api('directory/contact',data);
  }finally{
   if(g===generation&&query===lastQuery){searchButton.disabled=false;nextButton.disabled=oldNext;}
  }
 }
}
