import 'dart:ui' as ui;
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
  TestWidgetsFlutterBinding.ensureInitialized();
  test('small, wide logos meet scanner dimensions without cropping',()async{
    final r=ui.PictureRecorder();
    ui.Canvas(r).drawColor(const Color(0xff117755),ui.BlendMode.src);
    final picture=r.endRecording();
    final image=await picture.toImage(120,40);
    final raw=await image.toByteData(format:ui.ImageByteFormat.png);
    image.dispose();picture.dispose();
    final out=await prepareStorefrontImage(raw!.buffer.asUint8List());
    expect(out.length,inInclusiveRange(128,524288));
    final codec=await ui.instantiateImageCodec(out);
    final result=(await codec.getNextFrame()).image;
    expect(result.width,320);expect(result.height,320);
    result.dispose();codec.dispose();
  });
  testWidgets('approved owner profile editor exposes cover, logo and description', (tester)async{
    tester.view.physicalSize=const Size(900,1400);
    tester.view.devicePixelRatio=1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final c=FixtureClient();addTearDown(c.dispose);
    await tester.pumpWidget(MaterialApp(home:NativeOwnerStorefrontPage(client:c,name:'Fixture shop')));
    await tester.pumpAndSettle();
    expect(find.text('Add business or shop cover photo'),findsOneWidget);
    expect(find.text('Add logo or picture'),findsOneWidget);
    await tester.enterText(find.byType(TextField),'A new business description');
    final save=find.text('Save business description');
    await tester.scrollUntilVisible(save,150,scrollable:find.byType(Scrollable).first);await tester.tap(save);await tester.pumpAndSettle();
    expect(c.saves,1);
    expect(find.text('Business description saved.'),findsOneWidget);
  });
}

