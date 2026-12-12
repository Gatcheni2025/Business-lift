import 'package:flutter/material.dart';
import 'shopper_auth.dart';
import 'teyza_mobile_api.dart';
import 'vps_commerce_api.dart';
import 'local_market_categories.dart';

class VpsMerchantProductsPage extends StatefulWidget{
 final ShopperSession session;
 final String registrationId;
 final VpsCommerceApi? api;
 const VpsMerchantProductsPage({super.key,required this.session,required this.registrationId,this.api});
 @override State<VpsMerchantProductsPage> createState()=>_VpsMerchantProductsState();
}
class _VpsMerchantProductsState extends State<VpsMerchantProductsPage>{
 late final api=widget.api??VpsCommerceApi(widget.session);
 late final uid=widget.session.userId;
 bool active=false,loading=true,changed=false;
 int generation=0;
 String? error;
 List<Map<String,dynamic>> products=[];
 bool get same=>!changed&&uid!=null&&widget.session.userId==uid&&widget.session.idToken!=null&&!widget.session.anonymousShopper;
 @override void initState(){super.initState();widget.session.addListener(account);load();}
 @override void dispose(){generation++;widget.session.removeListener(account);super.dispose();}
 void account(){if(mounted&&!same)setState((){changed=true;generation++;active=false;products=[];loading=false;error='Your account changed. Reopen your business.';});}
 void accept(Map<String,dynamic> result){
  if(result['registrationId']!=widget.registrationId||result['sellingActive'] is! bool||result['products'] is! List)throw const FormatException('Business access could not be verified.');
  final rows=mobileRows(result['products']);
  if(rows.any((p)=>!vpsCommerceId(p['id'])||p['revision'] is! int||p['name'] is! String||p['category'] is! String||p['priceCents'] is! int||p['stock'] is! int||p['published'] is! bool))throw const FormatException('Invalid product catalogue.');
  active=result['sellingActive']==true;products=rows;
 }
 Future<void> load()async{
  if(!same)return;
  final n=++generation;setState((){loading=true;error=null;});
  try{final r=await api.call('merchant_products');if(mounted&&same&&n==generation)setState(()=>accept(r));}
  catch(e){if(mounted&&same&&n==generation)setState(()=>error=mobileError(e));}
  finally{if(mounted&&n==generation)setState(()=>loading=false);}
 }
 Future<void> edit([Map<String,dynamic>? old])async{
  if(!active||!same||loading)return;
  final name=TextEditingController(text:old?['name']?.toString()??'');
  final category=TextEditingController(text:old?['category']?.toString()??'');
  final price=TextEditingController(text:old==null?'':((old['priceCents'] as int)/100).toStringAsFixed(2));
  final stock=TextEditingController(text:old?['stock']?.toString()??'0');
  var published=old?['published']==true;String? invalid;
  Map<String,dynamic>? data;
  try{
   data=await showDialog<Map<String,dynamic>>(context:context,builder:(ctx)=>StatefulBuilder(builder:(ctx,update)=>AlertDialog(
    title:Text(old==null?'Add product':'Edit product'),
    content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
     TextField(controller:name,maxLength:120,decoration:const InputDecoration(labelText:'Product name')),
     DropdownButton<String>(key:const ValueKey('merchant-market-category'),isExpanded:true,
      hint:const Text('Choose a shopping category'),
      items:shoppingMarketCategories.map((g)=>DropdownMenuItem(value:g.label,child:Text(g.label,overflow:TextOverflow.ellipsis))).toList(),
      onChanged:(v){if(v!=null)update(()=>category.text=v);}),
     TextField(controller:category,maxLength:80,decoration:const InputDecoration(labelText:'Category',helperText:'Choose above or enter a specific product type')),
     TextField(controller:price,keyboardType:const TextInputType.numberWithOptions(decimal:true),decoration:const InputDecoration(labelText:'Price (R)')),
     TextField(controller:stock,keyboardType:TextInputType.number,decoration:const InputDecoration(labelText:'Available stock')),
     SwitchListTile(title:const Text('Publish for sale'),value:published,onChanged:(v)=>update(()=>published=v)),
     if(invalid!=null)Text(invalid!,style:TextStyle(color:Theme.of(ctx).colorScheme.error))
    ])),
    actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),
     FilledButton(onPressed:(){
      final amount=price.text.trim(),n=int.tryParse(stock.text.trim());
      if(name.text.trim().isEmpty||category.text.trim().isEmpty||!RegExp(r'^[0-9]{1,5}(\.[0-9]{1,2})?$').hasMatch(amount)||n==null||n<0||n>1000000){update(()=>invalid='Enter a valid name, category, price and quantity.');return;}
      final parts=amount.split('.'),cents=int.parse(parts[0])*100+(parts.length==2?int.parse(parts[1].padRight(2,'0')):0);
      if(cents<1||cents>5000000){update(()=>invalid='Price must be between R0.01 and R50,000.');return;}
      Navigator.pop(ctx,{'name':name.text.trim(),'category':category.text.trim(),'priceCents':cents,'stock':n,'published':published});
     },child:const Text('Save product'))],
   )));
  }finally{name.dispose();category.dispose();price.dispose();stock.dispose();}
  if(data==null||!mounted||!same||!active||loading)return;
  final n=++generation;setState((){loading=true;error=null;});
  try{
   final r=await api.call('merchant_product_save',{'id':old?['id'],'revision':old?['revision']??0,'product':data});
   if(mounted&&same&&n==generation)setState(()=>accept(r));
  }catch(e){if(mounted&&same&&n==generation)setState(()=>error=mobileError(e));}
  finally{if(mounted&&n==generation)setState(()=>loading=false);}
 }
 @override Widget build(BuildContext context)=>Scaffold(appBar:AppBar(title:const Text('Products and stock'),actions:[IconButton(onPressed:loading||!same?null:load,icon:const Icon(Icons.refresh),tooltip:'Refresh')]),
  floatingActionButton:active&&same&&!loading?FloatingActionButton(onPressed:()=>edit(),child:const Icon(Icons.add)):null,
  body:ListView(padding:const EdgeInsets.all(16),children:[
   if(loading)const LinearProgressIndicator(),
   if(error!=null)Text(error!),
   if(!loading&&error==null&&!active)const Text('Your R99 selling subscription must be active before you can publish products. Listing membership is separate.'),
   if(active&&products.isEmpty)const Text('Add your first product.'),
   for(final p in products)Card(child:ListTile(title:Text(p['name'] as String),subtitle:Text((p['category'] as String)+' · '+money(p['priceCents'] as int)+' · Stock '+p['stock'].toString()+(p['published']==true?' · Published':' · Draft')),trailing:const Icon(Icons.edit_outlined),onTap:active&&!loading?()=>edit(p):null))
  ]));
}
