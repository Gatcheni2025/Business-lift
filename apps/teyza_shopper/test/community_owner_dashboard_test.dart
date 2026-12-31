import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as im;
import 'package:teyza_shopper/community_evidence_page.dart';
import 'package:teyza_shopper/community_items.dart';
import 'package:teyza_shopper/community_payment_page.dart';
import 'package:teyza_shopper/community_public_browse.dart';
import 'package:teyza_shopper/community_trust.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:latlong2/latlong.dart';

const enabled=communityOwnEvidenceQa&&communityReviewedDraftQa&&communityOnboardingQa&&communityPublicBrowseQa&&communityPaymentQa;
const lock={'publishing':false,'booking':false,'payments':false};
const approved='00000000-0000-4000-8000-000000000001';
const legacy='00000000-0000-4000-8000-000000000002';
const pending='00000000-0000-4000-8000-000000000003';
const other='00000000-0000-4000-8000-000000000004';

void main(){
 testWidgets('saved lender opens dashboard, role-scoped listings, genuine status and photo preview; add item is separate', (t)async{
  final session=ShopperSession()..userId='owner-dashboard-fixture'..idToken='fixture';
  communitySession=session;addTearDown((){communitySession=null;session.dispose();});
  final actions=<String>[];
  final previewPhoto=base64Encode(im.encodeJpg(im.Image(width:32,height:32)));
  Data187 draft(String id,String name,String kind,String review,String public)=> <String,dynamic>{
    'itemCaseId':id,'title':name,'kind':kind,'cents':10000,'category':'Home appliances','condition':'used','reviewState':review,'publicState':public,
  };
  Future<Data187> request(String action,Data187 payload)async{
    actions.add(action);
    switch(action){
      case 'contact-status':
        expect(payload,{'role':'lender'});
        return {...lock,'phoneVerified':true,'addressSaved':true,'profileSaved':true};
      case 'status':
        expect(payload,{'role':'lender'});
        return {...lock,'state':'evidence_received','profileAdmissionState':'approved','profileRole':'lender'};
      case 'my-drafts':return {...lock,'drafts':[
        draft(approved,'Fixture drill','rent','approved_for_publication','published'),
        draft(legacy,'Fixture blender','rent','approved_for_publication','not_submitted'),
        draft(pending,'Fixture mixer','rent','pending_review','pending_public_review'),
        draft(other,'Another role sale','sale','approved_for_publication','published'),
      ]};
      case 'publication-preview':
        expect(payload,{'itemCaseId':approved,'area':'Approximate pickup area'});
        return {...lock,'preview':{'title':'Fixture drill','cents':10000},'photos':[previewPhoto,previewPhoto,previewPhoto]};
      default:throw StateError('Unexpected dashboard action $action');
    }
  }
  await t.pumpWidget(MaterialApp(home:CommunityListingPage(kind:CommunityListingKind.lend,
    reviewedDraftRequest:request,savedAddress:(_)async=>null)));
  await t.pumpAndSettle();
  expect(find.text('Lender dashboard'),findsOneWidget);
  expect(find.text('Profile approved'),findsOneWidget);
  expect(find.text('Complete your lender profile'),findsNothing);
  expect(find.byKey(const ValueKey('community-listing-category')),findsNothing);
  expect(find.byKey(const ValueKey('community-owner-add-item')),findsOneWidget);
  expect(actions.toSet(),{'contact-status','status','my-drafts'});

  Future<void> see(Finder f)async{
    if(f.evaluate().isEmpty){await t.scrollUntilVisible(f,180,scrollable:find.byType(Scrollable).first);}
    await t.ensureVisible(f);await t.pumpAndSettle();
  }
  await see(find.byKey(const ValueKey('community-owner-messages')));
  expect(find.textContaining('Item enquiries are not connected'),findsOneWidget);
  await see(find.byKey(const ValueKey('community-owner-get-paid')));
  expect(t.widget<ListTile>(find.byKey(const ValueKey('community-owner-get-paid'))).onTap,isNotNull);
  final item=find.byKey(const ValueKey('community-owner-item-'+approved));
  await see(item);
  expect(find.descendant(of:item,matching:find.text('Live on map & Near You')),findsOneWidget);
  final preview=find.descendant(of:item,matching:find.text('Preview photos'));
  await see(preview);await t.tap(preview);await t.pumpAndSettle();
  expect(actions.where((a)=>a=='publication-preview').length,1);
  expect(find.descendant(of:item,matching:find.byType(Image)),findsWidgets);
  expect(find.widgetWithText(OutlinedButton,'Review listing payment · R15'),findsNothing);
  await see(find.byKey(const ValueKey('community-owner-item-'+legacy)));
  expect(find.text('Confirm visibility for saved item'),findsOneWidget);
  await see(find.byKey(const ValueKey('community-owner-item-'+pending)));
  expect(find.text('Awaiting Admin approval'),findsOneWidget);
  expect(find.text('Another role sale'),findsNothing);
  expect(actions.contains('publication-auto-consent'),false);
  expect(actions.contains('payment-start'),false);

  // Return to the top and use the deliberate Add item action.
  final add=find.byKey(const ValueKey('community-owner-add-item'));
  if(add.evaluate().isEmpty){await t.scrollUntilVisible(add,-300,scrollable:find.byType(Scrollable).first);}
  await t.ensureVisible(add);await t.tap(add);await t.pumpAndSettle();
  expect(find.text('Lend an item'),findsOneWidget);
  await see(find.byKey(const ValueKey('community-listing-category')));
  expect(find.byKey(const ValueKey('community-listing-category')),findsOneWidget);
  expect(find.text('Complete your lender profile'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());await t.pump();
 },skip:!enabled);

 testWidgets('saved seller without approval does not request banking or repeat completed profile', (t)async{
  final session=ShopperSession()..userId='seller-dashboard-fixture'..idToken='fixture';
  communitySession=session;addTearDown((){communitySession=null;session.dispose();});
  final actions=<String>[];
  await t.pumpWidget(MaterialApp(home:CommunityListingPage(kind:CommunityListingKind.sell,savedAddress:(_)async=>null,
    reviewedDraftRequest:(a,p)async{
      actions.add(a);
      if(a=='contact-status')return {...lock,'phoneVerified':true,'addressSaved':true,'profileSaved':true};
      if(a=='status')return {...lock,'state':'evidence_received','profileAdmissionState':'pending_review','profileRole':'seller'};
      if(a=='my-drafts')return {...lock,'drafts':[]};
      throw StateError(a);
    })));
  await t.pumpAndSettle();
  expect(find.text('Seller dashboard'),findsOneWidget);
  expect(find.text('Profile saved · Awaiting review'),findsOneWidget);
  expect(find.text('Complete your seller profile'),findsNothing);
  final bank=find.byKey(const ValueKey('community-owner-get-paid'));
  if(bank.evaluate().isEmpty){await t.scrollUntilVisible(bank,150,scrollable:find.byType(Scrollable).first);}
  await t.ensureVisible(bank);
  expect(t.widget<ListTile>(bank).onTap,isNull);
  expect(actions.toSet(),{'contact-status','status','my-drafts'});
  await t.pumpWidget(const SizedBox.shrink());await t.pump();
 },skip:!enabled);

 testWidgets('selected rental retains borrower verification action', (t)async{
  var opened=0;
  const point=LatLng(-29.8,31);
  const rental=CommunityRentalOffer(id:'fixture',title:'Fixture drill',area:'Durban',category:'Tools and garden equipment',dailyCents:1000,approximatePoint:point,condition:CommunityCondition.used);
  await t.pumpWidget(MaterialApp(home:CommunityBorrowPage(point:point,area:'Durban',radius:3,approvedOffers:[rental],initialItemId:'fixture',onVerifyBorrower:()=>opened++)));
  await t.pumpAndSettle();
  final button=find.text('Borrower verification');
  if(button.evaluate().isEmpty){await t.scrollUntilVisible(button,180,scrollable:find.byType(Scrollable).first);}
  await t.ensureVisible(button);await t.tap(button);await t.pumpAndSettle();
  expect(opened,1);
 });
}
