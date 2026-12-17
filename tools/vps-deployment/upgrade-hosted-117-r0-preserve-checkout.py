#!/usr/bin/env python3
"""Upgrade the already-installed hosted membership 117 release in place.
Preflight is rollback-only; custom card entry must not be enabled without confirmed
PCI DSS compliance and Paystack authorization for the live ZAR ADD_CARD integration.
"""
from pathlib import Path
import fcntl, hashlib, os, re, stat, subprocess, sys, tempfile, time
PATCHES={'public-evidence-gateway.cjs': [('     if(!exact(body,membership[action]))return deny(400);\n',
                                  '     '
                                  "if(action==='membership-choose'&&exact(body,['setupCard'])&&body.setupCard===true){\n"
                                  '      const '
                                  "crypto=require('node:crypto'),ticket=crypto.randomBytes(32).toString('hex');\n"
                                  "      const {rows}=await db.query('SELECT "
                                  "teyza_registration.member_card_ticket($1,$2,$3,$4,$5) AS ok',\n"
                                  '       '
                                  "[v.firebaseUid,v.providerId,v.providerSubject,v.email,crypto.createHash('sha256').update(ticket).digest('hex')]);\n"
                                  '      return rows[0]?.ok===true?ok({ticket}):deny(409);\n'
                                  '     }\n'
                                  '     if(!exact(body,membership[action]))return deny(400);\n')],
 'admin-public-review-ui-gps-v2.js': [('    if(row.membership)showPayment(guide.panels[5]);\n'
                                       "    else el('p',row.mode==='voucher'?'12 months free listing — reserved "
                                       "welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the "
                                       "required completed card verification and refund.':'Verify the recorded "
                                       "membership selection.',guide.panels[5]);\n",
                                       '    if(row.membership){\n'
                                       '     showPayment(guide.panels[5]);\n'
                                       "     if(!row.membership.cardOnFile)guide.require(5,()=>['Owner must "
                                       "verify the card at R0 before approval']);\n"
                                       "     else el('p','Card verified at R0. Approval schedules the first R59 "
                                       "collection.',guide.panels[5]);\n"
                                       '    }\n'
                                       "    else el('p',row.mode==='voucher'?'12 months free listing — reserved "
                                       "welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the "
                                       "required completed card verification and refund.':'Verify the recorded "
                                       "membership selection.',guide.panels[5]);\n"),
                                      ("     if(!window.confirm('Approve this business application?'))return;\n",
                                       '     '
                                       "if(row.membership&&!row.membership.cardOnFile){feedback.textContent='Owner "
                                       "card verification is pending.';return;}\n"
                                       "     if(!window.confirm(row.membership?'Approve this business, notify the "
                                       "owner and collect R59 from the verified card?':'Approve this business "
                                       "application?'))return;\n")],
 'registration-public-evidence.mjs': [(' return {manageMembership:async membershipAction=>final(await '
                                       "call('billing-cancel',{membershipAction,confirm:true})),billingStatus:async()=>billing(await "
                                       "call('billing-status',{})),cancelBilling:async()=>billing(await "
                                       "call('billing-cancel',{confirm:true})),finalStatus:async()=>final(await "
                                       "call('final-status',{})),entry:{readiness:()=>readiness(true),status:()=>entry('entry-status',{}),save:(details,genuine,consent)=>entry('entry-save',{details,noticeVersion,genuine,consent}),withdraw:()=>entry('entry-withdraw',{confirm:true})},\n",
                                       ' async function startCard(tier){\n'
                                       "  if(!['listing','plus'].includes(tier))throw Error('Unknown tier');\n"
                                       "  const {ticket}=await call('membership-choose',{setupCard:true});\n"
                                       "  if(!/^[a-f0-9]{64}$/.test(ticket))throw Error('No active card setup');\n"
                                       "  window.location.replace('/membership/card#'+tier+'.'+ticket);\n"
                                       ' }\n'
                                       ' return {startCard,manageMembership:async membershipAction=>final(await '
                                       "call('billing-cancel',{membershipAction,confirm:true})),billingStatus:async()=>billing(await "
                                       "call('billing-status',{})),cancelBilling:async()=>billing(await "
                                       "call('billing-cancel',{confirm:true})),finalStatus:async()=>final(await "
                                       "call('final-status',{})),entry:{readiness:()=>readiness(true),status:()=>entry('entry-status',{}),save:(details,genuine,consent)=>entry('entry-save',{details,noticeVersion,genuine,consent}),withdraw:()=>entry('entry-withdraw',{confirm:true})},\n"
                                       ' '
                                       'evidence:{startCard,manualLocation:true,finalApprovalOnly:true,readiness:()=>readiness(false),status:async()=>checkedDraft(await '
                                       "verified('status',{})),upload:async(file,slot,kind,consent)=>checkedDraft(await "
                                       "verified('upload',null,{file,slot,kind,consent})),\n")],
 'registration-public-identity.mjs': [('   '
                                       "p.className='teyza-decision-status';evidencePanel.append(p);message('Signed "
                                       "in. Your registration status was loaded.');\n",
                                       '   '
                                       "p.className='teyza-decision-status';evidencePanel.append(p);message('Signed "
                                       "in. Your registration status was loaded.');\n"
                                       '   '
                                       "if(f.state==='pending_review'&&f.membership?.paymentState==='card_required'){\n"
                                       "    el('page-title').textContent='Complete card verification';\n"
                                       "    p.textContent='R0 today. After your bank confirms your card, refresh "
                                       'here to check your application. If you stopped during setup, wait 10 '
                                       "minutes before retrying.';\n"
                                       '    const '
                                       "setup=document.createElement('button');setup.type='button';setup.className='primary "
                                       "block';setup.textContent='Verify card at R0';\n"
                                       '    setup.onclick=()=>void run(async()=>{try{await '
                                       'createPublicEvidenceApi({session:()=>firebase?.auth.currentUser}).startCard(f.membership.tier);}\n'
                                       "     catch{message('Verification may still be pending. Refresh to check "
                                       "your status.');}});\n"
                                       '    const '
                                       "retry=document.createElement('button');retry.type='button';retry.className='secondary "
                                       "block';retry.textContent='Refresh "
                                       "verification';retry.onclick=()=>window.location.reload();\n"
                                       '    evidencePanel.append(setup,retry);return;\n'
                                       '   }\n'),
                                      ("if(f.state==='pending_review'&&f.membership?.paymentState==='card_required'){",
                                       "if(f.state==='pending_review'&&f.membership&&(f.membership.paymentState!=='not_due'||f.membership.cardOnFile!==true)){"),
                                      ('R0 today. After your bank confirms your card, refresh here to check your '
                                       'application. If you stopped during setup, wait 10 minutes before '
                                       'retrying.',
                                       'Registration is incomplete. Verify your payment card at R0 to finish. R59 '
                                       'will be collected automatically only after approval. If setup is '
                                       'underway, refresh before retrying.'),
                                      ("      if(m.paymentState==='checkout'&&",
                                       '      if(m.cycle===0){\n'
                                       "       add('p',m.cancelled?'Future payments "
                                       "cancelled.':m.paymentState==='failed'?'The automatic R59 collection "
                                       'failed. Contact Teyza support for '
                                       "assistance.':m.paymentState==='review'||m.paymentState==='checkout'?'Initial "
                                       "collection needs support review. Do not pay again.':'Your first R59 "
                                       'payment is collected automatically after approval. No payment action is '
                                       "required here.');\n"
                                       "      }else if(m.paymentState==='checkout'&&")],
 'registration-real-evidence.mjs': [('     '
                                     "onStage(r.state==='approved'?10:9,'status');panelTitle.textContent='Application "
                                     "status';choices.replaceChildren();\n",
                                     '     '
                                     "onStage(r.state==='approved'?10:9,'status');panelTitle.textContent='Application "
                                     "status';choices.replaceChildren();\n"
                                     '     '
                                     "if(r.state==='pending_review'&&r.membership?.paymentState==='card_required'){\n"
                                     "      panelTitle.textContent='Verify your card · R0 today';\n"
                                     "      message.textContent='Finish registration with Paystack. Only a "
                                     "verified card can go to final approval. No charge or hold today.';\n"
                                     "      button('Verify card at R0',choices,async()=>{\n"
                                     '       try{await '
                                     "api.startCard(r.membership.tier);}catch{message.textContent='Refresh to "
                                     'check verification. If you stopped during card setup, wait 10 minutes '
                                     "before trying again.';}\n"
                                     '      });\n'
                                     "      button('Refresh verification',choices,async()=>showFinal(await "
                                     'api.finalStatus()));\n'
                                     '      return;\n'
                                     '     }\n'),
                                    ('     '
                                     "if(!panel.isConnected)return;savedMembership=m;onStage(8);panelTitle.textContent='Choose "
                                     "your business listing';choices.replaceChildren();\n"
                                     '     '
                                     "if(finalOnly&&api.savePlan&&((m.state==='choose_membership'&&!m.welcomeReference)||m.paidPlan)){\n"
                                     "      onStage(8);panelTitle.textContent='Choose your membership';\n"
                                     "      message.textContent='R0 today. Pay only after Teyza approves your "
                                     "business.';\n"
                                     '      const '
                                     "group=el('fieldset',undefined,choices);group.className='teyza-service-options';\n"
                                     "      el('legend','Monthly membership',group);\n"
                                     '      let selected;\n'
                                     '      for(const [tier,title,rate,details] of [\n'
                                     "       ['listing','Business Listing','R59 per month','Verified profile, map "
                                     "visibility, calls and enquiries. Online selling is excluded.'],\n"
                                     "       ['plus','Business Plus','R59 first month, then R99 per "
                                     "month','Everything in Listing, plus online selling, bookings and order "
                                     "management.']]){\n"
                                     "       const label=el('label',undefined,group);\n"
                                     "       label.style.cssText='display:block;border:1px solid "
                                     "#bdd6cb;border-radius:16px;padding:16px;margin:10px 0;cursor:pointer';\n"
                                     '       const '
                                     "radio=el('input',undefined,label);radio.type='radio';radio.name='teyza-plan';radio.value=tier;\n"
                                     "       el('strong',' "
                                     "'+title,label);el('h3',rate,label);el('span',details,label);\n"
                                     "       radio.addEventListener('change',()=>{\n"
                                     '        selected=tier;agree.checked=false;\n'
                                     "        summary.textContent='R59 after approval. Monthly renewal "
                                     "'+(tier==='plus'?'R99':'R59')+'. Advertising is optional and billed "
                                     "separately.';\n"
                                     '       });\n'
                                     '      }\n'
                                     "      const summary=el('p','Select a plan to see your renewal "
                                     "amount.',choices);\n"
                                     "      summary.setAttribute('aria-live','polite');\n"
                                     "      el('p','After approval, complete your first payment on Paystack. If "
                                     'your card supports repeat payments, Teyza will use it for monthly renewals '
                                     "until you cancel. Otherwise, you can pay manually.',choices);\n"
                                     "      const about=el('textarea',undefined,el('label','About your "
                                     "business',choices));about.maxLength=1000;about.required=true;about.value=serviceDraft.aboutBusiness;\n"
                                     "      about.placeholder='Tell customers what you sell or "
                                     "offer.';about.style.cssText='width:100%;min-height:100px;padding:12px;font:inherit';\n"
                                     "      const agree=check('I confirm my business details and agree to the "
                                     'selected plan, first payment after approval and monthly card renewals at '
                                     "the price shown. I can cancel future payments.',choices);\n"
                                     "      button('Submit for approval · R0 today',choices,async()=>{\n"
                                     "       if(!selected||!agree.checked){message.textContent='Select your "
                                     "membership and confirm the payment terms.';return;}\n"
                                     "       const description=about.value.trim().replace(/\\s+/g,' ');\n"
                                     "       if(description.length<10){message.textContent='Enter at least 10 "
                                     "characters about your business.';about.focus();return;}\n"
                                     '       serviceDraft.aboutBusiness=description;\n'
                                     '       try{\n'
                                     '        await api.savePlan(selected);\n'
                                     '        const '
                                     "services=selected==='plus'?['teyza:listing','teyza:selling']:['teyza:listing'];\n"
                                     '        showFinal(await '
                                     'api.finalSubmit(review.revision,services,description),true);\n'
                                     "       }catch{message.textContent='Submission could not be confirmed. "
                                     "Refresh your status before trying again. No payment was requested.';}\n"
                                     '      });\n'
                                     '      return;\n'
                                     '     }\n',
                                     '     '
                                     "if(!panel.isConnected)return;savedMembership=m;onStage(8);panelTitle.textContent='Choose "
                                     "your business listing';choices.replaceChildren();\n"
                                     '     '
                                     "if(finalOnly&&api.savePlan&&((m.state==='choose_membership'&&!m.welcomeReference)||m.paidPlan)){\n"
                                     "      onStage(8);panelTitle.textContent='Choose your membership';\n"
                                     "      message.textContent='R0 today. Pay only after Teyza approves your "
                                     "business.';\n"
                                     '      const '
                                     "group=el('fieldset',undefined,choices);group.className='teyza-service-options';\n"
                                     "      el('legend','Monthly membership',group);\n"
                                     '      let selected;\n'
                                     '      for(const [tier,title,rate,details] of [\n'
                                     "       ['listing','Business Listing','R59 per month','Verified profile, map "
                                     "visibility, calls and enquiries. Online selling is excluded.'],\n"
                                     "       ['plus','Business Plus','R59 first month, then R99 per "
                                     "month','Everything in Listing, plus online selling, bookings and order "
                                     "management.']]){\n"
                                     "       const label=el('label',undefined,group);\n"
                                     "       label.style.cssText='display:block;border:1px solid "
                                     "#bdd6cb;border-radius:16px;padding:16px;margin:10px 0;cursor:pointer';\n"
                                     '       const '
                                     "radio=el('input',undefined,label);radio.type='radio';radio.name='teyza-plan';radio.value=tier;\n"
                                     "       el('strong',' "
                                     "'+title,label);el('h3',rate,label);el('span',details,label);\n"
                                     "       radio.addEventListener('change',()=>{\n"
                                     '        selected=tier;agree.checked=false;\n'
                                     "        summary.textContent='R59 after approval. Monthly renewal "
                                     "'+(tier==='plus'?'R99':'R59')+'. Advertising is optional and billed "
                                     "separately.';\n"
                                     '       });\n'
                                     '      }\n'
                                     "      const summary=el('p','Select a plan to see your renewal "
                                     "amount.',choices);\n"
                                     "      summary.setAttribute('aria-live','polite');\n"
                                     "      el('p','Next, verify your card with Paystack at R0. We will collect "
                                     "R59 automatically only if Teyza approves your business.',choices);\n"
                                     "      const about=el('textarea',undefined,el('label','About your "
                                     "business',choices));about.maxLength=1000;about.required=true;about.value=serviceDraft.aboutBusiness;\n"
                                     "      about.placeholder='Tell customers what you sell or "
                                     "offer.';about.style.cssText='width:100%;min-height:100px;padding:12px;font:inherit';\n"
                                     "      const agree=check('I confirm my business details and authorise R59 on "
                                     'approval and automatic monthly renewals at the selected rate until I '
                                     "cancel.',choices);\n"
                                     "      button('Continue to card setup · R0 today',choices,async()=>{\n"
                                     "       if(!selected||!agree.checked){message.textContent='Select your "
                                     "membership and confirm the payment terms.';return;}\n"
                                     "       const description=about.value.trim().replace(/\\s+/g,' ');\n"
                                     "       if(description.length<10){message.textContent='Enter at least 10 "
                                     "characters about your business.';about.focus();return;}\n"
                                     '       serviceDraft.aboutBusiness=description;\n'
                                     '       try{\n'
                                     '        await api.savePlan(selected);\n'
                                     '        const '
                                     "services=selected==='plus'?['teyza:listing','teyza:selling']:['teyza:listing'];\n"
                                     '        showFinal(await '
                                     'api.finalSubmit(review.revision,services,description),true);\n'
                                     "       }catch{message.textContent='Submission could not be confirmed. "
                                     "Refresh your status before trying again. No payment was requested.';}\n"
                                     '      });\n'
                                     '      return;\n'
                                     '     }\n'),
                                    ("if(r.state==='pending_review'&&r.membership?.paymentState==='card_required'){",
                                     "if(r.state==='pending_review'&&r.membership&&(r.membership.paymentState!=='not_due'||r.membership.cardOnFile!==true)){"),
                                    ('Finish registration with Paystack. Only a verified card can go to final '
                                     'approval. No charge or hold today.',
                                     'Your registration is not complete until your payment card is verified at '
                                     'R0. No money is collected today. After approval, R59 will be collected '
                                     'automatically.'),
                                    ('        showFinal(await '
                                     'api.finalSubmit(review.revision,services,description),true);',
                                     '        const staged=await '
                                     'api.finalSubmit(review.revision,services,description);\n'
                                     '        '
                                     "if(staged.state!=='pending_review'||staged.membership?.tier!==selected)\n"
                                     "         throw Error('Registration staging not confirmed');\n"
                                     '        showFinal(staged,true);\n'
                                     '        '
                                     "if(staged.membership.cardOnFile!==true||staged.membership.paymentState!=='not_due'){\n"
                                     '         try{await api.startCard(selected);}\n'
                                     "         catch{message.textContent='Registration is incomplete. Use Verify "
                                     "card at R0 to resume, or refresh if verification is already underway.';}\n"
                                     '        }'),
                                    ('Submission could not be confirmed. Refresh your status before trying again. '
                                     'No payment was requested.',
                                     'Registration could not be confirmed. Refresh your status before trying '
                                     'again. No membership fee is collected before approval.')],
 'membership-worker-117.cjs': [(' return '
                                "['/transaction/initialize',{...body,channels:['card'],callback_url:'https://teyza.co.za/business-registration-public.html'}];",
                                " if(a.cycle===0)throw Error('First collection requires the verified R0 "
                                "authorization');\n"
                                ' return '
                                "['/transaction/initialize',{...body,channels:['card'],callback_url:'https://teyza.co.za/business-registration-public.html'}];"),
                               ('Open Teyza to check your R59 activation payment.',
                                'Your first R59 membership payment is collected automatically using your verified '
                                'card.'),
                               ('Check your card and retry securely from your business dashboard.',
                                'Your membership collection was unsuccessful. Check the status in Teyza or '
                                'contact support before making another payment.')]}
