'use strict';
// Lender mail is sent by the VPS timer in lender-vps-jobs.js.
// This file is not a Cloud Function and must not be deployed to Google Cloud.
module.exports={deploy:'vps-timer',entry:'lender-vps-jobs.js'};
