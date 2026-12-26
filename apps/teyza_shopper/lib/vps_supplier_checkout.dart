import 'dart:convert';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'dart:async';
import 'shopper_auth.dart';
import 'za_delivery_address.dart';
import 'shopper_design.dart';

const supplierCheckout160Enabled=bool.fromEnvironment('TEYZA_SUPPLIER_CHECKOUT_160',defaultValue:false);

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
  if(!supplierCheckout160Enabled||!_hex(id)||title.trim().isEmpty)return false;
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
/// Build 167 device QA only. Prices come from the selected public catalogue rows.
/// No supplier order, payment URL, live carrier or payment API is available here.
class VpsSupplierCheckout {
 final ShopperSession session;
 final http.Client? client;
 VpsSupplierCheckout(this.session,{this.client});
 String _key='';
 bool get configured=>_key.isNotEmpty;
 final offers=<String,({int price,String title,DateTime expiry})>{};
 void register(String id,int cents,String title,DateTime expiry){
   offers[id]=(price:cents,title:title,expiry:expiry);
 }
 void setKey(String value){_key=value.trim();last=null;}
 Map<String,dynamic>? last,paid,delivery;
 Future<bool> available()async=>true;
 Future<Map<String,dynamic>> call(String action,Map<String,dynamic> data)async{
  if(action=='checkout'){
   final q=last;
   if(q==null||q['quoteId']!=data['quoteId']||!DateTime.parse(q['expiresAt']).isAfter(DateTime.now())||
      jsonEncode(delivery)!=jsonEncode(data['address']))throw StateError('Recalculate your test total.');
   paid??={'amountCents':q['totalCents'],'currency':'ZAR','reference':'TEST-'+_uuid(),'state':'test_paid'};
   return {'payment':paid};
  }
  if(action!='quote'||data['supplierDataConsent']!=true)throw StateError('Test quote only.');
  if(!configured)throw StateError('Connect a Bob Go sandbox key first.');
  last=null;paid=null;
  final dest=data['address'] as Map<String,dynamic>;
  final items=<Map<String,dynamic>>[];
  var subtotal=0;
  for(final line in data['items']){
    final id=line['productId'] as String,n=line['quantity'] as int;
    final p=offers[id];
    if(p==null||p.price<=0||n<=0||!p.expiry.isAfter(DateTime.now()))throw StateError('Product price expired. Remove this item and add it again.');
    subtotal+=p.price*n;
    items.add({'sku':id,'description':p.title,'price':p.price/100,'quantity':n,
      'length_cm':25,'width_cm':18,'height_cm':8,'weight_kg':1});
  }
  if(items.isEmpty)throw StateError('Add a product first.');
  final request=http.Request('POST',Uri.https('api.sandbox.bobgo.co.za','/v2/rates-at-checkout'))
    ..followRedirects=false
    ..headers['Authorization']='Bearer '+_key
    ..headers['Content-Type']='application/json'
    ..body=jsonEncode({'collection_address':{'street_address':'1 Palm Boulevard','local_area':'Umhlanga Ridge','city':'Durban','zone':'KwaZulu-Natal','country':'ZA','code':'4319','type':'business'},
      'delivery_address':{'street_address':dest['line1'],'local_area':dest['suburb'],'city':dest['city'],'zone':dest['province'],'code':dest['postalCode'],'country':'ZA','type':dest['addressType']},
      'items':items,'order_total_price':subtotal/100,'delivery_type':['door']});
  final remote=client??http.Client();
  try{
    final res=await remote.send(request).timeout(const Duration(seconds:28));
    if(res.statusCode==401||res.statusCode==403)throw StateError('Bob Go rejected the test key. Check your sandbox account.');
    if(res.statusCode!=200)throw StateError('Sandbox rate unavailable. Check the address or try again.');
    final response=jsonDecode(await res.stream.bytesToString().timeout(const Duration(seconds:10)));
    final fees=<int>[];
    for(final row in response['rates']??[]){
      final price=row['total_price'];
      if(row['type']=='door'&&row['currency']=='ZAR'&&row['id'] is int&&row['id']>0&&
        row['service_code'].toString().startsWith('bobgo_')&&price is num&&price.isFinite&&price>0){
        final cents=(price*100).round();
        if(cents>0&&(price*100-cents).abs()<0.000001)fees.add(cents);
      }
    }
    if(fees.isEmpty)throw StateError('No sandbox door rate for this address. Check your suburb and postcode.');
    final fee=fees.reduce(min);
    final now=DateTime.now().toUtc();
    delivery=dest;
    last={'quoteId':_uuid(),'currency':'ZAR','subtotalCents':subtotal,'totalCents':subtotal+fee,'shippingCents':fee,
      'importCents':0,'postalCode':dest['postalCode'],'expiresAt':now.add(const Duration(minutes:5)).toIso8601String(),
      'estimatedArrivalFrom':now.toIso8601String(),'estimatedArrivalTo':now.toIso8601String()};
    return {'quote':last};
  }on TimeoutException{throw StateError('Bob Go took too long. Retry delivery.');}
  finally{if(client==null)remote.close();}
 }
}
const supplierProvinces=zaProvinces;

