part of 'supplier_storefront.dart';

// Image diagnostics, 28 December. Suppress only from promotional surfaces.
const _imageHolds = <String>{
  '06fcdf3a0167d30a7970bea761ee6fbf6f26286de868a1fe52dad2c4c9d02365',
  '2a7dfe3c13622dc4e25d74821c7661a7e68967891fa5cfbec4f0721a3915908a',
  'a0133545ba491418c977c90b37cb3b56f55350646182085c1d6d2185c9d154de',
  '58ee45f2eb0c8944c89c525399981a01f6ecc53a9e9d0cb639547311658bcf5e',
  '8516661b3a48fb1f1efea69adf55bfcd5ab00b7cae2b0f9a1d813c6dee985680',
  '33fc7551b20fcb13cae2a5a4fc2c07fbe58a52ae3044adc8cba095d0b8ee7937',
  '1e1625c1b08a7bcc5c7db544b444b64b69f263e30af0e543465320496df5c9c6',
  '806b29d50d4e011e6124a14c2b1441f51c7af4b86a266741f7aa2f41538b7d42',
  '4250031c736b41c638f20170d6641cdcf39b9f9fff0048cb61c56bbe124528ff',
  '9de5d980985645f772a241dcde6a025161b52004af129cde8a477e5cf7fd9bcd',
  '0a5381e2e60b67a4545bf3825a2e3491a1203864ddb9b5a6ed5ec1a3ef6e9871',
  '5b2ed1892ce241d0b95e05f30727846247d955551a19739a63285230d4eb6912',
  'b7617d4464d8869e488a7b5aab551cf4439b1141554cf1f0a7e269970537bf53',
  '1924eb543302ec1f88e4f3fdf7b85ee9a9f02d03b97eae058bdfa22e423f2fd8',
  'ba2f391dde54054922f7ac04c53f694ed5fae31f83c1978944575bca75beaa2a',
  'f7f75e88c2666a6b98a37b78dc89f3aca8f273aa293d32990d0124b831b354ee',
  'b204eb8df594d1d66f14b863bc5dda103b54b4715b46cb00041fa4f49db8a569',
  '21de28a7d0e4bb5dab3d3b6c18eda793b340b6b28964dd9f271db32b83b1f470',
  '30a9fe85eb015e4b6fcb746cbb7717c5bff00d369864e932031f036aa37f135a',
  '49878f4bb2c4e3ee3fb0c3d4f30ff9f1a5131fd9a3b61efaa1ff95e50c1b236a',
  '5b8d9db045c83220a66b4a46777262409363913c9e371b5c57ba02d2106beb43',
};

int get _hour => DateTime.now().millisecondsSinceEpoch ~/ 3600000;
String _department(SupplierOffer p) => p.category.split(' / ').first.trim();

List<SupplierOffer> discoveryOrder(List<SupplierOffer> rows,int hour) {
  if (!rows.any((p)=>p.domestic)) return rows;
  final buckets=<String,List<SupplierOffer>>{};
  final held=<SupplierOffer>[];
  for(final p in rows){
    if(!p.domestic || !p.fresh || p.preview || _imageHolds.contains(p.id)){
      held.add(p);
    }else{
      (buckets[_department(p)]??=[]).add(p);
    }
  }
  final groups=buckets.values.toList();
  if(groups.isEmpty)return rows;
  final picks=<SupplierOffer>[];
  for(var j=0;j<groups.length;j++){
    final g=groups[(j+hour)%groups.length];
    picks.add(g[(hour~/groups.length)%g.length]);
  }
  final selected=picks.toSet();
  return [...picks,for(final g in groups) ...g.where((p)=>!selected.contains(p)),...held];
}

List<SupplierOffer> relatedOffers(SupplierOffer item,List<SupplierOffer> rows,int hour){
  const stop={'and','with','for','the','black','white','red','blue','silver','grey','new','gold','green','pack','pro','max','plus','mini','set','type','led','usb','dual','gen'};
  Set<String> terms(String s)=>RegExp('[a-z0-9]{3,}').allMatches(s.toLowerCase()).map((m)=>m[0]!).toSet().difference(stop);
  final keywords=terms(item.title);
  final department=_department(item);
  final scores=<(int,int,SupplierOffer)>[];
  for(final p in rows){
    if(!p.domestic||!p.fresh||p.preview||p.id==item.id||p.title==item.title||
        _imageHolds.contains(p.id)||_department(p)!=department)continue;
    final exact=p.category==item.category&&p.category.contains(' / ');
    final overlap=keywords.intersection(terms(p.title)).length;
    if(!exact&&overlap==0)continue;
    scores.add((4*overlap+(exact?2:0),Object.hash(p.id,hour),p));
  }
  scores.sort((a,b)=>a.$1==b.$1?a.$2.compareTo(b.$2):b.$1.compareTo(a.$1));
  return scores.take(4).map((r)=>r.$3).toList();
}

// Presentation only. Never read prices, stock, payment links or HTML from this source.
Map<String,String> parseShopDescriptions(String source){
  if(source.contains('<!DOCTYPE')||source.contains('<!ENTITY'))return {};
  final doc=xml.XmlDocument.parse(source);
  final out=<String,String>{}, seen=<String>{};
  for(final row in doc.findAllElements('item')){
    String field(String key)=>row.childElements.where((x)=>x.name.local==key).single.innerText;
    try{
      final key=field('id');
      if(!RegExp(r'^gg-[a-zA-Z0-9_-]{43}$').hasMatch(key))continue;
      final id=base64Url.decode(key.substring(3)+'=').map((b)=>b.toRadixString(16).padLeft(2,'0')).join();
      if(!seen.add(id)){out.remove(id);continue;}
      final description=field('description');
      if(description.length<=2400)out[id]=description;
    }on StateError{continue;}on FormatException{continue;}
  }
  return out;
}

