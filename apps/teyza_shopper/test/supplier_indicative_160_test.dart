import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/supplier_storefront.dart';

String key(String c)=>List.filled(64,c).join();
Map<String,dynamic> feed(DateTime now){
 final group=key('e'),until=now.add(const Duration(minutes:10)).toIso8601String();
 final previews=[for(final c in ['a','b']){'id':key(c),'title':'Bag ${c=='a'?'Black':'Brown'}','category':'Bags','imageUrl':'https://teyza.co.za/supplier-catalogue-images/${key(c)}.jpg','source':'approved_supplier_preview','published':true,'orderable':false,'validUntil':until}];
 return {'schema':1,'scope':'public_supplier_catalogue','generatedAt':now.toIso8601String(),'publicationAllowed':false,'orderable':false,'entries':[],
  'previewPublicationAllowed':true,'previews':previews,'indicativePublicationAllowed':true,
  'indicativeOffers':[for(final p in previews){...p,'parentGroup':group,'source':'indicative_supplier','currency':'ZAR','priceCents':23622,'freightCents':25596,'totalBeforeImportCents':49218,'quantity':1,'postalCode':'4001','transitDays':'7-13','importPending':true,'priceScope':'excludes_import_costs'}]};
}
void main(){
 test('indicative estimates replace approved matching previews and group variants (no checkout)',(){
  final now=DateTime.now().toUtc(),data=feed(now),rows=parseSupplierFeed(data,now:now);
  expect(rows.length,2);expect(supplierProductCards(rows).length,1);
  expect(rows.first.totalCents,49218);expect(rows.first.priceLabel,'Est. R492.18');expect(rows.first.indicative,true);expect(rows.first.deliveryLabel,'Before import costs');expect(rows.first.quoteFor('4001'),false);
  final raw=(data['indicativeOffers'] as List).first as Map;
  for(final invalid in [{'orderable':true},{'importPending':false},{'totalBeforeImportCents':1},{'parentGroup':'invalid'}]){
   expect(()=>parseSupplierFeed({...data,'indicativeOffers':[{...raw,...invalid}]},now:now),throwsFormatException);
  }
  expect(()=>parseSupplierFeed({...data,'previews':[]},now:now),throwsFormatException);
 });
 testWidgets('estimate detail displays amount, unknown import costs and no payment button',(t)async{
  t.view.physicalSize=const Size(390,820);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  final items=parseSupplierFeed(feed(DateTime.now().toUtc())),store=SupplierStore(loader:()async=>items);
  await store.refresh();
  await t.pumpWidget(MaterialApp(home:SupplierDetailPage(store:store,item:items.first)));
  await t.pumpAndSettle();
  await t.scrollUntilVisible(find.text('Indicative price only'),100);
  expect(find.text('Estimated total before import costs: R492.18'),findsOneWidget);
  expect(find.text('Not a final checkout quote. No payment is available for this estimate.'),findsOneWidget);
  expect(find.byKey(const ValueKey('supplier-buy-160')),findsNothing);
  expect(find.byKey(const ValueKey('supplier-check-delivery')),findsNothing);
  expect(t.takeException(),isNull);
  await t.pumpWidget(const SizedBox.shrink());store.dispose();
 });
}
