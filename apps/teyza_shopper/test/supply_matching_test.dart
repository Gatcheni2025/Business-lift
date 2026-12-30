import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/directory_accounts.dart';
import 'package:teyza_shopper/directory_owner_status.dart';
import 'package:teyza_shopper/local_benefits.dart';
import 'package:teyza_shopper/local_benefits_api.dart';
import 'package:teyza_shopper/shopper_auth.dart';
import 'package:teyza_shopper/supply_matching.dart';

class FixtureOwner extends ShopperSession {
  FixtureOwner() {
    isReady = true;
    userId = 'owner';
    idToken = 'fixture';
    anonymousShopper = false;
  }
  void swap() { userId = 'changed'; notifyListeners(); }
}
const store = <String,dynamic>{'id':'me','name':'Local shop','lat':-29.85,'lon':31.02,'area':'Durban','wholesale':true};
const partner = <String,dynamic>{'id':'bakery','name':'The Bakery','km':2,'wholesale':true};
const bread = <String,dynamic>{'shop':'bakery','name':'Brown bread 700 g','price':1300,'available':true};
const lead = <String,dynamic>{'id':'a','title':'Brown bread 700g','topic':'wholesale','qty':10,'method':'Delivery','km':2};
void main() {
  test('Allow equivalent pack sizes and distinguish different packs and brands',(){
    expect(matchesSupply('Milk 1.5 L', 'Whole milk 1500 ml'),isTrue);
    expect(matchesSupply('Amasi 1L', 'Amasi 2 L'),isFalse);
    expect(matchesSupply('Rice 2 kg','Rice 2000g'),isTrue);
    expect(matchesSupply('Bread 700 g','Bread 6 x 700g'),isFalse);
    expect(matchesSupply('North rice 2kg','South rice 2kg'),isFalse);
    expect(matchesSupply('Office cleaning','Cleaning for offices'),isTrue);
    expect(matchesSupply('700g','Bread 700g'),isFalse);
    expect(matchesSupply('Tea','Steak'),isFalse);
    expect(matchingStock(lead,[{...bread,'stock':9}]),isNull);
    expect(matchingStock(lead,[{...bread,'stock':10}]),isNotNull);
  });
  test('Only opted-in, local, different businesses with matching products or profiles',(){
    final result = nearbySuppliers(owner:'me',km:20,query:'bread 700g',shops:[
      {...partner,'id':'far','km':21,'tagline':'Bread 700 g'},
      {...partner,'id':'me','tagline':'Bread 700 g'},
      {...partner,'id':'retail','wholesale':false,'tagline':'Bread 700g'},
      {...partner,'id':'profile','km':1,'about':'Fresh bread 700g'},
      {...partner,'id':'out'},
      partner,partner,
    ],products:[bread,{...bread,'shop':'out','available':false}]);
    expect(result.map((x)=>x.shop['id']),['bakery','profile']);
    expect(result.last.product,isNull);
  });
  test('Delivery is added once, invalid amounts cannot be submitted',(){
    expect(supplyTotal(10,1200,2000),14000);
    expect(supplyTotal(10,1200,0),12000);
    expect(supplyTotal(0,1200,0),isNull);
    expect(supplyTotal(1,0,0),isNull);
    expect(supplyTotal(500,10000,1),isNull);
    expect(supplyTotal(2,1,-1),isNull);
  });

  testWidgets('403 offers status recheck and public browsing without owner access or duplicate signup',(t) async {
    final s=FixtureOwner(); addTearDown(s.dispose);
    await t.pumpWidget(MaterialApp(home:DirectoryAccountPage(session:s, seller:true,
      onSignup:()async=>fail('unexpected signup'),
      snapshotLookup:(_)async=>const DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable,diagnostic:'REG-HTTP-403'))));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('owner-review-email')),findsNothing);
    expect(find.byKey(const ValueKey('directory-refresh-owner-status')),findsOneWidget);
    expect(find.textContaining('REG-HTTP-403'),findsNothing);
    expect(find.byKey(const ValueKey('owner-public-directory')),findsOneWidget);
    for(final key in ['business-signup-website','directory-manage-business','owner-supplier-matching','directory-check-registration-website']){
      expect(find.byKey(ValueKey(key)),findsNothing);
    }
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Private match results clear when the sign-in changes',(t)async {
    final s=FixtureOwner(); addTearDown(s.dispose);
    final calls=<String>[];
    await t.pumpWidget(MaterialApp(home:LocalBenefits(session:s,owner:'me',initialTab:'Wholesale',
      request:(action,data)async{
        calls.add(action);
        expect(data['owner'],'me');
        if(action=='seller')return {'info':store};
        expect(data['km'],20);
        return {'shops':[partner],'products':[bread]};
      })));
    await t.pumpAndSettle();
    await t.enterText(find.byKey(const ValueKey('supply-search')),'bread 700g');
    await t.pumpAndSettle();
    expect(find.textContaining('Brown bread 700 g · R13.00'),findsOneWidget);
    expect(calls,['seller','near']);
    s.swap(); await t.pumpAndSettle();
    expect(find.textContaining('Brown bread 700 g · R13.00'),findsNothing);
    expect(find.text('Sign in again to open Local.'),findsOneWidget);
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Supplier sees wholesale requests only and confirms a delivered total',(t)async {
    final s=FixtureOwner(); addTearDown(s.dispose);
    final quotes=<LocalRow>[];
    await t.pumpWidget(MaterialApp(home:LocalBenefits(session:s,owner:'me',initialTab:'Wholesale',
      request:(action,data)async{
        if(action=='quote') quotes.add(data);
        if(action=='seller')return {'info':store,'leads':[lead,{...lead,'id':'b','topic':'product','title':'Retail only'}],
          'stock':[{...bread,'stock':12}]};
        return {};
      })));
    await t.pumpAndSettle();
    Future<void> tap(String text)async{
      final button=find.text(text);
      await t.ensureVisible(button);await t.pumpAndSettle();
      await t.tap(button);await t.pumpAndSettle();
    }
    await tap('I supply');
    expect(find.text('Retail only'),findsNothing);
    expect(find.textContaining('Stock match'),findsOneWidget);
    await tap('Prepare quote');
    for(final field in {'price':'12','delivery':'20','terms':'Available on Friday'}.entries){
      await t.enterText(find.byKey(ValueKey('field-${field.key}')),field.value);
    }
    await tap('Review quote');
    expect(quotes,isEmpty);
    expect(find.text('Send quote for R140.00?'),findsOneWidget);
    await tap('Confirm');
    expect(quotes.single['amount'],14000);
    expect(quotes.single['owner'],'me');
    expect(quotes.single['id'],'a');
    await t.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('Buyer reuses stock and sends only an explicit wholesale request',(t) async {
    final s=FixtureOwner(); addTearDown(s.dispose);
    final sent=<LocalRow>[];
    await t.pumpWidget(MaterialApp(home:LocalBenefits(session:s,owner:'me',initialTab:'Wholesale',
      request:(action,data)async{
        if(action=='seller')return {'info':store,'stock':[{...bread,'stock':2}]};
        if(action=='request'){sent.add(data);return {'count':1};}
        return {};
      })));
    await t.pumpAndSettle();
    Future<void> tap(Finder f)async{
      await t.ensureVisible(f);await t.pumpAndSettle();
      await t.tap(f); await t.pumpAndSettle();
    }
    await tap(find.widgetWithText(ActionChip,'Brown bread 700 g'));
    await tap(find.byKey(const ValueKey('supply-request')));
    expect(sent,isEmpty);
    await t.enterText(find.byKey(const ValueKey('field-qty')),'30');
    await tap(find.text('Send request'));
    expect(sent.single,{'title':'Brown bread 700 g','method':'Collect','qty':30,
      'budget':null,'topic':'wholesale','owner':'me','km':20});
    await t.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('Buyer compares delivery-inclusive quotes without sharing costs',(t)async {
    final s=FixtureOwner(); addTearDown(s.dispose);
    final calls=<String>[];
    await t.pumpWidget(MaterialApp(home:LocalBenefits(session:s,owner:'me',initialTab:'Wholesale',
      request:(action,data)async{
        calls.add(action);
        if(action=='seller')return {'info':store,'requests':[{...lead,'live':true}],
          'quotes':[
            {'id':'q1','name':'A','request':'a','shop':'s1','km':3,'amount':14000,'details':'Delivery included'},
            {'id':'q2','name':'B','request':'a','shop':'s2','km':7,'amount':17000,'details':'Delivery included'},
          ]};
        return {};
      })));
    await t.pumpAndSettle();
    Future<void> tap(Finder f)async{
      await t.ensureVisible(f);await t.pumpAndSettle();
      await t.tap(f);await t.pumpAndSettle();
    }
    await tap(find.text('1 request · 2 quotes'));
    await tap(find.text('Compare costs'));
    await t.enterText(find.byKey(const ValueKey('field-cost')),'15');
    await t.enterText(find.byKey(const ValueKey('field-delivery')),'10');
    await tap(find.text('Compare'));
    expect(find.textContaining('Save R20.00 per order'),findsOneWidget);
    expect(find.textContaining('R10.00 more per order'),findsOneWidget);
    expect(calls,['seller','near']);
    await t.pumpWidget(const SizedBox.shrink());
  });
}
