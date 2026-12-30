import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_trust.dart';
import 'package:teyza_shopper/community_checks.dart';
void main(){
 for(final role in ['borrower','seller','lender']){
  test('$role requires all matching samples',(){
   final steps=stepsFor(role);
   expect(steps.contains(Step186.bank),role!='borrower');
   expect(example186(steps.toSet(),null).firstIssue(role),isNull);
   for(final step in steps){
    expect(example186(steps.toSet(),step).firstIssue(role),step);
    expect(example186(steps.toSet()..remove(step),null).firstIssue(role),step);
   }
  });
  testWidgets('$role signup checks and retry',(t)async{
   await t.pumpWidget(MaterialApp(home:TrustPage(role)));
   final button=find.byKey(const ValueKey('verify-next'));
   expect(t.widget<FilledButton>(button).onPressed,isNull);
   Future<void> tap(Finder f)async{
    await t.ensureVisible(f);await t.pumpAndSettle();await t.tap(f);await t.pumpAndSettle();
   }
   await tap(find.byType(CheckboxListTile));
   for(final step in stepsFor(role)){
    if(step==Step186.bank)expect(find.text('Verify your bank account'),findsOneWidget);
    await tap(find.byKey(const ValueKey('verify-mismatch')));
    expect(find.text('Try again'),findsOneWidget);
    await tap(button);
   }
   expect(find.text('Demo checks passed'),findsOneWidget);
   expect(t.takeException(),isNull);
  });
 }
}
