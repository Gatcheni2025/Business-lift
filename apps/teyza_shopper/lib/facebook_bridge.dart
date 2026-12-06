// Facebook is not configured in this build. Google, Apple and email remain available.
import 'facebook_identity.dart';
const facebookConfigured=false;
Future<FacebookIdentity?> requestFacebookIdentity(String hashedNonce) async =>
  throw StateError('Facebook sign-in is not configured');
Future<void> clearFacebookSession() async {}
