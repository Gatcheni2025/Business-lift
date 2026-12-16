import 'package:flutter_test/flutter_test.dart';
import '../lib/directory_owner_status.dart';
void main(){
  test('Plan-specific renewals and restricted payment status',(){
    final basic={'tier':'listing','renewalCents':5900,'cycle':0,'receipts':[],'paymentState':'checkout','cancelled':false};
    expect(Membership.parse(basic)?.status,contains('R59'));
    expect(Membership.parse({...basic,'tier':'plus'}),isNull);
    final plus={...basic,'tier':'plus','renewalCents':9900};
    expect(Membership.parse(plus)?.status,contains('R59'));
    expect(Membership.parse({...plus,'cycle':1})?.status,contains('R99'));
    expect(Membership.parse({...plus,'paymentState':'unknown'}),isNull);
    expect(Membership.parse(null),isNull);
  });
}
