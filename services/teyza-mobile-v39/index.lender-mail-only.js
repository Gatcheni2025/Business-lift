'use strict';
// Independently deployed. Uses the existing Zoho Mail sender and secret.
// Never import this into the mobile request handler.
const admin=require('firebase-admin'),{onDocumentCreated}=require('firebase-functions/v2/firestore'),{defineJsonSecret}=require('firebase-functions/params');
const {createLenderMailWorker}=require('./lender-mail-worker'),{zohoSender}=require('./business-communication-providers');
const zoho=defineJsonSecret('TEYZA_BUSINESS_MAIL_ZOHO');
if(!admin.apps.length)admin.initializeApp();
const worker=createLenderMailWorker({db:admin.firestore(),send:draft=>zohoSender(zoho.value())(draft)});
exports.teyzaLenderEmail=onDocumentCreated({document:'teyzaLenderOutboundEmail/{id}',region:'us-central1',maxInstances:1,concurrency:1,memory:'256MiB',timeoutSeconds:90,retry:false,secrets:[zoho]},event=>worker.process(event.params.id));
