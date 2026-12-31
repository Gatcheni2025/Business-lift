import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_trust.dart';
import 'package:teyza_shopper/community_evidence_page.dart';
import 'package:teyza_shopper/shopper_auth.dart';
void main(){
 for(final role in ['lender','seller','borrower','owner','business_owner']){
  testWidgets('own capture launches for '+role, (t)async{
   final session=ShopperSession()..userId='fixture'..idToken='fixture-token';
   communitySession=session;
   addTearDown((){communitySession=null;session.dispose();});
   await t.pumpWidget(MaterialApp(home:TrustPage(role,
     currentAddress:()async=>['12 Fictional Street, Durban'],savedAddress:(_)async=>null,
     profileStatus:()async=>{'verified':false,'identityReady':false},
     ownEvidenceStatus:()async=>{'state':'not_started','verified':false,'captureReady':true},
     ownEvidenceBuilder:(r,a){expect(r,role);expect(a,'12 Fictional Street, Durban');return const Scaffold(body:Text('Own capture screen'));})));
   await t.pumpAndSettle();
   final next=find.byKey(const ValueKey('community-profile-next'));
   await t.scrollUntilVisible(next,150,scrollable:find.byType(Scrollable).first);
   await t.tap(next);await t.pumpAndSettle();
   final go=find.byKey(const ValueKey('community-start-verification'));
   await t.scrollUntilVisible(go,150,scrollable:find.byType(Scrollable).first);
   await t.ensureVisible(find.byType(CheckboxListTile));await t.tap(find.byType(CheckboxListTile));await t.pumpAndSettle();
   await t.ensureVisible(go);await t.tap(go);await t.pumpAndSettle();
   expect(find.text('Own capture screen'),findsOneWidget);
  },skip:!communityOwnEvidenceQa);
 }
}
