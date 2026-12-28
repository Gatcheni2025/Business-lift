import 'dart:async';
import 'package:flutter/material.dart';
import 'markets.dart';
import 'shopper_design.dart';
import 'supplier_storefront.dart';
import 'shop_deep_link.dart';

/// Separate navigator with no cart, payment routes or geolocation.
class InternationalShop extends StatefulWidget {
 final String code;
 const InternationalShop(this.code,{super.key});
 @override State<InternationalShop> createState()=>_InternationalShopState();
}
class _InternationalShopState extends State<InternationalShop>{
 final store=SupplierStore();
 String term='';
 String? status,rateDay;
 bool joinEnabled=false, opened=false;
 num? fx;
 Timer? timer;
 int serial=0;
 String get code=>widget.code;
 String get currency=>markets[code]!.$2;
 @override void initState(){
  super.initState();
  unawaited(refresh());
  timer=Timer.periodic(const Duration(minutes:5),(_)=>unawaited(refresh()));
 }
 @override void dispose(){timer?.cancel();store.dispose();super.dispose();}
 Future<void> refresh()async{
  final id=++serial;
  final inventory=store.refresh();
  Map<String,dynamic>? data;
  try{data=await marketRequest('country',{'country':code});}catch(_){}
  if(!mounted||id!=serial)return;
  setState((){
   status=data==null?'offline':data['browse']==true?'open':'paused';
   joinEnabled=data?['waitlist']==true;
   final day=DateTime.tryParse((data?['date']??'').toString());
   final now=DateTime.now().toUtc();
   final rate=data?['rate'];
   fx=day!=null&&!day.isAfter(now)&&now.difference(day).inHours<120&&data?['currency']==currency&&rate is num ? rate:null;
   rateDay=fx==null?null:data!['date'] as String;
  });
  await inventory;
  if(!mounted||opened||id!=serial||status!='open')return;
  opened=true;
  final product=ShopDeepLink.parse(WidgetsBinding.instance.platformDispatcher.defaultRouteName)?.productId;
  final match=store.items.where((p)=>p.id==product).firstOrNull;
  if(match!=null)unawaited(details(match));
 }
 Future<void> join([SupplierOffer? item])async{
  final ok=await showDialog<bool>(context:context,builder:(_)=>JoinList(code,product:item?.id));
  if(mounted&&ok==true)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('You’re on the waiting list.')));
 }
 Future<void> details(SupplierOffer p)async{
  unawaited(recordDemand(code,p.id,'view'));
  final interested=await showModalBottomSheet<bool>(context:context,useSafeArea:true,isScrollControlled:true,builder:(ctx)=>
   SingleChildScrollView(padding:const EdgeInsets.all(22),child:Column(mainAxisSize:MainAxisSize.min,children:[
    SizedBox(height:225,child:SupplierPhoto(p)),Text(p.title,style:Theme.of(ctx).textTheme.titleLarge),
    Text(estimatedPrice(p.priceCents,currency,fx),style:Theme.of(ctx).textTheme.headlineSmall),
    Text('South African price • '+marketRand(p.priceCents)),
    const Text('For browsing only. No international orders or delivery.'),
    if(joinEnabled)FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Join waiting list for this product')),
    TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Back to shop'))
   ])));
  if(mounted&&interested==true&&joinEnabled)await join(p);
 }
 @override Widget build(BuildContext context)=>Scaffold(
  appBar:AppBar(backgroundColor:TeyzaDesign.marketplaceBlue,title:const TeyzaWordmark(width:108,darkSurface:true),
   actions:[IconButton(onPressed:refresh,icon:const Icon(Icons.refresh,color:Colors.white)),const MarketButton()]),
  body:SafeArea(child:ListenableBuilder(listenable:store,builder:(context,_){
   final products=store.items.where((p)=>p.domestic&&p.fresh&&!p.preview&&p.priceCents>0&&
    (p.title+' '+p.category).toLowerCase().contains(term)).toList();
   return RefreshIndicator(onRefresh:refresh,child:ListView.builder(physics:const AlwaysScrollableScrollPhysics(),
    padding:const EdgeInsets.all(16),itemCount:1+(status=='open'?products.length:0),itemBuilder:(ctx,index){
     if(index==0)return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Text(markets[code]!.$1,style:Theme.of(ctx).textTheme.headlineSmall),
      const Text('Browse only • Checkout and delivery in South Africa only.'),
      if(joinEnabled)FilledButton(onPressed:()=>join(),child:const Text('Join the waiting list')),
      if(status==null)const LinearProgressIndicator()
      else if(status=='offline')OutlinedButton(onPressed:refresh,child:const Text('Market unavailable • Retry'))
      else if(status=='paused')const Text('Browsing is paused for this country.')
      else ...[
       Text(fx==null?'Exchange rate unavailable. Showing South African rand.':'Estimated $currency prices • $rateDay • Frankfurter'),
       const SizedBox(height:12),
       TextField(onChanged:(s)=>setState(()=>term=s.trim().toLowerCase()),decoration:const InputDecoration(prefixIcon:Icon(Icons.search),hintText:'Search products or brands')),
       if(store.loading)const LinearProgressIndicator()
       else if(products.isEmpty)Text(store.failed?'Pull down to retry the catalogue.':'No matching products.'),
      ]]);
     final p=products[index-1];
     return Card(child:ListTile(contentPadding:const EdgeInsets.all(10),
      leading:SizedBox(width:64,height:64,child:SupplierPhoto(p)),title:Text(p.title,maxLines:3,overflow:TextOverflow.ellipsis),
      subtitle:Text(estimatedPrice(p.priceCents,currency,fx),style:const TextStyle(fontWeight:FontWeight.bold,color:TeyzaDesign.forest)),
      onTap:()=>details(p)));
    }));
  })));
}
