import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/business_hub.dart';

void main(){
 test('Margin, cent rounding and whole break-even units',(){
  expect(businessPrice(7500,25,10001),(price:10000,margin:25.0,units:5));
  expect(businessPrice(100,30,100).price,143);
  expect(businessPrice(100,0,100).units,isNull);
  expect(()=>businessPrice(100,100,0),throwsArgumentError);
 });

 testWidgets('Owner can open all eight tools, save stock and see a reorder alert',(t)async{
  t.view.physicalSize=const Size(360,740);
  t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  FlutterSecureStorage.setMockInitialValues({});
  final session=ShopperSession()..userId='hub-test';
  await t.pumpWidget(MaterialApp(home:BusinessHub(session:session,name:'Test shop',orders:(){},chat:(){},suppliers:(){})));
  await t.pumpAndSettle();
  Future<void> tap(String label)async{
   final target=find.text(label);
   await t.ensureVisible(target);
   await t.pumpAndSettle();
   await t.tap(target);
   await t.pumpAndSettle();
  }
  expect(find.text('Identify your biggest gap'),findsOneWidget);
  await tap('Mark step complete');
  expect(find.text('Price your first product or service'),findsOneWidget);
  await tap('Grow');
  expect(find.text('Share a specific offer with a QR code'),findsOneWidget);
  await tap('Start');
  expect(find.text('Price your first product or service'),findsOneWidget);
  for(final name in ['Business health assessment','Marketing studio','Business calculator','Quotes & invoices','Customer management','Stock management','Business Academy','Business opportunities']){
   await tap(name);
   expect(find.descendant(of:find.byType(AppBar),matching:find.text(name)),findsOneWidget);
   if(name=='Stock management'){
    for(final (i,value) in ['Test stock','2','3'].indexed){
     await t.enterText(find.byType(TextFormField).at(i),value);
    }
    await tap('Save record');
    expect(find.textContaining('Restock now'),findsOneWidget);
   }
   await t.tap(find.byType(BackButton));
   await t.pumpAndSettle();
  }
  expect(find.text('Low stock · 1'),findsOneWidget);
  await tap('Low stock · 1');
  expect(find.text('Test stock'),findsOneWidget);
  await t.pumpWidget(const SizedBox.shrink());
  session.dispose();
 });
}
