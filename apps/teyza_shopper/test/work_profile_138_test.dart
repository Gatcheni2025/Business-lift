import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../lib/teyza_work_page.dart';

void main(){
  testWidgets('Quick jobs sends a message only, with an existing CV',(t)async{
    int sends=0;
    await t.pumpWidget(MaterialApp(home:Scaffold(body:QuickJobs(openCV:()=>fail('Unexpected upload'),call:(action,data)async{
      if(action=='profile_get')return {'profile':{'pdfReady':true}};
      expect(action,'agent_apply');
      expect(data,{'message':'Visit stores'});
      sends++;
      return {'submitted':true};
    }))));
    expect(find.text('Local business agent'),findsOneWidget);
    expect(find.text('Basic salary: Just over R5,000 per month'),findsOneWidget);
    expect(find.text('Plus commission for every business you sign up.'),findsOneWidget);
    expect(find.textContaining('Help owners sign up'),findsOneWidget);
    expect(find.text('Start as soon as possible. Training provided.'),findsOneWidget);
    await t.tap(find.text('Apply'));await t.pumpAndSettle();
    await t.enterText(find.byType(TextFormField),'Visit stores');
    await t.tap(find.text('Send to Admin'));await t.pumpAndSettle();
    expect(sends,1);
    expect(find.text('Application sent to Admin'),findsOneWidget);
  });

  testWidgets('Work preserves a failed save and refreshes after confirmation',(t)async{
    t.view.physicalSize=const Size(900,1600);
    t.view.devicePixelRatio=1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    int attempts=0;
    Map<String,dynamic>? profile;
    await t.pumpWidget(MaterialApp(home:TeyzaWorkPage(openProfile:true,call:(action,data)async{
      if(action=='profile_get')return {'profile':profile};
      expect(action,'profile_save');
      expect(data['skills'],'Painting');
      expect(data['experience'],'Five years');
      expect(data.length,10);
      if(++attempts==1)throw StateError('Please retry');
      profile={'details':data,'visible':false};
      return {'saved':true};
    })));
    await t.pumpAndSettle();
    Future<void> tap(String label)async{
      await t.tap(find.text(label));
      await t.pumpAndSettle();
    }
    await tap('Create professional profile');
    await t.enterText(find.byType(TextField).at(0),'Test Owner');
    await t.enterText(find.byType(TextField).at(1),'Painter');
    await t.enterText(find.byType(TextField).at(2),'Durban');
    await tap('Continue');
    await t.enterText(find.byType(TextField).first,'Painting');
    await t.enterText(find.byType(TextField).at(1),'Five years');
    await tap('Continue');
    await tap('Save professional profile');
    expect(find.text('Please retry'),findsOneWidget);
    await tap('Save professional profile');
    expect(attempts,2);
    expect(find.text('Five years'),findsOneWidget);
  });
}
