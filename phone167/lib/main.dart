import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:flutter/material.dart';
import 'routes.dart';

class TeyzaDesign {
 static const forest=Color(0xff0B5D4A),marketplaceBlue=Color(0xff003D49),
 border=Color(0xffcfdfdb), muted=Color(0xff506762);
}
class ShopperSession extends ChangeNotifier {
 String? userId='demo',name='Test Shopper',phoneNumber='0821234567';
 bool anonymousShopper=false;
}
const supplierCheckout160Enabled=true;
String _money(int cents)=>'R${(cents/100).toStringAsFixed(2)}';
String _uuid(){
 final r=Random.secure(), a=List<int>.generate(16,(_)=>r.nextInt(256));
 a[6]=(a[6]&15)|64;a[8]=(a[8]&63)|128;
 final s=a.map((v)=>v.toRadixString(16).padLeft(2,'0')).join();
 return '${s.substring(0,8)}-${s.substring(8,12)}-${s.substring(12,16)}-${s.substring(16,20)}-${s.substring(20)}';
}
bool _hex(dynamic x)=>x is String&&RegExp(r'^[a-f0-9]{64}$').hasMatch(x);
bool _id(dynamic x)=>x is String&&RegExp(r'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$').hasMatch(x);
class SupplierCartLine{
 final String productId,title;
 final int quantity;
 const SupplierCartLine(this.productId,this.title,this.quantity);
 Map<String,dynamic> get request=>{'productId':productId,'quantity':quantity};
}
class SupplierCart extends ChangeNotifier{
 final ShopperSession session;
 final Map<String,SupplierCartLine> _rows={};
 String? _uid;
 SupplierCart(this.session){_uid=session.userId;session.addListener(_sessionChanged);}
 void _sessionChanged(){if(_uid!=session.userId||session.anonymousShopper){_uid=session.userId;_rows.clear();notifyListeners();}}
 List<SupplierCartLine> get items=>List.unmodifiable(_rows.values);
 int get count=>_rows.values.fold(0,(sum,row)=>sum+row.quantity);
 bool add(String id,String title){
  if(!supplierCheckout160Enabled||!_hex(id)||title.trim().isEmpty||session.userId==null||session.anonymousShopper)return false;
  // Reopening checkout must not change the selected quantity.
  if(_rows.containsKey(id))return true;
  _rows[id]=SupplierCartLine(id,title,1);notifyListeners();return true;
 }
 void setQuantity(String id,int quantity){
  final row=_rows[id];
  if(row==null||quantity<1||quantity==row.quantity)return;
  _rows[id]=SupplierCartLine(id,row.title,quantity);
  notifyListeners();
 }
 void remove(String id){_rows.remove(id);notifyListeners();}
 void clear(){_rows.clear();notifyListeners();}
 @override void dispose(){session.removeListener(_sessionChanged);super.dispose();}
}
class SupplierCartQuote{
 final String id,postalCode,from,to;
 final int subtotal,shipping,imports,total;
 final DateTime expiresAt;
 const SupplierCartQuote({required this.id,required this.postalCode,required this.from,required this.to,required this.subtotal,required this.shipping,required this.imports,required this.total,required this.expiresAt});
 static SupplierCartQuote parse(dynamic v){
  if(v is! Map||!_id(v['quoteId'])||v['currency']!='ZAR'||v['postalCode'] is! String||!RegExp(r'^\d{4}$').hasMatch(v['postalCode'])||
   v['estimatedArrivalFrom'] is! String||v['estimatedArrivalTo'] is! String||v['expiresAt'] is! String)throw const FormatException('Invalid quote');
  final subtotal=v['subtotalCents'],shipping=v['shippingCents'],imports=v['importCents'],total=v['totalCents'];
  final expiry=DateTime.tryParse(v['expiresAt']),from=DateTime.tryParse(v['estimatedArrivalFrom']),to=DateTime.tryParse(v['estimatedArrivalTo']);
  if(subtotal is! int||shipping is! int||imports is! int||total is! int||subtotal<=0||shipping<0||imports<0||total!=subtotal+shipping+imports||total>9007199254740991||
   expiry==null||!expiry.isAfter(DateTime.now().toUtc())||expiry.difference(DateTime.now().toUtc())>const Duration(minutes:15)||from==null||to==null||to.isBefore(from))throw const FormatException('Invalid quote');
  return SupplierCartQuote(id:v['quoteId'],postalCode:v['postalCode'],from:v['estimatedArrivalFrom'],to:v['estimatedArrivalTo'],subtotal:subtotal,shipping:shipping,imports:imports,total:total,expiresAt:expiry);
 }
 bool get current=>expiresAt.isAfter(DateTime.now().toUtc());
}

