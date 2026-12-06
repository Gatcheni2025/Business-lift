import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_preview.dart';
import 'package:teyza_shopper/shopper_discovery.dart';

const center = LatLng(-29.8587, 31.0218);
const business = OnlineShop('one','Example Spaza','Durban','Test area','','overture_maps','',
  -29.8587,31.0218, phone:'0123456789',shopCategory:'spaza',types:['convenience_store'],
  rating:5,ratingCount:100,openNow:true);

void main() {
  test('Read-only preview cannot infer verified commerce or contacts', () {
    final rows = composeDirectoryPreview([business,business,
      const OnlineShop('bad','Legacy record','','','','google_places','',-29.8587,31.0218)],
      show: (_, __, ___, ____) {}, directions: (_, __) {});
    expect(rows, hasLength(1));
    final row = rows.single;
    expect(row.verified, isFalse);
    expect(row.onChat, isNull);
    expect(row.onShop, isNull);
    expect(row.resolvePhone, isNull);
    expect(row.phone, isEmpty);
    expect(row.rating, isNull);
    expect(row.hoursLabel, isEmpty);
  });

  testWidgets('Internal build displays real discovery without an account or checkout entry',
    (tester) async {
      tester.view.physicalSize = const Size(440, 1050);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      SharedPreferences.setMockInitialValues({});
      await tester.pumpWidget(TeyzaDirectoryPreview(initialPoint:center,
        nativeMap:false,requestSpacing:Duration.zero,
        loader: (_, kind, __) async => kind == 'spaza' ? [business] : []));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('internal-preview-banner')), findsOneWidget);
      expect(find.byKey(const ValueKey('teyza-nearby-marketplace')), findsOneWidget);
      expect(find.text('Example Spaza'), findsOneWidget);
      expect(find.byTooltip('Account'), findsNothing);
      expect(find.byTooltip('Notifications'), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    });
}
