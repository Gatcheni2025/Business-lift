// Accept only the exact Teyza invitation format or a raw opaque claim reference.
String? parseListingClaimReference(String value) {
  const prefix='https://teyza.co.za/claim.html#';
  final input=value.trim();
  final code=input.startsWith(prefix)?input.substring(prefix.length):input;
  return RegExp(r'^[A-Za-z0-9_-]{22}$').hasMatch(code)&&code.length==22?code:null;
}
