import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/directory_owner_status.dart';

void main(){
  Map<String,dynamic> membership({String? mode,int amount=5900,int receiptCycle=0,int cycle=1,String tier='plus'})=> {
    'tier':tier,'paymentState':'paid','renewalCents':tier=='plus'?9900:5900,
    'cycle':cycle,'cancelled':false,if(mode!=null)'collectionMode':mode,
    'receipts':[{'reference':'TZM-${List.filled(32,'a').join()}','paidAt':'2026-12-18T08:00:00Z','amountCents':amount,'cycle':receiptCycle}],
  };
  test('Direct Plus initial membership still requires R59',(){
    expect(Membership.parse(membership())!.firstPaymentCollected,true);
    expect(Membership.parse(membership(amount:9900))!.firstPaymentCollected,false);
    expect(Membership.parse(membership())!.firstRate,59);
  });
  test('Agent Plus requires first-cycle R99, not R59 or a later receipt',(){
    const mode='agent_approval_first';
    final paid=Membership.parse(membership(mode:mode,amount:9900))!;
    expect(paid.firstPaymentCollected,true);
    expect(paid.firstRate,99);
    expect(Membership.parse(membership(mode:mode))!.firstPaymentCollected,false);
    expect(Membership.parse(membership(mode:mode,amount:9900,receiptCycle:1))!.firstPaymentCollected,false);
    expect(Membership.parse(membership(mode:mode,amount:9900,cycle:0))!.firstPaymentCollected,false);
  });
  test('Agent listing still requires R59, unknown modes fail closed',(){
    expect(Membership.parse(membership(mode:'agent_approval_first',tier:'listing'))!.firstPaymentCollected,true);
    expect(Membership.parse(membership(mode:'unknown')),isNull);
  });
}
