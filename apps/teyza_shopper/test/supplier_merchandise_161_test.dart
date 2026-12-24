import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
String hash(String c)=>List.filled(64,c).join();
Map<String,dynamic> merchandise(DateTime now,{bool candidate=false}){
 final until=now.add(const Duration(minutes:10)).toIso8601String();
 final preview={'id':hash('a'),'title':'Fixture bag','category':'Bags','imageUrl':'https://teyza.co.za/supplier-catalogue-images/HASH.jpg'.replaceFirst('HASH',hash('b')),'source':'approved_supplier_preview','published':true,'orderable':false,'validUntil':until};
 final item={...preview,'parentGroup':hash('c'),'source':'supplier_merchandise_preview','checkoutCandidate':candidate,'currency':'ZAR','priceCents':24900,'quantity':1,'priceScope':'item_only_delivery_live'};
 return {'schema':1,'scope':'public_supplier_catalogue','generatedAt':now.toIso8601String(),'publicationAllowed':false,'orderable':false,'entries':[],
  'previewPublicationAllowed':true,'previews':[preview],'merchandisePublicationAllowed':true,'merchandiseOffers':[item]};
}
void main(){
 test('item price never includes a cached shipping calculation',(){
  final now=DateTime.now().toUtc(),j=merchandise(now),item=parseSupplierFeed(j,now:now).single;
  expect(item.merchandiseOnly,true);expect(item.indicative,true);expect(item.priceLabel,'From R249.00');
  expect(item.deliveryLabel,'Delivery calculated live');expect(item.quoteFor('4001'),false);
  final raw=(j['merchandiseOffers'] as List).single as Map;
  for(final bad in [{'orderable':true},{'freightCents':15000},{'priceScope':'delivered'},{'checkoutCandidate':'true'}]){
   expect(()=>parseSupplierFeed({...j,'merchandiseOffers':[{...raw,...bad}]},now:now),throwsFormatException);
  }
  expect(()=>parseSupplierFeed({...j,'indicativeOffers':[]},now:now),throwsFormatException);
  expect(()=>parseSupplierFeed({...j,'previews':[]},now:now),throwsFormatException);
 });
 test('approved candidate still requires authenticated live checkout readiness',()async{
  final now=DateTime.now().toUtc(),item=parseSupplierFeed(merchandise(now,candidate:true),now:now).single;
  expect(item.indicative,false);expect(item.merchandiseOnly,true);expect(item.quoteFor('4001'),false);
  final store=SupplierStore(loader:()async=>[item]);await store.refresh();expect(store.checkoutAvailable,false);store.dispose();
 });
}
