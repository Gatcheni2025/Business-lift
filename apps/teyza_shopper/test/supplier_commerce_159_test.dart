import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/supplier_storefront.dart';

import 'premium_marketplace_151_test.dart' show envelope,id;

String date(DateTime d)=>d.toUtc().toIso8601String().substring(0,10);
void main(){
 test('delivery labels preserve postcode and use only explicit valid dates',(){
  final now=DateTime.utc(2026,12,23,12);
  final item=parseSupplierFeed(envelope(now),now:now).single;
  expect(item.deliveryLabel,'Est. 7-13 days · 4001');
  final dates={'estimatedArrivalFrom':'2026-12-31','estimatedArrivalTo':'2027-01-08'};
  final dated=parseSupplierFeed(envelope(now,overrides:dates),now:now).single;
  expect(dated.deliveryLabel,'Est. 31 Dec–8 Jan · 4001');
  for(final bad in <Map<String,dynamic>>[
   {'estimatedArrivalFrom':'2026-12-31'},
   {...dates,'estimatedArrivalTo':'2027-02-30'},
   {...dates,'estimatedArrivalTo':'2026-12-30'},
   {...dates,'estimatedArrivalTo':'2027-02-01'},
   {...dates,'estimatedArrivalFrom':'2026-12-22'},
  ]){
   expect(()=>parseSupplierFeed(envelope(now,overrides:bad),now:now),throwsFormatException);
  }
 });
 testWidgets('priced offers show scoped delivery on Home and Shop with no order action',(t)async{
  t.view.physicalSize=const Size(390,820);
  t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  final now=DateTime.now().toUtc(),data=envelope(now,overrides:{
   'estimatedArrivalFrom':date(now.add(const Duration(days:8))),
   'estimatedArrivalTo':date(now.add(const Duration(days:16))),
  });
  final item=parseSupplierFeed(data,now:now).single;
  final store=SupplierStore(loader:()async=>[item]);
  await store.refresh();
  await t.pumpWidget(MaterialApp(home:Scaffold(body:Center(child:SizedBox(height:104,child:SupplierShelf(store:store,onShop:(){}))))));
  await t.pumpAndSettle();
  expect(find.byKey(ValueKey('home-supplier-$id')),findsOneWidget);
  expect(find.text(item.deliveryLabel),findsOneWidget);
  expect(t.takeException(),isNull);
  await t.pumpWidget(MaterialApp(home:Scaffold(body:SupplierShopPage(store:store,location:'Durban',onLocation:(){},onBag:(){},onNearby:(){}))));
  await t.pumpAndSettle();
  await t.drag(find.byType(CustomScrollView), const Offset(0, -520));
  await t.pumpAndSettle();
  expect(find.byKey(ValueKey('supplier-product-$id')),findsOneWidget);
  expect(find.text(item.deliveryLabel),findsOneWidget);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());store.dispose();
 });
}
