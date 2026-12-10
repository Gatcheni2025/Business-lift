// Personalized listing introduction for existing verified email marketing permission.
// Draft only; no send, permission grant, enrollment or voucher issuance.
function teyzaBusinessIntroduction(state={}) {
 const clean=(v,fallback,n)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,n)||fallback:fallback;
 const business=clean(state.entry?.name,'Your business',120);
 const area=clean(state.entry?.area,'your area',75);
 const consultant=clean(state.consultantName,'Teyza Business Development Team',100);
 const greeting=business==='Your business'?'Dear Business Owner,':'Dear '+business+' Team,';
 return {...(state.drafts||{}),
  emailSubject:business+' — your listing for customers in '+area,
  emailBody:[greeting,'',
   consultant==='Teyza Business Development Team'?'We are the Business Development Team at TEYZA SA (PTY) LTD (teyza.co.za).':'My name is '+consultant+' from TEYZA SA (PTY) LTD (teyza.co.za).','',
   'We invite you to view your business listing in '+area+' on Teyza, a South African platform connecting local businesses with their communities.','',
   'What Teyza helps local businesses do:',
   '• Bring in more nearby customers: Help local residents discover '+business+' when searching in '+area+'.',
   '• Make it easier to reach you: Keep your trading hours, services and contact details accurate.',
   '• Grow beyond walk-ins: Explore optional online selling and wholesale supplier opportunities as your business grows.',
   '• Get local business support: Ask our team for assistance with your business in '+area+' and access an introductory 12-month free listing voucher (normally R99/month, saving R1,188, subject to eligibility, approval and redemption). Optional selling and advertising are separate paid services.','',
   'Want to see it for yourself right now? (No reply or email links needed):',
   '1. Open the Google Play Store (Android) or Apple App Store (iPhone).',
   '2. Search "Teyza" and download the official app, or visit https://teyza.co.za for official download information.',
   '3. View your business in the directory. To manage your profile, follow the official business registration process on teyza.co.za, complete verification and redeem the introductory voucher if eligible.','',
   'Need a hand or want to verify us? Call 031 566 1165, reply to this email, or ask our team for assistance with your business in '+area+'.','',
   'Kind regards,','',consultant,'Business Development Team | TEYZA SA (PTY) LTD',
   'Tel: 031 566 1165 | Email: support@teyza.co.za | Web: https://teyza.co.za','',
   'POPIA Notice: You can withdraw your email marketing consent at any time, free of charge. Reply NO or STOP to stop marketing emails from Teyza. You do not need to grant WhatsApp marketing permission to use Teyza.'].join('\n')
 };
}
if(typeof module==='object'&&module.exports)module.exports={teyzaBusinessIntroduction};
