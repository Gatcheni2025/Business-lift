// Individual, editable introduction draft. Does not send mail, enroll contacts,
// infer permission, or issue a voucher. Use only for recipients eligible for
// this promotional invitation. Preserve existing WhatsApp drafts.
function teyzaBusinessIntroduction(state={}) {
  const clean=(value,fallback,limit)=>typeof value==='string'
    ? value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit)||fallback
    : fallback;
  const business=clean(state.entry?.name,'Business Owner',160);
  const area=clean(state.entry?.area,'your local community',100);
  const consultant=clean(state.consultantName,'Teyza Business Development Team',100);
  const introduction=consultant==='Teyza Business Development Team'
    ? 'We would like to introduce you to Teyza'
    : 'My name is '+consultant+', and I would like to introduce you to Teyza';
  return {
    ...(state.drafts||{}),
    emailSubject:'Introducing Teyza - connecting '+business+' with local customers',
    emailBody:`Dear ${business} Team,

${introduction}, a South African digital marketplace designed to connect local businesses with customers in their communities.

Our aim is to make it easier for businesses like yours in ${area} to grow their online presence and reach new customers.

HOW TEYZA CAN BENEFIT YOUR BUSINESS

• Make your business discoverable on the Teyza App.
• Help nearby customers find your location, products and services.
• Allow customers to communicate directly with your business.
• Access optional online selling and local advertising services (separate paid services).

A WELCOME GIFT FOR YOUR BUSINESS

To help you get started, we are offering eligible businesses an R1,188 voucher, covering 12 months of business listing (normally R99 per month) at no cost after approval and voucher redemption.

GET STARTED WITH TEYZA

Download the App for your device:
Android: https://teyza.co.za/a.html
iPhone: https://teyza.co.za/i.html

If you would like to join Teyza, simply reply to this email. We will be happy to assist you with your registration and voucher.

We look forward to welcoming your business to the Teyza community.

Kind regards,
${consultant}
Teyza Business Development Team
TEYZA SA (PTY) LTD
Website: https://teyza.co.za
Email: support@teyza.co.za

If you prefer not to receive further marketing communications from Teyza, please reply STOP.`
  };
}
if(typeof module==='object'&&module.exports)module.exports={teyzaBusinessIntroduction};
