import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_discovery.dart';
import 'package:teyza_shopper/directory_preview.dart';
void main(){
 test('Verified feed replaces claimed directory row but never enables commerce',()async{
  final place='ovt_'+List.filled(64,'a').join();
  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  final client=MockClient((r)async{
   if(r.url.host=='teyza.co.za')return http.Response(jsonEncode({'schema':1,'provider':'teyza_verified','entries':[{'id':id,'name':'Approved shop','businessType':'spaza_shop','shopCategory':'spaza','latitude':-29.85,'longitude':31.02,'area':'Durban','address':'Test premises','directoryPlaceId':place,'teyzaVerified':true,'sellingEnabled':false}]}),200);
   return http.Response(jsonEncode({'ok':true,'provider':'overture_maps','entries':[{'id':place,'name':'Old Spaza','origin':'overture_maps','latitude':-29.85,'longitude':31.02,'shopCategory':'spaza','teyzaVerified':true}]}),200);
  });
  final rows=await findOnlineShops(latitude:-29.85,longitude:31.02,category:'spaza',radiusKm:3,client:client,includeApproved:true);
  expect(rows.length,1);expect(rows.single.id,id);expect(rows.single.verifiedListing,isTrue);
  final composed=composeDirectoryPreview(rows,show:(_,__,___,____){},directions:(_,__){});
  expect(composed.single.verified,isTrue);expect(composed.single.onShop,isNull);expect(composed.single.onChat,isNull);
  expect(OnlineShop.fromJson({'id':'fake','name':'Fake','origin':'teyza_verified','teyzaVerified':true}).verifiedListing,isFalse);
 });

 test('Verified Teyza businesses remain visible when the independent directory is unavailable',()async{
  final client=MockClient((r)async{
    if(r.url.host!='teyza.co.za')return http.Response('{}',503);
    return http.Response(jsonEncode({'schema':1,'provider':'teyza_verified','entries':[{'id':'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','name':'Approved shop','businessType':'spaza_shop','shopCategory':'spaza','latitude':-29.85,'longitude':31.02,'area':'Durban','address':'Test premises','directoryPlaceId':null,'teyzaVerified':true,'sellingEnabled':false}]}),200);
  });
  addTearDown(client.close);
  final rows=await findOnlineShops(latitude:-29.85,longitude:31.02,category:'spaza',radiusKm:3,client:client,includeApproved:true,query:'Approved');
  expect(rows.single.name,'Approved shop');expect(rows.single.verifiedListing,isTrue);
  expect(await findOnlineShops(latitude:-29.85,longitude:31.02,category:'spaza',radiusKm:3,client:client,includeApproved:true,query:'Not a match'),isEmpty);
 });
}
