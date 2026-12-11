import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:teyza_shopper/shopper_splash.dart';
import 'package:teyza_shopper/shopper_design.dart';

void main() {
  testWidgets('Shopper intro slides through benefits and stops its timer',(t)async{
    t.view.physicalSize=const Size(390,844);t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(const MaterialApp(home:ShopperLaunchScreen(showBenefits:true)));
    expect(find.text('Discover local businesses'),findsOneWidget);
    await t.pump(const Duration(seconds:1));
    await t.pump(const Duration(milliseconds:300));
    expect(find.text('Shop close to home'),findsOneWidget);
    expect(find.text('Discover local businesses'),findsNothing);
    await t.pump(const Duration(milliseconds:700));
    await t.pump(const Duration(milliseconds:300));
    expect(find.text('Connect with local businesses'),findsOneWidget);
    expect(find.byType(TeyzaWordmark),findsOneWidget);
    await t.pumpAndSettle();
    expect(t.binding.hasScheduledFrame,isFalse);
    expect(t.takeException(),isNull);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Shopper intro respects reduced motion and disposes before a slide',(t)async{
    await t.pumpWidget(const MaterialApp(home:MediaQuery(
      data:MediaQueryData(disableAnimations:true),child:ShopperLaunchScreen(showBenefits:true))));
    await t.pump(const Duration(seconds:3));
    expect(find.text('Discover local businesses'),findsOneWidget);
    expect(find.text('Shop close to home'),findsNothing);
    await t.pumpWidget(const MaterialApp(home:ShopperLaunchScreen(showBenefits:true)));
    await t.pumpWidget(const SizedBox.shrink());
    await t.pump(const Duration(seconds:3));
    expect(t.takeException(),isNull);
  });
  testWidgets('Branded launch remains static when reduced motion is requested',
      (tester) async {
    await tester.pumpWidget(const MaterialApp(
        home: MediaQuery(
            data: MediaQueryData(disableAnimations: true),
            child: ShopperLaunchScreen())));
    await tester.pumpAndSettle();
    // The approved launch design has one complete wordmark, not separate
    // icon and text graphics. Retain the reduced-motion checks below.
    expect(find.byType(TeyzaWordmark), findsOneWidget);
    expect(tester.widget<TeyzaWordmark>(find.byType(TeyzaWordmark)).darkSurface,
        isTrue);
    expect(find.byType(SvgPicture), findsOneWidget);
    expect(tester.widget<SvgPicture>(find.byType(SvgPicture)).semanticsLabel,
        'Teyza');
    expect(find.text('Opening your neighbourhood…'), findsOneWidget);
    expect(find.text('Good things, close to home.'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(tester.binding.hasScheduledFrame, isFalse,
        reason: 'Launch branding must not leave a repeating pulse or spinner');
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
