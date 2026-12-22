#!/usr/bin/env python3
"""Aggregate existing verified live order ledger; no provider calls or writes to Postgres."""
import argparse,grp,json,os,stat,subprocess,tempfile
from pathlib import Path
DIR=Path('/var/lib/teyza-finance-projection-150')
SQL="""BEGIN READ ONLY;
SET LOCAL statement_timeout='8s';
WITH current_policy AS (
 SELECT commission_bps,fee_bearer FROM teyza_registration.seller_settlement_policy WHERE retired_at IS NULL
), seller AS (
 SELECT t.commission_bps,t.fee_bearer,teyza_registration.shopper_card_seller_ready(t.registration_id) AS ready
 FROM teyza_registration.shopper_card_terms t
 WHERE t.revoked_at IS NULL
), orders AS (
 SELECT p.amount_cents,p.platform_cents,p.state,o.subtotal_cents,o.delivery_fee_cents,
 f.refunded_cents,f.refund_state,f.settlement_state,f.checked_at
 FROM teyza_registration.shopper_order_payments p
 JOIN teyza_registration.commerce_orders o USING(order_id)
 LEFT JOIN teyza_registration.shopper_financial_reconciliation f USING(order_id)
 WHERE p.environment='live' AND p.provider_transaction_id IS NOT NULL AND p.paid_at IS NOT NULL
 AND p.state IN ('paid','refund_review','refunded') AND p.amount_cents=o.total_cents
), counts AS (
 SELECT count(*) AS verified_orders,coalesce(sum(amount_cents),0) AS verified_gross_cents,
 coalesce(sum(subtotal_cents),0) AS merchandise_cents,coalesce(sum(delivery_fee_cents),0) AS delivery_cents,
 coalesce(sum(platform_cents),0) AS locked_platform_cents,
 coalesce(sum(refunded_cents),0) AS recorded_refunded_cents,
 count(*) FILTER (WHERE checked_at IS NULL) AS unchecked_orders,
 count(*) FILTER (WHERE checked_at IS NOT NULL AND checked_at<clock_timestamp()-interval '24 hours') AS stale_reconciliations,
 count(*) FILTER (WHERE settlement_state='settled') AS settlement_verified_orders,
 count(*) FILTER (WHERE state IN ('refund_review','refunded') OR coalesce(refund_state,'none')<>'none') AS refund_related_orders
 FROM orders
)
SELECT jsonb_build_object('schema',1,'source','existing_live_order_ledger_read_only',
 'observedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'policy',coalesce((SELECT jsonb_agg(jsonb_build_object('commissionBps',commission_bps,'feeBearer',fee_bearer)) FROM current_policy),'[]'::jsonb),
 'sellerRates',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.commission_bps,s.fee_bearer) FROM (SELECT commission_bps,fee_bearer,count(*) AS consented,count(*) FILTER(WHERE ready) AS ready FROM seller GROUP BY commission_bps,fee_bearer)s),'[]'::jsonb),
 'orders',(SELECT to_jsonb(counts) FROM counts),
 'livePolicyChanged',false,'payoutsEnabledByProjection',false);
ROLLBACK;"""
def main():
 os.umask(0o077)
 p=argparse.ArgumentParser();p.add_argument('mode',choices=['inspect','export']);a=p.parse_args()
 if os.geteuid()!=0:raise RuntimeError('Root required')
 r=subprocess.run(['runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff'],input=SQL,text=True,capture_output=True,timeout=30)
 if r.returncode:raise RuntimeError('Existing commerce ledger query failed; no database changes made')
 data=json.loads(r.stdout)
 if len(data['policy'])>1 or len(data['sellerRates'])>10000 or any(type(x) is not int or x<0 or x>9007199254740991 for x in data['orders'].values()):raise RuntimeError('Unexpected ledger shape')
 if a.mode=='export':
  gid=grp.getgrnam('teyza-cj-pilot').gr_gid;st=DIR.lstat()
  if not stat.S_ISDIR(st.st_mode) or st.st_uid!=0 or st.st_gid!=gid or stat.S_IMODE(st.st_mode)!=0o750 or DIR.resolve()!=DIR:raise RuntimeError('Unsafe export directory')
  fd,tmp=tempfile.mkstemp(dir=DIR,prefix='.financial-')
  try:
   with os.fdopen(fd,'w') as f:json.dump(data,f);f.flush();os.fsync(f.fileno())
   os.chown(tmp,0,gid);os.chmod(tmp,0o640);os.replace(tmp,DIR/'finance.json')
  finally:
   if os.path.exists(tmp):os.unlink(tmp)
 print(json.dumps(data))
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__);raise SystemExit(1)
