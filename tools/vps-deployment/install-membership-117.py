#!/usr/bin/env python3
"""Teyza membership 117. Compare the actual served release and apply unique changes only.
The embedded text below is generated from the reviewed migration, worker and source diff.
"""
from pathlib import Path
import fcntl, hashlib, os, stat, subprocess, sys, tempfile, time

DATA={
 "public-evidence-gateway.cjs": [
  [
   " if(!x.businessApproved)return result;\n",
   " if(!x.businessApproved)return result;\n if(x.membership&&['listing','plus'].includes(x.membership.tier)){\n  const {tier,cycle,nextDue,renewalCents,paymentState,cancelled,cardOnFile,receipts}=x.membership;\n  result.membership={tier,cycle,nextDue,renewalCents,paymentState,cancelled,cardOnFile,receipts};\n }\n"
  ],
  [
   "    if(finalReady===true&&Object.hasOwn(finalActions,action)){\n",
   "    if(finalReady===true&&action==='billing-cancel'&&exact(body,['membershipAction','confirm'])){\n     if(!['retry','cancel'].includes(body.membershipAction)||body.confirm!==true)return deny(400);\n     const result=(await db.query('SELECT teyza_registration.member_manage($1,$2,$3,$4,$5) AS response',\n       [v.firebaseUid,v.providerId,v.providerSubject,v.email,body.membershipAction])).rows[0]?.response;\n     return result?.status===200?ok(result.result):deny(result?.status===409?409:503);\n    }\n    if(finalReady===true&&Object.hasOwn(finalActions,action)){\n"
  ],
  [
   "     if(!exact(body,membership[action]))return deny(400);\n",
   "     if(action==='membership-choose'&&exact(body,['setupCard'])&&body.setupCard===true){\n      const crypto=require('node:crypto'),ticket=crypto.randomBytes(32).toString('hex');\n      const {rows}=await db.query('SELECT teyza_registration.member_card_ticket($1,$2,$3,$4,$5) AS ok',\n       [v.firebaseUid,v.providerId,v.providerSubject,v.email,crypto.createHash('sha256').update(ticket).digest('hex')]);\n      return rows[0]?.ok===true?ok({ticket}):deny(409);\n     }\n     if(!exact(body,membership[action]))return deny(400);\n"
  ],
  [
   "     const choosing=action==='membership-choose';\n",
   "     const choosing=action==='membership-choose';\n     if(choosing&&['listing','plus'].includes(body.mode)){\n      if(body.reference!==null||body.confirm!==true||body.termsVersion!=='za-membership-59-v1')return deny(400);\n      const chosen=(await db.query('SELECT teyza_registration.membership_select($1,$2,$3,$4,$5,$6,$7) AS response',\n       [...ids,body.mode,body.termsVersion,true])).rows[0]?.response;\n      return chosen?.status===200?ok(chosen.result):deny([400,403,409].includes(chosen?.status)?chosen.status:503);\n     }\n"
  ],
  [
   "     return ok({schema:1,state:x.state,welcomeReference:x.welcomeReference??null,listingMonthlyCents:9900,verificationCents:1000,voucherValueCents:118800,voucherMonths:12,currency:'ZAR',businessApproved:false,membershipActive:false,paymentsEnabled:paymentsReady===true,finalSubmissionEnabled:finalReady===true});\n",
   "     return ok({schema:1,state:x.state,paidPlan:x.paidPlan===true,welcomeReference:x.welcomeReference??null,listingMonthlyCents:9900,verificationCents:1000,voucherValueCents:118800,voucherMonths:12,currency:'ZAR',businessApproved:false,membershipActive:false,paymentsEnabled:paymentsReady===true,finalSubmissionEnabled:finalReady===true});\n"
  ]
 ],
 "admin-public-review-ui-gps-v2.js": [
  [
   "    const summary=[matchingEvidence?.details?.verifiedEmail,row.province,row.mode==='voucher'?'12 months free':row.mode,row.state==='pending_review'?(ready?'Ready for final verification and approval':'Verification required before approval'):row.state.replaceAll('_',' ')].filter(Boolean).join(' · ');\n",
   "    const summary=[matchingEvidence?.details?.verifiedEmail,row.province,row.membership?(row.membership.tier==='plus'?'Business Plus':'Business Listing')+' · '+row.membership.paymentState:row.mode==='voucher'?'12 months free':row.mode,row.state==='pending_review'?(ready?'Ready for final verification and approval':'Verification required before approval'):row.state.replaceAll('_',' ')].filter(Boolean).join(' · ');\n"
  ],
  [
   "    const requested=Array.isArray(row.requestedTeyzaServices)?row.requestedTeyzaServices:null;\n",
   "    function showPayment(parent){\n     const m=row.membership;\n     el('h4',m.tier==='plus'?'Business Plus':'Business Listing',parent);\n     el('p','First payment R59 · R'+m.renewalCents/100+' monthly thereafter · '+m.paymentState.replaceAll('_',' '),parent);\n     el('p',m.cancelled?'Renewal cancelled':m.nextDue?'Payment due '+new Date(m.nextDue).toLocaleDateString('en-ZA'):row.state==='approved'?'Awaiting first payment':'Payment only after approval',parent);\n     for(const r of m.receipts)el('p',new Date(r.paidAt).toLocaleDateString('en-ZA')+' · R'+r.amountCents/100+' · '+r.reference,parent);\n    }\n    if(row.membership)showPayment(card);\n    const requested=Array.isArray(row.requestedTeyzaServices)?row.requestedTeyzaServices:null;\n"
  ],
  [
   "     if(!requested)return;\n",
   "     if(!requested||row.membership)return;\n"
  ],
  [
   "     for(const key of requested)if(Object.hasOwn(names,key))el('p',names[key]+(key==='teyza:listing'?' — '+(row.mode==='voucher'?'12 months free':'listing membership'):' — interest only; separate activation required'),parent);\n",
   "     for(const key of requested)if(!row.membership&&Object.hasOwn(names,key))el('p',names[key]+(key==='teyza:listing'?' — '+(row.mode==='voucher'?'12 months free':'listing membership'):' — interest only; separate activation required'),parent);\n"
  ],
  [
   "     el('p','Sell on Teyza: '+(labels[cr.sellingState]||'Review unavailable'),history);\n",
   "     if(!row.membership)el('p','Sell on Teyza: '+(labels[cr.sellingState]||'Review unavailable'),history);\n"
  ],
  [
   "    el('p',row.mode==='voucher'?'12 months free listing — reserved welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[5]);\n",
   "    if(row.membership){\n     showPayment(guide.panels[5]);\n     if(!row.membership.cardOnFile)guide.require(5,()=>['Owner must verify the card at R0 before approval']);\n     else el('p','Card verified at R0. Approval schedules the first R59 collection.',guide.panels[5]);\n    }\n    else el('p',row.mode==='voucher'?'12 months free listing — reserved welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[5]);\n"
  ],
  [
   "     if(!window.confirm('Approve this business application?'))return;\n",
   "     if(row.membership&&!row.membership.cardOnFile){feedback.textContent='Owner card verification is pending.';return;}\n     if(!window.confirm(row.membership?'Approve this business, notify the owner and collect R59 from the verified card?':'Approve this business application?'))return;\n"
  ]
 ],
 "business-registration-public.html": [
  [
   "<div class=\"offer\"><span>WELCOME OFFER · R1,188 VOUCHER</span><p><s>R99 / month</s></p><strong>R0<small> / month</small></strong><p><b>12 months FREE business listing</b> from approval. Your unique voucher is issued automatically during registration. No card required. No automatic renewal; future paid listing requires your agreement.</p></div>\n",
   "<div class=\"offer\"><span>REGISTER FOR FREE</span><strong>R0 today</strong><p>Choose Business Listing at R59 a month or Business Plus at R59 for the first month and R99 a month thereafter. Pay only after approval.</p></div>\n"
  ]
 ],
 "registration-public-evidence.mjs": [
  [
   " return {billingStatus:async()=>billing(await call('billing-status',{})),cancelBilling:async()=>billing(await call('billing-cancel',{confirm:true})),finalStatus:async()=>final(await call('final-status',{})),entry:{readiness:()=>readiness(true),status:()=>entry('entry-status',{}),save:(details,genuine,consent)=>entry('entry-save',{details,noticeVersion,genuine,consent}),withdraw:()=>entry('entry-withdraw',{confirm:true})},\n evidence:{manualLocation:true,finalApprovalOnly:true,readiness:()=>readiness(false),status:async()=>checkedDraft(await verified('status',{})),upload:async(file,slot,kind,consent)=>checkedDraft(await verified('upload',null,{file,slot,kind,consent})),\n",
   " async function startCard(tier){\n  if(!['listing','plus'].includes(tier))throw Error('Unknown tier');\n  const {ticket}=await call('membership-choose',{setupCard:true});\n  if(!/^[a-f0-9]{64}$/.test(ticket))throw Error('No active card setup');\n  window.location.replace('/membership/card#'+tier+'.'+ticket);\n }\n return {startCard,manageMembership:async membershipAction=>final(await call('billing-cancel',{membershipAction,confirm:true})),billingStatus:async()=>billing(await call('billing-status',{})),cancelBilling:async()=>billing(await call('billing-cancel',{confirm:true})),finalStatus:async()=>final(await call('final-status',{})),entry:{readiness:()=>readiness(true),status:()=>entry('entry-status',{}),save:(details,genuine,consent)=>entry('entry-save',{details,noticeVersion,genuine,consent}),withdraw:()=>entry('entry-withdraw',{confirm:true})},\n evidence:{startCard,manualLocation:true,finalApprovalOnly:true,readiness:()=>readiness(false),status:async()=>checkedDraft(await verified('status',{})),upload:async(file,slot,kind,consent)=>checkedDraft(await verified('upload',null,{file,slot,kind,consent})),\n"
  ],
  [
   " membershipStatus:async()=>membership(await verified('membership-status',{})),chooseMembership:async(mode,reference)=>membership(await verified('membership-choose',{mode,reference,termsVersion:'enhanced-listing-card-verification-v1-20261203',confirm:true})),\n",
   " savePlan:async mode=>{\n  const x=await verified('membership-choose',{mode,reference:null,termsVersion:'za-membership-59-v1',confirm:true});\n  if(x?.tier!==mode||x.registrationCents!==0)throw Error('Plan selection unavailable');\n },membershipStatus:async()=>membership(await verified('membership-status',{})),chooseMembership:async(mode,reference)=>membership(await verified('membership-choose',{mode,reference,termsVersion:'enhanced-listing-card-verification-v1-20261203',confirm:true})),\n"
  ]
 ],
 "registration-public-identity.mjs": [
  [
   "   p.className='teyza-decision-status';evidencePanel.append(p);message('Signed in. Your registration status was loaded.');\n",
   "   p.className='teyza-decision-status';evidencePanel.append(p);message('Signed in. Your registration status was loaded.');\n   if(f.state==='pending_review'&&f.membership?.paymentState==='card_required'){\n    el('page-title').textContent='Complete card verification';\n    p.textContent='R0 today. After your bank confirms your card, refresh here to check your application. If you stopped during setup, wait 10 minutes before retrying.';\n    const setup=document.createElement('button');setup.type='button';setup.className='primary block';setup.textContent='Verify card at R0';\n    setup.onclick=()=>void run(async()=>{try{await createPublicEvidenceApi({session:()=>firebase?.auth.currentUser}).startCard(f.membership.tier);}\n     catch{message('Verification may still be pending. Refresh to check your status.');}});\n    const retry=document.createElement('button');retry.type='button';retry.className='secondary block';retry.textContent='Refresh verification';retry.onclick=()=>window.location.reload();\n    evidencePanel.append(setup,retry);return;\n   }\n"
  ],
  [
   "    try{render(await billingApi.billingStatus());}catch{if(current())status.textContent='Membership billing status is temporarily unavailable. Contact Teyza support.';}\n",
   "    if(f.membership){\n     const showPlan=x=>{\n      if(!current()||!x.membership)return;\n      section.replaceChildren(status);\n      const m=x.membership;\n      const add=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;section.append(n);return n;};\n      status.textContent=(m.tier==='plus'?'Business Plus':'Business Listing')+' · '+(x.membershipActive?'Active':'Approved, awaiting activation');\n      add('p',m.cancelled?'Future payments cancelled.':m.nextDue?'Next payment R'+m.renewalCents/100+' on '+date(new Date(m.nextDue))+'.':'First payment R59. Then R'+m.renewalCents/100+' per month.');\n      const action=(text,fn)=>{const b=add('button',text);b.type='button';b.className='secondary block';b.onclick=()=>void run(async()=>{if(!current())return;b.disabled=true;try{showPlan(await fn());}finally{if(current())b.disabled=false;}});};\n      if(m.paymentState==='checkout'&&/^https:\\/\\/checkout\\.paystack\\.com\\/[a-zA-Z0-9_-]+$/.test(m.checkoutUrl)){\n       const link=add('a','Pay R'+(m.cycle?m.renewalCents/100:59)+' securely with Paystack');link.href=m.checkoutUrl;link.className='primary block';\n      }else if(m.paymentState==='failed')action('Retry with another card',()=>billingApi.manageMembership('retry'));\n      else if(m.paymentState==='review')add('p','Your payment needs a review. Please contact support before paying again.');\n      else if(['queued','processing'].includes(m.paymentState))add('p','Payment is being prepared or verified. Refresh in a minute.');\n      action('Refresh payment status',()=>billingApi.finalStatus());\n      if(!m.cancelled)action('Cancel future payments',()=>window.confirm('Cancel future payments? An existing payment may still complete.')?billingApi.manageMembership('cancel'):Promise.resolve(x));\n      for(const r of m.receipts)add('p','Receipt · '+date(new Date(r.paidAt))+' · R'+r.amountCents/100+' · '+r.reference);\n     };\n     showPlan(f);\n    }else try{render(await billingApi.billingStatus());}catch{if(current())status.textContent='Membership billing status is temporarily unavailable. Contact Teyza support.';}\n"
  ]
 ],
 "registration-real-evidence.mjs": [
  [
   "     onStage(r.state==='approved'?10:9,'status');panelTitle.textContent='Application status';choices.replaceChildren();\n",
   "     onStage(r.state==='approved'?10:9,'status');panelTitle.textContent='Application status';choices.replaceChildren();\n     if(r.state==='pending_review'&&r.membership?.paymentState==='card_required'){\n      panelTitle.textContent='Verify your card · R0 today';\n      message.textContent='Finish registration with Paystack. Only a verified card can go to final approval. No charge or hold today.';\n      button('Verify card at R0',choices,async()=>{\n       try{await api.startCard(r.membership.tier);}catch{message.textContent='Refresh to check verification. If you stopped during card setup, wait 10 minutes before trying again.';}\n      });\n      button('Refresh verification',choices,async()=>showFinal(await api.finalStatus()));\n      return;\n     }\n"
  ],
  [
   "     if(!panel.isConnected)return;savedMembership=m;onStage(8);panelTitle.textContent='Choose your business listing';choices.replaceChildren();\n",
   "     if(!panel.isConnected)return;savedMembership=m;onStage(8);panelTitle.textContent='Choose your business listing';choices.replaceChildren();\n     if(finalOnly&&api.savePlan&&((m.state==='choose_membership'&&!m.welcomeReference)||m.paidPlan)){\n      onStage(8);panelTitle.textContent='Choose your membership';\n      message.textContent='R0 today. Pay only after Teyza approves your business.';\n      const group=el('fieldset',undefined,choices);group.className='teyza-service-options';\n      el('legend','Monthly membership',group);\n      let selected;\n      for(const [tier,title,rate,details] of [\n       ['listing','Business Listing','R59 per month','Verified profile, map visibility, calls and enquiries. Online selling is excluded.'],\n       ['plus','Business Plus','R59 first month, then R99 per month','Everything in Listing, plus online selling, bookings and order management.']]){\n       const label=el('label',undefined,group);\n       label.style.cssText='display:block;border:1px solid #bdd6cb;border-radius:16px;padding:16px;margin:10px 0;cursor:pointer';\n       const radio=el('input',undefined,label);radio.type='radio';radio.name='teyza-plan';radio.value=tier;\n       el('strong',' '+title,label);el('h3',rate,label);el('span',details,label);\n       radio.addEventListener('change',()=>{\n        selected=tier;agree.checked=false;\n        summary.textContent='R59 after approval. Monthly renewal '+(tier==='plus'?'R99':'R59')+'. Advertising is optional and billed separately.';\n       });\n      }\n      const summary=el('p','Select a plan to see your renewal amount.',choices);\n      summary.setAttribute('aria-live','polite');\n      el('p','Next, verify your card with Paystack at R0. We will collect R59 automatically only if Teyza approves your business.',choices);\n      const about=el('textarea',undefined,el('label','About your business',choices));about.maxLength=1000;about.required=true;about.value=serviceDraft.aboutBusiness;\n      about.placeholder='Tell customers what you sell or offer.';about.style.cssText='width:100%;min-height:100px;padding:12px;font:inherit';\n      const agree=check('I confirm my business details and authorise R59 on approval and automatic monthly renewals at the selected rate until I cancel.',choices);\n      button('Continue to card setup · R0 today',choices,async()=>{\n       if(!selected||!agree.checked){message.textContent='Select your membership and confirm the payment terms.';return;}\n       const description=about.value.trim().replace(/\\s+/g,' ');\n       if(description.length<10){message.textContent='Enter at least 10 characters about your business.';about.focus();return;}\n       serviceDraft.aboutBusiness=description;\n       try{\n        await api.savePlan(selected);\n        const services=selected==='plus'?['teyza:listing','teyza:selling']:['teyza:listing'];\n        showFinal(await api.finalSubmit(review.revision,services,description),true);\n       }catch{message.textContent='Submission could not be confirmed. Refresh your status before trying again. No payment was requested.';}\n      });\n      return;\n     }\n"
  ],
  [
   "    message.textContent='Retrieving your free listing offer. No payment will be collected.';\n",
   "    message.textContent='Checking your membership options. Registration is free.';\n"
  ]
 ],
 "042_memberships.sql": "-- Apply atomically with psql -1. No existing card, voucher or subscription is enrolled.\nSET LOCAL lock_timeout='5s';\nSET LOCAL search_path=pg_catalog,teyza_registration,pg_temp;\nCREATE TABLE teyza_registration.memberships (\n intake_id uuid PRIMARY KEY REFERENCES public_membership_intents ON DELETE CASCADE,\n tier text NOT NULL CHECK(tier IN ('listing','plus')),\n terms text NOT NULL CHECK(terms='za-membership-59-v1'),\n agreed_at timestamptz NOT NULL DEFAULT clock_timestamp(),\n approved_at timestamptz, cancelled_at timestamptz,\n cycle integer NOT NULL DEFAULT 0 CHECK(cycle>=0),\n zero_proof text UNIQUE, zero_consent_at timestamptz, zero_verified_at timestamptz,\n due_at timestamptz, authorization_box text, authorization_email text,\n CHECK((authorization_box IS NULL)=(authorization_email IS NULL))\n);\nCREATE TABLE teyza_registration.membership_attempts (\n reference text PRIMARY KEY DEFAULT 'TZM-'||replace(gen_random_uuid()::text,'-',''),\n intake_id uuid NOT NULL REFERENCES memberships ON DELETE RESTRICT,\n cycle integer NOT NULL, cents integer NOT NULL CHECK(cents IN (5900,9900)),\n state text NOT NULL CHECK(state IN ('queued','processing','checkout','paid','failed','review')),\n email text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),\n checked_at timestamptz, checkout_url text, transaction_id text UNIQUE, paid_at timestamptz,\n CHECK((state='paid')=(transaction_id IS NOT NULL AND paid_at IS NOT NULL))\n);\nCREATE UNIQUE INDEX membership_one_collection ON membership_attempts(intake_id,cycle) WHERE state<>'failed';\nCREATE TABLE teyza_registration.membership_events (\n event_key text PRIMARY KEY, intake_id uuid NOT NULL REFERENCES memberships ON DELETE CASCADE,\n kind text NOT NULL CHECK(kind IN ('approved','paid','failed','reminder','cancelled')),\n cents integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), delivered_at timestamptz\n);\nREVOKE ALL ON memberships,membership_attempts,membership_events FROM PUBLIC;\nALTER TABLE public_membership_intents DROP CONSTRAINT public_membership_intents_terms_version_check,\n ADD CONSTRAINT membership_terms_check CHECK(terms_version='enhanced-listing-card-verification-v1-20261203'\n OR (terms_version='za-membership-59-v1' AND mode='card'));\nALTER TABLE public_listing_entitlements DROP CONSTRAINT listing_entitlement_source_check,\n ADD CONSTRAINT listing_entitlement_source_check CHECK(\n (source='voucher' AND voucher_reference IS NOT NULL AND card_payment_id IS NULL) OR\n (source='card' AND voucher_reference IS NULL AND card_payment_id IS NOT NULL) OR\n (source='membership' AND voucher_reference IS NULL AND card_payment_id IS NULL));\n\n-- Keep all evidence, address, history and reviewer checks from the installed functions.\n-- Abort on drift instead of overwriting custom production definitions.\nCREATE FUNCTION pg_temp.change_member_fn(sig regprocedure, anchor text, replacement text)\nRETURNS void LANGUAGE plpgsql AS $$\nDECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');\nBEGIN\n IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM 2 THEN\n  RAISE EXCEPTION 'Membership migration stopped at %: unmatched %',sig,anchor;\n END IF;\n EXECUTE replace(code,anchor,replacement);\nEND $$;\nSELECT pg_temp.change_member_fn('public_membership_status(text,text,text,text)',\n 'PERFORM teyza_registration.ensure_welcome_voucher(who,NULL);','-- Only previously issued welcome vouchers remain eligible.');\nSELECT pg_temp.change_member_fn('final_current_membership(uuid,jsonb)',\n $a$IF p_context->>'reviewState'='pending_review' THEN RETURN false;$a$,\n $a$IF m.terms_version='za-membership-59-v1' THEN\n  RETURN EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=p_intake AND approved_at IS NULL);\n END IF;\n IF p_context->>'reviewState'='pending_review' THEN RETURN false;$a$);\nSELECT pg_temp.change_member_fn('follow_submitted_evidence_review()',\n $a$m.mode IS DISTINCT FROM 'voucher'$a$,\n $a$(m.mode IS DISTINCT FROM 'voucher' AND m.terms_version<>'za-membership-59-v1')$a$);\nSELECT pg_temp.change_member_fn('follow_submitted_evidence_review()',\n $a$OR m.voucher_place_id IS DISTINCT FROM snap->>'placeId'$a$,\n $a$OR (m.mode='voucher' AND m.voucher_place_id IS DISTINCT FROM snap->>'placeId')$a$);\nSELECT pg_temp.change_member_fn('record_final_registration_decision()',\n $a$IF FOUND AND v.mode='voucher' AND NOT EXISTS$a$,\n $a$IF FOUND AND (v.mode='voucher' OR v.terms_version='za-membership-59-v1') AND NOT EXISTS$a$);\nSELECT pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',\n $a$ELSE\n  SELECT * INTO card FROM teyza_registration.public_card_verifications$a$,\n $a$ELSIF m.terms_version<>'za-membership-59-v1' THEN\n  SELECT * INTO card FROM teyza_registration.public_card_verifications$a$);\nSELECT pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',\n $a$ELSE\n   record:=record||jsonb_build_object('card',$a$,\n $a$ELSIF m.terms_version='za-membership-59-v1' THEN\n   record:=jsonb_set(record,'{plan}',(record->'plan')||jsonb_build_object(\n    'listingMonthlyCents',5900,'firstPaymentCents',5900,'termsVersion',m.terms_version,\n    'tier',CASE WHEN f.services ? 'teyza:selling' THEN 'plus' ELSE 'listing' END));\n  ELSE\n   record:=record||jsonb_build_object('card',$a$);\nSELECT pg_temp.change_member_fn('enrol_approved_card_listing()',\n 'SELECT * INTO p FROM teyza_registration.public_card_verifications',\n $a$IF EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=NEW.intake_id) THEN RETURN NEW; END IF;\n SELECT * INTO p FROM teyza_registration.public_card_verifications$a$);\n-- All new plans are selected via the verified public gateway. Quotes come from the server.\nCREATE FUNCTION teyza_registration.membership_select(uid text,provider text,subject text,email text,plan text,version text,consent boolean)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE who uuid; g jsonb;\nBEGIN\n IF consent IS DISTINCT FROM true OR version IS DISTINCT FROM 'za-membership-59-v1'\n OR plan IS NULL OR plan NOT IN ('listing','plus') THEN RETURN jsonb_build_object('status',400); END IF;\n PERFORM pg_advisory_xact_lock(7348627,1);\n who:=public_contact_owner(uid,provider,subject,email);\n IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;\n g:=public_membership_context(who);\n IF g IS NULL OR EXISTS(SELECT FROM public_final_submissions WHERE intake_id=who AND state NOT IN ('withdrawn','needs_correction'))\n OR EXISTS(SELECT FROM public_card_verifications WHERE intake_id=who)\n OR EXISTS(SELECT FROM public_membership_intents WHERE intake_id=who AND terms_version<>version)\n OR EXISTS(SELECT FROM welcome_listing_vouchers WHERE intake_id=who)\n THEN RETURN jsonb_build_object('status',409); END IF;\n INSERT INTO public_membership_intents(intake_id,review_revision,snapshot_hash,mode,expires_at,terms_version)\n VALUES(who,(g->>'revision')::int,g->>'hash','card',least((g->>'expiresAt')::timestamptz,clock_timestamp()+interval '6 days'),version)\n ON CONFLICT(intake_id) DO UPDATE SET review_revision=excluded.review_revision,snapshot_hash=excluded.snapshot_hash,\n selected_at=excluded.selected_at,expires_at=excluded.expires_at;\n INSERT INTO memberships(intake_id,tier,terms) VALUES(who,plan,version)\n ON CONFLICT(intake_id) DO UPDATE SET tier=excluded.tier,agreed_at=excluded.agreed_at,authorization_box=NULL,authorization_email=NULL;\n RETURN jsonb_build_object('status',200,'result',jsonb_build_object('tier',plan,'registrationCents',0));\nEND $$;\nREVOKE ALL ON FUNCTION membership_select(text,text,text,text,text,text,boolean) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION membership_select(text,text,text,text,text,text,boolean) TO teyza_public_evidence;\n\n-- The public evidence service only grants a short, single-use registration capability.\n-- Keep card data and the Paystack access code out of the database and ordinary APIs.\nCREATE TABLE teyza_registration.member_card_setups(\n intake_id uuid PRIMARY KEY REFERENCES memberships ON DELETE CASCADE,\n ticket_hash text UNIQUE, expires_at timestamptz NOT NULL, selected_at timestamptz NOT NULL,\n email text NOT NULL, tier text NOT NULL, consent_at timestamptz,\n access_hash text UNIQUE, setup_id uuid NOT NULL DEFAULT gen_random_uuid(),\n issued_at timestamptz NOT NULL DEFAULT clock_timestamp()\n);\nREVOKE ALL ON member_card_setups FROM PUBLIC;\nCREATE FUNCTION teyza_registration.member_card_ticket(uid text,provider text,subject text,email_address text,ticket_hash_value text)\nRETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE who uuid;\nBEGIN\n IF ticket_hash_value IS NULL OR ticket_hash_value !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;\n PERFORM pg_advisory_xact_lock(7348627,1);\n who:=public_contact_owner(uid,provider,subject,email_address);\n INSERT INTO member_card_setups(intake_id,ticket_hash,expires_at,selected_at,email,tier)\n SELECT m.intake_id,ticket_hash_value,least(clock_timestamp()+interval '10 minutes',p.expires_at),\n  m.agreed_at,lower(btrim(i.verified_email)),m.tier\n FROM memberships m JOIN owner_intake i USING(intake_id) JOIN public_membership_intents p USING(intake_id)\n JOIN public_final_submissions f USING(intake_id)\n WHERE m.intake_id=who AND f.state='pending_review' AND m.approved_at IS NULL AND m.authorization_box IS NULL\n AND p.expires_at>clock_timestamp() AND m.terms=p.terms_version AND m.cancelled_at IS NULL\n ON CONFLICT(intake_id) DO UPDATE SET ticket_hash=excluded.ticket_hash,expires_at=excluded.expires_at,\n selected_at=excluded.selected_at,email=excluded.email,tier=excluded.tier,consent_at=NULL,access_hash=NULL,\n setup_id=excluded.setup_id,issued_at=excluded.issued_at\n WHERE member_card_setups.expires_at<=clock_timestamp() OR member_card_setups.consent_at IS NULL;\n RETURN FOUND;\nEND $$;\nCREATE FUNCTION teyza_registration.member_card_start(ticket text,plan text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER\nSET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE r member_card_setups%ROWTYPE;\nBEGIN\n PERFORM pg_advisory_xact_lock(7348627,1);\n UPDATE member_card_setups s SET ticket_hash=NULL,consent_at=clock_timestamp()\n FROM memberships m JOIN public_final_submissions f USING(intake_id) JOIN owner_intake i USING(intake_id)\n WHERE s.ticket_hash=ticket AND s.intake_id=m.intake_id AND s.expires_at>clock_timestamp()\n AND s.tier=plan AND m.tier=plan AND m.agreed_at=s.selected_at AND m.authorization_box IS NULL\n AND f.state='pending_review' AND s.email=lower(btrim(i.verified_email)) AND s.consent_at IS NULL\n RETURNING s.* INTO r;\n IF NOT FOUND THEN RETURN NULL; END IF;\n RETURN jsonb_build_object('email',r.email,'setup',r.setup_id);\nEND $$;\nCREATE FUNCTION teyza_registration.member_card_access(id uuid,proof text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER\nSET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nBEGIN\n IF proof IS NULL OR proof !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;\n UPDATE member_card_setups SET access_hash=proof WHERE setup_id=id AND consent_at IS NOT NULL AND access_hash IS NULL\n AND expires_at>clock_timestamp();\n RETURN FOUND;\nEND $$;\nCREATE FUNCTION teyza_registration.member_card_binding(proof text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER\n SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\n SELECT jsonb_build_object('intake',s.intake_id,'tier',s.tier,'email',s.email,'consentedAt',s.consent_at,\n 'firstCents',5900,'renewalCents',CASE WHEN s.tier='plus' THEN 9900 ELSE 5900 END,\n 'purpose','ADD_CARD','recurringConsent',true,'firstChargeOnApproval',true,'complete',m.zero_proof=proof)\n FROM member_card_setups s JOIN memberships m USING(intake_id)\n WHERE s.access_hash=proof AND s.consent_at IS NOT NULL AND s.selected_at=m.agreed_at\n$$;\nREVOKE ALL ON FUNCTION member_card_ticket(text,text,text,text,text),member_card_start(text,text),member_card_access(uuid,text),member_card_binding(text) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION member_card_ticket(text,text,text,text,text) TO teyza_public_evidence;\nGRANT EXECUTE ON FUNCTION member_card_start(text,text),member_card_access(uuid,text),member_card_binding(text) TO teyza_registration_payment;\n\n-- Reject final approval before any application, entitlement, or notification is created.\nSELECT pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',\n $a$IF p_decision<>'approve' THEN$a$,\n $a$IF p_decision='approve' AND EXISTS(SELECT FROM teyza_registration.memberships mem\n JOIN teyza_registration.owner_intake own USING(intake_id)\n WHERE mem.intake_id=p_intake AND (mem.zero_proof IS NULL OR mem.authorization_box IS NULL OR\n mem.authorization_email IS DISTINCT FROM lower(btrim(own.verified_email)) OR mem.zero_verified_at IS NULL OR mem.cancelled_at IS NOT NULL))\n THEN RETURN jsonb_build_object('status',409); END IF;\n IF p_decision<>'approve' THEN$a$);\n\n-- Only the payment role may attach a reusable authorization while the application\n-- is still awaiting approval. A signed callback is insufficient without the original\n-- server-side ADD_CARD binding and separate authorization for collection on approval.\nCREATE FUNCTION teyza_registration.member_bind_zero(who uuid,recipient text,plan text,consent_at timestamptz,verified_at timestamptz,proof text,box text)\nRETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nBEGIN\n IF proof IS NULL OR proof !~ '^[a-f0-9]{64}$' OR box IS NULL OR length(box) NOT BETWEEN 44 AND 2048\n OR consent_at IS NULL OR verified_at IS NULL OR verified_at<consent_at OR verified_at>clock_timestamp()+interval '1 minute'\n THEN RETURN false; END IF;\n PERFORM pg_advisory_xact_lock(7348627,1);\n UPDATE memberships m SET authorization_box=box,authorization_email=recipient,zero_proof=proof,zero_consent_at=consent_at,zero_verified_at=verified_at\n FROM owner_intake i JOIN public_final_submissions f USING(intake_id) JOIN public_membership_intents p USING(intake_id)\n WHERE m.intake_id=who AND i.intake_id=who AND lower(btrim(i.verified_email))=recipient AND f.state='pending_review'\n AND m.tier=plan AND m.agreed_at<=consent_at AND p.terms_version=m.terms AND p.expires_at>clock_timestamp()\n AND m.approved_at IS NULL AND m.cycle=0 AND m.cancelled_at IS NULL AND m.zero_proof IS NULL\n AND EXISTS(SELECT FROM member_card_setups s WHERE s.intake_id=who AND s.email=recipient AND s.tier=plan\n   AND s.selected_at=m.agreed_at AND s.access_hash=proof AND s.consent_at=$4 AND verified_at<=s.expires_at)\n AND NOT EXISTS(SELECT FROM memberships prior WHERE prior.zero_proof=proof);\n RETURN FOUND;\nEND $$;\nREVOKE ALL ON FUNCTION member_bind_zero(uuid,text,text,timestamptz,timestamptz,text,text) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION member_bind_zero(uuid,text,text,timestamptz,timestamptz,text,text) TO teyza_registration_payment;\n\nCREATE FUNCTION teyza_registration.membership_decision() RETURNS trigger\nLANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE m memberships%ROWTYPE;\nBEGIN\n SELECT * INTO m FROM memberships WHERE intake_id=NEW.intake_id FOR UPDATE;\n IF NOT FOUND THEN RETURN NEW; END IF;\n IF NEW.services IS DISTINCT FROM (CASE WHEN m.tier='plus' THEN '[\"teyza:listing\",\"teyza:selling\"]'::jsonb ELSE '[\"teyza:listing\"]'::jsonb END)\n OR NEW.mode<>'card' THEN RAISE EXCEPTION 'Membership selection differs from consent'; END IF;\n IF NEW.state='approved' AND m.approved_at IS NULL THEN\n  IF m.authorization_box IS NULL OR m.zero_proof IS NULL OR m.zero_verified_at IS NULL THEN\n   RAISE EXCEPTION 'Verify the registration card first';\n  END IF;\n  UPDATE memberships SET approved_at=clock_timestamp(), due_at=clock_timestamp() WHERE intake_id=m.intake_id;\n  INSERT INTO membership_events VALUES(m.intake_id||'-approved',m.intake_id,'approved',5900);\n END IF;\n RETURN NEW;\nEND $$;\nREVOKE ALL ON FUNCTION membership_decision() FROM PUBLIC;\nCREATE TRIGGER membership_decision AFTER INSERT OR UPDATE OF state ON public_final_submissions\nFOR EACH ROW EXECUTE FUNCTION membership_decision();\n\nCREATE FUNCTION teyza_registration.member_summary(who uuid, owner_view boolean) RETURNS jsonb\nLANGUAGE sql STABLE SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\n SELECT jsonb_build_object('tier',m.tier,'cycle',m.cycle,'renewalCents',CASE WHEN m.tier='plus' THEN 9900 ELSE 5900 END,\n 'nextDue',CASE WHEN m.cancelled_at IS NULL AND m.cycle>0 THEN m.due_at END,\n 'cancelled',m.cancelled_at IS NOT NULL,'cardOnFile',m.authorization_box IS NOT NULL,\n 'paymentState',CASE WHEN m.approved_at IS NULL AND m.authorization_box IS NULL THEN 'card_required' WHEN m.approved_at IS NULL THEN 'not_due' WHEN m.cancelled_at IS NOT NULL THEN 'cancelled'\n WHEN a.cycle=m.cycle THEN a.state WHEN m.cycle>0 AND m.due_at>now() THEN 'paid' ELSE 'queued' END,\n 'checkoutUrl',CASE WHEN owner_view AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url END,\n 'receipts',coalesce((SELECT jsonb_agg(jsonb_build_object('amountCents',p.cents,'paidAt',p.paid_at,'reference',p.reference) ORDER BY p.cycle DESC)\n FROM membership_attempts p WHERE p.intake_id=who AND p.state='paid'),'[]'::jsonb))\n FROM memberships m LEFT JOIN LATERAL (SELECT * FROM membership_attempts WHERE intake_id=who ORDER BY created_at DESC LIMIT 1) a ON true\n WHERE m.intake_id=who\n$$;\nREVOKE ALL ON FUNCTION member_summary(uuid,boolean) FROM PUBLIC;\nSELECT pg_temp.change_member_fn('final_owner_projection(uuid)',\n $a$'state',state,'revision',f.revision$a$,\n $a$'membership',teyza_registration.member_summary(p_intake,true),'state',state,'revision',f.revision$a$);\nSELECT pg_temp.change_member_fn('public_final_admin_queue(bytea,integer)',\n $a$'mode',f.mode,'submittedAt',f.submitted_at$a$,\n $a$'mode',f.mode,'membership',teyza_registration.member_summary(f.intake_id,false),'submittedAt',f.submitted_at$a$);\n\n-- Legacy commerce clients may not purchase a second selling subscription.\nCREATE FUNCTION teyza_registration.member_duplicate_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER\nSET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nBEGIN\n IF NEW.service='sell' AND EXISTS(SELECT FROM memberships m JOIN public_final_submissions f USING(intake_id)\n WHERE f.registration_id=NEW.registration_id) THEN RAISE EXCEPTION 'Use membership management'; END IF;\n RETURN NEW;\nEND $$;\nREVOKE ALL ON FUNCTION member_duplicate_guard() FROM PUBLIC;\nCREATE TRIGGER member_duplicate_guard BEFORE INSERT ON commerce_growth_payments FOR EACH ROW EXECUTE FUNCTION member_duplicate_guard();\nSELECT pg_temp.change_member_fn('commerce_selling_active(text)',\n 'AND EXISTS(',\n $a$AND CASE WHEN EXISTS(SELECT FROM teyza_registration.memberships m JOIN teyza_registration.public_final_submissions f USING(intake_id)\n JOIN teyza_registration.membership_attempts p USING(intake_id)\n WHERE f.registration_id=p_reg AND m.tier='plus' AND p.state='paid' AND p.cycle=m.cycle-1 AND m.due_at>statement_timestamp())\n THEN true ELSE false END OR teyza_registration.commerce_listing_active(p_reg) AND EXISTS($a$);\n\nCREATE VIEW teyza_registration.member_eligible AS\n SELECT m.intake_id,f.registration_id,o.verified_email,o.auth_uid\n FROM memberships m JOIN public_final_submissions f USING(intake_id)\n JOIN applications a ON a.registration_id=f.registration_id\n JOIN owner_intake o ON o.intake_id=m.intake_id AND o.canonical_owner_id=a.owner_id\n JOIN teyza.accounts u ON u.id=a.owner_id\n WHERE f.state='approved' AND a.status='approved' AND u.status='active' AND m.approved_at IS NOT NULL\n AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text\n AND NOT EXISTS(SELECT FROM public_listing_entitlements e WHERE e.registration_id=a.registration_id AND (e.source<>'membership' OR e.revoked_at IS NOT NULL))\n AND combined_history_ready();\n\n-- Claim one due payment. A committed dispatch is reconciled by reference, never repeated.\nCREATE FUNCTION teyza_registration.member_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER\n SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE m memberships%ROWTYPE; a membership_attempts%ROWTYPE; recipient text;\nBEGIN\n SELECT x.* INTO m FROM memberships x JOIN member_eligible e USING(intake_id)\n WHERE x.cancelled_at IS NULL AND x.due_at<=clock_timestamp()\n AND (x.cycle>0 OR (x.zero_proof IS NOT NULL AND x.authorization_email=lower(btrim(e.verified_email)) AND x.authorization_box IS NOT NULL))\n AND NOT EXISTS(SELECT FROM membership_attempts p WHERE p.intake_id=x.intake_id AND p.cycle=x.cycle)\n ORDER BY x.due_at LIMIT 1 FOR UPDATE OF x SKIP LOCKED;\n IF NOT FOUND THEN RETURN NULL; END IF;\n SELECT lower(btrim(verified_email)) INTO STRICT recipient FROM member_eligible WHERE intake_id=m.intake_id;\n INSERT INTO membership_attempts(intake_id,cycle,cents,state,email,checked_at)\n VALUES(m.intake_id,m.cycle,CASE WHEN m.cycle=0 OR m.tier='listing' THEN 5900 ELSE 9900 END,'processing',recipient,clock_timestamp())\n RETURNING * INTO a;\n RETURN to_jsonb(a)||jsonb_build_object('box',CASE WHEN m.authorization_email=recipient THEN m.authorization_box END);\nEND $$;\nCREATE FUNCTION teyza_registration.member_paid(ref text,amount integer,recipient text,tid text,ts timestamptz,box text)\nRETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE a membership_attempts%ROWTYPE; m memberships%ROWTYPE; reg text; until_at timestamptz;\nBEGIN\n SELECT * INTO a FROM membership_attempts WHERE reference=ref FOR UPDATE;\n IF NOT FOUND OR a.state NOT IN ('processing','checkout') OR amount IS DISTINCT FROM a.cents OR recipient IS DISTINCT FROM a.email\n OR tid IS NULL OR tid !~ '^[0-9]{1,20}$' OR ts IS NULL OR ts<a.created_at-interval '2 minutes' OR ts>now()+interval '2 minutes' THEN RETURN false; END IF;\n SELECT * INTO STRICT m FROM memberships WHERE intake_id=a.intake_id FOR UPDATE;\n SELECT registration_id INTO reg FROM member_eligible WHERE intake_id=m.intake_id AND lower(btrim(verified_email))=recipient;\n IF reg IS NULL OR m.cycle<>a.cycle OR ts<m.approved_at OR m.cancelled_at IS NOT NULL THEN\n  UPDATE membership_attempts SET state='review',checkout_url=NULL WHERE reference=ref;\n  RETURN false;\n END IF;\n until_at:=((ts AT TIME ZONE 'Africa/Johannesburg')+interval '1 month') AT TIME ZONE 'Africa/Johannesburg';\n INSERT INTO public_listing_entitlements(registration_id,source,starts_at,ends_at)\n VALUES(reg,'membership',ts,until_at) ON CONFLICT(registration_id) DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at\n WHERE public_listing_entitlements.source='membership' AND public_listing_entitlements.revoked_at IS NULL AND public_listing_entitlements.ends_at<=ts;\n IF NOT FOUND THEN RAISE EXCEPTION 'Conflicting listing period'; END IF;\n UPDATE membership_attempts SET state='paid',checkout_url=NULL,paid_at=ts,transaction_id=tid WHERE reference=ref;\n UPDATE memberships SET cycle=cycle+1,due_at=until_at,authorization_box=box,\n authorization_email=CASE WHEN box IS NOT NULL THEN recipient END WHERE intake_id=m.intake_id;\n INSERT INTO membership_events VALUES(ref||'-paid',m.intake_id,'paid',amount);\n RETURN true;\nEND $$;\nCREATE FUNCTION teyza_registration.member_manage(uid text,provider text,subject text,email text,op text)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE who uuid; m memberships%ROWTYPE;\nBEGIN\n SELECT intake_id INTO who FROM owner_intake WHERE auth_project='business-lift-3c19c' AND auth_uid=uid\n AND provider_id=provider AND provider_subject=subject AND lower(btrim(verified_email))=lower(btrim(email));\n SELECT * INTO m FROM memberships WHERE intake_id=who AND approved_at IS NOT NULL AND cancelled_at IS NULL FOR UPDATE;\n IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;\n IF op='cancel' THEN\n  UPDATE memberships SET cancelled_at=clock_timestamp(),authorization_box=NULL,authorization_email=NULL WHERE intake_id=who;\n  INSERT INTO membership_events VALUES(who||'-cancelled',who,'cancelled',0);\n ELSIF op='retry' THEN\n  IF NOT EXISTS(SELECT FROM membership_attempts WHERE intake_id=who AND cycle=m.cycle AND state='failed')\n  OR EXISTS(SELECT FROM membership_attempts WHERE intake_id=who AND cycle=m.cycle AND state<>'failed')\n  THEN RETURN jsonb_build_object('status',409); END IF;\n  UPDATE memberships SET authorization_box=NULL,authorization_email=NULL WHERE intake_id=who;\n  INSERT INTO membership_attempts(intake_id,cycle,cents,state,email) VALUES(who,m.cycle,\n   CASE WHEN m.cycle=0 OR m.tier='listing' THEN 5900 ELSE 9900 END,'queued',lower(btrim(email)));\n ELSE RETURN jsonb_build_object('status',400); END IF;\n RETURN public_final_status(uid,provider,subject,email);\nEND $$;\nREVOKE ALL ON FUNCTION member_manage(text,text,text,text,text),member_claim(),member_paid(text,integer,text,text,timestamptz,text) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION member_manage(text,text,text,text,text) TO teyza_public_evidence;\nGRANT EXECUTE ON FUNCTION member_claim(),member_paid(text,integer,text,text,timestamptz,text) TO teyza_registration_payment;\nGRANT SELECT ON member_eligible,membership_events,membership_attempts TO teyza_registration_payment;\nGRANT SELECT(intake_id,tier,due_at,cycle,cancelled_at) ON memberships TO teyza_registration_payment;\nGRANT UPDATE(state,checkout_url,checked_at) ON membership_attempts TO teyza_registration_payment;\nGRANT INSERT,UPDATE(delivered_at) ON membership_events TO teyza_registration_payment;\nSELECT pg_temp.change_member_fn('card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean)',\n $a$IF m.intake_id IS NULL OR m.mode<>'card'$a$,\n $a$IF m.intake_id IS NULL OR m.terms_version='za-membership-59-v1' OR m.mode<>'card'$a$);\nSELECT pg_temp.change_member_fn('public_membership_choose(text,text,text,text,text,text,text,boolean)',\n 'IF p_mode IS NULL OR p_mode NOT IN',\n $a$IF p_mode='card' THEN RETURN jsonb_build_object('status',409); END IF;\n IF p_mode IS NULL OR p_mode NOT IN$a$);\nGRANT EXECUTE ON FUNCTION combined_history_ready() TO teyza_registration_payment;\nSELECT pg_temp.change_member_fn('public_membership_projection(uuid,jsonb)',\n $a$'welcomeReference',welcome_reference$a$,\n $a$'paidPlan',coalesce(m.terms_version='za-membership-59-v1',false),'welcomeReference',welcome_reference$a$);\n\n-- Transactional email for the new memberships only. Keep earlier decisions and\n-- all WhatsApp jobs outside this worker, including already-queued legacy rows.\nCREATE ROLE teyza_member_mail NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB\n NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1;\nGRANT CONNECT ON DATABASE teyza_staff TO teyza_member_mail;\nGRANT USAGE ON SCHEMA teyza_registration TO teyza_member_mail;\nCREATE FUNCTION teyza_registration.member_claim_mail(p_channel text,p_start timestamptz,p_attempt uuid)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE e record;\nBEGIN\n IF p_channel IS DISTINCT FROM 'email' OR p_attempt IS NULL OR p_start IS NULL OR p_start>clock_timestamp()\n THEN RETURN jsonb_build_object('status','invalid'); END IF;\n PERFORM pg_advisory_xact_lock(7348627,1);\n SELECT o.intake_id,o.decision_revision,m.tier,i.verified_email AS recipient,\n        coalesce(a.record#>>'{business,name}',o.payload->>'businessName') AS name\n INTO e FROM decision_notification_outbox o\n JOIN memberships m USING(intake_id) JOIN public_final_submissions f USING(intake_id)\n JOIN owner_intake i USING(intake_id) JOIN applications a ON a.registration_id=f.registration_id\n WHERE o.status='held' AND o.channel='email' AND o.created_at>=p_start\n AND o.decision='approved' AND f.revision=o.decision_revision AND f.state='approved'\n AND m.approved_at IS NOT NULL AND m.zero_proof IS NOT NULL AND a.status='approved'\n AND i.canonical_owner_id=a.owner_id AND EXISTS(SELECT FROM member_card_setups z\n WHERE z.intake_id=m.intake_id AND z.access_hash=m.zero_proof AND z.email=lower(btrim(i.verified_email)))\n ORDER BY o.created_at,o.intake_id LIMIT 1 FOR UPDATE OF o SKIP LOCKED;\n IF NOT FOUND THEN RETURN jsonb_build_object('status','empty'); END IF;\n UPDATE decision_notification_outbox SET status='sending',attempt_token=p_attempt,attempted_at=clock_timestamp()\n WHERE intake_id=e.intake_id AND decision_revision=e.decision_revision AND channel='email';\n RETURN jsonb_build_object('status','claimed','channel','email','decision','approved',\n  'attempt',p_attempt,'recipient',e.recipient,'businessName',e.name,'tier',e.tier);\nEND $$;\nREVOKE ALL ON FUNCTION member_claim_mail(text,timestamptz,uuid) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION member_claim_mail(text,timestamptz,uuid),\n settle_registration_decision(uuid,text,text) TO teyza_member_mail;\n",
 "membership-worker.cjs": "'use strict';\nconst crypto=require('node:crypto');\nconst fs=require('node:fs');\nconst path=require('node:path');\nconst checkout=/^https:\\/\\/checkout\\.paystack\\.com\\/[a-zA-Z0-9_-]{5,180}$/;\nfunction seal(key,id,code){\n const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);\n cipher.setAAD(Buffer.from(id));\n return Buffer.concat([iv,cipher.update(code),cipher.final(),cipher.getAuthTag()]).toString('base64');\n}\nfunction open(key,id,box){\n const data=Buffer.from(box,'base64'),cipher=crypto.createDecipheriv('aes-256-gcm',key,data.subarray(0,12));\n cipher.setAAD(Buffer.from(id));cipher.setAuthTag(data.subarray(-16));\n return Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString();\n}\n// Called only by a trusted, PCI-approved registration adapter. 'binding' is the\n// adapter's immutable server-side record of the ADD_CARD response and consent.\n// Never accept it from a browser, a callback URL, or the webhook sender.\nasync function acceptZeroAuthorization(db,raw,signature,secret,key,binding){\n if(!Buffer.isBuffer(raw)||!raw.length||raw.length>128000||typeof signature!=='string'||\n    !/^[a-f0-9]{128}$/i.test(signature)||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret)||\n    !crypto.timingSafeEqual(crypto.createHmac('sha512',secret).update(raw).digest(),Buffer.from(signature,'hex')))return false;\n let event;try{event=JSON.parse(raw.toString('utf8'));}catch{return false;}\n const d=event?.data,a=d?.authorization;\n if(binding?.purpose!=='ADD_CARD'||binding.recurringConsent!==true||binding.firstChargeOnApproval!==true||\n    binding.firstCents!==5900||!['plus','listing'].includes(binding.tier)||\n    binding.renewalCents!==(binding.tier==='plus'?9900:5900)||typeof binding.intake!=='string'||\n    typeof binding.email!=='string'||!binding.email||!Number.isFinite(Date.parse(binding.consentedAt))||\n    event?.event!=='zero_charge_authorization.success'||d?.channel!=='zero_charge_authorization'||\n    d.status!=='success'||d.domain!=='live'||d.currency!=='ZAR'||d.amount!==0||\n    typeof d.accessCode!=='string'||!/^ARC_[a-zA-Z0-9_-]{6,180}$/.test(d.accessCode)||\n    d.accessCode!==binding.accessCode||d.customer?.email?.toLowerCase()!==binding.email||\n    !Number.isFinite(Date.parse(d.paid_at))||Date.parse(d.paid_at)<Date.parse(binding.consentedAt)||\n    a?.channel!=='card'||a.reusable!==true||a.active!==true||typeof a.authorization_code!=='string'||\n    !/^AUTH_[a-zA-Z0-9]+$/.test(a.authorization_code))return false;\n const proof=crypto.createHash('sha256').update(d.accessCode).digest('hex');\n const box=seal(key,binding.intake,a.authorization_code);\n const result=await db.query('SELECT teyza_registration.member_bind_zero($1,$2,$3,$4,$5,$6,$7) AS ok',\n  [binding.intake,binding.email,binding.tier,binding.consentedAt,d.paid_at,proof,box]);\n return result.rows[0]?.ok===true;\n}\nfunction requestFor(a,key){\n if(!/^TZM-[a-f0-9]{32}$/.test(a.reference)||![5900,9900].includes(a.cents)||a.cycle===0&&a.cents!==5900)throw Error('Invalid attempt');\n const body={reference:a.reference,email:a.email,amount:a.cents,currency:'ZAR'};\n if(a.box)return ['/transaction/charge_authorization',{...body,authorization_code:open(key,a.intake_id,a.box)}];\n return ['/transaction/initialize',{...body,channels:['card'],callback_url:'https://teyza.co.za/business-registration-public.html'}];\n}\nfunction verified(a,v,key,domain){\n if(!['live','test'].includes(domain)||v?.domain!==domain||v.reference!==a.reference||v.currency!=='ZAR'||v.amount!==a.cents||\n    v.customer?.email?.toLowerCase()!==a.email||v.channel!=='card')return null;\n if(v.status==='failed')return {failed:true};\n if(v.status!=='success'||!Number.isSafeInteger(v.id)||v.id<1||!Number.isFinite(Date.parse(v.paid_at)))return null;\n const auth=v.authorization;\n const box=auth?.reusable===true&&auth.channel==='card'&&/^AUTH_[a-zA-Z0-9]+$/.test(auth.authorization_code)\n  ?seal(key,a.intake_id,auth.authorization_code):null;\n return {params:[a.reference,a.cents,a.email,String(v.id),v.paid_at,box]};\n}\nfunction paystack(secret,fetcher=fetch){\n return async(route,body)=>{\n  const r=await fetcher('https://api.paystack.co'+route,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),\n   headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});\n  const result=await r.json();\n  if(!r.ok||result.status!==true||!result.data)throw Error('Paystack did not confirm');\n  return result.data;\n };\n}\nasync function sweep(db,api,key){\n const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;\n const dispatch=async a=>{\n  const [route,body]=requestFor(a,key);\n  const data=await api(route,body);\n  if(!a.box&&data.reference===a.reference&&checkout.test(data.authorization_url)){\n   await rows(\"UPDATE teyza_registration.membership_attempts SET state='checkout',checkout_url=$2 WHERE reference=$1 AND state='processing'\",[a.reference,data.authorization_url]);\n  }\n };\n const retry=await rows(`UPDATE teyza_registration.membership_attempts a SET state='processing',checked_at=now()\n FROM teyza_registration.member_eligible e JOIN teyza_registration.memberships m USING(intake_id)\n WHERE a.intake_id=e.intake_id AND a.cycle=m.cycle AND a.state='queued' AND m.cancelled_at IS NULL RETURNING a.*`);\n let errors=0;\n for(const a of retry)try{await dispatch(a);}catch{errors++;}\n for(let i=0;i<8;i++){\n  const a=(await rows('SELECT teyza_registration.member_claim() AS a'))[0].a;\n  if(!a)break;\n  // Once dispatched, even a timeout can only cause a read by reference.\n  try{await dispatch(a);}catch{errors++;}\n }\n const pending=await rows(`UPDATE teyza_registration.membership_attempts SET checked_at=now() WHERE reference IN\n  (SELECT reference FROM teyza_registration.membership_attempts WHERE state IN ('processing','checkout')\n   AND checked_at<now()-interval '10 seconds' ORDER BY checked_at LIMIT 30 FOR UPDATE SKIP LOCKED) RETURNING *`);\n for(const a of pending)try{\n  const v=verified(a,await api('/transaction/verify/'+encodeURIComponent(a.reference)),key,'live');\n  if(v?.failed){\n   await rows(`WITH failed AS (UPDATE teyza_registration.membership_attempts SET state='failed',checkout_url=NULL\n    WHERE reference=$1 AND state IN ('processing','checkout') RETURNING *)\n    INSERT INTO teyza_registration.membership_events(event_key,intake_id,kind,cents)\n    SELECT reference||'-failed',intake_id,'failed',cents FROM failed ON CONFLICT DO NOTHING`,[a.reference]);\n  }else if(v?.params){\n   if(!(await rows('SELECT teyza_registration.member_paid($1,$2,$3,$4,$5,$6) AS ok',v.params))[0].ok)errors++;\n  }\n }catch{errors++;}\n await rows(`INSERT INTO teyza_registration.membership_events(event_key,intake_id,kind,cents)\n SELECT m.intake_id||'-'||m.cycle||'-'||d,m.intake_id,'reminder',CASE WHEN tier='plus' THEN 9900 ELSE 5900 END\n FROM teyza_registration.memberships m JOIN teyza_registration.member_eligible USING(intake_id)\n CROSS JOIN (VALUES (1),(3),(7)) AS offsets(d)\n WHERE cycle>0 AND cancelled_at IS NULL AND (due_at AT TIME ZONE 'Africa/Johannesburg')::date-(now() AT TIME ZONE 'Africa/Johannesburg')::date=d\n ON CONFLICT DO NOTHING`);\n return errors;\n}\nfunction notice(kind,cents){\n const amount='R'+cents/100;\n return ({\n  approved:['Congratulations! Your business is approved','Open Teyza to check your R59 activation payment.'],\n  paid:['Membership payment confirmed',amount+' received. Open your business dashboard for your receipt.'],\n  failed:['Membership payment failed','Check your card and retry securely from your business dashboard.'],\n  reminder:['Membership renewal coming up','Your next membership payment is '+amount+'. Open Teyza to manage renewal.'],\n  cancelled:['Renewal cancelled','Any current paid period remains available until its end date.']\n })[kind];\n}\nasync function notify(db,store){\n const {rows}=await db.query(`SELECT n.*,e.auth_uid FROM teyza_registration.membership_events n JOIN teyza_registration.member_eligible e USING(intake_id)\n WHERE delivered_at IS NULL ORDER BY created_at LIMIT 50`);\n for(const n of rows){\n  if(!/^[A-Za-z0-9_.:-]{1,128}$/.test(n.auth_uid))continue;\n  const [title,body]=notice(n.kind,n.cents);\n  const id=crypto.createHash('sha256').update('membership:'+n.event_key).digest('hex');\n  const ref=store.doc('teyzaSellerNotifications/'+n.auth_uid+'/items/'+id);\n  // The existing Firestore creation trigger delivers to devices with reviews enabled.\n  try{await ref.create({title,body,ownerUid:n.auth_uid,reference:n.intake_id,category:'reviews',target:'verification',read:false,createdAt:Date.now(),pushStatus:'pending'});}\n  catch(e){if(e.code!==6)throw e;}\n  await db.query('UPDATE teyza_registration.membership_events SET delivered_at=now() WHERE event_key=$1',[n.event_key]);\n }\n}\nasync function main(){\n if(process.env.TEYZA_MEMBERSHIP_LIVE!=='accepted-v1')throw Error('Disabled');\n const read=n=>fs.readFileSync(path.join(process.env.CREDENTIALS_DIRECTORY,n));\n const key=read('membership-key'),secret=read('paystack-secret').toString().trim();\n if(key.length!==32||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw Error('Missing credentials');\n const {Client}=require('pg'),db=new Client({user:'teyza_registration_payment',database:'teyza_staff',host:'/var/run/postgresql',connectionTimeoutMillis:5000});\n await db.connect();\n try{\n  if(!(await db.query(\"SELECT pg_try_advisory_lock(7348627,59) ok\")).rows[0].ok)return;\n  const errors=await sweep(db,paystack(secret),key);\n  if(process.env.TEYZA_MEMBERSHIP_PUSH==='true'){\n   const admin=require('firebase-admin');\n   const app=admin.initializeApp({projectId:'business-lift-3c19c',credential:admin.credential.applicationDefault()});\n   try{await notify(db,admin.firestore());}finally{await app.delete();}\n  }\n  if(errors)throw Error('Reconciliation required');\n }finally{key.fill(0);await db.end();}\n}\nmodule.exports={acceptZeroAuthorization,seal,open,verified,requestFor,paystack,sweep,notice,notify};\nif(require.main===module)main().catch(()=>{console.error('Membership sweep incomplete. Reconcile existing references before any retry.');process.exitCode=1;});\n"
}
NO_BILLING=["   p.className='teyza-decision-status';evidencePanel.append(p);message('Signed in. Your registration status was loaded.');\n", "   p.className='teyza-decision-status';evidencePanel.append(p);message('Signed in. Your registration status was loaded.');\n   if(f.state==='approved'&&f.membership){\n    const owner=firebase.auth.currentUser.uid,billingApi=createPublicEvidenceApi({session:()=>firebase?.auth.currentUser});\n    const section=document.createElement('section');evidencePanel.append(section);\n    const status=document.createElement('p');section.append(status);\n    const current=()=>section.isConnected&&firebase?.auth.currentUser?.uid===owner;\n    const date=t=>new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeZone:'Africa/Johannesburg'}).format(t);\n     const showPlan=x=>{\n      if(!current()||!x.membership)return;\n      section.replaceChildren(status);\n      const m=x.membership;\n      const add=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;section.append(n);return n;};\n      status.textContent=(m.tier==='plus'?'Business Plus':'Business Listing')+' · '+(x.membershipActive?'Active':'Approved, awaiting activation');\n      add('p',m.cancelled?'Future payments cancelled.':m.nextDue?'Next payment R'+m.renewalCents/100+' on '+date(new Date(m.nextDue))+'.':'First payment R59. Then R'+m.renewalCents/100+' per month.');\n      const action=(text,fn)=>{const b=add('button',text);b.type='button';b.className='secondary block';b.onclick=()=>void run(async()=>{if(!current())return;b.disabled=true;try{showPlan(await fn());}finally{if(current())b.disabled=false;}});};\n      if(m.paymentState==='checkout'&&/^https:\\/\\/checkout\\.paystack\\.com\\/[a-zA-Z0-9_-]+$/.test(m.checkoutUrl)){\n       const link=add('a','Pay R'+(m.cycle?m.renewalCents/100:59)+' securely with Paystack');link.href=m.checkoutUrl;link.className='primary block';\n      }else if(m.paymentState==='failed')action('Retry with another card',()=>billingApi.manageMembership('retry'));\n      else if(m.paymentState==='review')add('p','Your payment needs a review. Please contact support before paying again.');\n      else if(['queued','processing'].includes(m.paymentState))add('p','Payment is being prepared or verified. Refresh in a minute.');\n      action('Refresh payment status',()=>billingApi.finalStatus());\n      if(!m.cancelled)action('Cancel future payments',()=>window.confirm('Cancel future payments? An existing payment may still complete.')?billingApi.manageMembership('cancel'):Promise.resolve(x));\n      for(const r of m.receipts)add('p','Receipt · '+date(new Date(r.paidAt))+' · R'+r.amountCents/100+' · '+r.reference);\n     };\n     showPlan(f);\n   }\n"]
SITE=Path('/opt/teyza-public-registration-site')
DATA.update({"membership-card.cjs": "'use strict';\n// Restricted registration card service. Load exclusively inside the approved PCI environment.\n// PAN and CVV go to Paystack over HTTPS during this request only. Never log request bodies.\nconst crypto=require('node:crypto'),http=require('node:http'),fs=require('node:fs');\nconst {acceptZeroAuthorization,paystack}=require('./membership-worker.cjs');\nconst site='https://teyza.co.za',route='/membership/card',back=site+'/business-registration-public.html';\nconst hash=x=>crypto.createHash('sha256').update(x).digest('hex');\nconst access=/^ARC_[a-zA-Z0-9_-]{6,180}$/;\nconst field=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\\x00-\\x1f\\x7f]/.test(x);\nfunction processor({db,secret,key,api=paystack(secret)}){\n const call=async(name,params)=>(await db.query('SELECT teyza_registration.member_card_'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS value',params)).rows[0]?.value;\n async function begin(data){\n  const {ticket,tier,confirm,card,first,last}=data||{};\n  if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket)||!['listing','plus'].includes(tier)||confirm!==true||\n     !field(first,70)||!field(last,70)||!field(card?.cardholder_name,120)||!field(card.number,19)||!/^\\d{12,19}$/.test(card.number)||\n     !field(card.cvv,4)||!/^\\d{3,4}$/.test(card.cvv)||!field(card.expiry_month,2)||!/^(0[1-9]|1[012])$/.test(card.expiry_month)||\n     !field(card.expiry_year,4)||!/^20\\d\\d$/.test(card.expiry_year))return null;\n  const s=await call('start',[hash(ticket),tier]);\n  if(!s)return null;\n  const response=await api('/customer/authorization/initialize',{\n   customer:{email:s.email,first_name:first,last_name:last},currency:'ZAR',channel:'card',\n   card:{cardholder_name:card.cardholder_name,number:card.number,cvv:card.cvv,expiry_month:card.expiry_month,expiry_year:card.expiry_year},\n   purpose:'ADD_CARD',recurring_consent:true,return_url:back,callback_url:site+route+'/event'\n  });\n  const code=response?.authorizationAccessCode;\n  if(typeof code!=='string'||!access.test(code)||response.action!=='redirect'||typeof response.value!=='string')return null;\n  const url=new URL(response.value);\n  if(url.origin!=='https://api.paystack.co'||url.username||url.password||url.pathname!=='/payments/card/authentication'||\n     url.searchParams.get('accessCode')!==code||url.searchParams.size!==1||url.hash)return null;\n  if(await call('access',[s.setup,hash(code)])!==true)return null;\n  return url.href;\n }\n async function event(raw,signature){\n  if(!Buffer.isBuffer(raw)||raw.length>128000||typeof signature!=='string'||!/^[a-f0-9]{128}$/i.test(signature)||\n    !crypto.timingSafeEqual(crypto.createHmac('sha512',secret).update(raw).digest(),Buffer.from(signature,'hex')))return false;\n  const data=JSON.parse(raw.toString('utf8')),code=data?.data?.accessCode;\n  if(data?.event!=='zero_charge_authorization.success'||typeof code!=='string'||!access.test(code))return false;\n  const binding=await call('binding',[hash(code)]);\n  if(!binding)return false;\n  if(binding.complete===true)return true;\n  return acceptZeroAuthorization(db,raw,signature,secret,key,{...binding,accessCode:code});\n }\n return {begin,event};\n}\nfunction server(options){\n const service=processor(options);\n return http.createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{\n  res.setHeader('Cache-Control','no-store');\n  res.setHeader('X-Content-Type-Options','nosniff');\n  res.setHeader('Referrer-Policy','no-referrer');\n  res.setHeader('X-Frame-Options','DENY');\n  res.setHeader('Content-Type','application/json');\n  function finish(status,data={}){res.writeHead(status);res.end(JSON.stringify(data));}\n  const buffers=[];let raw,body;\n  try{\n   if(req.method==='GET'&&req.url===route){\n    const nonce=crypto.randomBytes(18).toString('base64');\n    res.setHeader('Content-Security-Policy',\"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'self'; style-src 'nonce-\"+nonce+\"'; script-src 'nonce-\"+nonce+\"'\");\n    res.setHeader('Content-Type','text/html; charset=utf-8');\n    res.end(options.page.replaceAll('NONCE_VALUE',nonce));return;\n   }\n   const setup=req.url===route+'/start';\n   if(req.method!=='POST'||(!setup&&req.url!==route+'/event'))return finish(404);\n   const h=req.headers,len=Number(h['content-length']);\n   if((setup&&h.origin!==site)||h['transfer-encoding']||!/^application\\/json(?:;\\s*charset=utf-8)?$/i.test(h['content-type']||'')||\n    !Number.isSafeInteger(len)||len<1||len>(setup?2048:128000))return finish(400);\n   for await(const chunk of req)buffers.push(chunk);\n   raw=Buffer.concat(buffers);if(raw.length!==len)return finish(400);\n   if(!setup)return finish(await service.event(raw,h['x-paystack-signature'])?200:400);\n   body=JSON.parse(raw.toString('utf8'));\n   const redirect=await service.begin(body);\n   return redirect?finish(200,{redirect}):finish(409);\n  }catch{return finish(503);}\n  finally{\n   if(body?.card&&typeof body.card==='object'){body.card.number='';body.card.cvv='';}\n   raw?.fill(0);for(const b of buffers)b.fill(0);\n  }\n });\n}\nasync function main(){\n if(process.env.TEYZA_REGISTRATION_ADD_CARD!=='zero-117')throw Error('Disabled');\n const dir=process.env.CREDENTIALS_DIRECTORY;\n const secret=fs.readFileSync(dir+'/paystack-secret','utf8').trim(),key=fs.readFileSync(dir+'/membership-key');\n if(key.length!==32||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw Error('Invalid service binding');\n const db=new (require('pg').Pool)({host:'/var/run/postgresql',user:'teyza_registration_payment',database:'teyza_staff',max:1,idleTimeoutMillis:2000,connectionTimeoutMillis:4000});\n db.on('error',()=>{});\n const page=fs.readFileSync(__dirname+'/membership-card.html','utf8');\n const socket='/run/teyza-membership-card/verify.sock';\n const app=server({db,key,secret,page});\n app.on('error',()=>process.exit(1));\n app.listen(socket,()=>fs.chmodSync(socket,0o660));\n}\nmodule.exports={processor,server};\nif(require.main===module)main().catch(()=>{console.error('Card service stopped. Check private configuration.');process.exitCode=1;});\n", "membership-card.html": "<!doctype html>\n<html lang=\"en-ZA\"><head>\n<meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>Verify your card · Teyza</title>\n<style nonce=\"NONCE_VALUE\">\n*{box-sizing:border-box}body{margin:0;background:#edf4ef;color:#123f33;font:16px/1.45 system-ui,sans-serif}\nmain{max-width:480px;margin:24px auto;padding:25px;border-radius:22px;background:#fff;box-shadow:0 8px 34px #123f3314}\nheader,section,.pair{display:flex;align-items:center;justify-content:space-between;gap:12px}header{font-weight:750;color:#276851}\nheader b{font-size:25px;letter-spacing:-1px}header span{font-size:13px}h1{font-size:25px;margin:18px 0 12px}\nsection{background:#104836;color:white;border-radius:14px;padding:18px}section strong{font-size:26px}\nlabel{font-weight:600;display:block;margin:13px 0 0;font-size:14px}input{width:100%;font:inherit;font-size:16px;padding:11px;margin-top:5px;border:1px solid #8aa99b;border-radius:10px;color:inherit}\ninput:focus{outline:3px solid #68c6a0}input[type=checkbox]{width:20px;height:20px;accent-color:#104836;vertical-align:middle}\nbutton{background:#146248;color:#fff;font:inherit;font-weight:700;border:none;padding:14px;margin:17px 0 10px;border-radius:13px;width:100%}\nbutton:disabled{opacity:.6}small{color:#445d57}a{color:#165a48}p{font-size:15px}#status{color:#914214}\n@media(max-width:510px){main{margin:0 auto;border-radius:0;padding:20px}}\n</style></head>\n<body><main>\n<header><b>Teyza</b><span>Final registration step</span></header>\n<h1>Verify your card with Paystack</h1>\n<section><b id=\"plan\">Card verification</b><strong>R0 today</strong></section>\n<p id=\"price\"></p>\n<small>We send your card details to Paystack for verification. Teyza does not store your card number or security code.</small>\n<form id=\"form\" hidden autocomplete=\"off\">\n<div class=\"pair\"><label>First name<input id=\"first\" maxlength=\"70\" required></label><label>Last name<input id=\"last\" maxlength=\"70\" required></label></div>\n<label>Name on card<input id=\"holder\" maxlength=\"120\" required></label>\n<label>Card number<input id=\"pan\" inputmode=\"numeric\" maxlength=\"23\" pattern=\"[0-9 ]{12,23}\" required></label>\n<div class=\"pair\"><label>Expiry month<input id=\"month\" placeholder=\"MM\" inputmode=\"numeric\" pattern=\"0[1-9]|1[012]\" maxlength=\"2\" required></label><label>Expiry year<input id=\"year\" inputmode=\"numeric\" placeholder=\"YYYY\" pattern=\"20[0-9]{2}\" maxlength=\"4\" required></label><label>CVV<input id=\"cvv\" type=\"password\" inputmode=\"numeric\" pattern=\"[0-9]{3,4}\" maxlength=\"4\" required></label></div>\n<label><input id=\"accept\" type=\"checkbox\" required> <span id=\"terms\"></span></label>\n<button id=\"go\" type=\"submit\">Verify at R0</button>\n</form>\n<p id=\"status\" role=\"status\">Return to registration to request a secure card session.</p>\n<a href=\"/business-registration-public.html\">Back to registration</a>\n</main>\n<script nonce=\"NONCE_VALUE\">\n'use strict';\nconst el=id=>document.getElementById(id), form=el('form');\nconst session=/^#(listing|plus)\\.([0-9a-f]{64})$/.exec(location.hash);\nhistory.replaceState(null,'',location.pathname);\nfunction clear(){form.reset();for(const input of form.querySelectorAll('input'))input.value='';}\nwindow.addEventListener('pagehide',()=>{clear();form.hidden=true;});\nif(session){\n const [,tier,ticket]=session,rate=tier==='plus'?99:59;\n el('plan').textContent=tier==='plus'?'Business Plus':'Business Listing';\n el('price').textContent='R59 only after Teyza approves your business. Then R'+rate+' per month. If declined, you pay nothing.';\n el('terms').textContent='I authorise Teyza to collect R59 automatically on approval and R'+rate+' monthly thereafter until I cancel.';\n el('status').textContent='Your bank may ask you to confirm this card.';form.hidden=false;\n form.onsubmit=async e=>{\n  e.preventDefault();if(el('go').disabled||!el('accept').checked)return;\n  const val=id=>el(id).value.trim();\n  if(!/^[0-9]{12,19}$/.test(val('pan').replaceAll(' ',''))){el('status').textContent='Check your card number.';return;}\n  el('go').disabled=true;el('status').textContent='Opening bank verification…';\n  try{\n   const req=fetch('/membership/card/start',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',\n    headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,tier,confirm:true,first:val('first'),last:val('last'),\n    card:{cardholder_name:val('holder'),number:val('pan').replaceAll(' ',''),expiry_month:val('month'),expiry_year:val('year'),cvv:val('cvv')}})});\n   clear();form.hidden=true;\n   const response=await req;\n   if(!response.ok)throw Error();\n   const url=new URL((await response.json()).redirect);\n   if(url.origin!=='https://api.paystack.co'||url.pathname!=='/payments/card/authentication')throw Error();\n   location.replace(url.href);\n  }catch{el('status').textContent='Card verification could not be confirmed. Return to registration and check your status before trying again. No membership charge was requested.';}\n  finally{clear();}\n };\n}\n</script></body></html>\n", "registration-decision-worker.cjs": "'use strict';\nconst crypto=require('node:crypto');\nconst fs=require('node:fs');\nconst path=require('node:path');\nconst REG='https://teyza.co.za/business-registration-public.html';\nconst regions=Object.freeze({us:['https://accounts.zoho.com','https://mail.zoho.com'],eu:['https://accounts.zoho.eu','https://mail.zoho.eu'],in:['https://accounts.zoho.in','https://mail.zoho.in'],au:['https://accounts.zoho.com.au','https://mail.zoho.com.au'],jp:['https://accounts.zoho.jp','https://mail.zoho.jp'],ca:['https://accounts.zohocloud.ca','https://mail.zohocloud.ca']});\nconst variants=['approved_live','approved_pending','needs_correction','rejected'];\nconst clean=(value,max)=>typeof value==='string'?value.replace(/[\\x00-\\x1f\\x7f]/g,' ').replace(/\\s+/g,' ').trim().slice(0,max):'';\nfunction config(c){\n if(!c||typeof c!=='object'||c.enabled!==true||typeof c.rolloutStart!=='string'||!/^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ$/.test(c.rolloutStart)||!Number.isFinite(Date.parse(c.rolloutStart))||Date.parse(c.rolloutStart)>Date.now())throw Error('notification_config_required');\n if(!c.email&&!c.whatsapp)throw Error('notification_channel_required');\n if(c.email&&(!Object.hasOwn(regions,c.email.region)||!/^\\d{5,30}$/.test(c.email.accountId||'')||!['clientId','clientSecret','refreshToken'].every(k=>typeof c.email[k]==='string'&&c.email[k].length>0)))throw Error('email_config_required');\n if(c.whatsapp&&(!/^\\d{5,25}$/.test(c.whatsapp.phoneNumberId||'')||!/^v\\d+\\.\\d+$/.test(c.whatsapp.apiVersion||'')||typeof c.whatsapp.token!=='string'||c.whatsapp.token.length<20||!variants.every(k=>{\n  const t=c.whatsapp.templates?.[k];return t?.approvedContract===true&&/^[a-z0-9_]{1,512}$/.test(t.name||'')&&/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(t.language||'')&&t.bodyFields==='businessName,detail';\n })))throw Error('approved_whatsapp_contract_required');\n return c;\n}\nasync function json(fetchImpl,url,opts){\n const r=await fetchImpl(url,{...opts,redirect:'error',signal:AbortSignal.timeout(15000)});\n if(!r.ok)throw Error('provider_request_not_accepted');\n const b=await r.json();if(!b||typeof b!=='object')throw Error('invalid_provider_response');return b;\n}\nasync function listingLive(fetchImpl,job){\n const p=job.probe;\n if(job.decision!=='approved'||job.active!==true||!p||typeof p.id!=='string'||!/^[a-f0-9-]{36}$/.test(p.id)||!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||p.lat< -35||p.lat> -22||p.lon<16||p.lon>34||!['spaza','variety','wholesale'].includes(p.category))return false;\n try{\n  const u=new URL('https://teyza.co.za/api/registration/v1/approved-listings');\n  u.search=new URLSearchParams({lat:String(p.lat),lon:String(p.lon),radius:'1000',category:p.category}).toString();\n  const b=await json(fetchImpl,u,{method:'GET',headers:{Accept:'application/json'}});\n  return b.schema===1&&b.provider==='teyza_verified'&&Array.isArray(b.entries)&&b.entries.some(e=>e.id===p.id&&e.teyzaVerified===true);\n }catch{return false;}\n}\nfunction message(job,live){\n const name=clean(job.businessName,120)||'Your business',reason=clean(job.reason,500);\n let key,subject,detail;\n if(job.decision==='approved'){\n  key=live?'approved_live':'approved_pending';subject='Welcome to Teyza — business approved';\n  detail=live?'Your business listing is live on Teyza.':job.active?'Your listing membership is active; map publication has not yet been confirmed.':'Your business is approved; listing activation has not yet been confirmed.';\n  if(['listing','plus'].includes(job.tier)){\n   const rate=job.tier==='plus'?'R99':'R59';\n   detail='Your first payment of R59 is due on approval. Open the Teyza app to check your payment status and receipt. Your membership renews at '+rate+' per month until cancelled.';\n  }\n  if(job.freeActive===true)detail+=' Your free listing membership has been activated.';\n }else if(job.decision==='needs_correction'&&reason){key='needs_correction';subject='Teyza registration — information required';detail=reason;}\n else if(job.decision==='rejected'&&reason){key='rejected';subject='Teyza registration — decision';detail=reason;}\n else throw Error('decision_not_supported');\n const action=key==='needs_correction'?'Sign in with your original account to correct the requested information and resubmit.':key==='rejected'?'Sign in with your original account to review the decision and contact support if needed.':'Sign in with your original account to view your business registration and membership.';\n return {key,name,detail,subject,body:(job.decision==='approved'?'Welcome to Teyza! '+name+' has been approved.':job.decision==='needs_correction'?name+' requires additional registration information.':name+' has not been approved.')+'\\n\\n'+detail+'\\n\\n'+action+'\\n'+REG+'\\n'+(job.decision==='approved'?'\\nAndroid: https://teyza.co.za/a.html\\n iPhone: https://teyza.co.za/i.html\\n':'')+'\\nTEYZA SA (PTY) LTD'};\n}\nasync function sendEmail(fetchImpl,c,recipient,m){\n if(!/^[^\\s,;<>]+@[^\\s,;<>]+\\.[^\\s,;<>]+$/.test(recipient)||recipient.length>254)throw Error('invalid_recipient');\n const [accounts,mail]=regions[c.region];\n const token=await json(fetchImpl,accounts+'/oauth/v2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:c.clientId,client_secret:c.clientSecret,refresh_token:c.refreshToken})});\n if(typeof token.access_token!=='string'||!token.access_token||token.error)throw Error('email_auth_not_accepted');\n const r=await json(fetchImpl,mail+'/api/accounts/'+c.accountId+'/messages',{method:'POST',headers:{Authorization:'Zoho-oauthtoken '+token.access_token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({fromAddress:'support@teyza.co.za',toAddress:recipient,subject:m.subject,content:m.body,mailFormat:'plaintext',encoding:'UTF-8'})});\n const id=r?.data?.messageId;\n if(Number(r?.status?.code)!==200||!(typeof id==='string'&&/^\\d{1,40}$/.test(id)||Number.isSafeInteger(id)&&id>0))throw Error('email_acceptance_uncertain');\n return String(id);\n}\nasync function sendWhatsApp(fetchImpl,c,recipient,m){\n if(!/^\\+27[1-9]\\d{8}$/.test(recipient))throw Error('invalid_recipient');\n const t=c.templates[m.key];\n const r=await json(fetchImpl,'https://graph.facebook.com/'+c.apiVersion+'/'+c.phoneNumberId+'/messages',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:recipient.slice(1),type:'template',template:{name:t.name,language:{code:t.language},components:[{type:'body',parameters:[{type:'text',text:m.name},{type:'text',text:m.detail}]}]}})});\n const id=r?.messages?.[0]?.id;\n if(typeof id!=='string'||!/^wamid\\.[A-Za-z0-9_+/=.-]{1,490}$/.test(id))throw Error('whatsapp_acceptance_uncertain');\n return id;\n}\nasync function run({db,settings,fetchImpl=globalThis.fetch,maxPerChannel=4,membershipOnly=false}){\n const c=config(settings);\n const role=(await db.query('SELECT current_user AS role')).rows[0]?.role;\n if(role!==(membershipOnly?'teyza_member_mail':'teyza_registration_notifier'))throw Error('notification_role_mismatch');\n if(!Number.isSafeInteger(maxPerChannel)||maxPerChannel<1||maxPerChannel>10)throw Error('invalid_limit');\n const counts={accepted:0,needs_review:0,skipped:0};\n for(const channel of ['email','whatsapp']){\n  if(!c[channel]||(membershipOnly&&channel!=='email'))continue;\n  for(let i=0;i<maxPerChannel;i++){\n   const attempt=crypto.randomUUID();\n   const j=(await db.query(membershipOnly?'SELECT teyza_registration.member_claim_mail($1,$2,$3) AS job':'SELECT teyza_registration.claim_registration_decision($1,$2,$3) AS job',[channel,c.rolloutStart,attempt])).rows[0]?.job;\n   if(j?.status==='empty')break;\n   if(j?.status==='skipped'){counts.skipped++;continue;}\n   if(j?.status!=='claimed'||j.attempt!==attempt||j.channel!==channel)throw Error('claim_not_confirmed');\n   let accepted=null;\n   try{\n    const m=message(j,await listingLive(fetchImpl,j));\n    accepted=await (channel==='email'?sendEmail:sendWhatsApp)(fetchImpl,c[channel],j.recipient,m);\n   }catch{/* Provider may have accepted before a network failure. Never retry. */}\n   const status=accepted?'accepted':'needs_review';\n   const settled=(await db.query('SELECT teyza_registration.settle_registration_decision($1,$2,$3) AS settled',[attempt,status,accepted])).rows[0]?.settled;\n   if(settled!==true)throw Error('notification_settlement_uncertain');\n   counts[status]++;\n  }\n }\n return counts;\n}\nasync function main(){\n if(process.env.TEYZA_DECISION_NOTIFICATIONS_ENABLED!=='true'){process.stdout.write('Decision notifications disabled.\\n');return;}\n let db;\n try{\n  const folder=process.env.CREDENTIALS_DIRECTORY;\n  if(!folder||!path.isAbsolute(folder))throw Error('notification_credential_required');\n  const settings=config(JSON.parse(fs.readFileSync(path.join(folder,'notification-config'),'utf8')));\n  const {Pool}=require('pg');\n  const membershipOnly=process.env.TEYZA_MEMBERSHIP_MAIL==='true';\n  db=new Pool({database:'teyza_staff',host:'/var/run/postgresql',user:membershipOnly?'teyza_member_mail':'teyza_registration_notifier',max:1,connectionTimeoutMillis:4000,statement_timeout:8000});\n  const result=await run({db,settings,membershipOnly});process.stdout.write(JSON.stringify(result)+'\\n');\n }catch{process.stderr.write('Decision notification worker stopped; inspect held or uncertain attempts without replaying them.\\n');process.exitCode=1;}\n finally{await db?.end();}\n}\nif(require.main===module)void main();\nmodule.exports={run,message,listingLive,config};\n"})
STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
PAY=Path('/opt/teyza-registration-payment')
EVIDENCE=Path('/opt/teyza-registration-live-services/services/teyza-vps-registration')
ADMIN='admin-public-review-ui-gps-v2.js'
GATE='public-evidence-gateway.cjs'
HTML='business-registration-public.html'
JS=[k for k in DATA if k.endswith('.mjs')]
TARGETS={GATE:EVIDENCE/GATE,ADMIN:STAFF/'app-business-review-110.js',HTML:SITE/HTML,
         **{n:SITE/'registration-release/js'/n for n in JS}}
