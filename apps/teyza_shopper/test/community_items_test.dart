import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/community_items.dart';

void main(){
  test('listing fee and rental quote use cents, independently',(){
    expect(communityListingFeeCents,1500);
    expect(communityBusinessMonthlyCents,9900);
    final q=CommunityRentalQuote(10000,2);
    expect([q.rentalCents,q.feeCents,q.totalCents],[20000,2000,22000]);
    expect(CommunityRentalQuote(105,1).feeCents,11);
    expect(communityPriceCents('10.05'),1005);
    expect(communityPriceCents('10,50'),1050);
    for(final v in ['0','-1','1e3','NaN','10.001','']){expect(communityPriceCents(v),isNull);}
    expect(()=>CommunityRentalQuote(100,0),throwsArgumentError);
  });
  testWidgets('borrow filters local areas, item name and displays separate fees; cannot pay', (tester)async{
    await tester.pumpWidget(const MaterialApp(home:CommunityBorrowPage(point:LatLng(-29.85,31.02),area:'Durban',radius:3,approvedOffers:[
      CommunityRentalOffer(id:'fixture-private-only',title:'Pressure washer',area:'Durban',category:'Tools',dailyCents:10000,approximatePoint:LatLng(-29.85,31.02)),
      CommunityRentalOffer(id:'fixture-out-of-radius',title:'Ladder',area:'Johannesburg',category:'Tools',dailyCents:9000,approximatePoint:LatLng(-26.2,28.03))
    ])));
    expect(find.text('Ladder'),findsNothing);
    await tester.enterText(find.byKey(const ValueKey('community-borrow-search')),'pressure');
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Pressure washer'));
    await tester.tap(find.text('Pressure washer'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('community-borrow-days')));
    await tester.enterText(find.byKey(const ValueKey('community-borrow-days')),'2');
    await tester.pumpAndSettle();
    expect(find.text('R220.00'),findsOneWidget);
    expect(find.text('Teyza booking fee (10%)'),findsOneWidget);
    final blocked=tester.widget<FilledButton>(find.widgetWithText(FilledButton,'Request booking · not enabled'));
    expect(blocked.onPressed,isNull);
  });
  testWidgets('listing review requires details, ownership and photo; fee not payable', (tester)async{
    // An actual 1x1 PNG, local test fixture only.
    final photo=Uint8List.fromList([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,6,0,0,0,31,21,196,137,0,0,0,13,73,68,65,84,8,215,99,248,207,192,240,31,0,5,0,1,255,137,153,61,29,0,0,0,0,73,69,78,68,174,66,96,130]);
    await tester.pumpWidget(MaterialApp(home:CommunityListingPage(kind:CommunityListingKind.lend,pickPhoto:()async=>photo)));
    expect(find.text('Once-off success fee'),findsNothing);
    await tester.tap(find.byKey(const ValueKey('community-photo')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('community-listing-category')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Home appliances').last);
    await tester.pumpAndSettle();
    final fields=find.byType(TextFormField);
    for(final (i,value) in [(0,'Washer'),(1,'Working condition'),(2,'Durban'),(3,'100')]){
      await tester.ensureVisible(fields.at(i));await tester.enterText(fields.at(i),value);
    }
    await tester.ensureVisible(find.byType(CheckboxListTile));
    await tester.tap(find.byType(CheckboxListTile));await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('community-review')));
    await tester.tap(find.byKey(const ValueKey('community-review')));await tester.pumpAndSettle();
    expect(find.text('R15.00'),findsOneWidget);
    final blocked=tester.widget<FilledButton>(find.widgetWithText(FilledButton,'Publish · not enabled'));
    expect(blocked.onPressed,isNull);
  });
}
