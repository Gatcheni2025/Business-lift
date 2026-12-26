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
  merchandiseOnly:true,validUntil:DateTime.now().toUtc().add(const Duration(minutes:10)),
);

void main() {
  test('Paths outrank incidental words, promotional tags and broad roots', () {
    const tech='Electronics and computers / ';
    String section(String path) => productCategory(tech+path,'Wireless charger').section;
    expect(section('Network cables'),'Networking & Wi-Fi');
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
    await t.tap(find.byKey(const ValueKey('section-Networking & Wi-Fi')));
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

  for(final scenario in ['guest','disabled','estimate','changed','cancelled','expired']){
    testWidgets('Checkout availability for $scenario',(t)async{
      final session=ShopperSession();
      final api=_Checkout(session)..enabled=scenario!='disabled';
      final cart=SupplierCart(session);
      final now=DateTime.now().toUtc();
      final item=scenario=='expired'
          ? offer('c','Tech','Expired')
          : parseSupplierFeed(merchandise(now,candidate:scenario!='estimate'),now:now).single;
      final shown=scenario=='expired'?SupplierOffer(id:item.id,title:item.title,
          category:item.category,imageUrl:item.imageUrl,postalCode:'',estimatedDays:'',
          priceCents:item.priceCents,deliveryCents:0,validUntil:now.subtract(const Duration(minutes:1))):item;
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
      final button=find.byKey(const ValueKey('supplier-buy-160'));
      expect(button.hitTestable(),findsOneWidget);
      if(scenario=='estimate'||scenario=='expired'){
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