URLS={ADMIN:'https://admin.teyza.co.za/admin/staff-business-review-110.js',HTML:'https://teyza.co.za/'+HTML,
      **{n:'https://teyza.co.za/registration-release/js/'+n for n in JS}}
def need(value,msg):
    if not value:raise RuntimeError(msg)
def run(*cmd,data=None):
    p=subprocess.run([str(x) for x in cmd],input=data,capture_output=True,timeout=80)
    if p.returncode:
        if 'psql' in cmd:
            for line in p.stderr.decode(errors='replace').splitlines():
                if 'ERROR:' in line:print(line[:150])
        raise RuntimeError('Failed '+str(cmd[0])+' '+str(cmd[1])+' code '+str(p.returncode))
    return p.stdout
def get(url):
    return run('curl','--disable','--proto','=https','-fsS','--max-time','25','--retry','1',
               '--max-filesize','5000000','-H','Cache-Control: no-cache',url)
def patch(name,raw):
    text=raw.decode().replace('\r\n','\n')
    changes=DATA[name]
    if name=='registration-public-identity.mjs' and 'billingApi' not in text:
        need('const f=await createPublicEvidenceApi(' in text and "if(f.state==='approved')" in text and 'async function run(action)' in text,'Unexpected sign-in page')
        changes=[NO_BILLING]+[pair for pair in changes if "billingApi.billingStatus()" not in pair[0]]
    for i,(old,new) in enumerate(changes):
        need(text.count(old)==1 and new not in text,name+' change '+str(i+1)+' differs from the reviewed release')
        text=text.replace(old,new,1)
    updated=text.encode()
    if name!=HTML:
        run('node','--input-type='+('module' if name.endswith('.mjs') else 'commonjs'),'--check',data=updated)
    return updated