ASSETS={'membership-card.cjs': "'use strict';\n"
                        '// Restricted registration card service. Load exclusively inside the approved PCI '
                        'environment.\n'
                        '// PAN and CVV go to Paystack over HTTPS during this request only. Never log request '
                        'bodies.\n'
                        "const crypto=require('node:crypto'),http=require('node:http'),fs=require('node:fs');\n"
                        "const {acceptZeroAuthorization,paystack}=require('./membership-worker-117.cjs');\n"
                        'const '
                        "site='https://teyza.co.za',route='/membership/card',back=site+'/business-registration-public.html';\n"
                        "const hash=x=>crypto.createHash('sha256').update(x).digest('hex');\n"
                        'const access=/^ARC_[a-zA-Z0-9_-]{6,180}$/;\n'
                        'const field=(x,n)=>typeof '
                        "x==='string'&&x.length>0&&x.length<=n&&!/[\\x00-\\x1f\\x7f]/.test(x);\n"
                        'function processor({db,secret,key,api=paystack(secret)}){\n'
                        " const call=async(name,params)=>(await db.query('SELECT "
                        "teyza_registration.member_card_'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') AS "
                        "value',params)).rows[0]?.value;\n"
                        ' async function begin(data){\n'
                        '  const {ticket,tier,confirm,card,first,last}=data||{};\n'
                        '  if(typeof '
                        "ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket)||!['listing','plus'].includes(tier)||confirm!==true||\n"
                        '     '
                        '!field(first,70)||!field(last,70)||!field(card?.cardholder_name,120)||!field(card.number,19)||!/^\\d{12,19}$/.test(card.number)||\n'
                        '     '
                        '!field(card.cvv,4)||!/^\\d{3,4}$/.test(card.cvv)||!field(card.expiry_month,2)||!/^(0[1-9]|1[012])$/.test(card.expiry_month)||\n'
                        '     !field(card.expiry_year,4)||!/^20\\d\\d$/.test(card.expiry_year))return null;\n'
                        "  const s=await call('start',[hash(ticket),tier]);\n"
                        '  if(!s)return null;\n'
                        "  const response=await api('/customer/authorization/initialize',{\n"
                        '   '
                        "customer:{email:s.email,first_name:first,last_name:last},currency:'ZAR',channel:'card',\n"
                        '   '
                        'card:{cardholder_name:card.cardholder_name,number:card.number,cvv:card.cvv,expiry_month:card.expiry_month,expiry_year:card.expiry_year},\n'
                        '   '
                        "purpose:'ADD_CARD',recurring_consent:true,return_url:back,callback_url:site+route+'/event'\n"
                        '  });\n'
                        '  const code=response?.authorizationAccessCode;\n'
                        "  if(typeof code!=='string'||!access.test(code)||response.action!=='redirect'||typeof "
                        "response.value!=='string')return null;\n"
                        '  const url=new URL(response.value);\n'
                        '  '
                        "if(url.origin!=='https://api.paystack.co'||url.username||url.password||url.pathname!=='/payments/card/authentication'||\n"
                        '     '
                        "url.searchParams.get('accessCode')!==code||url.searchParams.size!==1||url.hash)return "
                        'null;\n'
                        "  if(await call('access',[s.setup,hash(code)])!==true)return null;\n"
                        '  return url.href;\n'
                        ' }\n'
                        ' async function event(raw,signature){\n'
                        '  if(!Buffer.isBuffer(raw)||raw.length>128000||typeof '
                        "signature!=='string'||!/^[a-f0-9]{128}$/i.test(signature)||\n"
                        '    '
                        "!crypto.timingSafeEqual(crypto.createHmac('sha512',secret).update(raw).digest(),Buffer.from(signature,'hex')))return "
                        'false;\n'
                        "  const data=JSON.parse(raw.toString('utf8')),code=data?.data?.accessCode;\n"
                        "  if(data?.event!=='zero_charge_authorization.success'||typeof "
                        "code!=='string'||!access.test(code))return false;\n"
                        "  const binding=await call('binding',[hash(code)]);\n"
                        '  if(!binding)return false;\n'
                        '  if(binding.complete===true)return true;\n'
                        '  return '
                        'acceptZeroAuthorization(db,raw,signature,secret,key,{...binding,accessCode:code});\n'
                        ' }\n'
                        ' return {begin,event};\n'
                        '}\n'
                        'function server(options){\n'
                        ' const service=processor(options);\n'
                        ' return '
                        'http.createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{\n'
                        "  res.setHeader('Cache-Control','no-store');\n"
                        "  res.setHeader('X-Content-Type-Options','nosniff');\n"
                        "  res.setHeader('Referrer-Policy','no-referrer');\n"
                        "  res.setHeader('X-Frame-Options','DENY');\n"
                        "  res.setHeader('Content-Type','application/json');\n"
                        '  function finish(status,data={}){res.writeHead(status);res.end(JSON.stringify(data));}\n'
                        '  const buffers=[];let raw,body;\n'
                        '  try{\n'
                        "   if(req.method==='GET'&&req.url===route){\n"
                        "    const nonce=crypto.randomBytes(18).toString('base64');\n"
                        '    res.setHeader(\'Content-Security-Policy\',"default-src \'none\'; frame-ancestors '
                        "'none'; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'self'; "
                        'style-src \'nonce-"+nonce+"\'; script-src \'nonce-"+nonce+"\'");\n'
                        "    res.setHeader('Content-Type','text/html; charset=utf-8');\n"
                        "    res.end(options.page.replaceAll('NONCE_VALUE',nonce));return;\n"
                        '   }\n'
                        "   const setup=req.url===route+'/start';\n"
                        "   if(req.method!=='POST'||(!setup&&req.url!==route+'/event'))return finish(404);\n"
                        "   const h=req.headers,len=Number(h['content-length']);\n"
                        '   '
                        "if((setup&&h.origin!==site)||h['transfer-encoding']||!/^application\\/json(?:;\\s*charset=utf-8)?$/i.test(h['content-type']||'')||\n"
                        '    !Number.isSafeInteger(len)||len<1||len>(setup?2048:128000))return finish(400);\n'
                        '   for await(const chunk of req)buffers.push(chunk);\n'
                        '   raw=Buffer.concat(buffers);if(raw.length!==len)return finish(400);\n'
                        "   if(!setup)return finish(await service.event(raw,h['x-paystack-signature'])?200:400);\n"
                        "   body=JSON.parse(raw.toString('utf8'));\n"
                        '   const redirect=await service.begin(body);\n'
                        '   return redirect?finish(200,{redirect}):finish(409);\n'
                        '  }catch{return finish(503);}\n'
                        '  finally{\n'
                        "   if(body?.card&&typeof body.card==='object'){body.card.number='';body.card.cvv='';}\n"
                        '   raw?.fill(0);for(const b of buffers)b.fill(0);\n'
                        '  }\n'
                        ' });\n'
                        '}\n'
                        'async function main(){\n'
                        " if(process.env.TEYZA_REGISTRATION_ADD_CARD!=='zero-117')throw Error('Disabled');\n"
                        ' const dir=process.env.CREDENTIALS_DIRECTORY;\n'
                        ' const '
                        "secret=fs.readFileSync(dir+'/paystack-secret','utf8').trim(),key=fs.readFileSync(dir+'/membership-key');\n"
                        " if(key.length!==32||!/^sk_live_[A-Za-z0-9]{20,128}$/.test(secret))throw Error('Invalid "
                        "service binding');\n"
                        ' const db=new '
                        "(require('pg').Pool)({host:'/var/run/postgresql',user:'teyza_registration_payment',database:'teyza_staff',max:1,idleTimeoutMillis:2000,connectionTimeoutMillis:4000});\n"
                        " db.on('error',()=>{});\n"
                        " const page=fs.readFileSync(__dirname+'/membership-card.html','utf8');\n"
                        " const socket='/run/teyza-membership-card/verify.sock';\n"
                        ' const app=server({db,key,secret,page});\n'
                        " app.on('error',()=>process.exit(1));\n"
                        ' app.listen(socket,()=>fs.chmodSync(socket,0o660));\n'
                        '}\n'
                        'module.exports={processor,server};\n'
                        "if(require.main===module)main().catch(()=>{console.error('Card service stopped. Check "
                        "private configuration.');process.exitCode=1;});\n",
 'membership-card.html': '<!doctype html>\n'
                         '<html lang="en-ZA"><head>\n'
                         '<meta charset="utf-8"><meta name="viewport" '
                         'content="width=device-width,initial-scale=1">\n'
                         '<title>Verify your card · Teyza</title>\n'
                         '<style nonce="NONCE_VALUE">\n'
                         '*{box-sizing:border-box}body{margin:0;background:#edf4ef;color:#123f33;font:16px/1.45 '
                         'system-ui,sans-serif}\n'
                         'main{max-width:480px;margin:24px '
                         'auto;padding:25px;border-radius:22px;background:#fff;box-shadow:0 8px 34px #123f3314}\n'
                         'header,section,.pair{display:flex;align-items:center;justify-content:space-between;gap:12px}header{font-weight:750;color:#276851}\n'
                         'header b{font-size:25px;letter-spacing:-1px}header '
                         'span{font-size:13px}h1{font-size:25px;margin:18px 0 12px}\n'
                         'section{background:#104836;color:white;border-radius:14px;padding:18px}section '
                         'strong{font-size:26px}\n'
                         'label{font-weight:600;display:block;margin:13px 0 '
                         '0;font-size:14px}input{width:100%;font:inherit;font-size:16px;padding:11px;margin-top:5px;border:1px '
                         'solid #8aa99b;border-radius:10px;color:inherit}\n'
                         'input:focus{outline:3px solid '
                         '#68c6a0}input[type=checkbox]{width:20px;height:20px;accent-color:#104836;vertical-align:middle}\n'
                         'button{background:#146248;color:#fff;font:inherit;font-weight:700;border:none;padding:14px;margin:17px '
                         '0 10px;border-radius:13px;width:100%}\n'
                         'button:disabled{opacity:.6}small{color:#445d57}a{color:#165a48}p{font-size:15px}#status{color:#914214}\n'
                         '@media(max-width:510px){main{margin:0 auto;border-radius:0;padding:20px}}\n'
                         '</style></head>\n'
                         '<body><main>\n'
                         '<header><b>Teyza</b><span>Final registration step</span></header>\n'
                         '<h1>Verify your card with Paystack</h1>\n'
                         '<section><b id="plan">Card verification</b><strong>R0 today</strong></section>\n'
                         '<p id="price"></p>\n'
                         '<small>We send your card details to Paystack for verification. Teyza does not store '
                         'your card number or security code.</small>\n'
                         '<form id="form" hidden autocomplete="off">\n'
                         '<div class="pair"><label>First name<input id="first" maxlength="70" '
                         'required></label><label>Last name<input id="last" maxlength="70" '
                         'required></label></div>\n'
                         '<label>Name on card<input id="holder" maxlength="120" required></label>\n'
                         '<label>Card number<input id="pan" inputmode="numeric" maxlength="23" pattern="[0-9 '
                         ']{12,23}" required></label>\n'
                         '<div class="pair"><label>Expiry month<input id="month" placeholder="MM" '
                         'inputmode="numeric" pattern="0[1-9]|1[012]" maxlength="2" '
                         'required></label><label>Expiry year<input id="year" inputmode="numeric" '
                         'placeholder="YYYY" pattern="20[0-9]{2}" maxlength="4" required></label><label>CVV<input '
                         'id="cvv" type="password" inputmode="numeric" pattern="[0-9]{3,4}" maxlength="4" '
                         'required></label></div>\n'
                         '<label><input id="accept" type="checkbox" required> <span id="terms"></span></label>\n'
                         '<button id="go" type="submit">Verify at R0</button>\n'
                         '</form>\n'
                         '<p id="status" role="status">Return to registration to request a secure card '
                         'session.</p>\n'
                         '<a href="/business-registration-public.html">Back to registration</a>\n'
                         '</main>\n'
                         '<script nonce="NONCE_VALUE">\n'
                         "'use strict';\n"
                         "const el=id=>document.getElementById(id), form=el('form');\n"
                         'const session=/^#(listing|plus)\\.([0-9a-f]{64})$/.exec(location.hash);\n'
                         "history.replaceState(null,'',location.pathname);\n"
                         'function clear(){form.reset();for(const input of '
                         "form.querySelectorAll('input'))input.value='';}\n"
                         "window.addEventListener('pagehide',()=>{clear();form.hidden=true;});\n"
                         'if(session){\n'
                         " const [,tier,ticket]=session,rate=tier==='plus'?99:59;\n"
                         " el('plan').textContent=tier==='plus'?'Business Plus':'Business Listing';\n"
                         " el('price').textContent='R59 only after Teyza approves your business. Then R'+rate+' "
                         "per month. If declined, you pay nothing.';\n"
                         " el('terms').textContent='I authorise Teyza to collect R59 automatically on approval "
                         "and R'+rate+' monthly thereafter until I cancel.';\n"
                         " el('status').textContent='Your bank may ask you to confirm this "
                         "card.';form.hidden=false;\n"
                         ' form.onsubmit=async e=>{\n'
                         "  e.preventDefault();if(el('go').disabled||!el('accept').checked)return;\n"
                         '  const val=id=>el(id).value.trim();\n'
                         "  if(!/^[0-9]{12,19}$/.test(val('pan').replaceAll(' "
                         "',''))){el('status').textContent='Check your card number.';return;}\n"
                         "  el('go').disabled=true;el('status').textContent='Opening bank verification…';\n"
                         '  try{\n'
                         '   const '
                         "req=fetch('/membership/card/start',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',\n"
                         '    '
                         "headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,tier,confirm:true,first:val('first'),last:val('last'),\n"
                         "    card:{cardholder_name:val('holder'),number:val('pan').replaceAll(' "
                         "',''),expiry_month:val('month'),expiry_year:val('year'),cvv:val('cvv')}})});\n"
                         '   clear();form.hidden=true;\n'
                         '   const response=await req;\n'
                         '   if(!response.ok)throw Error();\n'
                         '   const url=new URL((await response.json()).redirect);\n'
                         '   '
                         "if(url.origin!=='https://api.paystack.co'||url.pathname!=='/payments/card/authentication')throw "
                         'Error();\n'
                         '   location.replace(url.href);\n'
                         "  }catch{el('status').textContent='Card verification could not be confirmed. Return to "
                         'registration and check your status before trying again. No membership charge was '
                         "requested.';}\n"
                         '  finally{clear();}\n'
                         ' };\n'
                         '}\n'
                         '</script></body></html>\n',
 'teyza-membership-card.service': '[Unit]\n'
                                  'Description=Teyza membership R0 card verification\n'
                                  'After=postgresql.service network-online.target\n'
                                  'Wants=network-online.target\n'
                                  '\n'
                                  '[Service]\n'
                                  'User=teyza_registration_payment\n'
                                  'Environment=NODE_PATH=/opt/teyza-registration-payment/node_modules:/opt/teyza-registration-live-services/services/teyza-vps-registration/node_modules:/opt/teyza-staff-v72-email-411566186bb8da63/node_modules\n'
                                  'Type=simple\n'
                                  'Group=www-data\n'
                                  'SupplementaryGroups=teyza_registration_payment\n'
                                  'WorkingDirectory=/opt/teyza-registration-payment\n'
                                  'RuntimeDirectory=teyza-membership-card\n'
                                  'RuntimeDirectoryMode=0750\n'
                                  'LoadCredential=membership-key:/opt/teyza-registration-payment/private/membership-key-117\n'
                                  'LoadCredential=paystack-secret:/opt/teyza-registration-payment/private/paystack-secret\n'
                                  'Environment=TEYZA_REGISTRATION_ADD_CARD=zero-117\n'
                                  'ExecStart=/usr/bin/node /opt/teyza-registration-payment/membership-card.cjs\n'
                                  'Restart=on-failure\n'
                                  'RestartSec=4s\n'
                                  'UMask=0077\n'
                                  'LimitCORE=0\n'
                                  'NoNewPrivileges=true\n'
                                  'ProtectSystem=strict\n'
                                  'ProtectHome=true\n'
                                  'PrivateTmp=true\n'
                                  'PrivateDevices=true\n'
                                  'CapabilityBoundingSet=\n'
                                  'RestrictSUIDSGID=true\n'
                                  'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6\n'
                                  'MemoryMax=256M\n'
                                  'MemorySwapMax=0\n'
                                  'TasksMax=48\n'
                                  '\n'
                                  '[Install]\n'
                                  'WantedBy=multi-user.target\n'}
