import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_sandbox/main.dart';
import 'package:teyza_sandbox/routes.dart';
void main(){
 testWidgets('Sandbox checkout, repeat and recalculate',(t)async{
   t.view.physicalSize=const Size(390,1250);t.view.devicePixelRatio=1;
   addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
   await t.pumpWidget(sandboxApp());
   expect(find.textContaining('Simulate payment'),findsNothing);
   await t.tap(find.byType(Checkbox));await t.pumpAndSettle();
   final fee=(routeData.first['fees'] as List)[1];
   expect(find.textContaining('Simulate payment • R${((81800+fee)/100).toStringAsFixed(2)}'),findsOneWidget);
   await t.tap(find.textContaining('Simulate payment'));await t.pumpAndSettle();
   expect(find.textContaining('R0 charged'),findsOneWidget);
   await t.tap(find.text('Start another test'));await t.pumpAndSettle();
   await t.tap(find.byTooltip('Decrease quantity'));await t.pumpAndSettle();
   await t.tap(find.byType(Checkbox));await t.pumpAndSettle();
   expect(find.text('R409.00'),findsOneWidget);
   await t.tap(find.byTooltip('Increase quantity'));await t.pumpAndSettle();
   expect(find.text('R818.00'),findsOneWidget);
   await t.tap(find.text('Sandton').first);await t.pumpAndSettle();
   await t.tap(find.text(routeData[1]['city'].toString()).last);await t.pumpAndSettle();
   expect(find.textContaining('Simulate payment'),findsOneWidget);
 });
}