// Neutral consent-only draft; not a marketing offer or authorization to send.
// First-contact provider approval and previous-contact checks are separate.
function teyzaFirstIntroduction(state={}) {
 const clean=(v,fallback,n)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,n)||fallback:fallback;
 const business=clean(state.entry?.name,'Business Owner',120);
 const area=clean(state.entry?.area,'your area',75);
 const consultant=clean(state.consultantName,'Teyza Business Development Team',100);
 return {...(state.drafts||{}),
   emailSubject:'Teyza — request for email consent | '+business,
   emailBody:[business==='Business Owner'?'Dear Business Owner,':'Dear '+business+' Team,','',
     consultant==='Teyza Business Development Team'?'We represent TEYZA SA (PTY) LTD (teyza.co.za).':'My name is '+consultant+' from TEYZA SA (PTY) LTD (teyza.co.za).','',
     'Our business directory contains contact information for '+business+' in '+area+'. We are asking whether you consent to Teyza processing your business contact details to send you direct marketing by email.','',
     'The proposed email topics are Teyza business listings, profile setup, online marketplace services, optional selling and advertising services, and supplier opportunities.','',
     'Your choice is voluntary and free of charge. You do not have to consent to use Teyza.',
     'Please reply YES if you give your consent to receive these marketing emails, or NO if you do not give your consent. We will not send marketing emails or repeat this consent request if you decline or do not respond. You may withdraw consent at any time by replying STOP.','',
     'This request concerns email only; WhatsApp marketing requires a separate choice. For questions about this request or to verify our identity, contact support@teyza.co.za or 031 566 1165.','',
     'Kind regards,','',consultant,'Business Development Team | TEYZA SA (PTY) LTD',
     'Tel: 031 566 1165 | Email: support@teyza.co.za | Web: https://teyza.co.za'].join('\n')
 };
}
if(typeof module==='object'&&module.exports)module.exports={teyzaFirstIntroduction};
