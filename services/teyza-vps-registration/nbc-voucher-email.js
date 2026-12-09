// Teyza Staff email composer. Unsent edits are kept by the existing composer.
function teyzaVoucherDrafts(state) {
  const label = (value, fallback, limit) => typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) || fallback
    : fallback;
  const business = label(state.entry?.name, 'Business Owner', 160);
  const area = label(state.entry?.area, 'your area', 100);
  const consultant = label(state.consultantName, 'Teyza Business Development Team', 100);
  return {
    ...state.drafts,
    emailSubject: `12 months of free business listing on Teyza for ${business}`,
    emailBody: `Hello ${business},

Teyza helps people in ${area} find local shops and service providers. A verified business listing lets customers see where you are, recognise your storefront and contact you through the channels you choose to publish.

We’re offering eligible businesses a voucher worth R1,188. It covers 12 months of listing at R99 per month after approval. Selling online and advertising are optional services.

Would you like to claim the offer for ${business}? Reply YES and I’ll send your voucher reference and help you register.

Explore Teyza on Android: https://teyza.co.za/a.html
Explore Teyza on iPhone: https://teyza.co.za/i.html

Kind regards,
${consultant}
Teyza SA (Pty) Ltd

To stop receiving introductions from Teyza, reply STOP.`
  };
}
