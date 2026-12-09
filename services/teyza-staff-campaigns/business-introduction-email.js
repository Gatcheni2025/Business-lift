// Promotional welcome offer for eligible businesses with recorded email permission.
// Draft only: this does not send mail, enroll contacts, grant permission or issue a voucher.
// Never use a directory listing as permission. Selling and delivery are separate services.
function teyzaBusinessIntroduction(state={}) {
 const clean=(v,fallback,n)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,n)||fallback:fallback;
 const business=clean(state.entry?.name,'your business',120);
 const area=clean(state.entry?.area,'your area',80);
 const consultant=clean(state.consultantName,'Teyza Business Development Team',100);
 const greeting=business==='your business'?'Dear Business Owner,':'Dear '+business+' Team,';
 const intro=consultant==='Teyza Business Development Team'
   ?'We are from Teyza SA, a South African technology company helping local businesses connect and grow within their communities.'
   :'My name is '+consultant+' from Teyza SA, a South African technology company helping local businesses connect and grow within their communities.';
 return {...(state.drafts||{}),
  emailSubject:'Claim your R1,188 voucher to grow '+business+' in '+area,
  emailBody:[greeting,'',intro,'',
   'We would like to help more customers in '+area+' discover your business. As a welcome offer, eligible businesses can claim a R1,188 voucher for 12 months of free business listing on the Teyza App - normally R99 per month. The offer is subject to approval and voucher redemption.','',
   'With Teyza, your business can:',
   '• Boost local visibility and help nearby customers discover you.',
   '• Sell online and in-app, with delivery or collection options through our optional selling services.',
   '• Connect with wholesalers and other local businesses, where available.',
   '• Communicate directly with customers about your products and services.','',
   'Ready to get started? Download the Teyza App:',
   'Android: https://teyza.co.za/a.html',
   'iPhone: https://teyza.co.za/i.html','',
   "Reply YES if you'd like assistance claiming your voucher, or NO if you prefer not to receive further marketing communications.",'',
   'Thank you for your time!','','Kind regards,',consultant,'Business Development Team','TEYZA SA (PTY) LTD',
   'Tel: 031 566 1165 | Email: support@teyza.co.za','Web: https://teyza.co.za'].join('\n')
 };
}
if(typeof module==='object'&&module.exports)module.exports={teyzaBusinessIntroduction};
