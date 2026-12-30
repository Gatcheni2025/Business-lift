import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/cash_actions.dart';

void main() {
  for(final label in ['Lend items','Sell Item','Sell as a business','Close']){
    testWidgets('Cash menu • $label',(tester)async{
      tester.view.physicalSize=const Size(320,568);
      tester.view.devicePixelRatio=1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final calls=<String>[];
      await tester.pumpWidget(MaterialApp(home:Scaffold(
        bottomNavigationBar:Builder(builder:(ctx)=>Row(children:[
          CashNavAction(onTap:()=>showCashActions(ctx,
            lend:()=>calls.add('Lend items'),sell:()=>calls.add('Sell Item'),
            business:()=>calls.add('Sell as a business'))),
        ])))));
      await tester.tap(find.byKey(const ValueKey('nav-cash')));
      await tester.pumpAndSettle();
      expect(find.text('Lend items'),findsOneWidget);
      expect(find.text('Sell Item'),findsOneWidget);
      await tester.tap(label=='Close'?find.byTooltip('Close'):find.text(label));
      await tester.pumpAndSettle();
      expect(calls,label=='Close'?<String>[]:[label]);
      expect(find.text('Lend items'),findsNothing);
      expect(tester.takeException(),isNull);
    });
  }
}
