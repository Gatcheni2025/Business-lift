import 'package:flutter/material.dart';
import 'native_agent_owner.dart';
import 'native_agent_selling_page.dart';

String _rand(int c)=>'R${c~/100}.${(c%100).toString().padLeft(2,'0')}';
String _stateLabel(String value)=>value.replaceAll('_',' ');

class NativeAgentShopPage extends StatefulWidget {
  final NativeOwnerClient client;
  final bool initialOrders;
  const NativeAgentShopPage({super.key,required this.client,this.initialOrders=false});
  @override State<NativeAgentShopPage> createState()=>_NativeAgentShopPageState();
}
class _NativeAgentShopPageState extends State<NativeAgentShopPage>{
  NativeShopCatalogue? catalogue;
  List<NativeShopOrder> orders=[];
  bool busy=true,showOrders=false;
  String? message;
  @override void initState(){super.initState();showOrders=widget.initialOrders;_refresh();}
  Future<void> _load() async{
    final c=await widget.client.shopCatalogue();
    if(mounted)setState(()=>catalogue=c);
    final o=await widget.client.shopOrders();
    if(mounted)setState(()=>orders=o);
  }
  Future<void> _run(Future<void> Function() f)async{
    if(!mounted)return;
    setState((){busy=true;message=null;});
    try{await f();}
    on NativeOwnerUnavailable catch(e){if(mounted)setState(()=>message=switch(e.status){401=>'Please sign in again.',403=>'This action is not available for your current business or selling subscription.',409=>'The record changed or requires payment verification. Refresh before trying again.',_=>'Shop management is temporarily unavailable.'});}
    catch(_){if(mounted)setState(()=>message='Shop management is temporarily unavailable.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Future<void> _refresh()=>_run(_load);
  Future<void> _edit([NativeShopProduct? p])async{
    if(busy||catalogue?.sellingActive!=true)return;
    final edit=await showDialog<_ProductDraft>(context:context,builder:(_)=>_ProductDialog(product:p));
    if(edit==null||!mounted)return;
    await _run(()async{
      final c=await widget.client.saveShopProduct(existing:p,name:edit.name,category:edit.category,priceCents:edit.cents,stock:edit.stock,published:edit.published);
      if(mounted)setState(()=>catalogue=c);
    });
  }
  Future<void> _order(NativeShopOrder order,String next)async{
    if(busy)return;
    final yes=await showDialog<bool>(context:context,builder:(context)=>AlertDialog(title:Text('Mark order as ${_stateLabel(next)}?'),content:const Text('This updates the order for your customer.'),actions:[TextButton(onPressed:()=>Navigator.pop(context,false),child:const Text('Back')),FilledButton(onPressed:()=>Navigator.pop(context,true),child:const Text('Confirm'))]));
    if(yes!=true||!mounted)return;
    await _run(()async{await widget.client.updateShopOrder(order,next);await _load();});
  }
  Future<void> _selling()async{
    await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>NativeAgentSellingPage(client:widget.client)));
    if(mounted)await _refresh();
  }
  @override Widget build(BuildContext context){
    final c=catalogue;
    return Scaffold(appBar:AppBar(title:const Text('My shop'),actions:[IconButton(onPressed:busy?null:_refresh,tooltip:'Refresh',icon:const Icon(Icons.refresh))]),body:SafeArea(child:ListView(padding:const EdgeInsets.all(16),children:[
      if(busy)const LinearProgressIndicator(),
      if(message!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(message!,style:TextStyle(color:Theme.of(context).colorScheme.error))),
      if(c!=null)...[
        Card(child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text(c.sellingActive?'Selling active':'Free business listing',style:Theme.of(context).textTheme.titleLarge),
          Text(c.sellingActive?'Manage products, stock and orders. R99 from the trial end date, cancel anytime.':'Your listing remains free. Start a 7-day selling trial to add and publish products. R99 from the trial end date, cancel anytime.'),
          if(!c.sellingActive)FilledButton(onPressed:busy?null:_selling,child:const Text('Start 7-day selling trial')),
        ]))),
        const SizedBox(height:12),
        SegmentedButton<bool>(segments:const [ButtonSegment(value:false,label:Text('Products'),icon:Icon(Icons.inventory_2_outlined)),ButtonSegment(value:true,label:Text('Orders'),icon:Icon(Icons.receipt_long_outlined))],selected:{showOrders},onSelectionChanged:(v)=>setState(()=>showOrders=v.first)),
        const SizedBox(height:12),
        if(!showOrders)...[
          if(c.sellingActive)FilledButton.icon(onPressed:busy?null:()=>_edit(),icon:const Icon(Icons.add),label:const Text('Add product')),
          if(c.products.isEmpty)const Padding(padding:EdgeInsets.all(16),child:Text('No products yet.')),
          for(final p in c.products)Card(child:ListTile(title:Text(p.name),subtitle:Text('${p.category} · Stock: ${p.stock}\n${p.published?'Published':'Draft'}'),trailing:Row(mainAxisSize:MainAxisSize.min,children:[Text(_rand(p.priceCents)),if(c.sellingActive)IconButton(onPressed:busy?null:()=>_edit(p),tooltip:'Edit product',icon:const Icon(Icons.edit_outlined))]))),
        ]else...[
          if(orders.isEmpty)const Padding(padding:EdgeInsets.all(16),child:Text('No orders yet.')),
          for(final o in orders)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text('Order ${o.id.substring(0,8).toUpperCase()}',style:Theme.of(context).textTheme.titleMedium),
            Text('${_stateLabel(o.status)} · ${o.mode}'),
            if(o.totalCents!=null)Text(_rand(o.totalCents!)),
            Wrap(spacing:8,children:[for(final next in o.nextStates)OutlinedButton(onPressed:busy||(!c.sellingActive&&next=='confirmed')?null:()=>_order(o,next),child:Text(_stateLabel(next)))]),
          ]))),
        ],
      ],
      if(c==null&&!busy)OutlinedButton(onPressed:_refresh,child:const Text('Try again')),
    ])));
  }
}
class _ProductDraft{
  final String name,category;final int cents,stock;final bool published;
  const _ProductDraft(this.name,this.category,this.cents,this.stock,this.published);
}
class _ProductDialog extends StatefulWidget{
  final NativeShopProduct? product;
  const _ProductDialog({this.product});
  @override State<_ProductDialog> createState()=>_ProductDialogState();
}
class _ProductDialogState extends State<_ProductDialog>{
  late final name=TextEditingController(text:widget.product?.name??''),category=TextEditingController(text:widget.product?.category??''),price=TextEditingController(text:widget.product==null?'':_rand(widget.product!.priceCents).substring(1)),stock=TextEditingController(text:(widget.product?.stock??0).toString());
  late bool published=widget.product?.published??false;
  String? error;
  @override void dispose(){name.dispose();category.dispose();price.dispose();stock.dispose();super.dispose();}
  void _save(){
    final n=name.text.trim(),c=category.text.trim(),p=price.text.trim().replaceAll(',','.'),s=int.tryParse(stock.text.trim());
    final m=RegExp(r'^(\d{1,5})(?:\.(\d{1,2}))?$').firstMatch(p);
    final cents=m==null?null:int.parse(m.group(1)!)*100+int.parse((m.group(2)??'').padRight(2,'0'));
    if(n.isEmpty||n.length>120||c.isEmpty||c.length>80||cents==null||cents<1||cents>5000000||s==null||s<0||s>1000000){setState(()=>error='Enter a valid name, category, price and stock quantity.');return;}
    Navigator.pop(context,_ProductDraft(n,c,cents,s,published));
  }
  @override Widget build(BuildContext context)=>AlertDialog(title:Text(widget.product==null?'Add product':'Edit product'),content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
    TextField(controller:name,maxLength:120,decoration:const InputDecoration(labelText:'Product name')),
    TextField(controller:category,maxLength:80,decoration:const InputDecoration(labelText:'Category')),
    TextField(controller:price,keyboardType:const TextInputType.numberWithOptions(decimal:true),decoration:const InputDecoration(labelText:'Selling price (R)')),
    TextField(controller:stock,keyboardType:TextInputType.number,decoration:const InputDecoration(labelText:'Stock quantity')),
    SwitchListTile(value:published,onChanged:(v)=>setState(()=>published=v),title:const Text('Publish product')),
    if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
  ])),actions:[TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Cancel')),FilledButton(onPressed:_save,child:const Text('Save product'))]);
}
