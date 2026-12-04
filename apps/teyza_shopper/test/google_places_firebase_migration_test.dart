import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:teyza_shopper/shopper_discovery.dart';

void main(){
  test('Google search and photo endpoints use Firebase Cloud Function with Google-managed HTTPS',(){
    final search=teyzaPlacesUrl('shopper-discover.php',{'category':'spaza'});
    expect(search.scheme,'https');
    expect(search.host,'us-central1-business-lift-3c19c.cloudfunctions.net');
    expect(search.path,'/teyzaPlaces/shopper-discover.php');
    expect(teyzaGooglePhotoUrl('places/test12345/photos/samplephoto123')
      .path,'/teyzaPlaces/shopper-place-photo.php');
  });
  test('Live Places response retains Google photo reference and attributions',() async {
    final client=MockClient((req) async {
      expect(req.url.host,'us-central1-business-lift-3c19c.cloudfunctions.net');
      return http.Response(jsonEncode({'ok':true,'provider':'google_places','entries':[{
        'id':'google-ChIJ0123456789','name':'Real Spaza',
        'origin':'google_places','latitude':-29.74,'longitude':30.99,
        'photoRef':'places/ChIJ0123456789/photos/Photo_123456789',
        'photoAttributions':[{'name':'Shop photographer','url':'https://example.org/credit'}]
      }]}),200);
    });
    final shops=await findOnlineShops(
      latitude:-29.74,longitude:30.99,client:client);
    expect(shops.length,1);
    expect(shops.single.origin,'google_places');
    expect(shops.single.photoRef,contains('/photos/'));
    expect(shops.single.photoAttributions.single['name'],'Shop photographer');
  });
  test('R3.4 Cloud Function photo URL and contributor credit survive parsing',(){
    final shop=OnlineShop.fromJson({
      'id':'google-ChIJ9876','name':'China Mall','origin':'google_places',
      'shopCategory':'variety',
      'photoUrl':'https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/shopper-place-photo.php?name=places%2FChIJ9876%2Fphotos%2FATabc',
      'photoAttributions':[{'name':'Store photo owner','url':''}]
    });
    expect(shop.hasPhoto,isTrue);
    expect(shop.displayPhotoUrl,contains('shopper-place-photo.php'));
    expect(shop.photoAttributions.single['name'],'Store photo owner');
    expect(teyzaMatchesShopCategory(shop,'variety'),isTrue);
  });
  test('A fake photo host is rejected and old Google reference is supported',(){
    final external=OnlineShop.fromJson({
      'id':'google-1','name':'Spaza Shop','photoUrl':'https://untrusted.example/photo'
    });
    expect(external.displayPhotoUrl,isNull);
    final legacy=OnlineShop.fromJson({
      'id':'google-2','name':'Real Spaza','photoRef':'places/ChIJabc/photos/ATabc'
    });
    expect(legacy.displayPhotoUrl,contains('ref='));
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
  test('Store types, wider radius and best duplicate photo remain available',() async {
    final client=MockClient((request) async {
      expect(request.url.queryParameters['radius'],'40000');
      return http.Response(jsonEncode({'ok':true,'entries':[
        {'id':'google-generic','name':'Village Corner Spaza','origin':'google_places',
          'primaryType':'convenience_store','latitude':-29.74,'longitude':30.99},
        {'id':'google-generic','name':'Village Corner Spaza','origin':'google_places',
          'primaryType':'convenience_store','latitude':-29.74,'longitude':30.99,
          'photoRef':'places/ChIJ1234/photos/Photo_1234'},
        {'id':'google-superette','name':'Penzance Superette','origin':'google_places'}
      ]}),200);
    });
    final shops=await findOnlineShops(latitude:-29.74,longitude:30.99,radiusKm:40,client:client);
    expect(shops,hasLength(2));expect(shops.first.hasPhoto,isTrue);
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
      expect(req.url.host,'us-central1-business-lift-3c19c.cloudfunctions.net');
      return http.Response('Missing endpoint',404);
    });
    await expectLater(findOnlineShops(latitude:-29.80,longitude:30.97,client:client),throwsStateError);
    expect(requests,1);
  });
  test('Overture entries preserve source and public contact without inventing photos or verification',() async {
    final client=MockClient((req) async => http.Response(jsonEncode({'ok':true,'provider':'overture_maps','entries':[{'id':'ovt_fixture','placeId':'ovt_fixture','name':'Test Spaza','origin':'overture_maps','shopCategory':'spaza','primaryType':'convenience_store','phone':'+27820000001','latitude':-29.80,'longitude':30.97,'attributions':[{'name':'Overture Maps Foundation and contributors','url':'https://docs.overturemaps.org/attribution/'}]}]}),200));
    final shops=await findOnlineShops(latitude:-29.80,longitude:30.97,client:client);
    expect(shops.single.origin,'overture_maps');expect(shops.single.phone,'+27820000001');expect(shops.single.hasPhoto,isFalse);expect(shops.single.rating,isNull);
    expect(shops.single.providerAttributions.single['name'],contains('Overture'));
  });

}
