import 'package:flutter_test/flutter_test.dart';
import '../lib/directory_owner_status.dart';

void main(){
  final basic={'tier':'listing','renewalCents':5900,'cycle':0,'receipts':[],'paymentState':'checkout','cancelled':false};
  final plus={...basic,'tier':'plus','renewalCents':9900};
  final receipt={'amountCents':5900,'reference':'TZM-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','paidAt':'2026-12-17T10:00:00Z'};
  test('Plan-specific renewals and read-only payment status',(){
    expect(Membership.parse(basic)?.status,contains('R59'));
    expect(Membership.parse({...basic,'tier':'plus'}),isNull);
    expect(Membership.parse(plus)?.status,contains('R59'));
    expect(Membership.parse({...plus,'cycle':1})?.status,contains('R99'));
    expect(Membership.parse({...plus,'paymentState':'unknown'}),isNull);
    expect(Membership.parse(null),isNull);
    expect(Membership.parse({...plus,'paymentState':'card_required'})?.status,contains('R0'));
    expect(Membership.parse({...plus,'paymentState':'not_due'})?.firstPaymentCollected,isFalse);
  });
  test('Initial R59 requires completed server cycle and valid paid receipt',(){
    Membership parsed(Map<String,dynamic> changes)=>Membership.parse({...plus,...changes})!;
    expect(parsed({'paymentState':'paid','cycle':1}).firstPaymentCollected,isFalse);
    expect(parsed({'receipts':[receipt]}).firstPaymentCollected,isFalse);
    expect(parsed({'cycle':1,'receipts':[{...receipt,'amountCents':9900}]}).firstPaymentCollected,isFalse);
    expect(parsed({'cycle':1,'receipts':[{...receipt,'reference':'invalid'}]}).firstPaymentCollected,isFalse);
    final verified=parsed({'paymentState':'paid','cycle':1,'receipts':[receipt]});
    expect(verified.firstPaymentCollected,isTrue);
    expect(verified.status,'Payment confirmed.');
    expect(DirectoryOwnerSnapshot(DirectoryOwnerStatus.approved,membership:verified,membershipActive:true).verifiedMembershipActive,isTrue);
    expect(DirectoryOwnerSnapshot(DirectoryOwnerStatus.approved,membership:verified,membershipActive:false).verifiedMembershipActive,isFalse);
    expect(DirectoryOwnerSnapshot(DirectoryOwnerStatus.approved,membership:parsed({'paymentState':'paid','cycle':1}),membershipActive:true).verifiedMembershipActive,isFalse);
    expect(DirectoryOwnerSnapshot(DirectoryOwnerStatus.approved,membershipActive:true).verifiedMembershipActive,isTrue);
  });
}
