import 'dart:convert';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'shopper_auth.dart';

// Native app identity is public configuration, never a web app ID or guessed ID.
class NativeFirebase {
  static Future<FirebaseApp>? _starting;
  static bool validAppId(String id,String platform)=>RegExp('^1:983479810697:$platform:[a-fA-F0-9]+\$').hasMatch(id);
  static bool validAndroidConfig(Map<dynamic,dynamic> config)=>
    config['projectId']=='business-lift-3c19c'&&config['androidPackageName']=='com.asiyedriver.asiye'&&
    validAppId(config['androidAppId']?.toString()??'','android');
  static Future<FirebaseApp> ensure(){
    if(Firebase.apps.isNotEmpty)return Future.value(Firebase.app());
    return _starting??=_initialize().whenComplete(()=>_starting=null);
  }
  static Future<FirebaseApp> _initialize() async {
    if(kIsWeb||![TargetPlatform.android,TargetPlatform.iOS].contains(defaultTargetPlatform)){
      throw StateError('Phone verification is available in the Android and iPhone app.');
    }
    final ios=defaultTargetPlatform==TargetPlatform.iOS;
    var appId=ios?const String.fromEnvironment('TEYZA_FIREBASE_IOS_APP_ID'):
      const String.fromEnvironment('TEYZA_FIREBASE_ANDROID_APP_ID');
    if(appId.trim().isEmpty){
      final bundled=jsonDecode(await rootBundle.loadString('assets/config/firebase_native.json'));
      if(bundled is Map&&(ios?bundled['projectId']=='business-lift-3c19c':validAndroidConfig(bundled))){
        appId=bundled[ios?'iosAppId':'androidAppId']?.toString()??'';
      }
    }
    if(!validAppId(appId,ios?'ios':'android')){
      throw StateError('Phone verification is awaiting Teyza’s device setup. Contact Teyza support. Your setup details are safe.');
    }
    return Firebase.initializeApp(options:FirebaseOptions(apiKey:teyzaFirebaseApiKey,appId:appId,
      messagingSenderId:'983479810697',projectId:'business-lift-3c19c',storageBucket:'business-lift-3c19c.firebasestorage.app',
      iosBundleId:ios?const String.fromEnvironment('TEYZA_IOS_BUNDLE_ID',defaultValue:'za.co.teyza.shopper'):null));
  }
}