SQL=("SET LOCAL lock_timeout='5s';\n"
 "SET LOCAL statement_timeout='40s';\n"
 'SET LOCAL search_path=pg_catalog,teyza_registration,pg_temp;\n'
 'DO $$\n'
 'BEGIN\n'
 " IF to_regclass('teyza_registration.member_card_setups') IS NOT NULL THEN\n"
 "  RAISE EXCEPTION 'Card setup table already exists; do not reinstall';\n"
 ' END IF;\n'
 ' IF EXISTS(SELECT FROM memberships WHERE approved_at IS NOT NULL AND cycle=0 AND cancelled_at IS NULL) THEN\n'
 "  RAISE EXCEPTION 'Reconcile already approved unpaid memberships before changing first collection mode';\n"
 ' END IF;\n'
 ' IF EXISTS(SELECT FROM membership_attempts WHERE cycle=0 AND state IN '
 "('queued','processing','checkout','review')) THEN\n"
 "  RAISE EXCEPTION 'Reconcile unsettled first-payment attempts before cutover';\n"
 ' END IF;\n'
 'END $$;\n'
 'CREATE FUNCTION pg_temp.change_member_fn(sig regprocedure, anchor text, replacement text)\n'
 'RETURNS void LANGUAGE plpgsql AS $$\n'
 "DECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');\n"
 'BEGIN\n'
 ' IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM 2 THEN\n'
 "  RAISE EXCEPTION 'Membership migration stopped at %: unmatched %',sig,anchor;\n"
 ' END IF;\n'
 ' EXECUTE replace(code,anchor,replacement);\n'
 'END $$;\n'
 '-- The public evidence service only grants a short, single-use registration capability.\n'
 '-- Keep card data and the Paystack access code out of the database and ordinary APIs.\n'
 'CREATE TABLE teyza_registration.member_card_setups(\n'
 ' intake_id uuid PRIMARY KEY REFERENCES memberships ON DELETE CASCADE,\n'
 ' ticket_hash text UNIQUE, expires_at timestamptz NOT NULL, selected_at timestamptz NOT NULL,\n'
 ' email text NOT NULL, tier text NOT NULL, consent_at timestamptz,\n'
 ' access_hash text UNIQUE, setup_id uuid NOT NULL DEFAULT gen_random_uuid(),\n'
 ' issued_at timestamptz NOT NULL DEFAULT clock_timestamp()\n'
 ');\n'
 'REVOKE ALL ON member_card_setups FROM PUBLIC;\n'
 'CREATE FUNCTION teyza_registration.member_card_ticket(uid text,provider text,subject text,email_address '
 'text,ticket_hash_value text)\n'
 'RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\n'
 'DECLARE who uuid;\n'
 'BEGIN\n'
 " IF ticket_hash_value IS NULL OR ticket_hash_value !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;\n"
 ' PERFORM pg_advisory_xact_lock(7348627,1);\n'
 ' who:=public_contact_owner(uid,provider,subject,email_address);\n'
 ' INSERT INTO member_card_setups(intake_id,ticket_hash,expires_at,selected_at,email,tier)\n'
 " SELECT m.intake_id,ticket_hash_value,least(clock_timestamp()+interval '10 minutes',p.expires_at),\n"
 '  m.agreed_at,lower(btrim(i.verified_email)),m.tier\n'
 ' FROM memberships m JOIN owner_intake i USING(intake_id) JOIN public_membership_intents p USING(intake_id)\n'
 ' JOIN public_final_submissions f USING(intake_id)\n'
 " WHERE m.intake_id=who AND f.state='pending_review' AND m.approved_at IS NULL AND m.authorization_box IS NULL\n"
 ' AND p.expires_at>clock_timestamp() AND m.terms=p.terms_version AND m.cancelled_at IS NULL\n'
 ' ON CONFLICT(intake_id) DO UPDATE SET ticket_hash=excluded.ticket_hash,expires_at=excluded.expires_at,\n'
 ' selected_at=excluded.selected_at,email=excluded.email,tier=excluded.tier,consent_at=NULL,access_hash=NULL,\n'
 ' setup_id=excluded.setup_id,issued_at=excluded.issued_at\n'
 ' WHERE member_card_setups.expires_at<=clock_timestamp() OR member_card_setups.consent_at IS NULL;\n'
 ' RETURN FOUND;\n'
 'END $$;\n'
 'CREATE FUNCTION teyza_registration.member_card_start(ticket text,plan text) RETURNS jsonb LANGUAGE plpgsql '
 'SECURITY DEFINER\n'
 'SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\n'
 'DECLARE r member_card_setups%ROWTYPE;\n'
 'BEGIN\n'
 ' PERFORM pg_advisory_xact_lock(7348627,1);\n'
 ' UPDATE member_card_setups s SET ticket_hash=NULL,consent_at=clock_timestamp()\n'
 ' FROM memberships m JOIN public_final_submissions f USING(intake_id) JOIN owner_intake i USING(intake_id)\n'
 ' WHERE s.ticket_hash=ticket AND s.intake_id=m.intake_id AND s.expires_at>clock_timestamp()\n'
 ' AND s.tier=plan AND m.tier=plan AND m.agreed_at=s.selected_at AND m.authorization_box IS NULL\n'
 " AND f.state='pending_review' AND s.email=lower(btrim(i.verified_email)) AND s.consent_at IS NULL\n"
 ' RETURNING s.* INTO r;\n'
 ' IF NOT FOUND THEN RETURN NULL; END IF;\n'
 " RETURN jsonb_build_object('email',r.email,'setup',r.setup_id);\n"
 'END $$;\n'
 'CREATE FUNCTION teyza_registration.member_card_access(id uuid,proof text) RETURNS boolean LANGUAGE plpgsql '
 'SECURITY DEFINER\n'
 'SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\n'
 'BEGIN\n'
 " IF proof IS NULL OR proof !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;\n"
 ' UPDATE member_card_setups SET access_hash=proof WHERE setup_id=id AND consent_at IS NOT NULL AND access_hash '
 'IS NULL\n'
 ' AND expires_at>clock_timestamp();\n'
 ' RETURN FOUND;\n'
 'END $$;\n'
 'CREATE FUNCTION teyza_registration.member_card_binding(proof text) RETURNS jsonb LANGUAGE sql STABLE SECURITY '
 'DEFINER\n'
 ' SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\n'
 " SELECT jsonb_build_object('intake',s.intake_id,'tier',s.tier,'email',s.email,'consentedAt',s.consent_at,\n"
 " 'firstCents',5900,'renewalCents',CASE WHEN s.tier='plus' THEN 9900 ELSE 5900 END,\n"
 " 'purpose','ADD_CARD','recurringConsent',true,'firstChargeOnApproval',true,'complete',m.zero_proof=proof)\n"
 ' FROM member_card_setups s JOIN memberships m USING(intake_id)\n'
 ' WHERE s.access_hash=proof AND s.consent_at IS NOT NULL AND s.selected_at=m.agreed_at\n'
 '$$;\n'
 'REVOKE ALL ON FUNCTION '
 'member_card_ticket(text,text,text,text,text),member_card_start(text,text),member_card_access(uuid,text),member_card_binding(text) '
 'FROM PUBLIC;\n'
 'GRANT EXECUTE ON FUNCTION member_card_ticket(text,text,text,text,text) TO teyza_public_evidence;\n'
 'GRANT EXECUTE ON FUNCTION member_card_start(text,text),member_card_access(uuid,text),member_card_binding(text) '
 'TO teyza_registration_payment;\n'
 '\n'
 '-- Reject final approval before any application, entitlement, or notification is created.\n'
 'SELECT '
 "pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',\n"
 " $a$IF p_decision<>'approve' THEN$a$,\n"
 " $a$IF p_decision='approve' AND EXISTS(SELECT FROM teyza_registration.memberships mem\n"
 ' JOIN teyza_registration.owner_intake own USING(intake_id)\n'
 ' WHERE mem.intake_id=p_intake AND (mem.zero_proof IS NULL OR mem.authorization_box IS NULL OR\n'
 ' mem.authorization_email IS DISTINCT FROM lower(btrim(own.verified_email)) OR mem.zero_verified_at IS NULL OR '
 'mem.cancelled_at IS NOT NULL))\n'
 " THEN RETURN jsonb_build_object('status',409); END IF;\n"
 " IF p_decision<>'approve' THEN$a$);\n"
 '\n'
 '\n'
 "SELECT pg_temp.change_member_fn('member_bind_zero(uuid,text,text,timestamptz,timestamptz,text,text)',\n"
 ' $a$AND m.approved_at IS NULL AND m.cycle=0 AND m.cancelled_at IS NULL AND m.zero_proof IS NULL\n'
 ' AND NOT EXISTS$a$,\n'
 ' $a$AND m.approved_at IS NULL AND m.cycle=0 AND m.cancelled_at IS NULL AND m.zero_proof IS NULL\n'
 ' AND EXISTS(SELECT FROM member_card_setups s WHERE s.intake_id=who AND s.email=recipient AND s.tier=plan\n'
 '   AND s.selected_at=m.agreed_at AND s.access_hash=proof AND s.consent_at=$4 AND verified_at<=s.expires_at)\n'
 ' AND NOT EXISTS$a$);\n'
 "SELECT pg_temp.change_member_fn('membership_decision()',\n"
 " $a$IF NEW.state='approved' AND m.approved_at IS NULL THEN$a$,\n"
 " $a$IF NEW.state='approved' AND m.approved_at IS NULL THEN\n"
 '  IF m.authorization_box IS NULL OR m.zero_proof IS NULL OR m.zero_verified_at IS NULL THEN\n'
 "   RAISE EXCEPTION 'Verify the registration card first';\n"
 '  END IF;$a$);\n'
 "SELECT pg_temp.change_member_fn('member_summary(uuid,boolean)',\n"
 " $a$WHEN m.approved_at IS NULL THEN 'not_due'$a$,\n"
 " $a$WHEN m.approved_at IS NULL AND m.authorization_box IS NULL THEN 'card_required' WHEN m.approved_at IS NULL "
 "THEN 'not_due'$a$);\n"
 "SELECT pg_temp.change_member_fn('member_claim()',\n"
 ' $a$WHERE x.cancelled_at IS NULL AND x.due_at<=clock_timestamp()$a$,\n'
 ' $a$WHERE x.cancelled_at IS NULL AND x.due_at<=clock_timestamp()\n'
 ' AND (x.cycle>0 OR (x.zero_proof IS NOT NULL AND x.authorization_email=lower(btrim(e.verified_email)) AND '
 'x.authorization_box IS NOT NULL))$a$);\n'
 '\n'
 "SET LOCAL lock_timeout='5s';\n"
 "SET LOCAL statement_timeout='40s';\n"
 'SET LOCAL search_path=pg_catalog,teyza_registration,pg_temp;\n'
 '-- Existing customer checkouts must be reconciled before retiring the old first-cycle path.\n'
 'DO $$\n'
 'BEGIN\n'
 " IF EXISTS(SELECT 1 FROM membership_attempts WHERE cycle=0 AND state IN ('queued','checkout')) THEN\n"
 "  RAISE EXCEPTION 'Stop: reconcile existing initial queued or checkout attempts before applying';\n"
 ' END IF;\n'
 'END $$;\n'
 'CREATE OR REPLACE FUNCTION teyza_registration.member_registration_ready(who uuid)\n'
 'RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,teyza_registration,pg_temp AS $$\n'
 ' SELECT NOT EXISTS(SELECT FROM memberships m WHERE m.intake_id=who)\n'
 ' OR EXISTS(SELECT FROM memberships m JOIN owner_intake o USING(intake_id)\n'
 ' WHERE m.intake_id=who AND m.zero_proof IS NOT NULL AND m.zero_consent_at IS NOT NULL\n'
 ' AND m.zero_verified_at IS NOT NULL AND m.zero_verified_at>=m.zero_consent_at\n'
 ' AND m.authorization_box IS NOT NULL AND m.authorization_email=lower(btrim(o.verified_email))\n'
 ' AND m.cancelled_at IS NULL);\n'
 '$$;\n'
 'REVOKE ALL ON FUNCTION teyza_registration.member_registration_ready(uuid) FROM PUBLIC;\n'
 '-- Patch only the reviewed function fragments, preserving the other authorization checks.\n'
 'CREATE FUNCTION pg_temp.change_r0_fn(sig regprocedure, anchor text, replacement text, hits integer DEFAULT 1)\n'
 'RETURNS void LANGUAGE plpgsql AS $$\n'
 "DECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');\n"
 'BEGIN\n'
 ' IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM hits+1 THEN\n'
 "  RAISE EXCEPTION 'R0 flow migration stopped: unexpected function %',sig;\n"
 ' END IF;\n'
 ' EXECUTE replace(code,anchor,replacement);\n'
 'END $$;\n'
 '-- The existing pending row is a provisional payment-setup draft. It enters the\n'
 '-- final approval queue only after the existing signed ADD_CARD proof is bound.\n'
 "SELECT pg_temp.change_r0_fn('public_final_admin_queue(bytea,integer)',\n"
 ' $a$WHERE teyza_registration.final_independent(f.intake_id,staff)$a$,\n'
 ' $a$WHERE teyza_registration.final_independent(f.intake_id,staff)\n'
 " AND (f.state<>'pending_review' OR teyza_registration.member_registration_ready(f.intake_id))$a$,2);\n"
 "SELECT pg_temp.change_r0_fn('public_final_admin_context(bytea,uuid,integer)',\n"
 " $a$IF NOT FOUND OR f.state<>'pending_review' OR f.revision IS DISTINCT FROM p_revision THEN$a$,\n"
 " $a$IF NOT FOUND OR f.state<>'pending_review' OR f.revision IS DISTINCT FROM p_revision\n"
 ' OR NOT teyza_registration.member_registration_ready(p_intake) THEN$a$);\n'
 'SELECT '
 "pg_temp.change_r0_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',\n"
 " $a$IF NOT FOUND OR f.state<>'pending_review' OR f.revision<>p_revision THEN$a$,\n"
 " $a$IF NOT FOUND OR f.state<>'pending_review' OR f.revision<>p_revision\n"
 ' OR NOT teyza_registration.member_registration_ready(p_intake) THEN$a$);\n'
 "SELECT pg_temp.change_r0_fn('member_summary(uuid,boolean)',\n"
 " $a$WHEN m.approved_at IS NULL AND m.authorization_box IS NULL THEN 'card_required'$a$,\n"
 ' $a$WHEN m.approved_at IS NULL AND NOT teyza_registration.member_registration_ready(m.intake_id) THEN '
 "'card_required'$a$);\n"
 "SELECT pg_temp.change_r0_fn('member_summary(uuid,boolean)',\n"
 " $a$CASE WHEN owner_view AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url END$a$,\n"
 " $a$CASE WHEN owner_view AND a.cycle>0 AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url "
 'END$a$);\n'
 "SELECT pg_temp.change_r0_fn('member_manage(text,text,text,text,text)',\n"
 " $a$ELSIF op='retry' THEN$a$,\n"
 " $a$ELSIF op='retry' THEN\n"
 "  IF m.cycle=0 THEN RETURN jsonb_build_object('status',409); END IF;$a$);\n"
 '-- Ensure the live first-payment gate still exists before installing.\n'
 'DO $$\n'
 'BEGIN\n'
 " IF position('m.zero_proof IS NULL' in pg_get_functiondef('membership_decision()'::regprocedure))=0\n"
 " OR position('due_at=clock_timestamp()' in pg_get_functiondef('membership_decision()'::regprocedure))=0\n"
 " OR position('x.zero_proof IS NOT NULL' in pg_get_functiondef('member_claim()'::regprocedure))=0 THEN\n"
 "  RAISE EXCEPTION 'Expected membership 117 automatic collection gate not present';\n"
 ' END IF;\n'
 'END $$;\n')
