import 'package:flutter/material.dart';
import 'shopper_auth.dart';
import 'teyza_mobile_api.dart';

/// Owner-only purchasing and supplier catalogue; no purchase is committed here.
class SupplyConnectPage extends StatefulWidget {
  final ShopperSession session;
  final TeyzaMobileApi? api;
  const SupplyConnectPage({super.key, required this.session, this.api});
  @override State<SupplyConnectPage> createState()=>_SupplyConnectPageState();
}
class _SupplyConnectPageState extends State<SupplyConnectPage> {
  late final String? uid=widget.session.userId;
  TeyzaMobileApi get api=>widget.api??TeyzaMobileApi(widget.session);
  final name=TextEditingController(),unit=TextEditingController(),brand=TextEditingController(),
    area=TextEditingController(),quantity=TextEditingController(),price=TextEditingController(),
    delivery=TextEditingController(text:'0');
  List<String> categories=[];
  List<Map<String,dynamic>> records=[],products=[];
  String kind='demand',period='monthly';
  String? category,productId,error,message;
  bool busy=false,changed=false,limited=false;
  bool get valid=>mounted&&!changed&&uid!=null&&uid==widget.session.userId;
  @override void initState(){super.initState();uid;widget.session.addListener(accountListener);load();}
  void accountListener(){if(mounted&&widget.session.userId!=uid)setState((){
    changed=true;records=[];products=[];error=null;message=null;for(final c in controllers){c.clear();}
  });}
  List<TextEditingController> get controllers=>[name,unit,brand,area,quantity,price,delivery];
  @override void dispose(){widget.session.removeListener(accountListener);for(final c in controllers){c.dispose();}super.dispose();}
  List<Map<String,dynamic>> maps(dynamic value)=>value is List?value.whereType<Map>().map((v)=>Map<String,dynamic>.from(v)).toList():[];
  Future<void> load() async {
    if(!valid||busy)return;
    setState(()=>busy=true);
    try{final r=await api.call('supply_connect_list');if(!valid)return;setState((){
      categories=(r['categories'] as List).whereType<String>().toList();category??=categories.firstOrNull;
      records=maps(r['records']);products=maps(r['products']);limited=r['limited']==true;error=null;
    });}catch(e){if(valid)setState(()=>error=mobileError(e));}
    finally{if(valid)setState(()=>busy=false);}
  }
  int? cents(String s){final n=double.tryParse(s.trim().replaceAll(',','.'));return n!=null&&n.isFinite&&n>=0&&n<=999999?(n*100).round():null;}
  void selectProduct(String? id){setState((){
    productId=id;if(id==null)return;
    final p=products.firstWhere((p)=>p['id']==id);name.text=p['name']?.toString()??'';
    unit.text=p['unit']?.toString()??'';
  });}
  Future<void> save() async {
    if(!valid||busy)return;
    final qty=int.tryParse(quantity.text),cost=cents(price.text),fee=cents(delivery.text);
    if(category==null||name.text.trim().isEmpty||unit.text.trim().isEmpty||area.text.trim().isEmpty||qty==null||qty<1||
      (price.text.trim().isNotEmpty&&(cost==null||cost<=0))||(kind=='offer'&&(cost==null||cost<=0||fee==null))){
      setState(()=>error='Enter a product or service, unit, delivery area, quantity and valid prices.');return;}
    setState((){busy=true;error=null;message=null;});
    try{
      final saved=await api.call('supply_connect_save',{'kind':kind,'category':category,'name':name.text,'unit':unit.text,
        'brand':brand.text,'area':area.text,'quantity':qty,'priceCents':cost,'period':period,
        if(kind=='offer')'deliveryCents':fee,if(kind=='demand'&&productId!=null)'productId':productId});
      if(!valid)return;setState(()=>message='Saved. ${saved['matches']??0} potential matching businesses${saved['matchSampleLimited']==true?' (limited search)':''}.');
    }catch(e){if(valid)setState(()=>error=mobileError(e));}
    finally{if(valid)setState(()=>busy=false);}
    if(valid)await load();
  }
  Future<void> act(String action,String id)async{
    if(!valid||busy)return;setState((){busy=true;error=null;message=null;});
    try{final r=await api.call(action,{'id':id});if(valid)setState(()=>message=action=='supply_connect_match'?
      '${r['matches']??0} potential matching businesses${r['matchSampleLimited']==true?' (limited search)':''}.':'Record removed.');}
    catch(e){if(valid)setState(()=>error=mobileError(e));}finally{if(valid)setState(()=>busy=false);}
    if(valid&&action=='supply_connect_remove')await load();
  }
  Widget field(TextEditingController c,String label,{bool number=false})=>Padding(
    padding:const EdgeInsets.only(bottom:12),child:TextField(controller:c,enabled:!busy,
      keyboardType:number?const TextInputType.numberWithOptions(decimal:true):TextInputType.text,
      decoration:InputDecoration(labelText:label,border:const OutlineInputBorder())));
  String money(dynamic n)=>n is num?'R${(n/100).toStringAsFixed(2)}':'Not provided';
  @override Widget build(BuildContext context)=>Scaffold(
    appBar:AppBar(title:const Text('Supply Connect'),actions:[IconButton(onPressed:busy||changed?null:load,icon:const Icon(Icons.refresh))]),
    body:changed?const Center(child:Text('Account changed. Reopen this page.')):ListView(padding:const EdgeInsets.all(16),children:[
      const Text('Buy smarter. Sell more.',style:TextStyle(fontSize:24,fontWeight:FontWeight.bold)),
      const Text('Record what you buy or supply. Teyza matches relevant demand by product, pack size and delivery locality.'),
      const SizedBox(height:12),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(message!=null)Text(message!,style:const TextStyle(color:Color(0xff087d5e))),
      if(busy)const LinearProgressIndicator(),
      const SizedBox(height:12),
      SegmentedButton<String>(segments:const [ButtonSegment(value:'demand',label:Text('I purchase')),ButtonSegment(value:'offer',label:Text('I supply'))],
        selected:{kind},onSelectionChanged:busy?null:(s)=>setState((){kind=s.first;productId=null;price.clear();})),
      const SizedBox(height:12),
      if(kind=='demand'&&products.isNotEmpty)DropdownButtonFormField<String>(
        isExpanded:true,value:productId,decoration:const InputDecoration(labelText:'Use an existing product (optional)'),
        items:[const DropdownMenuItem<String>(value:null,child:Text('New purchasing requirement')),
          for(final p in products)DropdownMenuItem<String>(value:p['id'].toString(),child:Text(p['name'].toString(),overflow:TextOverflow.ellipsis))],
        onChanged:busy?null:selectProduct),
      if(productId!=null)Padding(padding:const EdgeInsets.symmetric(vertical:8),child:Text('Current selling price: ${money(products.firstWhere((p)=>p['id']==productId)['priceCents'])}')),
      const SizedBox(height:12),
      DropdownButtonFormField<String>(isExpanded:true,value:category,
        decoration:const InputDecoration(labelText:'Category',border:OutlineInputBorder()),
        items:[for(final c in categories)DropdownMenuItem(value:c,child:Text(c,overflow:TextOverflow.ellipsis))],
        onChanged:busy?null:(v)=>setState(()=>category=v)),
      const SizedBox(height:12),
      field(name,'Product or service name'),field(brand,'Brand / specification (if applicable)'),
      field(unit,'Pack size or service unit'),field(area,'Delivery locality (e.g. Umlazi, Durban)'),
      field(quantity,kind=='demand'?'Typical purchasing quantity':'Minimum order quantity',number:true),
      if(kind=='demand')...[
        DropdownButtonFormField<String>(value:period,decoration:const InputDecoration(labelText:'Buying frequency'),
          items:[for(final p in ['daily','weekly','monthly','once'])DropdownMenuItem(value:p,child:Text(p))],
          onChanged:busy?null:(v)=>setState(()=>period=v??'monthly')),
        const SizedBox(height:12),
      ],
      field(price,kind=='demand'?'Current cost per unit (R, optional)':'Wholesale price per unit (R)',number:true),
      if(kind=='offer')field(delivery,'Delivery fee per qualifying order (R)',number:true),
      const Text('Pricing is private. Initial matching identifies potential connections; it does not confirm availability, negotiate a contract or place an order.'),
      const SizedBox(height:12),
      FilledButton(onPressed:busy||categories.isEmpty?null:save,child:const Text('Save and find matches')),
      const SizedBox(height:24),const Text('Saved requirements and offers',style:TextStyle(fontSize:20,fontWeight:FontWeight.bold)),
      if(limited)const Text('Showing the first 200 records.'),
      if(records.isEmpty)const Text('No saved records yet.'),
      for(final r in records)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Text('${r['name']} · ${r['unit']}',style:const TextStyle(fontWeight:FontWeight.bold)),
        Text('${r['kind']=='offer'?'Supplying':'Purchasing'} · ${r['area']} · ${r['quantity']} ${r['period']}'),
        Text('Unit price: ${money(r['priceCents'])}'),
        Wrap(children:[TextButton(onPressed:busy?null:()=>act('supply_connect_match',r['id'].toString()),child:const Text('Find matches')),
          TextButton(onPressed:busy?null:()=>act('supply_connect_remove',r['id'].toString()),child:const Text('Remove'))])
      ])))
    ]));
}
