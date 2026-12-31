import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as im;
import 'package:teyza_shopper/community_items.dart';
import 'package:teyza_shopper/community_evidence_page.dart';
import 'package:teyza_shopper/community_trust.dart';
import 'package:teyza_shopper/shopper_auth.dart';

void main(){
 testWidgets('reviewed listing saves the exact case and normalized image bytes, resumes from server list; never publishes', (t)async{
  final session=ShopperSession()..userId='draft-fixture'..idToken='fixture';
  communitySession=session;addTearDown((){communitySession=null;session.dispose();});
  final actions=<String>[];List<String>? approvedHashes;Data187? saved;
  const caseId='00000000-0000-4000-8000-000000000001';
  final lock={'publishing':false,'booking':false,'payments':false};
  var n=0;
  Future<Data187> draft(String action,Data187 body)async{
   actions.add(action);
   switch(action){
    case 'my-drafts':return {...lock,'drafts':saved==null?<Data187>[]:[<String,dynamic>{'itemCaseId':caseId,'title':'Fixture drill','cents':12000,'kind':'sale'}]};
    case 'listing-draft':saved=Map<String,dynamic>.from(body);return {...lock,'state':'draft_received','itemCaseId':caseId};
    case 'listing-status':return {...lock,'state':'approved_for_preview','previewEligible':true};
    default:throw StateError('Unexpected');
   }
  }
  Widget page()=>MaterialApp(home:CommunityListingPage(kind:CommunityListingKind.sell,initialArea:'Durban',pickPhoto:()async=>im.encodePng(im.fill(im.Image(width:160,height:160),color:im.ColorRgb8(50+(n++)*30,40,50))),
    profileStatus:()async=>{'verified':false,'publishing':false},
    reviewedDraftRequest:draft,reviewedOwnership:(hashes)async{approvedHashes=hashes;return caseId;}));
  await t.pumpWidget(page());await t.pumpAndSettle();
  for(final i in [0,1,2]){final k=find.byKey(ValueKey('photo-$i'));await t.ensureVisible(k);await t.tap(k);await t.pumpAndSettle();}
  final cat=find.byKey(const ValueKey('community-listing-category'));await t.ensureVisible(cat);await t.tap(cat);await t.pumpAndSettle();await t.tap(find.text('Tools and garden equipment').last);await t.pumpAndSettle();
  final fields=find.byType(TextFormField);
  for(final (i,v) in [(0,'Fixture drill'),(1,'Clean fictional item'),(2,'Durban'),(3,'120')]){await t.ensureVisible(fields.at(i));await t.enterText(fields.at(i),v);}
  await t.ensureVisible(find.byType(CheckboxListTile));await t.tap(find.byType(CheckboxListTile));await t.pumpAndSettle();
  final next=find.byKey(const ValueKey('community-review'));await t.ensureVisible(next);await t.tap(next);await t.pumpAndSettle();
  expect(saved?['itemCaseId'],caseId);expect(saved?['cents'],12000);expect(saved?['condition'],'used');
  final actual=(saved?['photos'] as List).cast<String>().map((b)=>sha256.convert(base64Decode(b)).toString()).toList();
  expect(actual,approvedHashes);expect(find.widgetWithText(FilledButton,'Publish'),findsNothing);
  final status=find.widgetWithText(FilledButton,'Check review status');await t.ensureVisible(status);await t.tap(status);await t.pumpAndSettle();await t.drag(find.byType(ListView),const Offset(0,1000));await t.pumpAndSettle();expect(find.textContaining('Public listing is not yet enabled'),findsOneWidget);
  await t.pumpWidget(const SizedBox());await t.pumpAndSettle();await t.pumpWidget(page());await t.pumpAndSettle();
  expect(find.text('Fixture drill'),findsOneWidget);
  await t.tap(find.text('Fixture drill'));await t.pumpAndSettle();expect(find.textContaining('Public listing is not yet enabled'),findsOneWidget);
  expect(actions.where((a)=>a=='listing-draft').length,1);expect(actions.contains('publish'),false);
 },skip:!communityReviewedDraftQa||!communityOwnEvidenceQa);
}
