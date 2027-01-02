'use strict';
// Seven-day selling trial policy. Paystack hosted checkout cannot take R0, so the
// card is checked with a refunded R1 authorization and the R99 subscription starts
// when the trial ends. A trial counts as an active membership for the R29 promotion.
const TRIAL_MS=7*86400000,REMINDER_MS=2*86400000,GRACE_MS=3*86400000,AUTH_CENTS=100;
const COMPANY='TEYZA SA (PTY) LTD, registration 2026/826905/07. This receipt is not a VAT invoice.';
const trialRef=v=>typeof v==='string'&&/^TZT-[a-f0-9]{32}$/.test(v);
function trialEnd(started){return started+TRIAL_MS;}
function reminderAt(ends){return ends-REMINDER_MS;}
function graceUntil(failedAt){return failedAt+GRACE_MS;}
function dateLabel(ms){return new Date(ms+2*3600000).toISOString().slice(0,10);}
function mailFooter(){return '\n\n'+COMPANY+'\nNo VAT is charged.';}
function startMail({endsAt}){
 return {subject:'Your Teyza 7-day selling trial has started',
  text:'Your Teyza selling trial is active. R0 is due today after the refunded R1 card check. R99 from '+dateLabel(endsAt)+', cancel anytime before that date and you will not be charged.'+mailFooter()};
}
function reminderMail({endsAt}){
 return {subject:'Your Teyza selling trial ends in 2 days',
  text:'Your Teyza selling trial ends on '+dateLabel(endsAt)+'. R99 from '+dateLabel(endsAt)+', cancel anytime before then to avoid the first payment.'+mailFooter()};
}
function receiptMail({paidAt,reference}){
 return {subject:'Teyza selling receipt R99',
  text:'Teyza received R99 for your selling membership on '+dateLabel(paidAt)+'. Reference '+reference+'.'+mailFooter()};
}
function trialOfferCopy(endsAt){
 return endsAt?'Trial ends '+dateLabel(endsAt)+'. R99 from '+dateLabel(endsAt)+', cancel anytime.':'7-day free trial. R99 from the trial end date, cancel anytime.';
}
module.exports={TRIAL_MS,REMINDER_MS,GRACE_MS,AUTH_CENTS,COMPANY,trialRef,trialEnd,reminderAt,graceUntil,dateLabel,startMail,reminderMail,receiptMail,trialOfferCopy};
