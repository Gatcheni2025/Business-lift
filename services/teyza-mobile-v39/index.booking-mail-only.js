'use strict';
// Independently deployed. Never import this module into index.js or teyzaMobile.
// Reuses the existing Zoho Mail API sender and the business-mail JSON secret.
const admin=require('firebase-admin');
const {onDocumentCreated}=require('firebase-functions/v2/firestore');
const {onSchedule}=require('firebase-functions/v2/scheduler');
const {defineJsonSecret}=require('firebase-functions/params');
const {createBookingMailWorker,COLLECTION}=require('./booking-mail-worker');
const {zohoSender}=require('./business-communication-providers');
const zoho=defineJsonSecret('TEYZA_BUSINESS_MAIL_ZOHO');
if(!admin.apps.length)admin.initializeApp();
const worker=createBookingMailWorker({db:admin.firestore(),send:draft=>zohoSender(zoho.value())(draft)});
exports.teyzaBookingEmail=onDocumentCreated({document:COLLECTION+'/{id}',region:'us-central1',maxInstances:1,concurrency:1,memory:'256MiB',timeoutSeconds:90,retry:false,secrets:[zoho]},event=>worker.process(event.params.id));
exports.teyzaBookingEmailRetry=onSchedule({region:'us-central1',schedule:'every 15 minutes',timeZone:'Africa/Johannesburg',maxInstances:1,concurrency:1,memory:'256MiB',timeoutSeconds:180,retryCount:0,secrets:[zoho]},async()=>{await worker.retryFailed();});
