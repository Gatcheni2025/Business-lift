'use strict';
// Pricing policy for the requested agent-assisted path. This projection
// is not a payment API: approval alone never charges a saved card.
const tiers=Object.freeze({listing:5900,plus:9900});
function activationOffer({approval,tier,paid=false,activationPending=false}={}){
 if(!Object.hasOwn(tiers,tier))throw Error('Unknown membership.');
 if(approval!=='approved')return {state:'awaiting_approval',canActivate:false,cents:0};
 if(paid===true)return {state:'active',canActivate:false,cents:0};
 if(activationPending===true)return {state:'payment_pending',canActivate:false,cents:tiers[tier]};
 return {state:'approved_awaiting_activation',canActivate:true,cents:tiers[tier],currency:'ZAR',renewalCents:tiers[tier]};
}
function activationRequest({verifiedOwner,record,consent,expectedCents}){
 const offer=activationOffer(record);
 if(verifiedOwner!==true||consent!==true||!offer.canActivate||offer.cents!==expectedCents)throw Error('Activation not authorised.');
 return {tier:record.tier,cents:offer.cents,currency:'ZAR',requireOwnerCardConsent:true};
}
module.exports={activationOffer,activationRequest};
