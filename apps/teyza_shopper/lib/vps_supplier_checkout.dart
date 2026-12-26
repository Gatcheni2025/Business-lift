import 'dart:convert';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:url_launcher/url_launcher.dart';
import 'shopper_auth.dart';
import 'za_delivery_address.dart';
import 'shopper_design.dart';

const supplierCheckout160Enabled=bool.fromEnvironment('TEYZA_SUPPLIER_CHECKOUT_160',defaultValue:false);
// Build 172 is the official-identity PRIVATE delivery-price candidate.
// The live manual ledger has not yet proven it consumes the 7% price
// approvals, so never initialize supplier payments in this build.
bool get supplierQuoteOnly=>true;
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
 final int quantity;
 final int? approvedUnitCents;
 final DateTime? approvalUntil;
 const SupplierCartLine(this.productId,this.title,this.quantity,{this.approvedUnitCents,this.approvalUntil});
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
 bool add(String id,String title,{int? approvedUnitCents,DateTime? approvalUntil}){
  if(!supplierCheckout160Enabled||!_hex(id)||title.trim().isEmpty||session.userId==null||session.anonymousShopper)return false;
  if((approvedUnitCents==null)!=(approvalUntil==null)||approvedUnitCents!=null&&(approvedUnitCents<=0||!approvalUntil!.isAfter(DateTime.now())))return false;
  // Reopening checkout must not change quantity, but a deliberate selection
  // may refresh the item's approved price/expiry.
  final old=_rows[id];
  if(old!=null&&old.approvedUnitCents==approvedUnitCents&&old.approvalUntil==approvalUntil)return true;
  _rows[id]=SupplierCartLine(id,title,old?.quantity??1,approvedUnitCents:approvedUnitCents,approvalUntil:approvalUntil);
  notifyListeners();return true;
 }
 void setQuantity(String id,int quantity){
  final row=_rows[id];
  if(row==null||quantity<1||quantity==row.quantity)return;
  _rows[id]=SupplierCartLine(id,row.title,quantity,approvedUnitCents:row.approvedUnitCents,approvalUntil:row.approvalUntil);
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
   final response=await remote.send(request).timeout(const Duration(seconds:35));
   if(response.statusCode!=200){await response.stream.drain<void>().timeout(const Duration(seconds:20));throw StateError(switch(response.statusCode){400=>'Check your delivery details, including your +27 phone number and four-digit postcode.',401=>'Sign in again.',409=>'The product price, stock or delivery has changed. Check the quote again.',429=>'Please wait before trying again.',_=>'Supplier checkout is temporarily unavailable.'});}
   final bytes=<int>[];await for(final part in response.stream.timeout(const Duration(seconds:35))){if(bytes.length+part.length>1024*1024)throw const FormatException('Response too large');bytes.addAll(part);}
   final value=jsonDecode(utf8.decode(bytes));if(value is! Map<String,dynamic>||value['ok']!=true)throw const FormatException('Invalid checkout response');return value;
  }finally{if(client==null)remote.close();}
 }
 Future<bool> available()async{
  if(!supplierCheckout160Enabled||session.userId==null||session.anonymousShopper)return false;
  try{final r=await _request('GET');return r['schema']==1&&r['checkoutEnabled']==true&&
    r['supplier']=='gadgetgyz'&&r['fulfilmentMode']=='manual'&&r['automaticSupplierDebits']==false;}catch(_){return false;}
 }
 Future<Map<String,dynamic>> call(String action,Map<String,dynamic> data)async{
  if(supplierQuoteOnly&&action!='quote'&&action!='verify')throw StateError('Supplier payments are not available until price and delivery validation is complete.');
  if(!supplierCheckout160Enabled)throw StateError('Supplier checkout is not available.');
  final uid=session.userId;
  if(uid==null||session.idToken==null||session.anonymousShopper)throw StateError('Sign in to continue.');
  final token=await session.freshIdToken();if(uid!=session.userId)throw StateError('Account changed.');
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
 bool get current=>mounted&&uid!=null&&widget.api.session.userId==uid&&!widget.api.session.anonymousShopper;
 @override void initState(){super.initState();
  controllers['recipient']!.text=widget.api.session.name?.trim()??'';
  controllers['phone']!.text=widget.api.session.phoneNumber?.trim()??'';
  widget.cart.addListener(_addressChanged);}
 @override void dispose(){widget.cart.removeListener(_addressChanged);for(final c in controllers.values)c.dispose();super.dispose();}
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
  if(widget.cart.items.any((row)=>row.approvalUntil!=null&&!row.approvalUntil!.isAfter(DateTime.now())))throw StateError('Product approval expired. Return to Shop, refresh and select the item again.');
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
  if(supplierQuoteOnly)throw StateError('Payment is unavailable until price and delivery validation is complete.');
  final q=quote,a=quotedAddress;if(q==null||a==null||!q.current||jsonEncode(a)!=jsonEncode(_address()))throw StateError('Request a fresh delivery quote.');
  if(!dataConsent||!await widget.api.available()||!current||!q.current||quote!=q)throw StateError('Check your basket and request a fresh quote.');
  final r=await widget.api.call('checkout',{'quoteId':q.id,'requestId':_requestId,'address':a});
  if(!current)return;
  final p=r['payment'];if(p is! Map||p['amountCents']!=q.total||p['currency']!='ZAR'||p['reference'] is! String)throw const FormatException('Invalid payment');
  final u=supplierHostedCheckout(p['checkoutUrl']);
  setState((){reference=p['reference'];state=p['state']?.toString()??'';});
  if(u!=null&&!await launchUrl(u,mode:LaunchMode.externalApplication))throw StateError('Unable to open secure Paystack checkout.');
 });
 Future<void> _verify()async=>_run(()async{
  if(reference==null)return;
  final r=await widget.api.call('verify',{'reference':reference});
  if(!current)return;
  final p=r['payment'];if(p is! Map||p['reference']!=reference||p['currency']!='ZAR'||p['amountCents']!=quote?.total)throw const FormatException('Invalid payment state');
  setState(()=>state=p['state']?.toString()??'');
  if(state=='paid'||state=='paid_review')widget.cart.clear();
 });
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:widget.api.session,builder:(_,__)=>Scaffold(backgroundColor:Colors.white,appBar:AppBar(backgroundColor:TeyzaDesign.marketplaceBlue,foregroundColor:Colors.white,title:Text(supplierQuoteOnly?'Delivery quote':'Checkout')),body:!current?const Center(child:Text('Sign in again to continue.')):ListView(padding:const EdgeInsets.all(16),children:[
  const Text('Your basket',style:TextStyle(fontSize:22,fontWeight:FontWeight.bold)),
  for(final item in widget.cart.items)ListTile(title:Text(item.title),
   subtitle:Wrap(crossAxisAlignment:WrapCrossAlignment.center,children:[
    if(reference==null&&!busy)IconButton(tooltip:'Decrease quantity',onPressed:item.quantity>1?()=>widget.cart.setQuantity(item.productId,item.quantity-1):null,icon:const Icon(Icons.remove_circle_outline)),
    Text('Quantity: ${item.quantity}'),
    if(reference==null&&!busy)IconButton(tooltip:'Increase quantity',onPressed:()=>widget.cart.setQuantity(item.productId,item.quantity+1),icon:const Icon(Icons.add_circle_outline)),
    if(reference==null&&!busy)IconButton(tooltip:'Remove item',onPressed:()=>widget.cart.remove(item.productId),icon:const Icon(Icons.delete_outline)),
   ])),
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
   CheckboxListTile(value:dataConsent,onChanged:busy?null:(v){
     setState((){dataConsent=v??false;pendingDelivery=false;quote=null;quotedAddress=null;error='';});
     if(dataConsent&&widget.cart.items.isNotEmpty)_quote();
   },title:Text(supplierQuoteOnly?'I agree that Teyza may share my delivery details with GadgetGyz, Bob Go and the courier to calculate this delivery quote.':'I agree that Teyza may share my delivery details with GadgetGyz, Bob Go and the courier to calculate delivery and fulfil my order.'),subtitle:Text(supplierQuoteOnly?'Delivery is calculated for your basket and address. No payment will be taken.':'Delivery is calculated separately for your basket and address. You can review the total before paying.')),
   const SizedBox(height:16),
   if(busy&&quote==null)const LinearProgressIndicator(),
   if(dataConsent&&!busy&&(quote==null||!quote!.current))FilledButton(onPressed:busy||!dataConsent||widget.cart.items.isEmpty?null:_quote,style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,minimumSize:const Size(0,50)),child:Text(pendingDelivery?'Refresh delivery':'Calculate total')),
  ],
  if(pendingDelivery)const Padding(padding:EdgeInsets.symmetric(vertical:12),child:Text(
   'Delivery quote requested. Teyza will confirm the courier cost for these items. Check again here with the same basket and address. No payment has been taken.')),
  if(quote!=null)...[
   const SizedBox(height:12),Text('Estimated delivery: ${quote!.from} to ${quote!.to}'),
   ListTile(title:const Text('Products'),trailing:Text(_money(quote!.subtotal))),
   ListTile(title:const Text('Delivery'),trailing:Text(_money(quote!.shipping))),
   ListTile(title:const Text('Total (ZAR)'),trailing:Text(_money(quote!.total),style:const TextStyle(fontWeight:FontWeight.bold))),
   if(supplierQuoteOnly)...[
    if(widget.cart.approvedSubtotal!=null)Text('Current approved Shop subtotal: ${_money(widget.cart.approvedSubtotal!)}'),
    if(widget.cart.approvedSubtotal!=null&&widget.cart.approvedSubtotal!=quote!.subtotal)
     const Text('The server quoted a different product price. Price confirmation is needed.'),
    const Text('Delivery and amount are for review only. Payment is unavailable until the price and delivery validation is complete. No payment has been taken.'),
   ]else const Text('Teyza will arrange fulfilment after payment is verified.'),
   if(reference==null&&!supplierQuoteOnly)FilledButton(onPressed:busy||!quote!.current?null:_pay,child:Text('Pay ${_money(quote!.total)} securely with Paystack')),
  ],
  if(reference!=null)...[
   Text(switch(state){'paid'=>'Payment verified. Supplier fulfilment will be updated separately.','paid_review'=>'Payment received; order requires review.','test_paid'=>'Test payment only; no real order.','payment_unknown'=>'Payment state uncertain. Check status before retrying.',_=>'Payment not yet verified.'}),
   OutlinedButton(onPressed:busy?null:_verify,child:const Text('Check payment status')),
  ],
  if(busy)const LinearProgressIndicator(),
  if(error.isNotEmpty)Text(error,style:TextStyle(color:Theme.of(context).colorScheme.error)),
 ])));
}
