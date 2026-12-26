// Optional CI-only visual check. Public product photos are transient test inputs.
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/supplier_storefront.dart';

import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'package:teyza_shopper/za_delivery_address.dart';

class _GuestPreview extends VpsSupplierCheckout {
  _GuestPreview(super.session);
  @override
  Future<bool> available() async => false;
}

void main() {
  testWidgets('Render the actual shop cards with public photos', (t) async {
    t.view.physicalSize=const Size(390,880);
    t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final data=jsonDecode(File('build/photo166/feed.json').readAsStringSync());
    final items=parseGadgetGyzFeed(data);
    expect(items.length,greaterThanOrEqualTo(4));
    await t.runAsync(() async {
      final icons=FontLoader('MaterialIcons');
      icons.addFont(Future.value(ByteData.sublistView(File('build/photo166/icons.otf').readAsBytesSync())));
      await icons.load();
      final loader=FontLoader('PT Sans');
      for(final weight in ['Regular','Bold']) {
        loader.addFont(rootBundle.load('assets/fonts/PTSans-$weight.ttf'));
      }
      await loader.load();
      for(final item in items) {
        final bytes=File('build/photo166/${item.id}').readAsBytesSync();
        final codec=await ui.instantiateImageCodec(bytes);
        final frame=await codec.getNextFrame();
        codec.dispose();
        imageCache.putIfAbsent(NetworkImage(item.imageUrl),()=>
          OneFrameImageStreamCompleter(Future.value(ImageInfo(image:frame.image))));
      }
    });
    final guest=ShopperSession();
    final cart=SupplierCart(guest);
    final store=SupplierStore(loader:()async=>items,checkoutApi:_GuestPreview(guest),
      supplierCart:cart,onSignIn:()async=>false);
    const capture=ValueKey('capture');
    await t.pumpWidget(RepaintBoundary(key:capture,child:MaterialApp(
      debugShowCheckedModeBanner:false,theme:ThemeData(fontFamily:'PT Sans'),home:Scaffold(body:SupplierShopPage(
        store:store,location:'Durban',onLocation:(){},onBag:(){},onNearby:(){})))));
    await t.pumpAndSettle();
    Future<void> captureScreen(String name) async {
      await t.pumpAndSettle();
      await t.runAsync(()async=>Future<void>.delayed(const Duration(milliseconds:450)));
      await t.pumpAndSettle();
      final boundary=t.renderObject<RenderRepaintBoundary>(find.byKey(capture));
      await t.runAsync(()async {
        final shot=await boundary.toImage(pixelRatio:2);
        final bytes=await shot.toByteData(format:ui.ImageByteFormat.png);
        File('build/photo166/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
        shot.dispose();
      });
    }
    await captureScreen('Teyza-Shop-Overview-166');
    final first=supplierProductCards(items).first;
    final tile=find.byKey(ValueKey('supplier-product-${first.id}'));
    await Scrollable.ensureVisible(t.element(tile),alignment:0.08);
    await captureScreen('Teyza-Shop-166');
    await t.pumpWidget(const SizedBox.shrink());
    store.dispose();
    guest.dispose();

    final demo=ShopperSession()..userId='example'..idToken='fixture';
    final basket=SupplierCart(demo)..add(first.id,first.title);
    const sample=ZaAddress(street:'1 Palm Boulevard',suburb:'Umhlanga Ridge',
      city:'Umhlanga',province:'KwaZulu-Natal',postcode:'4319');
    await t.pumpWidget(RepaintBoundary(key:capture,child:MaterialApp(
      debugShowCheckedModeBanner:false,theme:ThemeData(fontFamily:'PT Sans',
        colorScheme:ColorScheme.fromSeed(seedColor:const Color(0xFF0A4D3C))),
      home:SupplierCheckoutPage(cart:basket,api:_GuestPreview(demo),lookup:(q)async=>[sample]))));
    await t.pumpAndSettle();
    await t.enterText(find.byKey(const ValueKey('delivery-street')),'1 Palm Bou');
    await t.pump(const Duration(milliseconds:600));
    await t.pumpAndSettle();
    await captureScreen('Teyza-Shop-Address-166');
    await t.tap(find.text(sample.area));
    await t.pumpAndSettle();
    await Scrollable.ensureVisible(t.element(find.byKey(const ValueKey('delivery-street'))),alignment:0.015);
    await captureScreen('Teyza-Shop-Delivery-166');
    await t.pumpWidget(const SizedBox.shrink());
    basket.dispose();
    demo.dispose();
  });
}
