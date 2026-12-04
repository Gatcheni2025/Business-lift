// Teyza Admin: permission-led direct business onboarding and explicit single-message sending.
const el=(tag,text,cls='')=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
const labels={spaza:'Spaza shop',retail:'Retailer',food:'Food / takeaway',salon:'Salon / barber',service:'Service business',wholesale:'Wholesaler',manufacturer:'Manufacturer',other:'Other business',identified:'Identified',interested:'Interested',registration_started:'Registration started',not_interested:'Not interested',closed:'Closed',owner_inquiry:'Owner inquiry',partner_introduction:'Partner introduction',owner_provided:'Owner-provided contact',permitted_business_directory:'Permitted business directory',in_person:'In-person introduction',other_permitted:'Other permitted source'};
const title=v=>labels[v]||String(v||'').replaceAll('_',' ');
const time=v=>Number.isSafeInteger(v)?new Date(v).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'}):'Not recorded';
const provinces=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'],cities=['Durban','Johannesburg'],areas={Durban:'Umlazi · KwaMashu · Inanda · Ntuzuma · Clermont · Lamontville · KwaDabeka',Johannesburg:'Soweto · Alexandra · Diepsloot · Orange Farm · Tembisa'};
// Approved master invitation: category-specific benefits remain conditional.
// Keep personalisation in plain text; no external tracking or HTML injection.
const categoryBenefits={
 spaza:['Showcase eligible products, manage prices and stock, and receive supported customer orders.','Discover participating wholesalers, explore trade prices and source stock for your spaza shop.','Explore discounted delivery opportunities where available through participating partners.'],
 retail:['Showcase eligible products, manage prices and stock, and receive supported customer orders.','Explore participating wholesale suppliers and eligible trade offers where available to your business.','Explore discounted delivery opportunities where available through participating partners.'],
 wholesale:['Showcase eligible bulk products, quantities and trade prices to approved participating spaza buyers.','Connect with eligible spaza shops and retailers looking for stock, subject to participating buyer access.','Explore partner delivery options and available savings, subject to terms.'],
 food:['Showcase your food business and available products; receive supported orders where eligible selling tools are enabled.','Explore eligible supplier connections and sourcing opportunities where available.','Explore discounted delivery opportunities where available through participating partners.'],
 salon:['Showcase your salon, its location and available services so nearby customers can discover you.','Receive customer enquiries through supported communication features where available.','Explore eligible business and partner offers as they become available.'],
 service:['Showcase your business location and available services; help local customers discover your business.','Receive enquiries through supported communication features where available.','Explore eligible business and partner offers as they become available.'],
 manufacturer:['Showcase eligible products and business information to potential customers and trade partners.','Explore connections with participating retailers and eligible trade buyers where supported.','Explore partner delivery options and available savings, subject to terms.'],
 other:['Showcase your products or services with eligible business tools.','Explore relevant participating suppliers and business connections where available.','Explore available partner offers and delivery opportunities, subject to eligibility and terms.']
};
export function safeBusinessWebsite(value){
 try{const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password&&url.hostname.includes('.')?url.href:null;}catch{return null;}
}
export function savedWhatsAppCheck(value){
 const raw=String(value||'').replace(/[\s().-]/g,'');
 const digits=/^0\d{9}$/.test(raw)?'27'+raw.slice(1):/^\+27\d{9}$/.test(raw)?raw.slice(1):/^27\d{9}$/.test(raw)?raw:null;
 return digits?'https://wa.me/'+digits:null;
}
const oneLine=v=>String(v??'').replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim();
// Public illustration only: never create an invitation reference from Google
// results, and never send this sample caption to an unverified recipient.
export const listingCampaignPicture=Object.freeze({name:'R1,188 business listing offer — 12 months free',href:'/assets/admin-benefits/teyza-listing-offer-multibusiness.png'});
// Google Places returns a formatted address and sometimes area "Nearby".
// Suggest a locality from the actual listing, not the search centre.
// The operator still confirms or corrects this before preparing the draft.
function captionArea(v){
 const a=oneLine(v).replace(/[*_~]/g,' ').replace(/\s+/g,' ').trim().slice(0,130);
 return /^(?:nearby|unknown|unspecified|your area|service area(?: — check coverage)?)$/i.test(a)?'':a;
}
export function googleInvitationArea(p){
 const supplied=captionArea(p?.area);if(supplied)return supplied;
 const usable=v=>v&&/\p{L}/u.test(v)&&!/\d|^(?:south africa|za)$/i.test(v)&&!provinces.some(x=>oneLine(x).toLowerCase()===v.toLowerCase())&&!/\b(?:road|rd|street|st|avenue|ave|drive|dr|lane|ln|crescent|cres|highway|hwy|close|way|shop|unit|floor|mall|centre|center)\.?$/i.test(v);
 const parts=String(p?.address||'').split(',').map(v=>captionArea(v).replace(/\s+\d{4}$/,'')).filter(usable);
 return parts.length>1?parts.at(-2):parts[0]||'';
}
export function listingInvitationExample(p,shortLinks=false){
 const name=oneLine(p?.name||'your business').slice(0,120),area=googleInvitationArea(p),firstArea=area||'your area',reach=area?'in '+area:'near you';
 const android=shortLinks?'https://teyza.co.za/a.html':'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye';
 const ios=shortLinks?'https://teyza.co.za/i.html':'https://apps.apple.com/za/app/teyza/id6827037733';
 return ['Hi '+name+',','We are reaching out because we help businesses connect with more clients in '+firstArea+'. By joining *Teyza*, you get the following benefits:','1. *Local Exposure:* List your business on the Teyza App and reach more customers '+reach+'.\n2. *Direct Sales & Contact:* Customers can buy directly from you through the app where selling is enabled, or contact you straight away.\n3. *Brand Showcase:* Highlight and promote your business brand.\n4. *Easy Growth:* Stay competitive, get discovered, and grow your business with ease.\n5. *Added Support:* Explore additional benefits such as future business finance opportunities where available.','We are currently giving away *R1,188 in free credit* to help you get started!','If you are interested, reply to this message to receive your exclusive voucher and enjoy 12 months of enhanced business listing after approval.','Download the Teyza App:','Android: '+android,'iPhone: '+ios,'Reply STOP to opt out of promotional messages.'].join('\n\n');
}
export function validatePreparedIntroduction(d,channel){
 const lines=typeof d?.text==='string'?d.text.split(/\r?\n/):[];
 if(!['whatsapp','email'].includes(channel)||d?.purpose!=='listing_introduction'||d.channel!==channel||'code' in d||'claimLink' in d||typeof d.sender!=='string'||!d.sender.trim()||typeof d.recipient!=='string'||!d.recipient.trim()||!lines.includes('Android: https://teyza.co.za/a.html')||!lines.includes('iPhone: https://teyza.co.za/i.html')||!d.text.includes('reply to this message to receive your exclusive voucher')||/claim\.html|exclusive registration reference|Use ref \*/i.test(d.text))throw Error('A code-free first introduction is required.');
 return d.text;
}
// Copy only the server-issued caption for this channel and exact claim code.
export function validatePreparedListingDraft(d,channel,now=Date.now()){
 const code=d?.code,claim='https://teyza.co.za/claim.html#'+code,lines=typeof d?.text==='string'?d.text.split(/\r?\n/):[];
 if(!['whatsapp','email'].includes(channel)||d?.channel!==channel||d.purpose!=='listing_offer'||typeof code!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(code)||!Number.isSafeInteger(d.expiresAt)||d.expiresAt<=now||typeof d.recipient!=='string'||!d.recipient.trim()||typeof d.sender!=='string'||!d.sender.trim()||!lines.includes('Claim your free listing: '+claim)||!d.text.includes('Use ref *'+code+'*')||!lines.includes('Android: https://teyza.co.za/a.html')||!lines.includes('iPhone: https://teyza.co.za/i.html')||/\[generated on preparation\]|\[personalised link generated on preparation\]|\[Exclusive Claim Reference\]/i.test(d.text))throw Error('A valid personalised listing invitation is required.');
 if(channel==='email'&&(typeof d.subject!=='string'||!d.subject.trim()))throw Error('A valid email subject is required.');
 return claim;
}
// A manual voucher has no invented Google Place ID. This is only a UI
// availability check; the live server still binds owner, identity, scope and consent.
export function manualVoucherTarget(values,scope,ready){
 const name=oneLine(values?.name),address=oneLine(values?.address),province=values?.province,channel=values?.channel;
 if(ready!==true||scope?.reviewedProvinceOnly!==true||!Array.isArray(scope.provinces)||!scope.provinces.includes(province)||!provinces.includes(province))throw Error('The restricted manual voucher is not enabled for this NBC and province.');
 if(!name||name.length>120||!address||address.length>250||!['whatsapp','email'].includes(channel))throw Error('Enter the exact independently confirmed business name, address and channel.');
 return {business:{manualVoucher:true,name,address},area:{province,area:''},channel};
}
function publicListingOfferPreview(expanded=false){
 const details=el('details',undefined,'acq-public-benefits-preview');details.dataset.previewCampaign='listing-12m';details.open=expanded;
 const img=el('img');img.alt='R1,188 Teyza business listing offer — 12 months free';img.width=1254;img.height=1254;img.decoding='async';img.loading='lazy';
 const status=el('p','Campaign preview only. A personalised reference is issued by the assigned NBC only when the campaign is enabled and the business is eligible.','footnote');
 img.addEventListener('error',()=>{img.hidden=true;status.textContent='Approved R1,188 campaign artwork is not published. No old artwork substituted. Do not send this preview.';});
 img.src=listingCampaignPicture.href;
 details.append(el('summary','Preview: '+listingCampaignPicture.name),img,status);return details;
}
export function whatsappInvitationDraft(p){
 const name=oneLine(p.name).slice(0,120)||'Business',area=oneLine(p.area||p.city).slice(0,120)||'your area';
 return ['Hi '+name+' team! 👋','We came across your business while exploring '+area+', and we’d love to help more local customers discover you.','With Teyza, you can showcase your business, products or services and make it easier for customers to find you.','Getting started is FREE — there is no charge to register and verify your business. Optional selling and promotional features are available.','📲 Download Teyza for free:\nAndroid (Google Play): https://play.google.com/store/apps/details?id=com.asiyedriver.asiye\niPhone (App Store): https://apps.apple.com/za/app/id6827037733','Need help getting started? Simply reply to this message and our team will guide you.','Let’s grow local businesses together!','Teyza Business Onboarding Team','Reply STOP if you prefer not to receive further marketing messages.'].join('\n\n');
}
// The message comes from the authenticated, server-reviewed draft, never
// from a Google listing or from a cached report. Encode exactly once.
export function verifiedWhatsappLinks(recipient,text){
 const base=savedWhatsAppCheck(recipient);
 if(!base||typeof text!=='string'||!text.trim()||text.length>8000)throw Error('Invalid reviewed WhatsApp draft.');
 // Follow WhatsApp's documented percent-encoded text format. Use
 // encodeURIComponent once, not form encoding (+ for spaces).
 const digits=new URL(base).pathname.slice(1),encoded=encodeURIComponent(text);
 return {app:'https://wa.me/'+digits+'?text='+encoded,web:'https://web.whatsapp.com/send?phone='+digits+'&text='+encoded};
}
export function manualWhatsappDraftUrl(p){
 const wa=savedWhatsAppCheck(p?.phone);
 if(!wa||p.optedOut||priorInvitation(p)||p.lastWhatsAppContactAt||p.permissions?.whatsapp?.granted!==true)return null;
 const u=new URL(wa);u.searchParams.set('text',whatsappInvitationDraft(p));return u.href;
}
export function emailText(kind,p){
 const name=oneLine(p.name)||'Business',area=oneLine(p.area),city=oneLine(p.city);
 if(kind==='onboarding_guide')return {subject:'Your Teyza getting-started and training guide — '+name,body:['Dear '+name+' Team,','Thank you for requesting help getting started with Teyza.','1. Open the official app download and guide: https://teyza.co.za/for-shop-owners.html','2. Register your own business account for free, complete its profile and verification. Never share passwords or codes.','3. Once approved, explore advertising and eligible selling tools. Selling is optional and membership terms apply.','4. Reply to this email for personal training or help, or visit https://teyza.co.za/support.html.','Teyza Business Onboarding & Support Team\nsupport@teyza.co.za','Reply STOP to opt out of marketing.'].join('\n\n')};
 if(kind==='welcome')return {
  subject:'Welcome to Teyza – '+name,
  body:['Dear '+name+' Team,','Welcome to Teyza! Thank you for registering '+name+' with us.','Please complete any outstanding profile and verification steps in your own account. Once approved and eligible, your business can become discoverable to customers in your area.','Open the Teyza app and sign in to your own business account. For official download links, a guided app preview and help getting started, visit https://teyza.co.za/for-shop-owners.html.','Our Business Onboarding & Support Team can guide you through your profile, verification and using the platform. Never share your password or verification codes.','Reply to this email or contact support@teyza.co.za / 031 566 1165 whenever you need assistance.','Kind regards,\nTeyza Business Onboarding & Support Team\nTEYZA SA (PTY) LTD\nsupport@teyza.co.za | 031 566 1165\nhttps://teyza.co.za'].join('\n\n')
 };
 if(kind==='membership')return {subject:name+' – Grow with Teyza seller membership',body:['Dear '+name+' Team,','Thank you for registering your business on Teyza. Your approved, eligible business can be discovered through free listing.','Optional seller membership provides eligible product catalogues, stock and price management and supported customer orders. Explore participating suppliers and available delivery opportunities where eligible. The standard full-month membership is R99, subject to the current terms. Sales and savings are not guaranteed.','See current membership terms at https://teyza.co.za/seller-subscriptions.html. Our team can assist you with getting started; reply to this email.','Kind regards,\nTeyza Business Onboarding Team\nsupport@teyza.co.za\nhttps://teyza.co.za','Reply STOP if you prefer not to receive further marketing emails.'].join('\n\n')};
 if(kind!=='invitation')throw Error('Unknown email template.');
 const category=Object.hasOwn(categoryBenefits,p.category)?p.category:'other';
 const [selling,sourcing,savings]=categoryBenefits[category];
 const location=[area,city].filter((s,i,a)=>s&&a.indexOf(s)===i).join(', ');
 return {
  subject:name+' – Grow your business with Teyza',
  body:[
   'Dear '+name+' Team,',
   'We would like to personally invite '+name+' to showcase your business on Teyza — a South African digital marketplace connecting local businesses with customers, wholesalers and service providers.',
   'Our aim is to help businesses'+(location?' in '+location:' like yours')+' grow, reach more customers, access new business opportunities and operate more efficiently through one convenient mobile application.',
   'What are the benefits for '+name+'?',
   [
    '• Greater business exposure: Make your approved, eligible business easier to discover by potential customers in your area.',
    '• '+(['salon','service'].includes(category)?'Showcase your services':category==='wholesale'?'Sell to eligible trade buyers':'Sell directly through the app where eligible')+': '+selling,
    '• '+(['salon','service'].includes(category)?'Customer enquiries':'Connect with suppliers and trade partners')+': '+sourcing,
    '• '+(['salon','service'].includes(category)?'Explore partner opportunities':'Explore available savings')+': '+savings,
    '• Promote your business: Showcase relevant products, services and special offers with eligible features.',
    '• Dedicated business support: Receive assistance from the Teyza team whenever you need help getting started or using the platform.'
   ].join('\n'),
   'Getting started is free!\nThere is no charge to register and verify your business. Additional selling and promotional features are optional and subject to eligibility and applicable terms. Sales, discounts and delivery savings are not guaranteed.',
   'See how your business could look on the Teyza app:\nhttps://teyza.co.za/for-shop-owners.html',
   'Our team would be delighted to personally assist '+name+' with getting started and making the most of the opportunities available through Teyza. Simply reply to this email or contact our Business Onboarding Team.',
   'We look forward to growing together.',
   'Kind regards,\nTeyza Business Onboarding Team\nTEYZA SA (PTY) LTD\nTel: 031 566 1165\nEmail: support@teyza.co.za\nWebsite: https://teyza.co.za',
   'Supporting local businesses. Connecting communities.',
   'Reply STOP if you prefer not to receive further marketing emails.'
  ].join('\n\n')
 };
}

const whatsappBodies=Object.freeze({
 invitation:'Good day {{1}} Team. We invite you to showcase your business on Teyza. Register and verify for free, reach nearby customers, access eligible selling tools and explore participating suppliers and available delivery savings. Learn more: https://teyza.co.za/for-shop-owners.html. Reply for help or STOP to opt out of marketing.',
 welcome:'Welcome to Teyza, {{1}} Team. Thank you for registering. Complete any outstanding verification in your own app account. Our team can help you get started: https://teyza.co.za/for-shop-owners.html. Reply for support.',
 membership:'Good day {{1}} Team. Thank you for registering on Teyza. Optional seller membership unlocks eligible selling features. Standard full-month membership is R99, subject to current terms: https://teyza.co.za/seller-subscriptions.html. Reply for help or STOP to opt out of marketing.'
});
function whatsappText(kind,p){return whatsappBodies[kind]?.replace('{{1}}',()=>oneLine(p.name)||'Business')||'';}
export function emailEvidence(p,kind){
 const d=p.outbound?.['email_'+kind],m=p.emailHistory?.[kind];
 return d?.status==='accepted'&&d.providerId&&Number.isSafeInteger(d.acceptedAt)&&d.acceptedAt<=Date.now()?{at:d.acceptedAt,status:'Zoho accepted — delivery not verified'}:m?.status==='staff_confirmed_in_zoho_sent'&&m.reference&&Number.isSafeInteger(m.sentAt)&&m.sentAt<=Date.now()?{at:m.sentAt,status:'Staff verified Zoho Sent'}:null;
}
export function manualNoticePurpose(p){
 if(p.snapshotOnly||p.optedOut||!p.phone||p.permissions?.whatsapp?.granted!==true||['closed','not_interested'].includes(p.stage)||p.response==='declined')return null;
 for(const k of ['welcome','onboarding_guide','invitation'])if(emailEvidence(p,k)&&!p.manualWhatsApp?.['email_notice_'+k]?.sentAt&&(k!=='welcome'||p.seller?.welcomeEmailEligible===true))return 'email_notice_'+k;
 return null;
}
export function growthStep(p){
 if(p.optedOut||['closed','not_interested'].includes(p.stage)||p.response==='declined')return {id:'blocked',label:'Do not contact',tone:'red'};
 if(p.snapshotOnly)return {id:'live',label:'Open live record',tone:'neutral'};
 if(!p.phone&&!p.email)return {id:'details',label:'Confirm contacts or arrange field visit',tone:'neutral'};
 const notice=manualNoticePurpose(p);if(notice)return {id:'manual',purpose:notice,label:notice==='email_notice_welcome'?'Notify owner: welcome email sent':'Notify owner: information email sent',tone:'green'};
 if(p.seller){
  if(p.seller.status==='review_required')return {id:'account',label:'Review linked app account',tone:'amber'};
  if(emailDraftAllowed('welcome',p))return {id:'email',kind:'welcome',label:'Send registration welcome email',tone:'blue'};
  if(['queued','sending','review_required'].includes(p.outbound?.email_welcome?.status))return {id:'email',kind:'welcome',label:'Check Zoho welcome status',tone:'amber'};
  if(!p.seller.approved)return {id:'account',label:'Review registration and approval',tone:'amber'};
  return p.seller.paidMembership||p.seller.activePaidAdvertising?{id:'support',label:'Business growth and support',tone:'purple'}:{id:'approved',label:'Approved — welcome and growth opportunities',tone:'green'};
 }
 if(!priorInvitation(p)){
  if(p.phone&&p.permissions?.whatsapp?.granted===true)return {id:'manual',purpose:'introduction',label:'Introduce Teyza on WhatsApp',tone:'blue'};
  if(emailDraftAllowed('invitation',p))return {id:'email',kind:'invitation',label:'Send Teyza introduction email',tone:'blue'};
  return {id:'permission',label:'Establish contact and record opt-in',tone:'neutral'};
 }
 if(['queued','sending','review_required'].includes(p.outbound?.email_invitation?.status))return {id:'email',kind:'invitation',label:'Check Zoho introduction status',tone:'amber'};
 if(!['interested','needs_help'].includes(p.response))return {id:'response',label:'Record actual owner response',tone:'amber'};
 if(!p.downloadConfirmedAt&&emailDraftAllowed('onboarding_guide',p))return {id:'guide',label:'Send requested onboarding / training guide',tone:'blue'};
 if(!p.downloadConfirmedAt)return {id:'download',label:'Guide app download',tone:'blue'};
 return {id:'link',label:'Link verified registered app account',tone:'blue'};
}
export function emailDraftAllowed(kind,p){
 if(!p.email||p.emailHistory?.[kind]||p.outbound?.['email_'+kind])return false;
 if(kind==='invitation')return !p.optedOut&&!priorInvitation(p)&&p.permissions?.email?.granted===true;
 if(kind==='onboarding_guide')return !p.optedOut&&!['closed','not_interested'].includes(p.stage)&&p.permissions?.email?.granted===true&&['interested','needs_help'].includes(p.response);
 return kind==='welcome'&&p.seller?.welcomeEmailEligible===true;
}
const stages=['identified','interested','registration_started','not_interested','closed'],channels=['phone','email','whatsapp'];
const wasAccepted=(p,k)=>!!p.emailHistory?.[k]||['email','whatsapp'].some(c=>p.outbound?.[c+'_'+k]?.status==='accepted');
const hasRequested=(p,k)=>['email','whatsapp'].some(c=>!!p.outbound?.[c+'_'+k])||!!p.emailHistory?.[k];
const communicationLabel=(p,k)=>wasAccepted(p,k)?'Accepted / recorded':hasRequested(p,k)?'Check send status':'Not recorded';
// Search first-party, independently sourced prospect records only. Google data is
// displayed in a separate, ephemeral map/list; it is not imported into these records.
export function acquisitionContactNote(p){
 return p.contactNote||(!p.phone&&!p.email?'No phone number or email recorded — field visit / manual enquiry':
 p.phoneKind==='whatsapp_only'?'No voice phone number — WhatsApp only':!p.phone?'No phone number — email available':'');
}
const hasContact=p=>Boolean(p.phone||p.email);
const locationText=p=>[p.province,p.municipality,p.city,p.township||p.area,title(p.category)].filter((v,i,a)=>v&&a.indexOf(v)===i).join(' · ');
const confirmedContact=p=>Boolean(p.contactedAt||p.emailHistory?.invitation?.sentAt);
const outreachRecorded=p=>confirmedContact(p)||Boolean(p.providerAcceptedAt)||wasAccepted(p,'invitation');
const priorInvitation=p=>Boolean(outreachRecorded(p)||p.invitationRequested||p.historyNeedsReview||hasRequested(p,'invitation')||p.response||p.downloadConfirmedAt||p.seller||p.stage&&p.stage!=='identified');
const newContact=p=>!p.optedOut&&hasContact(p)&&!priorInvitation(p)&&(!Array.isArray(p.workQueues)||p.workQueues.includes('new_contact'));
export function matchesAcquisitionContact(p,search='',channel='all',readyOnly=false){
 const hasEmail=typeof p.email==='string'&&!!p.email.trim(),hasPhone=typeof p.phone==='string'&&!!p.phone.trim();
 if(channel==='contactable'&&!newContact(p)||channel==='email'&&!hasEmail||channel==='whatsapp'&&!hasPhone||channel==='whatsapp_only'&&(!hasPhone||p.phoneKind!=='whatsapp_only')||channel==='manual'&&(hasEmail||hasPhone||p.optedOut))return false;
 const terms=oneLine(search).toLowerCase().split(/\s+/).filter(Boolean);
 const hay=[p.name,p.province,p.municipality,p.city,p.area,p.township,p.localityId,p.address,p.website,p.phone,p.email,title(p.category)].map(oneLine).join(' ').toLowerCase();
 if(!terms.every(t=>hay.includes(t)))return false;
 const readyEmail=hasEmail&&p.permissions?.email?.granted===true,readyPhone=hasPhone&&p.permissions?.whatsapp?.granted===true;
 return !readyOnly||(!p.optedOut&&(channel==='email'?readyEmail:['whatsapp','whatsapp_only'].includes(channel)?readyPhone:channel==='manual'?false:readyEmail||readyPhone));
}
export function communicationPermitted(p,channel,kind){
 const destination=channel==='email'?p.email:p.phone;
 if(!destination||p.outbound?.[channel+'_'+kind]||(channel==='email'&&p.emailHistory?.[kind]))return false;
 if(!(channel==='email'&&kind==='welcome')&&(p.optedOut||p.permissions?.[channel]?.granted!==true))return false;
 const recipientMatches=channel==='email'?p.seller?.welcomeEmailEligible:p.seller?.welcomeWhatsAppEligible;
 return kind==='invitation'?!priorInvitation(p):kind==='welcome'?recipientMatches===true:kind==='membership'?recipientMatches===true&&p.seller?.membershipEligible===true:false;
}
export function nextCommunication(p,channel,capabilities){
 const kinds=p.seller?['welcome','membership']:['invitation'];
 for(const kind of kinds)if(capabilities?.[channel]?.[kind]===true&&communicationPermitted(p,channel,kind))return kind;
 return null;
}
function statusPill(p){const n=el('span',p.optedOut?'DO NOT CONTACT':p.seller?.paidMembership||p.seller?.activePaidAdvertising?'Active paid business':p.seller?.approved?'Approved':p.seller?'Registered · '+title(p.seller.status):title(p.stage),'acq-status acq-growth-status');n.dataset.state=p.optedOut?'blocked':p.stage;n.dataset.tone=growthStep(p).tone;return n;}
function button(text,click){const b=el('button',text,'button quiet');b.type='button';b.onclick=click;return b;}
function card(t,d){const c=el('section',undefined,'panel ops-card');c.append(el('h3',t));if(d)c.append(el('p',d,'footnote'));return c;}
function input(f,label,name,type='text',required=true,max=240){const l=el('label',label),i=el(type==='textarea'?'textarea':'input');if(type!=='textarea')i.type=type;else i.rows=3;i.name=name;i.required=required;i.maxLength=max;l.append(i);f.append(l);return i;}
function choice(f,label,name,values){const l=el('label',label),s=el('select');s.name=name;s.setAttribute('aria-label',label);for(const v of values){const o=el('option',title(v));o.value=v;s.append(o);}l.append(s);f.append(l);return s;}
function check(f,label,name){const l=el('label',undefined,'confirm-check'),i=el('input');i.type='checkbox';i.name=name;i.required=true;l.append(i,el('span',label));f.append(l);return i;}
function submit(f,label,action){const b=el('button',label,'button primary');b.type='submit';f.append(b);f.onsubmit=e=>{e.preventDefault();if(f.reportValidity())void action(Object.fromEntries(new FormData(f)),b);};}
// Fixed, public artwork paths; never construct a URL from untrusted listing data.
const benefitCategories=Object.freeze(['spaza','retail','wholesale','food','salon','service','manufacturer','other']);
export const benefitsPictures=Object.freeze(benefitCategories.map(category=>Object.freeze({
 category,name:title(category)+' benefits picture',href:'/assets/admin-benefits/teyza-benefits-'+category+'-v1.png'
})));
// A suggestion after independent confirmation, not proof of a category.
export function suggestedSavedCategory(p){
 if(p?.adminCategoryLabel==='Food / takeaway')return 'food';
 if(p?.adminCategoryLabel==='Salon / personal care')return 'salon';
 if(p?.adminCategoryLabel==='Automotive service'||['plumber','electrician','laundry','dry_cleaner','courier_service','car_repair','car_wash','tire_shop'].includes(p?.primaryType))return 'service';
 if(p?.adminCategoryLabel==='Pharmacy'||['hardware_store','furniture_store','clothing_store','department_store','home_goods_store','auto_parts_store'].includes(p?.primaryType))return 'retail';
 if(p?.shopCategory==='spaza'||p?.shopCategory==='wholesale')return p.shopCategory;
 return 'other';
}
export function benefitsPictureFor(category){
 return benefitsPictures.find(p=>p.category===category)||benefitsPictures.at(-1);
}
export function reviewedBenefitsPicture(p,purpose){
 return purpose==='introduction'&&p?.permissions?.whatsapp?.granted===true&&!p.optedOut&&savedWhatsAppCheck(p.phone)?benefitsPictureFor(p.category):null;
}
export async function approvedBenefitsBlob(picture,revalidate,fetcher=fetch){
 if(!benefitsPictures.some(p=>p.href===picture?.href))throw Error('Unknown benefits picture.');
 await revalidate();
 const r=await fetcher(picture.href,{credentials:'same-origin',redirect:'error'});
 if(!r.ok||r.redirected||!/^image\/png(?:\s*;|$)/i.test(r.headers.get('content-type')||''))throw Error('Benefits picture unavailable.');
 const b=await r.blob();
 if(b.type!=='image/png'||b.size<=0||b.size>1048576)throw Error('Invalid benefits picture.');
 return b;
}
// Only approved same-origin public media and official destinations. No remote uploads or tracking.
export const acquisitionAssets=Object.freeze([
 {name:'App-first business introduction',description:'Share this link with an opted-in owner to show actual app screens, benefits and official downloads.',href:'/for-shop-owners.html',kind:'page'},
 {name:'Customer discovery preview',description:'Interactive example; the first two app screens are actual Android screenshots.',href:'/for-shop-owners.html#app',kind:'page'},
 {name:'Android download',description:'Official Google Play listing. Availability depends on device and region.',href:'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye',kind:'store'},
 {name:'iPhone download',description:'Official Apple App Store listing. Availability depends on device and region.',href:'https://apps.apple.com/za/app/id6827037733',kind:'store'},
 {name:'Actual Teyza home screen',description:'Existing actual Android app capture.',href:'/assets/app/home.webp',kind:'image'},
 {name:'Actual nearby businesses screen',description:'Existing actual Android app capture; do not represent example shops as newly registered.',href:'/assets/app/nearby-shops.webp',kind:'image'},
 {name:'Spaza owner website artwork',description:'Existing promotional artwork, not proof of a registered business.',href:'/assets/app/spaza-owner.webp',kind:'image'},
 ...benefitsPictures.map(p=>({name:p.name,description:'Approved category artwork. Share only with owners who agreed to receive marketing. Business photographs are illustrative.',href:p.href,kind:'image'})),
 {name:'Teyza brand wordmark',description:'Official website artwork.',href:'/assets/app/wordmark.svg',kind:'image'},
 {name:'Teyza app icon',description:'Official website app icon.',href:'/assets/app/icon.svg',kind:'image'},
 {name:'Seller membership and terms',description:'Optional selling features and applicable conditions.',href:'/seller-subscriptions.html',kind:'page'},
 {name:'Business help and support',description:'Official assistance channel.',href:'/support.html',kind:'page'}
]);
export const acquisitionVideoSlots=Object.freeze([
 {name:'Full narrated business explainer',description:'Original 5:34 narration. Publish only after transcript, synchronization and content review.',href:'/assets/app/teyza-business-explainer.mp4'},
 {name:'Short business introduction',description:'45–60 second outreach version; separate approved edit.',href:'/assets/app/teyza-business-intro.mp4'}
]);
export function isPublishedVideo(response){
 return response.ok&&!response.redirected&&/^video\/mp4(?:\s*;|$)/i.test(response.headers.get('content-type')||'')&&Number(response.headers.get('content-length'))>0;
}
function assetLink(label,href,download=false){
 const a=el('a',label,'button quiet');a.href=href;a.target='_blank';a.rel='noopener noreferrer';if(download)a.download='';return a;
}
function copyAsset(value,notice){return async()=>{try{await navigator.clipboard.writeText(value);notice('Copied approved material. No message sent.','success');}catch{notice('Clipboard unavailable. Open the asset or select and copy the draft manually.','info');}};}
// Public, recipient-independent preview. A Google category is only a
// suggestion; no recipient-specific sharing or draft permission is inferred.
function publicBenefitsPreview(picture,expanded=false){
 const details=el('details',undefined,'acq-public-benefits-preview');details.dataset.previewCategory=picture.category;details.open=expanded;
 const img=el('img');img.alt=picture.name+' — preview';img.width=1080;img.height=1350;img.decoding='async';img.loading='lazy';
 const status=el('p','Preview only. Confirm the saved business category and obtain owner permission before sharing.','footnote');
 img.addEventListener('error',()=>{img.hidden=true;status.textContent='Picture preview unavailable. Open the full-size approved artwork.';});
 // Assign the immutable public source synchronously; browser lazy loading
 // controls when the PNG bytes are needed, not a deferred toggle event.
 img.src=picture.href;
 details.append(el('summary','Preview: '+picture.name),img,status,assetLink('Open full-size approved artwork',picture.href));
 return details;
}
function renderBenefitsPicture(picture,revalidate,message){
 const section=el('section',undefined,'acq-benefits-picture');section.dataset.benefitsCategory=picture.category;
 section.append(el('h4',picture.name),el('p','Attach this picture manually after reviewing the recipient and message. No picture or message is sent automatically.','footnote'));
 const layout=el('div',undefined,'acq-benefits-layout'),img=el('img');
 img.alt=picture.name+' — Teyza benefits';img.width=1080;img.height=1350;img.loading='lazy';img.decoding='async';
 const actions=el('div',undefined,'acq-benefits-actions'),status=el('p','','footnote');status.setAttribute('role','status');
 const fallback='Use Download benefits picture, then attach the PNG in WhatsApp. No message sent.';
 let copying=false;
 const copy=button('Copy benefits picture',async()=>{
  if(copying||!section.isConnected)return;
  if(!window.isSecureContext||!navigator.clipboard?.write||typeof ClipboardItem!=='function'){status.textContent='Image clipboard is unavailable. '+fallback;return;}
  copying=true;copy.disabled=true;status.textContent='Checking permission and preparing picture…';
  try{
   // Start clipboard.write within the click gesture; resolve the PNG
   // asynchronously after the fresh server permission/revision check.
   const blob=approvedBenefitsBlob(picture,revalidate);
   blob.catch(()=>{});
   await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
   if(section.isConnected){status.textContent='Picture copied. Paste it into WhatsApp, or use the download if paste is unavailable. No message sent.';message('Benefits picture copied. No message sent.','success');}
  }catch(error){if(section.isConnected)status.textContent='Picture was not copied. '+fallback;}
  finally{copying=false;if(section.isConnected)copy.disabled=false;}
 });
 img.addEventListener('error',()=>{img.hidden=true;status.textContent='Picture preview unavailable. '+fallback;});
 img.src=picture.href;
 actions.append(copy,assetLink('Download benefits picture',picture.href,true),assetLink('Open full-size picture',picture.href),button('Copy business guide link',copyAsset('https://teyza.co.za/for-shop-owners.html',message)),status);
 layout.append(img,actions);section.append(layout);return section;
}
function renderAssets(message){
 const section=card('Marketing & onboarding asset library','Use approved assets consistently. Share only with owners who have agreed to the relevant contact. Original media and unpublished video files are not sent automatically.');
 section.id='acquisition-assets';
 const details=el('details');details.append(el('summary','Open approved marketing & onboarding assets'));
 const assets=el('div');
 for(const a of acquisitionAssets){
  const item=el('div',undefined,'field-area-row');item.append(el('strong',a.name),el('p',a.description,'footnote'));
  item.append(assetLink(a.kind==='image'?'View original artwork':'Open asset',a.href,a.kind==='image'));
  if(a.kind!=='image')item.append(button('Copy link',copyAsset(new URL(a.href,location.origin).href,message)));
  assets.append(item);
 }
 details.append(assets);
 const communications=card('Approved communication templates','Examples only. Personalised invitation and welcome drafts in a business record remain subject to the consent and matching owner-email checks.');
 for(const kind of ['invitation','welcome']){
  const draft=emailText(kind,{name:'[Business Name]',area:'[Township]',city:'[City]',category:'spaza'}),preview=el('details');
  preview.append(el('summary',kind==='invitation'?'Master business invitation – spaza example':'Registration welcome template'));
  const text=el('textarea');text.readOnly=true;text.rows=12;text.value='Subject: '+draft.subject+'\n\n'+draft.body;text.setAttribute('aria-label',kind+' master template');preview.append(text);
  communications.append(preview);
 }
 details.append(communications);
 const help=card('Business-owner quick answers','Registration and verification are free. Approved eligible profiles may appear in local discovery. Product-selling tools require eligibility and an active paid membership. Wholesale offers, delivery savings, orders and discounts depend on available partners and terms; never promise them. Owners retain control of their own account and verification.');
 const pitch=el('textarea');pitch.readOnly=true;pitch.rows=5;pitch.value='Teyza helps local businesses become easier to discover. Registration and verification are free. Eligible selling tools can help you showcase products and receive supported orders. Participating suppliers and partner offers may help with sourcing or delivery. Our team can help you get started in your own app account. Visit https://teyza.co.za/for-shop-owners.html.';pitch.setAttribute('aria-label','Approved business introduction');help.append(pitch,button('Copy business introduction',copyAsset(pitch.value,message)));details.append(help);
 const media=card('Explainer video assets','A video is available here only when the reviewed MP4 has actually been published at its designated official Teyza URL. The original WAV, transcript and editing source remain production files, not public marketing assets.');
 for(const slot of acquisitionVideoSlots){
  const row=el('div',undefined,'field-area-row'),state=el('p','Not published / not verified','footnote'),actions=el('div');
  row.append(el('strong',slot.name),el('p',slot.description,'footnote'),state,actions);
  const verify=button('Check published video',async()=>{
   verify.disabled=true;actions.replaceChildren();state.textContent='Checking official media…';
   try{
    const r=await fetch(slot.href,{method:'HEAD',cache:'no-store',credentials:'same-origin',redirect:'error'});
    if(!isPublishedVideo(r)){state.textContent='Not published / not verified';return;}
    state.textContent='MP4 available on Teyza';
    actions.append(assetLink('Watch video',slot.href),assetLink('Download video',slot.href,true),button('Copy video link',copyAsset(new URL(slot.href,location.origin).href,message)));
   }catch{state.textContent='Not published / not verified';}
   finally{verify.disabled=false;}
  });row.append(verify);media.append(row);
 }
 details.append(media);section.append(details);return section;
}