List<String> shopDetails(SupplierOffer p,String? raw){
  final prefix=p.title+' — '+p.category+' · ';
  if(!p.domestic||!p.fresh||raw==null||!raw.startsWith(prefix))return [];
  return raw.substring(prefix.length).split(' · ').where((v)=>v.trim().isNotEmpty&&v.length<=160&&!v.contains(RegExp(r'[<>\r\n]'))).take(9).toList();
}

Future<Map<String,String>> _readDescriptions() async {
  final client=http.Client();
  try{
    final request=http.Request('GET',Uri.https('teyza.co.za','/products/teyza-merchant.xml'))..followRedirects=false;
    final response=await client.send(request).timeout(const Duration(seconds:10));
    const limit=8*1024*1024;
    if(response.statusCode!=200||(response.contentLength??0)>limit)return {};
    final bytes=BytesBuilder(copy:false);
    await for(final chunk in response.stream.timeout(const Duration(seconds:8))){
      if(bytes.length+chunk.length>limit)return {};
      bytes.add(chunk);
    }
    return await compute(parseShopDescriptions,utf8.decode(bytes.takeBytes()));
  }catch(_){return {};}finally{client.close();}
}

class _DiscoveryPanel extends StatefulWidget{
  final SupplierStore store;
  final SupplierOffer item;
  const _DiscoveryPanel(this.store,this.item,{super.key});
  @override State<_DiscoveryPanel> createState()=>_DiscoveryPanelState();
}
class _DiscoveryPanelState extends State<_DiscoveryPanel>{
  late Future<Map<String,String>> source;
  @override void initState(){
    super.initState();
    source=widget.store.descriptions();
    WidgetsBinding.instance.addPostFrameCallback((_){
      if(mounted&&widget.store.remember)widget.store.recordView(widget.item.id);
    });
  }
  @override Widget build(BuildContext context){
    final p=widget.item,store=widget.store;
    return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      const SizedBox(height:12),
      const Text('Product details',style:TextStyle(fontWeight:FontWeight.w800,fontSize:20,color:TeyzaDesign.forest)),
      const SizedBox(height:6),
      Text(p.category),
      FutureBuilder<Map<String,String>>(future:source,builder:(_,snapshot){
        final parts=shopDetails(p,snapshot.data?[p.id]);
        if(parts.isEmpty){
          if(snapshot.connectionState==ConnectionState.waiting)return const LinearProgressIndicator();
          final sizes=RegExp(r'\b\d+(?:\.\d+)?(?:\s*[x×]\s*\d+){0,2}\s*(?:mm|cm|inch|ghz|gb|tb|mbps|gbps|mah|watts?|hz)\b',caseSensitive:false).allMatches(p.title).map((m)=>m[0]!).toSet();
          return Padding(padding:const EdgeInsets.only(top:8),child:Text(sizes.isEmpty?'No additional specifications supplied.':'Listed measurements · '+sizes.join(' · ')));
        }
        return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          for(final part in parts)Container(padding:const EdgeInsets.symmetric(vertical:10),
            decoration:const BoxDecoration(border:Border(bottom:BorderSide(color:Color(0xFFE0EBE7)))),
            child:Text(part,style:const TextStyle(height:1.4))),
        ]);
      }),
      ListenableBuilder(listenable:store,builder:(_,child){
        final others=relatedOffers(p,store.items,_hour);
        return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          SwitchListTile.adaptive(contentPadding:EdgeInsets.zero,title:const Text('Remember recently viewed'),
            subtitle:const Text('This session only. Turn off to clear.'),value:store.remember,
            onChanged:(v)=>store.recordView(v?p.id:null)),
          if(others.isNotEmpty)_DiscoveryStrip('You may also like',others,store),
        ]);
      }),
    ]);
  }
}

class _DiscoveryStrip extends StatelessWidget{
  final String label;
  final List<SupplierOffer> products;
  final SupplierStore store;
  const _DiscoveryStrip(this.label,this.products,this.store);
  @override Widget build(BuildContext context)=>Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Row(children:[
      Expanded(child:Text(label,style:const TextStyle(fontSize:18,fontWeight:FontWeight.w800,color:TeyzaDesign.forest))),
      if(label=='Recently viewed')TextButton(onPressed:()=>store.recordView(null),child:const Text('Clear & turn off')),
    ]),
    const SizedBox(height:8),
    SizedBox(height:154+MediaQuery.textScalerOf(context).scale(14)*4.5,
      child:ListView.separated(scrollDirection:Axis.horizontal,itemCount:products.length,separatorBuilder:(_,i)=>const SizedBox(width:12),
        itemBuilder:(context,i){
          final p=products[i];
          return SizedBox(width:138,child:Material(color:Colors.white,child:InkWell(
            onTap:()=>openSupplierOffer(context,store,p),
            child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
              SizedBox.square(dimension:138,child:SupplierPhoto(p)),
              const SizedBox(height:6),
              Text(p.title,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:14,height:1.2)),
              Text(p.priceLabel,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:14,fontWeight:FontWeight.w800,color:TeyzaDesign.forest)),
            ]))));
        })),
  ]);
}