# The installed hosted return object has a separate evidence line.
_evidence_old,_evidence_new=PATCHES['registration-public-evidence.mjs'][0]
_evidence_line=" evidence:{manualLocation:true,finalApprovalOnly:true,readiness:()=>readiness(false),status:async()=>checkedDraft(await verified('status',{})),upload:async(file,slot,kind,consent)=>checkedDraft(await verified('upload',null,{file,slot,kind,consent})),\n"
PATCHES['registration-public-evidence.mjs'][0]=(_evidence_old+_evidence_line,_evidence_new)
# Allow only the one already-issued customer checkout to be reconciled.
# No new cycle-zero checkout is created and no retry of it is permitted.
_OLD_GUARD = r''' IF EXISTS(SELECT FROM memberships WHERE approved_at IS NOT NULL AND cycle=0 AND cancelled_at IS NULL) THEN
  RAISE EXCEPTION 'Reconcile already approved unpaid memberships before changing first collection mode';
 END IF;
 IF EXISTS(SELECT FROM membership_attempts WHERE cycle=0 AND state IN ('queued','processing','checkout','review')) THEN
  RAISE EXCEPTION 'Reconcile unsettled first-payment attempts before cutover';
 END IF;'''
_NEW_GUARD = r''' IF (SELECT count(*) FROM membership_attempts WHERE cycle=0 AND state='checkout')>1 THEN
  RAISE EXCEPTION 'More than one outstanding initial checkout; review before migration';
 END IF;
 IF EXISTS(SELECT FROM membership_attempts a JOIN memberships m USING(intake_id)
 WHERE a.cycle=0 AND a.state='checkout' AND (m.approved_at IS NULL OR m.cycle<>0 OR
 m.cancelled_at IS NOT NULL OR m.zero_proof IS NOT NULL OR m.authorization_box IS NOT NULL
 OR a.cents<>5900 OR a.checkout_url IS NULL)) THEN
  RAISE EXCEPTION 'Unexpected existing initial checkout; review before migration';
 END IF;
 IF EXISTS(SELECT FROM memberships m WHERE m.approved_at IS NOT NULL AND m.cycle=0 AND m.cancelled_at IS NULL
 AND NOT EXISTS(SELECT FROM membership_attempts a WHERE a.intake_id=m.intake_id AND a.cycle=0 AND a.state='checkout')) THEN
  RAISE EXCEPTION 'Other approved unpaid memberships require reconciliation';
 END IF;
 IF EXISTS(SELECT FROM membership_attempts WHERE cycle=0 AND state IN ('queued','processing','review')) THEN
  RAISE EXCEPTION 'Reconcile uncertain first-payment attempts before cutover';
 END IF;'''
