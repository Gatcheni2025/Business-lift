'use strict';
// Candidate only. Build and validate the licensed national dataset before deployment.
// Same public discovery URLs for both Admin and already installed shopper apps.
// No Google Places key or fallback is used by this entrypoint.
const {onRequest}=require('firebase-functions/v2/https');
const {createHandler}=require('./open-directory');
exports.teyzaPlaces=onRequest({region:'us-central1',memory:'256MiB',timeoutSeconds:45,maxInstances:10},createHandler({requireNational:true}));