def compare():
    errors=[]
    for name,url in URLS.items():
        try:
            raw=get(url)
            patch(name,raw)
            print(name,'compatible',hashlib.sha256(raw).hexdigest()[:16],flush=True)
        except Exception as e:
            errors.append(name)
            print(name,str(e),flush=True)
    need(not errors,'Public release differs. No changes made.')

SERVICE='teyza-membership-117'
SYSTEM=Path('/etc/systemd/system')
KEY=PAY/'private/membership-key-117'
SECRET=PAY/'private/paystack-secret'
WORKER=PAY/'membership-worker.cjs'
PUSH=PAY/'private/membership-firebase.json'
USER='teyza_registration_payment'
TIMER=SYSTEM/(SERVICE+'.timer')
UNIT=SYSTEM/(SERVICE+'.service')
TIMER_TEXT="""[Unit]
Description=Teyza membership approval and renewals

[Timer]
OnActiveSec=10s
OnUnitInactiveSec=15s
AccuracySec=1s

[Install]
WantedBy=timers.target
"""
def unit(push):
    extra=''
    if push:
        extra=f"""LoadCredential=firebase:{PUSH}
Environment=GOOGLE_APPLICATION_CREDENTIALS=%d/firebase
Environment=TEYZA_MEMBERSHIP_PUSH=true"""
    return f"""[Unit]
Description=Teyza membership collections and notification outbox
After=postgresql.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User={USER}
Group={USER}
WorkingDirectory={PAY}
LoadCredential=membership-key:{KEY}
LoadCredential=paystack-secret:{SECRET}
Environment=TEYZA_MEMBERSHIP_LIVE=accepted-v1
Environment=NODE_PATH={MODULES}
{extra}
ExecStart=/usr/bin/node {WORKER}
LimitCORE=0
TimeoutStartSec=900
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
CapabilityBoundingSet=
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
MemoryMax=256M
TasksMax=48
"""
import json,pwd,re
MAILUSER='teyza_member_mail'
MAILCONF=Path('/etc/teyza-registration-notifier/notification-config.json')
MAILUNIT=SYSTEM/'teyza-member-mail-117.service'
MAILTIMER=SYSTEM/'teyza-member-mail-117.timer'
MAILSCRIPT=Path('/opt/teyza-member-mail-117.cjs')
CARDUNIT=SYSTEM/'teyza-membership-card.service'
CARD=PAY/'membership-card.cjs'
PAGE=PAY/'membership-card.html'
NGINX=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
SOCKET='/run/teyza-membership-card/verify.sock'
MODULES=str(PAY/'node_modules')+':'+str(EVIDENCE/'node_modules')+':'+str(STAFF/'node_modules')
def nginx_patch(raw):
    anchor=b'location = /api/commerce/v1/payment {'
    need(raw.count(anchor)==1 and b'/membership/card' not in raw and
         b'limit_req zone=teyza_combined_evidence ' in raw and
         b'limit_conn teyza_combined_evidence_connections ' in raw,'Registration routes differ')
    blocks=[]
    for suffix,method,limit in [('', 'GET',2),('/start','POST',2),('/event','POST',128)]:
        blocks.append(f"""location = /membership/card{suffix} {{
        limit_except {method} {{ deny all; }}
        if ($args != "") {{ return 400; }}
        limit_req zone=teyza_combined_evidence burst=15 nodelay;
        limit_req_status 429;
        limit_conn teyza_combined_evidence_connections 8;
        limit_conn_status 429;
        client_max_body_size {limit}k;
        client_body_buffer_size 132k;
        client_body_in_file_only off;
        client_body_timeout 15s;
        access_log off;
        proxy_cache off;
        proxy_buffering off;
        proxy_request_buffering on;
        proxy_pass_request_headers off;
        proxy_http_version 1.1;
        proxy_set_header Host teyza.co.za;
        proxy_set_header Content-Type $http_content_type;
        proxy_set_header Origin $http_origin;
        proxy_set_header X-Paystack-Signature $http_x_paystack_signature;
        proxy_set_header Connection close;
        proxy_connect_timeout 3s;
        proxy_read_timeout 25s;
        proxy_pass http://unix:{SOCKET}:;
    }}""")
    return raw.replace(anchor,('\n    '.join(blocks)+'\n    ').encode()+anchor)
