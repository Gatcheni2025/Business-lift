import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_trust.dart';

void main(){
  for(final role in ['borrower','lender']){
    testWidgets('$role preview stays simulated',(tester)async{
      await tester.pumpWidget(MaterialApp(home:TrustPage(role)));
      final button=find.widgetWithText(FilledButton,'Preview face scan');
      await tester.scrollUntilVisible(button,200,scrollable:find.byType(Scrollable).first);
      expect(tester.widget<FilledButton>(button).onPressed,isNull);
      await tester.ensureVisible(find.byType(CheckboxListTile));
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      await tester.tap(find.text('All checks match'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Demo · Identity verified'),findsOneWidget);
    });
  }
}
