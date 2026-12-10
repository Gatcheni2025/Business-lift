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
  emailSubject:'Helping "'+business+'" reach more local customers (Free 12-month founding listing)',
  emailBody:[greeting,'',
   (consultant==='Teyza Business Development Team'?'We are part of the team at Teyza SA':'My name is '+consultant+', and I’m part of the team at Teyza SA')+'—a proudly South African platform built to help independent local businesses, bottle stores, community shops and service providers grow and thrive.','',
   'We are building a grassroots movement to put local businesses first, connecting neighbourhood businesses directly with nearby customers and wholesale suppliers so independent businesses don’t get left behind by big corporate chains.','',
   'As we expand in your area, we are inviting local businesses in '+area+' and surrounding areas to join as founding businesses with 12 months of completely free business listing (we are waiving our standard R99/month listing fee—saving you R1,188 for your first year).','',
   'To be completely transparent, there is no catch:',
   '• No banking details or card required to claim your free listing year.',
   '• Your business is already visible on the Teyza directory—claiming your profile lets you manage your business details, hours, products and promotions, subject to approval and the applicable services.',
   '• No automatic billing for the free listing—after 12 months, you decide whether Teyza has brought you enough value to continue. Optional selling and advertising are separate paid services.','',
   'How Teyza helps your business grow:',
   '• Get discovered by customers actively looking for businesses in '+area+' and surrounding areas.',
   '• Connect directly with local buyers and explore online selling or wholesale opportunities.',
   '• Be part of a South African network keeping trade, money and jobs inside our local communities.','',
   'How to verify us safely:',
   'You don’t need to click any unfamiliar links. Simply search "Teyza" directly on the Google Play Store or Apple App Store, or visit https://teyza.co.za.','',
   'The founding listing offer is available to eligible businesses following approval and voucher redemption.','',
   'If you have any questions or want me to walk you through setting up your profile, just reply to this email or call our office on 031 566 1165.','',
   'Let’s grow local business together.','',
   'Warm regards,','',consultant,'Business Development Team | TEYZA SA (PTY) LTD','Tel: 031 566 1165','Email: support@teyza.co.za','Web: https://teyza.co.za','',
   'POPIA Notice: We respect your time and privacy. If you prefer not to receive future marketing emails from Teyza SA, please reply with "Unsubscribe" and we will stop sending marketing emails and record your preference.'].join('\n')
 };
}
if(typeof module==='object'&&module.exports)module.exports={teyzaBusinessIntroduction};