const zaProvinces = ['Eastern Cape', 'Free State', 'Gauteng', 'KwaZulu-Natal',
  'Limpopo', 'Mpumalanga', 'Northern Cape', 'North West', 'Western Cape'];

class ZaAddress {
  final String street, suburb, city, postcode;
  final String? province;
  const ZaAddress({required this.street, required this.suburb, required this.city,
    required this.postcode, required this.province});

  String get area => [suburb,city,province ?? '',postcode,'South Africa']
      .where((s) => s.isNotEmpty).toSet().join(', ');
  String get full => '$street, $area';

}
InputDecoration deliveryInput(String label, IconData icon, {String? hint}) =>
  InputDecoration(labelText:label,hintText:hint,filled:true,fillColor:Colors.white,
    prefixIcon:Icon(icon,color:TeyzaDesign.forest,size:21),
    enabledBorder:OutlineInputBorder(borderRadius:BorderRadius.circular(13),
      borderSide:const BorderSide(color:Color(0xFFD2DEDA))),
    border:OutlineInputBorder(borderRadius:BorderRadius.circular(13)),
    focusedBorder:OutlineInputBorder(borderRadius:BorderRadius.circular(13),
      borderSide:const BorderSide(color:TeyzaDesign.forest,width:1.6)));



// Isolated QA transport. The only network operation is a sandbox rate enquiry.
class VpsSupplierCheckout {
 final ShopperSession session;
 VpsSupplierCheckout(this.session);
 String key='';
 Map<String,dynamic>? last,paid,delivery;
 Future<bool> available() async=>true;
 Future<int> online(Map dest,int n) async {
  final client=HttpClient()..connectionTimeout=const Duration(seconds:8);
  try{
    final req=await client.postUrl(Uri.https('api.sandbox.bobgo.co.za','/v2/rates-at-checkout'));
    req.followRedirects=false;
    req.headers.set('Authorization','Bearer $key');
    req.headers.contentType=ContentType.json;
    req.write(jsonEncode({
      'collection_address':{'street_address':'1 Palm Boulevard','local_area':'Umhlanga Ridge','city':'Durban','zone':'KwaZulu-Natal','country':'ZA','code':'4319','type':'business'},
      'delivery_address':{'street_address':dest['line1'],'local_area':dest['suburb'],'city':dest['city'],'zone':dest['province'],'code':dest['postalCode'],'country':'ZA','type':'business'},
      'items':[{'description':'Key 0','sku':'G0','quantity':n,'price':409,'length_cm':25,'width_cm':18,'height_cm':8,'weight_kg':1}],
      'order_total_price':n*409,'delivery_type':['door']
    }));
    final res=await req.close().timeout(const Duration(seconds:20));
    if(res.statusCode!=200)throw StateError('Bob Go declined the sandbox request. Check the test key.');
    final data=jsonDecode(await utf8.decoder.bind(res).join().timeout(const Duration(seconds:10)));
    final costs=<int>[];
    for(final row in data['rates']??[]){
      final price=row['total_price'];
      if(row['type']=='door'&&row['currency']=='ZAR'&&row['id'] is int&&row['id']>0&&
         row['service_code'].toString().startsWith('bobgo_')&&price is num&&price.isFinite&&price>0){
        final cents=(price*100).round();
        if(cents>0&&(price*100-cents).abs()<0.000001)costs.add(cents);
      }
    }
    if(costs.isEmpty)throw StateError('No door service returned. Try another destination.');
    return costs.reduce(min);
  }finally{client.close(force:true);}
 }
 Future<Map<String,dynamic>> call(String action,Map<String,dynamic> data)async{
   if(action=='quote'){
     last=null;paid=null;
     final n=data['items'].single['quantity'] as int;
     final dest=routeData.singleWhere((d)=>d['postalCode']==data['address']['postalCode']);
     if(n<1||n>3||data['supplierDataConsent']!=true)throw StateError('Select a test basket.');
     final fee=key.isEmpty?(dest['fees'] as List)[n-1] as int:await online(dest,n);
     final now=DateTime.now().toUtc();
     delivery=data['address'];
     last={'quoteId':_uuid(),'postalCode':dest['postalCode'],'currency':'ZAR','subtotalCents':40900*n,'shippingCents':fee,
       'importCents':0,'totalCents':40900*n+fee,'estimatedArrivalFrom':now.add(const Duration(days:2)).toIso8601String(),
       'estimatedArrivalTo':now.add(const Duration(days:3)).toIso8601String(),'expiresAt':now.add(const Duration(minutes:10)).toIso8601String()};
     return {'quote':last};
   }
   if(action=='checkout'&&last!=null&&last!['quoteId']==data['quoteId']&&jsonEncode(data['address'])==jsonEncode(delivery)){
      paid??={'amountCents':last!['totalCents'],'currency':'ZAR','reference':'TEST-'+_uuid(),'state':'test_paid'};
      return {'payment':paid};
   }
   if(action=='verify'&&paid!=null&&data['reference']==paid!['reference'])return {'payment':paid};
   throw StateError('Start a fresh test.');
 }
}

