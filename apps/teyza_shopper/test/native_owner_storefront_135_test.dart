import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../lib/native_agent_owner.dart';
import '../lib/native_owner_storefront_page.dart';

NativeStorefrontProfile fixture([String about='Existing description'])=>NativeStorefrontProfile.parse({
  'schema':1,'ok':true,'editable':true,'aboutBusiness':about,'aboutRevision':'empty',
  'logoRevision':'empty:','coverRevision':'empty','logoUrl':'','coverUrl':'',
});
class FixtureClient extends NativeOwnerClient{
  int saves=0;
  @override Future<NativeStorefrontProfile> storefrontProfile() async=>fixture();
  @override Future<NativeStorefrontProfile> saveStorefrontAbout(String revision,String about)async{
    expect(revision,'empty');saves++;return fixture(about);
  }
}
void main(){
  testWidgets('approved owner profile editor exposes cover, logo and description', (tester)async{
    tester.view.physicalSize=const Size(900,1400);
    tester.view.devicePixelRatio=1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final c=FixtureClient();addTearDown(c.dispose);
    await tester.pumpWidget(MaterialApp(home:NativeOwnerStorefrontPage(client:c,name:'Fixture shop')));
    await tester.pumpAndSettle();
    expect(find.text('Add shop cover photo'),findsOneWidget);
    expect(find.text('Add logo or picture'),findsOneWidget);
    await tester.enterText(find.byType(TextField),'A new business description');
    final save=find.text('Save business description');
    await tester.scrollUntilVisible(save,150,scrollable:find.byType(Scrollable).first);await tester.tap(save);await tester.pumpAndSettle();
    expect(c.saves,1);
    expect(find.text('Business description saved.'),findsOneWidget);
  });
}
