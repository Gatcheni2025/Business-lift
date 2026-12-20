'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {checkStage}=require('./native-owner-release-main.cjs');
test('release runtime accepts only the already installed restricted pilot service binding',()=>{
 const env={TEYZA_NATIVE_STAGE:'loopback-only',TEYZA_NATIVE_AGENT_INGRESS:'agent-only',TEYZA_NATIVE_PENDING_PILOT:'restricted-owner-test'};
 assert.doesNotThrow(()=>checkStage(env));
 for(const k of Object.keys(env)){
  assert.throws(()=>checkStage({...env,[k]:'controlled-production-gate'}),/Controlled pilot stage required/);
  assert.throws(()=>checkStage({...env,[k]:undefined}),/Controlled pilot stage required/);
 }
});
