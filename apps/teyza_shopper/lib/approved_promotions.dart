import 'dart:convert';
import 'package:http/http.dart' as http;

class ApprovedPromotion {
 final int regular,sale;
 final DateTime until;
 const ApprovedPromotion(this.regular,this.sale,this.until);
 int get percent=>((regular-sale)*100)~/regular;
 bool applies(int price,DateTime now)=>regular==price&&sale>0&&sale<regular&&until.isAfter(now);
}

Map<String,ApprovedPromotion> readPromotions(dynamic data,DateTime now){
 final result=<String,ApprovedPromotion>{};
 if(data is! Map||data['schema']!=169||data['currency']!='ZAR'||data['entries'] is! List)return result;
 final start=DateTime.tryParse(data['generatedAt'].toString()),end=DateTime.tryParse(data['validUntil'].toString());
 if(start==null||end==null||start.isAfter(now)||!end.isAfter(now)||end.difference(start)>const Duration(minutes:10))return result;
 for(final row in data['entries']){
  if(row is! Map||row['marginVerified']!=true)continue;
  final id=row['id'],regular=row['regular'],sale=row['sale'];
  if(id is! String||!RegExp(r'^[a-f0-9]{64}$').hasMatch(id)||regular is! int||sale is! int||sale<=0||regular<=sale||regular>10000000)continue;
  if(result.containsKey(id))return {};
  result[id]=ApprovedPromotion(regular,sale,end);
 }
 return result;
}

Future<Map<String,ApprovedPromotion>> fetchPromotions([http.Client? client])async{
 final c=client??http.Client();
 try{
  final req=http.Request('GET',Uri.https('teyza.co.za','/api/teyza-promotions-169.json'))
    ..followRedirects=false..headers['Cache-Control']='no-cache';
  final r=await c.send(req).timeout(const Duration(seconds:5));
  if(r.statusCode!=200)return {};
  final bytes=<int>[];
  await for(final chunk in r.stream.timeout(const Duration(seconds:4))){
    if(bytes.length+chunk.length>3000000)return {};
    bytes.addAll(chunk);
  }
  return readPromotions(jsonDecode(utf8.decode(bytes)),DateTime.now().toUtc());
 }catch(_){return {};}
 finally{if(client==null)c.close();}
}

// A guest discount alone never reduces the Teyza price.
int verifiedUnitPrice(int regular,int guest,ApprovedPromotion? promo,DateTime now){
 if(guest>regular)throw StateError('Supplier price increased. Refresh the shop before continuing.');
 return promo!=null&&promo.applies(regular,now)&&promo.sale==guest?guest:regular;
}
