// Requested business correspondence, not the first unsolicited permission request.
function teyzaRequestedIntroduction(state={}) {
 const clean=(v,fallback,n)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,n)||fallback:fallback;
 const business=clean(state.entry?.name,'Business Owner',160);
 const area=clean(state.entry?.area,'your area',100);
 const consultant=clean(state.consultantName,'Teyza Business Development Team',100);
 return {...(state.drafts||{}),emailSubject:'Your request to connect with Teyza - '+business,
 emailBody:[business==='Business Owner'?'Dear Business Owner,':'Dear '+business+' Team,','',
 'Thank you for asking us to contact you by email.', '',
 consultant==='Teyza Business Development Team'?'We represent Teyza SA.':'My name is '+consultant+', and I represent Teyza SA.',
 'Teyza is a South African technology platform connecting local businesses and their communities. We are available to assist your business in '+area+' with questions about its Teyza profile, registration or account.','',
 'Please reply with any questions about your request and we will assist you. This message does not enroll your business in a marketing programme.','',
 'Kind regards,',consultant,'Business Development Team','TEYZA SA (PTY) LTD','Email: support@teyza.co.za','Website: https://teyza.co.za'].join('\n')};
}
if(typeof module==='object'&&module.exports)module.exports={teyzaRequestedIntroduction};
