import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/public_discovery_card.dart';

void main(){
 test('Payment labels distinguish actual published payment capability',(){
  expect(const PublicCardDetails(cashAccepted:true).paymentLabel,'Cash only');
  expect(const PublicCardDetails(cashAccepted:true,onlinePaymentsAccepted:true).paymentLabel,'Cash and online payment');
  expect(const PublicCardDetails(onlinePaymentsAccepted:true).paymentLabel,'Online payment only');
  expect(const PublicCardDetails().paymentLabel,'Payment methods not listed');
 });
 test('Public address prefers the saved street and falls back to unique locality names',(){
  expect(verifiedPublicAddress(' 7 Example Road ',['Example suburb','Durban']),'7 Example Road');
  expect(verifiedPublicAddress('', [' Example suburb ', 'Durban','durban','']),'Example suburb, Durban');
 });
 test('Public contact and storefront parsing retains only safe authorized feed fields',(){
  const url='https://teyza.co.za/public-business-logos/example.jpg';
  final details=PublicCardDetails.parse({'logoUrl':url,'publicPhone':'+27123456789','publicWhatsApp':'+27987654321'});
  expect(details.logoUrl,url);expect(details.phone,'+27123456789');expect(details.whatsapp,'+27987654321');
  final rejected=PublicCardDetails.parse({'logoUrl':'https://teyza.co.za/private-evidence/example.jpg','publicPhone':'123','publicWhatsApp':null});
  expect(rejected.logoUrl,'');expect(rejected.phone,'');expect(rejected.whatsapp,'');
 });
 test('A shop cover and logo remain independent public pictures',(){
  const logo='https://teyza.co.za/public-business-logos/logo.jpg';
  const cover='https://teyza.co.za/public-business-logos/cover.jpg';
  final d=PublicCardDetails.parse({'logoUrl':logo,'coverUrl':cover,'aboutBusiness':'Fresh local produce'});
  expect(d.logoUrl,logo);expect(d.coverUrl,cover);expect(d.aboutBusiness,'Fresh local produce');
  final rejected=PublicCardDetails.parse({'logoUrl':logo,'coverUrl':'https://teyza.co.za/private-evidence/photo.jpg'});
  expect(rejected.logoUrl,logo);expect(rejected.coverUrl,'');
 });
 testWidgets('Verified card shows street address and real contact callbacks',(t)async{
  var chats=0,calls=0;
  await t.pumpWidget(MaterialApp(home:Scaffold(body:Center(child:SizedBox(width:330,height:228,child:PublicDiscoveryCard(
   name:'Example shop',description:'Retail',location:'7 Example Road, Durban',verified:true,compact:true,onOpen:(){},onChat:(){chats++;},onCall:(){calls++;}))))));
  expect(find.text('7 Example Road, Durban'),findsOneWidget);
  expect(find.text('Teyza Verified'),findsOneWidget);
  await t.tap(find.byTooltip('Chat'));await t.tap(find.byTooltip('Call'));expect(chats,1);expect(calls,1);expect(t.takeException(),isNull);
 });
}
