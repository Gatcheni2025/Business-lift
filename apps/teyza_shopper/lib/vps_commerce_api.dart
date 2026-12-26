import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'teyza_mobile_api.dart';
import 'shopper_auth.dart';

const teyzaVpsCommerceEnabled=bool.fromEnvironment('TEYZA_VPS_COMMERCE_ENABLED',defaultValue:false);
const vpsCommerceEndpoint='https://teyza.co.za/api/commerce/v1';
bool vpsCommerceId(dynamic value)=>value is String&&RegExp(r'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$').hasMatch(value);

Future<Map<String,dynamic>> _decode(http.Client remote,http.Request request)async{
 request.followRedirects=false;
 final response=await remote.send(request).timeout(const Duration(seconds:20));
 if(response.statusCode!=200) {
  await response.stream.drain<void>().timeout(const Duration(seconds:20));
  throw StateError(response.statusCode==401?'Sign in again to continue.':response.statusCode==409?'The business, price, stock or order has changed. Refresh and try again.':'Commerce is temporarily unavailable. Please try again.');
 }
 final bytes=<int>[];
 await for(final chunk in response.stream.timeout(const Duration(seconds:20))){
  if(bytes.length+chunk.length>4000000)throw const FormatException('Commerce response too large');
  bytes.addAll(chunk);
 }
 final body=jsonDecode(utf8.decode(bytes));
 if(body is! Map<String,dynamic>||body['ok']!=true)throw const FormatException('Invalid commerce response');
 return body;
}

/// All new merchant calls use the dedicated VPS and never fall back to Cloud Functions.
class VpsCommerceApi extends TeyzaMobileApi{
 const VpsCommerceApi(super.session,{super.client});
 @override Future<Map<String,dynamic>> call(String action,[Map<String,dynamic> data=const {}])async{
  if(action.startsWith('order_')&&action!='order_list')throw StateError('Real checkout is disabled in this sandbox.');
  if(!const ['chat_open','chat_list','chat_read','chat_send','chat_report','chat_block','merchant_products','merchant_product_save','order_quote','order_request','order_list','order_update','order_paystack_checkout','order_paystack_verify','seller_bank_status','seller_bank_submit','seller_bank_list','seller_bank_proof_begin','seller_bank_proof_chunk'].contains(action))throw StateError('This commerce service is not active yet.');
  final uid=session.userId;
  if(uid==null||session.idToken==null||session.anonymousShopper)throw StateError('Sign in to continue.');
  final token=await session.freshIdToken();
  if(uid!=session.userId||session.idToken==null)throw StateError('Your account changed. Reopen this page.');
  final remote=client??http.Client();
  try{
   final paymentAction=const ['order_paystack_checkout','order_paystack_verify'].contains(action);
   final bankingAction=const ['seller_bank_status','seller_bank_submit','seller_bank_list','seller_bank_proof_begin','seller_bank_proof_chunk'].contains(action);
   final request=http.Request('POST',Uri.parse(bankingAction?'$vpsCommerceEndpoint/banking':paymentAction?'$vpsCommerceEndpoint/payment':vpsCommerceEndpoint))
    ..headers.addAll({'Authorization':'Bearer '+token,'Content-Type':'application/json','Accept':'application/json'})
    ..body=jsonEncode({'action':action,'data':data});
   final result=await _decode(remote,request);
   if(uid!=session.userId||session.idToken==null||session.anonymousShopper)throw StateError('Your account changed. Reopen this page.');
   return result;
  }finally{if(client==null)remote.close();}
 }
}

/// Reads the existing GPS review state, or submits one on-site capture.
Future<String> ownerMapReview(ShopperSession session,String business,{
  Map<String,dynamic>? capture,http.Client? client,
}) async {
  final uid=session.userId;
  if(!vpsCommerceId(business)||uid==null||session.anonymousShopper||session.idToken==null){
    throw StateError('Sign in with the approved business account.');
  }
  final token=await session.freshIdToken();
  if(uid!=session.userId||session.idToken==null)throw StateError('Your account changed.');
  final remote=client??http.Client();
  try{
    final request=http.Request('POST',Uri.parse('$vpsCommerceEndpoint/location'))
      ..headers.addAll({'Authorization':'Bearer $token','Content-Type':'application/json','Accept':'application/json'})
      ..body=jsonEncode({'business':business,'capture':capture});
    final result=await _decode(remote,request);
    final state=result['state'];
    if(uid!=session.userId||session.idToken==null||result['registrationId']!=business||
        state is! String||!const {'capture_required','needs_correction','pending_review','not_required'}.contains(state)){
      throw StateError('Could not confirm the map review.');
    }
    return state;
  }finally{if(client==null)remote.close();}
}

Future<List<Map<String,dynamic>>> fetchVpsCommerceFeed(String kind,LatLng point,int radiusKm,{http.Client? client})async{
 if(!const ['catalogue','ads'].contains(kind)||!point.latitude.isFinite||!point.longitude.isFinite||
  point.latitude< -35||point.latitude> -22||point.longitude<16||point.longitude>34||radiusKm<1||radiusKm>20)throw const FormatException('Invalid commerce area');
 final uri=Uri.parse(vpsCommerceEndpoint+'/'+kind).replace(queryParameters:{
  'latitude':point.latitude.toStringAsFixed(7),'longitude':point.longitude.toStringAsFixed(7),'radius':(radiusKm*1000).toString(),if(kind=='catalogue')'version':'2'});
 final remote=client??http.Client();
 try{
  final r=await _decode(remote,http.Request('GET',uri)..headers['Accept']='application/json');
  final rows=r[kind=='catalogue'?'entries':'ads'];
  if(r['schema']!=(kind=='catalogue'?2:1)||rows is! List||rows.length>(kind=='catalogue'?50:8)||rows.any((v)=>v is! Map<String,dynamic>))throw const FormatException('Invalid commerce feed');
  return rows.cast<Map<String,dynamic>>();
 }finally{if(client==null)remote.close();}
}