def client_unit(card):
    user=USER if card else MAILUSER
    extra=(f"""Type=simple
Group=www-data
SupplementaryGroups={USER}
WorkingDirectory={PAY}
RuntimeDirectory=teyza-membership-card
RuntimeDirectoryMode=0750
LoadCredential=membership-key:{KEY}
LoadCredential=paystack-secret:{SECRET}
Environment=TEYZA_REGISTRATION_ADD_CARD=zero-117
ExecStart=/usr/bin/node {CARD}
Restart=on-failure
RestartSec=4s""" if card else f"""Type=oneshot
Group={MAILUSER}
WorkingDirectory=/opt
LoadCredential=notification-config:{MAILCONF}
Environment=TEYZA_DECISION_NOTIFICATIONS_ENABLED=true
Environment=TEYZA_MEMBERSHIP_MAIL=true
ExecStart=/usr/bin/node {MAILSCRIPT}
TimeoutStartSec=180""")
    return f"""[Unit]
Description=Teyza membership {"R0 card verification" if card else "approval email"}
After=postgresql.service network-online.target
Wants=network-online.target

[Service]
User={user}
Environment=NODE_PATH={MODULES}
{extra}
UMask=0077
LimitCORE=0
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
CapabilityBoundingSet=
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
MemoryMax=256M
MemorySwapMax=0
TasksMax=48
""" + ('\n[Install]\nWantedBy=multi-user.target\n' if card else '')
def package(push):
    return {WORKER:DATA['membership-worker.cjs'],CARD:DATA['membership-card.cjs'],
      PAGE:DATA['membership-card.html'],MAILSCRIPT:DATA['registration-decision-worker.cjs'],
      UNIT:unit(push),TIMER:TIMER_TEXT,CARDUNIT:client_unit(True),MAILUNIT:client_unit(False),
      MAILTIMER:TIMER_TEXT.replace('approval and renewals','approval email')}
