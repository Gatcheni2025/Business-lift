import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:teyza_shopper/local_commerce.dart';
import 'package:teyza_shopper/live_market_policy.dart';
import 'package:teyza_shopper/local_market_categories.dart';
import 'package:teyza_shopper/market_tiles.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/shopper_home.dart' show Shop, Product;

void main() {
  const point = LatLng(-29.85,31.02);
  const headphones = Product('headphones','Headphones','Electronics','',8900,3);
  const bread = Product('bread','Bread','Bakery','',1200,3);
  Shop seller(String name, String type) => Shop(
    'a',name,'Durban','','',true,false,const [headphones,bread],
    latitude:point.latitude,longitude:point.longitude,identityVerified:true,
    shopCategory:type,vpsCommerce:true,
  );
  test('Retail only, with no test businesses or groceries in basket', () {
    final shop = seller('Audio store','variety');
    final spaza = seller('Corner shop','spaza');
    final rows = localSaleableProducts([shop,spaza,seller('TeyzaTest4','variety'),
      seller('Meva Essentials','variety')],point,3);
    expect(rows.single.product,headphones);
    final basket = LocalCommerceBasket(ShopperSession());
    addTearDown(basket.dispose);
    expect(basket.add(shop,bread),isFalse);
    expect(basket.add(spaza,headphones),isFalse);
    expect(basket.add(shop,headphones),isTrue);
    expect(basket.reconcile([]),isTrue);
    expect(basket.count,0);
  });
  test('Nearby feed hides test slots but preserves real service appointments', () {
    final feed = shopperNearby({
      'shops': <Map<String,dynamic>>[
        {'id':'a','name':'Salon'}, {'id':'b','name':'TeyzaTest4'},
        {'id':'c','name':'M Store','shopCategory':'spaza'}],
      'slots': <Map<String,dynamic>>[{'shop':'a'},{'shop':'b'}],
      'products': <Map<String,dynamic>>[
        {'shop':'c','name':'Cap'}, {'shop':'a','name':'Drier'},
        {'shop':'a','name':'Eggs','category':'Dairy & Eggs'}],
    });
    expect(feed['shops'].last['selling'],isFalse);
    expect(feed['slots'].single['shop'],'a');
    expect(feed['products'].single['name'],'Drier');
    expect(hiddenMarketRow({'name':'Real name','isTest':true}),isTrue);
    expect(marketFixture('Contest Hardware'),isFalse);
  });
  test('All featured categories have a matching filter', () {
    final all = [...shoppingMarketCategories,...serviceMarketCategories];
    for(final g in MarketTiles.groups) {
      expect(all.where((item)=>item.label==g.$2),hasLength(1));
    }
    expect(shoppingMarketCategories.any((item)=>grocerySource(item.label)),isFalse);
  });
  testWidgets('Empty results have no previews and service links use the selected radius',(t)async{
    final session=ShopperSession();
    final basket=LocalCommerceBasket(session);
    addTearDown(basket.dispose);
    final opened=<String>[];
    await t.pumpWidget(MaterialApp(home:LocalCommercePage(
      point:point,radiusKm:3,area:'Durban',session:session,basket:basket,
      loader:()async=>[],onSignIn:()async=>false,
      openServices:(tab,km)=>opened.add('$tab $km'),
    )));
    await t.pumpAndSettle();
    expect(find.text('Groceries'),findsNothing);
    expect(find.byKey(const ValueKey('local-example-disclosure')),findsNothing);
    await t.tap(find.text('Services'));
    await t.pumpAndSettle();
    expect(find.text('Services near you'),findsOneWidget);
    expect(find.text('Fresh & Clean Laundry'),findsNothing);
    await t.tap(find.text('Bookings'));
    await t.tap(find.text('Request a quote'));
    expect(opened,['Bookings 3','Find it for me 3']);
    expect(t.takeException(),isNull);
  });
}