assert SQL.count(_OLD_GUARD)==1
SQL=SQL.replace(_OLD_GUARD,_NEW_GUARD,1)
# The existing URL is exposed to the owner only, never to Admin. No new
# initial checkout can be initialized: worker and member_manage still reject it.
SQL=SQL.replace("IF EXISTS(SELECT 1 FROM membership_attempts WHERE cycle=0 AND state IN ('queued','checkout')) THEN",
                "IF EXISTS(SELECT 1 FROM membership_attempts WHERE cycle=0 AND state IN ('queued','processing','review')) THEN",1)
SQL=SQL.replace("CASE WHEN owner_view AND a.cycle>0 AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url END",
                "CASE WHEN owner_view AND (a.cycle>0 OR (a.cycle=0 AND m.approved_at IS NOT NULL AND m.zero_proof IS NULL AND m.authorization_box IS NULL)) AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url END",1)
_old,_new=PATCHES['registration-public-identity.mjs'][-1]
assert "if(m.cycle===0){" in _new
_new=_new.replace("if(m.cycle===0){","if(m.cycle===0&&m.paymentState==='checkout'&&/^https:\\/\\/checkout\\.paystack\\.com\\/[a-zA-Z0-9_-]+$/.test(m.checkoutUrl)){\n       add('p','This checkout was issued before R0 registration was introduced. Use the original checkout only.');\n       const legacy=add('a','Resume existing R59 checkout');legacy.href=m.checkoutUrl;legacy.className='secondary block';\n      }else if(m.cycle===0){",1)
PATCHES['registration-public-identity.mjs'][-1]=(_old,_new)
PATCHES['admin-public-review-ui-gps-v2.js'].append((
 "row.state==='approved'?'Awaiting first payment':'Payment only after approval'",
 "row.state==='approved'?(m.cycle===0&&m.paymentState==='checkout'?'Existing checkout awaiting confirmation — do not request another payment':'First R59 is collected automatically after approval'):(m.cardOnFile?'Card verified at R0 — R59 collected automatically after approval':'Registration incomplete — R0 card verification required')"))
