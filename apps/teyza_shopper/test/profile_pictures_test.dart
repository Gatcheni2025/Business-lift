import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/profile_pictures.dart';
import 'package:teyza_shopper/seller_selfie_camera.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/business_owner_workspace.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/directory_owner_status.dart';
import 'package:teyza_shopper/local_benefits_api.dart';

const jpeg = '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABgEBAQEAAAAAAAAAAAAAAAAAAAYHEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAQABAAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AiwEo38AAAAAAAAAAAAAAAAAAAAAAAAAAAAAB/9k=';
const shop = '00000000-0000-4000-a000-000000000003';
class TestSession extends ShopperSession {
  TestSession() { userId='test'; idToken='session'; anonymousShopper=false; isReady=true; }
  void switchUser(){ userId='another'; notifyListeners(); }
}
LocalRow picture({String? photo, String? pending, bool declined=false}) =>
  {'photo':photo,'pending':pending,'instant':true,'declined':declined,'revision':'test-rev'};
class TestPictureCamera implements SelfieCamera {
  @override Future<void> initialize() async {}
  @override Widget preview()=>const ColoredBox(color:Colors.black);
  @override Future<Uint8List> capture() async=>base64Decode(jpeg);
  @override Future<void> dispose() async {}
}
Future<void> launch(WidgetTester t, TestSession session, LocalRequest call,{bool owner=false, PicturePicker? pick,SelfieCamera Function()? cameraFactory}) async {
  t.view.physicalSize=const Size(390,880);
  t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(MaterialApp(home:Scaffold(body:Builder(builder:(ctx)=>TextButton(
    onPressed:()=>Navigator.of(ctx).push(MaterialPageRoute<bool>(builder:(_)=>PictureEditor(
      session:session,business:owner?shop:null,request:call,pick:pick,cameraFactory:cameraFactory))),child:const Text('Open'))))));
  await t.tap(find.text('Open'));
  await t.pumpAndSettle();
}
void main(){
  testWidgets('In-app shop camera returns captured bytes to editor without an upload', (t) async {
    final s=TestSession();addTearDown(s.dispose);
    final calls=<LocalRow>[];
    await launch(t,s,(_,d)async{calls.add(d);return picture();},owner:true,cameraFactory:TestPictureCamera.new);
    await t.tap(find.text('Take a photo'));await t.pumpAndSettle();
    expect(find.text('Take picture'),findsOneWidget);
    await t.tap(find.text('Take picture'));await t.pumpAndSettle();
    expect(find.text('Use this picture'),findsOneWidget);
    await t.tap(find.text('Use this picture'));await t.pump();
    for(var n=0;n<50&&find.text('Save picture').evaluate().isEmpty;n++){
      await t.runAsync(()=>Future<void>.delayed(const Duration(milliseconds:15)));await t.pump();
    }
    await t.pumpAndSettle();
    expect(find.text('Save picture'),findsOneWidget);
    expect(calls,hasLength(1));
    expect(calls.single['op'],'read');
    expect(t.takeException(),isNull);
  });
  testWidgets('A server refresh preserves a selected image and never queues it for review',(t)async{
    final s=TestSession();addTearDown(s.dispose);
    final calls=<LocalRow>[];var active=false;
    await launch(t,s,(_,d)async{
      calls.add(d);
      final row=picture(photo:d['op']=='save'?jpeg:null);
      if(!active)row.remove('instant');
      return row;
    },owner:true,pick:(_)async=>base64Decode(jpeg));
    await t.tap(find.byKey(const ValueKey('picture-gallery')));
    for(var n=0;n<50&&find.text('Save picture').evaluate().isEmpty;n++){
      await t.runAsync(()=>Future<void>.delayed(const Duration(milliseconds:15)));await t.pump();
    }
    await t.pumpAndSettle();
    await t.tap(find.text('Save picture'));await t.pumpAndSettle();
    expect(find.textContaining('Direct picture saving is not enabled'),findsOneWidget);
    expect(calls,hasLength(1));
    active=true;
    await t.tap(find.text('Refresh picture'));await t.pumpAndSettle();
    expect(find.text('Save picture'),findsOneWidget);
    await t.tap(find.text('Save picture'));await t.pump();
    for(var n=0;n<75&&calls.length<3;n++){
      await t.runAsync(()=>Future<void>.delayed(const Duration(milliseconds:15)));await t.pump();
    }
    await t.pumpAndSettle();
    expect(calls.last['revision'],'live:test-rev');
    expect(calls.last['op'],'save');
    expect(find.text('Open'),findsOneWidget);
  });
  testWidgets('Both roles can find their picture editor on the dashboard',(t) async {
    final s=TestSession();addTearDown(s.dispose);
    await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:s,onSignup:()async{},
      statusLookup:(_)async=>DirectoryOwnerStatus.notRegistered)));
    await t.pumpAndSettle();
    expect(find.text('Edit profile picture'),findsOneWidget);
    await t.pumpWidget(MaterialApp(home:BusinessOwnerWorkspace(session:s,onRegistration:()async{},
      initial:const DirectoryOwnerSnapshot(DirectoryOwnerStatus.approved,registrationId:shop,membershipActive:true))));
    await t.pumpAndSettle();
    expect(find.text('Add logo or shop photo'),findsOneWidget);
    expect(t.takeException(),isNull);
  });
  for (final seller in [false,true]) {
    testWidgets('Removal needs confirmation and uses the correct account for seller=$seller',(t)async{
      final s=TestSession();addTearDown(s.dispose);
      final calls=<LocalRow>[];
      await launch(t,s,(action,data)async{
        expect(action,'profilePicture');calls.add(data);
        return data['op']=='read'?picture(photo:jpeg):picture();
      },owner:seller);
      expect(find.text('Edit picture'),findsOneWidget);
      await t.tap(find.byKey(const ValueKey('remove-picture')));await t.pumpAndSettle();
      await t.tap(find.text('Keep picture'));await t.pumpAndSettle();
      expect(calls,hasLength(1));
      await t.tap(find.byKey(const ValueKey('remove-picture')));await t.pumpAndSettle();
      await t.tap(find.byKey(const ValueKey('confirm-remove-picture')));await t.pumpAndSettle();
      expect(calls.last,{'op':'remove','revision':'test-rev',if(seller)'owner':shop});
      expect(find.text('Open'),findsOneWidget);
    });
  }
  testWidgets('Cancelling a public replacement keeps the published image',(t)async{
    final s=TestSession();addTearDown(s.dispose);
    final calls=<LocalRow>[];
    await launch(t,s,(_,d)async{calls.add(d);return picture(photo:jpeg,pending:d['op']=='read'?jpeg:null);},owner:true);
    expect(find.text('Previous upload · not yet public'),findsOneWidget);
    expect(find.text('Current public picture'),findsOneWidget);
    await t.tap(find.text('Discard previous upload'));await t.pumpAndSettle();
    expect(calls.last,{'op':'cancel','owner':shop,'revision':'test-rev'});
  });
  testWidgets('A switched account cannot view or save the previous response',(t)async{
    final s=TestSession();addTearDown(s.dispose);
    final pending=Completer<LocalRow>();
    await t.pumpWidget(MaterialApp(home:PictureEditor(session:s,request:(_,_)=>pending.future)));
    s.switchUser();pending.complete(picture(photo:jpeg));await t.pumpAndSettle();
    expect(find.byType(Image),findsNothing);
    expect(find.text('Account changed. Reopen your profile.'),findsOneWidget);
    expect(find.text('Remove picture'),findsNothing);
  });
  testWidgets('A failed request permits retry and cancelling the picker does not upload',(t)async{
    final s=TestSession();addTearDown(s.dispose);
    var reads=0;
    await launch(t,s,(_,d)async{expect(d['op'],'read');if(++reads==1)throw StateError('Offline');return picture();},
      pick:(_)async=>null);
    expect(find.text('Offline'),findsOneWidget);
    await t.tap(find.text('Refresh picture'));await t.pumpAndSettle();
    await t.tap(find.text('Choose from gallery'));await t.pumpAndSettle();
    expect(reads,2);
    expect(find.text('Remove picture'),findsNothing);
    expect(find.text('Save picture'),findsNothing);
  });
  for (final seller in [false,true]) {
  testWidgets('Crop and save a picture with the correct identity, seller=$seller',(t)async{
    final s=TestSession();addTearDown(s.dispose);
    final content=base64Decode(jpeg);
    final calls=<LocalRow>[];
    await launch(t,s,(_,d)async{calls.add(d);return picture(photo:d['op']=='save'?jpeg:null);},owner:seller,pick:(_)async=>content);
    expect(find.text('Submit for review'),findsNothing);
    await t.tap(find.byKey(const ValueKey('picture-gallery')));
    for(var n=0;n<40&&find.text('Save picture').evaluate().isEmpty;n++){
      await t.runAsync(()=>Future<void>.delayed(const Duration(milliseconds:15)));await t.pump();
    }
    await t.pumpAndSettle();
    await t.tap(find.text('Save picture'));await t.pump();
    for(var n=0;n<75&&calls.length<2;n++){
      await t.runAsync(()=>Future<void>.delayed(const Duration(milliseconds:15)));await t.pump();
    }
    await t.pumpAndSettle();
    expect(calls.last['op'],'save');
    expect(calls.last['owner'],seller?shop:null);
    expect(calls.last['revision'],seller?'live:test-rev':'test-rev');
    expect(find.text('Open'), findsOneWidget);
    final png=ByteData.sublistView(base64Decode(calls.last['media'] as String));
    expect(png.getUint32(16),640);expect(png.getUint32(20),640);
  });
  }
}
