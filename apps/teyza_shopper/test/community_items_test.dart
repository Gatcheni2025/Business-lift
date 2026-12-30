import 'package:image/image.dart' as im;
import 'package:teyza_shopper/item_photos.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/community_items.dart';

void main(){
  test('transparent edges preserve subject and evidence remains original',(){
    final pic=im.fill(im.Image(width:20,height:20),color:im.ColorRgb8(245,245,245));
    for(int i=5;i<15;i++){for(int j=5;j<15;j++){pic.setPixelRgb(i,j,30,40,50);}}
    final bytes=im.encodePng(pic);
    final shot=prepareShot((bytes,true));
    final edits=im.decodePng(shot.cutout!)!;
    expect(edits.getPixel(0,0).a,0);
    expect(edits.getPixel(9,9).a,255);
    expect(shot.visible,same(bytes));
    expect(prepareShot((bytes,false)).cutout,isNull);
  });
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
    int call=0;
    final colors=[50,50,100,150];
    await tester.pumpWidget(MaterialApp(home:CommunityListingPage(kind:CommunityListingKind.lend,pickPhoto:()async=>im.encodePng(im.fill(im.Image(width:16,height:16),color:im.ColorRgb8(colors[call++],40,50))))));
    for(final i in [0,1,1,2]){
      final key=find.byKey(ValueKey('photo-$i'));
      await tester.ensureVisible(key);await tester.tap(key);await tester.pumpAndSettle();
      if(call==2)expect(find.textContaining('Already added'),findsOneWidget);
      if(call<4)expect(find.textContaining('3/3'),findsNothing);
    }
    expect(find.textContaining('3/3'),findsOneWidget);
    await tester.ensureVisible(find.byKey(const ValueKey('community-listing-category')));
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
