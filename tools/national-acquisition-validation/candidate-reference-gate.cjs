'use strict';
// A successful candidate is a reference-only operational preview. This job does
// NOT replace or waive the original government-reference certification gate.
const fs=require('node:fs'),assert=require('node:assert/strict');
function validate(report){
 const c=report?.candidate,i=c?.inventory,p=c?.metadata;
 assert.equal(report.currentBoundaryCoverageCertified,false,'Do not infer current certification');
 assert.equal(c.certified,false);assert.equal(p?.ok,true);
 assert.equal(c.legacySamplesFound,9);assert.equal(c.adapterRoundTripsPassed,9);
 assert.equal(i?.complete,true);assert.equal(i?.certified,false);
 assert.equal(i.requiresSpatialAndLicenceReview,true);
 assert.equal(i.mdb?.ok,true);assert.equal(i.mdb.count,213);
 assert(Number.isSafeInteger(i.sourceRows)&&i.sourceRows>0&&i.sourceRows===p.featureCount);
 assert.equal(i.distinctLocalityKeys,i.sourceRows);
 assert.equal(i.distinctSourceMunicipalityCodes,213);
 assert.equal(i.directCodeMatches+i.legacyCodeMatches,i.sourceRows);
 assert.equal(Object.keys(i.provinceCounts).length,9);
 assert.equal(Object.values(i.provinceCounts).reduce((a,b)=>a+b,0),i.sourceRows);
 for(const k of ['invalidFields','splitMunicipality','provinceMismatch','missingMdbCode','mdbProvinceMismatch','duplicateLocalityKey','conflictingLocalityKey','subplaceCodeAcrossMunicipalities'])assert.equal(i.review[k],0,k);
 return {historicalReferenceReady:true,provinces:9,rows:i.sourceRows,municipalities:213,currentBoundaryCoverageCertified:false,existingIdMigrationApproved:false,independentAddressReviewRequired:true,legacyGatePassed:report.allSamplesPassed===true};
}
if(require.main===module){try{console.log(JSON.stringify(validate(JSON.parse(fs.readFileSync(process.argv[2],'utf8'))),null,2));}catch(e){console.error('Reference-only validation failed: '+e.message);process.exitCode=1;}}
module.exports={validate};