String _phone(String input){
 final digits=input.replaceAll(RegExp(r'[\s()-]'),'');
 if(RegExp(r'^0[1-9]\d{8}$').hasMatch(digits))return '+27${digits.substring(1)}';
 if(RegExp(r'^27[1-9]\d{8}$').hasMatch(digits))return '+$digits';
 return digits;
}
class SupplierCheckoutPage extends StatefulWidget{
 final SupplierCart cart;
 final VpsSupplierCheckout api;

 const SupplierCheckoutPage({super.key,required this.cart,required this.api});
 @override State<SupplierCheckoutPage> createState()=>_SupplierCheckoutPageState();
}
class _SupplierCheckoutPageState extends State<SupplierCheckoutPage>{
 final controllers={for(final k in ['recipient','phone','line1','line2','suburb','city','postalCode'])k:TextEditingController()};
 String addressType='business';
 int index=0;
 bool pendingDelivery=false;
 String? province;
 String _requestId=_uuid(),state='',error='';
 SupplierCartQuote? quote;
 Map<String,dynamic>? quotedAddress;
 String? reference;
 late final String? uid=widget.api.session.userId;
 bool busy=false,dataConsent=false;
 bool get current=>mounted&&uid!=null&&widget.api.session.userId==uid&&!widget.api.session.anonymousShopper;
 @override void initState(){super.initState();
  controllers['recipient']!.text=widget.api.session.name?.trim()??'';
  controllers['phone']!.text=widget.api.session.phoneNumber?.trim()??'';
  widget.cart.addListener(_addressChanged);_setAddress();}
 @override void dispose(){widget.cart.removeListener(_addressChanged);for(final c in controllers.values)c.dispose();super.dispose();}
 void _addressChanged(){if(mounted&&reference==null)setState((){pendingDelivery=false;quote=null;quotedAddress=null;error='';});}
 Map<String,dynamic> _address()=>{for(final e in controllers.entries)e.key:e.key=='phone'?_phone(e.value.text):e.value.text.trim(),'addressType':addressType,'province':province,'country':'ZA'};
 void _setAddress(){
  final dest=routeData[index];
  for(final k in ['line1','city','suburb','postalCode']){controllers[k]!.text=dest[k] as String;}
  province=dest['province'] as String;
 }
 String get _fullAddress=>[
  for(final id in ['line2','line1','suburb','city'])controllers[id]!.text.trim(),
  province??'',controllers['postalCode']!.text.trim(),'South Africa'
 ].where((s)=>s.isNotEmpty).join(', ');
 Future<void> _run(Future<void> Function() fn)async{
  if(!current||busy)return;
  setState((){busy=true;error='';});
  try{await fn();}catch(e){if(current)setState(()=>error=e is StateError?e.message.toString():'Could not complete supplier checkout.');}
  finally{if(current)setState(()=>busy=false);}
 }
 Future<void> _quote()async=>_run(()async{
  if(!dataConsent)throw StateError('Confirm delivery data sharing before checking the quote.');
  final fields=_address();
  if(province==null||fields['postalCode']=='0000'||!RegExp(r'^\+27[1-9]\d{8}$').hasMatch(fields['phone'])||
      !RegExp(r'^\d{4}$').hasMatch(fields['postalCode'])||
      ['recipient','suburb','city'].any((k)=>fields[k].length<2)||fields['line1'].length<3){
   throw StateError('Enter your name, phone, street, suburb, city, province and four-digit postcode.');
  }
  if(!await widget.api.available())throw StateError('Supplier checkout is not available yet.');
  if(!current)return;
  setState((){quote=null;quotedAddress=null;});
  final a=_address(),items=widget.cart.items.map((i)=>i.request).toList();
  final r=await widget.api.call('quote',{'items':items,'address':a,'supplierDataConsent':true});
  if(!current||jsonEncode(a)!=jsonEncode(_address())||jsonEncode(items)!=jsonEncode(widget.cart.items.map((i)=>i.request).toList()))return;
  if(r['quote'] is Map && r['quote']['pendingDelivery']==true){
   setState((){pendingDelivery=true;quote=null;quotedAddress=null;});
   return;
  }
  final q=SupplierCartQuote.parse(r['quote']);
  if(q.imports!=0||q.postalCode!=a['postalCode'])throw StateError('Delivery quote does not match your address.');
  setState((){pendingDelivery=false;quote=q;quotedAddress=a;_requestId=_uuid();});
 });
 Future<void> _pay()async=>_run(()async{
  final q=quote,a=quotedAddress;if(q==null||a==null||!q.current||jsonEncode(a)!=jsonEncode(_address()))throw StateError('Request a fresh delivery quote.');
  if(!dataConsent||!await widget.api.available()||!current||!q.current||quote!=q)throw StateError('Check your basket and request a fresh quote.');
  final r=await widget.api.call('checkout',{'quoteId':q.id,'requestId':_requestId,'address':a});
  if(!current)return;
  final p=r['payment'];if(p is! Map||p['amountCents']!=q.total||p['currency']!='ZAR'||p['reference'] is! String)throw const FormatException('Invalid payment');
  if(p['checkoutUrl']!=null)throw StateError('Payment links are disabled.');
  setState((){reference=p['reference'];state=p['state']?.toString()??'';});
  await _verifyTest();
 });
 Future<void> _verifyTest()async{
  if(reference==null)return;
  final r=await widget.api.call('verify',{'reference':reference});
  if(!current)return;
  final p=r['payment'];if(p is! Map||p['reference']!=reference||p['currency']!='ZAR'||p['amountCents']!=quote?.total)throw const FormatException('Invalid payment state');
  setState(()=>state=p['state']?.toString()??'');
  if(state!='test_paid')throw StateError('Simulation failed.');
 }

