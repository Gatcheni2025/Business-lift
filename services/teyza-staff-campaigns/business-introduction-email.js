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
  emailSubject:business+': Your listing is live on Teyza (+ 12 months free)',
  emailBody:[greeting,'',
   (consultant==='Teyza Business Development Team'?'We’re reaching out from Teyza SA.':'My name is '+consultant+', and I’m reaching out from Teyza SA.'),'',
   'Your business is already listed on the Teyza platform—a proudly South African technology platform built to help independent local businesses grow by connecting them directly with nearby customers and suppliers.','',
   'Why we are reaching out now:',
   'When customers in '+area+' and surrounding areas look for local businesses, we want to make it easier for them to find accurate, up-to-date information and support independent businesses in their communities. We’d love for you to claim your profile and update your details, trading hours and offerings so customers can discover what you offer.','',
   'Join as a founding local business (12 months free):',
   'As part of our mission to strengthen our local economy, we are inviting local businesses to claim their page and unlock 12 months of completely free business listing (normally R99/month—saving R1,188, subject to eligibility, approval and voucher redemption). Eligible businesses can access their welcome voucher during registration in Teyza. No banking details or card required to claim the free listing. No automatic billing for the free listing. Optional selling and advertising are separate paid services.','',
   'With Teyza, you can:',
   '• Help local customers in '+area+' find accurate details for your business.',
   '• Showcase what you offer and connect directly with clients in your community.',
   '• Explore online selling and wholesale supply opportunities as your business grows.',
   '• Be part of a South African movement keeping local trade and money circulating in our communities.','',
   'How to check it out safely for yourself:',
   'You don’t need to click any unfamiliar links. Simply:',
   '1. Open the Google Play Store (Android) or Apple App Store (iPhone).',
   '2. Search "Teyza" and download the official app, or visit https://teyza.co.za.',
   '3. Register your business through the Teyza registration process and log in to claim and update your '+business+' profile. Your 12-month free listing voucher is available to eligible businesses during registration, subject to eligibility, approval and voucher redemption.','',
   'Support for your business in '+area+':',
   'If you would like a hand setting up your profile—or want to verify who we are before downloading—ask our support team for assistance with your business in '+area+', or call our office directly on 031 566 1165.','',
   'Let’s grow local business together.','',
   'Warm regards,','',consultant,'Business Development Team','TEYZA SA (PTY) LTD','Tel: 031 566 1165','Email: support@teyza.co.za','Web: https://teyza.co.za','',
   'POPIA Notice: We respect your privacy. If you prefer not to receive further marketing emails from Teyza SA, simply reply with "NO" or "Unsubscribe" and we will stop sending marketing emails and record your preference.'].join('\n')
 };
}
if(typeof module==='object'&&module.exports)module.exports={teyzaBusinessIntroduction};
