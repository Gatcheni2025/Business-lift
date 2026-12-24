import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/vps_supplier_checkout.dart';
import 'package:teyza_shopper/shopper_auth.dart';

void main(){
 test('strict trusted Paystack redirect',(){
  expect(supplierHostedCheckout('https://checkout.paystack.com/abc-123')?.host,'checkout.paystack.com');
  for(final url in ['http://checkout.paystack.com/abc','https://checkout.paystack.com.bad.example/abc','https://checkout.paystack.com/abc?bad=1','https://checkout.paystack.com@evil.example/abc','https://checkout.paystack.com:444/abc']){
   expect(supplierHostedCheckout(url),isNull);
  }
 });
 test('server quote requires exact ZAR cents and current expiry',(){
  final now=DateTime.now().toUtc();
  final q={'quoteId':'abcabcab-abca-4abc-8abc-abcabcabcabc','currency':'ZAR','postalCode':'4001','subtotalCents':1000,'shippingCents':500,'importCents':200,'totalCents':1700,'estimatedArrivalFrom':'2027-01-01','estimatedArrivalTo':'2027-01-09','expiresAt':now.add(const Duration(minutes:10)).toIso8601String()};
  expect(SupplierCartQuote.parse(q).total,1700);
  expect(()=>SupplierCartQuote.parse({...q,'totalCents':1}),throwsFormatException);
  expect(()=>SupplierCartQuote.parse({...q,'currency':'USD'}),throwsFormatException);
  expect(()=>SupplierCartQuote.parse({...q,'expiresAt':now.subtract(const Duration(seconds:1)).toIso8601String()}),throwsFormatException);
 });
 test('supplier cart is isolated and feature gated',(){
  final session=ShopperSession()..userId='verified-fixture';
  final cart=SupplierCart(session);
  final id=List.filled(64,'a').join();
  expect(cart.add(id,'Fixture product'),supplierCheckout160Enabled);
  expect(cart.count,supplierCheckout160Enabled?1:0);
  cart.dispose();session.dispose();
 });
}