 void refresh(){
   _addressChanged();
   if(dataConsent)_quote();
 }
 Future<void> changeMode()async{
   if(widget.api.key.isNotEmpty){widget.api.key='';refresh();return;}
   final c=TextEditingController();
   final token=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
     title:const Text('Direct sandbox rates'),
     content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
      const Text('Optional. Use only a Bob Go sandbox key. It stays in memory until you switch back or close the app. Only the sample route and parcel are sent.'),
      TextField(controller:c,obscureText:true,enableSuggestions:false,autocorrect:false,decoration:const InputDecoration(labelText:'Sandbox key'))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),
       FilledButton(onPressed:()=>Navigator.pop(ctx,c.text.trim()),child:const Text('Connect'))]));
   c.clear();
   if(!mounted||token==null||token.isEmpty)return;
   widget.api.key=token;refresh();
 }
 Widget line(String label,int amount,{bool bold=false})=>Padding(padding:const EdgeInsets.symmetric(vertical:5),child:Row(children:[
   Expanded(child:Text(label)),Text(_money(amount),style:TextStyle(fontWeight:FontWeight.w700,fontSize:bold?21:16))]));
 @override Widget build(BuildContext context){
  final item=widget.cart.items.single, n=item.quantity,done=reference!=null;
  final direct=widget.api.key.isNotEmpty;
  return Scaffold(backgroundColor:Colors.white,appBar:AppBar(backgroundColor:TeyzaDesign.marketplaceBlue,foregroundColor:Colors.white,
    title:const Text('Teyza  /  Checkout'),actions:[const Padding(padding:EdgeInsets.only(right:16),child:Text('TEST  167',style:TextStyle(color:Color(0xffffdc70),fontWeight:FontWeight.bold)))]),
   body:SafeArea(child:ListView(padding:const EdgeInsets.all(18),children:[
    Container(padding:const EdgeInsets.all(14),decoration:BoxDecoration(color:const Color(0xffe6f6ed),borderRadius:BorderRadius.circular(14)),
    child:Text(done?'Test payment successful • R0 charged':'Sandbox only • No real payment or order',style:const TextStyle(color:TeyzaDesign.forest,fontWeight:FontWeight.bold))),
    if(!done)...[
     const SizedBox(height:20),Text('Your basket',style:Theme.of(context).textTheme.titleLarge),
     const SizedBox(height:8),const Text('Sample parcel  •  R409.00 each  •  1 kg'),
     Row(children:[IconButton(tooltip:'Decrease quantity',onPressed:busy||n<=1?null:(){widget.cart.setQuantity(item.productId,n-1);refresh();},icon:const Icon(Icons.remove_circle_outline)),
      Text('$n'),IconButton(tooltip:'Increase quantity',onPressed:busy||n>=3?null:(){widget.cart.setQuantity(item.productId,n+1);refresh();},icon:const Icon(Icons.add_circle_outline)),
      const Spacer(),Text('$n kg',style:const TextStyle(fontWeight:FontWeight.bold))]),
     const Divider(),const SizedBox(height:8),Text('Delivery',style:Theme.of(context).textTheme.titleLarge),
     const Text('From Umhlanga Ridge, Durban'),const SizedBox(height:12),
     DropdownButtonFormField<int>(key:ValueKey(index),initialValue:index,isExpanded:true,
      decoration:deliveryInput('Sample destination',Icons.place_outlined),
      items:[for(int i=0;i<routeData.length;i++)DropdownMenuItem(value:i,child:Text(routeData[i]['city'].toString()))],
      onChanged:busy?null:(v){if(v!=null){index=v;_setAddress();refresh();}}),
     const SizedBox(height:8),Text(_fullAddress),
     const SizedBox(height:12),
     Text(direct?'Bob Go • Direct sandbox API':'Bob Go • Saved sandbox rates from this build',style:const TextStyle(fontWeight:FontWeight.w600,color:TeyzaDesign.forest)),
     Align(alignment:Alignment.centerLeft,child:TextButton(onPressed:busy?null:changeMode,child:Text(direct?'Disconnect and use saved rates':'Use a sandbox key instead'))),
     CheckboxListTile(contentPadding:EdgeInsets.zero,controlAffinity:ListTileControlAffinity.leading,value:dataConsent,
       onChanged:busy?null:(v){dataConsent=v??false;refresh();},title:const Text('Calculate delivery for this test basket')),
    ]else ...[
       const SizedBox(height:24),const Icon(Icons.check_circle_rounded,size:56,color:TeyzaDesign.forest),
       const SizedBox(height:12),Text('Manual fulfilment simulated',style:Theme.of(context).textTheme.titleLarge),
       const Text('This receipt exists on this screen only. No supplier or courier was contacted to fulfil the order.'),
       const SizedBox(height:14),Text(_fullAddress),Text(reference!,style:Theme.of(context).textTheme.bodySmall)
    ],
    const Divider(),line('Products',40900*n),
    if(busy)const LinearProgressIndicator(),
    if(error.isNotEmpty)Text(error,style:const TextStyle(color:Colors.red)),
    if(quote!=null)...[
     line('Door delivery',quote!.shipping),line('Total (ZAR)',quote!.total,bold:true),
     const SizedBox(height:14),FilledButton(onPressed:busy?null:done?(){
       setState((){reference=null;quote=null;dataConsent=false;error='';state='';quotedAddress=null;});
     }:_pay,child:Text(done?'Start another test':'Simulate payment • ${_money(quote!.total)}'))
    ],
    if(!busy&&!done&&dataConsent&&(error.isNotEmpty||quote==null))OutlinedButton(onPressed:refresh,child:const Text('Recalculate delivery')),
    const SizedBox(height:28)
   ])));
 }
}
Widget sandboxApp(){
 final session=ShopperSession();
 final cart=SupplierCart(session);
 final id=List.filled(64,'b').join();
 cart.add(id,'Sample parcel');cart.setQuantity(id,2);
 return MaterialApp(debugShowCheckedModeBanner:false,theme:ThemeData(
   colorScheme:ColorScheme.fromSeed(seedColor:TeyzaDesign.forest,primary:TeyzaDesign.forest),
   filledButtonTheme:const FilledButtonThemeData(style:ButtonStyle(minimumSize:WidgetStatePropertyAll(Size(0,52))))),
   home:SupplierCheckoutPage(cart:cart,api:VpsSupplierCheckout(session)));
}
void main()=>runApp(sandboxApp());
