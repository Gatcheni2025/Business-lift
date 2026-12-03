import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/listing_claim_reference.dart';
void main() {
  test('reference and exact invitation link are equivalent',(){
    const code='Abcd1234_-efgh567890XY';
    expect(parseListingClaimReference(code),code);
    expect(parseListingClaimReference('https://teyza.co.za/claim.html#$code'),code);
    for(final bad in ['','https://example.com/claim.html#$code','https://teyza.co.za/claim.html?code=$code','https://teyza.co.za/claim.html#$code&other=1','https://teyza.co.za.evil/claim.html#$code']){
      expect(parseListingClaimReference(bad),isNull);
    }
  });
}
