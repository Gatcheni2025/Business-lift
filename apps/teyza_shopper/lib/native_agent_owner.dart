import 'dart:async';
import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

// A native account must never be passed to Firebase/custom-token exchange or
// substituted for the legacy ShopperSession. Feature off until integration
// and production acceptance; the server's full gate must also be true.
const nativeOwnerBuildReady = bool.fromEnvironment('TEYZA_NATIVE_AGENT_OWNER_READY');
const _origin = 'https://teyza.co.za';
const _endpoint = '$_origin/api/registration/v1/agent-native/';
final _bearerShape = RegExp(r'^vps1\.[A-Za-z0-9_-]{43}$');
final _challengeShape = RegExp(r'^[A-Za-z0-9_-]{43}$');

class NativeOwnerUnavailable implements Exception {
  final int status;
  const NativeOwnerUnavailable(this.status);
}

abstract class NativeOwnerTokenStore {
  Future<String?> read();
  Future<void> write(String value);
  Future<void> clear();
}

class SecureNativeOwnerStore implements NativeOwnerTokenStore {
  static const _key = 'teyza.vps.native.owner.session.v1';
  final FlutterSecureStorage storage;
  const SecureNativeOwnerStore({this.storage = const FlutterSecureStorage()});
  @override Future<String?> read() => storage.read(key:_key);
  @override Future<void> write(String value) => storage.write(key:_key,value:value);
  @override Future<void> clear() => storage.delete(key:_key);
}

class NativeOwnerStatus {
  final String state;
  final int? revision;
  final bool businessApproved, membershipActive;
  const NativeOwnerStatus._(this.state,this.revision,this.businessApproved,this.membershipActive);
  static NativeOwnerStatus parse(Map<String,dynamic> json) {
    final state=json['state'],revision=json['revision'],approved=json['businessApproved'],active=json['membershipActive'];
    if (json['schema']!=1 || !const ['not_submitted','withdrawn','pending_review','approved','needs_correction','rejected','verification_expired'].contains(state) ||
        (revision!=null&&(revision is! int || revision<0 || (state!='not_submitted'&&revision==0))) ||
        approved is! bool || active is! bool || approved!=(state=='approved') || (active&&!approved)) {
      throw const NativeOwnerUnavailable(503);
    }
    return NativeOwnerStatus._(state as String,revision as int?,approved,active);
  }
}

class NativeOwnerClient {
  final http.Client _http;
  final NativeOwnerTokenStore _store;
  NativeOwnerClient({http.Client? client,NativeOwnerTokenStore? store})
    : _http=client??http.Client(),_store=store??const SecureNativeOwnerStore();

  Future<Map<String,dynamic>> _call(String path,{Map<String,dynamic>? body,String? token}) async {
    const routes={'readiness','owner_password_login','owner_login_otp_start','owner_login_otp_confirm','owner_status','owner_logout'};
    if (!routes.contains(path) || (token!=null&&!_bearerShape.hasMatch(token))) {
      throw const NativeOwnerUnavailable(400);
    }
    final request=http.Request(body==null?'GET':'POST',Uri.parse('$_endpoint$path'))
      ..followRedirects=false
      ..headers['Accept']='application/json';
    if(body!=null){
      request.headers['Content-Type']='application/json';
      request.body=jsonEncode(body);
    }
    if(token!=null)request.headers['Authorization']='Bearer $token';
    try {
      final result=await _http.send(request).timeout(const Duration(seconds:18));
      if(result.statusCode!=200){
        await result.stream.take(1).drain<void>().timeout(const Duration(seconds:8));
        throw NativeOwnerUnavailable(result.statusCode);
      }
      if(!(result.headers['content-type']??'').toLowerCase().startsWith('application/json'))throw const NativeOwnerUnavailable(503);
      final bytes=<int>[];
      await for(final chunk in result.stream.timeout(const Duration(seconds:12))){
        if(bytes.length+chunk.length>65536)throw const NativeOwnerUnavailable(503);
        bytes.addAll(chunk);
      }
      final decoded=jsonDecode(utf8.decode(bytes));
      if(decoded is! Map<String,dynamic>||decoded['schema']!=1)throw const NativeOwnerUnavailable(503);
      return decoded;
    } on NativeOwnerUnavailable {rethrow;} catch(_){throw const NativeOwnerUnavailable(503);}
  }
  Future<bool> ready() async {
    try{
      final r=await _call('readiness');
      return r['native']==true&&r['enabled']==true&&r['ownerLoginEnabled']==true&&r['pilotEnabled']!=true;
    }catch(_){return false;}
  }
  Future<void> _requireReady() async {
    if (!await ready()) throw const NativeOwnerUnavailable(503);
  }
  String _mobile(String value){
    var n=value.trim().replaceAll(RegExp(r'[ ()-]'),'');
    if(RegExp(r'^0[1-9][0-9]{8}$').hasMatch(n))n='+27${n.substring(1)}';
    if(!RegExp(r'^\+27[1-9][0-9]{8}$').hasMatch(n))throw const NativeOwnerUnavailable(400);
    return n;
  }
  Future<void> _save(Map<String,dynamic> r) async{
    final token=r['sessionToken'];
    if(token is! String||!_bearerShape.hasMatch(token)||r.containsKey('customToken'))throw const NativeOwnerUnavailable(503);
    await _store.write(token);
  }
  Future<void> password(String mobile,String password) async{
    await _requireReady();
    if(password.isEmpty||utf8.encode(password).length>512)throw const NativeOwnerUnavailable(400);
    await _save(await _call('owner_password_login',body:{'mobile':_mobile(mobile),'password':password}));
  }
  Future<String> startOtp(String mobile) async{
    await _requireReady();
    final r=await _call('owner_login_otp_start',body:{'mobile':_mobile(mobile)});
    final challenge=r['challenge'];
    if(challenge is! String||!_challengeShape.hasMatch(challenge))throw const NativeOwnerUnavailable(503);
    return challenge;
  }
  Future<void> confirmOtp(String challenge,String code) async{
    await _requireReady();
    if(!_challengeShape.hasMatch(challenge)||!RegExp(r'^\d{6}$').hasMatch(code))throw const NativeOwnerUnavailable(400);
    await _save(await _call('owner_login_otp_confirm',body:{'challenge':challenge,'code':code}));
  }
  Future<NativeOwnerStatus?> status() async{
    final token=await _store.read();
    if(token==null)return null;
    if(!_bearerShape.hasMatch(token)){await _store.clear();return null;}
    // Do not claim account expiry if the entire service is unavailable.
    await _requireReady();
    try{
      return NativeOwnerStatus.parse(await _call('owner_status',token:token,body:{}));
    } on NativeOwnerUnavailable catch(e){
      if(e.status==401||e.status==403){await _store.clear();return null;}
      rethrow;
    }
  }
  // Always clear local token; return whether remote revocation was confirmed.
  Future<bool> logout() async{
    final token=await _store.read();
    await _store.clear();
    if(token==null)return true;
    if(!_bearerShape.hasMatch(token))return false;
    try{
      final r=await _call('owner_logout',body:{},token:token);
      return r['state']=='signed_out';
    }catch(_){return false;}
  }
  void dispose()=>_http.close();
}
