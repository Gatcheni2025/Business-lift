import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/product_sourcing.dart';
import 'package:teyza_shopper/local_benefits_api.dart';
import 'package:teyza_shopper/supply_matching.dart';
import 'package:teyza_shopper/shopper_auth.dart';
class Owner extends ShopperSession{
 Owner(){isReady=true;userId='owner';idToken='fixture';anonymousShopper=false;}
 void swap(){userId='other';notifyListeners();}
}
void main(){
 test('Rank matching prices before distance, show delivered-price caveat',(){
  final p=nearbySuppliers(owner:'owner',shops:[
   {'id':'a','wholesale':true,'km':1},
   {'id':'b','wholesale':true,'km':10},
  ],products:[
   {'shop':'a','name':'Milk 2L','price':2200,'available':true},
   {'shop':'b','name':'Milk 2000 ml','price':1800,'available':true},
  ],query:'Milk 2L',km:20,targetCents:2000);
  expect(p.map((v)=>v.shop['id']),['b','a']);
  expect(supplyPriceLabel(2000,1800),contains('R2.00 per unit before delivery'));
 });
 testWidgets('Select saved private product before search and clear prices when account changes',(t)async{
  final s=Owner();addTearDown(s.dispose);
  const product={'id':'11111111-0000-0000-0000-000000000001','name':'Brown bread 700 g','category':'Grocery','priceCents':2000,'costCents':1400};
  LocalRow? selected;
  await t.pumpWidget(MaterialApp(home:ProductSourcingPage(session:s,owner:'shop',
   findSuppliers:(p)=>selected=p,supply:(){},
   request:(a,d)async{
    expect(d['owner'],'shop');
    if(a=='sourcing_products')return {'shop':'shop','products':[product]};
    if(a=='seller')return {'info':{'id':'shop'},'stock':[]};
    throw StateError('Unexpected operation');
   })));
  await t.pumpAndSettle();
  expect(find.textContaining('Private cost'),findsOneWidget);
  await t.tap(find.text('Find suppliers'));await t.pumpAndSettle();
  expect(selected,product);
  s.swap();await t.pumpAndSettle();
  expect(find.textContaining('R14.00'),findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
 });
}
