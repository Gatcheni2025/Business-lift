import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/lender_market_page.dart';
import 'package:teyza_shopper/shopper_design.dart';

void main() {
  testWidgets('Capture rental price breakdown', (tester) async {
    if (Platform.environment['TEYZA_CAPTURE_UI'] != '1') return;
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await (FontLoader('PT Sans')
          ..addFont(rootBundle.load('assets/fonts/PTSans-Regular.ttf'))
          ..addFont(rootBundle.load('assets/fonts/PTSans-Bold.ttf')))
        .load();
    final key = GlobalKey();
    await tester.pumpWidget(MaterialApp(
      theme: TeyzaDesign.theme(),
      home: RepaintBoundary(
        key: key,
        child: const Scaffold(
          backgroundColor: TeyzaDesign.ivory,
          body: Padding(
            padding: EdgeInsets.all(16),
            child: LenderQuoteCard(rentalCents: 30000, depositCents: 20000, days: 3, dailyRateCents: 10000),
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    final dir = Platform.environment['TEYZA_CAPTURE_DIR']!;
    await tester.runAsync(() async {
      final render = key.currentContext!.findRenderObject() as RenderRepaintBoundary;
      final image = await render.toImage(pixelRatio: 2);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      await File('$dir/rental-quote.png').writeAsBytes(data!.buffer.asUint8List());
    });
    expect(find.textContaining('R15.00'), findsOneWidget);
    expect(find.textContaining('12%'), findsOneWidget);
    expect(find.textContaining('/ day'), findsOneWidget);
  });
}
