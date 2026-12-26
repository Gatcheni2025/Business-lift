// Optional CI-only visual check. Public product photos are transient test inputs.
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/supplier_storefront.dart';

void main() {
  testWidgets('Render the actual shop cards with public photos', (t) async {
    t.view.physicalSize=const Size(390,938);
    t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final data=jsonDecode(File('build/photo166/feed.json').readAsStringSync());
    final items=parseGadgetGyzFeed(data);
    expect(items.length,greaterThanOrEqualTo(4));
    await t.runAsync(() async {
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
    final store=SupplierStore(loader:()async=>items);
    const capture=ValueKey('capture');
    await t.pumpWidget(RepaintBoundary(key:capture,child:MaterialApp(
      theme:ThemeData(fontFamily:'PT Sans'),home:Scaffold(body:SupplierShopPage(
        store:store,location:'Durban',onLocation:(){},onBag:(){},onNearby:(){})))));
    await t.pumpAndSettle();
    final first=supplierProductCards(items).first;
    final tile=find.byKey(ValueKey('supplier-product-${first.id}'));
    await Scrollable.ensureVisible(t.element(tile),alignment:0.07);
    await t.pumpAndSettle();
    await t.runAsync(()async=>Future<void>.delayed(const Duration(milliseconds:450)));
    await t.pumpAndSettle();
    final boundary=t.renderObject<RenderRepaintBoundary>(find.byKey(capture));
    await t.runAsync(()async {
      final shot=await boundary.toImage(pixelRatio:2);
      final data=await shot.toByteData(format:ui.ImageByteFormat.png);
      File('build/photo166/Teyza-Shop-166.png').writeAsBytesSync(data!.buffer.asUint8List());
      shot.dispose();
    });
    await t.pumpWidget(const SizedBox.shrink());
    store.dispose();
  });
}
