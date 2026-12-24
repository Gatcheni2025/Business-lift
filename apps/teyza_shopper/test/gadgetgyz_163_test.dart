import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
const id='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
Map<String,dynamic> row(DateTime now,{String? idValue})=>{'id':idValue??id,'title':'Wireless keyboard','category':'Electronics and computers / Gaming keyboards','imageUrl':'https://gadgetgyz.com/wp-content/uploads/2026/01/keyboard.jpg','priceCents':17900,'currency':'ZAR','published':true,'orderable':false,'source':'gadgetgyz_domestic_browse','priceScope':'item_only_delivery_unconfirmed','validUntil':now.add(const Duration(minutes:30)).toIso8601String()};
Map<String,dynamic> envelope(DateTime now,List<Map<String,dynamic>> entries)=>{'schema':1,'scope':'gadgetgyz_domestic_browse','generatedAt':now.toIso8601String(),'validUntil':now.add(const Duration(minutes:30)).toIso8601String(),'checkoutEnabled':false,'orderable':false,'currency':'ZAR','entries':entries};
void main(){
 test('Domestic results display real rand products, no import estimate or supplier checkout',(){
  final now=DateTime.now().toUtc();
  final p=parseGadgetGyzFeed(envelope(now,[row(now)]),now:now).single;
  expect(p.domestic,isTrue);expect(p.indicative,isTrue);expect(p.merchandiseOnly,isTrue);expect(p.priceLabel,'R179.00');
  expect(p.deliveryLabel,contains('South African stock'));expect(p.quoteFor('4001'),isFalse);expect(shopGroup(p),'Tech');
  final bad=row(now)..['orderable']=true;
  expect(()=>parseGadgetGyzFeed(envelope(now,[bad]),now:now),throwsFormatException);
  final leak=row(now)..['sku']='private';
  expect(()=>parseGadgetGyzFeed(envelope(now,[leak]),now:now),throwsFormatException);
  final image=row(now)..['imageUrl']='https://evil.example/a.jpg';
  expect(()=>parseGadgetGyzFeed(envelope(now,[image]),now:now),throwsFormatException);
  expect(()=>parseGadgetGyzFeed(envelope(now,[row(now)]),now:now.add(const Duration(minutes:31))),throwsFormatException);
 });
 test('full domestic catalogue handles 4,404 entries without the legacy 100-row ceiling; groceries excluded',(){
  final now=DateTime.now().toUtc();
  final entries=List.generate(4404,(i)=>row(now,idValue:i.toRadixString(16).padLeft(64,'0')));
  entries.add(row(now,idValue:List.filled(64,'f').join())..['category']='Groceries');
  expect(parseGadgetGyzFeed(envelope(now,entries),now:now).length,4404);
 });
 test('independent supplier feeds preserve healthy source when other unavailable; both failed is error',()async{
  final now=DateTime.now().toUtc(), domestic=parseGadgetGyzFeed(envelope(now,[row(now)]),now:now);
  Future<List<SupplierOffer>> fail()async=>throw StateError('Unavailable');
  expect(await combineSupplierFeeds(fail,()async=>domestic),domestic);
  expect(await combineSupplierFeeds(()async=>domestic,fail),domestic);
  await expectLater(combineSupplierFeeds(fail,fail),throwsStateError);
 });
}