def check_private():
    problems=[]
    if not SECRET.is_file() or trusted(SECRET).st_mode&0o077 or not re.fullmatch(rb'sk_live_[A-Za-z0-9]{20,128}',SECRET.read_bytes().strip()):
        problems.append('Registration Paystack live credential')
    if not MAILCONF.is_file() or trusted(MAILCONF).st_mode&0o077:
        problems.append('Private Zoho email configuration '+str(MAILCONF))
    else:
        try:
            m=json.loads(MAILCONF.read_bytes())
            need(m.get('email'),'Email disabled')
            # Only local JSON validation. No token exchange, provider call or send.
            run('/usr/bin/node','-e',DATA['registration-decision-worker.cjs'].split('if(require.main===module)')[0]+
                "config(JSON.parse(fs.readFileSync(0,'utf8')));",data=MAILCONF.read_bytes())
        except Exception:problems.append('Enabled Zoho email settings and rollout start')
    if PUSH.is_file():
        try:
            info=json.loads(PUSH.read_bytes()) if not trusted(PUSH).st_mode&0o077 else {}
            need(info.get('type')=='service_account' and info.get('project_id')=='business-lift-3c19c' and
                 info.get('client_email') and info.get('private_key'),'Firebase project')
        except Exception:problems.append('Private Firebase service account for business-lift-3c19c')
    else:problems.append('Firebase push credential '+str(PUSH))
    for p in problems:print('Required before activation -',p,flush=True)
    return problems
