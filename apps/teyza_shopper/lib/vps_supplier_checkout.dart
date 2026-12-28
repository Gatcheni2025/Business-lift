import 'markets.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:url_launcher/url_launcher.dart';
import 'shopper_auth.dart';
import 'za_delivery_address.dart';
import 'shopper_design.dart';

const supplierCheckout160Enabled=bool.fromEnvironment('TEYZA_SUPPLIER_CHECKOUT_160',defaultValue:false);
// Only the versioned, authenticated server quote can authorize payment.
// A separate public server capability controls quote vs checkout availability.
const supplierQuoteSchema=173;
const supplierCheckoutEndpoint='https://teyza.co.za/api/commerce/v1/supplier-checkout';
String _money(int cents)=>'R${(cents/100).toStringAsFixed(2)}';
String _uuid(){
 final r=Random.secure(), a=List<int>.generate(16,(_)=>r.nextInt(256));
 a[6]=(a[6]&15)|64;a[8]=(a[8]&63)|128;
 final s=a.map((v)=>v.toRadixString(16).padLeft(2,'0')).join();
 return '${s.substring(0,8)}-${s.substring(8,12)}-${s.substring(12,16)}-${s.substring(16,20)}-${s.substring(20)}';
}
bool _hex(dynamic x)=>x is String&&RegExp(r'^[a-f0-9]{64}$').hasMatch(x);
bool _id(dynamic x)=>x is String&&RegExp(r'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$').hasMatch(x);
Uri? supplierHostedCheckout(dynamic value){
 if(value is! String)return null;
 final u=Uri.tryParse(value);
 if(u==null||u.scheme!='https'||u.host!='checkout.paystack.com'||u.port!=443||u.userInfo.isNotEmpty||u.hasQuery||u.hasFragment||
   !RegExp(r'^/[A-Za-z0-9_-]+$').hasMatch(u.path))return null;
 return u;
}
class SupplierCartLine{
 final String productId,title;
 final String? imageUrl;
 final int quantity;
 final int? approvedUnitCents;
 final DateTime? approvalUntil;
 const SupplierCartLine(this.productId,this.title,this.quantity,{this.imageUrl,this.approvedUnitCents,this.approvalUntil});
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
 int? get approvedSubtotal {
  if(_rows.isEmpty||_rows.values.any((row)=>row.approvedUnitCents==null||row.approvalUntil?.isAfter(DateTime.now())!=true))return null;
  return _rows.values.fold<int>(0,(sum,row)=>sum+row.approvedUnitCents!*row.quantity);
 }
 bool add(String id,String title,{String? imageUrl,int? approvedUnitCents,DateTime? approvalUntil}){
  if(!supplierCheckout160Enabled||!_hex(id)||title.trim().isEmpty||session.userId==null||session.anonymousShopper)return false;
  if((approvedUnitCents==null)!=(approvalUntil==null)||approvedUnitCents!=null&&(approvedUnitCents<=0||!approvalUntil!.isAfter(DateTime.now())))return false;
  // Reopening checkout must not change quantity, but a deliberate selection
  // may refresh the item's approved price/expiry.
  final old=_rows[id];
  if(old!=null&&old.approvedUnitCents==approvedUnitCents&&old.approvalUntil==approvalUntil)return true;
  _rows[id]=SupplierCartLine(id,title,old?.quantity??1,imageUrl:imageUrl,approvedUnitCents:approvedUnitCents,approvalUntil:approvalUntil);
  notifyListeners();return true;
 }
 void setQuantity(String id,int quantity){
  final row=_rows[id];
  if(row==null||quantity<1||quantity==row.quantity)return;
  _rows[id]=SupplierCartLine(id,row.title,quantity,imageUrl:row.imageUrl,approvedUnitCents:row.approvedUnitCents,approvalUntil:row.approvalUntil);
  notifyListeners();
 }
 void remove(String id){_rows.remove(id);notifyListeners();}
 void clear(){_rows.clear();notifyListeners();}
 @override void dispose(){session.removeListener(_sessionChanged);super.dispose();}
}
class SupplierQuotedLine {
 final String productId,title;
 final int quantity,regularUnitCents,approvedUnitCents,lineTotalCents;
 const SupplierQuotedLine(this.productId,this.title,this.quantity,this.regularUnitCents,this.approvedUnitCents,this.lineTotalCents);
}
bool _safeCents(dynamic value,{bool positive=false})=>value is int&&value>=(positive?1:0)&&value<=9007199254740991;
DateTime? _deliveryDay(dynamic value){
 if(value is! String||!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(value))return null;
 final d=DateTime.tryParse(value+'T00:00:00Z');
 return d!=null&&d.toIso8601String().substring(0,10)==value?d:null;
}
class SupplierCartQuote{
 final String id,postalCode,from,to,deliveryService,rateBasis;
 final String? paymentBlockReason;
 final int subtotal,shipping,imports,total;
 final bool payable;
 final DateTime expiresAt;
 final List<SupplierQuotedLine> items;
 const SupplierCartQuote({required this.id,required this.postalCode,required this.from,required this.to,required this.subtotal,required this.shipping,required this.imports,required this.total,required this.expiresAt,required this.items,required this.deliveryService,required this.rateBasis,required this.payable,this.paymentBlockReason});
 static SupplierCartQuote parse(dynamic v,{required List<SupplierCartLine> expectedItems}){
  if(v is! Map||v['quoteSchema']!=supplierQuoteSchema||!_id(v['quoteId'])||v['currency']!='ZAR'||v['postalCode'] is! String||!RegExp(r'^\d{4}$').hasMatch(v['postalCode'])||
   v['estimatedArrivalFrom'] is! String||v['estimatedArrivalTo'] is! String||v['expiresAt'] is! String||v['items'] is! List||v['payable'] is! bool||
   v['deliveryService'] is! String||v['deliveryService'].trim().isEmpty||v['deliveryService'].length>300||
   !['supplier_guest_cart','supplier_approved_account'].contains(v['rateBasis']))throw const FormatException('Invalid supplier quote');
  final subtotal=v['subtotalCents'],shipping=v['shippingCents'],imports=v['importCents'],total=v['totalCents'];
  final expiry=DateTime.tryParse(v['expiresAt']),from=_deliveryDay(v['estimatedArrivalFrom']),to=_deliveryDay(v['estimatedArrivalTo']);
  final now=DateTime.now().toUtc();
  if(!_safeCents(subtotal,positive:true)||!_safeCents(shipping)||imports!=0||!_safeCents(total,positive:true)||total!=subtotal+shipping||
   expiry==null||!expiry.isAfter(now)||expiry.difference(now)>const Duration(minutes:15)||from==null||to==null||to.isBefore(from))throw const FormatException('Invalid supplier quote');
  final expected={for(final line in expectedItems)line.productId:line.quantity};
  if(expected.isEmpty||expected.length!=expectedItems.length||v['items'].length!=expected.length)throw const FormatException('Invalid quoted basket');
  final quoted=<SupplierQuotedLine>[];
  var sum=0;
  for(final line in v['items']){
   if(line is! Map||!_hex(line['productId'])||line['title'] is! String||line['title'].trim().isEmpty||line['title'].length>512||
      line['quantity'] is! int||expected.remove(line['productId'])!=line['quantity']||line['quantity']<1||
      !_safeCents(line['regularUnitCents'],positive:true)||!_safeCents(line['approvedUnitCents'],positive:true)||
      !_safeCents(line['lineTotalCents'],positive:true)||line['lineTotalCents']!=line['approvedUnitCents']*line['quantity'])throw const FormatException('Invalid quoted item');
   sum+=line['lineTotalCents'] as int;
   if(!_safeCents(sum,positive:true))throw const FormatException('Invalid quoted amount');
   quoted.add(SupplierQuotedLine(line['productId'],line['title'],line['quantity'],line['regularUnitCents'],line['approvedUnitCents'],line['lineTotalCents']));
  }
  if(expected.isNotEmpty||sum!=subtotal)throw const FormatException('Quoted item totals changed');
  final blocked=v['paymentBlockReason'];
  if(v['payable']==true&&blocked!=null||v['payable']==false&&(blocked is! String||blocked.isEmpty||blocked.length>120))throw const FormatException('Invalid payment authorization');
  return SupplierCartQuote(id:v['quoteId'],postalCode:v['postalCode'],from:v['estimatedArrivalFrom'],to:v['estimatedArrivalTo'],subtotal:subtotal,shipping:shipping,imports:imports,total:total,expiresAt:expiry,items:List.unmodifiable(quoted),deliveryService:v['deliveryService'],rateBasis:v['rateBasis'],payable:v['payable'],paymentBlockReason:blocked as String?);
 }
 bool get current=>expiresAt.isAfter(DateTime.now().toUtc());
 bool matches(List<SupplierCartLine> expected)=>items.length==expected.length&&items.every((line)=>expected.any((row)=>row.productId==line.productId&&row.quantity==line.quantity));
 bool pricingChanged(List<SupplierCartLine> expected)=>items.any((line)=>expected.any((row)=>row.productId==line.productId&&row.approvedUnitCents!=null&&row.approvedUnitCents!=line.approvedUnitCents));
}
class SupplierCapability {
 final bool quoteEnabled,checkoutEnabled;
 const SupplierCapability(this.quoteEnabled,this.checkoutEnabled);
 static const unavailable=SupplierCapability(false,false);
 static SupplierCapability parse(Map<String,dynamic> r){
  if(r['schema']!=1||r['quoteSchema']!=supplierQuoteSchema||r['supplier']!='gadgetgyz'||r['fulfilmentMode']!='manual'||
     r['automaticSupplierDebits']!=false||r['deliveryMode']!='address_and_basket'||r['quoteEnabled'] is! bool||r['checkoutEnabled'] is! bool)return unavailable;
  return SupplierCapability(r['quoteEnabled']==true,r['quoteEnabled']==true&&r['checkoutEnabled']==true);
 }
}
class VpsSupplierCheckout {
 final ShopperSession session;
 final http.Client? client;
 const VpsSupplierCheckout(this.session,{this.client});
 Future<Map<String,dynamic>> _request(String method,{String? token,Map<String,dynamic>? data})async{
  final remote=client??http.Client();
  try{
   final request=http.Request(method,Uri.parse(supplierCheckoutEndpoint))..followRedirects=false..headers['Accept']='application/json';
   if(token!=null)request.headers['Authorization']='Bearer $token';
   if(data!=null){request.headers['Content-Type']='application/json';request.body=jsonEncode(data);}
   final response=await remote.send(request).timeout(const Duration(seconds:65));
   if(response.statusCode!=200){await response.stream.drain<void>().timeout(const Duration(seconds:20));throw StateError(switch(response.statusCode){400=>'Check your delivery details, including your +27 phone number and four-digit postcode.',401=>'Sign in again.',423=>'A previous checkout still needs confirmation. Check that payment before trying again.',409=>'The product price, stock or delivery has changed. Check the quote again.',429=>'Please wait before trying again.',_=>'Supplier checkout is temporarily unavailable.'});}
   final bytes=<int>[];await for(final part in response.stream.timeout(const Duration(seconds:35))){if(bytes.length+part.length>1024*1024)throw const FormatException('Response too large');bytes.addAll(part);}
   final value=jsonDecode(utf8.decode(bytes));if(value is! Map<String,dynamic>||value['ok']!=true)throw const FormatException('Invalid checkout response');return value;
  }finally{if(client==null)remote.close();}
 }
 Future<SupplierCapability> capabilities()async{
  if(!canShop(selectedMarket.value))return SupplierCapability.unavailable;
  if(!supplierCheckout160Enabled||session.userId==null||session.idToken==null||session.anonymousShopper)return SupplierCapability.unavailable;
  try{return SupplierCapability.parse(await _request('GET'));}catch(_){return SupplierCapability.unavailable;}
 }
 Future<bool> available()async=>(await capabilities()).quoteEnabled;
 Future<bool> paymentAvailable()async=>(await capabilities()).checkoutEnabled;
 Future<Map<String,dynamic>> call(String action,Map<String,dynamic> data)async{
  // Unknown actions never pass through. Payment requires both the new protocol
  // and current server activation, regardless of what is rendered on screen.
  if(!['quote','checkout173','verify'].contains(action))throw StateError('Invalid supplier action.');
  if(action=='checkout173'&&!await paymentAvailable())throw StateError('Supplier payment is not currently available.');
  if(!supplierCheckout160Enabled)throw StateError('Supplier checkout is not available.');
  final uid=session.userId;
  if(uid==null||session.idToken==null||session.anonymousShopper)throw StateError('Sign in to continue.');
  final token=await session.freshIdToken();if(uid!=session.userId)throw StateError('Account changed.');
  if(action!="verify"&&!canShop(selectedMarket.value))throw StateError("Checkout is limited to South Africa.");
  final r=await _request('POST',token:token,data:{'action':action,'data':data});
  if(uid!=session.userId||session.idToken==null)throw StateError('Account changed.');
  return r;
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
class _SupplierCheckoutPageState extends State<SupplierCheckoutPage> with WidgetsBindingObserver{
 Timer? _returnCheck;
 bool get _unpaid=>state=='abandoned'||state=='failed'||state=='cancelled';
 bool get _settled=>state=='paid'||state=='paid_review'||state=='refunded';
 @override void didChangeAppLifecycleState(AppLifecycleState lifecycle){
  _returnCheck?.cancel();
  if(lifecycle!=AppLifecycleState.resumed||!current||reference==null||_settled)return;
  void schedule(int attempt){
   _returnCheck=Timer(Duration(milliseconds:attempt==0?350:3500),()async{
    if(!current||reference==null||_settled||ModalRoute.isCurrentOf(context)!=true)return;
    if(!busy)await _verify();
    if(current&&reference!=null&&!_settled&&!_unpaid&&attempt<3&&WidgetsBinding.instance.lifecycleState==AppLifecycleState.resumed)schedule(attempt+1);
   });
  }
  schedule(0);
 }
 Future<void> _retry()async{
  if(!current||busy||!_unpaid||reference==null)return;
  _returnCheck?.cancel();
  await _verify();
  if(!current||error.isNotEmpty||!_unpaid||busy)return;
  setState((){reference=null;state='';paymentAttempted=false;paymentReady=false;quote=null;quotedAddress=null;});
  await _quote();
 }
 final controllers={for(final k in ['recipient','phone','line1','line2','suburb','city','postalCode'])k:TextEditingController()};
 String addressType='residential';
 bool pendingDelivery=false,paymentReady=false,paymentAttempted=false;
 Timer? _quoteDebounce,_quoteExpiry;
 String? province;
 String _requestId=_uuid(),state='',error='';
 SupplierCartQuote? quote;
 Map<String,dynamic>? quotedAddress;
 String? reference;
 late final String? uid=widget.api.session.userId;
 bool busy=false,dataConsent=false;
 bool get current=>mounted&&uid!=null&&widget.api.session.userId==uid&&!widget.api.session.anonymousShopper;
 @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);
  controllers['recipient']!.text=widget.api.session.name?.trim()??'';
  controllers['phone']!.text=widget.api.session.phoneNumber?.trim()??'';
  widget.cart.addListener(_addressChanged);}
 @override void dispose(){WidgetsBinding.instance.removeObserver(this);_returnCheck?.cancel();_quoteDebounce?.cancel();_quoteExpiry?.cancel();widget.cart.removeListener(_addressChanged);for(final c in controllers.values)c.dispose();super.dispose();}
 bool get _complete {
  final a=_address();
  return province!=null&&a['postalCode']!='0000'&&RegExp(r'^\+27[1-9]\d{8}$').hasMatch(a['phone'])&&
    RegExp(r'^\d{4}$').hasMatch(a['postalCode'])&&['recipient','suburb','city'].every((k)=>a[k].length>=2)&&a['line1'].length>=3&&widget.cart.items.isNotEmpty;
 }
 bool get _editable=>!busy&&!paymentAttempted&&reference==null;
 void _scheduleQuote(){
  _quoteDebounce?.cancel();
  if(!current||!dataConsent||!_complete||!_editable)return;
  _quoteDebounce=Timer(const Duration(milliseconds:600),(){
   if(current&&dataConsent&&_complete&&_editable&&quote==null)unawaited(_quote());
  });
 }
 void _addressChanged(){
  if(!mounted||reference!=null||paymentAttempted)return;
  _quoteExpiry?.cancel();
  setState((){pendingDelivery=false;paymentReady=false;quote=null;quotedAddress=null;error='';});
  _scheduleQuote();
 }
 Map<String,dynamic> _address()=>{for(final e in controllers.entries)e.key:e.key=='phone'?_phone(e.value.text):e.value.text.trim(),'addressType':addressType,'province':province,'country':'ZA'};
 void _select(ZaAddress a){
  if(!current||!_editable)return;
  controllers['line1']!.text=a.street;
  controllers['suburb']!.text=a.suburb;
  controllers['city']!.text=a.city;
  controllers['postalCode']!.text=a.postcode;
  province=a.province;
  _addressChanged();
 }
 Widget _field(String id,String label,IconData icon,{TextInputType? type,String? hint,String? autofill})=>
  TextField(key:ValueKey('delivery-$id'),controller:controllers[id],enabled:_editable,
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
  _quoteDebounce?.cancel();
  if(paymentAttempted||reference!=null)throw StateError('Check the existing payment before starting a new quote.');
  if(!dataConsent)throw StateError('Confirm delivery data sharing before checking the quote.');
  if(!_complete)throw StateError('Enter your name, phone, street, suburb, city, province and four-digit postcode.');
  if(!await widget.api.available())throw StateError('Live supplier delivery quotes are not available yet.');
  if(!current||!dataConsent)return;
  _quoteExpiry?.cancel();
  setState((){quote=null;quotedAddress=null;paymentReady=false;});
  final a=_address(),expected=widget.cart.items.toList(),items=expected.map((i)=>i.request).toList();
  final r=await widget.api.call('quote',{'items':items,'address':a,'supplierDataConsent':true});
  if(!current||!dataConsent||jsonEncode(a)!=jsonEncode(_address())||jsonEncode(items)!=jsonEncode(widget.cart.items.map((i)=>i.request).toList()))return;
  if(r['quote'] is Map && r['quote']['quoteSchema']==supplierQuoteSchema&&r['quote']['pendingDelivery']==true){
   setState((){pendingDelivery=true;quote=null;quotedAddress=null;paymentReady=false;});
   return;
  }
  final q=SupplierCartQuote.parse(r['quote'],expectedItems:expected);
  if(q.postalCode!=a['postalCode'])throw StateError('Delivery quote does not match your address.');
  final canPay=q.payable&&await widget.api.paymentAvailable();
  if(!current||!dataConsent||!q.current||jsonEncode(a)!=jsonEncode(_address())||!q.matches(widget.cart.items))return;
  setState((){pendingDelivery=false;quote=q;quotedAddress=a;paymentReady=canPay;_requestId=_uuid();});
  if(canPay)unawaited(_review(q));
  _quoteExpiry=Timer(q.expiresAt.difference(DateTime.now()),(){
   if(current&&quote==q)setState((){paymentReady=false;});
  });
 });
 Future<void> _review(SupplierCartQuote q)async{
  if(!current||ModalRoute.of(context)?.isCurrent!=true||quote!=q||!q.current)return;
  FocusScope.of(context).unfocus();
  final photos={for(final item in widget.cart.items)item.productId:item.imageUrl};
  final accepted=await showDialog<bool>(
   context:context,animationStyle:AnimationStyle.noAnimation,
   builder:(dialog)=>Dialog(
    backgroundColor:Colors.white,insetPadding:const EdgeInsets.all(16),
    child:ListenableBuilder(listenable:Listenable.merge([widget.api.session,widget.cart]),builder:(_,child){
     if(!current||!q.matches(widget.cart.items))return const Padding(padding:EdgeInsets.all(24),child:Text('Your basket changed. Return to checkout.'));
     return SingleChildScrollView(padding:const EdgeInsets.all(20),child:Column(
      mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
       Row(children:[const Expanded(child:Text('Review your order',style:TextStyle(fontSize:21,fontWeight:FontWeight.bold))),
        IconButton(tooltip:'Edit order',onPressed:()=>Navigator.pop(dialog),icon:const Icon(Icons.close))]),
       if(q.pricingChanged(widget.cart.items))const Text('Product prices updated. Check the new amounts.'),
       for(final line in q.items)Padding(padding:const EdgeInsets.symmetric(vertical:10),child:Row(children:[
        SizedBox.square(dimension:70,child:photos[line.productId]==null?const Icon(Icons.shopping_bag_outlined):
         Image.network(photos[line.productId]!,fit:BoxFit.contain,semanticLabel:line.title,errorBuilder:(_,_,_)=>const Icon(Icons.shopping_bag_outlined))),
        const SizedBox(width:12),
        Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
         Text(line.title,style:const TextStyle(fontWeight:FontWeight.bold)),
         Text('${line.quantity} × ${_money(line.approvedUnitCents)}'),
         Text(_money(line.lineTotalCents),style:const TextStyle(color:TeyzaDesign.forest,fontWeight:FontWeight.bold)),
        ])),
       ])),
       const Divider(),
       Text(_fullAddress),
       Text('${q.deliveryService} · ${q.from} to ${q.to}',style:const TextStyle(fontSize:13)),
       const SizedBox(height:14),
       for(final pair in [('Products',q.subtotal),('Delivery',q.shipping),('Total (ZAR)',q.total)])
        Padding(padding:const EdgeInsets.symmetric(vertical:3),child:Row(children:[
         Expanded(child:Text(pair.$1)),Text(_money(pair.$2),style:const TextStyle(fontWeight:FontWeight.bold))])),
       const SizedBox(height:14),
       StreamBuilder<int>(stream:Stream<int>.periodic(q.expiresAt.difference(DateTime.now()),(i)=>i).take(1),
        builder:(_,snapshot)=>FilledButton(
         style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.forest,minimumSize:const Size(0,52)),
         onPressed:()=>Navigator.pop(dialog,q.current&&snapshot.data==null),
         child:Text(q.current&&snapshot.data==null?'Pay ${_money(q.total)} securely with Paystack':'Quote expired · Return to checkout'))),
      ]));
    })));
  if(accepted==true&&current&&quote==q&&dataConsent&&q.current&&paymentReady)await _pay();
 }
 Future<void> _pay()async=>_run(()async{
  final q=quote,a=quotedAddress;
  if(q==null||a==null||!q.current||!q.payable||!paymentReady||!q.matches(widget.cart.items)||jsonEncode(a)!=jsonEncode(_address()))throw StateError('Request a fresh, payable delivery quote.');
  if(!dataConsent||!await widget.api.paymentAvailable()||!current||!q.current||quote!=q)throw StateError('Supplier payment is currently unavailable.');
  // Keep the request id and quote fixed if initialization times out. The
  // shopper can only retry this same reference, never create a second quote
  // or silently initialize a new payment after an uncertain result.
  setState(()=>paymentAttempted=true);
  final r=await widget.api.call('checkout173',{'quoteId':q.id,'requestId':_requestId,'address':a});
  if(!current)return;
  final p=r['payment'];if(p is! Map||p['amountCents']!=q.total||p['currency']!='ZAR'||p['reference'] is! String||p['reference'].trim().isEmpty)throw const FormatException('Invalid payment response');
  final u=supplierHostedCheckout(p['checkoutUrl']);
  setState((){reference=p['reference'];state=p['state']?.toString()??'';});
  if(u!=null&&!await launchUrl(u,mode:LaunchMode.externalApplication))throw StateError('Unable to open secure Paystack checkout. Check the recorded payment status.');
 });
 Future<void> _verify()async=>_run(()async{
  if(reference==null)return;
  final r=await widget.api.call('verify',{'reference':reference});
  if(!current)return;
  final p=r['payment'];if(p is! Map||p['reference']!=reference||p['currency']!='ZAR'||p['amountCents']!=quote?.total)throw const FormatException('Invalid payment state');
  setState(()=>state=p['state']?.toString()??'');
  if(state=='paid'||state=='paid_review')widget.cart.clear();
 });
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:widget.api.session,builder:(_,__)=>Scaffold(backgroundColor:Colors.white,appBar:AppBar(backgroundColor:TeyzaDesign.marketplaceBlue,foregroundColor:Colors.white,title:const Text('Pricing and delivery')),body:!current?const Center(child:Text('Sign in again to continue.')):ListView(padding:const EdgeInsets.all(16),children:[
  const Text('Your basket',style:TextStyle(fontSize:22,fontWeight:FontWeight.bold)),
  for(final item in widget.cart.items)ListTile(title:Text(item.title),
   subtitle:Wrap(crossAxisAlignment:WrapCrossAlignment.center,children:[
    if(_editable)IconButton(tooltip:'Decrease quantity',onPressed:item.quantity>1?()=>widget.cart.setQuantity(item.productId,item.quantity-1):null,icon:const Icon(Icons.remove_circle_outline)),
    Text('Quantity: ${item.quantity}'),
    if(_editable)IconButton(tooltip:'Increase quantity',onPressed:()=>widget.cart.setQuantity(item.productId,item.quantity+1),icon:const Icon(Icons.add_circle_outline)),
    if(_editable)IconButton(tooltip:'Remove item',onPressed:()=>widget.cart.remove(item.productId),icon:const Icon(Icons.delete_outline)),
   ])),
  if(reference==null&&!paymentAttempted)...[
   const Text('South African delivery address',style:TextStyle(fontSize:18,fontWeight:FontWeight.bold)),
   const SizedBox(height:6),
   const Text('Start typing your street and suburb, then select a match or enter the details yourself.',
     style:TextStyle(color:TeyzaDesign.muted)),
   const SizedBox(height:16),
   _field('recipient','Full name',Icons.person_outline,autofill:AutofillHints.name),
   const SizedBox(height:12),
   _field('phone','Phone number',Icons.phone_outlined,type:TextInputType.phone,hint:'082 123 4567',autofill:AutofillHints.telephoneNumber),
   const SizedBox(height:12),
   DeliveryStreetField(controller:controllers['line1']!,enabled:_editable,lookup:widget.lookup,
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
    onChanged:_editable?(p){if(p!=null){province=p;_addressChanged();}}:null),
   const SizedBox(height:12),
   DropdownButtonFormField<String>(initialValue:addressType,isExpanded:true,
    decoration:deliveryInput('Address type',Icons.home_work_outlined),
    items:const [DropdownMenuItem(value:'residential',child:Text('Residential')),DropdownMenuItem(value:'business',child:Text('Business'))],
    onChanged:_editable?(v){if(v!=null){addressType=v;_addressChanged();}}:null),
   if(controllers['line1']!.text.trim().isNotEmpty) Padding(
     padding:const EdgeInsets.only(top:16),child:Container(
      decoration:BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(14),
       border:Border.all(color:TeyzaDesign.border)),padding:const EdgeInsets.all(14),
      child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
       const Text('Deliver to',style:TextStyle(color:TeyzaDesign.forest,fontWeight:FontWeight.bold)),
       const SizedBox(height:4),Text(_fullAddress,key:const ValueKey('delivery-summary'))]))),
   CheckboxListTile(value:dataConsent,onChanged:_editable?(v){
     _quoteDebounce?.cancel();_quoteExpiry?.cancel();
     setState((){dataConsent=v??false;pendingDelivery=false;quote=null;quotedAddress=null;error='';paymentReady=false;});
     if(dataConsent&&_complete)unawaited(_quote());
   }:null,contentPadding:EdgeInsets.zero,controlAffinity:ListTileControlAffinity.leading,
   title:const Text('I agree that Teyza may share only the delivery details needed by the suppliers and delivery partners handling my order to calculate delivery and fulfil it after payment. Getting a quote is free.',
     style:TextStyle(fontSize:12,height:1.4,color:TeyzaDesign.ink))),
   const SizedBox(height:16),
   if(busy&&quote==null)const LinearProgressIndicator(),
   if(dataConsent&&!busy&&(quote==null||!quote!.current))FilledButton(onPressed:!_complete||!_editable?null:_quote,style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,minimumSize:const Size(0,50)),child:Text(pendingDelivery?'Refresh delivery':'Calculate total')),
  ],
  if(pendingDelivery)const Padding(padding:EdgeInsets.symmetric(vertical:12),child:Text(
   'Delivery quote requested. Teyza will confirm the courier cost for these items. Check again here with the same basket and address. No payment has been taken.')),
  if(quote!=null)...[
   const SizedBox(height:12),
   Text('Estimated delivery: ${quote!.from} to ${quote!.to}'),
   Text(quote!.deliveryService),
   if(reference==null&&!quote!.current)const Text('Quote expired. Refresh pricing and delivery before paying.'),
   if(quote!.pricingChanged(widget.cart.items))const Text('Product prices updated. Review each item and the current total.'),
   for(final line in quote!.items)ListTile(
    title:Text(line.title),
    subtitle:Text('${line.quantity} × ${_money(line.approvedUnitCents)}'+(line.approvedUnitCents<line.regularUnitCents?' (was ${_money(line.regularUnitCents)})':'')),
    trailing:Text(_money(line.lineTotalCents))),
   ListTile(title:const Text('Products'),trailing:Text(_money(quote!.subtotal))),
   ListTile(title:const Text('Delivery'),trailing:Text(_money(quote!.shipping))),
   ListTile(title:const Text('Total (ZAR)'),trailing:Text(_money(quote!.total),style:const TextStyle(fontWeight:FontWeight.bold))),
   if(reference==null&&(!quote!.payable||!paymentReady))...[
    const Text('Delivery and amount are for review. Payment is not currently available.'),
    if(quote!.rateBasis=='supplier_guest_cart')const Text('Supplier guest-cart delivery quote. Reseller account terms or stock reservation must be confirmed before payment.'),
   ]else if(reference==null)const Text('Teyza will arrange fulfilment after payment is verified.'),
   if(reference==null&&quote!.payable&&paymentReady)FilledButton(
    onPressed:busy||!quote!.current?null:paymentAttempted?_pay:()=>_review(quote!),
    child:Text(paymentAttempted?'Resume same checkout':'Review order')),
   if(paymentAttempted&&reference==null)const Text('Payment initialization may be pending. Do not open a new checkout; resume the same checkout or contact Teyza support.'),
  ],
  if(reference!=null)...[
   Text(switch(state){'abandoned'||'cancelled'=>'Checkout was not completed. Review your total before retrying.','failed'=>'Payment failed. Review your total before retrying.','refunded'=>'Payment refunded.','paid'=>'Payment verified. Supplier fulfilment will be updated separately.','paid_review'=>'Payment received; order requires review.','test_paid'=>'Test payment only; no real order.','payment_unknown'=>'Payment state uncertain. Check status before retrying.',_=>'Payment not yet verified.'}),
   if(_unpaid)FilledButton(onPressed:busy?null:_retry,child:const Text('Retry checkout')),
   if(!_settled)OutlinedButton(onPressed:busy?null:_verify,child:const Text('Check payment status')),
  ],
  if(busy)const LinearProgressIndicator(),
  if(error.isNotEmpty)Text(error,style:TextStyle(color:Theme.of(context).colorScheme.error)),
 ])));
}