PATCHES['admin-public-review-ui-gps-v2.js'].append((
 "Approve this business, notify the owner and collect R59 from the verified card?",
 "Approve this business? Teyza will automatically collect R59 using the verified card after approval. No manual payment action is required."))
SOCKET='/run/teyza-membership-card/verify.sock'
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

SITE=Path('/opt/teyza-public-registration-site')
STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
PAY=Path('/opt/teyza-registration-payment')
EVIDENCE=Path('/opt/teyza-registration-live-services/services/teyza-vps-registration')
NGINX=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
SYSTEM=Path('/etc/systemd/system')
KEY=PAY/'private/membership-key-117'
SECRET=PAY/'private/paystack-secret'
TIMER='teyza-membership-117.timer'
SERVICE='teyza-membership-117.service'
CARDUNIT='teyza-membership-card.service'
ROUTES={
 'public-evidence-gateway.cjs':EVIDENCE/'public-evidence-gateway.cjs',
 'admin-public-review-ui-gps-v2.js':STAFF/'app-business-review-110.js',
 'membership-worker-117.cjs':PAY/'membership-worker-117.cjs'
}
ROUTES.update({n:SITE/'registration-release/js'/n for n in PATCHES if n.endswith('.mjs')})
PUBLIC={
 'admin-public-review-ui-gps-v2.js':'https://admin.teyza.co.za/admin/staff-business-review-110.js',
 **{n:'https://teyza.co.za/registration-release/js/'+n for n in PATCHES if n.endswith('.mjs')}
}
NEW={n:(SYSTEM/n if n.endswith('.service') else PAY/n) for n in ASSETS}