// Exact server snapshot protocol. Totals are unavailable until every cursor
// page succeeds; never sum only the currently loaded prospect rows.
export const NATIONAL_FUNNEL=Object.freeze([
 ['discovered','Saved discoveries',''],['contactable','Contact details available','contactable'],['readyToContact','Ready to contact today','ready_to_contact'],['contacted','Contact recorded / provider accepted','contacted'],['responded','Owner responded','responded'],['downloads','Owner-confirmed downloads','downloaded'],['registered','Linked registrations','registered'],['awaitingApproval','Submitted for approval review','pending_approval'],['approved','Approved businesses','approved'],['paidSellers','Verified paid sellers','paid_seller'],['activeAdvertisers','Verified active paid advertisers','active_advertiser'],['payingBusinesses','Unique paying businesses','paying'],
 ['staffConfirmedContact','Staff-confirmed contacts','contacted'],['providerAccepted','Provider accepted (not delivery)','contacted'],['activePaidCampaigns','Active paid campaigns','active_advertiser'],['sellingAccessNotPaid','Selling access, not paid',''],['advertisingInterest','Advertising interest',''],['sellingInterest','Selling interest','']
]);
export const NATIONAL_QUEUES=Object.freeze([
 ['new_contact','New contacts'],['ready_to_contact','Contact today — permission recorded'],['permission_needed','Contact permission needed'],['field_visit','No phone or email — field visits'],['awaiting_response','Awaiting owner response'],['registration_help','Download / registration assistance'],['pending_approval','Submitted for approval review'],['advertising_opportunity','Advertising opportunities'],['seller_opportunity','Seller subscription opportunities'],['follow_up_due','Follow-ups due today'],['geography_review','Geography needs review'],['history_review','Historical outreach needs review'],['message_review','Message / advertising reconciliation'],['blocked','Do not contact'],
 ['contactable','Contact details available'],['contacted','Contact recorded / provider accepted'],['responded','Owner responded'],['downloaded','Owner-confirmed downloads'],['registered','Linked registrations'],['approved','Approved businesses'],['paid_seller','Verified paid sellers'],['active_advertiser','Verified active paid advertisers'],['paying','Unique paying businesses'],['support_open','Open business assistance'],['advertising_interest','Owners interested in advertising'],['selling_interest','Owners interested in selling']
]);
const FILTER_KEYS=['province','category','queue','municipality','township','municipalityCode','localityId','search','assignedTo'];
const normalizedFilters=value=>Object.fromEntries(FILTER_KEYS.map(k=>[k,String(value?.[k]||'').trim()]));
export function emptyCommandReport(){return {asOf:null,scanned:0,counts:{funnel:Object.fromEntries(NATIONAL_FUNNEL.map(([k])=>[k,0])),queues:Object.fromEntries(NATIONAL_QUEUES.map(([k])=>[k,0]))},next:null,complete:false};}
export function mergeCommandPage(previous,page,filters,{after=null,includeRows=true}={}){
 const fail=()=>{throw Error('Incomplete or inconsistent national snapshot. Refresh before using totals.');};
 if(page?.schema!==2||!Number.isSafeInteger(page.asOf)||page.asOf<=0||previous.asOf!==null&&previous.asOf!==page.asOf||!Number.isInteger(page.scanned)||page.scanned<0||page.scanned>(includeRows?30:60)||!page.filters||
  FILTER_KEYS.some(k=>page.filters[k]!==normalizedFilters(filters)[k])||typeof page.complete!=='boolean'||page.complete!==(page.next===null)||
  page.next!==null&&(!/^[A-Za-z0-9_-]{1,128}$/.test(page.next)||page.next===after||page.scanned===0)||
  !Array.isArray(page.prospects)||page.prospects.length>page.scanned||!includeRows&&page.prospects.length!==0||
  new Set(page.prospects.map(p=>p.id)).size!==page.prospects.length)fail();
 const next=emptyCommandReport();next.asOf=page.asOf;next.scanned=previous.scanned+page.scanned;next.next=page.next;next.complete=page.complete;
 for(const group of ['funnel','queues']){
  const keys=Object.keys(previous.counts[group]);
  if(!page.counts?.[group]||Object.keys(page.counts[group]).length!==keys.length)fail();
  for(const key of keys){
   const value=page.counts[group][key];
   if(!Number.isSafeInteger(value)||value<0||key!=='activePaidCampaigns'&&value>page.scanned)fail();
   const total=previous.counts[group][key]+value;if(!Number.isSafeInteger(total))fail();next.counts[group][key]=total;
  }
 }
 const f=page.counts.funnel;if(f.discovered>page.scanned||f.payingBusinesses>f.approved||f.paidSellers>f.payingBusinesses||f.activeAdvertisers>f.payingBusinesses||f.activePaidCampaigns<f.activeAdvertisers||f.awaitingApproval>f.registered||f.approved>f.registered)fail();
 return next;
}

