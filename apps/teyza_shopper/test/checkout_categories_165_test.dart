import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/supplier_categories.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'supplier_merchandise_161_test.dart' show merchandise, hash;

class _Checkout extends VpsSupplierCheckout {
  _Checkout(super.session);
  bool enabled = true;
  @override
  Future<bool> available() async => enabled && session.idToken != null;
  @override
  Future<Map<String, dynamic>> call(String action, Map<String, dynamic> data) =>
      throw StateError('Opening checkout must not place an order');
}

SupplierOffer offer(String key, String path, String title) => SupplierOffer(
  id:hash(key), title:title, category:path, imageUrl:'https://teyza.co.za/photo.jpg',
  postalCode:'',estimatedDays:'',priceCents:4500,deliveryCents:0,
  domestic:true,indicative:true,merchandiseOnly:true,validUntil:DateTime.now().toUtc().add(const Duration(minutes:10)),
);

class _Delivery extends _Checkout {
  _Delivery(super.session);
  int attempts=0;
  @override
  Future<Map<String,dynamic>> call(String action,Map<String,dynamic> data)async{
    expect(action,'quote');
    expect(data['address']['suburb'],'Umhlanga');
    expect(data['address']['addressType'],'residential');
    if(attempts++==0)return {'quote':{'pendingDelivery':true}};
    return {'quote':{'quoteId':'abcabcab-abca-4abc-8abc-abcabcabcabc','currency':'ZAR',
      'postalCode':'4001','subtotalCents':20000,'shippingCents':12345,'importCents':0,
      'totalCents':32345,'estimatedArrivalFrom':'2027-01-01','estimatedArrivalTo':'2027-01-09',
      'expiresAt':DateTime.now().toUtc().add(const Duration(minutes:5)).toIso8601String()}};
  }
}

