import 'package:flutter/material.dart';
import 'local_benefits_api.dart';
import 'shopper_auth.dart';
import 'vps_commerce_api.dart';

/// Private purchase planning, independent of the public selling catalogue.
class ProductSourcingPage extends StatefulWidget {
  final ShopperSession session;
  final String owner;
  final LocalRequest? request;
  final ValueChanged<LocalRow> findSuppliers;
  final VoidCallback supply;
  const ProductSourcingPage({super.key,required this.session,required this.owner,
    required this.findSuppliers,required this.supply,this.request});
  @override State<ProductSourcingPage> createState()=>_ProductSourcingState();
}

class _ProductSourcingState extends State<ProductSourcingPage> {
  late final uid=widget.session.userId;
  late final api=widget.request??LocalApi(widget.session).call;
  bool busy=true,changed=false;
  String? error;
  List<LocalRow> products=[],stock=[];
  bool get valid=>!changed&&uid!=null&&uid==widget.session.userId&&widget.session.idToken!=null&&!widget.session.anonymousShopper;
  @override void initState(){super.initState();widget.session.addListener(account);load();}
  @override void dispose(){widget.session.removeListener(account);super.dispose();}
  void account(){if(mounted&&!valid)setState((){changed=true;products=[];stock=[];busy=false;error='Sign in again to manage your products.';});}
  Future<LocalRow> send(String action,[LocalRow d=const {}]) async {
    if(!valid)throw StateError('Account changed.');
    final r=await api(action,{...d,'owner':widget.owner});
    if(!mounted||!valid)throw StateError('Account changed.');
    return r;
  }
  Future<void> load() async {
    if(!valid)return;
    setState(()=>busy=true);
    try {
      final data=await send('sourcing_products');
      if(data['shop']!=widget.owner||data['products'] is! List)throw StateError('Product access unavailable.');
      final rows=(data['products'] as List).whereType<LocalRow>().toList();
      if(rows.length!=(data['products'] as List).length||rows.any((r)=>!vpsCommerceId(r['id'])||r['name'] is! String||r['category'] is! String||r['priceCents'] is! int||r['costCents'] is! int))throw StateError('Private product data unavailable.');
      final seller=await send('seller');
      final info=seller['info'];
      if(info!=null&&(info is! LocalRow||info['id']!=widget.owner))throw StateError('Business access unavailable.');
      final items=(seller['stock'] as List? ?? []).whereType<LocalRow>().where((p)=>vpsCommerceId(p['id'])&&p['name'] is String&&p['price'] is int).toList();
      if(mounted&&valid)setState((){products=rows;stock=items;error=null;});
    }catch(_){if(mounted&&valid)setState((){products=[];stock=[];error='Product costing is unavailable. Refresh after the server update.';});}
    finally{if(mounted&&valid)setState(()=>busy=false);}
  }
  Future<void> edit({LocalRow? saved,LocalRow? item})async{
    if(!valid||busy||error!=null)return;
    final catalog=saved?['catalogueProduct']??item?['id'];
    final existing=item??stock.where((p)=>p['id']==catalog).firstOrNull;
    if(catalog!=null&&existing==null){ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Update the published product first, or remove this costing record.')));return;}
    String rand(dynamic n)=>n is int?(n/100).toStringAsFixed(2):'';
    final name=TextEditingController(text:(existing?['name']??saved?['name']??'').toString());
    final category=TextEditingController(text:(existing?['category']??saved?['category']??'').toString());
    final price=TextEditingController(text:rand(existing?['price']??saved?['priceCents']));
    final cost=TextEditingController(text:rand(saved?['costCents']));
    String? problem;LocalRow? values;
    try {
      values=await showDialog<LocalRow>(context:context,builder:(ctx)=>StatefulBuilder(builder:(ctx,update)=>AlertDialog(
        title:Text(saved==null?'Add a product to buy':'Edit private product costing'),
        content:ListenableBuilder(listenable:widget.session,builder:(_,__)=>!valid?const Text('Sign in again.'):SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
          TextField(controller:name,readOnly:catalog!=null,maxLength:120,decoration:const InputDecoration(labelText:'Product or service name',hintText:'Brown bread 700 g')),
          TextField(controller:category,maxLength:80,decoration:const InputDecoration(labelText:'Category',hintText:'Groceries')),
          TextField(controller:price,readOnly:catalog!=null,keyboardType:const TextInputType.numberWithOptions(decimal:true),decoration:const InputDecoration(labelText:'Selling price per unit (R)')),
          TextField(controller:cost,key:const ValueKey('sourcing-cost'),keyboardType:const TextInputType.numberWithOptions(decimal:true),decoration:const InputDecoration(labelText:'Current cost per unit (R)',helperText:'Private • never sent to suppliers')),
          const Text('Include the pack size or service unit in the name. These details are used for buying and do not publish a product.'),
          if(problem!=null)Text(problem!,style:TextStyle(color:Theme.of(ctx).colorScheme.error)),
        ]))),
        actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),
          FilledButton(onPressed:(){if(!valid)return;final p=localCents(price.text),c=localCents(cost.text);
            if(name.text.trim().length<3||category.text.trim().isEmpty||p==null||p<1||c==null){update(()=>problem='Enter a product name, category and valid prices.');return;}
            Navigator.pop(ctx,{'id':saved?['id'],'catalogueProduct':catalog,'name':name.text.trim(),'category':category.text.trim(),'priceCents':p,'costCents':c});
          },child:const Text('Save product'))])));
    }finally{for(final c in [name,category,price,cost]){c.dispose();}}
    if(values==null||!mounted||!valid)return;
    await write('sourcing_save',values);
  }
  Future<void> write(String action,LocalRow values)async{
    if(!valid||busy)return;
    setState(()=>busy=true);
    try{await send(action,values);await load();}
    catch(_){if(mounted&&valid)setState(()=>error='Could not save. Refresh and try again.');}
    finally{if(mounted&&valid)setState(()=>busy=false);}
  }
  Future<void> remove(LocalRow p) async {
    final ok=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Remove private costing?'),content:const Text('The public product and existing requests will stay unchanged.'),actions:[
      TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),
      FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Remove'))]));
    if(ok==true&&mounted&&valid)await write('sourcing_remove',{'id':p['id']});
  }
  @override Widget build(BuildContext context)=>Scaffold(
    appBar:AppBar(title:const Text('Products & suppliers'),actions:[IconButton(tooltip:'Refresh products',onPressed:busy||!valid?null:load,icon:const Icon(Icons.refresh))]),
    body:ListView(padding:const EdgeInsets.all(16),children:[
      Text('Find better prices',style:Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight:FontWeight.w800)),
      const SizedBox(height:8),const Text('Add what your business sells and its current cost. Teyza looks for matching suppliers so you can compare prices.'),
      const SizedBox(height:12),
      if(busy)const LinearProgressIndicator(),
      if(error!=null)Text(error!),
      if(valid&&!busy&&error==null)...[
        FilledButton.icon(key:const ValueKey('sourcing-add'),onPressed:()=>edit(),icon:const Icon(Icons.add),label:const Text('Add product or service')),
        if(stock.any((p)=>!products.any((r)=>r['catalogueProduct']==p['id'])))...[
          const SizedBox(height:14),const Text('From your selling catalogue',style:TextStyle(fontWeight:FontWeight.bold)),
          for(final p in stock.where((p)=>!products.any((r)=>r['catalogueProduct']==p['id'])))
            ListTile(title:Text(p['name']),subtitle:Text(localMoney(p['price'])),trailing:TextButton(onPressed:()=>edit(item:p),child:const Text('Add cost'))),
        ],
        if(products.isNotEmpty) const Padding(padding:EdgeInsets.only(top:16,bottom:8),child:Text('Your saved products',style:TextStyle(fontWeight:FontWeight.bold))),
        for(final p in products) Card(child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text(p['name'],style:const TextStyle(fontSize:17,fontWeight:FontWeight.bold)),
          Text(p['category']),const Divider(),
          Text('Selling price  ${localMoney(p['priceCents'])}'),Text('Private cost  ${localMoney(p['costCents'])}'),
          Text('Gross margin per unit  ${localMoney((p['priceCents'] as int)-(p['costCents'] as int))}'),
          if(p['catalogueProduct']!=null&&!stock.any((s)=>s['id']==p['catalogueProduct']&&s['price']==p['priceCents']&&s['name']==p['name']))
            const Text('Catalogue changed. Update costing before comparing.'),
          Wrap(spacing:8,children:[
            FilledButton(onPressed:p['catalogueProduct']==null||stock.any((s)=>s['id']==p['catalogueProduct']&&s['price']==p['priceCents']&&s['name']==p['name'])?()=>widget.findSuppliers(p):null,child:const Text('Find suppliers')),
            TextButton(onPressed:()=>edit(saved:p),child:const Text('Edit')),
            IconButton(tooltip:'Remove costing',onPressed:()=>remove(p),icon:const Icon(Icons.delete_outline)),
          ]),
        ]))),
      ],
      if(valid)OutlinedButton.icon(onPressed:widget.supply,icon:const Icon(Icons.local_shipping_outlined),label:const Text('I supply other businesses')),
    ]));
}
