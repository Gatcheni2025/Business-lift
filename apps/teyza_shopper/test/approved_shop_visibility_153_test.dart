import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_preview.dart';
import 'package:teyza_shopper/nearby_marketplace.dart';
import 'package:teyza_shopper/shopper_discovery.dart';
import 'package:teyza_shopper/supplier_storefront.dart';

const point=LatLng(-29.85,31.02);
const id='12345678-1234-4234-8234-123456789abc';
Map<String,dynamic> row(Map<String,dynamic> fields)=> {
  'id':id,'name':'Example approved hardware business','teyzaVerified':true,
  'shopCategory':'variety','businessType':'hardware','latitude':-29.84,
  'longitude':31.02,'mapPublicationPending':false,...fields,
};

void main(){
  test('Business visibility never depends on selling activation; pending, dummy and unverified rows stay excluded',()async{
    Future<List<OnlineShop>> load(Map<String,dynamic> fields)async{
      final c=MockClient((r)async {
        expect(r.url.path,'/api/registration/v1/approved-listings');
        return http.Response(jsonEncode({'schema':1,'provider':'teyza_verified','entries':[row(fields)]}),200);
      });
      try{return await fetchApprovedListings(c,point.latitude,point.longitude,3,'variety');}
      finally{c.close();}
    }
    for(final fields in <Map<String,dynamic>>[{}, {'sellingEnabled':false},{'sellingEnabled':true}]){
      final item=(await load(fields)).single;
      expect(item.id,id);expect(item.verifiedListing,true);
    }
    for(final fields in <Map<String,dynamic>>[
      {'teyzaVerified':false},{'mapPublicationPending':true},{'isTest':true},
      {'name':'TeyzaTest4'},{'latitude':null},{'shopCategory':'spaza'},
    ]){
      expect(await load(fields),isEmpty);
    }
  });
  testWidgets('Approved mapped business appears before slow public directory and survives its completion', (t)async{
    t.view.physicalSize=const Size(390,820);
    t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    final ordinary=Completer<List<OnlineShop>>();
    final store=SupplierStore(loader:()async=>[]);
    const approved=OnlineShop(id,'Approved hardware business','Durban','Public business address',
      'https://teyza.co.za','teyza_verified','',-29.84,31.02,
      shopCategory:'variety',verifiedListing:true,categorizationVerified:true,businessType:'hardware');
    const outside=OnlineShop('distant','Outside radius','Durban','',
      'https://teyza.co.za','teyza_verified','',-29.75,31.02,
      shopCategory:'variety',verifiedListing:true,categorizationVerified:true);
    await t.pumpWidget(MaterialApp(home:Scaffold(body:TeyzaNearbyMarketplace(
      origin:point,locationLabel:'Durban',premiumDiscovery:true,initiallyNearby:true,
      supplierStore:store,shopBuilder:()=>const SizedBox.shrink(),
      requestSpacing:Duration.zero,onChooseLocation:(){},
      loadDirectory:(_,__,___)=>ordinary.future,
      loadApprovedDirectory:(_,kind,___)async=>kind=='variety'?[approved,outside]:[],
      compose:(rows)=>composeDirectoryPreview(rows,show:(_,__,___,____){},directions:(_,__){}),
    ))));
    await t.pump();await t.pump(const Duration(milliseconds:500));
    expect(find.byKey(const ValueKey('marketplace-compact-directory-$id')),findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-marker-directory-$id')),findsOneWidget);
    expect(find.text('Outside radius'),findsNothing);
    ordinary.complete([]);
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('marketplace-compact-directory-$id')),findsOneWidget);
    expect(find.byKey(const ValueKey('nearby-marker-directory-$id')),findsOneWidget);
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());store.dispose();
  });
}