# A corrected application must establish fresh consent/proof if it selects a plan again.
SQL += r"""
SELECT pg_temp.change_member_fn('membership_select(text,text,text,text,text,text,boolean)',
 $a$agreed_at=excluded.agreed_at,authorization_box=NULL,authorization_email=NULL;$a$,
 $a$agreed_at=excluded.agreed_at,authorization_box=NULL,authorization_email=NULL,
 zero_proof=NULL,zero_consent_at=NULL,zero_verified_at=NULL;$a$);
"""

def need(value,msg):
    if not value: raise RuntimeError(msg)
def run(*cmd,data=None,timeout=90):
    p=subprocess.run([str(x) for x in cmd],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    if p.returncode:
        error=next((line for line in p.stderr.decode(errors='replace').splitlines() if 'ERROR:' in line),'')
        raise RuntimeError(f'{cmd[0]} {cmd[1]} failed ({p.returncode}) {error[:240]}')
    return p.stdout
def get(url):
    return run('curl','--disable','--proto','=https','-fsS','--max-time','25','-H','Cache-Control: no-cache',url)
def trusted(path):
    st=path.lstat()
    need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022 and not path.is_symlink(),'Unsafe or missing file: '+str(path))
    return st
def patch(n,raw):
    text=raw.decode().replace('\r\n','\n')
    for i,(old,new) in enumerate(PATCHES[n],1):
        need(text.count(old)==1 and new not in text,n+' change '+str(i)+' differs from installed hosted version')
        text=text.replace(old,new,1)
    data=text.encode()
    run('node','--input-type='+('module' if n.endswith('.mjs') else 'commonjs'),'--check',data=data)
    return data
