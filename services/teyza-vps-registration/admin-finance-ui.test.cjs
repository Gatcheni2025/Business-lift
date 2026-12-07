'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const context=vm.createContext({$:()=>({})});
vm.runInContext(fs.readFileSync(path.join(__dirname,'admin-finance-ui.js'),'utf8'),context);
const summary=rows=>JSON.parse(JSON.stringify(context.summarizeR99Subscriptions(rows)));
const row=status=>({currency:'ZAR',interval:'monthly',amount:9900,status});
test('three failed-payment subscriptions and one cancelled are not counted as healthy renewals or receipts',()=>{
 assert.deepEqual(summary([row('attention'),row('attention'),row('attention'),row('cancelled')]),{total:4,renewing:0,attention:3,nonRenewing:0,cancelled:1,completed:0,other:0,scheduledCents:0,atRiskCents:29700});
});
test('distinguishes every known lifecycle and unknown status; excludes other plans',()=>{
 const rows=['active','attention','non-renewing','cancelled','completed','unexpected'].map(row);
 rows.push({...row('active'),amount:2900},{...row('active'),currency:'USD'});
 assert.deepEqual(summary(rows),{total:6,renewing:1,attention:1,nonRenewing:1,cancelled:1,completed:1,other:1,scheduledCents:9900,atRiskCents:9900});
});
