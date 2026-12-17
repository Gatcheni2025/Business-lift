import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/directory_owner_status.dart';
import 'package:teyza_shopper/shopper_auth.dart';

class OwnerFixture extends ShopperSession {
  OwnerFixture() {
    isReady = true;
    userId = 'fixture-uid';
    idToken = 'fixture-token';
  }
  @override
  Future<String> freshIdToken() async => 'fixture-token';
}

void main() {
  testWidgets('One approval popup, then one verified payment notice', (t) async {
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize = const Size(440, 1050);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final session = OwnerFixture();
    addTearDown(session.dispose);
    await t.pumpWidget(TeyzaAccountsApp(
      session: session, nativeMap: false,
      initialPoint: const LatLng(-29.74,30.99),
      requestSpacing: Duration.zero,
      loader: (_,__,___) async => [], localCatalogueLoader: () async => [],
    ));
    await t.pumpAndSettle();
    final dynamic state = t.state(find.byType(TeyzaAccountsApp));
    final seen = <String>[];
    Future<void> update(String status, String? title, {bool receipt=true}) async {
      final paid = status == 'paid';
      final approved = status != 'pending_review';
      final payload = {
        'schema': 1, 'revision': 2, 'state': approved ? 'approved' : 'pending_review',
        'businessApproved': approved, 'membershipActive': paid,
        if (approved) 'registrationId':'11111111-1111-4111-8111-111111111111',
        if (approved) 'membership': {
          'tier':'plus','cycle':paid?1:0,'cancelled':false,'renewalCents':9900,
          'receipts': [if(paid&&receipt) {'amountCents':5900,'reference':'TZM-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','paidAt':'2026-12-17T10:00:00Z'}], 'paymentState':status
        }
      };
      var finished=false;
      await t.runAsync(() async {
      unawaited(http.runWithClient<Future<void>>(
        () async {await state.checkMembership();finished=true;},
        () => MockClient((request) async {
          if(request.url.toString() != publicFinalStatusUrl) return http.Response('',404);
          expect(request.method, 'GET');
          seen.add(request.headers['Authorization'] ?? '');
          return http.Response(jsonEncode(payload),200);
        }),
      ));
      await Future<void>.delayed(const Duration(milliseconds:100));
      });
      await t.pump();await t.pump(const Duration(milliseconds:350));
      await t.pumpAndSettle();
      if (title == null) {
        expect(find.byType(AlertDialog), findsNothing);
      } else {
        expect(find.text(title), findsOneWidget);
        if (!paid) expect(find.textContaining('payment was confirmed'), findsNothing);
        await t.tap(find.descendant(of: find.byType(AlertDialog),matching:find.text('Close')));
        await t.pumpAndSettle();
      }
      await t.pump(const Duration(milliseconds:350));
      await t.runAsync(() async {
        for(var i=0;i<25&&!finished;i++) {await Future<void>.delayed(const Duration(milliseconds:10));}
      });
      expect(finished,isTrue,reason:'$status HTTP calls ${seen.length}');
    }
    await update('pending_review', null);
    await update('queued', 'Your business is approved!');
    await update('checkout', null);
    await update('paid', null, receipt:false);
    await update('paid', 'Membership active');
    await update('paid', null);
    expect(seen, List.filled(6,'Bearer fixture-token'));
    await t.pumpWidget(const SizedBox.shrink());
  });
}
