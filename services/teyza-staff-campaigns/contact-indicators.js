/* Contact indicators shared by Business Acquisition rows and the composer.
 * Pure display logic: no provider calls, consent changes or message dispatch.
 * The adapter must supply scoped, authoritative contact data for the same place.
 */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports) module.exports=api;
 else root.TeyzaContactIndicators=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const item=(label,tone)=>({label,tone});
 const addressPattern=/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+\.[a-z]{2,63}$/i;
 const known=v=>typeof v==='string'||v===null;
 const text=v=>typeof v==='string'?v.trim():'';
 const hasEmail=v=>text(v).length<=254&&addressPattern.test(text(v));
 const hasNumber=v=>/^\+?[0-9]{7,15}$/.test(text(v).replace(/[\s().-]/g,''));
 const emailStatuses={
   ready:['Ready to send','success'],
   permission_required:['Email permission required','warning'],
   checking:['Checking email status','neutral'],
   attempting:['Sending email','warning'],
   accepted:['Submitted to Zoho','warning'],
   confirmed_sent:['Email sent','success'],
   recorded:['Email sent (recorded)','success'],
   locked:['Email already recorded','neutral'],
   unconfirmed:['Email verification required','warning'],
   blocked:['Email blocked','danger'],
   unavailable:['Email status unavailable','neutral'],
   bounced:['Email bounced','danger'],
   opted_out:['Email opted out','danger']
 };
 function derive(input={}){
   const actions=new Set(Array.isArray(input.actions)?input.actions:[]);
   const email=hasEmail(input.email)?item('Email available','success'):
     known(input.email)?item('Email missing or invalid','danger'):item('Email not checked','neutral');
   // Missing and unknown are not interchangeable. A generic phone number is
   // not evidence that a WhatsApp account exists.
   const waNumber=hasNumber(input.whatsappNumber);
   let whatsapp;
   if(waNumber) whatsapp=input.whatsappVerified===true?
     item('WhatsApp available','success'):item('WhatsApp not verified','warning');
   else if(known(input.whatsappNumber)) whatsapp=item('WhatsApp missing','danger');
   else whatsapp=item('WhatsApp not checked','neutral');
   let delivery;
   if(actions.has('opt_out')) delivery=item('Email opted out','danger');
   else if(Object.prototype.hasOwnProperty.call(emailStatuses,input.emailState))
     delivery=item(...emailStatuses[input.emailState]);
   else if(actions.has('email_sent')) delivery=item('Email sent (recorded)','success');
   else if(input.emailState==='not_sent') delivery=item('Email not sent','neutral');
   else delivery=item('Email status not checked','neutral');
   const whatsappDelivery=actions.has('opt_out')?item('WhatsApp opted out','danger'):
     input.whatsappState==='confirmed_sent'?item('WhatsApp sent','success'):
     actions.has('whatsapp_sent')?item('WhatsApp sent (recorded)','success'):
     input.whatsappState==='not_sent'?item('WhatsApp not sent','neutral'):
     item('WhatsApp status not checked','neutral');
   return {email,whatsapp,emailDelivery:delivery,whatsappDelivery};
 }
 function render(target,input){
   if(!target||!target.ownerDocument) return;
   const doc=target.ownerDocument, model=derive(input);
   const colors={success:'#166534',warning:'#92400e',danger:'#b91c1c',neutral:'#475569'};
   const bg={success:'#f0fdf4',warning:'#fffbeb',danger:'#fef2f2',neutral:'#f1f5f9'};
   const fragment=doc.createDocumentFragment();
   for(const [key,part] of Object.entries(model)){
     const el=doc.createElement('span');
     el.dataset.indicator=key;
     el.textContent=part.label;
     Object.assign(el.style,{display:'inline-flex',alignItems:'center',borderRadius:'6px',padding:'3px 7px',
       fontSize:'12px',fontWeight:'600',lineHeight:'1.4',color:colors[part.tone],backgroundColor:bg[part.tone]});
     fragment.appendChild(el);
   }
   Object.assign(target.style,{display:'flex',gap:'6px',flexWrap:'wrap',alignItems:'center'});
   target.setAttribute('aria-label','Business contact and outreach status');
   target.replaceChildren(fragment);
   return model;
 }
 return Object.freeze({derive,render});
});
