import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const markets = <String,(String,String)>{
 'ZA':('South Africa','ZAR'),'BW':('Botswana','BWP'),'SZ':('Eswatini','SZL'),
 'GH':('Ghana','GHS'),'KE':('Kenya','KES'),'LS':('Lesotho','LSL'),
 'MZ':('Mozambique','MZN'),'NA':('Namibia','NAD'),'NG':('Nigeria','NGN'),
 'ZM':('Zambia','ZMW'),'ZW':('Zimbabwe','USD'),'GB':('United Kingdom','GBP'),
 'US':('United States','USD'),'AU':('Australia','AUD'),'CA':('Canada','CAD'),
 'DE':('Germany','EUR'),'FR':('France','EUR'),'IN':('India','INR'),
 'AE':('United Arab Emirates','AED'),'UG':('Uganda','UGX'),'TZ':('Tanzania','TZS'),
};
const marketUrl='https://teyza.co.za/api/markets178';
final selectedMarket=ValueNotifier<String>('ZA');
bool canShop(String code)=>code=='ZA';
bool marketRunning=false;
Future<void> startMarkets()async{
 marketRunning=true;
 final locale=WidgetsBinding.instance.platformDispatcher.locale.countryCode;
 String? saved;
 try{saved=(await SharedPreferences.getInstance()).getString('shop.market178');}catch(_){}
 final code=saved??locale;
 selectedMarket.value=code!=null&&markets.containsKey(code)?code:'ZA';
}
Future<void> chooseMarket(BuildContext context)async{
 final picked=await showModalBottomSheet<String>(context:context,useSafeArea:true,isScrollControlled:true,
  builder:(ctx)=>FractionallySizedBox(heightFactor:.82,child:Column(children:[
   const ListTile(title:Text('Choose your shopping country'),subtitle:Text('Checkout and delivery are available in South Africa only.')),
   Expanded(child:ListView(children:[for(final e in markets.entries)
    ListTile(title:Text(e.value.$1),subtitle:Text(e.key=='ZA'?'Shop and order':'Browse only'),trailing:Text(e.value.$2),
     selected:e.key==selectedMarket.value,onTap:()=>Navigator.pop(ctx,e.key))]))
  ])));
 if(picked==null)return;
 selectedMarket.value=picked;
 try{await (await SharedPreferences.getInstance()).setString('shop.market178',picked);}catch(_){}
}
class MarketButton extends StatelessWidget{
 const MarketButton({super.key});
 @override Widget build(BuildContext context)=>TextButton.icon(onPressed:()=>chooseMarket(context),
 style:TextButton.styleFrom(foregroundColor:Colors.white),icon:const Icon(Icons.public,size:19),label:Text(selectedMarket.value));
}
Future<Map<String,dynamic>> marketRequest(String path, Map<String,String> payload)async{
 final response=await http.post(Uri.parse('$marketUrl/$path'),headers:{'Content-Type':'application/json'},body:jsonEncode(payload)).timeout(const Duration(seconds:9));
 if(response.statusCode!=200)throw StateError('Market service unavailable');
 final result=jsonDecode(response.body) as Map<String,dynamic>;
 if(result['ok']!=true)throw StateError('Request declined');
 return result;
}
Future<void> recordDemand(String code,String product,String event)async{
 if(!marketRunning||selectedMarket.value!=code)return;
 try{await marketRequest('demand',{'country':code,'product':product,'event':event});}catch(_){}
}
String estimatedPrice(int cents,String currency,num? rate){
 if(rate==null||!rate.isFinite||rate<=0)return 'ZAR '+(cents/100).toStringAsFixed(2);
 return '≈ $currency '+(cents*rate/100).toStringAsFixed(currency=='UGX'?0:2);
}

class JoinList extends StatefulWidget{
 final String code;
 final String? product;
 const JoinList(this.code,{this.product,super.key});
 @override State<JoinList> createState()=>_JoinListState();
}
class _JoinListState extends State<JoinList>{
 final email=TextEditingController();
 bool agreed=false, busy=false, seller=false;
 String? error;
 @override void dispose(){email.dispose();super.dispose();}
 Future<void> join()async{
  if(!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email.text.trim())){setState(()=>error='Enter a valid email address.');return;}
  setState((){busy=true;error=null;});
  try{
   await marketRequest('join',{'country':widget.code,'email':email.text.trim(),'role':seller?'business':'shopper','consent':'launch178',if(widget.product!=null)'product':widget.product!});
   if(mounted)Navigator.pop(context,true);
  }catch(_){if(mounted)setState((){busy=false;error='We could not confirm your place. Please retry.';});}
 }
 @override Widget build(BuildContext context)=>AlertDialog(title:Text('Join the '+markets[widget.code]!.$1+' waiting list'),
 content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
  TextField(controller:email,maxLength:254,keyboardType:TextInputType.emailAddress,decoration:const InputDecoration(labelText:'Email address')),
  CheckboxListTile(value:seller,onChanged:busy?null:(v)=>setState(()=>seller=v!),title:const Text('I want to list a business')),
  CheckboxListTile(value:agreed,onChanged:busy?null:(v)=>setState(()=>agreed=v!),title:const Text('Email me when Teyza launches here.')),
  const Text('We keep your email, country, role and selected product for launch updates for up to 12 months. To leave, email support@teyza.co.za.'),
  if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))
 ])),actions:[TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Close')),FilledButton(onPressed:busy||!agreed?null:join,child:Text(busy?'Joining…':'Join waiting list'))]);
}