void main() {
  test('Paths outrank incidental words, promotional tags and broad roots', () {
    const tech='Electronics and computers / ';
    String section(String path) => productCategory(tech+path,'Wireless charger').section;
    expect(section('Network cables'),'Networking');
    expect(section('Network switches'),'Network switches');
    expect(section('Range extenders & access points'),'Routers & Wi-Fi');
    expect(section('Smart Home, Robot vacuums, Smart Appliances'),'Smart home');
    expect(section('USB Cables'),'Cables & adapters');
    expect(section('Power banks, Unboxed'),'Power & charging');
    expect(section('Gaming, Gaming keyboards, Gaming Keyboards'),'Gaming');
    expect(section('Desktop Memory, On Promotion'),'Computer parts');
    expect(section('In-ears'),'Audio');
    expect(section('3D printer materials'),'Printing');
    expect(productCategory('Stationery and office supplies / Info Boards (Aluminium Frame, Felt)','Carpet').section,'Boards & displays');
    expect(productCategory('Home, Garden & Furniture / Home Storage / Home Office Storage','Office bag').section,'Storage');
    expect(productCategory('Home, Garden & Furniture / Gardening','Pet planter').aisle,'Garden');
    expect(productCategory('Bags & Shoes / Shoes','Running shoe').aisle,'Fashion');
    expect(productCategory('Accessories','Carpet mat').aisle,'Home');
    expect(productCategory('Uncategorized','Automatic pencil').aisle,'More');
  });

  testWidgets('Only populated aisles and matching sections appear on mobile', (t) async {
    t.view.physicalSize=const Size(390,844);
    t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final router=offer('a','Electronics and computers / Routers & mesh','Mesh router');
    final speaker=offer('b','Electronics and computers / Speakers','Speaker');
    final store=SupplierStore(loader:()async=>[router,speaker]);
    await t.pumpWidget(MaterialApp(home:Scaffold(body:SupplierShopPage(store:store,
        location:'Durban',onLocation:(){},onBag:(){},onNearby:(){}))));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('supplier-category-Pets')),findsNothing);
    await t.tap(find.byKey(const ValueKey('supplier-category-Tech')));
    await t.pumpAndSettle();
    final wifi=find.byKey(const ValueKey('section-Routers & Wi-Fi'));
    await t.ensureVisible(wifi);
    await t.pumpAndSettle();
    await t.tap(wifi);
    await t.pumpAndSettle();
    expect(find.byKey(ValueKey('supplier-product-${router.id}')),findsOneWidget);
    expect(find.byKey(ValueKey('supplier-product-${speaker.id}')),findsNothing);
    await t.enterText(find.byKey(const ValueKey('supplier-search')), 'Audio');
    await t.pumpAndSettle();
    expect(find.byKey(ValueKey('supplier-product-${speaker.id}')),findsOneWidget);
    expect(find.byKey(ValueKey('supplier-product-${router.id}')),findsNothing);
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());
    store.dispose();
  });

  if(supplierCheckout160Enabled){
    testWidgets('Delivery must be priced separately before any payment action',(t)async{
      t.view.physicalSize=const Size(480,1900);
      t.view.devicePixelRatio=1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final session=ShopperSession()..userId='shopper'..idToken='fixture';
      final cart=SupplierCart(session)..add(hash('a'),'Keyboard');
      final api=_Delivery(session);
      await t.pumpWidget(MaterialApp(home:SupplierCheckoutPage(cart:cart,api:api)));
      final fields=['Example Buyer','+27110000000','Example Road','','Umhlanga','Durban','4001'];
      for(int i=0;i<fields.length;i++){
        await t.enterText(find.byType(TextField).at(i),fields[i]);
      }
      await t.tap(find.byKey(const ValueKey('delivery-province-null')));
      await t.pumpAndSettle();
      await t.tap(find.text('KwaZulu-Natal').last);
      await t.pumpAndSettle();
      await t.tap(find.byType(Checkbox));
      await t.pumpAndSettle();
      await t.tap(find.text('Check live price and delivery'));
      await t.pumpAndSettle();
      expect(find.textContaining('Delivery quote requested'),findsOneWidget);
      expect(find.textContaining('Paystack'),findsNothing);
      await t.tap(find.text('Check delivery quote status'));
      await t.pumpAndSettle();
      expect(find.text('R123.45'),findsOneWidget);
      expect(find.text('Pay R323.45 securely with Paystack'),findsOneWidget);
      await t.enterText(find.byType(TextField).at(4),'Another suburb');
      await t.pumpAndSettle();
      expect(find.textContaining('Paystack'),findsNothing);
      await t.pumpWidget(const SizedBox.shrink());
      cart.dispose();
      session.dispose();
    });
    test('Only GadgetGyz manual checkout can be admitted, never automatic debits',()async{
      final session=ShopperSession()..userId='buyer'..idToken='fixture';
      final health=<String,dynamic>{'ok':true,'schema':1,'supplier':'gadgetgyz',
        'fulfilmentMode':'manual','automaticSupplierDebits':false,'checkoutEnabled':true};
      final client=MockClient((request)async=>http.Response(jsonEncode(health),200));
      final api=VpsSupplierCheckout(session,client:client);
      expect(await api.available(),isTrue);
      health['automaticSupplierDebits']=true;
      expect(await api.available(),isFalse);
      health['automaticSupplierDebits']=false;
      health['supplier']='cj';
      expect(await api.available(),isFalse);
      health.remove('supplier');
      expect(await api.available(),isFalse);
      final cart=SupplierCart(session);
      for(var i=1;i<=12;i++){
        expect(cart.add(i.toRadixString(16).padLeft(64,'0'),'Accessory $i'),isTrue);
      }
      cart.setQuantity(cart.items.first.productId,3);
      expect(cart.count,14);
      expect(cart.items.first.request['quantity'],3);
      client.close();
      cart.dispose();
      session.dispose();
    });

    testWidgets('Checkout on a card uses the signed-in basket once, even on repeat taps',(t)async{
      t.view.physicalSize=const Size(390,844);
      t.view.devicePixelRatio=1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final session=ShopperSession()..userId='shopper'..idToken='fixture';
      final api=_Checkout(session);
      final cart=SupplierCart(session);
      final item=offer('b','Electronics and computers / Speakers','Wireless speaker');
      final store=SupplierStore(checkoutApi:api,supplierCart:cart,loader:()async=>[item]);
      await t.pumpWidget(MaterialApp(home:Scaffold(body:SupplierShopPage(
        store:store,location:'Durban',onLocation:(){},onBag:(){},onNearby:(){}))));
      await t.pumpAndSettle();
      final checkout=find.byKey(ValueKey('checkout-${item.id}'));
      for (var tap=0;tap<2;tap++){
        await t.ensureVisible(checkout);
        await t.pumpAndSettle();
        await t.tap(checkout);
        await t.pumpAndSettle();
        expect(find.byType(SupplierCheckoutPage),findsOneWidget);
        expect(cart.count,1);
        await t.pageBack();
        await t.pumpAndSettle();
        expect(find.text('Checkout · 1 item'),findsOneWidget);
      }
      expect(t.takeException(),isNull);
      await t.pumpWidget(const SizedBox.shrink());
      store.dispose();
      session.dispose();
    });
  }

  for(final scenario in ['guest','disabled','estimate','changed','cancelled','expired','excluded CJ']){
    testWidgets('Checkout availability for $scenario',(t)async{
      final session=ShopperSession();
      final api=_Checkout(session)..enabled=scenario!='disabled';
      final cart=SupplierCart(session);
      final now=DateTime.now().toUtc();
      final item=scenario=='estimate'||scenario=='excluded CJ'
          ? parseSupplierFeed(merchandise(now,candidate:scenario=='excluded CJ'),now:now).single
          : offer('c','Tech','Keyboard');
      final shown=scenario=='expired'?SupplierOffer(id:item.id,title:item.title,
          category:item.category,imageUrl:item.imageUrl,postalCode:'',estimatedDays:'',
          priceCents:item.priceCents,deliveryCents:0,domestic:true,merchandiseOnly:true,validUntil:now.subtract(const Duration(minutes:1))):item;
      var logins=0;
      final store=SupplierStore(checkoutApi:api,supplierCart:cart,
        loader:()async=>scenario=='changed'?[]:[item],
        onSignIn:()async{
          logins++;
          if(scenario=='cancelled')return false;
          session.userId='shopper';
          session.idToken='fixture';
          return true;
        });
      await store.refresh();
      await t.pumpWidget(MaterialApp(home:SupplierDetailPage(store:store,item:shown)));
      await t.pumpAndSettle();
      final button=find.byType(FilledButton);
      expect(button.hitTestable(),findsOneWidget);
      if(scenario=='estimate'||scenario=='expired'||scenario=='excluded CJ'){
        expect(t.widget<FilledButton>(button).onPressed,isNull);
        expect(logins,0);
      }else{
        await t.tap(button);
        await t.pumpAndSettle();
        expect(logins,1);
      }
      final success=scenario=='guest'&&supplierCheckout160Enabled;
      expect(cart.count,success?1:0);
      expect(find.byType(SupplierCheckoutPage),success?findsOneWidget:findsNothing);
      if(success){
        expect(cart.items.single.productId,item.id);
        expect(find.text('South African delivery address'),findsOneWidget);
        expect(find.textContaining('Paystack'),findsNothing);
      }
      expect(t.takeException(),isNull);
      await t.pumpWidget(const SizedBox.shrink());
      store.dispose();
      session.dispose();
    });
  }
}