def db(commit=False):
    run('runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-',
        data=('BEGIN;\n'+SQL+('\nCOMMIT;' if commit else '\nROLLBACK;')).encode())
def prepare():
    run('systemctl','is-active','--quiet',TIMER)
    run('systemctl','is-active','--quiet','teyza-public-evidence.service')
    run('systemctl','is-active','--quiet','teyza-public-payment.service')
    need(str(ROUTES['membership-worker-117.cjs']) in run('systemctl','show',SERVICE,'-p','ExecStart','--value').decode(),'Existing collection worker path differs')
    need(str(EVIDENCE) in run('systemctl','show','teyza-public-evidence','-p','ExecStart','--value').decode(),'Existing gateway path differs')
    need(not any(os.path.lexists(p) for p in NEW.values()),'Some card setup components already exist. Do not overwrite.')
    for path in (KEY,SECRET):
        st=trusted(path);need(not st.st_mode&0o077,'Private credential permissions need review: '+str(path))
    need(len(KEY.read_bytes())==32,'Existing membership encryption key is invalid')
    need(bool(re.fullmatch(rb'sk_live_[A-Za-z0-9]{20,128}',SECRET.read_bytes().strip())),'Existing live Paystack credential is invalid')
    run('runuser','-u','teyza_registration_payment','--','env',
        'NODE_PATH='+str(PAY/'node_modules')+':'+str(EVIDENCE/'node_modules')+':'+str(STAFF/'node_modules'),
        '/usr/bin/node','-e',"require('pg');if(typeof fetch!=='function')process.exit(2);")
    run('node','--check',data=ASSETS['membership-card.cjs'].encode())
    plans=[]
    for name,path in ROUTES.items():
        meta=trusted(path); raw=path.read_bytes()
        if name in PUBLIC: need(get(PUBLIC[name])==raw,'Public and local copies differ: '+name)
        plans.append((path,meta,raw,patch(name,raw)))
        print(name,'compatible',hashlib.sha256(raw).hexdigest()[:16],flush=True)
    run('nginx','-t')
    nginx=NGINX.resolve(strict=True)
    need(nginx.is_relative_to('/etc/nginx/'),'Untrusted Nginx site')
    meta=trusted(nginx);raw=nginx.read_bytes()
    need(run('nginx','-T').count(raw)==1,'Nginx site not unique')
    plans.append((nginx,meta,raw,nginx_patch(raw)))
    db()
    print('Database migration validated and rolled back; no card data or charges submitted.',flush=True)
    return plans
def write(path,data,meta=None):
    fd,tmp=tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            if meta: os.fchown(f.fileno(),meta.st_uid,meta.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(meta.st_mode) if meta else 0o644)
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(tmp,path)
    finally:
        Path(tmp).unlink(missing_ok=True)
def health():
    for _ in range(10):
        try:
            data=run('curl','--disable','-fsS','--unix-socket',SOCKET,'--max-time','3','http://localhost/membership/card')
            if b'Verify at R0' in data and b'NONCE_VALUE' not in data:return
        except RuntimeError:pass
        time.sleep(1)
    raise RuntimeError('Local card verification page unavailable')
def install(plans):
    # Do not kill an in-flight collection. Pause future dispatches only.
    run('systemctl','stop',TIMER)
    backup=Path(tempfile.mkdtemp(prefix='teyza-r0-upgrade-',dir='/root'))
    added=[];changed=[];committed=False;commit_attempted=False;dispatch_paused=True
    try:
        for _ in range(30):
            if run('systemctl','show',SERVICE,'-p','ActiveState','--value').strip()==b'inactive':break
            time.sleep(2)
        else: raise RuntimeError('Existing worker is still running; retry after reconciliation')
        # Re-run the DB preflight once the collection worker is idle.
        db()
        for path,meta,raw,_ in plans:
            need(path.read_bytes()==raw,'Concurrent file change: '+str(path))
            (backup/path.name).write_bytes(raw)
        print('Private backup:',backup,flush=True)
        for name,path in NEW.items():
            need(not os.path.lexists(path),'Concurrent card install')
            write(path,ASSETS[name].encode());added.append(path)
        for path,meta,raw,new in plans:
            need(path.read_bytes()==raw,'Concurrent file change: '+str(path))
            write(path,new,meta);changed.append((path,meta,raw))
        run('systemctl','daemon-reload')
        run('nginx','-t')
        run('systemctl','start',CARDUNIT)
        health()
        # Apply the database changes before exposing the new gateway/route.
        commit_attempted=True
        db(True);committed=True
        run('systemctl','restart','teyza-public-evidence','teyza-staff')
        run('systemctl','reload','nginx')
        need(b'Verify at R0' in get('https://teyza.co.za/membership/card'),'Public R0 setup page unavailable')
        for name,url in PUBLIC.items():
            need(get(url)==ROUTES[name].read_bytes(),'Public registration asset differs: '+name)
        run('systemctl','enable','--now',CARDUNIT)
        run('systemctl','start',TIMER);dispatch_paused=False
        print('Installed R0 verification, mandatory approval gate and automatic first R59 collection.')
        print('Existing payment encryption key, payment history and renewal rates preserved. No test charge initiated.')
    except BaseException:
        if commit_attempted and not committed:
            try:
                probe=run('runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',
                    "SELECT to_regclass('teyza_registration.member_card_setups') IS NOT NULL")
                committed=probe.strip()!=b'f'
            except BaseException:
                committed=True  # uncertain; preserve files and keep timer paused
        if not committed:
            for path,meta,raw in reversed(changed):write(path,raw,meta)
            subprocess.run(['systemctl','stop',CARDUNIT],capture_output=True)
            for path in added:path.unlink(missing_ok=True)
            subprocess.run(['systemctl','daemon-reload'],capture_output=True)
            if dispatch_paused:subprocess.run(['systemctl','start',TIMER],capture_output=True)
            print('Restored previous files; migration was not committed.')
        else:
            print('Database committed. Do not revert blindly. Collection remains paused until deployment is reviewed.')
        raise
def main():
    need(os.geteuid()==0,'Use sudo')
    action=sys.argv[1:]
    need(action in (['preflight'],['install-pci-approved']),'Use preflight or install-pci-approved')
    if action==['install-pci-approved']:
        need(os.environ.get('TEYZA_PAYSTACK_PCI_APPROVED')=='confirmed-live-zar-add-card',
             'Paystack authorization and PCI DSS confirmation required; do not bypass')
    os.umask(0o077)
    with open('/run/teyza-membership-117.lock','a') as f:
        fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        plans=prepare()
        if action==['install-pci-approved']:install(plans)
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED:',str(e),flush=True)
        sys.exit(1)
