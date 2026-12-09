// First-contact permission request, not the promotional welcome voucher.
// The live sender is restricted to the existing authorized internal pilot.
function teyzaFirstIntroduction(state={}) {
 const clean=(v,fallback,n)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,n)||fallback:fallback;
 const business=clean(state.entry?.name,'Business Owner',160);
 const area=clean(state.entry?.area,'your area',100);
 const consultant=clean(state.consultantName,'Teyza Business Development Team',100);
 const greeting=business==='Business Owner'?'Dear Business Owner,':'Dear '+business+' Team,';
 const introduction=consultant==='Teyza Business Development Team'
   ?'We represent Teyza SA, a South African technology company focused on connecting local businesses and communities.'
   :'My name is '+consultant+', and I represent Teyza SA, a South African technology company focused on connecting local businesses and communities.';
 return {...(state.drafts||{}),
   emailSubject:'Connecting with '+business+' - Teyza',
   emailBody:[greeting,'',introduction,'',
     'We are reaching out to businesses in '+area+' to introduce ourselves and establish a relationship with business owners.','',
     'We would appreciate the opportunity to share information about our business discovery platform, online marketplace and business listing programme.','',
     "Would you be interested in receiving further information about Teyza's services by email?",'',
     'Please reply YES if you would like us to send you more information, or NO if you would prefer not to be contacted.','',
     'Thank you for your time.','','Kind regards,',consultant,'Business Development Team','TEYZA SA (PTY) LTD',
     'Telephone: 031 566 1165','Email: support@teyza.co.za','Website: https://teyza.co.za'].join('\n')
 };
}
if(typeof module==='object'&&module.exports)module.exports={teyzaFirstIntroduction};