def card_health():
    for _ in range(12):
        try:
            page=run('curl','--disable','-fsS','--unix-socket',SOCKET,'--max-time','3','http://localhost/membership/card')
            if b'Verify at R0' in page and b'NONCE_VALUE' not in page:return
        except RuntimeError:pass
        time.sleep(1)
    raise RuntimeError('Local R0 card service unavailable')
def check_mail_user():
    try:pwd.getpwnam(MAILUSER)
    except KeyError:return
    raise RuntimeError('Mail service account already exists. Check for an earlier install.')
def modules_probe(user,push=False):
    run('runuser','-u',user,'--','env','NODE_PATH='+MODULES,'/usr/bin/node','-e',
        "require('pg');if(typeof fetch!=='function')process.exit(2);"+("require('firebase-admin');" if push else ""))
def trusted(p):
    need(p.resolve()==p and p.is_file(),'Missing or linked '+str(p))
    for d in [p,*p.parents]:
        st=d.stat()
        need(st.st_uid==0 and not st.st_mode&0o022,'Unsafe deployment path '+str(d))
    return p.stat()
def install_file(path,data,meta=None,mode=0o644):
    fd,tmp=tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            if meta: os.fchown(fd,meta.st_uid,meta.st_gid)
            os.fchmod(fd,stat.S_IMODE(meta.st_mode) if meta else mode)
            f.write(data);f.flush();os.fsync(fd)
        os.replace(tmp,path)
    finally:
        Path(tmp).unlink(missing_ok=True)
