import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/product_image_viewer.dart';
import 'package:teyza_shopper/product_photo_fit.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
import 'checkout_categories_165_test.dart' show offer;

void main() {
  test('Blank margins recenter, preserving pale edges, wide items and full-bleed photos', () {
    final rgba=Uint8List(100*100*4)..fillRange(0,40000,255);
    const full=Rect.fromLTWH(0,0,1,1);
    expect(productBounds(rgba,100),full);
    for(int y=30;y<50;y++) {
      for(int x=12;x<64;x++) {
        rgba[(100*y+x)*4]=0;
      }
    }
    expect(productBounds(rgba,100),const Rect.fromLTRB(.09,.27,.67,.53));
    rgba[(100*32+1)*4]=242;
    expect(productBounds(rgba,100).left,0);
    rgba.fillRange(0,40000,230);
    expect(productBounds(rgba,100),full);
    rgba.fillRange(0,40000,0);
    expect(productBounds(rgba,100),full);
  });

  for(final width in [320.0,390.0,760.0]) {
    testWidgets('Square photos and aligned prices at width $width',(t)async{
      t.view.physicalSize=Size(width,1440);
      t.view.devicePixelRatio=1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final items=[offer('a','Speakers','Speaker'),offer('b','Speakers','A longer speaker name that wraps over more than one line')];
      final store=SupplierStore(loader:()async=>items);
      await t.pumpWidget(MaterialApp(home:Scaffold(body:SupplierShopPage(store:store,
        location:'Durban',onLocation:(){},onBag:(){},onNearby:(){}))));
      await t.pumpAndSettle();
      final prices=<double>[];
      final edges=<double>[];
      for(final item in items) {
        final tile=find.byKey(ValueKey('supplier-product-${item.id}'));
        final frame=find.descendant(of:tile,matching:find.byType(ProductImageFrame));
        final size=t.getSize(frame);
        expect(size.width,closeTo(size.height,.01));
        edges.add(size.width);
        expect(t.widget<ProductImageFrame>(frame).background,Colors.white);
        expect(t.widget<ProductImageFrame>(frame).fitProduct,isTrue);
        prices.add(t.getTopLeft(find.descendant(of:tile,matching:find.text(item.priceLabel))).dy);
      }
      expect(edges.first,closeTo(edges.last,.01));
      expect(prices.first,closeTo(prices.last,.01));
      expect(t.takeException(),isNull);
      await t.pumpWidget(const SizedBox.shrink());
      store.dispose();
    });
  }
}
