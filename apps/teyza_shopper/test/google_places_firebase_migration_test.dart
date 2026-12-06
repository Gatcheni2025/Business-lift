import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_discovery.dart';

void main(){
  test('Directory search uses the dedicated Teyza VPS route',(){
    final search=teyzaPlacesUrl('directory-search',{'category':'spaza'});
    expect(search.scheme,'https');
    expect(search.host,'api.teyza.co.za');
    expect(search.path,'/v1/directory-search');
    expect(() => teyzaPlacesUrl('shopper-place-photo.php'), throwsFormatException);
  });
  test('A legacy Google response cannot supply current discovery results',() async {
    final client=MockClient((req) async {
      expect(req.url.path,'/v1/directory-search');
      return http.Response(jsonEncode({'ok':true,'provider':'google_places','entries':[]}),200);
    });
    await expectLater(findOnlineShops(latitude:-29.74,longitude:30.99,client:client),throwsFormatException);
  });
  test('Legacy photo metadata retains credit without generating a photo request',(){
    final shop=OnlineShop.fromJson({
      'id':'google-ChIJ9876','name':'China Mall','origin':'google_places',
      'shopCategory':'variety',
      'photoUrl':'https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/shopper-place-photo.php?name=places%2FChIJ9876%2Fphotos%2FATabc',
      'photoAttributions':[{'name':'Store photo owner','url':''}]
    });
    expect(shop.hasPhoto,isFalse);
    expect(shop.displayPhotoUrl,isNull);
    expect(shop.photoAttributions.single['name'],'Store photo owner');
    expect(teyzaMatchesShopCategory(shop,'variety'),isTrue);
  });
  test('External photo hosts and old Google photo references cannot trigger downloads',(){
    final external=OnlineShop.fromJson({
      'id':'google-1','name':'Spaza Shop','photoUrl':'https://untrusted.example/photo'
    });
    expect(external.displayPhotoUrl,isNull);
    final legacy=OnlineShop.fromJson({
      'id':'google-2','name':'Real Spaza','photoRef':'places/ChIJabc/photos/ATabc'
    });
    expect(legacy.displayPhotoUrl,isNull);
  });
  test('Generic Google grocery names are excluded from spaza-only search even when categorized',(){
    final shop=OnlineShop.fromJson({
      'id':'google-ChIJx01','name':'Village Corner 7',
      'shopCategory':'spaza','categorizationVerified':true,
      'origin':'google_places'
    });
    expect(teyzaMatchesShopCategory(shop,'spaza'),isFalse);
    expect(shop.photoRef,isNull);
  });
  test('Spaza and variety search do not mix unrelated businesses',(){
    OnlineShop example(String name)=>OnlineShop.fromJson({
      'id':'google-'+name,'name':name,'origin':'google_places',
      'shopCategory':RegExp(r'china|salon|mall|tyres').hasMatch(name.toLowerCase())?'variety':'spaza'
    });
    expect(teyzaMatchesShopCategory(example('China Mall'),'variety'),isTrue);
    expect(teyzaMatchesShopCategory(example('Qolo Tuckshop'),'variety'),isFalse);
    expect(teyzaMatchesShopCategory(example('Las G Tyres'),'variety'),isFalse);
    expect(teyzaMatchesShopCategory(example('Phoenix Group of Companies'),'spaza'),isFalse);
    expect(teyzaMatchesShopCategory(example('Shalom Spaza'),'spaza'),isTrue);
  });
  test('Directory search retains the requested radius and deduplicates listings',() async {
    final client=MockClient((request) async {
      expect(request.url.queryParameters['radius'],'40000');
      return http.Response(jsonEncode({'ok':true,'provider':'overture_maps','entries':[
        {'id':'google-generic','name':'Village Corner Spaza','origin':'overture_maps',
          'primaryType':'convenience_store','latitude':-29.74,'longitude':30.99},
        {'id':'google-generic','name':'Village Corner Spaza','origin':'overture_maps',
          'primaryType':'convenience_store','latitude':-29.74,'longitude':30.99,
          'shopCategory':'spaza'},
        {'id':'google-superette','name':'Penzance Superette','origin':'overture_maps'}
      ]}),200);
    });
    final shops=await findOnlineShops(latitude:-29.74,longitude:30.99,radiusKm:40,client:client);
    expect(shops,hasLength(2));expect(shops.first.hasPhoto,isFalse);
  });
  test('Verified category does not leak into another category',(){
    final shop=OnlineShop.fromJson({'id':'g','name':'Supermarket','origin':'google_places',
      'categorizationVerified':true,'shopCategory':'variety'});
    expect(teyzaMatchesShopCategory(shop,'spaza'),isFalse);
  });
  test('Independent directory failures do not invoke a paid or public Overpass fallback',() async {
    var requests=0;
    final client=MockClient((req) async {
      requests++;
      expect(req.url.host,'api.teyza.co.za');
      return http.Response('Missing endpoint',404);
    });
    await expectLater(findOnlineShops(latitude:-29.80,longitude:30.97,client:client),throwsStateError);
    expect(requests,1);
  });
  test('Overture entries preserve source but suppress unverified contacts and photos',() async {
    final client=MockClient((req) async => http.Response(jsonEncode({'ok':true,'provider':'overture_maps','entries':[{'id':'ovt_fixture','placeId':'ovt_fixture','name':'Test Spaza','origin':'overture_maps','shopCategory':'spaza','primaryType':'convenience_store','phone':'+27820000001','latitude':-29.80,'longitude':30.97,'attributions':[{'name':'Overture Maps Foundation and contributors','url':'https://docs.overturemaps.org/attribution/'}]}]}),200));
    final shops=await findOnlineShops(latitude:-29.80,longitude:30.97,client:client);
    expect(shops.single.origin,'overture_maps');expect(shops.single.phone,isEmpty);expect(shops.single.hasPhoto,isFalse);expect(shops.single.rating,isNull);
    expect(shops.single.providerAttributions.single['name'],contains('Overture'));
  });

  test('Private contact route and paid-provider fallback are unavailable',() async {
    var requests=0;
    final client=MockClient((_) async {requests++;return http.Response('Unexpected',500);});
    expect(await teyzaBusinessContact('ovt_'+List.filled(64,'a').join(),client:client),isEmpty);
    expect(requests,0);
    expect(()=>teyzaPlacesUrl('directory-contact'),throwsFormatException);
  });
  test('Bank, telecom and freight listings cannot masquerade as spaza shops',(){
    for(final name in ['TymeBank Kiosk','Telkom Kiosk','Image Freight and Logistics','Liebherr Africa']) {
      final s=OnlineShop.fromJson({'id':'fixture','name':name,'origin':'overture_maps','shopCategory':'spaza','primaryType':'convenience_store'});
      expect(teyzaMatchesShopCategory(s,'spaza'),isFalse);
    }
  });
}
