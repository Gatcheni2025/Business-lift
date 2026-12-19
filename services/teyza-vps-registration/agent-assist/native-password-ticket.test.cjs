'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createPasswordTickets,passwordTicketDigest}=require('./native-password-ticket.cjs');
function fixture(){
 let record=null,used=false,expired=false,hashes=0;
 const calls=[];
 const pool={async query(sql,args){
  calls.push({sql,args});let response;
  if(sql.includes('ticket_issue')){record=args[0];response=true;}
  else if(sql.includes('ticket_reserve'))response=record===args[0]&&!used&&!expired;
  else if(sql.includes('ticket_redeem')){response=record===args[0]&&!used&&!expired;if(response)used=true;}
  return {rows:[{response}]};
 }};
 return {calls,expire:()=>expired=true,hashes:()=>hashes,tickets:createPasswordTickets({pool,secret:'a'.repeat(64),derive:async()=>{hashes++;return {algorithm:'scrypt-32768-8-3-v1',salt:'b'.repeat(32),hash:'c'.repeat(64)};}})};
}
test('ticket is random, hashed, not a bearer, and never returned by password redemption',async()=>{
 const f=fixture(),t=await f.tickets.issue({uid:'owner',proofId:'proof'});
 assert.match(t,/^[A-Za-z0-9_-]{43}$/);
 assert.equal(f.calls[0].args[0],passwordTicketDigest(t));assert.notEqual(t,f.calls[0].args[0]);
 const input={ticket:t,password:'fixture-password-123',requestKey:'source'};
 const first=await f.tickets.redeem(input);
 assert.deepEqual(first,{status:200,result:{schema:1,state:'password_created'}});
 assert.equal((await f.tickets.redeem(input)).status,409);
 assert.equal(f.hashes(),1);
 assert.ok(f.calls.every(x=>!x.args.includes(t)&&!x.args.includes(input.password)));
});
test('expired links, malformed tokens, weak passwords denied before hashing',async()=>{
 const f=fixture(),t=await f.tickets.issue({uid:'owner',proofId:'proof'});
 assert.equal((await f.tickets.redeem({ticket:'vps1.'+t,password:'fixture-password-123',requestKey:'source'})).status,409);
 assert.equal((await f.tickets.redeem({ticket:t,password:'short',requestKey:'source'})).status,400);
 f.expire();
 assert.equal((await f.tickets.redeem({ticket:t,password:'fixture-password-123',requestKey:'source'})).status,409);
 assert.equal(f.hashes(),0);
});
