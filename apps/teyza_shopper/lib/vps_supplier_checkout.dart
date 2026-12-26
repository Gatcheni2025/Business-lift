import 'approved_promotions.dart';
import 'package:crypto/crypto.dart';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'dart:async';
import 'shopper_auth.dart';
import 'za_delivery_address.dart';
import 'shopper_design.dart';

const supplierCheckout160Enabled=bool.fromEnvironment('TEYZA_SUPPLIER_CHECKOUT_160',defaultValue:false);

String _dateLabel(String date){
 final d=DateTime.parse(date);
 const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
 return '${d.day} ${months[d.month-1]} ${d.year}';
}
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
class VpsSupplierCheckout {
 final ShopperSession session;
 final http.Client? client;
 VpsSupplierCheckout(this.session,{this.client});
 final offers=<String,({int price,String title,DateTime expiry})>{};
 final regularPrices=<String,int>{};
 void register(String id,int cents,String title,DateTime expiry,{int? regular}){
   regularPrices[id]=regular??cents;
   offers[id]=(price:cents,title:title,expiry:expiry);
 }
 Map<String,dynamic>? last,paid,delivery;
 Future<bool> available()async=>true;
 Future<Map<String,dynamic>> call(String action,Map<String,dynamic> data)async{
  if(action=='checkout'){
   final q=last;
   if(q==null||q['quoteId']!=data['quoteId']||!DateTime.parse(q['expiresAt']).isAfter(DateTime.now())||
      jsonEncode(delivery)!=jsonEncode(data['address']))throw StateError('Recalculate your test total.');
   final fresh=await fetchPromotions(client);
   final prices=q['prices'] as Map<String,int>;
   for(final e in prices.entries){
    final a=fresh[e.key];
    if(a==null||a.regular!=regularPrices[e.key]||!a.until.isAfter(DateTime.now())||
       (e.value!=a.approvedRegular&&e.value!=a.sale))throw StateError('Prices changed. Calculate your total again.');
   }
   if(q!=last||!DateTime.parse(q['expiresAt']).isAfter(DateTime.now()))throw StateError('Refresh this quote.');
   paid??={'amountCents':q['totalCents'],'currency':'ZAR','reference':'TEST-'+_uuid(),'state':'test_paid'};
   return {'payment':paid};
  }
  if(action!='quote'||data['supplierDataConsent']!=true)throw StateError('Test quote only.');
  last=null;paid=null;
  final dest=data['address'] as Map<String,dynamic>;
  const states={'Eastern Cape':'EC','Free State':'FS','Gauteng':'GP','KwaZulu-Natal':'KZN',
    'Limpopo':'LP','Mpumalanga':'MP','Northern Cape':'NC','North West':'NW','Western Cape':'WC'};
  final state=states[dest['province']];
  if(state==null)throw StateError('Select a South African province.');
  final remote=client??http.Client();
  String? token;
  Future<dynamic> request(String path,{Map<String,String>? query,Map? body})async{
    final req=http.Request(body==null?'GET':'POST',Uri.https('gadgetgyz.com','/wp-json/wc/store/v1/'+path,query))
      ..followRedirects=false
      ..headers['Accept']='application/json';
    if(token!=null)req.headers['Cart-Token']=token!;
    if(body!=null){
      req.headers['Content-Type']='application/json';
      req.body=jsonEncode(body);
    }
    final res=await http.Response.fromStream(await remote.send(req).timeout(const Duration(seconds:25))).timeout(const Duration(seconds:20));
    if(res.statusCode==429)throw StateError('GadgetGyz is busy. Please retry in a minute.');
    if(res.statusCode<200||res.statusCode>=300)throw StateError('GadgetGyz could not verify the basket (HTTP '+res.statusCode.toString()+'). Please retry.');
    if(path.startsWith('cart'))token=res.headers['cart-token']??token;
    return jsonDecode(utf8.decode(res.bodyBytes));
  }
  try{
    final basket=<int,({String id,int qty})>{};
    for(final line in data['items']){
      final id=line['productId'] as String,n=line['quantity'] as int;
      final p=offers[id];
      if(p==null||n<1||!p.expiry.isAfter(DateTime.now()))throw StateError('Refresh your products and try again.');
      final words=RegExp(r'[a-zA-Z0-9]+').allMatches(p.title).map((m)=>m[0]!).toList();
      final queries=<String>{
        ...words.where((w)=>w.length>=4&&RegExp('[a-zA-Z]').hasMatch(w)&&RegExp('[0-9]').hasMatch(w)).take(1),
        words.take(4).join(' '),words.take(2).join(' ')
      }..remove('');
      int? product;
      for(final q in queries){
        final rows=await request('products',query:{'search':q,'per_page':'100'}) as List;
        for(final row in rows){
          final sku=row['sku'];
          if(sku is! String||sku.isEmpty||sha256.convert(utf8.encode('gadgetgyz-public\u0000'+sku)).toString()!=id)continue;
          if(row['is_in_stock']!=true||row['is_purchasable']==false||row['type']!='simple')throw StateError('This item is unavailable for guest checkout. '+p.title);
          product=row['id'] as int;
          break;
        }
        if(product!=null)break;
      }
      if(product==null||basket.containsKey(product))throw StateError('Could not verify the exact GadgetGyz item. '+p.title);
      basket[product]=(id:id,qty:n);
    }
    if(basket.isEmpty)throw StateError('Add a product first.');
    final empty=await request('cart');
    if(token==null||token!.isEmpty||empty['items'].isNotEmpty)throw StateError('Could not open a fresh guest basket.');
    for(final e in basket.entries){
      await request('cart/add-item',body:{'id':e.key,'quantity':e.value.qty});
    }
    final cart=await request('cart/update-customer',body:{'shipping_address':{
      'address_1':dest['line1'],'address_2':dest['suburb'],'city':dest['city'],
      'state':state,'country':'ZA','postcode':dest['postalCode']}});
    final address=cart['shipping_address'];
    if(address['postcode']!=dest['postalCode']||address['country']!='ZA'||address['state']!=state||
       address['address_1'].toString().trim().toLowerCase()!=dest['line1'].toString().trim().toLowerCase())throw StateError('Check your delivery address and try again.');
    int cents(dynamic v){
      final n=int.tryParse(v.toString());
      if(n==null||n<0||n>9007199254740991)throw StateError('Supplier amount unavailable.');
      return n;
    }
    void zar(dynamic row){
      if(row['currency_code']!='ZAR'||row['currency_minor_unit']!=2)throw StateError('Expected prices in rand.');
    }
    final totals=cart['totals'];
    zar(totals);
    final approved=await fetchPromotions(remote);
    var guestSubtotal=0,subtotal=0,saved=0;
    var deadline=DateTime.now().toUtc().add(const Duration(minutes:5));
    final updates=<String,int>{};
    for(final row in cart['items']){
      final expected=basket.remove(row['id']);
      if(expected==null||expected.qty!=row['quantity'])throw StateError('Stock or quantity changed. Please retry.');
      final t=row['totals'];
      zar(t);
      final line=cents(t['line_total'])+cents(t['line_total_tax']);
      if(line<=0||line%expected.qty!=0)throw StateError('Check the supplier unit price.');
      final base=regularPrices[expected.id]!,promo=approved[expected.id];
      final price=verifiedUnitPrice(base,line~/expected.qty,promo,DateTime.now());
      updates[expected.id]=price;
      if(promo!=null&&promo.until.isBefore(deadline))deadline=promo.until;
      final expiry=offers[expected.id]!.expiry;
      if(expiry.isBefore(deadline))deadline=expiry;
      if(price<base)saved+=(base-price)*expected.qty;
      guestSubtotal+=line;
      subtotal+=price*expected.qty;
    }
    if(basket.isNotEmpty)throw StateError('A product is no longer available.');
    final fee=cents(totals['total_shipping'])+cents(totals['total_shipping_tax']);
    if(guestSubtotal+fee!=cents(totals['total_price']))throw StateError('The supplier total changed. Please refresh.');
    final services=<String>[],windows=<String>[];
    var amount=0;
    for(final group in cart['shipping_rates']){
      final selected=(group['shipping_rates'] as List).where((r)=>r['selected']==true).toList();
      if(selected.length!=1)throw StateError('No delivery service selected for this address.');
      final r=selected.single;
      zar(r);
      final name=r['name'].toString().replaceAll('&#8211;','–').replaceAll('&amp;','&').replaceAll('&ndash;','–');
      if(r['method_id']!='bobgo_shipping'||!RegExp(r'door[\s-]+to[\s-]+door',caseSensitive:false).hasMatch(name))throw StateError('No confirmed door-to-door shipping option.');
      amount+=cents(r['price'])+cents(r['taxes']);
      final meta={for(final m in r['meta_data'])m['key']:m['value']};
      String day(String key){
        final s=meta[key].toString().split(RegExp('[ T]')).first;
        final d=DateTime.tryParse(s);
        if(d==null||d.toIso8601String().split('T').first!=s)throw StateError('GadgetGyz has not supplied delivery dates. Please retry.');
        return s;
      }
      final start=day('min_delivery_date'),end=day('max_delivery_date');
      if(end.compareTo(start)<0)throw StateError('Invalid delivery dates.');
      services.add(name);windows.add(start);windows.add(end);
    }
    if(services.isEmpty||amount!=fee)throw StateError('Could not confirm the delivery charge.');
    windows.sort();
    final changed=updates.entries.any((e)=>offers[e.key]!.price!=e.value);
    for(final e in updates.entries){
      final p=offers[e.key]!;
      offers[e.key]=(price:e.value,title:p.title,expiry:p.expiry);
    }
    final now=DateTime.now().toUtc();
    delivery=dest;
    last={'quoteId':_uuid(),'currency':'ZAR','subtotalCents':subtotal,'totalCents':subtotal+fee,'shippingCents':fee,
      'prices':updates,'savings':saved,'service':services.join(' • '),'priceChanged':changed,
      'importCents':0,'postalCode':dest['postalCode'],'expiresAt':deadline.toIso8601String(),
      'estimatedArrivalFrom':windows.first,'estimatedArrivalTo':windows.last};
    return {'quote':last};
  }on TimeoutException{throw StateError('GadgetGyz took too long. Retry delivery.');}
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
  final fields=_address();
  if(province==null||fields['postalCode']=='0000'||!RegExp(r'^\+27[1-9]\d{8}$').hasMatch(fields['phone'])||
      !RegExp(r'^\d{4}$').hasMatch(fields['postalCode'])||
      ['recipient','suburb','city'].any((k)=>fields[k].length<2)||fields['line1'].length<3){
   throw StateError('Enter your name, phone, street, suburb, city, province and four-digit postcode.');
  }
  if(!await widget.api.available())throw StateError('Preview unavailable.');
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
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:widget.api.session,builder:(_,__)=>Scaffold(backgroundColor:Colors.white,appBar:AppBar(backgroundColor:TeyzaDesign.marketplaceBlue,foregroundColor:Colors.white,title:const Text('Test checkout')),body:!current?const Center(child:Text('Sign in again to continue.')):ListView(padding:const EdgeInsets.all(16),children:[
  if(reference==null)...[
   const Text('GadgetGyz • Test checkout',style:TextStyle(fontSize:21,fontWeight:FontWeight.w700,color:TeyzaDesign.forest)),
   const Text('Live prices and delivery estimates. Payment is simulated. No order will be placed.'),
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
   CheckboxListTile(value:dataConsent,onChanged:busy?null:(v){
     setState((){dataConsent=v??false;pendingDelivery=false;quote=null;quotedAddress=null;error='';});
     if(dataConsent&&widget.cart.items.isNotEmpty)_quote();
   },title:const Text('Share my delivery address and basket with GadgetGyz and its courier for a guest quote.'),subtitle:const Text('Name, phone and unit stay on this phone. No supplier order will be placed.')),
   const SizedBox(height:16),
   if(busy&&quote==null)...[const LinearProgressIndicator(),const Text('Checking prices and delivery with GadgetGyz…')],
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
   if((widget.api.last?['savings']??0)>0)Text('You save '+_money(widget.api.last!['savings']),style:const TextStyle(fontWeight:FontWeight.bold,color:TeyzaDesign.forest)),
   if(widget.api.last?['priceChanged']==true)const Text('Prices changed. Review your updated Teyza total.',style:TextStyle(fontWeight:FontWeight.bold)),
   Container(margin:const EdgeInsets.symmetric(vertical:8),padding:const EdgeInsets.all(14),
    decoration:BoxDecoration(color:const Color(0xffeff8f4),borderRadius:BorderRadius.circular(16)),
    child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Row(children:[const Icon(Icons.local_shipping_outlined,color:TeyzaDesign.forest),const SizedBox(width:10),
       Expanded(child:Text(widget.api.last!['service'] as String,style:const TextStyle(fontWeight:FontWeight.bold))),
       const SizedBox(width:6),Text(_money(quote!.shipping),style:const TextStyle(fontWeight:FontWeight.bold))]),
      const SizedBox(height:8),
      Text('Estimated delivery • '+_dateLabel(quote!.from)+(quote!.from==quote!.to?'':' – '+_dateLabel(quote!.to)),style:const TextStyle(color:TeyzaDesign.forest)),
    ])),
   ListTile(title:const Text('Total (ZAR)'),trailing:Text(_money(quote!.total),style:const TextStyle(fontWeight:FontWeight.bold))),
   if(reference==null)FilledButton(onPressed:busy?null:()=>quote!.current?_pay():_quote(),child:Text('Simulate payment • ${_money(quote!.total)}')),
  ],
  if(reference!=null)FilledButton(onPressed:()=>Navigator.of(context).pop(),child:const Text('Continue shopping')),
  if(busy)const LinearProgressIndicator(),
  if(error.isNotEmpty)Text(error,style:TextStyle(color:Theme.of(context).colorScheme.error)),
 ])));
}