String _phone(String input){
 final digits=input.replaceAll(RegExp(r'[\s()-]'),'');
 if(RegExp(r'^0[1-9]\d{8}$').hasMatch(digits))return '+27${digits.substring(1)}';
 if(RegExp(r'^27[1-9]\d{8}$').hasMatch(digits))return '+$digits';
 return digits;
}
class SupplierCheckoutPage extends StatefulWidget{
 final SupplierCart cart;
 final VpsSupplierCheckout api;
 final ZaAddressSearch lookup;
 const SupplierCheckoutPage({super.key,required this.cart,required this.api,this.lookup=searchZaAddresses});
 @override State<SupplierCheckoutPage> createState()=>_SupplierCheckoutPageState();
}
class _SupplierCheckoutPageState extends State<SupplierCheckoutPage>{
 final controllers={for(final k in ['recipient','phone','line1','line2','suburb','city','postalCode'])k:TextEditingController()};
 String addressType='residential';
 bool pendingDelivery=false;
 String? province;
 String _requestId=_uuid(),state='',error='';
 SupplierCartQuote? quote;
 Map<String,dynamic>? quotedAddress;
 String? reference;
 late final String? uid=widget.api.session.userId;
 bool busy=false,dataConsent=false;
 bool get current=>mounted&&widget.api.session.userId==uid;
 @override void initState(){super.initState();
  controllers['recipient']!.text=widget.api.session.name?.trim()??'Test Shopper';
  controllers['phone']!.text=widget.api.session.phoneNumber?.trim()??'0821234567';
  widget.cart.addListener(_addressChanged);}
 @override void dispose(){_testKey.dispose();widget.cart.removeListener(_addressChanged);for(final c in controllers.values)c.dispose();super.dispose();}
 void _addressChanged(){if(mounted&&reference==null)setState((){pendingDelivery=false;quote=null;quotedAddress=null;error='';});}
 Map<String,dynamic> _address()=>{for(final e in controllers.entries)e.key:e.key=='phone'?_phone(e.value.text):e.value.text.trim(),'addressType':addressType,'province':province,'country':'ZA'};
 void _select(ZaAddress a){
  if(!current||busy||reference!=null)return;
  controllers['line1']!.text=a.street;
  controllers['suburb']!.text=a.suburb;
  controllers['city']!.text=a.city;
  controllers['postalCode']!.text=a.postcode;
  province=a.province;
  _addressChanged();
 }
 Widget _field(String id,String label,IconData icon,{TextInputType? type,String? hint,String? autofill})=>
  TextField(key:ValueKey('delivery-$id'),controller:controllers[id],enabled:!busy,
   onChanged:(_)=>_addressChanged(),textInputAction:TextInputAction.next,
   keyboardType:type,textCapitalization:TextCapitalization.words,
   autofillHints:autofill==null?null:[autofill],
   decoration:deliveryInput(label,icon,hint:hint));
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
  if(p['state']!='test_paid'||p['checkoutUrl']!=null)throw StateError('Only simulated payments are supported.');
  setState((){reference=p['reference'];state='test_paid';});
  widget.cart.clear();
 });
 final _testKey=TextEditingController();
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:widget.api.session,builder:(_,__)=>Scaffold(backgroundColor:Colors.white,appBar:AppBar(backgroundColor:TeyzaDesign.marketplaceBlue,foregroundColor:Colors.white,title:const Text('Test checkout')),body:!current?const Center(child:Text('Sign in again to continue.')):ListView(padding:const EdgeInsets.all(16),children:[
  if(reference==null)...[
   const Text('Bob Go sandbox',style:TextStyle(fontSize:21,fontWeight:FontWeight.w700,color:TeyzaDesign.forest)),
   const Text('No card or real order. Test rates use an Umhlanga origin and a sample parcel of 1 kg (25 × 18 × 8 cm) per unit.'),
   const SizedBox(height:12),
   if(!widget.api.configured)...[
     TextField(key:const ValueKey('test-key'),controller:_testKey,obscureText:true,enableSuggestions:false,autocorrect:false,enableIMEPersonalizedLearning:false,
      decoration:deliveryInput('Bob Go sandbox key',Icons.lock_outline)),
     const Text('Use a sandbox key only. Kept in memory until you disconnect or close the app.'),
     OutlinedButton(onPressed:(){
       if(_testKey.text.trim().isEmpty){ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Paste your sandbox key.')));return;}
       widget.api.setKey(_testKey.text);_testKey.clear();FocusScope.of(context).unfocus();_addressChanged();
     },child:const Text('Use sandbox key')),
   ]else TextButton(onPressed:busy?null:(){widget.api.setKey('');dataConsent=false;_addressChanged();},child:const Text('Disconnect sandbox key')),
   const Divider(),
   const Text('Your basket',style:TextStyle(fontSize:22,fontWeight:FontWeight.bold)),
  for(final item in widget.cart.items)ListTile(title:Text('${item.title} · ${_money(widget.api.offers[item.productId]?.price??0)}'),
   subtitle:Wrap(crossAxisAlignment:WrapCrossAlignment.center,children:[
    if(reference==null&&!busy)IconButton(tooltip:'Decrease quantity',onPressed:item.quantity>1?()=>widget.cart.setQuantity(item.productId,item.quantity-1):null,icon:const Icon(Icons.remove_circle_outline)),
    Text('Quantity: ${item.quantity}'),
    if(reference==null&&!busy)IconButton(tooltip:'Increase quantity',onPressed:()=>widget.cart.setQuantity(item.productId,item.quantity+1),icon:const Icon(Icons.add_circle_outline)),
    if(reference==null&&!busy)IconButton(tooltip:'Remove item',onPressed:()=>widget.cart.remove(item.productId),icon:const Icon(Icons.delete_outline)),
   ])),
  ],
  if(reference==null)...[
   const Text('South African delivery address',style:TextStyle(fontSize:18,fontWeight:FontWeight.bold)),
   const SizedBox(height:6),
   const Text('Start typing your street and suburb, then select a match or enter the details yourself.',
     style:TextStyle(color:TeyzaDesign.muted)),
   const SizedBox(height:16),
   _field('recipient','Full name',Icons.person_outline,autofill:AutofillHints.name),
   const SizedBox(height:12),
   _field('phone','Phone number',Icons.phone_outlined,type:TextInputType.phone,hint:'082 123 4567',autofill:AutofillHints.telephoneNumber),
   const SizedBox(height:12),
   DeliveryStreetField(controller:controllers['line1']!,enabled:!busy,lookup:widget.lookup,
    onEdited:_addressChanged,onSelected:_select),
   const SizedBox(height:12),
   _field('line2','Apartment, unit or complex (optional)',Icons.apartment_outlined,autofill:AutofillHints.streetAddressLine2),
   const SizedBox(height:12),
   _field('suburb','Suburb',Icons.location_on_outlined),
   const SizedBox(height:12),
   _field('city','City or town',Icons.location_city_outlined,autofill:AutofillHints.addressCity),
   const SizedBox(height:12),
   _field('postalCode','Postcode',Icons.markunread_mailbox_outlined,type:TextInputType.number,autofill:AutofillHints.postalCode),
   const SizedBox(height:12),
   DropdownButtonFormField<String>(key:ValueKey('delivery-province-$province'),
    initialValue:province,isExpanded:true,decoration:deliveryInput('Province',Icons.map_outlined),
    items:supplierProvinces.map((p)=>DropdownMenuItem(value:p,child:Text(p))).toList(),
    onChanged:busy?null:(p){if(p!=null){province=p;_addressChanged();}}),
   const SizedBox(height:12),
   DropdownButtonFormField<String>(initialValue:addressType,isExpanded:true,
    decoration:deliveryInput('Address type',Icons.home_work_outlined),
    items:const [DropdownMenuItem(value:'residential',child:Text('Residential')),DropdownMenuItem(value:'business',child:Text('Business'))],
    onChanged:busy?null:(v){if(v!=null){addressType=v;_addressChanged();}}),
   if(controllers['line1']!.text.trim().isNotEmpty) Padding(
     padding:const EdgeInsets.only(top:16),child:Container(
      decoration:BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(14),
       border:Border.all(color:TeyzaDesign.border)),padding:const EdgeInsets.all(14),
      child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
       const Text('Deliver to',style:TextStyle(color:TeyzaDesign.forest,fontWeight:FontWeight.bold)),
       const SizedBox(height:4),Text(_fullAddress,key:const ValueKey('delivery-summary'))]))),
   CheckboxListTile(value:dataConsent,onChanged:busy||!widget.api.configured?null:(v){
     setState((){dataConsent=v??false;pendingDelivery=false;quote=null;quotedAddress=null;error='';});
     if(dataConsent&&widget.cart.items.isNotEmpty)_quote();
   },title:const Text('Send my street address and basket to the Bob Go sandbox for a test delivery price.'),subtitle:const Text('Name, phone and unit stay on this phone. No supplier order will be placed.')),
   const SizedBox(height:16),
   if(busy&&quote==null)const LinearProgressIndicator(),
   if(dataConsent&&!busy&&(quote==null||!quote!.current))FilledButton(onPressed:busy||!dataConsent||widget.cart.items.isEmpty?null:_quote,style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,minimumSize:const Size(0,50)),child:Text(pendingDelivery?'Refresh delivery':'Calculate total')),
  ],
  if(reference!=null)...[
   const Icon(Icons.check_circle,color:TeyzaDesign.forest,size:58),
   const Text('Test payment successful',textAlign:TextAlign.center,style:TextStyle(fontSize:22,fontWeight:FontWeight.bold)),
   const Text('R0 charged. Manual fulfilment simulated. No order or delivery was created.',textAlign:TextAlign.center),
   const SizedBox(height:16),
  ],
  if(quote!=null)...[
   ListTile(title:const Text('Products'),trailing:Text(_money(quote!.subtotal))),
   ListTile(title:const Text('Delivery'),trailing:Text(_money(quote!.shipping))),
   ListTile(title:const Text('Total (ZAR)'),trailing:Text(_money(quote!.total),style:const TextStyle(fontWeight:FontWeight.bold))),
   if(reference==null)FilledButton(onPressed:busy?null:()=>quote!.current?_pay():_quote(),child:Text('Simulate payment • ${_money(quote!.total)}')),
  ],
  if(reference!=null)FilledButton(onPressed:()=>Navigator.of(context).pop(),child:const Text('Continue shopping')),
  if(busy)const LinearProgressIndicator(),
  if(error.isNotEmpty)Text(error,style:TextStyle(color:Theme.of(context).colorScheme.error)),
 ])));
}