export function validateSummaryPage(page,filters,previous=null){
 const fail=()=>{throw Error('Incomplete or inconsistent reporting summary. Refresh the exact report.');};
 if(page?.summarySchema!==1||typeof page.summaryGeneration!=='string'||!/^[a-f0-9-]{36}$/.test(page.summaryGeneration)||!Number.isSafeInteger(page.asOf)||page.asOf<=0||!Number.isSafeInteger(page.scanned)||page.scanned<0||!page.filters||FILTER_KEYS.some(k=>page.filters[k]!==normalizedFilters(filters)[k])||!Array.isArray(page.prospects)||page.prospects.length>30||page.prospects.some(p=>p.snapshotOnly!==true||p.phone||p.email||typeof p.id!=='string')||new Set(page.prospects.map(p=>p.id)).size!==page.prospects.length||page.next!==null&&!/^[A-Za-z0-9_-]{1,128}$/.test(page.next))fail();
 for(const group of ['funnel','queues'])for(const key of Object.keys(emptyCommandReport().counts[group])){
  const n=page.counts?.[group]?.[key];if(!Number.isSafeInteger(n)||n<0||key!=='activePaidCampaigns'&&n>page.scanned)fail();
 }
 const f=page.counts.funnel;
 if(f.discovered!==page.scanned||f.payingBusinesses>f.approved||f.paidSellers>f.payingBusinesses||f.activeAdvertisers>f.payingBusinesses||f.activePaidCampaigns<f.activeAdvertisers||f.awaitingApproval>f.registered||f.approved>f.registered)fail();
 if(previous&&(previous.summaryGeneration!==page.summaryGeneration||previous.asOf!==page.asOf||JSON.stringify(previous.counts)!==JSON.stringify(page.counts)))fail();
 return page;
}
// A complete point-in-time report has overlapping seller/advertiser counts.
// The union is authoritative; do not add both categories as separate businesses.
export function commercialSnapshot(report){
 if(report?.complete!==true)return null;
 const f=report.counts?.funnel;
 const keys=['discovered','contacted','responded','downloads','registered','approved','paidSellers','activeAdvertisers','payingBusinesses','sellingAccessNotPaid','activePaidCampaigns'];
 if(!keys.every(k=>Number.isSafeInteger(f?.[k])&&f[k]>=0))return null;
 if(keys.some(k=>k!=='activePaidCampaigns'&&f[k]>f.discovered)||f.approved>f.registered||f.payingBusinesses>f.approved||f.paidSellers>f.payingBusinesses||f.activeAdvertisers>f.payingBusinesses||f.activePaidCampaigns<f.activeAdvertisers)return null;
 const both=f.paidSellers+f.activeAdvertisers-f.payingBusinesses;
 if(!Number.isSafeInteger(both)||both<0||both>Math.min(f.paidSellers,f.activeAdvertisers))return null;
 const pct=(n,d)=>d?Math.round(n/d*1000)/10:null;
 return {both,sellerOnly:f.paidSellers-both,advertisingOnly:f.activeAdvertisers-both,approvedNotPaying:f.approved-f.payingBusinesses,
  payingShare:pct(f.payingBusinesses,f.approved),approvalShare:pct(f.approved,f.registered),registrationShare:pct(f.registered,f.discovered),contactShare:pct(f.contacted,f.discovered)};
}
export function createAcquisitionAdmin({api:request,onError,message,openSupport,canOpenSupport=()=>true}){
 let active=false,serial=0,records=[],next=null,selected=null,detail=null,city='all',businessTypeFilter='all',query='',statusFilter='all',busy=false,registered=[],registeredNext=null,registeredLoaded=false,modal=null,communications={},lookupQuery='',lookupChannel='contactable',lookupReady=false,lookupSelection=null,focusMessage=null,liveDiscovery=null,discoveryEpoch=0,newArea='';
 let commandEpoch=0,commandPaint=null,commandFilters=normalizedFilters({queue:'new_contact'}),command=null;
 let discoveryScroll=0,discoveryBridge=null;
 const reportRequests=[];let summaryAfter=0,manualSender='',nbcScope=null,nbcTeam=null,nbcPilotAvailable=false,nbcReport=null,nbcWork=null,nbcThread=null,nbcWorkError='',waInbox=null,waThread=null,waLink=null,waIntroPreview=null,waError='',nbcDate=new Date(Date.now()+7200000).toISOString().slice(0,10);
 async function reportPage(data,valid){
  // Burst below the server's 60/minute limit, then pace only when needed.
  // Shared across refresh/filter/list requests, so quick filter changes cannot
  // each start an unlimited burst. Server rate limit remains authoritative.
  for(;;){const now=Date.now();while(reportRequests.length&&now-reportRequests[0]>=60000)reportRequests.shift();if(!valid())return null;if(reportRequests.length<45){reportRequests.push(now);return api('ops_acquisition_command_page',data);}await new Promise(resolve=>setTimeout(resolve,Math.max(50,60000-(now-reportRequests[0]))));}
 }
 const blankCommand=(status='idle')=>({status,report:emptyCommandReport(),summary:null,rows:[],listNext:null,seen:new Set(),error:'',listBusy:false});
 command=blankCommand();
 function resetCommand(status='idle',resetFilters=false){commandEpoch++;if(resetFilters)commandFilters=normalizedFilters({queue:'new_contact',...(nbcScope?{province:nbcScope.primary,assignedTo:nbcScope.uid}:{})});command=blankCommand(status);}
 const api=async(action,data)=>{const stamp=serial;const result=await request(action,data);if(active&&serial===stamp&&['ops_acquisition_registered_sync_contact','ops_acquisition_registered_referral','ops_acquisition_registered_attach','ops_acquisition_create','ops_acquisition_event','ops_acquisition_link','ops_acquisition_send','ops_acquisition_nbc_assign','ops_acquisition_nbc_wa_intro_consent','ops_acquisition_nbc_wa_intro_send'].includes(action)){summaryAfter=Date.now();resetCommand('stale');commandPaint?.();}return result;};
 function rememberDiscovery(){
  const dialog=liveDiscovery?.panel.closest('.acq-dialog[open]');
  if(dialog)discoveryScroll=dialog.scrollTop;
 }
 function stopDiscovery(){directDrafts.clear();discoveryEpoch++;discoveryScroll=0;discoveryBridge=null;if(liveDiscovery){liveDiscovery.clear();liveDiscovery=null;}}
 let registrationCode=null,invitesEnabled=false,listingOfferReady=false,directListingReady=false,directStatusSupported=false,simpleInvitations=false,manualVoucherReady=false,voucherQueueSupported=false,preferredVoucherId=null;
 const directDrafts=new Map();
 let appBusinesses=[],appBusinessNext=null,appBusinessError='',appBusinessLoaded=false,appBusinessSelected=null,appBusinessSearch='';
 let nbcDirectoryError='',nbcSelectedUid=null,nbcEditor='access',nbcSearch='',nbcProvince='all',nbcStatus='all';
 function clear(){registrationCode=null;invitesEnabled=false;listingOfferReady=false;directListingReady=false;directStatusSupported=false;simpleInvitations=false;manualVoucherReady=false;voucherQueueSupported=false;preferredVoucherId=null;directDrafts.clear();appBusinesses=[];appBusinessNext=null;appBusinessError='';appBusinessLoaded=false;appBusinessSelected=null;appBusinessSearch='';nbcDirectoryError='';nbcSelectedUid=null;nbcEditor='access';nbcSearch='';nbcProvince='all';nbcStatus='all';stopDiscovery();serial++;active=false;manualSender='';nbcScope=null;nbcTeam=null;nbcPilotAvailable=false;nbcReport=null;nbcWork=null;nbcThread=null;nbcWorkError='';waInbox=null;waThread=null;waLink=null;waIntroPreview=null;waError='';resetCommand('idle',true);commandPaint=null;records=[];next=null;selected=null;detail=null;query='';city='all';businessTypeFilter='all';statusFilter='all';busy=false;registered=[];registeredNext=null;registeredLoaded=false;modal=null;communications={};lookupQuery='';lookupChannel='contactable';lookupReady=false;lookupSelection=null;focusMessage=null;newArea='';}
 async function refresh(){registrationCode=null;invitesEnabled=false;listingOfferReady=false;directListingReady=false;directStatusSupported=false;simpleInvitations=false;manualVoucherReady=false;voucherQueueSupported=false;preferredVoucherId=null;directDrafts.clear();stopDiscovery();resetCommand('idle',true);commandPaint=null;focusMessage=null;active=true;const stamp=++serial;const r=await api('ops_acquisition_list');if(!active||stamp!==serial)return;if(r.schema!==1||!Array.isArray(r.prospects))throw Error('Deploy the matching Business Acquisition backend first.');records=r.prospects;next=r.next||null;communications=r.communications||{};nbcScope=r.scope||null;invitesEnabled=r.registrationInvitationsEnabled===true;listingOfferReady=r.listingOfferReady===true;directStatusSupported=r.directInvitationStatusSupported===true;directListingReady=directStatusSupported&&r.directListingInvitationsSupported===true&&r.directListingInvitationReady===true;simpleInvitations=r.directListingInvitationsSupported!==false||nbcScope?.reviewedProvinceOnly===true;manualVoucherReady=directListingReady&&r.directListingAcceptancePilot===true&&nbcScope?.reviewedProvinceOnly===true;voucherQueueSupported=r.directVoucherQueueSupported===true&&nbcScope?.reviewedProvinceOnly===true;nbcTeam=null;nbcDirectoryError='';nbcSelectedUid=null;nbcEditor='access';nbcPilotAvailable=false;nbcReport=null;nbcWork=null;nbcThread=null;nbcWorkError='';waInbox=null;waThread=null;waLink=null;waIntroPreview=null;waError='';resetCommand('idle',true);selected=null;detail=null;modal=null;
  if(nbcScope||canOpenSupport()){
   await Promise.all([
    loadNbcWork(stamp,false).catch(e=>{if(active&&serial===stamp)nbcWorkError=e.message||'Work queue could not load.';}),
    loadWaInbox(stamp).catch(e=>{if(active&&serial===stamp)waError=e.message||'WhatsApp inbox could not load.';}),
    ...(canOpenSupport()?[loadNbcTeam(stamp).catch(e=>{if(active&&serial===stamp)nbcDirectoryError=e.message||'Consultant directory could not load.';}),loadAppBusinesses(stamp).catch(e=>{if(active&&serial===stamp)appBusinessError=e.message||'Registered business directory unavailable.';})]:[])
   ]);
  }
 }
 async function loadAppBusinesses(stamp,more=false){
  const r=await api('ops_acquisition_registered_list',more&&appBusinessNext?{after:appBusinessNext}:{});
  if(!active||serial!==stamp)return;
  if(!Array.isArray(r.businesses))throw Error('Registered business directory response unavailable.');
  appBusinesses=more?[...new Map([...appBusinesses,...r.businesses].map(s=>[s.sellerUid,s])).values()]:r.businesses;appBusinessNext=r.next||null;appBusinessLoaded=true;appBusinessError='';
 }
 async function selectAppBusiness(uid,stamp){
  const r=await api('ops_acquisition_registered_detail',{sellerUid:uid});
  if(!active||serial!==stamp)return;
  if(r.business?.sellerUid!==uid)throw Error('Registered business response unavailable.');
  appBusinessSelected=r.business;modal='registeredBusiness';
 }
 async function openRegistered(root,uid){if(!active||!canOpenSupport())return;await perform(root,null,stamp=>selectAppBusiness(uid,stamp));}
 async function loadNbcTeam(stamp){
  if(!canOpenSupport())return;
  try{
   const r=await api('ops_acquisition_nbc_team',{});if(!active||serial!==stamp)return;
   if(!Array.isArray(r.consultants)||r.consultants.some(p=>!p||typeof p.uid!=='string'||!Array.isArray(p.provinces)))throw Error('Consultant directory response unavailable.');
   nbcTeam=r.consultants;nbcPilotAvailable=r.operationalAvailable===true;nbcDirectoryError='';
  }catch(e){if(active&&serial===stamp){nbcDirectoryError=e.message||'Consultant directory could not load.';throw e;}}
 }
 async function reloadAfterSave(stamp){
  try{await loadNbcTeam(stamp);return true;}catch(e){if(e.stale)throw e;message('Change submitted, but directory refresh failed. Close and refresh before retrying.','warning');return false;}
 }
 async function loadWaInbox(stamp){
  const r=await api('ops_acquisition_nbc_wa_list',{});
  if(!active||serial!==stamp)return;
  if(typeof r.enabled!=='boolean'||!Array.isArray(r.items)||!Array.isArray(r.handoffIds))throw Error('Deploy the matching WhatsApp inbox backend.');
  waInbox=r;waError='';
  if(waThread&&!r.items.some(v=>v.id===waThread.id))waThread=null;
 }
 async function readWaThread(id,stamp){
  const r=await api('ops_acquisition_nbc_wa_thread',{id});
  if(active&&serial===stamp)waThread=r;
 }
 async function loadNbcWork(stamp,more=false,filter=nbcWork?.filter||'triage'){
  const r=await api('ops_acquisition_nbc_work',{filter,...(more&&nbcWork?.next?{after:nbcWork.next}:{})});if(!active||serial!==stamp)return;
  if(typeof r.enabled!=='boolean'||!Array.isArray(r.items))throw Error('Deploy the matching NBC routing backend.');
  nbcWork={enabled:r.enabled,filter,items:more?[...nbcWork.items,...r.items.filter(v=>!nbcWork.items.some(old=>old.id===v.id))]:r.items,next:r.next||null};nbcWorkError='';
 }
 async function perform(root,b,fn){if(!active||busy||!root.isConnected)return;const stamp=serial;busy=true;if(b)b.disabled=true;
  try{await fn(stamp);if(active&&serial===stamp&&root.isConnected)render(root);}
  catch(e){if(active&&serial===stamp&&!e.stale){const error=root.querySelector('.acq-dialog[open] .acq-error');if(error){error.hidden=false;error.textContent=e.message||'Could not complete this action.';}onError(e);}}
  finally{if(serial===stamp){busy=false;if(b?.isConnected)b.disabled=false;}}
 }
 async function readDetail(id,stamp){if(registrationCode?.id!==id)registrationCode=null;const r=await api('ops_acquisition_detail',{id});if(active&&serial===stamp){selected=id;detail=r;modal='business';records=records.some(x=>x.id===id)?records.map(x=>x.id===id?r.prospect:x):[r.prospect,...records];}}

 async function scanCommand(filters=commandFilters,resume=false,exact=false){
  if(!active)return;
  if(!resume){resetCommand();commandFilters=normalizedFilters(nbcScope?{...filters,assignedTo:nbcScope.uid,province:filters.province||nbcScope.primary}:filters);}
  const stamp=++commandEpoch,session=serial,state=command,valid=()=>active&&serial===session&&commandEpoch===stamp&&command===state;
  state.status='loading';state.error='';commandPaint?.();
  try{
   do{
    const after=state.report.next,first=state.report.asOf===null;
    const page=await reportPage({filters:commandFilters,includeRows:first,...(first?(!exact?{preferSummary:true,summaryAfter}:{}):{after,asOf:state.report.asOf})},valid);
    if(!valid())return;
    if(first&&page?.summarySchema===1){const summary=validateSummaryPage(page,commandFilters);state.summary=summary;state.report={asOf:summary.asOf,scanned:summary.scanned,counts:summary.counts,next:null,complete:true};state.rows=summary.prospects;state.listNext=summary.next;state.status='complete';commandPaint?.();return;}
    if(page.next&&state.seen.has(page.next))throw Error('Repeated report cursor.');
    const merged=mergeCommandPage(state.report,page,commandFilters,{after,includeRows:first});
    if(first){state.rows=page.prospects;state.listNext=page.next;}
    if(page.next)state.seen.add(page.next);
    state.report=merged;
    if(merged.complete){state.status='complete';commandPaint?.();return;}
    commandPaint?.();
    if(!valid())return;
   }while(state.report.next);
  }catch(error){if(!valid())return;state.status='incomplete';state.error=error?.stale?'Session changed.':error.message||'Unable to finish report.';commandPaint?.();}
 }
 async function moreCommandRows(){
  const state=command,stamp=commandEpoch,session=serial,valid=()=>active&&serial===session&&command===state&&commandEpoch===stamp;
  if(!state.listNext||state.listBusy||state.status!=='complete')return;
  state.listBusy=true;state.error='';commandPaint?.();
  try{
   const after=state.listNext,page=await reportPage({filters:commandFilters,includeRows:true,after,asOf:state.report.asOf,...(state.summary?{preferSummary:true,summaryGeneration:state.summary.summaryGeneration,summaryAfter}:{})},valid);
   if(!valid())return;
   // Validate the same snapshot, but never add these already-counted pages.
   if(state.summary){validateSummaryPage(page,commandFilters,state.summary);if(page.next===after)throw Error('Repeated summary cursor.');}
   else mergeCommandPage({...emptyCommandReport(),asOf:state.report.asOf},page,commandFilters,{after,includeRows:true});
   if(page.prospects.some(p=>state.rows.some(old=>old.id===p.id)))throw Error('Duplicate prospect in snapshot page.');
   state.rows.push(...page.prospects);state.listNext=page.next;
  }catch(error){if(valid())state.error=error.message||'Could not load matching records.';}
  finally{if(valid()){state.listBusy=false;commandPaint?.();}}
 }
 function nationalPanel(contactActions,workPanel,closeWork){
  const panel=card('Business pipeline','Saved Teyza records · National filters · Verified progress');
  panel.classList.add('acq-national-report');
  const form=el('form',undefined,'ops-form acq-national-filters');
  function options(label,key,values){const s=choice(form,label,key,values.map(([v])=>v));values.forEach(([,t],i)=>s.options[i].textContent=t);s.value=commandFilters[key];return s;}
  options('Filter province','province',nbcScope?nbcScope.provinces.map(p=>[p,p]):[['','All provinces'],...provinces.map(p=>[p,p])]);
  const municipality=input(form,'Municipality name (exact)','municipality','text',false,100),township=input(form,'Township / area name (exact)','township','text',false,120);
  municipality.value=commandFilters.municipality;township.value=commandFilters.township;
  options('Filter business type','category',[['','All business types'],...['spaza','retail','food','salon','service','wholesale','manufacturer','other'].map(c=>[c,title(c)])]);
  const mc=input(form,'Official municipality code (optional)','municipalityCode','text',false,12),lc=input(form,'Official locality reference (optional)','localityId','text',false,30),search=input(form,'Search saved businesses','search','search',false,120);
  mc.value=commandFilters.municipalityCode;lc.value=commandFilters.localityId;search.value=commandFilters.search;
  const reviewer=input(form,'Assigned reviewer UID (exact)','assignedTo','text',false,128);reviewer.value=commandFilters.assignedTo;reviewer.placeholder='All reviewers';reviewer.pattern='[A-Za-z0-9_\\-]{1,128}';if(nbcScope)reviewer.readOnly=true;
  const advanced=el('details',undefined,'acq-secondary acq-advanced-filters');advanced.append(el('summary','Advanced geographic references'),mc.parentElement,lc.parentElement);form.append(advanced);
  const queue=options('Filter work queue','queue',[['','All matched prospects'],...NATIONAL_QUEUES]);
  submit(form,'Apply national filters',d=>scanCommand(d));panel.append(form);
  const progress=el('p','','footnote');progress.setAttribute('role','status');progress.dataset.nationalReportStatus='true';
  const controls=el('div',undefined,'acq-action-bar'),refreshButton=button('Refresh complete report',()=>scanCommand(commandFilters,false,true)),resumeButton=button('Continue incomplete report',()=>scanCommand(commandFilters,true));controls.append(refreshButton,resumeButton);
  const metrics=el('div',undefined,'field-admin-metrics acq-national-metrics'),queues=el('div',undefined,'acq-national-queues'),rows=el('div',undefined,'acq-national-rows'),more=button('Load more matching records',()=>moreCommandRows());
  const insights=el('details',undefined,'acq-secondary'),otherMetrics=el('div',undefined,'field-admin-metrics acq-national-metrics');
  const conversion=el('section',undefined,'acq-commercial-summary'),mix=el('div',undefined,'acq-commercial-grid'),rates=el('div',undefined,'acq-commercial-grid'),priorities=el('div',undefined,'acq-priority-queues');
  conversion.append(el('h3','Commercial conversion'),el('p','Current verified status of saved Teyza prospects. These are business counts, not monthly cash receipts or a historical cohort funnel.','footnote'),mix,rates,el('p','A business paying for both products is counted once in unique paying businesses. Complimentary access is not a verified payment.','footnote'));
  const daily=el('section',undefined,'acq-commercial-summary');daily.append(el('h3','Today’s priorities'),priorities);
  const scopeNote=el('p','','footnote');
  insights.append(el('summary','More conversion and revenue insights'),otherMetrics,el('p','Provider acceptance is not delivery. Downloads are owner-confirmed. Verified payments are distinct from complimentary selling access.','footnote'));
  panel.append(scopeNote,progress,controls,el('h3','Business conversion at a glance'),metrics,conversion,daily,insights,el('h3','Matching business records'),rows,more);
  workPanel.append(el('p','Choose a task to open matching records. Counts require a complete snapshot.','footnote'),queues);
  function chooseQueue(key){queue.value=key;closeWork();void scanCommand(Object.fromEntries(new FormData(form)));}
  function paint(){
   const state=command,complete=state.status==='complete',report=state.report;
   progress.textContent=complete?(state.summary?'Reconciled reporting summary · as of '+time(report.asOf)+' · '+report.scanned+' records. Open live records before acting.':(nbcScope?'Live portfolio report (may change during pagination) · ':'Complete snapshot · ')+time(report.asOf)+' · '+report.scanned+' records inspected across all pages.'):state.status==='loading'?'Calculating complete totals — '+report.scanned+' records inspected. Totals are not available yet.':state.status==='stale'?'Records changed. Refresh the complete report before using totals.':state.status==='incomplete'?'Report incomplete — no totals are available. '+state.error:'Complete national totals have not been loaded.';
   if(complete&&state.error)progress.textContent+=' · '+state.error;
   refreshButton.disabled=state.status==='loading'||state.listBusy;resumeButton.hidden=state.status!=='incomplete'||!report.next;resumeButton.disabled=state.status==='loading';
   metrics.replaceChildren();otherMetrics.replaceChildren();queues.replaceChildren();rows.replaceChildren();mix.replaceChildren();rates.replaceChildren();priorities.replaceChildren();
   const selectedScope=[commandFilters.province,commandFilters.municipality||commandFilters.municipalityCode,commandFilters.township||commandFilters.localityId,commandFilters.category&&title(commandFilters.category),commandFilters.assignedTo&&'Reviewer '+commandFilters.assignedTo,commandFilters.search&&'Search: '+commandFilters.search].filter(Boolean);
   scopeNote.textContent='Report scope: '+(selectedScope.join(' · ')||'All South Africa · all business types · all reviewers')+'. The selected work queue filters matching rows, not the scope totals.';
   const snapshot=complete?commercialSnapshot(report):null;
   function commercialTile(host,key,label,value,detail=''){
    const tile=el('div',undefined,'acq-commercial-tile');tile.dataset.commercial=key;tile.append(el('small',label),el('strong',value===null||value===undefined?'—':value));if(detail)tile.append(el('span',detail,'footnote'));host.append(tile);
   }
   commercialTile(mix,'sellerOnly','Seller subscription only',snapshot?.sellerOnly);
   commercialTile(mix,'advertisingOnly','Advertising only',snapshot?.advertisingOnly);
   commercialTile(mix,'both','Both paid products',snapshot?.both);
   commercialTile(mix,'approvedNotPaying','Approved, neither paid product',snapshot?.approvedNotPaying,'Includes complimentary access where applicable');
   const percent=v=>v===null||v===undefined?null:v.toFixed(1)+'%';
   commercialTile(rates,'payingShare','Paying / approved',percent(snapshot?.payingShare));
   commercialTile(rates,'approvalShare','Approved / registered',percent(snapshot?.approvalShare));
   commercialTile(rates,'registrationShare','Registered / saved',percent(snapshot?.registrationShare));
   commercialTile(rates,'contactShare','Contact recorded / saved',percent(snapshot?.contactShare));
   if(complete&&!snapshot)mix.append(el('p','Commercial breakdown unavailable: snapshot totals are inconsistent. Refresh the complete report.','footnote'));
   for(const key of ['ready_to_contact','awaiting_response','registration_help','pending_approval','seller_opportunity','advertising_opportunity','follow_up_due','field_visit']){
    const label=NATIONAL_QUEUES.find(q=>q[0]===key)[1],tile=button('',()=>chooseQueue(key));tile.className='button quiet acq-priority';tile.dataset.priorityQueue=key;tile.append(el('span',label),el('strong',complete?report.counts.queues[key]:'—'));tile.disabled=!complete;priorities.append(tile);
   }
   for(const [key,label,workQueue] of NATIONAL_FUNNEL){
    const tile=workQueue?button('',()=>chooseQueue(workQueue)):el('div');tile.className='field-stat';tile.dataset.metric=key;tile.append(el('small',label),el('strong',complete?report.counts.funnel[key]:'—'));if(workQueue)tile.disabled=!complete;(['discovered','readyToContact','contacted','responded','downloads','registered','awaitingApproval','approved','paidSellers','activeAdvertisers','payingBusinesses'].includes(key)?metrics:otherMetrics).append(tile);
   }
   for(const [key,label] of NATIONAL_QUEUES.slice(0,14)){
    const item=button(label+' · '+(complete?report.counts.queues[key]:'—'),()=>chooseQueue(key));item.dataset.queue=key;item.disabled=!complete;queues.append(item);
   }
   for(const p of state.rows){
    const row=el('article',undefined,'field-visit');row.dataset.prospectId=p.id;
    const evidence=p.seller?.activePaidAdvertising?'Verified paid advertising · '+p.seller.activePaidCampaigns+' active campaign(s)':p.seller?.unpaidCampaigns?'Unpaid / review campaign(s)':p.commercialInterest?'Interest: '+title(p.commercialInterest.kind):'No commercial interest recorded';
    row.classList.add('acq-pipeline-row');
    const identity=el('div',undefined,'acq-pipeline-identity');identity.append(el('strong',p.name),el('span',locationText(p),'footnote'),statusPill(p));
    const journey=el('div',undefined,'acq-pipeline-journey');journey.append(el('span',growthStep(p).label),el('small',acquisitionContactNote(p)||'Contact details recorded'),el('small','Registered: '+time(p.seller?.registeredAt)),el('small','Follow-up: '+time(p.nextFollowUpAt)),el('small','Assigned reviewer: '+(p.assignedTo||'Not recorded')));
    const commercial=el('div',undefined,'acq-pipeline-commercial');commercial.append(el('span',p.seller?.paidMembership?'Verified paid seller membership':p.seller?.sellingAccess?'Selling access — not verified paid':'No verified paid membership'),el('small',evidence));
    row.append(identity,journey,commercial,contactActions(p,true));
    rows.append(row);
   }
   if(!state.rows.length)rows.append(el('p',state.listNext?'No matches in this scan page. Load more matching records.':complete?'No matching businesses in this snapshot.':'Matching records will appear as the snapshot loads.','footnote'));
   more.hidden=!state.listNext;more.disabled=state.listBusy||!complete;more.textContent=state.listBusy?'Loading records…':'Load more matching records';
  }
  commandPaint=paint;paint();
  if(command.status==='idle')queueMicrotask(()=>{if(active&&panel.isConnected&&command.status==='idle')void scanCommand(commandFilters);});
  return panel;
 }
 function attachOfficialReference(form,provinceField,municipalityField,townField){
  const hidden=el('input');hidden.type='hidden';hidden.name='localityId';form.append(hidden);
  const section=el('div',undefined,'acq-full acq-official-locality'),result=el('div');result.setAttribute('role','status');let epoch=0;
  function reset(){epoch++;hidden.value='';result.replaceChildren(el('p','No official reference selected. Confirmed text is saved as provisional and remains in the geography review queue.','footnote'));}
  for(const field of [provinceField,municipalityField,townField])field.addEventListener('input',reset);
  const find=button('Find official locality reference',async()=>{
   const stamp=++epoch;hidden.value='';result.replaceChildren(el('p','Checking government locality reference…','footnote'));find.disabled=true;
   try{
    const reply=await api('ops_acquisition_localities',{province:provinceField.value,query:townField.value});
    if(stamp!==epoch||!active||!form.isConnected)return;
    result.replaceChildren(el('p','Government GIS reference · '+String(reply.vintage||'Source vintage not supplied')+'. Verify current municipal boundaries and independent business details.','footnote'));
    if(!Array.isArray(reply.localities))throw Error('Official locality response unavailable.');
    for(const item of reply.localities){
     if(item.province!==provinceField.value||typeof item.localityId!=='string')continue;
     result.append(button(item.township+' — '+item.municipality+' ('+item.localityId+')',()=>{
      hidden.value=item.localityId;municipalityField.value=item.municipality;townField.value=item.township;
      result.replaceChildren(el('strong',(item.referenceOnly?'Selected historical reference — provisional review required: ':'Selected official reference: ')+item.township+' · '+item.municipality+' · '+item.localityId),el('p',(item.geographySourceVintage||reply.vintage||'Check current boundaries.')+(item.referenceOnly?' · Existing official identifiers will not be replaced.':''),'footnote'));
     }));
    }
    if(!reply.localities.length||reply.more)result.append(el('p',reply.more?'More references may match. Enter a more specific name.':'No matching official reference. Save provisionally for geographic review.','footnote'));
   }catch(error){if(stamp===epoch&&active&&form.isConnected)result.replaceChildren(el('p',error.message||'Official reference unavailable. Save provisionally for review.','footnote'));}
   finally{if(form.isConnected)find.disabled=false;}
  });
  section.append(find,result);form.append(section);reset();return reset;
 }

 function render(root){
  if(!active)return;
  rememberDiscovery();root.querySelector('[data-acquisition]')?.remove();const workspace=el('div');workspace.dataset.acquisition='true';
  const dialog=el('dialog',undefined,'acq-dialog');dialog.setAttribute('aria-label','Business acquisition workspace');
  const modalContent=el('div',undefined,'acq-dialog-content'),bar=el('div',undefined,'acq-dialog-bar'),modalTitle=el('strong','Business acquisition');
  let voucherReturn=null;
  const close=button('Close',()=>{liveDiscovery?.closeContact?.();if(modal==='manualVoucher'&&voucherReturn){const target=voucherReturn;voucherReturn=null;open(target);return;}rememberDiscovery();modal=null;focusMessage=null;dialog.close();});bar.append(modalTitle,close);const err=el('p','', 'acq-error');err.setAttribute('role','alert');err.hidden=true;dialog.append(bar,err,modalContent);
  dialog.addEventListener('cancel',e=>{if(modal==='manualVoucher'&&voucherReturn){e.preventDefault();close.click();return;}liveDiscovery?.closeContact?.();rememberDiscovery();modal=null;focusMessage=null;});
  const panels={};let selectedListing=null;
  function open(name){rememberDiscovery();if(name==='manualVoucher'&&modal&&modal!=='manualVoucher')voucherReturn=modal;else if(name!=='manualVoucher')voucherReturn=null;if(name!=='discover')liveDiscovery?.closeContact?.();modal=name;if(name!=='business')focusMessage=null;mount();if(['sentWhatsapp','manualVoucher'].includes(name)){queueSelected=name==='sentWhatsapp'?preferredVoucherId:null;queueDraft=null;queueSearch='';queueSearchInput.value='';paintVoucherQueue();void loadVoucherQueue();}}
  function mount(){
   if(!modal||!panels[modal])return;
   if(modal==='discover'&&liveDiscovery)discoveryHost.replaceChildren(liveDiscovery.panel);
   modalContent.replaceChildren(panels[modal]);modalTitle.textContent=({lookup:simpleInvitations?'Find businesses & invite':'Find & Add Businesses',discover:simpleInvitations?'Find businesses & invite · live search':'Find & Add Businesses · live search',add:'Add Business',assets:'Marketing & onboarding',directory:'Registered businesses',work:"Today's work",business:'Business record',consultant:'Consultant management',priority:'Priority work',inbox:'NBC WhatsApp inbox',performance:'Daily performance',sentWhatsapp:'Sent WhatsApp',manualVoucher:'Prepare manual voucher',manualIntroduction:'Start manual introduction',registeredBusiness:'Registered business allocation'})[modal]||'Business acquisition';err.hidden=true;
   if(!dialog.open)dialog.showModal();
   if(modal==='discover'&&liveDiscovery){const top=discoveryScroll;dialog.scrollTop=top;requestAnimationFrame(()=>{if(modal==='discover'&&dialog.isConnected&&dialog.open)dialog.scrollTop=top;});}
   else dialog.scrollTop=0;
   if(modal==='business'&&focusMessage){const target=dialog.querySelector('[data-send-channel="'+focusMessage.channel+'"][data-send-kind="'+focusMessage.kind+'"]');if(target){for(let n=target;n;n=n.parentElement)if(n.tagName==='DETAILS')n.open=true;target.scrollIntoView({block:'nearest'});}}
  }

  const intro=card('Business Growth','Discover, connect, onboard and grow independent local businesses across South Africa.');
  intro.classList.add('acq-hero','acq-growth-hero');const actionBar=el('div',undefined,'acq-action-bar');
  const add=button(simpleInvitations?'Find businesses & invite':'+ Find & Add Businesses',()=>{if(liveDiscovery){open('discover');return;}lookupQuery='';lookupSelection=null;void openDiscovery(true);});add.classList.add('acq-add');
  const work=button("Today's work",()=>open('work'));work.classList.add('acq-work-button');
  actionBar.append(add,work,button('Saved contacts',()=>open('lookup')),button('Registered businesses',()=>canOpenSupport()?workspace.querySelector('[data-app-registered-directory]')?.scrollIntoView({block:'start'}):open('work')));if(voucherQueueSupported)actionBar.append(button('Sent WhatsApp',()=>open('sentWhatsapp')),button('Prepare manual voucher',()=>open('manualVoucher')));if(manualVoucherReady)actionBar.append(button('Start manual introduction',()=>open('manualIntroduction')));intro.append(actionBar);
  panels.work=card("Today's work",'National priorities · '+new Date().toLocaleDateString('en-ZA',{timeZone:'Africa/Johannesburg'}));
  if(canOpenSupport()){
   panels.priority=nbcWorkPanel(root);panels.inbox=whatsappInboxPanel(root);panels.performance=performancePanel(root);
   if(modal==='consultant')panels.consultant=consultantEditor(root);
   const nav=el('nav',undefined,'nbc-workspace-nav');nav.setAttribute('aria-label','Business acquisition management');
   nav.append(button('Consultant directory',()=>workspace.querySelector('[data-nbc-directory]')?.scrollIntoView({block:'start'})),button('Priority work',()=>open('priority')),button('WhatsApp inbox',()=>open('inbox')),button('Daily performance',()=>open('performance')));
   workspace.append(intro,nav,registeredDirectory(root),consultantPanel(root),nationalPanel(contactActions,panels.work,()=>{if(modal==='work')close.click();}));
  }else workspace.append(intro,nbcWorkPanel(root),whatsappInboxPanel(root),performancePanel(root),nationalPanel(contactActions,panels.work,()=>{if(modal==='work')close.click();}));
  function whatsappInboxPanel(root){
   const panel=card(canOpenSupport()?'National NBC WhatsApp inbox':'My WhatsApp inbox','Official Teyza number +27 79 826 1972 · private NBC inbox · approved introductions and plain-text service replies.');
   if(!nbcScope&&!canOpenSupport())return panel;
   const refresh=button('Refresh WhatsApp inbox',()=>perform(root,refresh,async stamp=>{
    const id=waThread?.id;waThread=null;await loadWaInbox(stamp);
    if(id&&waInbox?.items.some(v=>v.id===id))await readWaThread(id,stamp);
   }));panel.append(refresh);
   if(waError)panel.append(el('p',waError,'notice warning'));
   if(!waInbox?.enabled){panel.append(el('p','Central inbox disabled or not allocated to your account. Existing seller support continues separately.','footnote'));return panel;}
   panel.append(el('p',waInbox.introductionEnabled?'Central image introduction pilot enabled for allocated businesses.':'Central marketing introductions disabled; approved customer-initiated handoffs remain separate.','footnote'));
   if(canOpenSupport()&&waInbox.introductionBudget){const b=waInbox.introductionBudget,fmt=cents=>'R'+(cents/100).toFixed(2);panel.append(el('p','Introduction reservations · '+b.date+' · '+b.reservedCount+' / '+b.dailyLimit),el('p','Estimated reserved budget: '+fmt(b.reservedEstimatedCents)+' / '+fmt(b.dailyBudgetCents)+' · Remaining: '+fmt(b.remainingEstimatedCents),'footnote'),el('p','Reservations include cancelled or uncertain attempts and are not actual Meta billing.','footnote'));}
   panel.append(el('p',waInbox.items.length+' conversations · '+waInbox.items.filter(v=>v.status==='open').length+' open · '+waInbox.items.filter(v=>v.status==='waiting_for_owner').length+' waiting for owner','footnote'));
   for(const item of waInbox.items){
    const row=el('section',undefined,'field-area-row');
    row.append(el('strong',item.title),el('p',(item.province||'Province review')+' · '+title(item.status)+' · '+item.unread+' unresponded messages'),el('small',item.assignedTo?'Assigned NBC: '+item.assignedTo:'Requires allocation'));
    const view=button('Open WhatsApp conversation',()=>perform(root,view,stamp=>readWaThread(item.id,stamp)));row.append(view,button('Open business record',()=>openRecord({id:item.id})));panel.append(row);
   }
   if(!waInbox.items.length)panel.append(el('p','No customer-initiated conversations yet. Generate a personalised handoff link from an eligible business record.','footnote'));
   if(waThread){
    const t=waThread,chat=card(t.title,title(t.status)+' · '+t.province);
    chat.append(button('Close WhatsApp conversation',()=>{waThread=null;render(root);}),el('p',t.windowExpiresAt?'Customer service window ends: '+time(t.windowExpiresAt):'Waiting for the owner to respond. No service-reply window is open.','footnote'));
    for(const m of t.messages||[]){
     const bubble=el('section',undefined,'field-area-row');
     bubble.append(el('strong',m.direction==='inbound'?'Business owner':'Teyza'+(m.actorUid?' · '+m.actorUid:'')),el('p',m.body||''),el('small',time(m.at)+(m.direction==='outbound'?' · '+title(m.deliveryStatus||m.status||'queued'):'')));if(m.kind==='introduction'){const image=benefitsPictures.find(v=>v.href.split('/').at(-1)===m.artworkId);bubble.append(el('p','Once-off marketing image introduction · '+m.templateName+' · '+m.artworkId,'footnote'));if(image)bubble.append(publicBenefitsPreview(image));}chat.append(bubble);
    }
    if(t.canReply){
     const form=el('form',undefined,'ops-form');input(form,'Service reply — no links, passwords, OTP or payment information','message','textarea',true,1000);
     const requestId=crypto.randomUUID();
     submit(form,'Send WhatsApp reply',(d,b)=>perform(root,b,async stamp=>{
      if(!window.confirm('Send this reply through Teyza’s official WhatsApp number?'))return;
      const r=await api('ops_acquisition_nbc_wa_reply',{id:t.id,revision:t.revision,requestId,message:d.message,confirmed:true});
      await loadWaInbox(stamp);await readWaThread(t.id,stamp);message('WhatsApp reply status: '+title(r.status)+'. Refresh to see provider acceptance or delivery.','success');
     }));chat.append(form);
    }else chat.append(el('p',t.replyReviewRequired?'A previous send has an uncertain outcome. Ask full Admin to reconcile the provider status before further replies.':'Reply unavailable: service window closed, contact/assignment changed, opt-out recorded, or a reply is pending. Do not send another message outside the permitted window.','footnote'));
    panel.append(chat);
   }return panel;
  }
  function nbcWorkPanel(root){
   const panel=card(canOpenSupport()?'NBC response allocation':'My priority work','Current business responses, enquiries and support. Assignment does not give permission to send marketing or payment links.');
   if(!nbcScope&&!canOpenSupport()){panel.append(el('p','Ask Admin to allocate your province.'));return panel;}
   const reload=button('Refresh priority work',()=>perform(root,reload,async stamp=>{nbcThread=null;await loadNbcWork(stamp);}));
   panel.append(reload);
   if(canOpenSupport()){
    const all=button(nbcWork?.filter==='all'?'Show unallocated enquiries':'Show all open enquiries',()=>perform(root,all,async stamp=>{nbcThread=null;await loadNbcWork(stamp,false,nbcWork?.filter==='all'?'triage':'all');}));panel.append(all);
   }
   if(nbcWorkError)panel.append(el('p',nbcWorkError,'notice warning'));
   if(!nbcWork){panel.append(el('p','Work queue not loaded.','footnote'));return panel;}
   if(!nbcWork.enabled){panel.append(el('p','Automatic routing is disabled until production acceptance.','footnote'));return panel;}
   const rows=[...nbcWork.items].sort((a,b)=>a.priority-b.priority||(a.dueAt||a.createdAt)-(b.dueAt||b.createdAt));
   panel.append(el('p',rows.length+' active work items loaded'+(nbcWork.next?' · more available':''),'footnote'));
   for(const item of rows){
    const row=el('section',undefined,'field-area-row');
    row.append(el('strong',item.title||'Business'),el('p',item.reasons.join(' · ')+(item.waiting?' · Waiting for owner':'')),el('p',(item.province||'Province needs confirmation')+' · '+(item.assignedTo?'Assigned':'Unallocated')+(item.reason?' · '+item.reason:'')),el('small',item.dueAt?'Follow-up: '+time(item.dueAt):'Enquiry queued: '+time(item.createdAt)));
    if(item.prospectId&&item.assignedTo)row.append(button('Open business record',()=>openRecord({id:item.prospectId})));
    if(item.kind==='support'&&item.assignedTo){
     const thread=button('Open assigned support conversation',()=>perform(root,thread,async stamp=>{const r=await api('ops_acquisition_nbc_thread',{ticketId:item.sourceId});if(serial===stamp)nbcThread=r;}));row.append(thread);
    }
    if(canOpenSupport()){
     const allocation=el('form',undefined,'ops-form'),province=choice(allocation,'Confirmed province','province',['',...provinces]);province.options[0].textContent='Confirm province';province.value=item.province||'';province.required=true;
     const target=input(allocation,'NBC UID (optional — leave empty for automatic assignment)','consultantUid','text',false,128);
     input(allocation,'Reason / province confirmation','note','textarea',true,300);
     check(allocation,'Confirm this business province and assignment.','confirmed');
     submit(allocation,'Allocate / transfer enquiry',(d,b)=>perform(root,b,async stamp=>{
      await api('ops_acquisition_nbc_route',{id:item.id,sourceKey:item.sourceKey,province:province.value,consultantUid:target.value||null,note:d.note,confirmed:d.confirmed==='on'});nbcThread=null;await loadNbcWork(stamp);
     }));row.append(allocation);
    }
    if(item.kind!=='support'&&item.assignedTo){
     const reviewed=button('Mark reviewed',()=>perform(root,reviewed,async stamp=>{
      if(!window.confirm('Confirm the necessary assistance or follow-up has been recorded.'))return;
      await api('ops_acquisition_nbc_reviewed',{id:item.id,sourceKey:item.sourceKey,confirmed:true});await loadNbcWork(stamp);
     }));if(item.dueAt&&item.dueAt>Date.now())reviewed.disabled=true;row.append(reviewed);
    }panel.append(row);
   }
   if(!rows.length)panel.append(el('p',nbcWork.next?'No visible work on this page. Load more.':'No active enquiries in this queue.','footnote'));
   if(nbcWork.next){const more=button('Load more work',()=>perform(root,more,stamp=>loadNbcWork(stamp,true)));panel.append(more);}
   if(nbcThread){
    const t=nbcThread.ticket,thread=card('Assigned support — '+t.shopName,t.topic+' · '+t.status);
    thread.append(button('Close conversation',()=>{nbcThread=null;render(root);}));
    for(const m of nbcThread.messages||[])thread.append(el('p',(m.sender==='seller'?'Business owner':'Teyza')+' · '+time(m.createdAt)),el('p',m.text||''));
    const form=el('form',undefined,'ops-form');input(form,'Reply to the owner (no payment links, passwords or OTPs)','message','textarea',true,1000);
    const messageId=crypto.randomUUID();
    submit(form,'Send support reply',(d,b)=>perform(root,b,async stamp=>{
     if(!window.confirm('Send this support reply to the business owner?'))return;
     await api('ops_acquisition_nbc_reply',{ticketId:t.id,messageId,message:d.message});nbcThread=null;await loadNbcWork(stamp);message('Reply saved in the seller conversation.','success');
    }));thread.append(form);
    const resolve=el('form',undefined,'ops-form');input(resolve,'Resolution note','note','textarea',true,300);check(resolve,'Confirm the owner’s enquiry has been resolved.','confirmed');
    submit(resolve,'Resolve enquiry',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_nbc_resolve',{ticketId:t.id,revision:t.revision,note:d.note,confirmed:d.confirmed==='on'});nbcThread=null;await loadNbcWork(stamp);}));thread.append(resolve);panel.append(thread);
   }return panel;
  }
  function consultantStatus(p){
   if(p.operational===true&&p.active&&p.verified)return ['operational','Operational'];
   if(!p.active)return ['inactive','Inactive allocation / account'];
   if(!p.verified)return ['verification','Email verification pending'];
   if(!p.onboardingAccount)return ['legacy','Legacy access — review'];
   if(p.pilotApproved===true)return ['inactive','Approval recorded; access inactive'];
   return nbcPilotAvailable?['ready','Ready for approval']:['pending','Awaiting approval system'];
  }
  function consultantPanel(root){
   const panel=card('NBC management','National consultant directory · manage access, provinces and company WhatsApp in one place.');panel.dataset.nbcDirectory='true';
   const toolbar=el('div',undefined,'nbc-toolbar');
   const refreshTeam=button('Refresh consultants',()=>perform(root,refreshTeam,async stamp=>{try{await loadNbcTeam(stamp);}catch(e){if(e.stale)throw e;}}));
   toolbar.append(refreshTeam,button('Register a consultant',()=>document.querySelector('[data-admin-view="users"]')?.click()));panel.append(toolbar);
   if(nbcDirectoryError)panel.append(el('p','Directory refresh failed: '+nbcDirectoryError+(nbcTeam?' · Showing previously loaded data.':''),'notice warning'));
   if(!nbcTeam){panel.append(el('p',nbcDirectoryError?'Use Refresh consultants to try again.':'Consultant directory loading…','footnote'));return panel;}
   const rows=nbcTeam.slice().sort((a,b)=>String(a.displayName||a.uid).localeCompare(String(b.displayName||b.uid))),counts=el('div',undefined,'nbc-stats');
   for(const [label,num] of [['Consultants',rows.length],['Operational',rows.filter(p=>consultantStatus(p)[0]==='operational').length],['Ready for approval',rows.filter(p=>consultantStatus(p)[0]==='ready').length],['Needs attention',rows.filter(p=>!['operational','ready'].includes(consultantStatus(p)[0])).length]]){
    const stat=el('div',undefined,'nbc-stat');stat.append(el('small',label),el('strong',num));counts.append(stat);
   }panel.append(counts);
   if(!nbcPilotAvailable)panel.append(el('p','Permanent operational approval is not currently enabled. Registration and allocation are separate.','notice warning'));
   const filters=el('div',undefined,'nbc-filters'),search=input(filters,'Search consultants','consultantSearch','search',false,128);search.value=nbcSearch;search.placeholder='Name or UID';
   const province=choice(filters,'Consultant province','consultantProvince',['all',...provinces]);province.options[0].textContent='All provinces';province.value=nbcProvince;
   const status=choice(filters,'Consultant status','consultantStatus',['all','operational','ready','verification','inactive','legacy','pending']);
   for(const [i,t] of ['All statuses','Operational','Ready for approval','Email verification pending','Inactive','Legacy access','Awaiting approval system'].entries())status.options[i].textContent=t;status.value=nbcStatus;panel.append(filters);
   const count=el('p','', 'footnote');count.setAttribute('role','status');
   const wrap=el('div',undefined,'table-wrap nbc-table-wrap'),table=el('table',undefined,'nbc-table'),thead=el('thead'),tr=el('tr'),tbody=el('tbody');
   for(const name of ['Consultant','Province allocation','Operational status','Company WhatsApp','Actions']){const th=el('th',name);th.scope='col';tr.append(th);}thead.append(tr);table.append(thead,tbody);wrap.append(table);panel.append(count,wrap);
   function paint(){
    nbcSearch=search.value;nbcProvince=province.value;nbcStatus=status.value;
    const q=nbcSearch.trim().toLowerCase(),filtered=rows.filter(p=>[p.displayName,p.uid].join(' ').toLowerCase().includes(q)&&(nbcProvince==='all'||p.provinces.includes(nbcProvince))&&(nbcStatus==='all'||consultantStatus(p)[0]===nbcStatus));
    count.textContent=filtered.length+' of '+rows.length+' consultants · includes unapproved registrations';tbody.replaceChildren();
    for(const p of filtered){
     const tr=el('tr');tr.dataset.consultantUid=p.uid;
     const identity=el('td'),location=el('td'),access=el('td'),sender=el('td'),actions=el('td'),[tone,state]=consultantStatus(p);
     identity.append(el('strong',p.displayName||p.uid),el('small',p.verified?'Email verified':'Email not verified','nbc-secondary'));
     location.append(el('strong',p.provinces[0]||'Not allocated'));if(p.provinces.length>1)location.append(el('small','Also: '+p.provinces.slice(1).join(', '),'nbc-secondary'));
     const tag=el('span',state,'nbc-status');tag.dataset.tone=tone;access.append(tag);
     sender.append(el('span',p.manualSender||'Not allocated'),el('small',p.manualSender?(p.manualSenderEnabled?'Authorised for work':p.manualSenderActive?'Authorised; sending disabled':'Reserved / inactive'):'','nbc-secondary'));
     const manage=button('Manage consultant',()=>{nbcSelectedUid=p.uid;nbcEditor='access';modal='consultant';render(root);});manage.setAttribute('aria-label','Manage consultant '+(p.displayName||p.uid));manage.disabled=!!nbcDirectoryError;
     actions.append(manage);tr.append(identity,location,access,sender,actions);tbody.append(tr);
    }
    if(!filtered.length){const row=el('tr'),td=el('td',rows.length?'No consultants match these filters.':'No allocated consultants found. Register a consultant in Users & access.');td.colSpan=5;row.append(td);tbody.append(row);}
   }
   search.oninput=paint;province.onchange=paint;status.onchange=paint;paint();
   const advanced=el('details',undefined,'nbc-advanced');advanced.append(el('summary','Advanced: allocate an existing restricted account by UID'),el('p','Use only for a restricted account missing from the allocation directory. Existing NBC registrations normally appear automatically.','footnote'));
   const advance=button('Open UID allocation',()=>{nbcSelectedUid=null;nbcEditor='allocation';modal='consultant';render(root);});advance.disabled=!!nbcDirectoryError;advanced.append(advance);panel.append(advanced);return panel;
  }
  function consultantEditor(root){
   const p=nbcTeam?.find(v=>v.uid===nbcSelectedUid);
   const panel=card(p?(p.displayName||p.uid):'Allocate existing restricted account',p?'Manage this consultant only. All changes require explicit confirmation.':'Enter an existing restricted consultant UID and confirm province allocation.');panel.classList.add('nbc-editor');
   if(nbcDirectoryError||nbcSelectedUid&&!p){panel.append(el('p','Directory data unavailable or consultant missing. Close and refresh before taking further action.','notice warning'));return panel;}
   if(p){
    const [tone,state]=consultantStatus(p),badge=el('span',state,'nbc-status');badge.dataset.tone=tone;
    const summary=el('div',undefined,'nbc-editor-summary');summary.append(badge,el('p',p.provinces.join(' · ')+(p.verified?' · Email verified':' · Email verification pending')),el('small','Account UID: '+p.uid,'footnote'));panel.append(summary);
    const tabs=el('nav',undefined,'nbc-editor-tabs');tabs.setAttribute('aria-label','Consultant settings');
    for(const [key,label] of [['access','Operational access'],['allocation','Province allocation'],['sender','Company WhatsApp']]){
     const tab=button(label,()=>{nbcEditor=key;render(root);});tab.setAttribute('aria-pressed',String(nbcEditor===key));tabs.append(tab);
    }panel.append(tabs);
   }
   if(nbcEditor==='access'&&p){
    if(!p.onboardingAccount){panel.append(el('p','This legacy role requires independent review; permanent approval is available only for registered NBC accounts.','notice warning'));return panel;}
    const approved=p.pilotApproved===true,decision=el('form',undefined,'ops-form nbc-compact-form');
    panel.append(el('h4',approved?'Operational approval recorded':'Approve operational access'));
    const reason=input(decision,approved?'Reason to revoke operational access':'Operational approval reason','note','textarea',true,300);
    check(decision,approved?'Confirm revocation of operational access':'Confirm verified consultant and allocated provinces','confirmed');
    submit(decision,approved?'Revoke operational access':'Approve operational access',(d,b)=>perform(root,b,async stamp=>{
     await api('ops_acquisition_nbc_operational_approval',{consultantUid:p.uid,enabled:!approved,confirmed:d.confirmed==='on',note:reason.value});
     if(await reloadAfterSave(stamp)&&serial===stamp)message(approved?'Operational access revoked.':'Operational access approved. Consultant can refresh their workspace.','success');
    }));
    if(!approved&&(!nbcPilotAvailable||!p.active||!p.verified)){for(const field of decision.elements)field.disabled=true;decision.append(el('p','Approval requires permanent enablement, verified email and active provincial allocation.','notice warning'));}
    panel.append(decision);return panel;
   }
   if(nbcEditor==='allocation'||!p){
    const form=el('form',undefined,'ops-form nbc-compact-form');
    const uid=input(form,'Existing restricted consultant UID','consultantUid','text',true,128);if(p){uid.value=p.uid;uid.readOnly=true;uid.closest('label').hidden=true;}
    const province=choice(form,'Primary province','primary',['',...provinces]);province.options[0].textContent='Choose primary province';province.required=true;province.value=p?.provinces[0]||'';
    const extra=el('fieldset',undefined,'nbc-province-options');extra.append(el('legend','Additional provinces (optional)'));
    const boxes=provinces.map(name=>{const label=el('label'),box=el('input');box.type='checkbox';box.value=name;box.checked=p?.provinces.slice(1).includes(name)||false;label.append(box,el('span',name));extra.append(label);return box;});form.append(extra);
    function syncPrimary(){for(const box of boxes){box.disabled=box.value===province.value;if(box.disabled)box.checked=false;}}province.onchange=syncPrimary;syncPrimary();
    const activeCheck=check(form,'Activate allocation','active');activeCheck.required=false;activeCheck.checked=p?p.active:true;
    check(form,'Confirm allocation; changing provinces may remove access to existing businesses.','confirmed');
    submit(form,'Save consultant allocation',(d,b)=>perform(root,b,async stamp=>{
     await api('ops_acquisition_nbc_configure',{consultantUid:uid.value,provinces:[...new Set([province.value,...boxes.filter(c=>c.checked&&!c.disabled).map(c=>c.value)])],active:activeCheck.checked,confirmed:d.confirmed==='on'});
     if(await reloadAfterSave(stamp)&&serial===stamp){nbcSelectedUid=uid.value;message('Consultant allocation saved.','success');}
    }));panel.append(form);return panel;
   }
   if(nbcEditor==='sender'){
    panel.append(el('p','Use verified company-controlled numbers only. The official Meta number is reserved. Linked devices share conversation history. Sending remains separately controlled.','footnote'));
    const form=el('form',undefined,'ops-form nbc-compact-form'),phone=input(form,'Authorised company WhatsApp number','sender','tel',true,40);
    phone.value=p.manualSender||'';phone.readOnly=!!p.manualSender;input(form,'Company account ownership verification','note','textarea',true,300);
    const activeSender=check(form,'Authorise this consultant’s company sender','active');activeSender.required=false;activeSender.checked=p.manualSenderActive===true;
    if(!p.active||!p.verified||p.onboardingAccount&&!p.operational){activeSender.checked=false;activeSender.disabled=true;form.append(el('p','Reserve the number now. Authorisation requires an active verified consultant and operational approval.','notice warning'));}
    const shared=check(form,'Allow controlled sharing of this company number on authorised linked devices.','shareConfirmed');shared.required=false;shared.checked=p.manualSenderShared===true;
    check(form,'I verified company ownership, linked-device access and the consultant allocation.','confirmed');
    submit(form,'Save authorised WhatsApp sender',(d,b)=>perform(root,b,async stamp=>{
     const saved=await api('ops_acquisition_nbc_sender',{consultantUid:p.uid,sender:d.sender,note:d.note,active:activeSender.checked,shareConfirmed:d.shareConfirmed==='on',confirmed:d.confirmed==='on'});
     if(await reloadAfterSave(stamp)&&serial===stamp)message(saved.pilotEnabled?'Company sender allocation saved.':'Company sender allocation saved; sending remains disabled until authorised.','success');
    }));panel.append(form);
   }return panel;
  }
  function performancePanel(root){
   const panel=card(canOpenSupport()?'NBC daily performance':'My daily performance','SAST reporting dates · recorded ledger activity. Staff-confirmed sends and provider acceptance are not independent delivery receipts.');
   if(nbcScope)panel.append(el('p','Allocated provinces: '+nbcScope.provinces.join(', ')),el('p',nbcScope.manualSender?'Company WhatsApp: '+nbcScope.manualSender+(nbcScope.manualSenderEnabled?' · Authorised for work':' · Sending disabled'):'No authorised company WhatsApp number. Ask full Admin to allocate one.','footnote'));
   const dateForm=el('form',undefined,'ops-form'),date=input(dateForm,'Activity date','date','date');date.value=nbcDate;
   submit(dateForm,'Load daily activity',(d,b)=>perform(root,b,async stamp=>{
    nbcReport=null;const result={date:d.date,byActor:Object.create(null),communicationRegister:[],complete:false};nbcDate=d.date;let after=null;
    for(let i=0;i<30;i++){
     const page=await api('ops_acquisition_nbc_day',{date:d.date,includeRegister:true,...(after?{after}:{})});if(serial!==stamp)return;
     if(page.date!==d.date||page.next&&page.next===after)throw Error('Invalid activity page.');
     for(const [actor,values] of Object.entries(page.byActor||{})){
      result.byActor[actor]??=Object.create(null);
      for(const [key,count] of Object.entries(values))result.byActor[actor][key]=(result.byActor[actor][key]||0)+count;
     }
     if(Array.isArray(page.communicationRegister))result.communicationRegister.push(...page.communicationRegister);
     after=page.next;if(!after){result.complete=true;break;}
    }nbcReport=result;
   }));panel.append(dateForm);
   if(nbcReport){
    if(!nbcReport.complete)panel.append(el('p','Incomplete report — totals withheld.','footnote'));
    else{
     const ids=[...new Set([...Object.keys(nbcReport.byActor),...(nbcTeam||[]).map(p=>p.uid),...(nbcScope?[nbcScope.uid]:[])])];
     panel.append(el('p','Recorded daily activity · '+nbcReport.date+' · live paginated ledger','footnote'));
     for(const id of ids){
      const v=nbcReport.byActor[id]||{},wa=(v.whatsappStaff||0)+(v.whatsappAccepted||0),em=(v.emailStaff||0)+(v.emailAccepted||0),person=nbcTeam?.find(p=>p.uid===id),row=el('div',undefined,'field-area-row');
      row.append(el('strong',person?.displayName||id),el('p','WhatsApp '+wa+' · target 120 ('+(v.whatsappStaff||0)+' staff confirmed; '+(v.whatsappAccepted||0)+' provider accepted)'),el('p','First listing introductions: WhatsApp '+(v.listingIntroductionsWhatsapp||0)+' · Email '+(v.listingIntroductionsEmail||0)),el('p','Voucher follow-ups sent: WhatsApp '+(v.listingVoucherWhatsapp||0)+' · Email '+(v.listingVoucherEmail||0)+' · Positive owner replies '+(v.listingPositiveReplies||0)),el('p','Other / historical image outreach: '+((v.whatsappIntroductions||0)+(v.whatsappCentralIntroductions||0))+' · Not retrospectively classified. All sends above are subsets of channel totals.','footnote'),el('p','Emails '+em+' · target 5 ('+(v.emailStaff||0)+' staff confirmed; '+(v.emailAccepted||0)+' provider accepted)'),el('p','Businesses added '+(v.businessesAdded||0)+' · Owner-confirmed registrations referred '+(v.registrationsReferred||0)),el('p','Listing invitations issued '+(v.listingInvitesIssued||0)+' · Listing claim signups '+(v.listingClaimSignups||0)+' · Signup WhatsApp opt-ins '+(v.listingSignupWhatsAppOptIns||0)),el('p','Enquiries allocated '+(v.enquiriesAllocated||0)+' · Meta prospect messages received '+(v.whatsappInbound||0)+' · Responses recorded '+(v.responsesRecorded||0)+' · Downloads '+(v.downloadsConfirmed||0)+' · Linked registrations '+(v.registrationsLinked||0)),el('p','Manual WhatsApp responses '+(v.manualResponses||0)+' · Central assistance opt-ins '+(v.centralHandoffOptIns||0),'footnote'),el('p','Help requested '+(v.helpRequested||0)+' · Replies '+(v.helpReplied||0)+' · Resolved '+(v.helpResolved||0)),el('p','Advertising interest '+(v.advertisingInterest||0)+' · Selling interest '+(v.sellingInterest||0)));
      panel.append(row);
     }
     if(!ids.length)panel.append(el('p','No recorded activity for this date.'));
     const register=el('section',undefined,'field-area-row');register.append(el('h4','NBC Communication Register'),el('p','Staff-confirmed sends, manual responses and opt-ins are distinct from Meta acceptance and inbound messages. Open a business to inspect its actual recorded evidence.','footnote'));
     const filter=choice(register,'Filter communication register','actor',['all',...ids]);filter.options[0].textContent='All consultants';for(const option of filter.options)if(option.value!=='all')option.textContent=nbcTeam?.find(n=>n.uid===option.value)?.displayName||option.value;
     const list=el('div'),labels={listingInvitesIssued:'Listing voucher issued',listingClaimSignups:'Seller signed up / claimed listing',listingPositiveReplies:'Positive owner reply (staff confirmed)',emailStaff:'Staff-confirmed email send — other / historical',whatsappStaff:'Staff-confirmed WhatsApp send — other / historical',manualResponses:'Staff-recorded owner response',centralHandoffOptIns:'Official-number assistance opt-in',whatsappAccepted:'Meta provider accepted',whatsappInbound:'Meta message received'};const labelFor=v=>v.communicationPurpose==='listing_introduction'?'First introduction sent · '+title(v.communicationChannel):v.communicationPurpose==='listing_voucher_followup'?'Voucher follow-up sent · '+title(v.communicationChannel):labels[v.metric]||v.metric;let limit=30;
     const rows=(nbcReport.communicationRegister||[]).slice().sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
     const geoOptions=field=>['all',...new Set(rows.map(v=>v.listingReport?.[field]).filter(Boolean))];
     const provinceFilter=choice(register,'Province','province',geoOptions('province')),areaFilter=choice(register,'Township / area','area',geoOptions('area')),categoryFilter=choice(register,'Business category','category',geoOptions('category'));
     for(const [select,label] of [[provinceFilter,'All provinces'],[areaFilter,'All areas'],[categoryFilter,'All categories']])select.options[0].textContent=label;
     function paintRegister(){
      list.replaceChildren();
      const visible=rows.filter(v=>(filter.value==='all'||v.actorUid===filter.value)&&[[provinceFilter,'province'],[areaFilter,'area'],[categoryFilter,'category']].every(([s,k])=>s.value==='all'||v.listingReport?.[k]===s.value));
      const groups=new Map();
      for(const v of visible){const d=v.listingReport;if(!d||!['listingInvitesIssued','whatsappStaff','emailStaff','listingClaimSignups','listingPositiveReplies'].includes(v.metric))continue;const key=JSON.stringify([d.province||'Unspecified',d.area||'Unspecified',d.category||'Unspecified']);const g=groups.get(key)||{issued:0,introWa:0,introEmail:0,voucherWa:0,voucherEmail:0,other:0,replies:0,signup:0};const k=v.metric==='listingInvitesIssued'?'issued':v.metric==='listingClaimSignups'?'signup':v.metric==='listingPositiveReplies'?'replies':v.communicationPurpose==='listing_introduction'?(v.metric==='whatsappStaff'?'introWa':'introEmail'):v.communicationPurpose==='listing_voucher_followup'?(v.metric==='whatsappStaff'?'voucherWa':'voucherEmail'):'other';g[k]++;groups.set(key,g);}
      if(groups.size){const summary=el('section',undefined,'field-area-row');summary.append(el('h4','Activity by province, township and category'),el('p','Outreach uses consultant-confirmed area/type; signup uses the owner’s registered location/type. Daily activity is not a cohort conversion rate.','footnote'));for(const [key,g] of groups){const [prov,area,category]=JSON.parse(key);summary.append(el('p',[prov,area,title(category)].join(' · ')+' — First introductions: WA '+g.introWa+' / Email '+g.introEmail+' · Positive replies '+g.replies+' · Vouchers issued '+g.issued+' · Follow-ups: WA '+g.voucherWa+' / Email '+g.voucherEmail+' · Other sends '+g.other+' · Signups '+g.signup));}list.append(summary);}
      for(const v of visible.slice(0,limit)){const row=el('div',undefined,'field-area-row'),d=v.listingReport;row.append(el('strong',labelFor(v)),el('p',(d?.consultantName||nbcTeam?.find(n=>n.uid===v.actorUid)?.displayName||v.actorUid)+' · '+time(v.at)+(v.timestampBasis==='confirmation_time'?' · confirmation time':''),'footnote'));if(d){row.append(el('p',d.businessName||'Business'),el('small',[d.province,d.area,title(d.category),d.areaSource==='registered_location'?'Registered location':'Consultant-confirmed area'].filter(Boolean).join(' · ')));}else{row.append(el('small','Business reference: '+v.prospectId));if(!v.prospectId.startsWith('invite_')){const openRecord=button('Open communication record',()=>perform(root,openRecord,stamp=>readDetail(v.prospectId,stamp)));row.append(openRecord);}}list.append(row);}
      if(!visible.length)list.append(el('p','No communication records for this selection.','footnote'));
      if(visible.length>limit)list.append(button('Show more communication records',()=>{limit+=30;paintRegister();}));
     }
     for(const s of [filter,provinceFilter,areaFilter,categoryFilter])s.onchange=()=>{limit=30;paintRegister();};register.append(list);paintRegister();panel.append(register);
    }
   }return panel;
  }
  panels.assets=renderAssets(message);panels.assets.prepend(button('Back to business record',()=>open('business')));
  const areaDirectory=card('Businesses already on Teyza','View approved, verified mapped Teyza businesses in the selected neighbourhood. Google-only businesses remain in the coverage map’s current local search; no bulk extraction or contact list is retained.');
  const areaSearch=el('input');areaSearch.type='search';areaSearch.placeholder='City, township or business name';areaSearch.setAttribute('aria-label','Search mapped Teyza businesses');
  const areaRows=el('div'),loaded=el('p',registeredLoaded?'Loaded mapped businesses: '+registered.length+(registeredNext?' (more pages available)':''):'Load the existing Teyza map records to check coverage.','footnote');
  function showMapped(){const q=areaSearch.value.trim().toLowerCase();areaRows.replaceChildren();const found=registered.filter(s=>[s.name,s.area,s.city,s.category].join(' ').toLowerCase().includes(q));
   for(const s of found){const line=el('div',undefined,'field-area-row');line.append(el('strong',s.name),el('span',[s.city,s.area,title(s.category),'Verified mapped business'].filter(Boolean).join(' · ')));areaRows.append(line);}
   if(registeredLoaded&&!found.length)areaRows.append(el('p','No matching mapped businesses in loaded pages.','footnote'));
  }
  const loadMap=button(registeredLoaded?'Refresh mapped businesses':'Load mapped Teyza businesses',()=>perform(root,null,async stamp=>{const r=await api('ops_map_shops',{});if(serial!==stamp)return;registered=r.shops||[];registeredNext=r.next||null;registeredLoaded=true;}));
  areaSearch.oninput=showMapped;areaDirectory.append(loaded,areaSearch,loadMap,areaRows);showMapped();
  if(registeredNext)areaDirectory.append(button('Load more mapped businesses',()=>perform(root,null,async stamp=>{const r=await api('ops_map_shops',{after:registeredNext});if(serial!==stamp)return;registered=[...new Map([...registered,...(r.shops||[])].map(s=>[s.sellerUid,s])).values()];registeredNext=r.next||null;})));

  function consultantName(uid){return uid?(nbcTeam?.find(n=>n.uid===uid)?.displayName||uid):'Not recorded';}
  function registeredDirectory(root){
   const panel=card('App registered businesses','Live seller accounts · no separate registration, contact re-entry or inferred marketing permission.');
   panel.dataset.appRegisteredDirectory='true';
   const actions=el('div',undefined,'nbc-toolbar'),refresh=button('Refresh registered businesses',()=>perform(root,refresh,async stamp=>{try{await loadAppBusinesses(stamp);}catch(e){appBusinessError=e.message||'Directory unavailable.';}}));
   actions.append(refresh);panel.append(actions);
   if(appBusinessError)panel.append(el('p',appBusinessError+' · Refresh before allocating.','notice warning'));
   if(!appBusinessLoaded){panel.append(el('p',appBusinessError?'Directory could not load.':'Loading registered businesses…','footnote'));return panel;}
   const search=input(panel,'Search loaded registered businesses','registeredSearch','search',false,128);search.value=appBusinessSearch;
   const status=el('p','', 'footnote'),wrap=el('div',undefined,'table-wrap nbc-table-wrap'),table=el('table',undefined,'nbc-table'),head=el('thead'),body=el('tbody'),tr=el('tr');
   for(const h of ['Business / contact','Location','Registration / allocation','Introduced by','Action'])tr.append(el('th',h));head.append(tr);table.append(head,body);wrap.append(table);panel.append(status,wrap);
   function paint(){
    appBusinessSearch=search.value;const q=search.value.trim().toLowerCase(),rows=appBusinesses.filter(b=>[b.name,b.phone,b.email,b.province,b.city,b.area,b.sellerUid].join(' ').toLowerCase().includes(q));
    status.textContent=rows.length+' matching · '+appBusinesses.length+' registered records loaded'+(appBusinessNext?' · More pages available.':' · End of directory.');body.replaceChildren();
    for(const b of rows){
     const r=el('tr'),name=el('td'),location=el('td'),state=el('td'),intro=el('td'),action=el('td');
     name.append(el('strong',b.name),el('small',[b.phone,b.email].filter(Boolean).join(' · ')||'Contact details unavailable','nbc-secondary'));
     location.append(el('strong',[b.city,b.area].filter(Boolean).join(' · ')||'Location review required'),el('small',b.province||'Province not confirmed','nbc-secondary'));
     state.append(el('strong',title(b.approvalStatus)),el('small',b.linkStatus==='linked'?'Assigned: '+consultantName(b.assignedTo)+(b.locationReviewRequired?' · Location needs review':''):b.linkStatus==='unlinked'?'Awaiting allocation':'Link conflict — Admin review','nbc-secondary'));
     const offer=b.claimedReferral?.listingOffer;if(offer?.campaign==='teyza-listing-12m-v1')state.append(el('small',offer.status==='approved'?'Listing offer approved · '+(offer.endsAt<=Date.now()?'Term ended ':'Until ')+time(offer.endsAt):'Listing claim · Pending verification','nbc-secondary'));
     const at=b.attribution||{};intro.append(el('strong',at.referral?consultantName(at.referral.consultantUid):b.claimedReferral?consultantName(b.claimedReferral.consultantUid)+' · Code awaiting review':'Referral not confirmed'),el('small',(at.invitations||[]).map(v=>consultantName(v.actorUid)+' · '+v.channel+' ('+title(v.evidence)+')').join('; ')||'No recorded invitation','nbc-secondary'));
     const openRow=button(b.linkStatus==='linked'?'View allocation':'Allocate to NBC',()=>perform(root,openRow,stamp=>selectAppBusiness(b.sellerUid,stamp)));openRow.disabled=!!appBusinessError;action.append(openRow);r.append(name,location,state,intro,action);body.append(r);
    }
    if(!rows.length){const r=el('tr'),td=el('td','No matching loaded registered businesses.');td.colSpan=5;r.append(td);body.append(r);}
   }
   search.oninput=paint;paint();
   if(appBusinessNext)panel.append(button('Load more registered businesses',()=>perform(root,null,stamp=>loadAppBusinesses(stamp,true))));
   const pending=el('details',undefined,'nbc-advanced');pending.append(el('summary','NBC-added businesses awaiting review'),el('p','The authenticated creator is retained even when allocation changes. Review source and province before assigning.','footnote'));
   for(const p of records.filter(p=>p.attribution?.addedByNbcUid&&!p.assignedTo)){
    const row=el('div',undefined,'field-area-row');row.append(el('strong',p.name),el('p','Added by '+consultantName(p.attribution.addedByNbcUid)+' · '+(p.province||'Province review required'),'footnote'),button('Review NBC submission',()=>perform(root,null,stamp=>readDetail(p.id,stamp))));pending.append(row);
   }
   if(!records.some(p=>p.attribution?.addedByNbcUid&&!p.assignedTo))pending.append(el('p','No pending submissions in loaded prospect pages.','footnote'));
   if(next)pending.append(button('Load more saved prospects',()=>perform(root,null,async stamp=>{const r=await api('ops_acquisition_list',{after:next});if(serial!==stamp)return;records=[...new Map([...records,...r.prospects].map(p=>[p.id,p])).values()];next=r.next||null;communications=r.communications||communications;})));
   panel.append(pending);return panel;
  }
  function referralFields(form,attribution){
   const candidates=[...new Set((attribution?.invitations||[]).map(v=>v.actorUid))].filter(uid=>nbcTeam?.some(n=>n.uid===uid&&n.onboardingAccount));
   if(attribution?.referral){form.append(el('p','Owner-confirmed referral: '+consultantName(attribution.referral.consultantUid),'footnote'));return false;}
   if(!candidates.length)return false;
   const group=el('details',undefined,'nbc-advanced');group.append(el('summary','Confirm original NBC referral (optional)'),el('p','Original inviter and current support consultant are separate. Confirm the invitation with the owner. Recorded sends do not by themselves prove referral.','footnote'));
   const who=choice(group,'Recorded invitation actor','referrerUid',['',...candidates]);who.options[0].textContent='Choose recorded inviter';for(const o of who.options)if(o.value)o.textContent=consultantName(o.value);
   const evidence=input(group,'Owner-confirmed referral evidence','referralNote','textarea',false,300),confirmed=check(group,'The owner confirmed this consultant invited this registration.','referralConfirmed');
   confirmed.required=false;const sync=()=>{who.disabled=!confirmed.checked;evidence.disabled=!confirmed.checked;who.required=confirmed.checked;evidence.required=confirmed.checked;};confirmed.onchange=sync;sync();form.append(group);return true;
  }
  function registeredEditor(root){
   const b=appBusinessSelected,panel=card(b?.name||'Registered business','Use the authoritative app account; no new registration or message.');
   if(!b)return panel;
   panel.append(el('p',[b.phone,b.email].filter(Boolean).join(' · ')||'No recorded contact information'),el('p',b.address||'No recorded address'),el('p',[b.province,b.city,b.area].filter(Boolean).join(' · '),'footnote'));
   if(b.claimedReferral){const claim=b.claimedReferral;panel.append(el('p','Owner entered an NBC registration code: '+(claim.consultantName||consultantName(claim.consultantUid))+' · '+time(claim.confirmedAt),'notice success'),el('p','Seller signed up: '+time(claim.signupAt)+' · Invitation issued: '+time(claim.issuedAt),'footnote'));if(claim.whatsappSend)panel.append(el('p','WhatsApp sent by '+(claim.whatsappSend.sentByName||consultantName(claim.consultantUid))+' · '+time(claim.whatsappSend.sentAt),'footnote'));if(claim.signupReporting)panel.append(el('p','Registered area: '+[claim.signupReporting.province,claim.signupReporting.area,title(claim.signupReporting.category)].filter(Boolean).join(' · '),'footnote'));}
   if(b.referralReviewRequired){panel.append(el('p','Registration code identity requires Admin review. No automatic credit or allocation.','notice warning'));return panel;}
   if(b.linkStatus==='linked'){
    if(b.locationReviewRequired)panel.append(el('p','The registered location differs from the acquisition record. Review the existing business address before further allocation.','notice warning'));
    panel.append(el('p','Current consultant: '+consultantName(b.assignedTo)),button('Open existing business record',()=>perform(root,null,stamp=>readDetail(b.prospectId,stamp))));
    if(b.contactSyncConflicts?.length)panel.append(el('p','Registered contact differs from the acquisition destination ('+b.contactSyncConflicts.join(', ')+'). Review previous permission and message history before replacing it.','notice warning'));
    else if(b.contactSyncMissing?.length&&!b.locationReviewRequired){
     const sync=el('form',undefined,'ops-form nbc-compact-form');sync.append(el('p','Missing acquisition contact: '+b.contactSyncMissing.join(', ')+'. Use the current app registration without retyping. No new marketing consent will be granted.','footnote'));
     check(sync,'I confirmed the registered owner and contact details.','ownerConfirmed');
     input(sync,'Owner/contact review evidence','note','textarea',true,300);
     check(sync,'Use these registered details to fill missing fields only.','confirmed');
     submit(sync,'Use registered contact details',(d,btn)=>perform(root,btn,async stamp=>{
      const r=await api('ops_acquisition_registered_sync_contact',{sellerUid:b.sellerUid,snapshotKey:b.snapshotKey,ownerConfirmed:d.ownerConfirmed==='on',confirmed:d.confirmed==='on',note:d.note});
      if(!r.synced)throw Error('Contact sync response unavailable.');await selectAppBusiness(b.sellerUid,stamp);try{await loadAppBusinesses(stamp);}catch(e){appBusinessError='Contact saved; directory refresh failed.';}if(serial===stamp)message('Missing contact details filled from app registration. No message sent.','success');
     }));panel.append(sync);
    }
    const form=el('form',undefined,'ops-form nbc-compact-form');
    const codeClaim=b.claimedReferral?.prospectId===b.prospectId&&!b.attribution?.referral?b.claimedReferral:null;
    const proof=codeClaim?{...b.attribution,invitations:[...(b.attribution?.invitations||[]),{actorUid:codeClaim.consultantUid,channel:'registration_code',evidence:'owner_confirmed'}]}:b.attribution;
    if(referralFields(form,proof)){
     submit(form,'Save confirmed referral',(d,btn)=>perform(root,btn,async stamp=>{
      if(d.referralConfirmed!=='on')throw Error('Confirm the actual owner referral first.');
      await api('ops_acquisition_registered_referral',{sellerUid:b.sellerUid,snapshotKey:b.snapshotKey,referrerUid:d.referrerUid,referralNote:d.referralNote,referralConfirmed:true});
      await selectAppBusiness(b.sellerUid,stamp);try{await loadAppBusinesses(stamp);}catch(e){appBusinessError='Referral saved; directory refresh failed.';}
      if(serial===stamp)message('Original consultant referral recorded; current allocation unchanged.','success');
     }));panel.append(form);
    }else if(b.attribution?.referral)panel.append(el('p','Confirmed referral: '+consultantName(b.attribution.referral.consultantUid)));
    return panel;
   }
   if(b.linkStatus!=='unlinked'){panel.append(el('p','Existing identity link needs Admin review. No duplicate will be created.','notice warning'));return panel;}
   const form=el('form',undefined,'ops-form nbc-compact-form'),province=choice(form,'Reviewed province','province',['',...provinces]);province.options[0].textContent='Choose province';province.required=true;province.value=b.province||'';
   const municipality=input(form,'Reviewed municipality','municipality','text',true,100),city=input(form,'Town / city','city','text',true,100),area=input(form,'Township / area','area','text',true,100);
   city.value=b.city||'';area.value=b.area||'';municipality.value=b.possibleProspect?.municipality||'';
   if(b.identityReviewRequired)panel.append(el('p','A possible duplicate needs review in saved contacts before linking.','notice warning'));
   if(b.possibleProspect)panel.append(el('p','Matching existing prospect found. Original contact history will be retained.','notice success'));
   const consultant=choice(form,'Allocate to approved NBC','consultantUid',['']);consultant.required=true;
   function options(){consultant.replaceChildren(el('option','Choose approved consultant'));consultant.options[0].value='';for(const n of (nbcTeam||[]).filter(n=>n.onboardingAccount&&n.active&&n.verified&&n.operational&&n.provinces.includes(province.value))){const o=el('option',n.displayName||n.uid);o.value=n.uid;consultant.append(o);}}
   province.onchange=options;options();
   const suggested=b.claimedReferral?.consultantUid||b.possibleProspect?.attribution?.addedByNbcUid||b.possibleProspect?.assignedTo;
   if(suggested&&Array.from(consultant.options).some(o=>o.value===suggested)){consultant.value=suggested;form.append(el('p','Suggested consultant from the existing prospect. Confirm or change before saving.','footnote'));}
   if(b.claimedReferral)form.append(el('p','The original referral is recorded from the owner-confirmed code when the matching business is linked. The support consultant may be different.','footnote'));
   else if(b.possibleProspect)referralFields(form,b.possibleProspect.attribution);
   input(form,'Independent location / allocation evidence','note','textarea',true,300);
   check(form,'Owner confirmed this exact registered seller account.','ownerConfirmed');
   check(form,'I independently verified the business location and province.','locationReviewed');
   check(form,'Teyza may retain the details for onboarding and support.','authorisedSource');
   check(form,'Confirm allocation to this consultant; do not send any messages.','confirmed');
   submit(form,'Link and allocate registered business',(d,btn)=>perform(root,btn,async stamp=>{
    const r=await api('ops_acquisition_registered_attach',{...d,sellerUid:b.sellerUid,snapshotKey:b.snapshotKey,expectedProspectId:b.possibleProspect?.id||null,expectedProspectRevision:b.possibleProspect?.revision??null,referralConfirmed:d.referralConfirmed==='on',ownerConfirmed:d.ownerConfirmed==='on',locationReviewed:d.locationReviewed==='on',authorisedSource:d.authorisedSource==='on',confirmed:d.confirmed==='on'});
    if(!r.linked||!r.prospectId)throw Error('Allocation response requires review.');
    if(serial!==stamp)return;
    try{await loadAppBusinesses(stamp);}catch(e){appBusinessError='Allocation saved; directory refresh failed.';}
    await readDetail(r.prospectId,stamp);message('Existing registration linked and allocated. No message sent.','success');
   }));
   panel.append(form);return panel;
  }
  panels.directory=canOpenSupport()?registeredDirectory(root):areaDirectory;
  if(canOpenSupport()&&modal==='registeredBusiness')panels.registeredBusiness=registeredEditor(root);
  // Both the register and lookup list use the same recipient/permission checks;
  // the send action opens a preview and never enqueues merely by selecting a row.
  function openRecord(p,channel=null,kind=null){
   focusMessage=channel&&kind?{channel,kind}:null;
   return perform(root,null,stamp=>readDetail(p.id,stamp));
  }
  function contactActions(p,compact=false){
   const actions=el('div',undefined,'acq-contact-actions');
   if(p.snapshotOnly===true){actions.append(button('Open live record',()=>openRecord(p)));return actions;}
   actions.append(button(compact?'Open record':newContact(p)?'Contact':'Open record',()=>openRecord(p)));
   if(!p.seller&&!p.optedOut&&!['not_interested','closed'].includes(p.stage)&&savedWhatsAppCheck(p.phone))actions.append(button('Prepare R1,188 listing invitation',()=>openRecord(p,'listing-offer','invitation')));
   else if(!p.optedOut&&savedWhatsAppCheck(p.phone)&&p.permissions?.whatsapp?.granted===true&&manualNoticePurpose(p))actions.append(button('Prepare WhatsApp email reminder',()=>openRecord(p,'manual-whatsapp','introduction')));
   if(compact)return actions;
   const site=safeBusinessWebsite(p.website);if(site)actions.append(assetLink('Business website',site));
   for(const channel of ['email']){
    if(!(channel==='email'?p.email:p.phone))continue;
    const kind=nextCommunication(p,channel,communications);
    const send=button(channel==='email'?'Send email':'Send WhatsApp',()=>openRecord(p,channel,kind));
    send.classList.add(channel==='email'?'acq-send-email':'acq-send-wa');send.disabled=!kind;
    send.title=kind?'Review '+kind+' before sending':p.optedOut?'Do not contact':!p.permissions?.[channel]?.granted&&!p.seller?'Record owner permission first':'Check consent, provider availability, account eligibility or existing history';
    actions.append(send);
   }
   return actions;
  }
  const lookup=card('Find businesses in an area','Search an area for live business listings, then check phone, website or WhatsApp and add a confirmed business. The active contact list excludes businesses without phone or email. Use the field-visit filter to retain those records separately.');
  const lookupForm=el('div',undefined,'acq-lookup-filters');
  const areaInput=input(lookupForm,'Town, township or business name','lookupQuery','search',false,120);areaInput.value=lookupSelection?.label||lookupQuery;areaInput.placeholder='e.g. Durban, Umlazi, Soweto';
  const channelSelect=el('select');channelSelect.setAttribute('aria-label','Contact channel filter');
  for(const [v,label] of [['contactable','Active contact list — new prospects'],['email','Email address available'],['whatsapp','Number recorded (WhatsApp not necessarily verified)'],['whatsapp_only','Confirmed WhatsApp only'],['manual','No phone or email — field visits'],['all','All saved businesses (register)']]){const o=el('option',label);o.value=v;channelSelect.append(o);}
  channelSelect.value=lookupChannel;const channelLabel=el('label','Contact channel');channelLabel.append(channelSelect);lookupForm.append(channelLabel);
  const onlyReady=check(lookupForm,'Only show recorded channel permission','onlyReady');onlyReady.required=false;onlyReady.checked=lookupReady;
  const lookupResults=el('div',undefined,'acq-lookup-results'),lookupCount=el('p','', 'footnote');lookupCount.setAttribute('aria-live','polite');
  function showContacts(){
   const matches=records.filter(p=>matchesAcquisitionContact(p,lookupQuery,lookupChannel,lookupReady));
   lookupResults.replaceChildren();lookupCount.textContent=matches.length+' matching contact'+(matches.length===1?'':'s')+' from '+records.length+' loaded records'+(next?' · more records available':'')+'.';
   for(const p of matches){
    const row=el('article',undefined,'acq-contact-row'),identity=el('div',undefined,'acq-contact-identity');
    identity.append(el('strong',p.name),el('span',locationText(p)),el('span','Email: '+(p.email||'Not recorded')),el('span',(p.phoneKind==='whatsapp_only'?'WhatsApp: ':'Phone: ')+(p.phone||'Not recorded')));if(acquisitionContactNote(p))identity.append(el('span',acquisitionContactNote(p),'footnote'));
    const allowed=matchesAcquisitionContact(p,'',lookupChannel,true);
    const permission=el('span',p.optedOut?'Do not contact':allowed?'Permission recorded':!p.email&&!p.phone?'Field visit / manual enquiry':'Permission required','acq-status');permission.dataset.state=p.optedOut?'blocked':allowed?'interested':'identified';
    const added=el('span','Added','acq-status');added.dataset.state='interested';identity.append(permission,added);row.append(identity,contactActions(p));lookupResults.append(row);
   }
   if(!matches.length)lookupResults.append(el('p','No saved businesses match yet. Select Search Teyza directory above to discover businesses in your chosen area.','acq-empty'));
  }
  areaInput.oninput=()=>{lookupSelection=null;lookupQuery=areaInput.value;showContacts();};
  void import('/js/teyza-combined-coverage.mjs?v=20261204-open-directory-v1').then(({attachAreaAutocomplete})=>{
   if(!active||root.querySelector('[data-acquisition]')!==workspace)return;
   attachAreaAutocomplete(areaInput,{api,initialArea:lookupSelection,onEdit:()=>{lookupSelection=null;lookupQuery=areaInput.value;showContacts();},onSelect:area=>{lookupSelection=area;lookupQuery=area.area;showContacts();}});
  }).catch(()=>{});
  channelSelect.onchange=()=>{lookupChannel=channelSelect.value;showContacts();};
  onlyReady.onchange=()=>{lookupReady=onlyReady.checked;showContacts();};
  const lookupActions=el('div',undefined,'acq-contact-actions');
  const googleButton=button('Search Teyza directory',()=>openDiscovery());
  googleButton.title='Search the entered town across all three business categories';
  areaInput.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.defaultPrevented){e.preventDefault();void openDiscovery();}});
  googleButton.classList.add('acq-send-email');
  const manualAdd=button('Add confirmed business',()=>{prepareManual(lookupQuery);open('add');});manualAdd.classList.add('acq-send-wa');
  lookupActions.append(googleButton);if(voucherQueueSupported)lookupActions.append(button('Sent WhatsApp',()=>open('sentWhatsapp')),button('Prepare manual voucher',()=>open('manualVoucher')));if(manualVoucherReady)lookupActions.append(button('Start manual introduction',()=>open('manualIntroduction')));if(!simpleInvitations)lookupActions.append(manualAdd);if(liveDiscovery)lookupActions.append(button('Resume current search',()=>open('discover')));
  if(next)lookupActions.append(button('Load more saved contacts',()=>perform(root,null,async stamp=>{const r=await api('ops_acquisition_list',{after:next});if(stamp!==serial)return;records=[...new Map([...records,...r.prospects].map(p=>[p.id,p])).values()];next=r.next||null;communications=r.communications||communications;})));
  lookup.append(lookupForm,lookupActions,lookupCount,lookupResults);panels.lookup=lookup;showContacts();
  const discoverPanel=card('Discover businesses with Teyza directory',simpleInvitations?'Choose WhatsApp or email to invite an interested business. The owner registers their own business on Teyza. No business account is created by this search.':'Live list first; the map is optional. Check public phone and website, open WhatsApp to check a number, or add a business. Google does not provide email or confirm WhatsApp registration. Save only independently confirmed details.');
  const discoveryHost=el('div'),back=button('Back to saved contacts',()=>open('lookup'));
  const confirmedAdd=button('Add confirmed business',()=>{const entered=discoveryHost.querySelector('[aria-label="Town or municipality"]')?.value;prepareManual(entered||lookupQuery);open('add');});
  const discoveryActions=el('div',undefined,'acq-contact-actions');discoveryActions.append(back,...(simpleInvitations?[]:[confirmedAdd]),button('Start new search',()=>{lookupQuery='';lookupSelection=null;void openDiscovery(true);}));if(voucherQueueSupported)discoveryActions.append(button('Sent WhatsApp',()=>open('sentWhatsapp')),button('Prepare manual voucher',()=>open('manualVoucher')));for(const b of discoveryActions.querySelectorAll('button')){if(b.textContent==='Sent WhatsApp')b.style.cssText='background:#a55209;color:white;border-color:#a55209';if(b.textContent==='Prepare manual voucher')b.style.cssText='background:#6747a2;color:white;border-color:#6747a2';}discoverPanel.append(discoveryActions,el('p','Your search stays available while you open WhatsApp or a business record. Start a new search only when you want to change the working area.','footnote'),discoveryHost);panels.discover=discoverPanel;
  if(liveDiscovery)discoveryHost.append(liveDiscovery.panel);
  function bindDiscovery(){discoveryBridge={add:(p,contact,area,areaInfo)=>{if(modal!=='discover')return;lookupQuery=oneLine(area).slice(0,100);lookupSelection=null;prepareManual(lookupQuery,p,contact);if(provinces.includes(areaInfo?.province))provinceField.value=areaInfo.province;open('add');},contact:(id,prepareWhatsApp)=>{if(modal==='discover')void openRecord({id},prepareWhatsApp?'listing-offer':null,prepareWhatsApp?'invitation':null);}};}
  bindDiscovery();
  // One private draft per business/channel in the current authenticated
  // workspace. No raw reference in localStorage, URLs to Admin, or logs.
  if(manualVoucherReady){
   const panel=card('Start manual introduction','For an independently verified pilot business not listed on Google Places. Enter its confirmed details once, before sending the first introduction.');
   const selectBusiness=el('form',undefined,'ops-form'),draftHost=el('div'),status=el('p','','footnote');status.setAttribute('role','alert');
   input(selectBusiness,'Exact confirmed business name','name','text',true,120);
   input(selectBusiness,'Exact confirmed business address','address','text',true,250);
   const province=choice(selectBusiness,'Allocated province','province',nbcScope.provinces);province.value=nbcScope.primary;
   choice(selectBusiness,'Consented invitation channel','channel',['whatsapp','email']);
   submit(selectBusiness,'Continue to invitation',(v)=>{
    if(!active||modal!=='manualIntroduction')return;
    try{
     const target=manualVoucherTarget(v,nbcScope,manualVoucherReady);
     draftHost.replaceChildren(directInvitationContact(target.business,{},target.channel,target.area));
     selectBusiness.hidden=true;status.textContent='';
    }catch(e){status.textContent=e.message;}
   });
   panel.append(selectBusiness,status,draftHost);panels.manualIntroduction=panel;
  }
  // Select only server-recorded, consultant-owned introduction IDs. No identity
  // or contact fields are editable in the voucher workflow.
  let queueRows=[],queueNext=null,queueSelected=null,queueBusy=false,queuePolling=false,queuePanel=null,queueList=null,queueDetail=null,queueStatus=null,queueDraft=null,queueSearch='',queueSearchInput=null,queueHeading=null,queueDescription=null;
  const queueStamp=serial,queueValid=()=>active&&queueStamp===serial&&['sentWhatsapp','manualVoucher'].includes(modal)&&queuePanel?.isConnected;
  const queueLabels={awaiting_reply:'Introduction sent — awaiting reply',voucher_issued:'Voucher issued',voucher_sent:'Voucher sent',redeemed:'Voucher redeemed — awaiting approval',approved:'Approved — credit active',expired:'Expired',review:'Admin review required'};
  const registrationLabels={not_registered:'Not registered',registered_pending:'Registered — awaiting approval',approved:'Approved — on board',registered_review:'Registered — requires review',review:'Registration requires review'};
  const registrationLabel=v=>registrationLabels[v.registrationStatus]||'Registration status unavailable';
  const queueName=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
  const matchesQueue=v=>queueName(v.businessName).includes(queueName(queueSearch));
  function selectVoucher(id){queueSelected=id;preferredVoucherId=id;queueDraft=null;paintVoucherQueue();}
  async function searchSentBusinesses(){
   if(!queueValid()||queueBusy)return;
   queueSearch=queueSearchInput.value.trim();queueSelected=null;queueDraft=null;
   // Search already loaded pages first, then scan bounded older pages.
   // Never tell an NBC that no business exists while more pages remain.
   paintVoucherQueue();
   if(!queueSearch)return;
   queueBusy=true;
   queueStatus.textContent='Searching recorded WhatsApp businesses…';
   try{
    let pages=0;
    while(queueNext&&!queueRows.some(matchesQueue)&&pages<5){
     const cursor=queueNext,r=await api('ops_acquisition_listing_invitation',{operation:'voucher_queue',after:cursor});
     if(!queueValid())return;
     if(r.schema!==1||!Array.isArray(r.businesses)||r.next===cursor)throw Error('Unable to search older contacted businesses.');
     queueRows=[...new Map([...queueRows,...r.businesses].filter(v=>/^intro_[a-f0-9]{64}$/.test(v.id||'')).map(v=>[v.id,v])).values()];
     queueNext=r.next||null;pages++;
    }
    if(queueValid()){queueStatus.textContent=queueNext?'Search includes loaded history. Search older businesses if necessary.':'';paintVoucherQueue();}
   }catch(e){if(queueValid())queueStatus.textContent=e.message||'Search unavailable.';}
   finally{queueBusy=false;}
  }
  function paintVoucherQueue(){
   if(!queueValid())return;
   queueList.replaceChildren();queueDetail.replaceChildren();
   const sentMode=modal==='sentWhatsapp',visible=queueRows.filter(matchesQueue);
   queueHeading.textContent=sentMode?'Sent WhatsApp':'Prepare manual voucher';
   queueDescription.textContent=sentMode?'Confirmed desktop WhatsApp introductions, saved by your NBC account. No Meta send or delivery receipt is assumed.':'Search the saved business name after receiving a positive WhatsApp reply. Select the exact business to create or recover its unique voucher.';
   if(!queueRows.length&&!queueNext){queueList.append(el('p','No confirmed WhatsApp introductions yet. Find a business, send the first introduction and confirm the actual send.','footnote'));return;}
   if(!visible.length){queueList.append(el('p',queueNext?'No match in loaded history. Search older businesses to continue.':'No saved business matches this name.','footnote'));}
   if(visible.length){
    const list=el('div');list.setAttribute('aria-label',sentMode?'Sent WhatsApp businesses':'Matching contacted businesses');
    for(const row of visible){
     const item=el('section',undefined,'acq-business-card'),b=button(row.businessName,()=>selectVoucher(row.id));
     b.setAttribute('aria-pressed',String(queueSelected===row.id));b.style.borderColor=row.registrationStatus==='approved'?'#00565c':'#c87510';
     item.append(b,el('p',registrationLabel(row),'footnote'),el('p',queueLabels[row.state]||'Review','footnote'));
     if(row.sentAt)item.append(el('p','Sent '+time(row.sentAt)+' · '+(row.consultantName||'NBC'),'footnote'));
     list.append(item);
    }
    queueList.append(list);
   }
   if(queueNext)queueList.append(button(queueSearch?'Search older businesses':'Load older contacted businesses',()=>void loadVoucherQueue(true)));
   const v=visible.find(row=>row.id===queueSelected);if(!v){queueDetail.append(el('p',sentMode?'Select a saved business to view the send record.':'Search and select the business that actually replied.','footnote'));return;}
   const status=el('p',queueLabels[v.state]||'Review','notice '+(v.state==='approved'?'success':''));
   queueDetail.append(el('h4',v.businessName),el('p','WhatsApp sent — staff confirmed','notice success'),el('p',registrationLabel(v),'notice '+(v.registrationStatus==='approved'?'success':'')),status);
   if(v.signupAt)queueDetail.append(el('p','Business registered '+time(v.signupAt),'footnote'));
   if(v.address)queueDetail.append(el('p',v.address),el('p',[v.province,v.area,title(v.category)].filter(Boolean).join(' · ')),el('p','Confirmed WhatsApp: '+v.recipient),el('p','NBC: '+v.consultantName+' · Introduction sent '+time(v.sentAt),'footnote'));
   if(v.issuedAt)queueDetail.append(el('p','Voucher issued '+time(v.issuedAt),'footnote'));
   if(v.voucherSentAt)queueDetail.append(el('p','Voucher send recorded '+time(v.voucherSentAt),'footnote'));
   if(v.claimedAt)queueDetail.append(el('p','Voucher redeemed '+time(v.claimedAt),'notice success'));
   if(v.creditStartsAt&&v.creditEndsAt)queueDetail.append(el('p','R1,188 listing credit active: '+time(v.creditStartsAt)+' to '+time(v.creditEndsAt),'notice success'));
   if(v.expiresAt&&['awaiting_reply','voucher_issued'].includes(v.state))queueDetail.append(el('p','Expires '+time(v.expiresAt),'footnote'));
   const chat=savedWhatsAppCheck(v.recipient);if(chat)queueDetail.append(assetLink('Open original WhatsApp chat',chat));
   if(sentMode){
    if(v.canIssue||v.canCopy||v.canConfirmSend)queueDetail.append(button('Prepare voucher for this business',()=>{if(queueBusy)return;const id=v.id;voucherReturn='sentWhatsapp';modal='manualVoucher';queueSelected=id;queueSearchInput.value=v.businessName;queueSearch=v.businessName;queueDraft=null;mount();paintVoucherQueue();void loadVoucherQueue(false,false,id);}));
    return;
   }
   if(v.canIssue){
    const issue=button('I received a positive reply — Create voucher',()=>void prepareQueuedVoucher(v.id,true));
    queueDetail.append(el('p','Click only after reading the actual positive reply in this business’s chat. We record your confirmation time automatically; no response timestamp is invented.','footnote'),issue);
   }
   if(v.canCopy){
    const ready=queueDraft?.id===v.id?queueDraft.draft:null;
    if(ready){
     try{
      const claim=validatePreparedListingDraft(ready,'whatsapp');
      const caption=el('textarea');caption.rows=9;caption.readOnly=true;caption.value=ready.text;caption.setAttribute('aria-label','Your exclusive voucher message');
      queueDetail.append(el('h4','R1,188 voucher'),el('strong','Reference: '+ready.code),el('p','Claim link: '+claim,'footnote'),caption);
     }catch{queueDraft=null;}
    }
    queueDetail.append(button('Copy voucher message',()=>void prepareQueuedVoucher(v.id,false,true)),el('p','Paste into the original WhatsApp conversation and press Send. Copying does not count as a send.','footnote'));
   }
   if(v.canConfirmSend)queueDetail.append(button('I sent the voucher in WhatsApp',async()=>{
    if(queueBusy||!queueValid()||modal!=='manualVoucher'||queueSelected!==v.id)return;queueBusy=true;
    try{
     const result=await api('ops_acquisition_listing_invitation',{operation:'confirm_queued_voucher',introductionId:v.id,sentConfirmed:true});
     if(!queueValid()||queueSelected!==v.id)return;
     if(result?.recorded!==true)throw Error('Send confirmation not recorded.');
     queueDraft=null;queueStatus.textContent='Voucher send confirmation recorded. Provider delivery is not independently verified.';
    }catch(e){if(queueValid())queueStatus.textContent=e.message||'Send confirmation failed.';}finally{queueBusy=false;if(queueValid())void loadVoucherQueue(false,true,queueSelected);}
   }));
  }
  async function prepareQueuedVoucher(id,issue,copy=false){
   if(!queueValid()||queueBusy||modal!=='manualVoucher'||queueSelected!==id)return;
   queueBusy=true;queueStatus.textContent=issue?'Generating the exclusive voucher…':'Retrieving the original voucher…';
   try{
    const r=await api('ops_acquisition_listing_invitation',{operation:issue?'issue_from_intro':'get_queued_voucher',introductionId:id,...(issue?{ownerRequested:true}:{})});
    if(!queueValid()||queueSelected!==id)return;
    const d=r.draft;validatePreparedListingDraft(d,'whatsapp');const v=queueRows.find(x=>x.id===id);
    if(!v||d.recipient!==v.recipient||r.recorded!==true)throw Error('Voucher does not match the selected original conversation.');
    queueDraft={id,draft:d};v.state='voucher_issued';v.canIssue=false;v.canCopy=true;v.canConfirmSend=true;v.issuedAt=r.issuedAt;v.expiresAt=d.expiresAt;paintVoucherQueue();
    if(copy){
     try{await navigator.clipboard.writeText(d.text);queueStatus.textContent='Voucher copied. Paste it into the original WhatsApp conversation.';}
     catch{queueStatus.textContent='Voucher recovered. Select and copy the displayed message manually.';}
    }else queueStatus.textContent='Voucher issued and saved automatically. Copy the message to send it.';
   }catch(e){if(queueValid())queueStatus.textContent=e.message||'Voucher unavailable.';}
   finally{queueBusy=false;if(queueValid())void loadVoucherQueue(false,true,queueSelected);}
  }
  async function loadVoucherQueue(more=false,quiet=false,onlyId=null){
   if(!queueValid()||queueBusy)return;
   queueBusy=true;
   if(!quiet)queueStatus.textContent='Loading your recorded introductions…';
   try{
    const r=await api('ops_acquisition_listing_invitation',{operation:'voucher_queue',...(onlyId?{introductionId:onlyId}:more&&queueNext?{after:queueNext}:{})});
    if(!queueValid())return;
    if(r.schema!==1||!Array.isArray(r.businesses))throw Error('Deploy the matching voucher queue backend.');
    const merged=onlyId||more?[...queueRows,...r.businesses]:r.businesses;
    queueRows=[...new Map(merged.filter(v=>/^intro_[a-f0-9]{64}$/.test(v.id||'')).map(v=>[v.id,v])).values()];if(!onlyId)queueNext=r.next||null;
    if(queueSelected===null&&modal==='sentWhatsapp'&&!queueSearch)queueSelected=preferredVoucherId||queueRows[0]?.id||'';
    if(queueDraft&&!queueRows.some(v=>v.id===queueDraft.id&&v.canCopy))queueDraft=null;
    paintVoucherQueue();if(!quiet)queueStatus.textContent='';
   }catch(e){if(queueValid())queueStatus.textContent=e.message||'Unable to load contacted businesses.';}
   finally{
    queueBusy=false;
    if(queueValid()&&!queuePolling){queuePolling=true;setTimeout(function poll(){if(!queueValid()){queuePolling=false;return;}if(!queueBusy&&!queueNext&&!queueSearch)void loadVoucherQueue(false,true);setTimeout(poll,30000);},30000);}
   }
  }
  if(voucherQueueSupported){
   queuePanel=card('Sent WhatsApp');queueHeading=queuePanel.querySelector('h3');queueDescription=el('p','','footnote');
   const searchBox=el('form',undefined,'ops-form');queueSearchInput=input(searchBox,'Search business name','sentBusinessSearch','search',false,120);
   queueSearchInput.placeholder='Enter business name';
   searchBox.append(button('Search',()=>void searchSentBusinesses()));
   searchBox.addEventListener('submit',e=>{e.preventDefault();void searchSentBusinesses();});
   queueStatus=el('p','','footnote');queueStatus.setAttribute('role','status');queueList=el('div');queueDetail=el('div',undefined,'acq-wa-draft');
   queuePanel.append(queueDescription,searchBox,button('Refresh registration status',()=>void loadVoucherQueue(false,false,queueSelected||null)),queueStatus,queueList,queueDetail);
   panels.sentWhatsapp=queuePanel;panels.manualVoucher=queuePanel;
  }
  function directInvitationContact(p,entry,selected,areaInfo){
   if(selected==='recover-whatsapp'){
    const host=el('section',undefined,'acq-wa-draft');host.dataset.directInvitation='recover-whatsapp';
    host.append(el('h4','Record previously sent WhatsApp'),el('p','Use this only if you already sent the original approved picture and caption. This records the actual send; it never sends another message.','footnote'));
    const stamp=serial,discoveryStamp=discoveryEpoch,valid=()=>active&&stamp===serial&&discoveryStamp===discoveryEpoch&&host.isConnected;
    if(!nbcScope?.reviewedProvinceOnly||!nbcScope.provinces.includes(areaInfo?.province)){host.append(el('p','An approved NBC in this province is required.'));return host;}
    const form=el('form',undefined,'ops-form'),recipient=input(form,'Confirmed WhatsApp recipient','recipient','tel',true,40);recipient.value=entry?.phone||p.phone||'';
    input(form,'Original claim reference from sent message','code','text',true,22);
    const sent=input(form,'Actual sent date and time (South Africa)','actualSentAt','datetime-local');sent.value=new Date(Date.now()+7200000).toISOString().slice(0,16);
    check(form,'I verified the original picture and caption were sent together from the authorised WhatsApp account.','sentConfirmed');
    const status=el('p','','footnote');status.setAttribute('role','status');
    submit(form,'Sent WhatsApp',(v,b)=>{void(async()=>{if(!valid())return;b.disabled=true;try{
     const confirmation=await api('ops_acquisition_listing_invitation',{operation:'confirm',channel:'whatsapp',recipient:v.recipient,code:v.code.trim(),name:p.name,address:p.address,province:areaInfo.province,sentConfirmed:v.sentConfirmed==='on',imageConfirmed:true,artworkId:'teyza-listing-offer-multibusiness.png',actualSentAt:Date.parse(v.actualSentAt+'+02:00')});
     if(confirmation?.recorded!==true)throw Error('The actual send was not recorded.');
     if(valid())liveDiscovery?.markInvitationSent(p.placeId,'whatsapp',confirmation);
    }catch(e){if(valid()){status.textContent=e.message||'Send confirmation failed.';b.disabled=false;}}})();});
    host.append(form,status);return host;
   }
   const channel=selected==='whatsapp'?'whatsapp':'email',host=el('section',undefined,'acq-wa-draft');
   host.dataset.directInvitation=channel;
   host.append(el('h4',channel==='whatsapp'?'WhatsApp invitation':'Email invitation'));
   if(entry?.state==='loading'){host.append(el('p','Checking public contact details…'));return host;}
   if(entry?.state==='error'){host.append(el('p','Contact lookup failed. Retry or independently confirm the contact.'));return host;}
   const website=safeBusinessWebsite(entry?.websiteUrl||p.websiteUrl);
   if(p.manualVoucher===true){host.append(el('p','No Google listing required. Independently verify the owner, exact business identity and consented contact. The backend restricts this voucher to the approved pilot.','footnote'));}
   else if(channel==='email'){
    host.append(el('p',p.origin==='overture_maps'?(entry?.email?'Public email: '+entry.email+' — confirm before sending.':'No public email listed. Check the website or ask the owner.'):'Google does not supply verified business email addresses. Open the website to find the business contact email, then enter the confirmed address.','footnote'));
    if(website)host.append(assetLink('Open business website',website));else host.append(el('p','No website listed.'));
   }else{
    const number=entry?.phone||p.phone||'';
    host.append(el('p',number?'Public phone: '+number:'No public phone listed.'));
    const checkLink=savedWhatsAppCheck(number);if(checkLink){const checkWa=assetLink('Check WhatsApp','whatsapp://send?phone='+checkLink.split('/').at(-1));checkWa.target='_self';checkWa.style.cssText='background:#087c49;color:white;border-color:#087c49';host.append(checkWa);}else if(p.manualVoucher!==true)return host;
    host.append(el('p','Check the number in installed WhatsApp. No message is sent and Admin stays open.','footnote'));
   }
   const sample=el('textarea');sample.hidden=true;sample.readOnly=true;sample.rows=8;sample.setAttribute('aria-label','Listing invitation preview — not for sending');
   sample.value=listingInvitationExample(p,true);
   const preview=publicListingOfferPreview(channel==='whatsapp');preview.hidden=true;host.append(sample,preview);
   if(!directListingReady||!nbcScope?.reviewedProvinceOnly){if(channel==='email'){const previewEmail=input(host,'Confirmed business email','previewEmail','email',false,254);previewEmail.placeholder='Enter the confirmed business email';if(p.origin==='overture_maps')previewEmail.value=entry?.email||'';}host.append(el('p',!directListingReady?'Invitations are not yet enabled on the live backend. The claim link and reference are generated only when you prepare an eligible invitation.':'Sign in as an approved NBC to prepare your own tracked invitation.','notice warning'));return host;}
   const stamp=serial,discoveryStamp=discoveryEpoch,valid=()=>active&&stamp===serial&&discoveryStamp===discoveryEpoch&&host.isConnected;
   const key=p.manualVoucher===true?'manual:'+JSON.stringify([p.name,p.address,areaInfo?.province]):p.placeId,previous=directDrafts.get(key),form=el('form',undefined,'ops-form');
   if(previous?.sentChannels?.[channel]){host.append(el('p','This invitation was already recorded as sent. Reference '+previous.code,'notice success'));return host;}
   const recipient=input(form,channel==='email'?'Confirmed business email':'Confirmed WhatsApp number','recipient',channel==='email'?'email':'tel',true,channel==='email'?254:40);
   recipient.value=channel==='whatsapp'?(entry?.phone||p.phone||''):(p.origin==='overture_maps'?entry?.email||'':'');
   const name=input(form,'Confirmed business name','name','text',true,120);name.value=p.name||'';name.readOnly=true;
   const address=input(form,'Confirmed business address','address','text',true,250);address.value=p.address||'';address.readOnly=true;
   const exactProvince=areaInfo?.province;
   if(!nbcScope.provinces.includes(exactProvince)||!name.value.trim()||name.value.length>120||!address.value.trim()||address.value.length>250){host.append(el('p','This search result has no complete confirmed business identity in your allocated province. Ask Admin to review.','notice warning'));return host;}
   choice(form,'Province','province',[exactProvince]).value=exactProvince;
   const verifiedArea=input(form,'Confirmed township or business area','area','text',true,130);
   verifiedArea.value=p.manualVoucher===true?(areaInfo?.area||''):googleInvitationArea(p);
   verifiedArea.placeholder='Confirm the actual locality shown in the business address';
   form.append(el('p','The area in both invitation paragraphs comes from this confirmed field, not the search centre. Verify the suggested locality against Google Maps.','footnote'));
   const updateSample=()=>{sample.value=listingInvitationExample({...p,area:verifiedArea.value,address:''},true);};
   verifiedArea.addEventListener('input',updateSample);updateSample();
   const category=choice(form,'Confirmed business category','category',['spaza','retail','food','salon','service','wholesale','manufacturer','other']);category.value=p.shopCategory==='spaza'?'spaza':p.shopCategory==='wholesale'?'wholesale':/salon|barber/i.test(p.adminCategoryLabel||'')?'salon':/food|takeaway/i.test(p.adminCategoryLabel||'')?'food':/service/i.test(p.adminCategoryLabel||'')?'service':'other';
   if(!previous?.code)input(form,'Original claim reference (only if already prepared)','originalReference','text',false,22);
   // Contact checks are independent of marketing permission. Never manufacture consent.
   const permission=el('details');permission.append(el('summary','Permission to send'));form.append(permission);
   input(permission,'Record how permission and contact were verified','consentNote','textarea',true,300);
   check(permission,'Business and recipient independently verified','independentConfirmed');
   check(permission,'Permission to send marketing confirmed','ownerOptIn');
   form.addEventListener('invalid',e=>{if(permission.contains(e.target))permission.open=true;},true);
   const startSend=button(channel==='whatsapp'?'Send via WhatsApp':'Send via email',()=>{startSend.hidden=true;form.hidden=false;permission.open=true;sample.hidden=false;preview.hidden=false;});
   startSend.style.cssText='background:'+(channel==='whatsapp'?'#087c49':'#1556a0')+';color:white;border-color:transparent';
   form.hidden=true;host.append(startSend);
   const requestBase=v=>({channel,recipient:v.recipient,name:v.name,address:v.address,province:v.province,...(p.manualVoucher===true?{}:{placeId:p.placeId}),area:v.area,category:v.category,consentNote:v.consentNote,independentConfirmed:v.independentConfirmed==='on',ownerOptIn:v.ownerOptIn==='on'});
   const introResult=el('div'),introStatus=el('p','','footnote');introStatus.setAttribute('role','status');
   function showRecorded(confirmation){
    if(confirmation?.recorded!==true||!Number.isSafeInteger(confirmation.sentAt)||confirmation.communicationPurpose!=='listing_introduction')throw Error('Introduction send confirmation is unavailable.');
    introResult.replaceChildren(el('strong','Introduction sent — awaiting owner reply'),el('p',(confirmation.sentByName||'NBC')+' · '+time(confirmation.sentAt),'footnote'));
    introStatus.textContent='Actual introduction send recorded. No voucher issued. Delivery is not independently verified.';
    if(channel==='whatsapp'&&voucherQueueSupported){
     preferredVoucherId=confirmation.introductionId||null;queueSelected=null;
     if(p.manualVoucher!==true)liveDiscovery?.markInvitationSent(p.placeId,'whatsapp',confirmation);
     open('sentWhatsapp');
    }else if(p.manualVoucher!==true)liveDiscovery?.markInvitationSent(p.placeId,channel,confirmation);
   }
   if(channel==='whatsapp'&&voucherQueueSupported&&!previous?.code){
    const recovery=el('details',undefined,'nbc-advanced');recovery.append(el('summary','Already sent the introduction? Confirm Sent WhatsApp'));
    const fields=el('div',undefined,'ops-form');const actual=input(fields,'Actual WhatsApp sent date and time (South Africa)','manualActualSentAt','datetime-local',false);
    actual.value=new Date(Date.now()+7200000).toISOString().slice(0,16);
    const caption=choice(fields,'Original caption actually sent','manualCaptionVersion',['Choose caption version','Area-personalised caption','Previous generic caption']);
    const verified=check(fields,'I sent the approved first introduction picture and caption from my authorised company WhatsApp account, and the business owner had agreed to this communication.','manualSentConfirmed');verified.required=false;
    const confirm=button('Confirm Sent WhatsApp',async()=>{
     if(!valid()||confirm.disabled||!form.reportValidity())return;
     if(!verified.checked||!actual.value||!['Area-personalised caption','Previous generic caption'].includes(caption.value)){introStatus.textContent='Confirm the actual send time and original caption version first.';return;}
     confirm.disabled=true;
     try{
      const v=Object.fromEntries(new FormData(form));
      const result=await api('ops_acquisition_listing_invitation',{...requestBase(v),operation:'record_manual_introduction',captionVersion:caption.value==='Area-personalised caption'?'area_v1':'generic_v1',sentConfirmed:true,imageConfirmed:true,artworkId:'teyza-listing-offer-multibusiness.png',actualSentAt:Date.parse(actual.value+'+02:00')});
      if(valid())showRecorded(result);
     }catch(e){if(valid())introStatus.textContent=e.message||'Send confirmation failed.';}finally{confirm.disabled=false;}
    });
    fields.append(confirm);recovery.append(el('p','Use this only for an introduction already sent. Record the actual owner permission above. This does not send a second message or issue a voucher.','footnote'),fields);form.append(recovery);
   }
   if(!previous?.code){
    const prepareIntro=button('Continue',async()=>{
     if(!valid()||prepareIntro.disabled||!form.reportValidity())return;
     prepareIntro.disabled=true;introResult.replaceChildren();
     try{
      const v=Object.fromEntries(new FormData(form)),request={...requestBase(v),operation:'prepare_introduction'};
      const prepared=await api('ops_acquisition_listing_invitation',request);
      if(!valid())return;
      if(prepared.confirmation){showRecorded(prepared.confirmation);return;}
      const d=prepared.draft,text=validatePreparedIntroduction(d,channel);
      if(!/^intro_[a-f0-9]{64}$/.test(d.introductionId||'')||!/^[a-f0-9]{64}$/.test(d.captionHash||''))throw Error('The backend did not prepare a tracked introduction.');
      const caption=el('textarea');caption.readOnly=true;caption.rows=10;caption.value=text;caption.setAttribute('aria-label','First introduction — no voucher');
      const copy=button('Copy first introduction',async()=>{
       try{
        const fresh=await api('ops_acquisition_listing_invitation',request);
        if(!valid()||validatePreparedIntroduction(fresh.draft,channel)!==text||['recipient','sender','introductionId','captionHash'].some(k=>fresh.draft[k]!==d[k]))throw Error('Introduction or consent changed.');
        await navigator.clipboard.writeText(text);introStatus.textContent='Introduction copied. No voucher created and no send recorded.';
       }catch(e){introStatus.textContent=e.message||'Copy failed.';}
      });
      introResult.append(el('p','From '+d.sender+' · To '+d.recipient),caption,copy);
      if(channel==='whatsapp'){
       const picture=button('Download introduction picture',async()=>{
        try{
         const fresh=await api('ops_acquisition_listing_invitation',request);
         if(!valid()||validatePreparedIntroduction(fresh.draft,channel)!==text||['recipient','sender','introductionId','captionHash','artworkSha256'].some(k=>fresh.draft[k]!==d[k]))throw Error('Introduction changed.');
         const res=await fetch(listingCampaignPicture.href,{credentials:'same-origin',redirect:'error',cache:'no-cache'});
         if(!res.ok||res.redirected||!/^image\/png(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw Error('Approved artwork unavailable.');
         const blob=await res.blob(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
         if(!valid()||blob.type!=='image/png'||blob.size<=0||blob.size>5*1024*1024||digest!==d.artworkSha256||d.artworkId!=='teyza-listing-offer-multibusiness.png'||digest!=='2cb3b0dc67e2a1f58129ea659ffe7df0de2a52e92d2b4e8e9886887890631260')throw Error('Approved artwork hash differs.');
         const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=d.artworkId;introResult.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);introStatus.textContent='Attach the approved picture and paste the first introduction in the confirmed chat. No voucher created.';
        }catch(e){introStatus.textContent=e.message||'Picture download failed.';}
       });
       const link=savedWhatsAppCheck(d.recipient);if(link){
        // No browser-account selector or second WhatsApp web link. Use the OS desktop handler.
        const sendWa=assetLink('Send via WhatsApp','whatsapp://send?phone='+link.split('/').at(-1));sendWa.target='_self';
        sendWa.style.cssText='background:#087c49;color:white;border-color:#087c49';
        introResult.append(picture,sendWa,el('p','Copy the introduction and download the approved picture, then open WhatsApp. Attach the picture and paste the message as its caption. Confirm the actual send below.','footnote'));
       }
      }else{
       introResult.append(button('Copy introduction email subject and message',async()=>{
        try{
         const fresh=await api('ops_acquisition_listing_invitation',request);
         if(!valid()||validatePreparedIntroduction(fresh.draft,channel)!==text||['recipient','sender','introductionId','captionHash','subject'].some(k=>fresh.draft[k]!==d[k]))throw Error('Introduction changed.');
         await navigator.clipboard.writeText('Subject: '+d.subject+'\n\n'+text);introStatus.textContent='Introduction email copied. No send recorded.';
        }catch(e){introStatus.textContent=e.message||'Copy failed.';}
       }),assetLink('Open Zoho Mail','https://mail.zoho.com/'));
      }
      const log=el('div',undefined,'ops-form');
      const sent=input(log,'Actual introduction sent date and time (South Africa)','introSentAt','datetime-local',false);sent.value=new Date(Date.now()+7200000).toISOString().slice(0,16);
      const emailReference=channel==='email'?input(log,'Introduction Zoho Sent reference','introSentReference','text',false,180):null;
      const confirmed=check(log,channel==='whatsapp'?'I sent the exact introduction picture and caption from the authorised WhatsApp account.':'I verified the first introduction email in Zoho Sent.','introSentConfirmed');confirmed.required=false;
      const record=button(channel==='whatsapp'?'Confirm Sent WhatsApp':'Sent introduction — email',async()=>{
       if(record.disabled||!valid())return;record.disabled=true;
       try{
        if(!confirmed.checked||!sent.value||(emailReference&&!emailReference.value.trim()))throw Error('Confirm the actual introduction send, time and evidence.');
        const confirmation=await api('ops_acquisition_listing_invitation',{operation:'confirm_introduction',channel,recipient:d.recipient,name:request.name,address:request.address,province:request.province,...(request.placeId?{placeId:request.placeId}:{}),introductionId:d.introductionId,captionHash:d.captionHash,sentConfirmed:true,actualSentAt:Date.parse(sent.value+'+02:00'),...(channel==='whatsapp'?{imageConfirmed:true,artworkId:d.artworkId}:{sentReference:emailReference.value.trim()})});
        if(valid())showRecorded(confirmation);
       }catch(e){if(valid())introStatus.textContent=e.message||'Send confirmation failed.';}finally{record.disabled=false;}
      });
      log.append(record);introResult.append(log);
      introStatus.textContent='First introduction prepared. No reference issued. Record the actual send, then wait for the owner to request a voucher.';
     }catch(e){introStatus.textContent=e.message||'Introduction unavailable.';}finally{prepareIntro.disabled=false;}
    });
    form.append(prepareIntro,introResult,introStatus);
   }
   if(channel==='whatsapp'&&voucherQueueSupported){host.append(form);return host;}
   form.append(el('h4','Step 2 — Owner replied positively'),el('p','Generate the private voucher only after an actual request from the owner. Desktop WhatsApp replies are staff-confirmed, not automatically verified.','footnote'));
   const requested=check(form,'I received a positive reply requesting this exclusive voucher.','ownerRequested');requested.required=false;
   input(form,'Actual positive reply date and time (South Africa)','actualResponseAt','datetime-local',false);
   input(form,'Positive reply evidence (brief note, no sensitive message contents)','replyNote','textarea',false,300);
   const status=el('p','','footnote');status.setAttribute('role','status');
   const result=el('div');
   function showDraft(d){
    const claim=validatePreparedListingDraft(d,channel);
    sample.hidden=true;result.replaceChildren();
    const caption=el('textarea');caption.readOnly=true;caption.rows=12;caption.value=d.text;caption.setAttribute('aria-label','Personalised invitation with claim reference');
    async function revalidate(){
     if(!valid())throw Error('Invitation workspace changed.');
     const request=directDrafts.get(key)?.requests?.[channel];if(!request)throw Error('Prepare the invitation again in the current workspace.');
     const {draft:fresh}=await api('ops_acquisition_listing_invitation',{...request,code:d.code});
     if(!valid()||validatePreparedListingDraft(fresh,channel)!==claim||['text','subject','recipient','sender','code','expiresAt','artworkId','artworkSha256'].some(k=>fresh[k]!==d[k]))throw Error('Invitation changed. Review it before sending.');
     return fresh;
    }
    const copyPrepared=(label,content)=>{const b=button(label,async()=>{
     if(b.disabled||!valid())return;b.disabled=true;
     try{const fresh=await revalidate();await navigator.clipboard.writeText(content(fresh));if(valid())status.textContent='Copied the personalised invitation material. No message sent.';}
     catch(e){if(valid())status.textContent=e.message||'Copy unavailable. Review the invitation before sending.';}
     finally{b.disabled=false;}
    });return b;};
    result.append(el('p','From '+d.sender+' · To '+d.recipient),el('strong','Exclusive claim reference: '+d.code),el('p','Expires '+time(d.expiresAt),'footnote'),el('p','Claim link: '+claim,'footnote'),caption,
     copyPrepared('Copy message',fresh=>fresh.text),copyPrepared('Copy claim reference',fresh=>fresh.code),copyPrepared('Copy claim link',fresh=>validatePreparedListingDraft(fresh,channel)));
    if(channel==='whatsapp'){
     const send=button('Send via WhatsApp — picture + message',async()=>{
      if(send.disabled||!valid())return;const chat=window.open('about:blank','_blank');if(!chat){status.textContent='Allow popups and try again.';return;}chat.opener=null;send.disabled=true;
      try{
       const res=await fetch(listingCampaignPicture.href,{credentials:'same-origin',redirect:'error',cache:'no-cache'});
       if(!res.ok||res.redirected||!/^image\/png(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw Error('Approved campaign artwork unavailable.');
       const blob=await res.blob(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
       if(blob.type!=='image/png'||blob.size<=0||blob.size>5*1024*1024||digest!==d.artworkSha256||d.artworkId!=='teyza-listing-offer-multibusiness.png'||digest!=='2cb3b0dc67e2a1f58129ea659ffe7df0de2a52e92d2b4e8e9886887890631260'||!valid())throw Error('Artwork or invitation changed.');
       // Revalidate current consent and sender before the manual handoff.
       const latest=await revalidate();
       if(!valid()||latest.artworkSha256!==digest)throw Error('Invitation changed.');
       try{await navigator.clipboard.writeText(d.text);}catch{caption.focus();caption.select();}
       const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=d.artworkId;host.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
       if(!valid()||chat.closed)throw Error('Conversation closed or workspace changed.');
       chat.location.replace('whatsapp://send?phone='+d.recipient.slice(1));status.textContent='WhatsApp desktop opened. Attach the downloaded PNG, paste the copied message as its caption and press Send. No send is recorded until you confirm it.';
      }catch(e){chat.close();status.textContent=e.message||'WhatsApp handoff failed.';}finally{send.disabled=false;}
     });
     result.append(send,assetLink('Open WhatsApp web if desktop is unavailable',savedWhatsAppCheck(d.recipient)),el('p','Windows WhatsApp links cannot automatically attach an image or press Send. Verify the account, recipient, image and caption.','footnote'));
    }else{
     result.append(copyPrepared('Copy email subject and message',fresh=>'Subject: '+fresh.subject+'\n\n'+fresh.text),assetLink('Open Zoho Mail','https://mail.zoho.com/'),el('p','Use the authorised sender above. Address the email to the confirmed recipient, paste the message and send from Zoho.','footnote'));
    }
    const log=el('form',undefined,'ops-form');const sent=input(log,'Actual sent date and time (South Africa)','actualSentAt','datetime-local');sent.value=new Date(Date.now()+7200000).toISOString().slice(0,16);
    if(channel==='email')input(log,'Zoho Sent reference','sentReference','text',true,180);
    check(log,channel==='email'?'I verified this invitation in Zoho Sent.':'I verified the original picture and caption were sent together from the authorised WhatsApp account.','sentConfirmed');
    submit(log,channel==='whatsapp'?'Sent voucher — WhatsApp':'Sent voucher — email',(v,b)=>{void(async()=>{if(!valid())return;b.disabled=true;try{const confirmation=await api('ops_acquisition_listing_invitation',{operation:'confirm',channel,recipient:d.recipient,code:d.code,name:p.name,address:p.address,province:exactProvince,sentConfirmed:v.sentConfirmed==='on',actualSentAt:Date.parse(v.actualSentAt+'+02:00'),...(channel==='email'?{sentReference:v.sentReference}:{imageConfirmed:true,artworkId:d.artworkId})});if(confirmation?.recorded!==true)throw Error('The actual send was not recorded. Check the original chat before retrying.');if(valid()){status.textContent='Actual send recorded against your NBC account. Delivery not independently verified.';result.replaceChildren(el('p','Sent recorded. Reference '+d.code));form.hidden=true;const old=directDrafts.get(key);if(old)directDrafts.set(key,{...old,sentChannels:{...old.sentChannels,[channel]:true}});if(p.manualVoucher!==true)liveDiscovery?.markInvitationSent(key,channel,confirmation);}}catch(e){status.textContent=e.message||'Send confirmation failed.';b.disabled=false;}})();});
    result.append(log);
   }
   submit(form,'Prepare personalised invitation',(v,b)=>{void(async()=>{
    if(!valid())return;b.disabled=true;try{
     if(v.ownerRequested!=='on'||!v.actualResponseAt||!v.replyNote?.trim())throw Error('Record the actual positive reply before preparing a voucher.');
     const request={...requestBase(v),operation:'prepare',ownerRequested:true,actualResponseAt:Date.parse(v.actualResponseAt+'+02:00'),replyNote:v.replyNote,...((directDrafts.get(key)?.code||v.originalReference?.trim())?{code:directDrafts.get(key)?.code||v.originalReference.trim()}:{})};
     const {draft:d}=await api('ops_acquisition_listing_invitation',request);
     if(!valid())return;
     validatePreparedListingDraft(d,channel);
     const old=directDrafts.get(key)||{requests:{},channels:{}};if(old.code&&old.code!==d.code)throw Error('Original claim reference changed.');
     directDrafts.set(key,{...old,code:d.code,requests:{...old.requests,[channel]:request},channels:{...old.channels,[channel]:d}});
     showDraft(d);form.hidden=true;status.textContent='Invitation prepared. Nothing sent.';
    }catch(e){status.textContent=e.message||'Invitation could not be prepared.';}finally{b.disabled=false;}
   })();});
   host.append(form,result,status);
   if(previous?.channels?.[channel]){startSend.hidden=true;try{showDraft(previous.channels[channel]);form.hidden=true;}catch(e){status.textContent=e.message||'The prepared invitation is unavailable.';form.hidden=true;}}
   return host;
  }
  async function openDiscovery(guided=false){
   stopDiscovery();bindDiscovery();const stamp=++discoveryEpoch;open('discover');discoveryHost.replaceChildren(el('p','Loading the configured Google Maps explorer…','footnote'));
   try{
    const {createCombinedCoverage,resolvePilotArea}=await import('/js/teyza-combined-coverage.mjs?v=20261204-open-directory-v1');
    if(!active||stamp!==discoveryEpoch||modal!=='discover'||!dialog.open)return;
    const typed=oneLine(lookupQuery).slice(0,100);
    liveDiscovery=createCombinedCoverage({guided,autoSearch:!guided&&Boolean(lookupSelection||resolvePilotArea(typed)),compact:true,initialTown:typed||(guided||nbcScope?'':'Durban'),initialArea:lookupSelection,allowedProvinces:nbcScope?.provinces,initialProvince:nbcScope?.primary,areaApi:api,invitationDraft:listingInvitationExample,benefitsPreview:()=>publicListingOfferPreview(),listingOfferPreview:true,simpleInvitations,renderInvitationContact:directInvitationContact,
     resolveInvitationStatuses:directStatusSupported?async (businesses,area)=>{
      const matches=new Map(),province=area?.province;
      if(!provinces.includes(province))return matches;
      const targets=businesses.filter(p=>typeof p.name==='string'&&p.name.trim()&&p.name.length<=120&&typeof p.address==='string'&&p.address.trim()&&p.address.length<=250&&/^[A-Za-z0-9_-]{10,200}$/.test(p.placeId)).map(p=>({placeId:p.placeId,name:p.name,address:p.address}));
      for(let i=0;i<targets.length;i+=10){
       const chunk=targets.slice(i,i+10),r=await api('ops_acquisition_listing_status',{province,businesses:chunk});
       if(r.schema!==1||!Array.isArray(r.statuses))throw Error('Invitation status unavailable.');
       for(const value of r.statuses){if(!chunk.some(p=>p.placeId===value?.placeId)||!['not_contacted','prepared','review','onboarded'].includes(value.state)||typeof value.whatsappSent!=='boolean'||typeof value.emailSent!=='boolean'||(value.state==='onboarded'&&(typeof value.businessName!=='string'||!value.businessName.trim()||value.businessName.length>120)))continue;matches.set(value.placeId,value);}
      }
      return matches;
     }:undefined,
     resolveSavedPlaces:async ids=>{
      const matches=new Map();
      for(let i=0;i<ids.length;i+=30){const r=await api('ops_acquisition_place_matches',{placeIds:ids.slice(i,i+30)});if(!Array.isArray(r.matches))throw Error('Saved status unavailable');for(const m of r.matches)matches.set(m.placeId,m.id);}
      return matches;
     },
     onAddBusiness:(p,contact,area,areaInfo)=>{if(stamp===discoveryEpoch&&active)discoveryBridge?.add(p,contact,area,areaInfo);},
     onContactBusiness:(id,prepareWhatsApp=false)=>{if(stamp===discoveryEpoch&&active)discoveryBridge?.contact(id,prepareWhatsApp);},
     report:e=>{if(stamp===discoveryEpoch&&modal==='discover')message(e.message||'Business directory unavailable.','error');}});
    discoveryHost.replaceChildren(liveDiscovery.panel);
    await liveDiscovery.activate();
   }catch(e){if(stamp===discoveryEpoch&&modal==='discover')discoveryHost.replaceChildren(el('p','Business directory could not load. Use the national coverage map or search saved contacts.','footnote'));}
  }
  const create=card('Add Business','Confirm the business using an independent permitted source, such as its own website or the owner. Only source-confirmed details are saved; public information does not grant marketing permission. Do not enter sensitive documents or credentials.');
  const listingReference=el('div',undefined,'acq-listing-reference');listingReference.hidden=true;create.append(listingReference);
  const f=el('form',undefined,'ops-form acq-compact-form');
  const nameField=input(f,'Business name','name','text',true,120),provinceField=choice(f,'Province','province',['',...(nbcScope?.provinces||provinces)]),municipalityField=input(f,'Municipality','municipality','text',true,100),cityField=input(f,'Town / city','city','text',true,100),townField=input(f,'Township / area','area','text',true,100);
  provinceField.required=true;provinceField.options[0].textContent='Select a province';if(nbcScope)provinceField.value=nbcScope.primary;
  const addressField=input(f,'Business address or landmark','address','text',true,220);addressField.parentElement.classList.add('acq-full');
  const resetLocality=nbcScope?.reviewedProvinceOnly?()=>{}:attachOfficialReference(f,provinceField,municipalityField,townField);
  if(nbcScope?.reviewedProvinceOnly)f.append(el('p','Enter independently confirmed location text. New businesses are sent for full Admin review before allocation. No township boundary certification is implied.','notice warning'));
  check(f,'I confirm the province, municipality, town and township for this business.','geographyConfirmed');
  function setManualArea(){const norm=v=>oneLine(v).toLowerCase().replace(/[ -]/g,'');const match=cities.find(c=>norm(c)===norm(newArea)||areas[c].split(' · ').some(a=>norm(a)===norm(newArea)));if(match){const p=match==='Durban'?'KwaZulu-Natal':'Gauteng';cityField.value=match;provinceField.value=!nbcScope||nbcScope.provinces.includes(p)?p:'';}if(newArea)townField.value=newArea;newArea='';}
  const categoryField=choice(f,'Business category','category',['spaza','retail','food','salon','service','wholesale','manufacturer','other']);
  const categoryArtwork=el('div',undefined,'acq-full');f.append(categoryArtwork);
  const showCategoryArtwork=()=>categoryArtwork.replaceChildren(publicListingOfferPreview(true));
  categoryField.addEventListener('change',()=>showCategoryArtwork(categoryField.value));
  const phoneField=input(f,'Business phone or confirmed WhatsApp number (optional)','phone','tel',false,40);
  const numberType=choice(f,'Contact number type','phoneKind',['unconfirmed','whatsapp_only']);numberType.options[0].textContent='Phone / WhatsApp not yet confirmed';numberType.options[1].textContent='WhatsApp only (confirmed; no voice phone)';
  const emailField=input(f,'Business email (optional)','email','email',false,254);
  const websiteField=input(f,'Business website (optional)','website','url',false,500);
  const sourceField=choice(f,'Source','source',['owner_inquiry','partner_introduction','owner_provided','permitted_business_directory','in_person','other_permitted']);
  const sourceRef=input(f,'Source reference / authority to retain details','sourceReference','textarea',true,240);sourceRef.parentElement.classList.add('acq-full');
  const authorised=check(f,'I confirm Teyza may retain this information for onboarding.','authorisedSource');authorised.parentElement.classList.add('acq-full');
  const independent=check(f,'I independently confirmed the business details using the named permitted source, not Google Maps alone.','independentSourceConfirmed');independent.parentElement.classList.add('acq-full');independent.parentElement.hidden=true;independent.disabled=true;independent.required=false;
  function prepareManual(area,p=null,contact={}){
   f.reset();if(nbcScope)provinceField.value=nbcScope.primary;resetLocality();syncConsent();selectedListing=p?{placeId:p.placeId,googlePlaceId:p.origin==='overture_maps'?'':p.placeId}:null;
   newArea=oneLine(area).slice(0,100);setManualArea();
   independent.disabled=!p;independent.required=!!p;independent.parentElement.hidden=!p;
   listingReference.replaceChildren();listingReference.hidden=!p;
   if(!p){showCategoryArtwork(categoryField.value);return;}
   showCategoryArtwork(suggestedSavedCategory(p));
   sourceField.value='other_permitted';
   listingReference.append(el('strong',p.name||'Selected listing'),el('p',p.address||'No address listed','footnote'),el('p',p.origin==='overture_maps'?'Overture public directory listing. Verify the actual business details before saving; this is not a Google claim.':'Live Google reference only. Verify each value using the owner or another permitted independent source before saving. Enter missing or corrected details in the form.','footnote'));
   const site=safeBusinessWebsite(contact?.websiteUrl);const phone=oneLine(contact?.phone);if(phone)listingReference.append(el('p','Public phone: '+phone,'footnote'));if(site)listingReference.append(assetLink('Open business website',site));
   const wa=savedWhatsAppCheck(phone);if(wa)listingReference.append(assetLink('Check WhatsApp',wa));
   const use=button('Use independently confirmed details',()=>{
    if(!independent.checked||!authorised.checked||!sourceRef.value.trim()){message('Record the independent source and check both confirmation boxes first.','info');sourceRef.focus();return;}
    nameField.value=oneLine(p.name).slice(0,120);addressField.value=oneLine(p.address).slice(0,220);phoneField.value=phone.slice(0,40);websiteField.value=site||'';categoryField.value=suggestedSavedCategory(p);showCategoryArtwork(categoryField.value);
    message('Review the source-confirmed details and remove any unconfirmed contact field before saving.','info');
   });listingReference.append(use);
  }
  const consentBox=el('fieldset',undefined,'acq-consent acq-full');consentBox.append(el('legend','Owner contact permissions (optional)'),el('p','Select only channels the owner has explicitly agreed to. Leave unchecked if permission has not been obtained.','footnote'));
  const emailOpt=check(consentBox,'Owner opted in to email marketing','initialEmail'),waOpt=check(consentBox,'Owner opted in to WhatsApp marketing','initialWhatsApp');emailOpt.required=false;waOpt.required=false;
  const consentNote=input(consentBox,'Evidence of owner permission','initialConsentNote','textarea',false,500);
  const confirmConsent=check(consentBox,'I confirm the owner explicitly opted in to each selected channel.','initialConsentConfirmed');
  function syncConsent(){const on=emailOpt.checked||waOpt.checked;for(const field of [consentNote,confirmConsent]){field.parentElement.hidden=!on;field.disabled=!on;field.required=on;}}
  emailOpt.onchange=waOpt.onchange=syncConsent;syncConsent();f.append(consentBox);
  submit(f,'Add Business',(d,b)=>perform(root,b,async stamp=>{const {initialEmail,initialWhatsApp,initialConsentNote,initialConsentConfirmed,independentSourceConfirmed,...rest}=d;const r=await api('ops_acquisition_create',{...rest,geographyConfirmed:d.geographyConfirmed==='on',googlePlaceId:selectedListing?.googlePlaceId||'',independentSourceConfirmed:independentSourceConfirmed==='on',authorisedSource:d.authorisedSource==='on',initialConsentChannels:[initialEmail==='on'?'email':null,initialWhatsApp==='on'?'whatsapp':null].filter(Boolean),initialConsentNote:initialConsentNote||'',initialConsentConfirmed:initialConsentConfirmed==='on'});if(serial!==stamp)return;if(r.submittedForReview){selectedListing=null;f.reset();if(nbcScope)provinceField.value=nbcScope.primary;syncConsent();open('lookup');message('Business submitted for full Admin address and province review. No message sent.','success');return;}if(selectedListing?.placeId&&r.prospect?.id)liveDiscovery?.markSaved(selectedListing.placeId,r.prospect.id);focusMessage=!r.prospect?.seller&&!r.prospect?.optedOut&&savedWhatsAppCheck(r.prospect?.phone)?{channel:'listing-offer',kind:'invitation'}:null;records=[r.prospect,...records.filter(x=>x.id!==r.prospect.id)];await readDetail(r.prospect.id,stamp);message('Business added. No message sent.','success');}));
  create.append(button('Back to search',()=>open('lookup')),f);panels.add=create;
  create.prepend(button('Back to current results',()=>{if(liveDiscovery)open('discover');else open('lookup');}));
  if(detail&&selected===detail.prospect.id){
   const p=detail.prospect,c=card('Business: '+p.name,'Guided onboarding · '+locationText(p));c.classList.add('acq-guided-record');
   const added=el('span','Added','acq-status');added.dataset.state='interested';c.append(added,button('Back to business search',()=>open('lookup')));if(liveDiscovery)c.append(button('Back to current results',()=>open('discover')));
   c.append(el('p','Contact: '+[p.phoneKind==='whatsapp_only'&&p.phone?'WhatsApp '+p.phone:p.phone,p.email].filter(Boolean).join(' · ')),el('p',acquisitionContactNote(p),'footnote'),el('p','Contact confirmed: '+time(p.contactedAt)+' · Response: '+title(p.response||'not recorded')+' · Download confirmed: '+time(p.downloadConfirmedAt),'footnote'),el('p','Source: '+title(p.source)+' — '+p.sourceReference,'footnote'),el('p','Assigned reviewer: '+p.assignedTo+' · Last saved by '+p.lastActivityBy+' · '+time(p.updatedAt),'footnote'));
   if(p.seller?.registeredContact){const live=p.seller.registeredContact,cardContact=card('Current registered business contact','Read directly from the app account. Outreach still requires the recorded acquisition destination and permission.');cardContact.append(el('p',[live.phone,live.email].filter(Boolean).join(' · ')||'No registered contact recorded'),el('p',live.address||''));if(p.seller.registeredContactMissing?.length||p.seller.registeredContactConflicts?.length)cardContact.append(el('p','Acquisition contact differs or is missing. Full Admin must review before using these details for outreach.','notice warning'));c.append(cardContact);}
   else if(p.seller?.registeredLocationReviewRequired)c.append(el('p','Registered location needs review before importing current owner contact information.','notice warning'));
   const provenance=p.attribution||{};c.append(el('p','Added by: '+consultantName(provenance.addedByNbcUid||provenance.addedBy)+' · Current consultant: '+consultantName(p.assignedTo),'footnote'),el('p','Recorded invitations: '+((provenance.invitations||[]).map(v=>consultantName(v.actorUid)+' · '+v.channel+' ('+title(v.evidence)+')').join('; ')||'None recorded')+' · Confirmed referral: '+(provenance.referral?consultantName(provenance.referral.consultantUid):'Not confirmed'),'footnote'));
   if(p.listingInvitation){
    const t=p.listingInvitation,tracking=card('Listing invitation tracking','Original NBC attribution is retained after transfer. Marketing permission and app signup permission are separate.');
    tracking.append(el('p','Invited by: '+(t.consultantName||consultantName(t.consultantUid))+' · '+time(t.issuedAt)),el('p','Business signup: '+time(t.signupAt)+' · '+title(t.state)),el('p','WhatsApp offer: '+(t.whatsappHandoff?.sentAt?'Staff-confirmed send · '+time(t.whatsappHandoff.sentAt):t.whatsappHandoff?'Prepared, not confirmed sent':'Not prepared')),el('p','Outreach opt-in: '+(t.whatsappHandoff?.optIn?.granted?'Recorded · '+time(t.whatsappHandoff.optIn.recordedAt):'No handoff consent snapshot')+' · Current permission: '+(p.permissions?.whatsapp?.granted===true&&!p.optedOut?'Opted in':'Not opted in / blocked')),el('p','Signup WhatsApp consent: '+(t.signupWhatsAppOptIn?t.signupWhatsAppOptIn.granted?'Opted in · '+time(t.signupWhatsAppOptIn.recordedAt):'Not opted in · '+time(t.signupWhatsAppOptIn.recordedAt):'Not recorded')));
    if(t.listingOfferClaim)tracking.append(el('p','Listing: '+title(t.listingOfferClaim.status)+' · Starts '+time(t.listingOfferClaim.startsAt)+' · Ends '+time(t.listingOfferClaim.endsAt)));
    if(t.whatsappHandoff&&!t.whatsappHandoff.sentAt&&registrationCode?.id!==p.id&&nbcScope?.uid===t.consultantUid&&nbcScope.manualSenderEnabled&&nbcScope.manualSender===t.whatsappHandoff.sender&&!p.optedOut){
     const recovery=el('form',undefined,'ops-form');check(recovery,'I verified that the original reviewed offer image and caption were sent together from the authorised company account.','confirmed');
     const sent=input(recovery,'Actual sent date and time (South Africa)','actualSentAt','datetime-local');sent.value=new Date(Date.now()+7200000).toISOString().slice(0,16);
     submit(recovery,'Record previously sent offer',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_nbc_registration_invite',{operation:'confirm_whatsapp',id:p.id,revision:p.revision,sender:t.whatsappHandoff.sender,artworkId:t.whatsappHandoff.artworkId,sentConfirmed:d.confirmed==='on',imageConfirmed:d.confirmed==='on',actualSentAt:Date.parse(d.actualSentAt+'+02:00')});await readDetail(p.id,stamp);message('Actual offer send recorded. No repeat sent.','success');}));tracking.append(recovery);
    }
    c.append(tracking);
   }
   let listingPanel=null;
   const listingFocus=focusMessage?.channel==='listing-offer';
   if(!p.seller&&!p.optedOut&&!['not_interested','closed'].includes(p.stage)){
    const invitePanel=card('R1,188 business listing invitation','12 months free · Single-use NBC-linked claim reference · No selling or advertising price in the invitation.');listingPanel=invitePanel;invitePanel.dataset.sendChannel='listing-offer';invitePanel.dataset.sendKind='invitation';
    invitePanel.append(publicListingOfferPreview(listingFocus));
    const eligibleNBC=nbcScope?.reviewedProvinceOnly===true&&p.assignedTo===nbcScope.uid;
    if(!listingOfferReady||!invitesEnabled||!eligibleNBC){
     const reason=!listingOfferReady?'Campaign not active — preview only. No promotional claim reference or send is available.':!eligibleNBC?'Allocate this independently reviewed business to an approved NBC. Only the assigned NBC may issue its reference.':'Invitation issuance is disabled. Ask full Admin to review access.';
     const sample=el('textarea');sample.readOnly=true;sample.rows=6;sample.value=listingInvitationExample(p);sample.setAttribute('aria-label','Listing offer example — not for sending');
     invitePanel.append(el('p',reason,'notice warning'),sample,el('p','No reference has been issued. Do not send the example.','footnote'));
    }else{
    invitePanel.append(el('p','An owner-requested claim does not require marketing opt-in. Sending it by WhatsApp requires separate recorded WhatsApp permission. The reference expires after 14 days.','footnote'));
    const form=el('form',undefined,'ops-form');check(form,'The owner requested their exclusive complimentary listing claim reference.','ownerRequested');
    submit(form,'Generate exclusive claim reference',(d,b)=>perform(root,b,async stamp=>{const r=await api('ops_acquisition_nbc_registration_invite',{id:p.id,revision:p.revision,ownerRequested:d.ownerRequested==='on',requireListingOffer:true});if(serial!==stamp)return;if(typeof r.code!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(r.code)||r.offerDraft?.terms?.campaign!=='teyza-listing-12m-v1'||r.offerDraft.terms.valueCents!==118800||typeof r.offerDraft.caption!=='string'||!r.offerDraft.caption.includes('https://teyza.co.za/claim.html#'+r.code))throw Error('Promotional invitation unavailable. No ordinary referral code will be shown as listing credit.');await readDetail(p.id,stamp);if(serial===stamp){registrationCode={id:p.id,code:r.code,expiresAt:r.expiresAt,offerDraft:r.offerDraft||null};message('Exclusive claim reference prepared. Share only with this business owner.','success');}}));invitePanel.append(form);
    if(registrationCode?.id===p.id){const value=input(invitePanel,'Copy this code for the owner','issuedCode','text',false,30);value.value=registrationCode.code;value.readOnly=true;invitePanel.append(el('p','Expires '+time(registrationCode.expiresAt)+' · Keep private. A new code invalidates the previous unused code.','footnote'),button('Copy registration code',()=>{value.select();if(navigator.clipboard)navigator.clipboard.writeText(value.value).then(()=>message('Code copied.','success'),()=>message('Select and copy the displayed code manually.','info'));}));
     const offer=registrationCode.offerDraft;
     if(offer?.terms?.campaign==='teyza-listing-12m-v1'&&offer.terms.valueCents===118800&&typeof offer.caption==='string'&&offer.caption.includes(registrationCode.code)){
      const caption=el('textarea');caption.readOnly=true;caption.rows=9;caption.value=offer.caption;caption.setAttribute('aria-label','Reviewed listing offer caption');
      const claimLink='https://teyza.co.za/claim.html#'+registrationCode.code;if(offer.caption.includes(claimLink))invitePanel.append(button('Copy exclusive claim link',copyAsset(claimLink,message)));
      invitePanel.append(el('h4','R1,188 business listing offer · 12 months free'),el('p','Use only for this consenting owner. Direct store links are included; no paid selling or advertising pitch. Verify the selected approved campaign artwork separately. Preparing or copying does not record a send.','footnote'),...(p.permissions?.whatsapp?.granted===true?[caption,button('Copy listing offer caption',()=>{caption.select();if(navigator.clipboard)navigator.clipboard.writeText(caption.value).then(()=>message('Offer caption copied. No message sent.','success'),()=>message('Copy the selected caption manually.','info'));})]:[el('p','You may give the owner their requested claim code or link, but the WhatsApp caption is unavailable until their consent is recorded.','footnote')]));
      if(p.permissions?.whatsapp?.granted===true&&!p.optedOut&&nbcScope.manualSenderEnabled&&savedWhatsAppCheck(p.phone)&&/^teyza-listing-offer-[a-z0-9-]{1,60}\.png$/.test(offer.artworkId||'')){
       const sender=nbcScope.manualSender,code=registrationCode.code,artworkId=offer.artworkId,asset='/assets/admin-benefits/'+artworkId;
       const status=el('p','','footnote'),image=el('img');image.src=asset;image.alt='Approved Teyza listing offer artwork';image.style.maxWidth='240px';image.style.width='100%';
       let busy=false;
       async function checkDraft(){
        const res=await fetch(asset,{credentials:'same-origin',redirect:'error',cache:'no-cache'});
        if(!res.ok||res.redirected||!/^image\/png(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw Error('Approved campaign picture unavailable. No send prepared.');
        const blob=await res.blob();
        if(blob.type!=='image/png'||blob.size<=0||blob.size>5*1024*1024)throw Error('Invalid approved campaign artwork.');
        const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
        if(digest!==offer.terms.artworkSha256||!/^2cb3b0dc67e2a1f58129ea659ffe7df0de2a52e92d2b4e8e9886887890631260$/.test(digest))throw Error('Campaign artwork hash does not match the approved original. No offer prepared.');
        const r=await api('ops_acquisition_nbc_registration_invite',{operation:'prepare_whatsapp',id:p.id,revision:p.revision,code,sender});
        const d=r.draft;
        if(d?.purpose!=='listing_offer'||d.sender!==sender||d.recipient!==p.phone||d.artworkId!==artworkId||d.text!==offer.caption)throw Error('Offer changed. Refresh this record.');
        return {d,blob};
       }
       const send=button('Send via WhatsApp — picture + caption',async()=>{
        if(busy)return;const chat=window.open('about:blank','_blank');if(!chat){status.textContent='Allow popups and try again.';return;}chat.opener=null;busy=true;send.disabled=true;
        try{
         const {d,blob}=await checkDraft();if(!invitePanel.isConnected||chat.closed)throw Error('Record changed or chat closed.');
         try{await navigator.clipboard.writeText(d.text);}catch{caption.focus();caption.select();status.textContent='Clipboard unavailable; copy the selected caption manually. ';}
         const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=artworkId;invitePanel.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
         chat.location.replace(savedWhatsAppCheck(d.recipient));status.textContent+='WhatsApp opened for the correct number. Attach the downloaded image and paste the caption before sending. No send is recorded yet.';
        }catch(e){chat.close();status.textContent=e.message||'Unable to prepare the approved offer.';}finally{busy=false;send.disabled=false;}
       });
       const share=button('Share picture and caption (supported devices)',async()=>{
        if(busy)return;busy=true;share.disabled=true;
        try{const {d,blob}=await checkDraft(),payload={files:[new File([blob],artworkId,{type:'image/png'})],text:d.text};if(!navigator.canShare?.(payload))throw Error('Device sharing is unavailable. Use Send via WhatsApp.');await navigator.share(payload);status.textContent='Choose the authorised WhatsApp account and '+d.recipient+'. Verify image and caption before sending.';}
        catch(e){status.textContent=e.message||'Sharing not completed.';}finally{busy=false;share.disabled=false;}
       });
       const log=el('form',undefined,'ops-form');check(log,'I verified the exact offer image and caption were sent together from the authorised company WhatsApp account.','confirmed');
       const sent=input(log,'Actual sent date and time (South Africa)','actualSentAt','datetime-local');sent.value=new Date(Date.now()+7200000).toISOString().slice(0,16);
       submit(log,'Record actual offer send',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_nbc_registration_invite',{operation:'confirm_whatsapp',id:p.id,revision:p.revision,code,sender,artworkId,sentConfirmed:d.confirmed==='on',imageConfirmed:d.confirmed==='on',actualSentAt:Date.parse(d.actualSentAt+'+02:00')});registrationCode=null;await readDetail(p.id,stamp);message('Actual offer send recorded. Delivery is not independently verified.','success');}));
       invitePanel.append(image,send,...(typeof navigator.share==='function'&&typeof navigator.canShare==='function'?[share]:[]),status,log);
      }else invitePanel.append(el('p','WhatsApp offer requires recorded owner opt-in, an approved PNG and your authorised company WhatsApp number.','footnote'));
     }
    }
    }
    c.append(invitePanel);
   }
   if(canOpenSupport()){
    const allocation=el('form',undefined,'ops-form'),consultant=choice(allocation,'Allocate or transfer to NBC','consultantUid',(nbcTeam||[]).filter(n=>n.active&&n.operational!==false&&n.provinces.includes(p.province)).map(n=>n.uid));
    for(const option of consultant.options)option.textContent=nbcTeam.find(n=>n.uid===option.value)?.displayName||option.value;
    if(provenance.addedByNbcUid&&Array.from(consultant.options).some(o=>o.value===provenance.addedByNbcUid))consultant.value=provenance.addedByNbcUid;
    if(!consultant.options.length){allocation.append(el('p','Load the consultant directory and configure an active consultant for this province.','footnote'));consultant.disabled=true;}
    else{
     input(allocation,'Reason for allocation / transfer','note','textarea',true,300);const reviewed=check(allocation,'I independently verified this business address and province for provincial allocation. Record evidence in the reason above.','locationReviewed');reviewed.required=false;check(allocation,'Confirm transfer to this consultant.','confirmed');
     submit(allocation,'Allocate business and responses',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_nbc_assign',{id:p.id,revision:p.revision,consultantUid:d.consultantUid,note:d.note,confirmed:d.confirmed==='on',locationReviewed:d.locationReviewed==='on'});await readDetail(p.id,stamp);message('Business allocated. Existing history retained.','success');}));
    }c.append(allocation);
   }
   const site=safeBusinessWebsite(p.website);if(site)c.append(assetLink('Open business website',site));
   const centralLog=p.outbound?.whatsapp_invitation,centralPilot=waInbox?.introductionIds?.includes(p.id)===true;
   if(centralLog?.source==='nbc_central_intro'){
    const record=card('Official Teyza introduction history','One introduction per recipient; do not resend an uncertain or cancelled message.');
    record.append(el('p','Status: '+title(centralLog.status)+' · '+time(centralLog.acceptedAt||centralLog.updatedAt)),el('p','Consultant: '+centralLog.requestedBy+' · Image: '+centralLog.artworkId,'footnote'),el('p',centralLog.body||''),el('p','Provider acceptance is not delivery. Open the central conversation for signed delivery/read receipts.','footnote'));
    if(waInbox?.items.some(v=>v.id===p.id)){const conversation=button('Open central WhatsApp conversation',()=>perform(root,conversation,async stamp=>{await readWaThread(p.id,stamp);if(serial===stamp)modal=null;}));record.append(conversation);}
    c.append(record);
   }else if(centralPilot&&nbcScope&&!listingFocus&&!listingOfferReady){
    const central=card('Once-off Teyza introduction with image','From +27 79 826 1972 · approved marketing template · one introduction per recipient. No separate WhatsApp account required.');
    const picture=benefitsPictureFor(p.category);
    central.append(publicBenefitsPreview(picture,true));
    if(!p.metaIntroductionConsent||!Number.isSafeInteger(p.metaIntroductionConsent.recordedAt)||Date.now()-p.metaIntroductionConsent.recordedAt>=30*86400000){
     const consent=el('form',undefined,'ops-form');input(consent,'Actual owner opt-in evidence for this Teyza marketing message','note','textarea',true,300);
     check(consent,'The owner explicitly agreed to one marketing image introduction from Teyza’s official WhatsApp number.','confirmed');
     submit(consent,'Record introduction consent',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_nbc_wa_intro_consent',{id:p.id,revision:p.revision,note:d.note,confirmed:d.confirmed==='on'});waIntroPreview=null;await readDetail(p.id,stamp);message('Owner opt-in recorded. No message sent.','success');}));central.append(consent);
    }else{
     central.append(el('p','Introduction opt-in recorded: '+time(p.metaIntroductionConsent.recordedAt),'footnote'));
     const previewButton=button('Review official image introduction',()=>perform(root,previewButton,async stamp=>{
      const draft=await api('ops_acquisition_nbc_wa_intro_preview',{id:p.id,revision:p.revision});
      if(serial!==stamp)return;
      if(draft?.recipient!==p.phone||draft.artworkId!==picture.href.split('/').at(-1)||draft.templateName!=='teyza_nbc_introduction_v1'||typeof draft.body!=='string'||!(/^[a-f0-9]{64}$/.test(draft.reviewHash||''))||!Number.isSafeInteger(draft.estimatedUnitCents)||!draft.budget)throw Error('Unexpected introduction preview. Refresh and review the approved template.');
      waIntroPreview={id:p.id,revision:p.revision,draft};
     }));central.append(previewButton);
     if(waIntroPreview?.id===p.id&&waIntroPreview.revision===p.revision){
      const d=waIntroPreview.draft,fmt=cents=>'R'+(cents/100).toFixed(2);
      const text=el('textarea');text.readOnly=true;text.rows=6;text.value=d.body;text.setAttribute('aria-label','Approved central introduction text');
      central.append(el('p','Recipient: '+d.recipient+' · Estimated charge: '+fmt(d.estimatedUnitCents)),text,el('p','Reply buttons: '+(d.buttons||[]).join(' · ')),el('p','Remaining national pilot reservations: '+d.budget.remainingCount+' · Estimated budget remaining: '+fmt(d.budget.remainingEstimatedCents),'footnote'));
      const sendForm=el('form',undefined,'ops-form');check(sendForm,'I reviewed this recipient, approved image, template, consent and estimated charge. Queue one introduction only.','confirmed');
      submit(sendForm,'Send once-off official introduction',(v,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_nbc_wa_intro_send',{id:p.id,revision:p.revision,reviewHash:d.reviewHash,confirmed:v.confirmed==='on'});waIntroPreview=null;await loadWaInbox(stamp);await readDetail(p.id,stamp);message('Introduction queued. Check central WhatsApp for provider acceptance and signed receipts.','success');}));
      if(d.budget.canReserve!==true){sendForm.querySelector('button').disabled=true;central.append(el('p','Pilot daily count or estimated budget reached.','notice warning'));}
      central.append(sendForm);
     }
    }c.append(central);
   }
   if(!centralPilot&&waInbox?.handoffIds.includes(p.id)&&!waInbox.items.some(v=>v.id===p.id)){
    const handoff=card('Personalised WhatsApp handoff','Share this link only with the recorded consenting owner, using the existing company-controlled manual WhatsApp account or authorised email. It opens Teyza’s official number; the owner must send the prefilled message.');
    const generate=button('Generate personal WhatsApp link',()=>perform(root,generate,async stamp=>{
     if(!window.confirm('Confirm the business owner agreed to WhatsApp contact and this is their correct number. A new link replaces any previous link.'))return;
     const r=await api('ops_acquisition_nbc_wa_link',{id:p.id,revision:p.revision,confirmed:true});
     if(serial===stamp){const u=new URL(r.url);if(u.origin!=='https://wa.me'||u.pathname!=='/27798261972'||!/^TEYZA NBC [a-f0-9]{48}$/.test(u.searchParams.get('text')||''))throw Error('Unexpected handoff link.');waLink={id:p.id,url:r.url,expiresAt:r.expiresAt};}
    }));handoff.append(generate);
    if(waLink?.id===p.id){
     const messageText='Thank you for your interest in Teyza. To continue with your dedicated consultant, open this link and send the prepared WhatsApp message: '+waLink.url+' . Please do not send passwords, OTPs or banking details.';
     const textBox=el('textarea');textBox.readOnly=true;textBox.rows=5;textBox.value=messageText;handoff.append(textBox,el('p','Expires: '+time(waLink.expiresAt),'footnote'));
     handoff.append(button('Copy handoff message',async()=>{try{await navigator.clipboard.writeText(messageText);message('Handoff copied. No message sent.','success');}catch{ textBox.focus();textBox.select();}}));
    }c.append(handoff);
   }
   const step=growthStep(p),guide=el('section',undefined,'acq-next-step');guide.dataset.tone=step.tone;guide.append(el('small','NEXT RECOMMENDED ACTION'),el('h3',step.label));const guideAction=el('div',undefined,'acq-guide-actions');guide.append(guideAction);c.append(guide);
   const facts=el('div',undefined,'acq-record-facts');
   for(const [label,value] of [['Discovered',time(p.createdAt)],['Registered',time(p.seller?.registeredAt)],['Approval',p.seller?.approved?'Approved':p.seller?title(p.seller.status):'Not registered'],['Approval date',time(p.seller?.approvedAt)],['WhatsApp permission',p.optedOut?'Opted out':p.permissions?.whatsapp?.granted?'Recorded · '+time(p.permissions.whatsapp.recordedAt):'Not recorded'],['Email permission',p.permissions?.email?.granted?'Recorded · '+time(p.permissions.email.recordedAt):'Not recorded']]){const fact=el('div');fact.append(el('small',label),el('strong',value));facts.append(fact);}c.append(facts);
   let manualBox=null,missingPanel=null;
   if(savedWhatsAppCheck(p.phone)&&!p.optedOut){
    const box=el('details',undefined,'acq-message acq-wa-draft');manualBox=box;box.dataset.sendChannel='manual-whatsapp';box.dataset.sendKind='introduction';box.append(el('summary','Manual WhatsApp · introduction / email reminder'));
    box.append(el('p','Use the separate Teyza WhatsApp Business account. A chat link does not select the active account or send anything.','footnote'));
    const purpose=manualNoticePurpose(p)||(!listingFocus&&!listingOfferReady&&!nbcScope?.reviewedProvinceOnly&&!centralPilot&&!priorInvitation(p)&&p.permissions?.whatsapp?.granted===true&&p.manualIntroductionReservation?.status!=='closed_without_send'?'introduction':null);
    for(const entry of Object.values(p.manualWhatsApp||{})){
     const history=el('details',undefined,'field-area-row');
     history.append(el('summary',title(entry.purpose)+' · '+(entry.sentAt?'Staff-confirmed send · delivery unverified':'Chat opened only — not sent')));
     history.append(el('p','Sent '+time(entry.actualSentAt||entry.sentAt)+' · Recorded '+time(entry.recordedAt||entry.sentAt)+' · Consultant '+(entry.sentBy||entry.openedBy||'Not recorded')+' · Sender '+(entry.sentSender||entry.openedSender||entry.sender),'footnote'));
     if(entry.artworkId)history.append(el('p','Image: '+entry.artworkId+' · '+(entry.imageConfirmed?'Staff confirmed attached':'Not verified'),'footnote'));
     if(entry.reviewedCaption)history.append(el('p','Reviewed caption (staff attestation):'),el('p',entry.reviewedCaption));
     box.append(history);
    }
    if(p.manualIntroductionReservation?.status==='reserved')box.append(el('p','Introduction reserved by '+p.manualIntroductionReservation.actorUid+' — not counted as sent. Resume only after verifying the original WhatsApp chat; do not send twice. Ask full Admin to review uncertain sends.','notice warning'));
    if(purpose&&nbcScope&&(!nbcScope.manualSender||nbcScope.manualSenderEnabled!==true))box.append(el('p','Manual introduction unavailable. Ask full Admin to allocate and enable your company WhatsApp account.','notice warning'));
    else if(purpose){
     const form=el('form',undefined,'ops-form'),sender=input(form,'Separate Teyza WhatsApp Business sender','sender','tel',true,40);sender.value=nbcScope?.manualSender||manualSender||p.manualWhatsApp?.[purpose]?.sender||'';sender.readOnly=!!nbcScope;sender.placeholder='+27… (not official Meta number)';
     check(form,'I will use this account and the owner agreed to WhatsApp contact.','senderConfirmed');
     const result=el('div',undefined,'acq-manual-result');result.setAttribute('role','status');
     const prePicture=reviewedBenefitsPicture(p,purpose),preArtwork=prePicture?publicBenefitsPreview(prePicture,true):null;if(preArtwork)box.append(preArtwork);
     box.append(el('p','Enter the separate Teyza WhatsApp Business sender and confirm the recorded owner permission, then prepare the reviewed message. The number-check link does not prefill marketing text.','footnote'));
     submit(form,'Prepare manual WhatsApp',(d,btn)=>{void(async()=>{
      btn.disabled=true;result.replaceChildren(el('p','Checking live permission, email evidence and contact history…','footnote'));
      try{
       const prepared=await api('ops_acquisition_manual_whatsapp',{id:p.id,revision:p.revision,purpose,sender:d.sender,reserveConfirmed:d.senderConfirmed==='on'}),{draft}=prepared;
       if(prepared.reserved===true&&Number.isSafeInteger(prepared.revision)){p.revision=prepared.revision;p.manualIntroductionReservation={status:'reserved',actorUid:nbcScope?.uid,sender:draft.sender};}
       if(!box.isConnected)return;const base=savedWhatsAppCheck(draft?.recipient);
       if(!base||draft.purpose!==purpose||typeof draft.text!=='string'||!savedWhatsAppCheck(draft.sender)||draft.recipient!==p.phone)throw Error('Unexpected manual draft response.');
       if(purpose==='introduction'&&(!prePicture||draft.artworkId!==prePicture.href.split('/').at(-1)))throw Error('Approved introduction image does not match the server draft. Refresh before sending.');
       manualSender=draft.sender;const urls=verifiedWhatsappLinks(draft.recipient,draft.text);let launching=false;
       const launchTo=async href=>{
        if(launching||!box.isConnected)return;
        const win=window.open('about:blank','_blank');
        if(!win){message('Allow popups and try again. No message was sent.','info');return;}
        win.opener=null;launching=true;
        try{
         const current=(await api('ops_acquisition_manual_whatsapp',{id:p.id,revision:p.revision,purpose,sender:draft.sender})).draft;
         if(!box.isConnected||current?.purpose!==purpose||current?.recipient!==draft.recipient||current?.sender!==draft.sender||current?.text!==draft.text||current?.artworkId!==draft.artworkId)throw Error('The draft changed. Refresh this record.');
         if(win.closed)throw Error('The WhatsApp window was closed. Reopen the reviewed draft.');
         win.location.replace(href);
        }catch(error){try{win.close();}catch{}if(box.isConnected)message(error.message||'Current permission could not be verified.','error');}
        finally{launching=false;}
       };
       // Buttons intentionally have no destination href: middle-click or
       // context menus must not bypass the fresh server permission check.
       const launch=button('Open WhatsApp Web — prefilled message',()=>launchTo(urls.web));launch.classList.add('acq-send-wa');
       const launchApp=button('Open WhatsApp app — prefilled message',()=>launchTo(urls.app));
       const preview=el('textarea');preview.readOnly=true;preview.rows=6;preview.value=draft.text;preview.setAttribute('aria-label','Verified manual WhatsApp preview');
       const log=el('form',undefined,'ops-form');check(log,'I verified the actual message was sent from the separate business number.','sentConfirmed');
       const sentTime=input(log,'Actual sent date and time (South Africa)','actualSentAt','datetime-local');sentTime.value=new Date(Date.now()+7200000).toISOString().slice(0,16);
       if(purpose==='introduction')check(log,'I verified the approved Teyza benefits image and reviewed caption were sent together as one message.','imageConfirmed');
       log.append(el('p','This records a staff-confirmed send, not a provider delivery or read receipt. Do not send another introduction if the message is already in WhatsApp.','footnote'));
       submit(log,'Record actual WhatsApp send',(v,sendButton)=>perform(root,sendButton,async stamp=>{await api('ops_acquisition_event',{id:p.id,revision:p.revision,type:'manual_whatsapp_sent',purpose,sender:draft.sender,note:'Consultant confirmed actual manual send in WhatsApp.',confirmed:true,sentConfirmed:v.sentConfirmed==='on',format:purpose==='introduction'?'image_caption':'text',actualSentAt:Date.parse(v.actualSentAt+'+02:00'),...(purpose==='introduction'?{artworkId:draft.artworkId,imageConfirmed:v.imageConfirmed==='on'}:{})});await readDetail(p.id,stamp);}));
       const opened=button('Record chat opened only',()=>perform(root,opened,async stamp=>{await api('ops_acquisition_event',{id:p.id,revision:p.revision,type:'manual_whatsapp_opened',purpose,sender:draft.sender,note:'Administrator confirmed chat opened, not sent.',confirmed:true});await readDetail(p.id,stamp);}));
       opened.disabled=!!p.manualWhatsApp?.[purpose]?.openedAt;
       const revalidate=async()=>{
        const current=(await api('ops_acquisition_manual_whatsapp',{id:p.id,revision:p.revision,purpose,sender:draft.sender})).draft;
        if(!box.isConnected||current?.purpose!==purpose||current?.text!==draft.text||current?.sender!==draft.sender||current?.recipient!==draft.recipient||current?.artworkId!==draft.artworkId)throw Error('Draft changed. Refresh this record.');
       };
       const picture=reviewedBenefitsPicture(p,purpose),copyStatus=el('p','','footnote');copyStatus.setAttribute('role','status');
       if(preArtwork)preArtwork.hidden=true;
       let copyingMessage=false;
       // A picture introduction needs an empty chat, not a second text message.
       async function copyReviewed(download=false,openChat=false){
        let chat=null;
        if(openChat){
         if(copyingMessage||!box.isConnected)return;
         chat=window.open('about:blank','_blank');
         if(!chat){copyStatus.textContent='Allow popups before opening the reviewed chat. No message sent.';return;}
         chat.opener=null;
        }
        if(copyingMessage||!box.isConnected)return;copyingMessage=true;copyMessage.disabled=true;if(copyAndDownload)copyAndDownload.disabled=true;if(openPictureChat)openPictureChat.disabled=true;let checked=false;
        const approvedText=async()=>{await revalidate();checked=true;return new Blob([draft.text],{type:'text/plain'});};
        try{
         if(window.isSecureContext&&navigator.clipboard?.write&&typeof ClipboardItem==='function'){
          const blob=approvedText();blob.catch(()=>{});await navigator.clipboard.write([new ClipboardItem({'text/plain':blob})]);
         }else{await approvedText();await navigator.clipboard.writeText(draft.text);}
         if(box.isConnected)copyStatus.textContent='Message copied. Paste it in WhatsApp if the composer is empty. No message sent.';
        }catch(e){
         if(box.isConnected&&checked){preview.focus();preview.select();copyStatus.textContent='Clipboard unavailable. Press Ctrl+C to copy the selected reviewed text, then paste in WhatsApp.';}
         else if(box.isConnected)copyStatus.textContent=e.message||'Permission could not be verified.';
        }finally{
         if(box.isConnected){
          if(download&&checked&&picture){
           // The PNG is an approved same-origin asset, not a recipient upload.
           const link=assetLink('Download approved picture',picture.href,true);link.removeAttribute('target');
           link.download=picture.href.split('/').at(-1);result.append(link);link.click();link.remove();
           copyStatus.textContent+=' Attach the downloaded PNG in WhatsApp and paste the reviewed text as its caption.';
          }
          if(chat&&checked&&picture&&!chat.closed){
           chat.location.replace(base);
           copyStatus.textContent+=' WhatsApp opened for the reviewed recipient. Attach the picture and paste the caption before pressing Send.';
          }
          copyMessage.disabled=false;if(copyAndDownload)copyAndDownload.disabled=false;if(openPictureChat)openPictureChat.disabled=false;
         }
         if(chat&&(!checked||!box.isConnected||!picture))try{chat.close();}catch{}
         copyingMessage=false;
        }
       }
       const copyMessage=button('Copy reviewed message',()=>copyReviewed());
       const copyAndDownload=picture?button('Copy message & download picture',()=>copyReviewed(true)):null;
       const openPictureChat=picture?button('Send via WhatsApp — picture + caption',()=>copyReviewed(true,true)):null;
       // Native sharing cannot choose an account or recipient or prove a send.
       const shareStatus=el('p','','footnote');shareStatus.setAttribute('role','status');
       let sharing=false;
       const nativeShare=picture&&typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&typeof File==='function'?button('Share picture and caption (device share)',async()=>{
        if(sharing||!box.isConnected)return;
        sharing=true;nativeShare.disabled=true;
        shareStatus.textContent='Checking the reviewed recipient and preparing the picture…';
        try{
         const blob=await approvedBenefitsBlob(picture,revalidate);
         if(!box.isConnected)return;
         const files=[new File([blob],draft.artworkId,{type:'image/png'})],payload={files,text:draft.text};
         if(!navigator.canShare(payload)){shareStatus.textContent='This device cannot share the picture and caption together. Use Send via WhatsApp — picture + caption.';return;}
         await navigator.share(payload);
         if(box.isConnected)shareStatus.textContent='Device sharing opened, not verified sent. Choose the correct company WhatsApp account and recipient '+draft.recipient+'. Check the image caption; if missing, copy the reviewed message.';
        }catch(e){
         if(box.isConnected)shareStatus.textContent=e?.name==='AbortError'?'Sharing cancelled. No send recorded.':'Device sharing unavailable or permission changed. Use the reviewed WhatsApp picture workflow instead.';
        }finally{sharing=false;if(box.isConnected)nativeShare.disabled=false;}
       }):null;
       if(openPictureChat)openPictureChat.classList.add('acq-send-wa');
       result.replaceChildren(el('p','From '+draft.sender+' · To '+draft.recipient,'footnote'),el('p',purpose==='introduction'?'Send one image with its caption: use Send via WhatsApp — picture + caption to copy the reviewed text, download the approved PNG and open the correct empty chat. Attach the PNG and paste the text in the image caption. Where device sharing is available, you can also share both together. Verify the account, recipient, image and caption before pressing Send. Do not send the prefilled text separately.':'Open the prefilled link and paste the reviewed text if WhatsApp drops it. Return to the same results without starting a new search.','footnote'),preview,...(openPictureChat?[openPictureChat]:[]),...(nativeShare?[nativeShare,shareStatus]:[]),copyMessage,...(copyAndDownload?[copyAndDownload]:[]),copyStatus,launch,launchApp,...(picture?[renderBenefitsPicture(picture,revalidate,message)]:[]),el('p','The older prefilled text links do not attach a picture. Use the picture route for an image introduction. Sign into the authorised company account, confirm the recipient, and review the actual image caption before sending. Opening or sharing a chat is not a sent message.','footnote'),opened,log);
      }catch(e){if(box.isConnected){result.textContent=e.message||'Manual draft unavailable.';onError(e);}}finally{if(box.isConnected)btn.disabled=false;}
     })();});box.append(form,result);
    }else box.append(el('p','No manual introduction or verified email reminder is due. Obtain permission or review history and Zoho status.','footnote'));
    c.append(box);
   }
   if(canOpenSupport()&&p.manualIntroductionReservation?.status==='reserved'){
    const review=card('Review reserved introduction','Inspect the original company WhatsApp chat. Do not clear an uncertain send or permit an automatic repeat introduction.');
    const form=el('form',undefined,'ops-form');input(form,'Admin review evidence','note','textarea',true,500);check(form,'I verified the original conversation and no introduction was sent. Close the reservation without a send.','confirmed');
    submit(form,'Close reviewed unsent reservation',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_event',{id:p.id,revision:p.revision,type:'manual_whatsapp_reservation_review',note:d.note,confirmed:d.confirmed==='on',noSendConfirmed:d.confirmed==='on'});await readDetail(p.id,stamp);message('Reservation closed without a send. History retained; no automatic retry.','success');}));review.append(form);c.append(review);
   }
   if(p.manualWhatsApp?.introduction?.sentAt){
    const responseCard=card('Manual WhatsApp response & opt-in','Record what the owner actually said in the original company WhatsApp conversation. Interest alone is not consent to send further messages.');
    const intro=p.manualWhatsApp.introduction;
    responseCard.append(el('p','Introduction sent by '+(nbcTeam?.find(v=>v.uid===intro.sentBy)?.displayName||intro.sentBy||'Unknown')+' · '+intro.sentSender+' · '+time(intro.actualSentAt||intro.sentAt),'footnote'));
    if(p.manualIntroductionResponse){const v=p.manualIntroductionResponse;responseCard.append(el('p','Last recorded response: '+title(v.response)+' · '+time(v.actualResponseAt)),el('p','Recorded by '+(nbcTeam?.find(n=>n.uid===v.recordedBy)?.displayName||v.recordedBy)+' · '+(v.centralOptIn?'Central assistance opt-in recorded':'No new central opt-in'),'footnote'),el('p',v.note||''));}
    if(p.centralHandoffConsent?.granted)responseCard.append(el('p','Official Teyza assistance permission recorded · '+time(p.centralHandoffConsent.recordedAt),'footnote'));
    if(!p.optedOut&&intro.recipient===p.phone&&(!nbcScope||nbcScope.manualSenderEnabled&&nbcScope.manualSender===intro.sentSender)){
     const f=el('form',undefined,'ops-form'),outcome=choice(f,'Actual WhatsApp response','response',['interested','needs_help','other_response','declined','stop']);
     const actual=input(f,'Actual response date and time (SAST)','actualResponseAt','datetime-local');actual.value=new Date(Date.now()+7200000).toISOString().slice(0,16);
     input(f,'Actual response evidence / relevant summary','note','textarea',true,500);
     const opt=check(f,'The owner explicitly agreed to continue assistance on the official Teyza WhatsApp number.','centralOptIn');opt.required=false;
     const proof=input(f,'Evidence of permission for official-number assistance','centralConsentNote','textarea',false,300);
     function sync(){const allowed=['interested','needs_help'].includes(outcome.value);if(!allowed)opt.checked=false;opt.disabled=!allowed;proof.required=allowed&&opt.checked;proof.disabled=!proof.required;proof.parentElement.hidden=!proof.required;}outcome.onchange=opt.onchange=sync;sync();
     check(f,'I verified this actual response in the original WhatsApp conversation.','confirmed');
     submit(f,'Record WhatsApp response',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_event',{id:p.id,revision:p.revision,type:'manual_whatsapp_response',response:d.response,actualResponseAt:Date.parse(d.actualResponseAt+'+02:00'),note:d.note,centralOptIn:d.centralOptIn==='on',centralConsentNote:d.centralConsentNote||'',confirmed:d.confirmed==='on',responseConfirmed:d.confirmed==='on'});await loadWaInbox(stamp);await readDetail(p.id,stamp);message('Owner response recorded. '+(d.centralOptIn==='on'?'Personalised central assistance link can be prepared for an eligible pilot business.':'No central assistance opt-in inferred.'),'success');}));responseCard.append(f);
    }else if(!p.optedOut)responseCard.append(el('p','Ask full Admin to verify the original conversation and account allocation.','footnote'));
    c.append(responseCard);
   }
   if(!p.optedOut&&(!p.phone||!p.email||!p.website)){
    const missing=el('details',undefined,'acq-secondary');missingPanel=missing;missing.append(el('summary','Add missing contact details'));
    const form=el('form',undefined,'ops-form');
    if(!p.phone){input(form,'Confirmed phone or WhatsApp number','phone','tel',false,40);const t=choice(form,'Number type','phoneKind',['unconfirmed','whatsapp_only']);t.options[0].textContent='Phone / WhatsApp not yet confirmed';t.options[1].textContent='Confirmed WhatsApp only';}
    if(!p.email)input(form,'Confirmed business email','email','email',false,254);
    if(!p.website)input(form,'Confirmed business website','website','url',false,500);
    input(form,'Independent source / evidence','note','textarea',true,500);
    check(form,'I independently confirmed these details and Teyza may retain them. No contact permission is inferred.','authorisedSource');
    submit(form,'Save contact details',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_event',{id:p.id,revision:p.revision,type:'contact_update',note:d.note,phone:d.phone||'',phoneKind:d.phoneKind||'unconfirmed',email:d.email||'',website:d.website||'',authorisedSource:d.authorisedSource==='on',confirmed:true});await readDetail(p.id,stamp);if(serial===stamp)message('Contact details saved. No message sent.','success');}));
    missing.append(form);c.append(missing);
   }
   if(p.geographyNeedsReview){
    const geo=el('details',undefined,'acq-secondary');geo.append(el('summary','Complete official township allocation'));
    const form=el('form',undefined,'ops-form'),pr=choice(form,'Province','province',['',...provinces]);pr.required=true;pr.options[0].textContent='Select province';pr.value=p.province||'';
    const municipality=input(form,'Municipality','municipality','text',true,100),township=input(form,'Township / area','township','text',true,120);municipality.value=p.municipality||'';township.value=p.township||p.area||'';
    attachOfficialReference(form,pr,municipality,township);
    input(form,'Source / confirmation note','note','textarea',true,500);check(form,'I confirmed this business location.','geographyConfirmed');
    submit(form,'Save geographic allocation',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_event',{id:p.id,revision:p.revision,type:'geography_update',province:d.province,municipality:d.municipality,township:d.township,localityId:d.localityId,note:d.note,geographyConfirmed:d.geographyConfirmed==='on',confirmed:true});await readDetail(p.id,stamp);}));
    geo.append(form);c.append(geo);
   }
   c.append(el('strong',p.optedOut?'DO NOT CONTACT':channels.map(x=>title(x)+': '+(p.permissions?.[x]?.granted?'permission recorded':'not recorded')).join(' · ')));
   if(p.seller)c.append(el('p','Linked seller '+p.seller.uid+' · '+title(p.seller.status)+' · '+(p.seller.listed?'Listed':'Listing not confirmed')+'. This workspace does not approve sellers.'),el('p',p.seller.paidMembership?'Verified paid seller membership':p.seller.sellingAccess?'Selling access — not paid':'No verified paid seller membership'),el('p','Active paid campaigns: '+(p.seller.activePaidCampaigns||0)+' · Unpaid/review campaigns: '+(p.seller.unpaidCampaigns||0)+' · Reconciliation required: '+(p.seller.advertisingReview||0),'footnote'));
   const update=el('form',undefined,'ops-form');
   const types=p.optedOut?['progress','response','app_download','help_requested','help_replied','help_resolved']:['progress','permission','contact','response','app_download','opt_out','help_requested','help_replied','help_resolved',...(p.seller?.status==='approved'?['commercial_interest']:[])];
   const kind=choice(update,'Record activity','type',types);
   const channel=choice(update,'Channel','channel',p.phoneKind==='whatsapp_only'?['email','whatsapp']:channels);
   const response=choice(update,'Actual owner response','response',['interested','needs_help','declined','other_response']);
   const download=check(update,'The owner confirmed an actual app download (not a link click).','ownerConfirmedDownload');
   const interest=choice(update,'Owner commercial interest','interest',['advertising','selling','both','not_now']);
   const consent=check(update,'Owner explicitly opted in to this channel.','ownerOptIn');
   const stage=choice(update,'Onboarding stage','stage',stages);stage.value=p.stage;
   const follow=input(update,'Next follow-up date (SAST)','followup','date',false);
   if(p.nextFollowUpAt)follow.value=new Date(p.nextFollowUpAt+7200000).toISOString().slice(0,10);
   input(update,'Activity note / consent evidence (no sensitive documents or credentials)','note','textarea',true,500);
   check(update,'I confirm this records an actual event. No message will be sent.','confirmed');
   function configure(){
    const isContact=['permission','contact','help_requested'].includes(kind.value),isProgress=kind.value==='progress';
    for(const [i,show] of [[channel,isContact],[consent,kind.value==='permission'],[stage,isProgress],[follow,isProgress&&!p.optedOut],[response,kind.value==='response'],[download,kind.value==='app_download'],[interest,kind.value==='commercial_interest']]){i.parentElement.hidden=!show;i.disabled=!show;}
   }kind.onchange=configure;configure();
   submit(update,'Save activity',(d,b)=>perform(root,b,async stamp=>{
    const request={id:p.id,revision:p.revision,type:d.type,note:d.note,confirmed:d.confirmed==='on'};
    if(['permission','contact','help_requested'].includes(d.type)){request.channel=d.channel;request.ownerOptIn=d.ownerOptIn==='on';}
    if(d.type==='progress'){request.stage=d.stage;request.nextFollowUpAt=d.followup?Date.parse(d.followup+'T09:00:00+02:00'):null;}
    if(d.type==='response')request.response=d.response;
    if(d.type==='app_download')request.ownerConfirmedDownload=d.ownerConfirmedDownload==='on';
    if(d.type==='commercial_interest')request.interest=d.interest;
    await api('ops_acquisition_event',request);await readDetail(p.id,stamp);if(serial===stamp)message('Activity saved. No message sent.','success');
   }));
   const activityPanel=el('details',undefined,'acq-secondary');activityPanel.append(el('summary','Record contact permission, follow-up or support activity'),update);
   const linkPanel=el('details',undefined,'acq-secondary');linkPanel.append(el('summary','Link existing registered business'));
   if(!p.seller){
    const link=el('form',undefined,'ops-form');link.append(el('h4','Link an existing seller account'),el('p','Find the exact seller UID in Business accounts. Confirm the business owner identifies this account; registration and verification stay with the owner.','footnote'));
    input(link,'Existing seller UID','sellerUid','text',true,128);
    check(link,'Owner confirmed this exact business account.','ownerConfirmed');
    submit(link,'Link seller account',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_link',{id:p.id,revision:p.revision,sellerUid:d.sellerUid,ownerConfirmed:d.ownerConfirmed==='on'});await readDetail(p.id,stamp);if(serial===stamp)message('Seller account linked. No approval changed.','success');}));linkPanel.append(link);
   }
   const direct=card('Send a message','Zoho Mail · Review recipient and content before queueing. Provider acceptance is not delivery. Meta approval welcomes remain in the existing WhatsApp delivery workspace.');direct.classList.add('acq-communications');
   const refreshStatus=button('Refresh send history',()=>perform(root,null,stamp=>readDetail(p.id,stamp)));direct.append(refreshStatus);
   for(const channel of ['email']){
    const block=el('section',undefined,'acq-channel '+(channel==='email'?'acq-email':'acq-whatsapp'));block.append(el('h4',channel==='email'?'Email · Zoho Mail':'WhatsApp · Business Platform'));
    const destination=channel==='email'?p.email:p.phone;block.append(el('p','Recipient: '+(destination||'Not recorded'),'footnote'));
    for(const kind of ['invitation','welcome','membership']){
     const job=p.outbound?.[channel+'_'+kind],legacy=channel==='email'&&p.emailHistory?.[kind];
     const label=kind==='invitation'?'Invite to Teyza':kind==='welcome'?'Welcome to Teyza':'Membership invitation';
     const wrap=el('details',undefined,'acq-message');wrap.dataset.sendChannel=channel;wrap.dataset.sendKind=kind;wrap.append(el('summary',label+(job?' · '+title(job.status):legacy?' · recorded sent':'')));
     if(job||legacy){const state=job?.status||legacy.status;wrap.append(el('p','Status: '+title(state)+' · '+time(job?.acceptedAt||job?.updatedAt||legacy?.sentAt),'acq-status'));if(job&&(['sending','review_required','cancelled'].includes(state)||(state==='queued'&&Date.now()-job.updatedAt>600000)))wrap.append(el('p','Do not resend blindly. Review the provider and recorded status.','footnote'));block.append(wrap);continue;}
     const permitted=communicationPermitted(p,channel,kind);
     if(!permitted){wrap.append(el('p','Check recorded consent, recipient and business account eligibility first.','footnote'));block.append(wrap);continue;}
     const enabled=communications[channel]?.[kind]===true;
     const draft=channel==='email'?emailText(kind,p):{body:whatsappText(kind,p)};
     const preview=el('textarea');preview.readOnly=true;preview.rows=channel==='email'?12:5;preview.value=(draft.subject?'Subject: '+draft.subject+'\n\n':'')+draft.body;preview.setAttribute('aria-label',channel+' '+kind+' send preview');wrap.append(preview);
     if(!enabled)wrap.append(el('p','Direct '+channel+' not configured for this message. Connect the approved provider first.','footnote'));
     const form=el('form',undefined,'ops-form');const confirmed=check(form,'I reviewed the recipient and message. Send this one message.','confirmed');
     submit(form,channel==='email'?'Send email':'Send WhatsApp',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_send',{id:p.id,revision:p.revision,channel,kind,confirmed:d.confirmed==='on'});await readDetail(p.id,stamp);if(serial===stamp)message('Message queued. Refresh send history for provider status.','success');}));
     if(!enabled){confirmed.disabled=true;form.querySelector('button').disabled=true;}
     wrap.append(form);block.append(wrap);if(kind==='invitation'&&!p.seller&&permitted)wrap.open=true;
    }
    direct.append(block);
   }
   const directPanel=el('details',undefined,'acq-secondary acq-channel-panel');directPanel.append(el('summary','Zoho email · introduction / registration welcome / membership'),direct);c.append(directPanel,activityPanel);if(!p.seller)c.append(linkPanel);
   const mailPanel=card('Business email desk','Manual Zoho · Requested training and supported fallback. Verify actual sent records; do not duplicate a queued or recorded direct send.');
   const zoho=el('a','Open Zoho Workplace','button quiet');zoho.href='https://workplace.zoho.com/';zoho.target='_blank';zoho.rel='noopener noreferrer';mailPanel.append(zoho);
   for(const kind of ['invitation','welcome','onboarding_guide']){
    const entry=p.emailHistory?.[kind]||p.outbound?.['email_'+kind],box=el('section',undefined,'panel ops-card');box.dataset.emailKind=kind;box.append(el('h4',kind==='invitation'?'Business invitation':kind==='welcome'?'Registration welcome':'Requested onboarding and training guide'));
    if(entry){box.append(el('p','Recorded status: '+title(entry.status)+' · '+time(entry.sentAt||entry.updatedAt),'footnote'));mailPanel.append(box);continue;}
    const allowed=emailDraftAllowed(kind,p);
    if(!allowed){box.append(el('p',kind==='invitation'?'Record email consent first. Prior outreach, opt-out or registration blocks another initial invitation.':'Link the genuine registered seller first. Its owner email must match this record.','footnote'));mailPanel.append(box);continue;}
    const draft=emailText(kind,p),compose=el('textarea');compose.rows=14;compose.readOnly=true;compose.value='Subject: '+draft.subject+'\n\n'+draft.body;compose.setAttribute('aria-label',kind+' email draft');box.append(el('p','Recipient: '+p.email),compose,button('Copy '+kind+' email',async()=>{compose.focus();compose.select();try{await navigator.clipboard.writeText(compose.value);message('Draft copied; nothing sent.','success');}catch{message('Draft selected. Use Ctrl+C.','info');}}));
    const log=el('form',undefined,'ops-form');
    input(log,'Actual sent date and time (SAST)','sentAt','datetime-local');
    input(log,'Zoho Sent reference (message ID or subject/reference)','reference','text',true,180);
    input(log,'Sent record note','note','textarea',true,500);
    check(log,'I checked the matching recipient and message in Zoho Sent.','sentConfirmed');
    if(kind==='onboarding_guide')check(log,'The owner requested this onboarding / training guide and agreed to email contact.','ownerRequestedGuide');
    submit(log,'Record '+kind+' sent',(d,b)=>perform(root,b,async stamp=>{await api('ops_acquisition_event',{id:p.id,revision:p.revision,type:'email_sent',kind,sentAt:Date.parse(d.sentAt+'+02:00'),reference:d.reference,note:d.note,sentConfirmed:d.sentConfirmed==='on',ownerRequestedGuide:d.ownerRequestedGuide==='on',confirmed:true});await readDetail(p.id,stamp);if(serial===stamp)message('Email history saved. Delivery not verified.','success');}));
    box.append(log);mailPanel.append(box);
   }
   const manual=el('details',undefined,'acq-secondary');manual.append(el('summary','Manual Zoho mail and Sent records'),mailPanel);c.append(manual);
   const help=card('Business help and support','Record owner-initiated requests, actual responses and resolutions using the activity form. Marketing opt-out does not prevent responding to a genuine support request.');
   help.append(el('p',p.help?'Current request: '+title(p.help.state)+' · '+title(p.help.channel)+' · Updated '+time(p.help.updatedAt):'No onboarding help request logged.'));
   for(const ticket of detail.support||[]){const line=el('div',undefined,'field-area-row');line.append(el('strong',ticket.subject),el('span',title(ticket.status)+' · '+time(ticket.updatedAt)));help.append(line);}
   if(detail.moreSupport)help.append(el('p','Additional linked support cases exist. Open the support inbox.','footnote'));
   if(canOpenSupport())help.append(button('Open seller support inbox',()=>openSupport?.(p.name)));
   if(p.help?.channel==='email'&&p.help.state!=='resolved'&&p.email){
    const text='Dear '+oneLine(p.name)+' Team,\n\nThank you for contacting Teyza support. Please tell us which step you need help with, without sending passwords or verification codes.\n\nTeyza Business Support Team\nhttps://teyza.co.za/support.html';
    help.append(button('Copy requested support email',copyAsset(text,message)),assetLink('Open Zoho Workplace','https://workplace.zoho.com/'),el('p','Record the actual reply or resolution in the activity form after sending.','footnote'));
   }
   const helpPanel=el('details',undefined,'acq-secondary');helpPanel.append(el('summary','Business support and linked cases'),help);c.append(helpPanel);
   function reveal(node){if(!node)return;for(let n=node;n;n=n.parentElement)if(n.tagName==='DETAILS')n.open=true;node.scrollIntoView({block:'nearest'});}
   function recordActivity(type,preferredChannel){kind.value=type;configure();if(preferredChannel&&Array.from(channel.options).some(o=>o.value===preferredChannel))channel.value=preferredChannel;reveal(activityPanel);}
   const directions={blocked:'Marketing is blocked. Only respond to genuine owner-requested support.',details:'Confirm contact details independently or arrange a field visit.',permission:'Introduce Teyza through a suitable permission request, owner enquiry or field visit. A public number is not WhatsApp opt-in.',manual:'Prepare one manual message and confirm the actual send.',email:'Use Zoho or verified Zoho Sent evidence. A queued email is not proof of sending.',guide:'When the owner requests training, prepare the guide and verify it in Zoho Sent. Then notify them on WhatsApp if permitted.',response:'Record what the owner actually said.',download:'Show the official app and guide. Confirm download only when the owner confirms it.',link:'Confirm the exact registered app account with its owner.',account:'Check the actual account and verification status.',approved:'Use the existing approved Meta welcome workflow and eligible commercial options. No automatic acquisition send is enabled here.',support:'Continue helping the owner with advertising, eligible selling and account support.'};
   guide.insertBefore(el('p',directions[step.id]||'Open the current record before acting.','footnote'),guideAction);
   if(step.id==='permission')guideAction.append(button('Record owner opt-in',()=>recordActivity('permission',p.phone?'whatsapp':'email')));
   if(step.id==='details'&&missingPanel)guideAction.append(button('Confirm business contact details',()=>reveal(missingPanel)));
   if(step.id==='manual'&&listingPanel&&(listingFocus||listingOfferReady||nbcScope?.reviewedProvinceOnly))guideAction.append(button('Review R1,188 listing invitation',()=>reveal(listingPanel)));
   else if(step.id==='manual'&&manualBox)guideAction.append(button('Prepare manual message',()=>reveal(manualBox)));
   if(step.id==='response')guideAction.append(button('Record owner response',()=>recordActivity('response')));
   if(step.id==='download')guideAction.append(button('Confirm owner download',()=>recordActivity('app_download')));
   if(step.id==='link')guideAction.append(button('Link existing app account',()=>reveal(linkPanel)));
   if(step.id==='email')guideAction.append(button('Review Zoho email',()=>reveal(direct.querySelector('[data-send-kind="'+step.kind+'"]')||directPanel)));
   if(step.id==='guide'){guideAction.append(button('Prepare requested training email',()=>reveal(mailPanel.querySelector('[data-email-kind="onboarding_guide"]')||manual)),button('Continue without optional guide',()=>recordActivity('app_download')));}
   if(['blocked','support'].includes(step.id))guideAction.append(button('Open support',()=>reveal(helpPanel)));
   if(['account','approved'].includes(step.id))guideAction.append(button('View business accounts',()=>{close.click();document.querySelector('[data-admin-view="sellers"]')?.click();}));
   if(step.id==='approved'){guideAction.append(button('Official Meta welcome / support',()=>{close.click();document.querySelector('[data-admin-view="whatsapp"]')?.click();}));if(kind.querySelector('option[value="commercial_interest"]'))guideAction.append(button('Record commercial interest',()=>recordActivity('commercial_interest')));}
   if(!p.optedOut&&['manual','email','guide','download','approved','support'].includes(step.id))guide.append(button('Artwork & training resources',()=>{panels.assets.querySelector('details').open=true;open('assets');}));
   if(step.id==='manual'&&manualBox&&!listingFocus&&!listingOfferReady&&!nbcScope?.reviewedProvinceOnly)manualBox.open=true;
   if(step.id==='guide')manual.open=true;
   if(step.id==='email'){directPanel.open=true;const target=direct.querySelector('[data-send-kind="'+step.kind+'"]');if(target)target.open=true;}
   const journey=el('ol',undefined,'acq-journey-list');
   for(const [label,complete] of [['Contact details identified',!!(p.phone||p.email)],['Owner permission recorded',!!(p.permissions?.email?.granted||p.permissions?.whatsapp?.granted)&&!p.optedOut],['Introduction / contact recorded',outreachRecorded(p)],['Owner response recorded',!!p.response],['Owner-confirmed app download',!!p.downloadConfirmedAt],['Genuine linked registration',!!p.seller&&p.seller.status!=='review_required'],['Business approved',p.seller?.approved===true],['Verified paid advertising or membership',!!(p.seller?.paidMembership||p.seller?.activePaidAdvertising)]]){const li=el('li',label);li.dataset.complete=String(complete);journey.append(li);}
   c.append(el('h3','Business journey'),journey);
   const history=el('details',undefined,'acq-secondary');history.append(el('summary','Recent activity history'));
   for(const e of detail.events||[]){const row=el('div',undefined,'field-area-row');row.append(el('strong',title(e.type)),el('span',time(e.createdAt)+' · '+e.actorUid),el('p',[e.channel?title(e.channel):'',e.purpose?title(e.purpose):'',e.sender?'Sender '+e.sender:'',e.note||''].filter(Boolean).join(' · ')));history.append(row);}
   if(detail.moreEvents)history.append(el('p','Showing the latest 25 events; older records remain stored.','footnote'));
   c.append(history);panels.business=c;
  }
  workspace.append(dialog);root.append(workspace);mount();if(['sentWhatsapp','manualVoucher'].includes(modal))void loadVoucherQueue();
 }
 return {clear,refresh,render,openRegistered};
}