def sql(apply=False):
    txn="BEGIN; SET LOCAL statement_timeout='40s';\n"+DATA['042_memberships.sql']+"\n"
    txn+="SET LOCAL ROLE teyza_registration_payment; SELECT COUNT(*) FROM teyza_registration.member_eligible; RESET ROLE;\n"
    txn+="ALTER ROLE teyza_member_mail LOGIN; SET LOCAL ROLE teyza_member_mail; SELECT teyza_registration.member_claim_mail('email',now(),gen_random_uuid()); RESET ROLE;\n"
    txn+=('COMMIT;' if apply else 'ROLLBACK;')
    run('runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-',data=txn.encode())
def active():
    for svc in ('teyza-public-evidence','teyza-public-review','teyza-staff','teyza-approved-listings','teyza-public-payment'):
        run('systemctl','is-active','--quiet',svc)
def prepare():
    active()
    run('nginx','-t')
    need(str(EVIDENCE) in run('systemctl','show','teyza-public-evidence','-p','ExecStart','--value').decode(),'Evidence runtime differs')
    need(str(STAFF)==run('systemctl','show','teyza-staff','-p','WorkingDirectory','--value').decode().strip(),'Staff runtime differs')
    check_mail_user()
    for p in [KEY,*package(True)]:
        need(not os.path.lexists(p),'Existing membership component. Preserve and review '+str(p))
    missing=check_private()
    push=PUSH.is_file()
    nginx=NGINX.resolve(strict=True)
    need(nginx.is_relative_to('/etc/nginx/'),'Untrusted Nginx path')
    meta=trusted(nginx);raw=nginx.read_bytes()
    need(run('nginx','-T').count(raw)==1,'Nginx site is not unique')
    nginx_change=(nginx,meta,raw,nginx_patch(raw))
    os.chdir(PAY)
    probe="""const {Client}=require('pg');
    const db=new Client({user:'teyza_registration_payment',database:'teyza_staff',host:'/var/run/postgresql',connectionTimeoutMillis:5000});
    if(typeof fetch!=='function')throw Error('node');
    db.connect().then(()=>db.query('SELECT 1')).then(()=>db.end()).catch(()=>process.exit(1));"""
    try:modules_probe(USER,push)
    except RuntimeError:raise RuntimeError('Check Node.js support for fetch and pg'+(' and firebase-admin' if push else '')+' under '+USER)
    run('runuser','-u',USER,'--','env','NODE_PATH='+MODULES,'/usr/bin/node','-e',probe)
    for key in ('membership-worker.cjs','membership-card.cjs','registration-decision-worker.cjs'):
        run('/usr/bin/node','--check',data=DATA[key].encode())
    files=[nginx_change]
    for name,path in TARGETS.items():
        meta=trusted(path)
        raw=path.read_bytes()
        if name in URLS:need(get(URLS[name])==raw,'Local and public copies differ for '+name)
        files.append((path,meta,raw,patch(name,raw)))
    sql()
    print('File and database preflight passed. Database changes rolled back.',flush=True)
    need(not missing,'Missing private settings. No registration changes made.')
    print('All three provider configurations present. Live provider delivery still needs verification.',flush=True)
    return files,push
