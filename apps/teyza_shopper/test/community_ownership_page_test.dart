import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_ownership_page.dart';
import 'package:teyza_shopper/shopper_auth.dart';
void main(){
 test('owner proof gate covers higher-risk categories and replacement value',(){
  expect(needsOwnershipProof('Cars and vehicles',1,true),true);
  expect(needsOwnershipProof('Home appliances',499999,true),false);
  expect(needsOwnershipProof('Home appliances',500000,true),true);
  expect(needsOwnershipProof('Tools and garden equipment',10,false),true);
  expect(replacementValue('5000.00'),500000);
  expect(replacementValue('-1'),isNull);
 });
 testWidgets('different owner receives invitation without submitting that person’s documents', (t)async{
  final session=ShopperSession()..userId='fixture'..idToken='fixture';
  addTearDown(session.dispose);
  Map<String,dynamic>? submitted;
  await t.pumpWidget(MaterialApp(home:CommunityOwnershipPage(session:session,category:'Tools and garden equipment',condition:'used',transactionKind:'rent',itemName:'Sample drill',photoHashes:const ['fixture1','fixture2','fixture3'],request:(action,data)async{
   submitted=data;
   return {'id':'fixture','state':'owner_evidence_required','verified':false,'publishing':false,'ownerInvite':'private-fixture-code'};
  })));
  await t.pumpAndSettle();
  await t.tap(find.text('Another owner'));await t.pumpAndSettle();
  expect(find.textContaining('Do not upload another person'),findsOneWidget);
  expect(find.text('Capture receipt or ownership document'),findsNothing);
  await t.enterText(find.byType(TextField),'1000');await t.pumpAndSettle();
  await t.ensureVisible(find.byType(CheckboxListTile));await t.tap(find.byType(CheckboxListTile));await t.pumpAndSettle();
  final submit=find.text('Submit ownership evidence');await t.ensureVisible(submit);await t.tap(submit);await t.pumpAndSettle();
  expect(submitted?['ownerIsLister'],false);expect(submitted?['ownershipDocument'],isNull);expect(submitted?['condition'],'used');expect(submitted?['transactionKind'],'rent');
  expect(find.text('private-fixture-code'),findsOneWidget);
 });
}
