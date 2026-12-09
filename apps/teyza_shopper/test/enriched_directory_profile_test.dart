import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/directory_profile_info.dart';
import 'package:teyza_shopper/nearby_offer_sheet.dart';
import 'package:teyza_shopper/public_discovery_card.dart';
import 'package:teyza_shopper/shopper_discovery.dart';

void main(){
  final id='ovt_'+List.filled(64,'a').join();
  final digest=List.filled(64,'b').join();
  final photo=<String,Object>{'reviewed':true,'placeId':id,
    'url':'https://teyza.co.za/public-directory-photos/'+id+'-'+digest+'.jpg',
    'credit':'Fixture photographer','licence':'CC BY 4.0','source':'https://commons.wikimedia.org/wiki/File:Fixture.jpg'};
  test('Only reviewed, exact-place, first-party licensed photos are accepted',(){
    expect(ReviewedDirectoryPhoto.parse(id,photo)?.credit,'Fixture photographer');
    for(final invalid in [
      {...photo,'reviewed':false},{...photo,'placeId':'ovt_'+List.filled(64,'c').join()},
      {...photo,'url':'https://example.org/store.jpg'},{...photo,'credit':''},{...photo,'licence':'Unknown'},
      {...photo,'source':'javascript:alert(1)'},{...photo,'url':photo['url'].toString()+'?other=1'},
    ]){
      expect(ReviewedDirectoryPhoto.parse(id,invalid),isNull);
    }
    final independent=OnlineShop.fromJson({'id':id,'origin':'overture_maps','name':'Fixture store',
      'phone':'+27311234567','photoUrl':'https://example.org/old.jpg','reviewedDirectoryPhoto':photo});
    expect(independent.phone,isEmpty);expect(independent.directoryPhoto?.url,photo['url']);
    expect(independent.displayPhotoUrl,isNull);
  });
  test('Overview labels examples without inferring real products, stock or approval',(){
    final info=DirectoryProfileInfo.describe(name:'Fixture store',area:'Durban',categoryLabel:'Groceries & mini markets',group:'spaza');
    expect(info.overview,contains('Fixture store'));
    expect(info.overview,contains('Durban'));
    expect(info.overview,contains('not yet been confirmed'));
    expect(info.categoryExamples,contains('Groceries'));
    expect(DirectoryProfileInfo.describe(name:'Other business',area:'',categoryLabel:'Other services',group:'services').categoryExamples,isEmpty);
    expect(updateBusinessVoucher,contains('R1,188'));
    expect(updateBusinessTerms,contains('12 months'));
    expect(updateBusinessTerms,contains('approval and voucher redemption'));
  });
  testWidgets('Unverified chat and call never reveal or use a directory contact',(t)async{
    var invoked=0;
    await t.pumpWidget(MaterialApp(home:Scaffold(body:PublicDiscoveryCard(name:'Fixture store',description:'Groceries',location:'Durban',
      details:const PublicCardDetails(phone:'+27311234567',whatsapp:'+27311234567'),
      onOpen:(){},onChat:(){invoked++;},onCall:(){invoked++;}))));
    expect(find.text('+27311234567'),findsNothing);
    for(final action in ['Chat','Call']){
      await t.tap(find.byTooltip(action));await t.pumpAndSettle();
      expect(find.text('Not yet verified by Teyza'),findsOneWidget);
      await t.tap(find.text('OK'));await t.pumpAndSettle();
    }
    expect(invoked,0);
    expect(find.byTooltip('Chat on WhatsApp'),findsNothing);
  });
  testWidgets('Verified chat uses native Teyza callback, not WhatsApp fallback',(t)async{
    var invoked=0;
    await t.pumpWidget(MaterialApp(home:Scaffold(body:PublicDiscoveryCard(name:'Fixture store',description:'Retail',location:'Durban',
      verified:true,details:const PublicCardDetails(whatsapp:'+27311234567'),onOpen:(){},onChat:(){invoked++;}))));
    await t.tap(find.byTooltip('Chat'));await t.pumpAndSettle();
    expect(invoked,1);expect(find.byTooltip('Chat on WhatsApp'),findsNothing);
    await t.tap(find.byTooltip('Call'));await t.pumpAndSettle();
    expect(find.text('This business has not published a verified contact number yet.'),findsOneWidget);
  });
  testWidgets('Independent profile shows overview and owner update without online commerce',(t)async{
    t.view.physicalSize=const Size(440,1100);t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
    var updates=0;
    final info=DirectoryProfileInfo.describe(name:'Fixture store',area:'Durban',categoryLabel:'Groceries',group:'spaza');
    await t.pumpWidget(MaterialApp(home:Scaffold(body:Builder(builder:(context)=>TextButton(
      onPressed:()=>showNearbyOffers(context,'Fixture store',()async=>NearbyOfferData(
        heading:'Products',description:'Groceries',online:'Online orders not available',delivery:'Unavailable',collection:'Unavailable',
        payment:'Not listed',empty:'No products',directoryInfo:info,onUpdateBusiness:(){updates++;}),premium:true),
      child:const Text('Open fixture'))))));
    await t.tap(find.text('Open fixture'));await t.pumpAndSettle();
    expect(find.text('Independent business listing'),findsOneWidget);
    expect(find.text('About this business'),findsOneWidget);
    expect(find.text('Typical category offerings'),findsOneWidget);
    expect(find.text('Shop now'),findsNothing);
    final update=find.byKey(const ValueKey('directory-update-business'));
    await t.scrollUntilVisible(update,120,scrollable:find.descendant(of:find.byKey(const ValueKey('nearby-offer-sheet')),matching:find.byType(Scrollable)).first);
    // A built descendant can still be below the viewport. Scroll the actual
    // button into the visible area, then require a real hit-testable target.
    await t.ensureVisible(update);await t.pumpAndSettle();
    expect(update.hitTestable(),findsOneWidget);
    await t.tap(update.hitTestable());await t.pumpAndSettle();
    expect(updates,1);
    expect(t.takeException(),isNull);
  });
}
