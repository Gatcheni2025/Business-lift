// Teyza Staff email composer. Unsent edits are kept by the existing composer.
function teyzaVoucherDrafts(state) {
  const label = (value, fallback, limit) => typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) || fallback
    : fallback;
  const business = label(state.entry?.name, 'your business', 160);
  const area = label(state.entry?.area, 'your local area', 100);
  const consultant = label(state.consultantName, 'Teyza Business Development Team', 100);
  return {
    ...state.drafts,
    emailSubject: `Invitation: 12 months of free Teyza business listing for ${business}`,
    emailBody: `Dear Business Owner,

We would like to invite ${business} to join Teyza, a South African platform that connects customers with local businesses.

With a verified Teyza listing, customers in ${area} can discover your business, find your location and contact you through the channels you choose to make available.

Our introductory offer includes a R1,188 voucher covering 12 months of business listing, normally R99 per month. Once your application is approved and the voucher is redeemed, there is no listing fee during the 12-month promotional period. Online selling and advertising are separate, optional paid services.

To claim your offer, simply reply YES. I will send your voucher reference and assist you with registration.

Explore Teyza:
Android: https://teyza.co.za/a.html
iPhone: https://teyza.co.za/i.html
Website: https://teyza.co.za

Kind regards,
${consultant}
Teyza Business Development Team
Teyza SA (Pty) Ltd

If you no longer wish to receive these introductions, please reply STOP or use the unsubscribe link below.`
  };
}
