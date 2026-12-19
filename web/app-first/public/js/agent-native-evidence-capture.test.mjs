import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EVIDENCE_SLOTS,validEvidenceFile,cameraError,locationError} from './agent-native-evidence-capture.mjs';
test('three private required evidence slots, with appropriate cameras',()=>{assert.deepEqual(EVIDENCE_SLOTS.map(x=>x.slot),['legal','selfie','frontage']);assert.deepEqual(EVIDENCE_SLOTS[0].kinds,['id','passport']);assert.equal(EVIDENCE_SLOTS[1].facing,'user');});
test('only bounded JPEG and PNG image bytes accepted',()=>{for(const type of ['image/jpeg','image/png'])assert.equal(validEvidenceFile({type,size:1}),true);for(const f of [null,{type:'image/svg+xml',size:1},{type:'image/jpeg',size:0},{type:'image/png',size:10485761},{type:'image/jpeg',size:1.1}])assert.equal(validEvidenceFile(f),false);});
test('camera and location failure guidance distinguishes denied permissions and unavailable device',()=>{assert.match(cameraError({name:'NotAllowedError'}),/Allow the camera/);assert.match(cameraError({name:'NotFoundError'}),/No camera/);assert.match(locationError({code:1}),/permission was denied/);assert.match(locationError({code:2}),/mobile phone/);assert.match(locationError({code:3}),/timed out/);});
