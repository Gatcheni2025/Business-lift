import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:teyza_shopper/app_update_notice.dart';

void main() {
  const release = TeyzaAppRelease('android', '1.0.52', 62, 'Easier shopping');
  const data = {'available': true, 'platform': 'android', 'version': '1.0.52',
    'build': 62, 'notes': 'Easier shopping', 'url': 'https://untrusted.test'};

  test('Only newer released builds on the same platform are offered', () {
    final next = TeyzaAppRelease.newer(data, 'android', 61);
    expect(next?.build, 62);
    expect(next?.storeUri.host, 'play.google.com');
    expect(next?.storeUri.queryParameters['id'], 'com.asiyedriver.asiye');
    expect(TeyzaAppRelease.newer(data, 'android', 62), isNull);
    expect(TeyzaAppRelease.newer(data, 'android', 63), isNull);
    expect(TeyzaAppRelease.newer(data, 'ios', 61), isNull);
    expect(TeyzaAppRelease.newer({...data, 'available': false}, 'android', 61), isNull);
    expect(TeyzaAppRelease.newer({...data, 'build': '62'}, 'android', 61), isNull);
    expect(TeyzaAppRelease.newer({...data, 'version': 'latest'}, 'android', 61), isNull);
    final ios = TeyzaAppRelease.newer({...data, 'platform': 'ios'}, 'ios', 61);
    expect(ios?.storeUri.toString(), 'https://apps.apple.com/za/app/id6827037733');
  });

  testWidgets('Bundled pubspec supplies the build number', (tester) async {
    expect(bundledTeyzaBuild(await rootBundle.loadString('pubspec.yaml')), greaterThan(0));
    expect(bundledTeyzaBuild('version: 1.0.52+62\n'), 62);
    expect(bundledTeyzaBuild('version: invalid\n'), isNull);
  });

  testWidgets('Notice is optional, opens official store and remembers dismissal', (tester) async {
    SharedPreferences.setMockInitialValues({});
    Uri? opened;
    Widget app(TeyzaAppRelease value) => MaterialApp(home: TeyzaAppUpdateNotice(
      check: () async => value, openStore: (uri) async { opened = uri; return true; },
      child: const Scaffold(body: Text('Shop as usual'))));
    await tester.pumpWidget(app(release));
    await tester.pumpAndSettle();
    expect(find.text('Shop as usual'), findsOneWidget);
    expect(find.text('Update now'), findsOneWidget);
    await tester.tap(find.text('Update now'));
    await tester.pumpAndSettle();
    expect(opened, release.storeUri);
    await tester.tap(find.text('Remind me later'));
    await tester.pumpAndSettle();
    expect(find.text('Update now'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpWidget(app(release));
    await tester.pumpAndSettle();
    expect(find.text('Update now'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpWidget(app(const TeyzaAppRelease('android','1.0.53',63,'')));
    await tester.pumpAndSettle();
    expect(find.text('Update now'), findsOneWidget);
  });

  testWidgets('An arriving or dismissed notice never resets active app state', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final pending = Completer<TeyzaAppRelease?>();
    await tester.pumpWidget(MaterialApp(home: TeyzaAppUpdateNotice(
      check: () => pending.future,
      child: const _BasketProbe())));
    await tester.tap(find.text('Add item'));
    await tester.pump();
    expect(find.text('Basket: 1'), findsOneWidget);
    pending.complete(release);
    await tester.pumpAndSettle();
    expect(find.text('Basket: 1'), findsOneWidget);
    expect(find.text('Update now'), findsOneWidget);
    await tester.tap(find.text('Remind me later'));
    await tester.pumpAndSettle();
    expect(find.text('Basket: 1'), findsOneWidget);
    expect(find.text('Update now'), findsNothing);
  });

  testWidgets('Offline or unannounced updates never block the app', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(MaterialApp(home: TeyzaAppUpdateNotice(
      check: () async => throw StateError('Offline'),
      child: const Scaffold(body: Text('Shop as usual')))));
    await tester.pumpAndSettle();
    expect(find.text('Shop as usual'), findsOneWidget);
    expect(find.text('Update now'), findsNothing);
  });
}

class _BasketProbe extends StatefulWidget {
  const _BasketProbe();
  @override
  State<_BasketProbe> createState() => _BasketProbeState();
}
class _BasketProbeState extends State<_BasketProbe> {
  int quantity = 0;
  @override
  Widget build(BuildContext context) => Scaffold(body: Column(children: [
    Text('Basket: $quantity'),
    TextButton(onPressed: () => setState(() => quantity++), child: const Text('Add item')),
  ]));
}
