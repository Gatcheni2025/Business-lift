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
   "    if(row.membership)showPayment(guide.panels[5]);\n    else el('p',row.mode==='voucher'?'12 months free listing — reserved welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[5]);\n"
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
   " return {billingStatus:async()=>billing(await call('billing-status',{})),cancelBilling:async()=>billing(await call('billing-cancel',{confirm:true})),finalStatus:async()=>final(await call('final-status',{})),entry:{readiness:()=>readiness(true),status:()=>entry('entry-status',{}),save:(details,genuine,consent)=>entry('entry-save',{details,noticeVersion,genuine,consent}),withdraw:()=>entry('entry-withdraw',{confirm:true})},\n",
   " return {manageMembership:async membershipAction=>final(await call('billing-cancel',{membershipAction,confirm:true})),billingStatus:async()=>billing(await call('billing-status',{})),cancelBilling:async()=>billing(await call('billing-cancel',{confirm:true})),finalStatus:async()=>final(await call('final-status',{})),entry:{readiness:()=>readiness(true),status:()=>entry('entry-status',{}),save:(details,genuine,consent)=>entry('entry-save',{details,noticeVersion,genuine,consent}),withdraw:()=>entry('entry-withdraw',{confirm:true})},\n"
  ],
  [
   " membershipStatus:async()=>membership(await verified('membership-status',{})),chooseMembership:async(mode,reference)=>membership(await verified('membership-choose',{mode,reference,termsVersion:'enhanced-listing-card-verification-v1-20261203',confirm:true})),\n",
   " savePlan:async mode=>{\n  const x=await verified('membership-choose',{mode,reference:null,termsVersion:'za-membership-59-v1',confirm:true});\n  if(x?.tier!==mode||x.registrationCents!==0)throw Error('Plan selection unavailable');\n },membershipStatus:async()=>membership(await verified('membership-status',{})),chooseMembership:async(mode,reference)=>membership(await verified('membership-choose',{mode,reference,termsVersion:'enhanced-listing-card-verification-v1-20261203',confirm:true})),\n"
  ]
 ],
 "registration-public-identity.mjs": [
  [
   "    try{render(await billingApi.billingStatus());}catch{if(current())status.textContent='Membership billing status is temporarily unavailable. Contact Teyza support.';}\n",
   "    if(f.membership){\n     const showPlan=x=>{\n      if(!current()||!x.membership)return;\n      section.replaceChildren(status);\n      const m=x.membership;\n      const add=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;section.append(n);return n;};\n      status.textContent=(m.tier==='plus'?'Business Plus':'Business Listing')+' · '+(x.membershipActive?'Active':'Approved, awaiting activation');\n      add('p',m.cancelled?'Future payments cancelled.':m.nextDue?'Next payment R'+m.renewalCents/100+' on '+date(new Date(m.nextDue))+'.':'First payment R59. Then R'+m.renewalCents/100+' per month.');\n      const action=(text,fn)=>{const b=add('button',text);b.type='button';b.className='secondary block';b.onclick=()=>void run(async()=>{if(!current())return;b.disabled=true;try{showPlan(await fn());}finally{if(current())b.disabled=false;}});};\n      if(m.paymentState==='checkout'&&/^https:\\/\\/checkout\\.paystack\\.com\\/[a-zA-Z0-9_-]+$/.test(m.checkoutUrl)){\n       const link=add('a','Pay R'+(m.cycle?m.renewalCents/100:59)+' securely with Paystack');link.href=m.checkoutUrl;link.className='primary block';\n      }else if(m.paymentState==='failed')action('Retry with another card',()=>billingApi.manageMembership('retry'));\n      else if(m.paymentState==='review')add('p','Your payment needs a review. Please contact support before paying again.');\n      else if(['queued','processing'].includes(m.paymentState))add('p','Payment is being prepared or verified. Refresh in a minute.');\n      action('Refresh payment status',()=>billingApi.finalStatus());\n      if(!m.cancelled)action('Cancel future payments',()=>window.confirm('Cancel future payments? An existing payment may still complete.')?billingApi.manageMembership('cancel'):Promise.resolve(x));\n      for(const r of m.receipts)add('p','Receipt · '+date(new Date(r.paidAt))+' · R'+r.amountCents/100+' · '+r.reference);\n     };\n     showPlan(f);\n    }else try{render(await billingApi.billingStatus());}catch{if(current())status.textContent='Membership billing status is temporarily unavailable. Contact Teyza support.';}\n"
  ]
 ],
 "registration-real-evidence.mjs": [
  [
   "     if(!panel.isConnected)return;savedMembership=m;onStage(8);panelTitle.textContent='Choose your business listing';choices.replaceChildren();\n",
   "     if(!panel.isConnected)return;savedMembership=m;onStage(8);panelTitle.textContent='Choose your business listing';choices.replaceChildren();\n     if(finalOnly&&api.savePlan&&((m.state==='choose_membership'&&!m.welcomeReference)||m.paidPlan)){\n      onStage(8);panelTitle.textContent='Choose your membership';\n      message.textContent='R0 today. Pay only after Teyza approves your business.';\n      const group=el('fieldset',undefined,choices);group.className='teyza-service-options';\n      el('legend','Monthly membership',group);\n      let selected;\n      for(const [tier,title,rate,details] of [\n       ['listing','Business Listing','R59 per month','Verified profile, map visibility, calls and enquiries. Online selling is excluded.'],\n       ['plus','Business Plus','R59 first month, then R99 per month','Everything in Listing, plus online selling, bookings and order management.']]){\n       const label=el('label',undefined,group);\n       label.style.cssText='display:block;border:1px solid #bdd6cb;border-radius:16px;padding:16px;margin:10px 0;cursor:pointer';\n       const radio=el('input',undefined,label);radio.type='radio';radio.name='teyza-plan';radio.value=tier;\n       el('strong',' '+title,label);el('h3',rate,label);el('span',details,label);\n       radio.addEventListener('change',()=>{\n        selected=tier;agree.checked=false;\n        summary.textContent='R59 after approval. Monthly renewal '+(tier==='plus'?'R99':'R59')+'. Advertising is optional and billed separately.';\n       });\n      }\n      const summary=el('p','Select a plan to see your renewal amount.',choices);\n      summary.setAttribute('aria-live','polite');\n      el('p','After approval, complete your first payment on Paystack. If your card supports repeat payments, Teyza will use it for monthly renewals until you cancel. Otherwise, you can pay manually.',choices);\n      const about=el('textarea',undefined,el('label','About your business',choices));about.maxLength=1000;about.required=true;about.value=serviceDraft.aboutBusiness;\n      about.placeholder='Tell customers what you sell or offer.';about.style.cssText='width:100%;min-height:100px;padding:12px;font:inherit';\n      const agree=check('I confirm my business details and agree to the selected plan, first payment after approval and monthly card renewals at the price shown. I can cancel future payments.',choices);\n      button('Submit for approval · R0 today',choices,async()=>{\n       if(!selected||!agree.checked){message.textContent='Select your membership and confirm the payment terms.';return;}\n       const description=about.value.trim().replace(/\\s+/g,' ');\n       if(description.length<10){message.textContent='Enter at least 10 characters about your business.';about.focus();return;}\n       serviceDraft.aboutBusiness=description;\n       try{\n        await api.savePlan(selected);\n        const services=selected==='plus'?['teyza:listing','teyza:selling']:['teyza:listing'];\n        showFinal(await api.finalSubmit(review.revision,services,description),true);\n       }catch{message.textContent='Submission could not be confirmed. Refresh your status before trying again. No payment was requested.';}\n      });\n      return;\n     }\n"
  ],
  [
   "    message.textContent='Retrieving your free listing offer. No payment will be collected.';\n",
   "    message.textContent='Checking your membership options. Registration is free.';\n"
  ]
 ],
 "042_memberships.sql": "-- Apply atomically with psql -1. No existing card, voucher or subscription is enrolled.\nSET LOCAL lock_timeout='5s';\nSET LOCAL search_path=pg_catalog,teyza_registration,pg_temp;\nCREATE TABLE teyza_registration.memberships (\n intake_id uuid PRIMARY KEY REFERENCES public_membership_intents ON DELETE CASCADE,\n tier text NOT NULL CHECK(tier IN ('listing','plus')),\n terms text NOT NULL CHECK(terms='za-membership-59-v1'),\n agreed_at timestamptz NOT NULL DEFAULT clock_timestamp(),\n approved_at timestamptz, cancelled_at timestamptz,\n cycle integer NOT NULL DEFAULT 0 CHECK(cycle>=0),\n zero_proof text UNIQUE, zero_consent_at timestamptz, zero_verified_at timestamptz,\n due_at timestamptz, authorization_box text, authorization_email text,\n CHECK((authorization_box IS NULL)=(authorization_email IS NULL))\n);\nCREATE TABLE teyza_registration.membership_attempts (\n reference text PRIMARY KEY DEFAULT 'TZM-'||replace(gen_random_uuid()::text,'-',''),\n intake_id uuid NOT NULL REFERENCES memberships ON DELETE RESTRICT,\n cycle integer NOT NULL, cents integer NOT NULL CHECK(cents IN (5900,9900)),\n state text NOT NULL CHECK(state IN ('queued','processing','checkout','paid','failed','review')),\n email text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),\n checked_at timestamptz, checkout_url text, transaction_id text UNIQUE, paid_at timestamptz,\n CHECK((state='paid')=(transaction_id IS NOT NULL AND paid_at IS NOT NULL))\n);\nCREATE UNIQUE INDEX membership_one_collection ON membership_attempts(intake_id,cycle) WHERE state<>'failed';\nCREATE TABLE teyza_registration.membership_events (\n event_key text PRIMARY KEY, intake_id uuid NOT NULL REFERENCES memberships ON DELETE CASCADE,\n kind text NOT NULL CHECK(kind IN ('approved','paid','failed','reminder','cancelled')),\n cents integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), delivered_at timestamptz\n);\nREVOKE ALL ON memberships,membership_attempts,membership_events FROM PUBLIC;\nALTER TABLE public_membership_intents DROP CONSTRAINT public_membership_intents_terms_version_check,\n ADD CONSTRAINT membership_terms_check CHECK(terms_version='enhanced-listing-card-verification-v1-20261203'\n OR (terms_version='za-membership-59-v1' AND mode='card'));\nALTER TABLE public_listing_entitlements DROP CONSTRAINT listing_entitlement_source_check,\n ADD CONSTRAINT listing_entitlement_source_check CHECK(\n (source='voucher' AND voucher_reference IS NOT NULL AND card_payment_id IS NULL) OR\n (source='card' AND voucher_reference IS NULL AND card_payment_id IS NOT NULL) OR\n (source='membership' AND voucher_reference IS NULL AND card_payment_id IS NULL));\n\n-- Keep all evidence, address, history and reviewer checks from the installed functions.\n-- Abort on drift instead of overwriting custom production definitions.\nCREATE FUNCTION pg_temp.change_member_fn(sig regprocedure, anchor text, replacement text)\nRETURNS void LANGUAGE plpgsql AS $$\nDECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');\nBEGIN\n IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM 2 THEN\n  RAISE EXCEPTION 'Membership migration stopped at %: unmatched %',sig,anchor;\n END IF;\n EXECUTE replace(code,anchor,replacement);\nEND $$;\nSELECT pg_temp.change_member_fn('public_membership_status(text,text,text,text)',\n 'PERFORM teyza_registration.ensure_welcome_voucher(who,NULL);','-- Only previously issued welcome vouchers remain eligible.');\nSELECT pg_temp.change_member_fn('final_current_membership(uuid,jsonb)',\n $a$IF p_context->>'reviewState'='pending_review' THEN RETURN false;$a$,\n $a$IF m.terms_version='za-membership-59-v1' THEN\n  RETURN EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=p_intake AND approved_at IS NULL);\n END IF;\n IF p_context->>'reviewState'='pending_review' THEN RETURN false;$a$);\nSELECT pg_temp.change_member_fn('follow_submitted_evidence_review()',\n $a$m.mode IS DISTINCT FROM 'voucher'$a$,\n $a$(m.mode IS DISTINCT FROM 'voucher' AND m.terms_version<>'za-membership-59-v1')$a$);\nSELECT pg_temp.change_member_fn('follow_submitted_evidence_review()',\n $a$OR m.voucher_place_id IS DISTINCT FROM snap->>'placeId'$a$,\n $a$OR (m.mode='voucher' AND m.voucher_place_id IS DISTINCT FROM snap->>'placeId')$a$);\nSELECT pg_temp.change_member_fn('record_final_registration_decision()',\n $a$IF FOUND AND v.mode='voucher' AND NOT EXISTS$a$,\n $a$IF FOUND AND (v.mode='voucher' OR v.terms_version='za-membership-59-v1') AND NOT EXISTS$a$);\nSELECT pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',\n $a$ELSE\n  SELECT * INTO card FROM teyza_registration.public_card_verifications$a$,\n $a$ELSIF m.terms_version<>'za-membership-59-v1' THEN\n  SELECT * INTO card FROM teyza_registration.public_card_verifications$a$);\nSELECT pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',\n $a$ELSE\n   record:=record||jsonb_build_object('card',$a$,\n $a$ELSIF m.terms_version='za-membership-59-v1' THEN\n   record:=jsonb_set(record,'{plan}',(record->'plan')||jsonb_build_object(\n    'listingMonthlyCents',5900,'firstPaymentCents',5900,'termsVersion',m.terms_version,\n    'tier',CASE WHEN f.services ? 'teyza:selling' THEN 'plus' ELSE 'listing' END));\n  ELSE\n   record:=record||jsonb_build_object('card',$a$);\nSELECT pg_temp.change_member_fn('enrol_approved_card_listing()',\n 'SELECT * INTO p FROM teyza_registration.public_card_verifications',\n $a$IF EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=NEW.intake_id) THEN RETURN NEW; END IF;\n SELECT * INTO p FROM teyza_registration.public_card_verifications$a$);\n-- All new plans are selected via the verified public gateway. Quotes come from the server.\nCREATE FUNCTION teyza_registration.membership_select(uid text,provider text,subject text,email text,plan text,version text,consent boolean)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE who uuid; g jsonb;\nBEGIN\n IF consent IS DISTINCT FROM true OR version IS DISTINCT FROM 'za-membership-59-v1'\n OR plan IS NULL OR plan NOT IN ('listing','plus') THEN RETURN jsonb_build_object('status',400); END IF;\n PERFORM pg_advisory_xact_lock(7348627,1);\n who:=public_contact_owner(uid,provider,subject,email);\n IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;\n g:=public_membership_context(who);\n IF g IS NULL OR EXISTS(SELECT FROM public_final_submissions WHERE intake_id=who AND state NOT IN ('withdrawn','needs_correction'))\n OR EXISTS(SELECT FROM public_card_verifications WHERE intake_id=who)\n OR EXISTS(SELECT FROM public_membership_intents WHERE intake_id=who AND terms_version<>version)\n OR EXISTS(SELECT FROM welcome_listing_vouchers WHERE intake_id=who)\n THEN RETURN jsonb_build_object('status',409); END IF;\n INSERT INTO public_membership_intents(intake_id,review_revision,snapshot_hash,mode,expires_at,terms_version)\n VALUES(who,(g->>'revision')::int,g->>'hash','card',least((g->>'expiresAt')::timestamptz,clock_timestamp()+interval '6 days'),version)\n ON CONFLICT(intake_id) DO UPDATE SET review_revision=excluded.review_revision,snapshot_hash=excluded.snapshot_hash,\n selected_at=excluded.selected_at,expires_at=excluded.expires_at;\n INSERT INTO memberships(intake_id,tier,terms) VALUES(who,plan,version)\n ON CONFLICT(intake_id) DO UPDATE SET tier=excluded.tier,agreed_at=excluded.agreed_at,authorization_box=NULL,authorization_email=NULL;\n RETURN jsonb_build_object('status',200,'result',jsonb_build_object('tier',plan,'registrationCents',0));\nEND $$;\nREVOKE ALL ON FUNCTION membership_select(text,text,text,text,text,text,boolean) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION membership_select(text,text,text,text,text,text,boolean) TO teyza_public_evidence;\n\n-- Only the payment role may attach a reusable authorization while the application\n-- is still awaiting approval. A signed callback is insufficient without the original\n-- server-side ADD_CARD binding and separate authorization for collection on approval.\nCREATE FUNCTION teyza_registration.member_bind_zero(who uuid,recipient text,plan text,consent_at timestamptz,verified_at timestamptz,proof text,box text)\nRETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nBEGIN\n IF proof IS NULL OR proof !~ '^[a-f0-9]{64}$' OR box IS NULL OR length(box) NOT BETWEEN 44 AND 2048\n OR consent_at IS NULL OR verified_at IS NULL OR verified_at<consent_at OR verified_at>clock_timestamp()+interval '1 minute'\n THEN RETURN false; END IF;\n PERFORM pg_advisory_xact_lock(7348627,1);\n UPDATE memberships m SET authorization_box=box,authorization_email=recipient,zero_proof=proof,zero_consent_at=consent_at,zero_verified_at=verified_at\n FROM owner_intake i JOIN public_final_submissions f USING(intake_id) JOIN public_membership_intents p USING(intake_id)\n WHERE m.intake_id=who AND i.intake_id=who AND lower(btrim(i.verified_email))=recipient AND f.state='pending_review'\n AND m.tier=plan AND m.agreed_at<=consent_at AND p.terms_version=m.terms AND p.expires_at>clock_timestamp()\n AND m.approved_at IS NULL AND m.cycle=0 AND m.cancelled_at IS NULL AND m.zero_proof IS NULL\n AND NOT EXISTS(SELECT FROM memberships prior WHERE prior.zero_proof=proof);\n RETURN FOUND;\nEND $$;\nREVOKE ALL ON FUNCTION member_bind_zero(uuid,text,text,timestamptz,timestamptz,text,text) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION member_bind_zero(uuid,text,text,timestamptz,timestamptz,text,text) TO teyza_registration_payment;\n\nCREATE FUNCTION teyza_registration.membership_decision() RETURNS trigger\nLANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE m memberships%ROWTYPE;\nBEGIN\n SELECT * INTO m FROM memberships WHERE intake_id=NEW.intake_id FOR UPDATE;\n IF NOT FOUND THEN RETURN NEW; END IF;\n IF NEW.services IS DISTINCT FROM (CASE WHEN m.tier='plus' THEN '[\"teyza:listing\",\"teyza:selling\"]'::jsonb ELSE '[\"teyza:listing\"]'::jsonb END)\n OR NEW.mode<>'card' THEN RAISE EXCEPTION 'Membership selection differs from consent'; END IF;\n IF NEW.state='approved' AND m.approved_at IS NULL THEN\n  UPDATE memberships SET approved_at=clock_timestamp(), due_at=clock_timestamp() WHERE intake_id=m.intake_id;\n  INSERT INTO membership_events VALUES(m.intake_id||'-approved',m.intake_id,'approved',5900);\n END IF;\n RETURN NEW;\nEND $$;\nREVOKE ALL ON FUNCTION membership_decision() FROM PUBLIC;\nCREATE TRIGGER membership_decision AFTER INSERT OR UPDATE OF state ON public_final_submissions\nFOR EACH ROW EXECUTE FUNCTION membership_decision();\n\nCREATE FUNCTION teyza_registration.member_summary(who uuid, owner_view boolean) RETURNS jsonb\nLANGUAGE sql STABLE SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\n SELECT jsonb_build_object('tier',m.tier,'cycle',m.cycle,'renewalCents',CASE WHEN m.tier='plus' THEN 9900 ELSE 5900 END,\n 'nextDue',CASE WHEN m.cancelled_at IS NULL AND m.cycle>0 THEN m.due_at END,\n 'cancelled',m.cancelled_at IS NOT NULL,'cardOnFile',m.authorization_box IS NOT NULL,\n 'paymentState',CASE WHEN m.approved_at IS NULL THEN 'not_due' WHEN m.cancelled_at IS NOT NULL THEN 'cancelled'\n WHEN a.cycle=m.cycle THEN a.state WHEN m.cycle>0 AND m.due_at>now() THEN 'paid' ELSE 'queued' END,\n 'checkoutUrl',CASE WHEN owner_view AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url END,\n 'receipts',coalesce((SELECT jsonb_agg(jsonb_build_object('amountCents',p.cents,'paidAt',p.paid_at,'reference',p.reference) ORDER BY p.cycle DESC)\n FROM membership_attempts p WHERE p.intake_id=who AND p.state='paid'),'[]'::jsonb))\n FROM memberships m LEFT JOIN LATERAL (SELECT * FROM membership_attempts WHERE intake_id=who ORDER BY created_at DESC LIMIT 1) a ON true\n WHERE m.intake_id=who\n$$;\nREVOKE ALL ON FUNCTION member_summary(uuid,boolean) FROM PUBLIC;\nSELECT pg_temp.change_member_fn('final_owner_projection(uuid)',\n $a$'state',state,'revision',f.revision$a$,\n $a$'membership',teyza_registration.member_summary(p_intake,true),'state',state,'revision',f.revision$a$);\nSELECT pg_temp.change_member_fn('public_final_admin_queue(bytea,integer)',\n $a$'mode',f.mode,'submittedAt',f.submitted_at$a$,\n $a$'mode',f.mode,'membership',teyza_registration.member_summary(f.intake_id,false),'submittedAt',f.submitted_at$a$);\n\n-- Legacy commerce clients may not purchase a second selling subscription.\nCREATE FUNCTION teyza_registration.member_duplicate_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER\nSET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nBEGIN\n IF NEW.service='sell' AND EXISTS(SELECT FROM memberships m JOIN public_final_submissions f USING(intake_id)\n WHERE f.registration_id=NEW.registration_id) THEN RAISE EXCEPTION 'Use membership management'; END IF;\n RETURN NEW;\nEND $$;\nREVOKE ALL ON FUNCTION member_duplicate_guard() FROM PUBLIC;\nCREATE TRIGGER member_duplicate_guard BEFORE INSERT ON commerce_growth_payments FOR EACH ROW EXECUTE FUNCTION member_duplicate_guard();\nSELECT pg_temp.change_member_fn('commerce_selling_active(text)',\n 'AND EXISTS(',\n $a$AND CASE WHEN EXISTS(SELECT FROM teyza_registration.memberships m JOIN teyza_registration.public_final_submissions f USING(intake_id)\n JOIN teyza_registration.membership_attempts p USING(intake_id)\n WHERE f.registration_id=p_reg AND m.tier='plus' AND p.state='paid' AND p.cycle=m.cycle-1 AND m.due_at>statement_timestamp())\n THEN true ELSE false END OR teyza_registration.commerce_listing_active(p_reg) AND EXISTS($a$);\n\nCREATE VIEW teyza_registration.member_eligible AS\n SELECT m.intake_id,f.registration_id,o.verified_email,o.auth_uid\n FROM memberships m JOIN public_final_submissions f USING(intake_id)\n JOIN applications a ON a.registration_id=f.registration_id\n JOIN owner_intake o ON o.intake_id=m.intake_id AND o.canonical_owner_id=a.owner_id\n JOIN teyza.accounts u ON u.id=a.owner_id\n WHERE f.state='approved' AND a.status='approved' AND u.status='active' AND m.approved_at IS NOT NULL\n AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text\n AND NOT EXISTS(SELECT FROM public_listing_entitlements e WHERE e.registration_id=a.registration_id AND (e.source<>'membership' OR e.revoked_at IS NOT NULL))\n AND combined_history_ready();\n\n-- Claim one due payment. A committed dispatch is reconciled by reference, never repeated.\nCREATE FUNCTION teyza_registration.member_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER\n SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE m memberships%ROWTYPE; a membership_attempts%ROWTYPE; recipient text;\nBEGIN\n SELECT x.* INTO m FROM memberships x JOIN member_eligible e USING(intake_id)\n WHERE x.cancelled_at IS NULL AND x.due_at<=clock_timestamp()\n AND NOT EXISTS(SELECT FROM membership_attempts p WHERE p.intake_id=x.intake_id AND p.cycle=x.cycle)\n ORDER BY x.due_at LIMIT 1 FOR UPDATE OF x SKIP LOCKED;\n IF NOT FOUND THEN RETURN NULL; END IF;\n SELECT lower(btrim(verified_email)) INTO STRICT recipient FROM member_eligible WHERE intake_id=m.intake_id;\n INSERT INTO membership_attempts(intake_id,cycle,cents,state,email,checked_at)\n VALUES(m.intake_id,m.cycle,CASE WHEN m.cycle=0 OR m.tier='listing' THEN 5900 ELSE 9900 END,'processing',recipient,clock_timestamp())\n RETURNING * INTO a;\n RETURN to_jsonb(a)||jsonb_build_object('box',CASE WHEN m.authorization_email=recipient THEN m.authorization_box END);\nEND $$;\nCREATE FUNCTION teyza_registration.member_paid(ref text,amount integer,recipient text,tid text,ts timestamptz,box text)\nRETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE a membership_attempts%ROWTYPE; m memberships%ROWTYPE; reg text; until_at timestamptz;\nBEGIN\n SELECT * INTO a FROM membership_attempts WHERE reference=ref FOR UPDATE;\n IF NOT FOUND OR a.state NOT IN ('processing','checkout') OR amount IS DISTINCT FROM a.cents OR recipient IS DISTINCT FROM a.email\n OR tid IS NULL OR tid !~ '^[0-9]{1,20}$' OR ts IS NULL OR ts<a.created_at-interval '2 minutes' OR ts>now()+interval '2 minutes' THEN RETURN false; END IF;\n SELECT * INTO STRICT m FROM memberships WHERE intake_id=a.intake_id FOR UPDATE;\n SELECT registration_id INTO reg FROM member_eligible WHERE intake_id=m.intake_id AND lower(btrim(verified_email))=recipient;\n IF reg IS NULL OR m.cycle<>a.cycle OR ts<m.approved_at OR m.cancelled_at IS NOT NULL THEN\n  UPDATE membership_attempts SET state='review',checkout_url=NULL WHERE reference=ref;\n  RETURN false;\n END IF;\n until_at:=((ts AT TIME ZONE 'Africa/Johannesburg')+interval '1 month') AT TIME ZONE 'Africa/Johannesburg';\n INSERT INTO public_listing_entitlements(registration_id,source,starts_at,ends_at)\n VALUES(reg,'membership',ts,until_at) ON CONFLICT(registration_id) DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at\n WHERE public_listing_entitlements.source='membership' AND public_listing_entitlements.revoked_at IS NULL AND public_listing_entitlements.ends_at<=ts;\n IF NOT FOUND THEN RAISE EXCEPTION 'Conflicting listing period'; END IF;\n UPDATE membership_attempts SET state='paid',checkout_url=NULL,paid_at=ts,transaction_id=tid WHERE reference=ref;\n UPDATE memberships SET cycle=cycle+1,due_at=until_at,authorization_box=box,\n authorization_email=CASE WHEN box IS NOT NULL THEN recipient END WHERE intake_id=m.intake_id;\n INSERT INTO membership_events VALUES(ref||'-paid',m.intake_id,'paid',amount);\n RETURN true;\nEND $$;\nCREATE FUNCTION teyza_registration.member_manage(uid text,provider text,subject text,email text,op text)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\nDECLARE who uuid; m memberships%ROWTYPE;\nBEGIN\n SELECT intake_id INTO who FROM owner_intake WHERE auth_project='business-lift-3c19c' AND auth_uid=uid\n AND provider_id=provider AND provider_subject=subject AND lower(btrim(verified_email))=lower(btrim(email));\n SELECT * INTO m FROM memberships WHERE intake_id=who AND approved_at IS NOT NULL AND cancelled_at IS NULL FOR UPDATE;\n IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;\n IF op='cancel' THEN\n  UPDATE memberships SET cancelled_at=clock_timestamp(),authorization_box=NULL,authorization_email=NULL WHERE intake_id=who;\n  INSERT INTO membership_events VALUES(who||'-cancelled',who,'cancelled',0);\n ELSIF op='retry' THEN\n  IF NOT EXISTS(SELECT FROM membership_attempts WHERE intake_id=who AND cycle=m.cycle AND state='failed')\n  OR EXISTS(SELECT FROM membership_attempts WHERE intake_id=who AND cycle=m.cycle AND state<>'failed')\n  THEN RETURN jsonb_build_object('status',409); END IF;\n  UPDATE memberships SET authorization_box=NULL,authorization_email=NULL WHERE intake_id=who;\n  INSERT INTO membership_attempts(intake_id,cycle,cents,state,email) VALUES(who,m.cycle,\n   CASE WHEN m.cycle=0 OR m.tier='listing' THEN 5900 ELSE 9900 END,'queued',lower(btrim(email)));\n ELSE RETURN jsonb_build_object('status',400); END IF;\n RETURN public_final_status(uid,provider,subject,email);\nEND $$;\nREVOKE ALL ON FUNCTION member_manage(text,text,text,text,text),member_claim(),member_paid(text,integer,text,text,timestamptz,text) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION member_manage(text,text,text,text,text) TO teyza_public_evidence;\nGRANT EXECUTE ON FUNCTION member_claim(),member_paid(text,integer,text,text,timestamptz,text) TO teyza_registration_payment;\nGRANT SELECT ON member_eligible,membership_events,membership_attempts TO teyza_registration_payment;\nGRANT SELECT(intake_id,tier,due_at,cycle,cancelled_at) ON memberships TO teyza_registration_payment;\nGRANT UPDATE(state,checkout_url,checked_at) ON membership_attempts TO teyza_registration_payment;\nGRANT INSERT,UPDATE(delivered_at) ON membership_events TO teyza_registration_payment;\nSELECT pg_temp.change_member_fn('card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean)',\n $a$IF m.intake_id IS NULL OR m.mode<>'card'$a$,\n $a$IF m.intake_id IS NULL OR m.terms_version='za-membership-59-v1' OR m.mode<>'card'$a$);\nSELECT pg_temp.change_member_fn('public_membership_choose(text,text,text,text,text,text,text,boolean)',\n 'IF p_mode IS NULL OR p_mode NOT IN',\n $a$IF p_mode='card' THEN RETURN jsonb_build_object('status',409); END IF;\n IF p_mode IS NULL OR p_mode NOT IN$a$);\nGRANT EXECUTE ON FUNCTION combined_history_ready() TO teyza_registration_payment;\nSELECT pg_temp.change_member_fn('public_membership_projection(uuid,jsonb)',\n $a$'welcomeReference',welcome_reference$a$,\n $a$'paidPlan',coalesce(m.terms_version='za-membership-59-v1',false),'welcomeReference',welcome_reference$a$);\n",
 "membership-worker.cjs": "'use strict';\nconst crypto=require('node:crypto');\nconst fs=require('node:fs');\nconst path=require('node:path');\nconst checkout=/^https:\\/\\/checkout\\.paystack\\.com\\/[a-zA-Z0-9_-]{5,180}$/;\nfunction seal(key,id,code){\n const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);\n cipher.setAAD(Buffer.from(id));\n return Buffer.concat([iv,cipher.update(code),cipher.final(),cipher.getAuthTag()]).toString('base64');\n}\nfunction open(key,id,box){\n const data=Buffer.from(box,'base64'),cipher=crypto.createDecipheriv('aes-256-gcm',key,data.subarray(0,12));\n cipher.setAAD(Buffer.from(id));cipher.setAuthTag(data.subarray(-16));\n return Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString();\n}\n// Called only by a trusted, PCI-approved registration adapter. 'binding' is the\n// adapter's immutable server-side record of the ADD_CARD response and consent.\n// Never accept it from a browser, a callback URL, or the webhook sender.\nasync function acceptZeroAuthorization(db,raw,signature,secret,key,binding){\n if(!Buffer.isBuffer(raw)||!raw.length||raw.length>128000||typeof signature!=='string'||\n    !/^[a-f0-9]{128}$/i.test(signature)||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret)||\n    !crypto.timingSafeEqual(crypto.createHmac('sha512',secret).update(raw).digest(),Buffer.from(signature,'hex')))return false;\n let event;try{event=JSON.parse(raw.toString('utf8'));}catch{return false;}\n const d=event?.data,a=d?.authorization;\n if(binding?.purpose!=='ADD_CARD'||binding.recurringConsent!==true||binding.firstChargeOnApproval!==true||\n    binding.firstCents!==5900||!['plus','listing'].includes(binding.tier)||\n    binding.renewalCents!==(binding.tier==='plus'?9900:5900)||typeof binding.intake!=='string'||\n    typeof binding.email!=='string'||!binding.email||!Number.isFinite(Date.parse(binding.consentedAt))||\n    event?.event!=='zero_charge_authorization.success'||d?.channel!=='zero_charge_authorization'||\n    d.status!=='success'||d.domain!=='live'||d.currency!=='ZAR'||d.amount!==0||\n    typeof d.accessCode!=='string'||!/^ARC_[a-zA-Z0-9_-]{6,180}$/.test(d.accessCode)||\n    d.accessCode!==binding.accessCode||d.customer?.email?.toLowerCase()!==binding.email||\n    !Number.isFinite(Date.parse(d.paid_at))||Date.parse(d.paid_at)<Date.parse(binding.consentedAt)||\n    a?.channel!=='card'||a.reusable!==true||a.active!==true||typeof a.authorization_code!=='string'||\n    !/^AUTH_[a-zA-Z0-9]+$/.test(a.authorization_code))return false;\n const proof=crypto.createHash('sha256').update(d.accessCode).digest('hex');\n const box=seal(key,binding.intake,a.authorization_code);\n const result=await db.query('SELECT teyza_registration.member_bind_zero($1,$2,$3,$4,$5,$6,$7) AS ok',\n  [binding.intake,binding.email,binding.tier,binding.consentedAt,d.paid_at,proof,box]);\n return result.rows[0]?.ok===true;\n}\nfunction requestFor(a,key){\n if(!/^TZM-[a-f0-9]{32}$/.test(a.reference)||![5900,9900].includes(a.cents)||a.cycle===0&&a.cents!==5900)throw Error('Invalid attempt');\n const body={reference:a.reference,email:a.email,amount:a.cents,currency:'ZAR'};\n if(a.box)return ['/transaction/charge_authorization',{...body,authorization_code:open(key,a.intake_id,a.box)}];\n return ['/transaction/initialize',{...body,channels:['card'],callback_url:'https://teyza.co.za/business-registration-public.html'}];\n}\nfunction verified(a,v,key,domain){\n if(!['live','test'].includes(domain)||v?.domain!==domain||v.reference!==a.reference||v.currency!=='ZAR'||v.amount!==a.cents||\n    v.customer?.email?.toLowerCase()!==a.email||v.channel!=='card')return null;\n if(v.status==='failed')return {failed:true};\n if(v.status!=='success'||!Number.isSafeInteger(v.id)||v.id<1||!Number.isFinite(Date.parse(v.paid_at)))return null;\n const auth=v.authorization;\n const box=auth?.reusable===true&&auth.channel==='card'&&/^AUTH_[a-zA-Z0-9]+$/.test(auth.authorization_code)\n  ?seal(key,a.intake_id,auth.authorization_code):null;\n return {params:[a.reference,a.cents,a.email,String(v.id),v.paid_at,box]};\n}\nfunction paystack(secret,fetcher=fetch){\n return async(route,body)=>{\n  const r=await fetcher('https://api.paystack.co'+route,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),\n   headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});\n  const result=await r.json();\n  if(!r.ok||result.status!==true||!result.data)throw Error('Paystack did not confirm');\n  return result.data;\n };\n}\nasync function sweep(db,api,key){\n const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;\n const dispatch=async a=>{\n  const [route,body]=requestFor(a,key);\n  const data=await api(route,body);\n  if(!a.box&&data.reference===a.reference&&checkout.test(data.authorization_url)){\n   await rows(\"UPDATE teyza_registration.membership_attempts SET state='checkout',checkout_url=$2 WHERE reference=$1 AND state='processing'\",[a.reference,data.authorization_url]);\n  }\n };\n const retry=await rows(`UPDATE teyza_registration.membership_attempts a SET state='processing',checked_at=now()\n FROM teyza_registration.member_eligible e JOIN teyza_registration.memberships m USING(intake_id)\n WHERE a.intake_id=e.intake_id AND a.cycle=m.cycle AND a.state='queued' AND m.cancelled_at IS NULL RETURNING a.*`);\n let errors=0;\n for(const a of retry)try{await dispatch(a);}catch{errors++;}\n for(let i=0;i<8;i++){\n  const a=(await rows('SELECT teyza_registration.member_claim() AS a'))[0].a;\n  if(!a)break;\n  // Once dispatched, even a timeout can only cause a read by reference.\n  try{await dispatch(a);}catch{errors++;}\n }\n const pending=await rows(`UPDATE teyza_registration.membership_attempts SET checked_at=now() WHERE reference IN\n  (SELECT reference FROM teyza_registration.membership_attempts WHERE state IN ('processing','checkout')\n   AND checked_at<now()-interval '10 seconds' ORDER BY checked_at LIMIT 30 FOR UPDATE SKIP LOCKED) RETURNING *`);\n for(const a of pending)try{\n  const v=verified(a,await api('/transaction/verify/'+encodeURIComponent(a.reference)),key,'live');\n  if(v?.failed){\n   await rows(`WITH failed AS (UPDATE teyza_registration.membership_attempts SET state='failed',checkout_url=NULL\n    WHERE reference=$1 AND state IN ('processing','checkout') RETURNING *)\n    INSERT INTO teyza_registration.membership_events(event_key,intake_id,kind,cents)\n    SELECT reference||'-failed',intake_id,'failed',cents FROM failed ON CONFLICT DO NOTHING`,[a.reference]);\n  }else if(v?.params){\n   if(!(await rows('SELECT teyza_registration.member_paid($1,$2,$3,$4,$5,$6) AS ok',v.params))[0].ok)errors++;\n  }\n }catch{errors++;}\n await rows(`INSERT INTO teyza_registration.membership_events(event_key,intake_id,kind,cents)\n SELECT m.intake_id||'-'||m.cycle||'-'||d,m.intake_id,'reminder',CASE WHEN tier='plus' THEN 9900 ELSE 5900 END\n FROM teyza_registration.memberships m JOIN teyza_registration.member_eligible USING(intake_id)\n CROSS JOIN (VALUES (1),(3),(7)) AS offsets(d)\n WHERE cycle>0 AND cancelled_at IS NULL AND (due_at AT TIME ZONE 'Africa/Johannesburg')::date-(now() AT TIME ZONE 'Africa/Johannesburg')::date=d\n ON CONFLICT DO NOTHING`);\n return errors;\n}\nfunction notice(kind,cents){\n const amount='R'+cents/100;\n return ({\n  approved:['Congratulations! Your business is approved','Open Teyza to check your R59 activation payment.'],\n  paid:['Membership payment confirmed',amount+' received. Open your business dashboard for your receipt.'],\n  failed:['Membership payment failed','Check your card and retry securely from your business dashboard.'],\n  reminder:['Membership renewal coming up','Your next membership payment is '+amount+'. Open Teyza to manage renewal.'],\n  cancelled:['Renewal cancelled','Any current paid period remains available until its end date.']\n })[kind];\n}\nasync function notify(db,store){\n const {rows}=await db.query(`SELECT n.*,e.auth_uid FROM teyza_registration.membership_events n JOIN teyza_registration.member_eligible e USING(intake_id)\n WHERE delivered_at IS NULL ORDER BY created_at LIMIT 50`);\n for(const n of rows){\n  if(!/^[A-Za-z0-9_.:-]{1,128}$/.test(n.auth_uid))continue;\n  const [title,body]=notice(n.kind,n.cents);\n  const id=crypto.createHash('sha256').update('membership:'+n.event_key).digest('hex');\n  const ref=store.doc('teyzaSellerNotifications/'+n.auth_uid+'/items/'+id);\n  // The existing Firestore creation trigger delivers to devices with reviews enabled.\n  try{await ref.create({title,body,ownerUid:n.auth_uid,reference:n.intake_id,category:'reviews',target:'verification',read:false,createdAt:Date.now(),pushStatus:'pending'});}\n  catch(e){if(e.code!==6)throw e;}\n  await db.query('UPDATE teyza_registration.membership_events SET delivered_at=now() WHERE event_key=$1',[n.event_key]);\n }\n}\nasync function main(){\n if(process.env.TEYZA_MEMBERSHIP_LIVE!=='accepted-v1')throw Error('Disabled');\n const read=n=>fs.readFileSync(path.join(process.env.CREDENTIALS_DIRECTORY,n));\n const key=read('membership-key'),secret=read('paystack-secret').toString().trim();\n if(key.length!==32||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw Error('Missing credentials');\n const {Client}=require('pg'),db=new Client({user:'teyza_registration_payment',database:'teyza_staff',host:'/var/run/postgresql',connectionTimeoutMillis:5000});\n await db.connect();\n try{\n  if(!(await db.query(\"SELECT pg_try_advisory_lock(7348627,59) ok\")).rows[0].ok)return;\n  const errors=await sweep(db,paystack(secret),key);\n  if(process.env.TEYZA_MEMBERSHIP_PUSH==='true'){\n   const admin=require('firebase-admin');\n   const app=admin.initializeApp({projectId:'business-lift-3c19c',credential:admin.credential.applicationDefault()});\n   try{await notify(db,admin.firestore());}finally{await app.delete();}\n  }\n  if(errors)throw Error('Reconciliation required');\n }finally{key.fill(0);await db.end();}\n}\nmodule.exports={acceptZeroAuthorization,seal,open,verified,requestFor,paystack,sweep,notice,notify};\nif(require.main===module)main().catch(()=>{console.error('Membership sweep incomplete. Reconcile existing references before any retry.');process.exitCode=1;});\n"
}
NO_BILLING=["   p.className='teyza-decision-status';evidencePanel.append(p);message('Signed in. Your registration status was loaded.');\n", "   p.className='teyza-decision-status';evidencePanel.append(p);message('Signed in. Your registration status was loaded.');\n   if(f.state==='approved'&&f.membership){\n    const owner=firebase.auth.currentUser.uid,billingApi=createPublicEvidenceApi({session:()=>firebase?.auth.currentUser});\n    const section=document.createElement('section');evidencePanel.append(section);\n    const status=document.createElement('p');section.append(status);\n    const current=()=>section.isConnected&&firebase?.auth.currentUser?.uid===owner;\n    const date=t=>new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeZone:'Africa/Johannesburg'}).format(t);\n     const showPlan=x=>{\n      if(!current()||!x.membership)return;\n      section.replaceChildren(status);\n      const m=x.membership;\n      const add=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;section.append(n);return n;};\n      status.textContent=(m.tier==='plus'?'Business Plus':'Business Listing')+' · '+(x.membershipActive?'Active':'Approved, awaiting activation');\n      add('p',m.cancelled?'Future payments cancelled.':m.nextDue?'Next payment R'+m.renewalCents/100+' on '+date(new Date(m.nextDue))+'.':'First payment R59. Then R'+m.renewalCents/100+' per month.');\n      const action=(text,fn)=>{const b=add('button',text);b.type='button';b.className='secondary block';b.onclick=()=>void run(async()=>{if(!current())return;b.disabled=true;try{showPlan(await fn());}finally{if(current())b.disabled=false;}});};\n      if(m.paymentState==='checkout'&&/^https:\\/\\/checkout\\.paystack\\.com\\/[a-zA-Z0-9_-]+$/.test(m.checkoutUrl)){\n       const link=add('a','Pay R'+(m.cycle?m.renewalCents/100:59)+' securely with Paystack');link.href=m.checkoutUrl;link.className='primary block';\n      }else if(m.paymentState==='failed')action('Retry with another card',()=>billingApi.manageMembership('retry'));\n      else if(m.paymentState==='review')add('p','Your payment needs a review. Please contact support before paying again.');\n      else if(['queued','processing'].includes(m.paymentState))add('p','Payment is being prepared or verified. Refresh in a minute.');\n      action('Refresh payment status',()=>billingApi.finalStatus());\n      if(!m.cancelled)action('Cancel future payments',()=>window.confirm('Cancel future payments? An existing payment may still complete.')?billingApi.manageMembership('cancel'):Promise.resolve(x));\n      for(const r of m.receipts)add('p','Receipt · '+date(new Date(r.paidAt))+' · R'+r.amountCents/100+' · '+r.reference);\n     };\n     showPlan(f);\n   }\n"]
SITE=Path('/opt/teyza-public-registration-site')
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
        changes=[NO_BILLING]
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
WORKER=PAY/'membership-worker-117.cjs'
PUSH=PAY/'private/membership-firebase.json'
USER='teyza_registration_payment'
TIMER=SYSTEM/(SERVICE+'.timer')
UNIT=SYSTEM/(SERVICE+'.service')
TIMER_TEXT="""[Unit]
Description=Teyza membership approval and renewals

[Timer]
OnActiveSec=25s
OnUnitInactiveSec=60s
AccuracySec=5s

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
Environment=NODE_PATH={STAFF}/node_modules
{extra}
ExecStart=/usr/bin/node {WORKER}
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
    for p in [KEY,WORKER,UNIT,TIMER]:
        need(not os.path.lexists(p),'Existing membership component. Preserve and review '+str(p))
    need(not trusted(SECRET).st_mode&0o007 and SECRET.read_bytes().strip().startswith(b'sk_live_'),'Existing live key unavailable')
    push=PUSH.exists()
    if push:need(not trusted(PUSH).st_mode&0o077,'Firebase credential must be private')
    os.chdir(PAY)
    probe="""const {Client}=require('pg');
    const db=new Client({user:'teyza_registration_payment',database:'teyza_staff',host:'/var/run/postgresql',connectionTimeoutMillis:5000});
    if(typeof fetch!=='function')throw Error('node');
    db.connect().then(()=>db.query('SELECT 1')).then(()=>db.end()).catch(()=>process.exit(1));"""
    if push:probe="require('firebase-admin');"+probe
    run('runuser','-u',USER,'--','env','NODE_PATH='+str(STAFF/'node_modules'),'/usr/bin/node','-e',probe)
    run('/usr/bin/node','--check',data=DATA['membership-worker.cjs'].encode())
    files=[]
    for name,path in TARGETS.items():
        meta=trusted(path)
        raw=path.read_bytes()
        if name in URLS:need(get(URLS[name])==raw,'Local and public copies differ for '+name)
        files.append((path,meta,raw,patch(name,raw)))
    sql()
    print('File and database preflight passed. Database changes rolled back.',flush=True)
    print('Firebase notification delivery configured' if push else 'Push pending. Events will remain in the database outbox.',flush=True)
    return files,push
def install(files,push):
    backup=Path(tempfile.mkdtemp(prefix='teyza-membership-117-',dir='/root'))
    print('Backup',backup,flush=True)
    for p,meta,raw,new in files:
        need(p.read_bytes()==raw,'Concurrent change '+str(p))
        (backup/p.name).write_bytes(raw)
    added=[]
    changed=[]
    committed=False
    try:
        for p,data,mode in [(KEY,os.urandom(32),0o600),(WORKER,DATA['membership-worker.cjs'].encode(),0o644),
                             (UNIT,unit(push).encode(),0o644),(TIMER,TIMER_TEXT.encode(),0o644)]:
            need(not os.path.lexists(p),'Concurrent install')
            install_file(p,data,mode=mode);added.append(p)
        run('systemctl','daemon-reload')
        run('runuser','-u',USER,'--','/usr/bin/node','--check',WORKER)
        for p,meta,raw,new in files:
            need(p.read_bytes()==raw,'File changed during deployment')
            install_file(p,new,meta);changed.append((p,meta,raw))
        run('systemctl','restart','teyza-public-evidence','teyza-staff')
        time.sleep(3);active()
        for name,url in URLS.items():
            need(get(url)==TARGETS[name].read_bytes(),'Served update differs for '+name)
        sql(True)
        committed=True
        run('systemctl','enable','--now',TIMER.name)
        run('systemctl','is-active','--quiet',TIMER.name)
        active()
        print('Membership code installed. R0 registration and owner checkout after approval. No test payment was made.')
    except BaseException:
        if not committed:
            for p,meta,raw in reversed(changed):install_file(p,raw,meta)
            for p in reversed(added):p.unlink(missing_ok=True)
            run('systemctl','daemon-reload')
            if changed:run('systemctl','restart','teyza-public-evidence','teyza-staff')
        else:
            print('Migration committed. Keep the membership key. Inspect the timer and service before restarting.')
        raise
def main():
    action=sys.argv[1:] or ['preflight']
    if action==['compare']:return compare()
    need(os.geteuid()==0 and action in (['preflight'],['install-hosted']),'Use sudo for preflight or install-hosted')
    os.umask(0o077)
    with open('/run/teyza-membership-117.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        files,push=prepare()
        if action==['install-hosted']:install(files,push)
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED',str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True)
        sys.exit(1)
