import 'dart:convert';
import 'package:teyza_shopper/supplier_storefront.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'dart:async';
import 'package:teyza_shopper/international_shop.dart';
import 'package:teyza_shopper/markets.dart';

class MemoryHTTP extends http.BaseClient {
 final http.Response Function(http.BaseRequest) respond;
 MemoryHTTP(this.respond);
 @override Future<http.StreamedResponse> send(http.BaseRequest request)async {
  final r=respond(request);
  return http.StreamedResponse(Stream.value(r.bodyBytes),r.statusCode,request:request,contentLength:r.bodyBytes.length);
 }
}

void main(){
 for(final mode in ['open','paused','offline']){
  testWidgets('Botswana • $mode • no checkout and no unconfirmed opt in',(tester)async{
   final calls=<String>[];
   selectedMarket.value='BW';
   final now=DateTime.now().toUtc();
   final expiry=now.add(const Duration(minutes:20)).toIso8601String();
   MemoryHTTP transport()=>MemoryHTTP((req){
    final path=req.url.path;
    calls.add(path);
    if(path.endsWith('/country')){
     if(mode=='offline')return http.Response('',503);
     return http.Response(jsonEncode({'ok':true,'waitlist':true,'browse':mode=='open','currency':'BWP','rate':0.8,'date':now.toIso8601String().substring(0,10)}),200);
    }
    if(path.endsWith('/join')){
     expect(jsonDecode((req as http.Request).body)['country'],'BW');
     return http.Response('{"ok":true}',200);
    }
    if(path.contains('gadgetgyz-catalogue'))return http.Response(jsonEncode({
     'schema':1,'scope':'gadgetgyz_domestic_browse','checkoutEnabled':false,'orderable':false,'currency':'ZAR',
     'generatedAt':now.toIso8601String(),'validUntil':expiry,'entries':[{
      'id':'a'*64,'title':'WINX Power Bank','category':'Electronics and computers / Power banks',
      'imageUrl':'https://gadgetgyz.com/wp-content/uploads/test.jpg','priceCents':20000,
      'currency':'ZAR','published':true,'orderable':false,'source':'gadgetgyz_domestic_browse',
      'priceScope':'item_only_delivery_unconfirmed','validUntil':expiry
     }]
    }),200);
    return http.Response('{}',200);
   });
   await tester.runAsync(()async{
    final rows=await http.runWithClient(fetchSupplierFeed,transport).timeout(const Duration(seconds:4));
    expect(rows.single.title,'WINX Power Bank');
   });
   await http.runWithClient(()async{
    await tester.pumpWidget(const MaterialApp(home:InternationalShop('BW')));
    for(var i=0;i<10;i++){await tester.runAsync(()=>Future<void>.delayed(const Duration(milliseconds:15)));await tester.pump(const Duration(milliseconds:30));}
    debugPrint("Calls $calls rendered "+tester.widgetList<Text>(find.byType(Text)).map((e)=>e.data).join(" "));
    expect(find.text('Botswana'),findsOneWidget);
    expect(find.text('Add to basket'),findsNothing);
    expect(find.text('Checkout'),findsNothing);
    expect(find.text('WINX Power Bank'),mode=='open'?findsOneWidget:findsNothing);
    if(mode=='open'){
     expect(find.text('≈ BWP 160.00'),findsOneWidget);
     await tester.tap(find.text('Join the waiting list'));await tester.pumpAndSettle();
     expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton,'Join waiting list')).onPressed,isNull);
     await tester.enterText(find.byType(TextField).last,'pilot@example.org');
     await tester.tap(find.text('Email me when Teyza launches here.'));await tester.pumpAndSettle();
     await tester.tap(find.text('Join waiting list'));await tester.pumpAndSettle();
     expect(find.text('You’re on the waiting list.'),findsOneWidget);
    }
    if(mode=='offline')expect(find.text('Market unavailable • Retry'),findsOneWidget);
    expect(calls.any((v)=>v.contains('checkout')),isFalse);
    expect(calls.where((v)=>v.endsWith('/join')).length,mode=='open'?1:0);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds:20));
    selectedMarket.value='ZA';
   },transport);
  });
 }
}
