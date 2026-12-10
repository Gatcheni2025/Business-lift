// Promotional welcome offer for eligible businesses with recorded email permission.
// Draft only: this does not send mail, enroll contacts, grant permission or issue a voucher.
// Never use a directory listing as permission. Selling and delivery are separate services.
function teyzaBusinessIntroduction(state={}) {
 const clean=(v,fallback,n)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,n)||fallback:fallback;
 const business=clean(state.entry?.name,'your business',120);
 const area=clean(state.entry?.area,'your area',80);
 const consultant=clean(state.consultantName,'Teyza Business Development Team',100);
 const greeting=business==='your business'?'Dear Business Owner,':'Dear '+business+' Team,';
 return {...(state.drafts||{}),
  emailSubject:'Update your business on Teyza and claim your R1,188 voucher',
  emailBody:[greeting,'',
   (consultant==='Teyza Business Development Team'?'We represent Teyza SA.':'My name is '+consultant+', and I represent Teyza SA.'),'',
   'Your business is already discoverable through the Teyza business directory. We would like to help more customers in '+area+' discover what you offer.','',
   'We invite you to update your business profile and claim a R1,188 voucher covering 12 months of free business listing.','',
   'Teyza is a South African technology platform designed to strengthen our local economy by connecting businesses, customers and suppliers.','',
   'With Teyza, you can:',
   '• Increase your visibility within your community.',
   '• Connect directly with local customers.',
   '• Explore online selling and wholesale opportunities.',
   '• Support local trade, employment and small-business growth.','',
   'Together, we can build a stronger, more connected South African economy.','',
   'To update your business and claim your voucher, download the Teyza App:',
   'Google Play Store (Android): https://teyza.co.za/a.html',
   'Apple App Store (iPhone): https://teyza.co.za/i.html','',
   'The voucher is available to eligible businesses following approval and redemption.','',
   'Reply YES for assistance or NO if you prefer not to receive further marketing communications.','',
   'Kind regards,','',consultant,'Business Development Team','TEYZA SA (PTY) LTD','Tel: 031 566 1165','Email: support@teyza.co.za'].join('\n')
 };
}
if(typeof module==='object'&&module.exports)module.exports={teyzaBusinessIntroduction};
