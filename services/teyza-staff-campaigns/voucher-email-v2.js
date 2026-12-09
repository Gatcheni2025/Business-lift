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
    emailSubject: `Your R1,188 Teyza business listing voucher | ${business}`,
    emailBody: `Dear Business Owner,

We are pleased to invite ${business} to join Teyza, a South African local business marketplace built to connect communities, businesses and customers.

Teyza helps people discover nearby shops, restaurants, salons, wholesalers and service providers. Customers can find your business on the map, get directions, contact you through your published channels and explore available products and services.

WHY JOIN TEYZA?
• Increase your business visibility in ${area}.
• Create a verified business profile that helps customers find and connect with you.
• Access optional online selling and advertising services as your business grows.

YOUR R1,188 BUSINESS LISTING VOUCHER
Your introductory voucher covers 12 months of business listing at R99 per month. Once your application is approved and your included voucher is redeemed, there is no listing fee for the promotional period. Online selling and advertising are separate, optional paid services.

GET STARTED
1. Download the Teyza App using the link for your device:
   Android: https://teyza.co.za/a.html
   iPhone: https://teyza.co.za/i.html
2. Open Teyza and follow the business registration link.
3. Use your included voucher and complete business verification.

For official download information and availability, visit https://teyza.co.za/download.html.

Our team is available to assist you. We look forward to welcoming your business to Teyza.

Kind regards,
${consultant}
Teyza Business Development Team
TEYZA SA (PTY) LTD

Website: https://teyza.co.za
Email: support@teyza.co.za
Telephone: 031 566 1165

If you no longer wish to receive these introductions, please reply STOP or use the unsubscribe link below.`
  };
}
