import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/product_image_viewer.dart';

Future<MemoryImage> fixture(int width, int height, Color color) async {
  final recorder = ui.PictureRecorder();
  final canvas = Canvas(recorder);
  canvas.drawColor(const Color(0xFFF8F8F8), BlendMode.src);
  // Simulated merchandise silhouette with colored edge marks. The fixture
  // deliberately extends near every image edge, so cover would hide details.
  final rect = Rect.fromLTWH(3, 3, width.toDouble()-6, height.toDouble()-6);
  canvas.drawRRect(RRect.fromRectAndRadius(rect, const Radius.circular(4)),
    Paint()..color = color);
  canvas.drawRect(Rect.fromLTWH(4, 4, width.toDouble()-8, 5),
    Paint()..color = Colors.amber);
  canvas.drawRect(Rect.fromLTWH(4, height.toDouble()-9, width.toDouble()-8, 5),
    Paint()..color = Colors.redAccent);
  final picture = recorder.endRecording();
  final image = await picture.toImage(width,height);
  final data = await image.toByteData(format:ui.ImageByteFormat.png);
  image.dispose();
  picture.dispose();
  return MemoryImage(data!.buffer.asUint8List());
}

Future<void> doubleTap(WidgetTester tester, Offset p) async {
  await tester.tapAt(p);
  await tester.pump(const Duration(milliseconds:60));
  await tester.tapAt(p);
  await tester.pump(const Duration(milliseconds:350));
}

void main() {
  testWidgets('tall, wide and square whole products fit unchanged without clipping',
    (tester) async {
    await tester.binding.setSurfaceSize(const Size(650,320));
    addTearDown(()=>tester.binding.setSurfaceSize(null));
    final images = (await tester.runAsync(() async => [
      await fixture(70,240,Colors.teal),
      await fixture(240,70,Colors.indigo),
      await fixture(150,150,Colors.deepOrange),
    ]))!;
    await tester.pumpWidget(const MaterialApp(home:Scaffold(body:SizedBox())));
    final context = tester.element(find.byType(Scaffold));
    await tester.runAsync(() async {
      for(final image in images) {await precacheImage(image,context);}
    });
    var taps = 0;
    const evidenceKey = ValueKey('product-fit-evidence');
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:Center(
      child:RepaintBoundary(key:evidenceKey,child:Row(
        mainAxisSize:MainAxisSize.min,
        children:List.generate(images.length,(i)=>SizedBox(
          width:180,height:150,child:InkWell(onTap:()=>taps++,
            child:ProductImageFrame(key:ValueKey('fit-$i'),image:images[i]),
          ),
        )),
      )),
    ))));
    await tester.pumpAndSettle();
    const sizes=[Size(70,240),Size(240,70),Size(150,150)];
    for(var i=0;i<images.length;i++){
      final finder=find.descendant(of:find.byKey(ValueKey('fit-$i')),
        matching:find.byType(Image));
      final widget=tester.widget<Image>(finder);
      final raw=find.descendant(of:find.byKey(ValueKey('fit-$i')), matching:find.byType(RawImage));
      final render=tester.renderObject<RenderImage>(raw);
      expect(widget.fit,BoxFit.contain);
      expect(widget.image,images[i]);
      expect(render.image,isNotNull);
      expect(render.image!.width,sizes[i].width);
      expect(render.image!.height,sizes[i].height);
      final fitted=applyBoxFit(widget.fit!,sizes[i],render.size);
      expect(fitted.source,sizes[i]); // source never cropped.
      expect(fitted.destination.width,lessThanOrEqualTo(render.size.width));
      expect(fitted.destination.height,lessThanOrEqualTo(render.size.height));
    }
    await tester.tap(find.byKey(const ValueKey('fit-0')));
    expect(taps,1); // plain tile image does not swallow product navigation.
    await tester.runAsync(() async {
      final boundary=tester.renderObject<RenderRepaintBoundary>(find.byKey(evidenceKey));
      final image=await boundary.toImage(pixelRatio:1);
      final png=await image.toByteData(format:ui.ImageByteFormat.png);
      image.dispose();
      final dir=Directory('build/product-image-evidence');
      await dir.create(recursive:true);
      await File('${dir.path}/whole-products.png').writeAsBytes(png!.buffer.asUint8List());
    });
  });

  testWidgets('detail image opens original and supports double-tap, pinch, pan, reset and close',
    (tester) async {
    final image=(await tester.runAsync(()=>fixture(240,70,Colors.indigo)))!;
    await tester.pumpWidget(const MaterialApp(home:Scaffold(body:SizedBox())));
    final context=tester.element(find.byType(Scaffold));
    await tester.runAsync(()=>precacheImage(image,context));
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:Center(
      child:SizedBox(width:300,height:200,child:ZoomableProductImage(
        image:image,label:'Fixture keyboard')),
    ))));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('product-image-enlarge')));
    await tester.pumpAndSettle();
    expect(find.byType(ProductImageViewer),findsOneWidget);
    expect(tester.widget<ProductImageViewer>(find.byType(ProductImageViewer)).image,same(image));
    final zoom=find.byKey(const ValueKey('product-image-zoom'));
    final controller=tester.widget<InteractiveViewer>(zoom).transformationController!;
    expect(controller.value.getMaxScaleOnAxis(),closeTo(1,0.01));
    final center=tester.getCenter(zoom);
    await doubleTap(tester,center);
    expect(controller.value.getMaxScaleOnAxis(),closeTo(2.5,0.01));
    final beforePan=controller.value.getTranslation().x;
    await tester.dragFrom(center,const Offset(42,18));
    await tester.pumpAndSettle();
    expect(controller.value.getTranslation().x,isNot(closeTo(beforePan,0.01)));
    await doubleTap(tester,center);
    expect(controller.value.getMaxScaleOnAxis(),closeTo(1,0.01));
    final a=await tester.startGesture(center-const Offset(35,0),pointer:1);
    final b=await tester.startGesture(center+const Offset(35,0),pointer:2);
    await a.moveBy(const Offset(-80,0));
    await b.moveBy(const Offset(80,0));
    await tester.pump();
    await a.up(); await b.up();
    await tester.pumpAndSettle();
    expect(controller.value.getMaxScaleOnAxis(),greaterThan(1.1));
    expect(controller.value.getMaxScaleOnAxis(),lessThanOrEqualTo(4.01));
    await tester.tap(find.byKey(const ValueKey('product-image-reset')));
    await tester.pump();
    expect(controller.value.getMaxScaleOnAxis(),closeTo(1,0.01));
    await tester.tap(find.byKey(const ValueKey('product-image-close')));
    await tester.pumpAndSettle();
    expect(find.byType(ProductImageViewer),findsNothing);
    expect(find.byKey(const ValueKey('product-image-enlarge')),findsOneWidget);
  });

  testWidgets('broken image shows accessible fallback without changing layout',
    (tester) async {
    final bad=MemoryImage(Uint8List.fromList([0,1,2,3]));
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:Center(
      child:SizedBox(width:150,height:120,child:ProductImageFrame(image:bad)),
    ))));
    await tester.runAsync(() async {await Future<void>.delayed(const Duration(milliseconds:100));});
    await tester.pump();
    expect(find.byIcon(Icons.shopping_bag_outlined),findsOneWidget);
    expect(tester.getSize(find.byType(ProductImageFrame)),const Size(150,120));
  });
}
