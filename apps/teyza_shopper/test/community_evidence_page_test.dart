import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/community_evidence_page.dart';
import 'package:teyza_shopper/community_pose.dart';
import 'package:teyza_shopper/shopper_auth.dart';

void main() {
 test('manual selfie confirmation can fit in 90 seconds but safety pose and timing bounds remain',(){
  FacePose frame(int t,double yaw)=>FacePose(faces:1,widthPx:120,time:t,yaw:yaw,pitch:0,roll:0);
  const prompt='Turn your head slightly left';
  expect(motionSequence([frame(0,0),frame(42000,25),frame(80000,0)],prompt),isTrue);
  expect(motionSequence([frame(0,0),frame(42000,25),frame(91000,0)],prompt),isFalse);
  expect(motionSequence([frame(0,0),frame(42000,0),frame(80000,0)],prompt),isFalse);
  expect(motionSequence([frame(0,0),frame(100,25),frame(80000,0)],prompt),isFalse);
 });
 test('verification error states do not confuse policy blocks, GPS or pending challenge with a connection failure',(){
  expect(evidenceMessage('capture_disabled'),contains('not enabled'));
  expect(evidenceMessage('challenge_pending'),contains('five minutes'));
  expect(evidenceMessage('location'),contains('GPS'));
  expect(evidenceMessage('duplicate_image'),contains('different'));
 });
 test('face guidance distinguishes distance, position and wrong movement, with no identity result',(){
  FaceFrame f({int faces=1,double yaw=0,double width=0.45,double x=0.5,double y=0.5,double height=0.55})=>FaceFrame(
   FacePose(faces:faces,widthPx:150,time:1,yaw:yaw,pitch:0,roll:0),centerX:x,centerY:y,widthRatio:width,heightRatio:height);
  const p='Turn your head slightly left';
  expect(guidePose(f(faces:0),p).ready,false);
  expect(guidePose(f(faces:2),p).message,contains('one face'));
  expect(guidePose(f(width:0.15),p).message,contains('closer'));
  expect(guidePose(f(width:0.9),p).message,contains('farther'));
  expect(guidePose(f(x:0.8),p).message,contains('Centre'));
  expect(guidePose(f(yaw:-25),p).message,contains('other way'));
  expect(guidePose(f(yaw:8),p).ready,false);
  expect(guidePose(f(yaw:25),p).ready,true);
  expect(guidePose(f(yaw:25),'Look straight at the camera').ready,false);
  expect(guidePose(f(),'Look straight at the camera').ready,true);
 });
 testWidgets('consent and documents required before capture, role-bound evidence never verified', (t) async {
  final session=ShopperSession()..userId='fixture'..idToken='fixture-token';
  addTearDown(session.dispose);
  var captures=0,poseIndex=0;
  final calls=<String>[];
  await t.pumpWidget(MaterialApp(home:CommunityEvidencePage(session:session,role:'lender',address:'12 Fictional Road',
   request:(action,data)async{
    calls.add(action);
    if(action=='begin'){expect(data['role'],'lender');expect(data['consent'],true);return {'nonce':'fixture','pose':'Turn your head slightly left'};}
    if(action=='submit'){expect(data['photos'],hasLength(3));expect(data['idFront'],isNotEmpty);expect(data['idBack'],isNotEmpty);expect(data['proofOfAddress'],isNotEmpty);return {'state':'evidence_received','verified':false,'publishing':false};}
    return {'state':'not_started'};
   },
   capture:(label,front)async=>Uint8List.fromList([++captures]),
   poseDetector:(bytes,time)async{final n=poseIndex++;return FacePose(faces:1,widthPx:120,time:1000+n*1250,yaw:n==1?25:0,pitch:0,roll:0);},
   location:()async=>{'lat':-29.8,'lng':31,'accuracy':10,'mock':false,'capturedAt':1000})));
  await t.pumpAndSettle();
  final start=find.text('Start selfie movement check');
  await t.scrollUntilVisible(start,200,scrollable:find.byType(Scrollable).first);
  expect(t.widget<FilledButton>(find.ancestor(of:start,matching:find.byType(FilledButton))).onPressed,isNull);
  await t.scrollUntilVisible(find.byType(CheckboxListTile),-200,scrollable:find.byType(Scrollable).first);
  await t.tap(find.byType(CheckboxListTile));await t.pumpAndSettle();
  for(final label in ['Capture ID information page','Capture ID back','Capture proof of address']){
   final finder=find.text(label);
   await t.scrollUntilVisible(finder,150,scrollable:find.byType(Scrollable).first);
   await t.tap(finder);await t.pumpAndSettle();
  }
  await t.scrollUntilVisible(start,150,scrollable:find.byType(Scrollable).first);
  await t.tap(start);await t.pumpAndSettle();
  expect(calls,['begin','submit']);
  expect(find.text('Evidence received'),findsOneWidget);
  expect(find.text('Profile verified'),findsNothing);
 });
}
