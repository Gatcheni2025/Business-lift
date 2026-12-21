import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';

const _webClient=String.fromEnvironment('TEYZA_GOOGLE_WEB_CLIENT_ID');
const _iosClient=String.fromEnvironment('TEYZA_GOOGLE_IOS_CLIENT_ID');
const _existingAudience='983479810697-mc6646ht8ip8e82n3gt3fq6euu2n0meq.apps.googleusercontent.com';

bool nativeBillingProviderAvailable(String provider){
  if(kIsWeb)return false;
  if(provider=='google')return _webClient==_existingAudience&&
    (defaultTargetPlatform==TargetPlatform.android||defaultTargetPlatform==TargetPlatform.iOS&&_iosClient.isNotEmpty);
  if(provider=='apple')return defaultTargetPlatform==TargetPlatform.iOS;
  return false;
}

/// Obtain the provider ID token only. Never authenticate with Firebase or
/// change the Teyza phone session. No raw email entered by the client is trusted.
Future<String?> requestNativeBillingIdentity(String provider,String nonce) async {
  if(!nativeBillingProviderAvailable(provider))throw StateError('Billing provider unavailable');
  if(provider=='google'){
    final google=GoogleSignIn(scopes:const ['email'],serverClientId:_webClient,
      clientId:defaultTargetPlatform==TargetPlatform.iOS?_iosClient:null);
    final account=await google.signIn();
    if(account==null)return null;
    final credentials=await account.authentication;
    return credentials.idToken;
  }
  if(!await SignInWithApple.isAvailable())throw StateError('Apple sign-in unavailable');
  try{
    final credential=await SignInWithApple.getAppleIDCredential(
      scopes:const [AppleIDAuthorizationScopes.email],
      nonce:sha256.convert(utf8.encode(nonce)).toString(),
    );
    return credential.identityToken;
  }on SignInWithAppleAuthorizationException catch(e){
    if(e.code==AuthorizationErrorCode.canceled)return null;
    rethrow;
  }
}