def install(files,push):
    backup=Path(tempfile.mkdtemp(prefix='teyza-membership-117-',dir='/root'))
    print('Backup',backup,flush=True)
    for p,meta,raw,new in files:
        need(p.read_bytes()==raw,'Concurrent change '+str(p))
        (backup/p.name).write_bytes(raw)
    added=[]
    changed=[]
    created=False
    committed=False
    try:
        run('useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',MAILUSER)
        created=True
        os.chdir('/opt')
        try:modules_probe(MAILUSER)
        except RuntimeError:raise RuntimeError('The approval email service needs access to the pg module.')
        for p,data,mode in [(KEY,os.urandom(32),0o600)]+[(p,b.encode(),0o644) for p,b in package(push).items()]:
            need(not os.path.lexists(p),'Concurrent install')
            install_file(p,data,mode=mode);added.append(p)
        run('systemctl','daemon-reload')
        run('runuser','-u',USER,'--','/usr/bin/node','--check',WORKER)
        run('systemctl','start',CARDUNIT.name)
        card_health()
        for p,meta,raw,new in files:
            need(p.read_bytes()==raw,'File changed during deployment')
            install_file(p,new,meta);changed.append((p,meta,raw))
        run('systemctl','restart','teyza-public-evidence','teyza-staff')
        run('nginx','-t')
        run('systemctl','reload','nginx')
        time.sleep(3);active()
        need(b'Verify at R0' in get('https://teyza.co.za/membership/card'),'Served card verification page differs')
        for name,url in URLS.items():
            need(get(url)==TARGETS[name].read_bytes(),'Served update differs for '+name)
        sql(True)
        committed=True
        run('systemctl','enable','--now',CARDUNIT.name,TIMER.name,MAILTIMER.name)
        for component in (MAILUNIT,UNIT):
            run('systemctl','start',component.name)
        verify_install()
        print('Membership code installed. R0 registration, approval email, push and automatic collection enabled. No test card charged.')
    except BaseException:
        if not committed:
            for p,meta,raw in reversed(changed):install_file(p,raw,meta)
            if CARDUNIT in added:
                try:run('systemctl','stop',CARDUNIT.name)
                except RuntimeError:pass
            for p in reversed(added):p.unlink(missing_ok=True)
            run('systemctl','daemon-reload')
            if created:run('userdel',MAILUSER)
            if changed:
                run('nginx','-t')
                run('systemctl','reload','nginx')
                run('systemctl','restart','teyza-public-evidence','teyza-staff')
        else:
            print('Migration committed. Keep the membership key. Inspect the timer and service before restarting.')
        raise
READINESS_SQL="""BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog,teyza_registration,pg_temp;
SELECT jsonb_build_object(
 'new_memberships',count(*),
 'r0_card_verified',count(*) FILTER (WHERE zero_proof IS NOT NULL),
 'approved',count(*) FILTER (WHERE approved_at IS NOT NULL),
 'approved_without_r0',count(*) FILTER (WHERE approved_at IS NOT NULL AND zero_proof IS NULL),
 'first_r59_verified',(SELECT count(*) FROM membership_attempts WHERE cycle=0 AND state='paid' AND cents=5900),
 'first_payment_pending',(SELECT count(*) FROM membership_attempts WHERE cycle=0 AND state IN ('processing','checkout','queued')),
 'first_payment_failed_or_review',(SELECT count(*) FROM membership_attempts WHERE cycle=0 AND state IN ('failed','review')),
 'approval_email_accepted',(SELECT count(*) FROM decision_notification_outbox o JOIN memberships m USING(intake_id)
  WHERE channel='email' AND decision='approved' AND status='accepted'),
 'approval_email_held_or_uncertain',(SELECT count(*) FROM decision_notification_outbox o JOIN memberships m USING(intake_id)
  WHERE channel='email' AND decision='approved' AND status IN ('held','sending','needs_review')),
 'approval_inbox_written',(SELECT count(*) FROM membership_events WHERE kind='approved' AND delivered_at IS NOT NULL)
) FROM memberships;
ROLLBACK;"""
def verify_install():
    active()
    run('nginx','-t')
    card_health()
    for name,url in URLS.items():
        raw=TARGETS[name].read_bytes()
        need(get(url)==raw and (name!=HTML or b'R1,188 VOUCHER' not in raw),'Check served copy of '+name)
    need(b'Verify at R0' in get('https://teyza.co.za/membership/card'),'R0 card page unavailable')
    for file,content in package(True).items():
        need(file.read_bytes()==content.encode(),'Installed file differs '+str(file))
    for component in (CARDUNIT,TIMER,MAILTIMER):
        run('systemctl','is-active','--quiet',component.name)
    for component in (MAILUNIT,UNIT):
        need(run('systemctl','show',component.name,'-p','Result','--value').strip()==b'success','Check '+component.name)
        need(run('systemctl','show',component.name,'-p','ExecMainExitTimestamp','--value').strip() not in (b'',b'n/a'),
             'No completed run yet for '+component.name)
    output=run('runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-',data=READINESS_SQL.encode())
    counts=json.loads(output)
    print('Database totals for the new plans only',flush=True)
    print(json.dumps(counts,indent=2,sort_keys=True),flush=True)
    need(counts['approved_without_r0']==0,'Inspect approvals without R0 proof')
    print('Email acceptance and inbox creation cannot confirm device display or delivery to an inbox.')
def main():
    action=sys.argv[1:] or ['preflight']
    if action==['compare']:return compare()
    need(os.geteuid()==0 and action in (['preflight'],['install-zero'],['verify']),'Use sudo for preflight, install-zero or verify')
    os.umask(0o077)
    with open('/run/teyza-membership-117.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if action==['verify']:return verify_install()
        files,push=prepare()
        if action==['install-zero']:install(files,push)
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED',str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True)
        sys.exit(1)
