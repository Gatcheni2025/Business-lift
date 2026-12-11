import 'dart:ui' as ui;
import 'package:flutter/services.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/sample_storefront.dart';
import 'package:teyza_shopper/public_discovery_card.dart';
void main(){
 testWidgets('All bundled example photos decode and both storefronts are isolated',(t)async{
  await t.runAsync(()async{
   final atlas=await rootBundle.load('assets/images/sample-photos.webp');
   final codec=await ui.instantiateImageCodec(atlas.buffer.asUint8List(atlas.offsetInBytes,atlas.lengthInBytes));
   final frame=await codec.getNextFrame();expect(frame.image.width,288);expect(frame.image.height,108);frame.image.dispose();codec.dispose();
   for(final p in sampleStorefront.products){
    final data=await rootBundle.load('assets/images/essentials/'+p.asset);
    final c=await ui.instantiateImageCodec(data.buffer.asUint8List(data.offsetInBytes,data.lengthInBytes));
    final f=await c.getNextFrame();expect(f.image.width,greaterThan(0));f.image.dispose();c.dispose();
   }
  });
  expect(sampleStorefront.isDemoShowcase&&sampleLaundry.isDemoShowcase,isTrue);
 });
 testWidgets('Compact rows are content-sized with no Spacer and fit standard phone',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(MaterialApp(home:Scaffold(body:ListView(children:[
    PublicDiscoveryCard(key:const ValueKey('first'),name:'Fixture shop',description:'Groceries',location:'0.5 km',verified:true,compact:true,onOpen:(){}),
    PublicDiscoveryCard(key:const ValueKey('second'),name:'Fixture laundry',description:'Laundry',location:'0.8 km',compact:true,onOpen:(){},onClaim:(){}),
  ]))));
  expect(t.getSize(find.byKey(const ValueKey('first'))).height,lessThan(190));
  expect(t.getSize(find.byKey(const ValueKey('second'))).height,lessThan(230));
  expect(find.text('Claim 12 months free →'),findsOneWidget);
  expect(t.takeException(),isNull);
 });
 testWidgets('Direct sample entry opens a storefront without a real directory record',(t)async{
  t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(MaterialApp(home:Scaffold(body:SampleShowcaseLink(onRegister:(){}))));
  await t.tap(find.byKey(const ValueKey('home-sample-storefront')));await t.pumpAndSettle();
  expect(find.byType(SampleStorefrontPage),findsOneWidget);
  expect(find.text('Sample only · No real orders or charges'),findsOneWidget);
  await t.tap(find.text('Laundry example'));await t.pumpAndSettle();
  expect(find.text('Fresh & Clean Laundry'),findsOneWidget);
  expect(find.text('Example services'),findsOneWidget);
  expect(t.takeException(),isNull);
 });
}
