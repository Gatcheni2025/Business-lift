import 'dart:typed_data';
import 'package:image_picker/image_picker.dart' show ImagePicker, ImageSource;
import 'dart:convert';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';
import 'shopper_auth.dart';
import 'shopper_design.dart';

const _green = TeyzaDesign.forest;
const _tools = [
 ('Business health assessment', Icons.monitor_heart_outlined, 'Build your growth plan'),
 ('Marketing studio', Icons.palette_outlined, 'Posters, adverts, catalogues and QR codes'),
 ('Business calculator', Icons.calculate_outlined, 'Selling price, margin and break-even'),
 ('Quotes & invoices', Icons.receipt_long_outlined, 'Create and share branded documents'),
 ('Customer management', Icons.people_outline, 'Enquiries, orders and follow-ups'),
 ('Stock management', Icons.inventory_2_outlined, 'Spot low stock and plan purchases'),
 ('Business Academy', Icons.school_outlined, 'A daily lesson and practical exercise'),
 ('Business opportunities', Icons.explore_outlined, 'Suppliers, tenders and funding'),
];
const _checks = [
 ('Can customers find you online?', 'Publish a catalogue with your contact details in Marketing studio.'),
 ('Do you know your profit on every sale?', 'Check the margin on your top three products in Business calculator.'),
 ('Do you follow up on enquiries?', 'Record each open enquiry with a follow-up date in Customer management.'),
 ('Can you deliver each order on time?', 'Check supplies and set a reorder level for each essential item.'),
 ('Do you confirm prices in writing?', 'Send a written quote with a validity date before starting work.'),
];
const _lessons = [
 ('Know your customer','A clear offer starts with a specific customer. Write one sentence naming who you serve and the problem you solve.'),
 ('Price the full job','Small expenses add up. Add packaging, travel and labour to one product cost and recalculate the selling price.'),
 ('Make buying easy','A useful advert answers what, how much and how to order. Make a poster with one clear next step.'),
 ('Keep a promise','A follow-up date gives customers certainty. Pick three open enquiries and schedule the next contact.'),
 ('Protect your stock','Reorders take time. Multiply average daily sales by supplier lead time and add a buffer for your busiest item.'),
 ('Win repeat orders','After a delivery, ask what worked and what could improve. Record one change to try next week.'),
 ('Review the week','Compare quotes sent with orders won. Choose one change to your offer and track the result next week.'),
];

({int price,double margin,int? units}) businessPrice(int cost,int margin,int fixed){
 if(cost<=0||margin<0||margin>=100||fixed<0)throw ArgumentError();
 final price=(cost*100+99-margin)~/(100-margin);
 final gain=price-cost;
 return (price:price,margin:gain*100/price,units:fixed==0?0:gain==0?null:(fixed+gain-1)~/gain);
}
String _rand(int cents)=>'R${(cents/100).toStringAsFixed(2)}';
int? _cents(String value){
 final s=value.trim().replaceAll(',','.');
 if(!RegExp(r'^\d{1,8}(\.\d{1,2})?$').hasMatch(s))return null;
 final parts=s.split('.');
 return int.parse(parts.first)*100+(parts.length==1?0:int.parse(parts.last.padRight(2,'0')));
}

 const _journeys = {
  'Start': [
   ('Identify your biggest gap',0),
   ('Price your first product or service',2),
   ('Create a poster with a way to order',1),
   ('Record your first enquiry',4),
  ],
  'Grow': [
   ('Share a specific offer with a QR code',1),
   ('Follow up on new enquiries',4),
   ('Send your next quote',3),
   ('Look for a supplier or tender',7),
  ],
  'Run': [
   ('Review orders and follow-ups',4),
   ('Check what needs replenishing',5),
   ('Review costs and monthly targets',2),
   ('Complete today’s lesson',6),
  ],
 };

class BusinessHub extends StatefulWidget{
 const BusinessHub({super.key,required this.session,required this.name,required this.orders,required this.chat,required this.suppliers});
 final ShopperSession session;
 final String name;
 final VoidCallback orders,chat,suppliers;
 @override State<BusinessHub> createState()=>_BusinessHubState();
}

class _BusinessHubState extends State<BusinessHub>{
 static const storage=FlutterSecureStorage();
 late final uid=widget.session.userId;
 late final keyName='owner-tools-${base64Url.encode(utf8.encode(jsonEncode([uid,widget.name])))}';
 final preview=GlobalKey();
 final fields=<String,String>{};
 Map<String,dynamic> records={};
 bool ready=false,failed=false,saving=false;
 int? page;
 String format='Poster';
 int? editing;
 Uint8List? photo;
 bool get active=>mounted&&uid!=null&&widget.session.userId==uid;
 List get rows=>records['p$page'] as List? ?? [];
 String field(String name)=>fields[name]?.trim()??'';
 @override void initState(){super.initState();load();}
 Future<void> load()async{
  try{
   final raw=await storage.read(key:keyName);
   if(active)setState((){records=raw==null?{}:jsonDecode(raw) as Map<String,dynamic>;ready=true;failed=false;});
  }catch(_){if(active)setState(()=>failed=true);}
 }
 void message(String text){if(active)ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(text)));}
 Future<void> save(String key,Object value,{bool reset=false})async{
  if(!active||saving)return;
  setState(()=>saving=true);
  final next={...records,key:value};
  try{
   await storage.write(key:keyName,value:jsonEncode(next));
   if(active)setState((){records=next;if(reset){editing=null;fields.clear();revision++;}});
  }catch(_){message('Unable to save on this device. Please try again.');}
  finally{if(mounted)setState(()=>saving=false);}
 }
 int revision=0;
 void go(int? next)=>setState((){
  page=next;photo=null;editing=null;fields.clear();revision++;
  format=next==3?'Quote':'Poster';
 });
 Widget input(String label,{bool number=false,int lines=1})=>Padding(
  padding:const EdgeInsets.only(bottom:12),
  child:TextFormField(key:ValueKey('$revision-$label'),initialValue:fields[label],enabled:!saving,
   keyboardType:number?const TextInputType.numberWithOptions(decimal:true):TextInputType.text,
   maxLength:lines==1?90:420,maxLines:lines,decoration:InputDecoration(labelText:label,counterText:'',border:const OutlineInputBorder()),
   onChanged:(value)=>setState(()=>fields[label]=value)));
 Widget action(String label,IconData icon,VoidCallback tap)=>Card(
  color:Colors.white,elevation:0,child:ListTile(leading:Icon(icon,color:_green),title:Text(label),trailing:const Icon(Icons.chevron_right),onTap:tap));
 void leave(VoidCallback callback){if(active){Navigator.pop(context);callback();}}
 Future<void> open(String url)async{
  try{if(await launchUrl(Uri.parse(url),mode:LaunchMode.externalApplication))return;}catch(_){}
  message('Could not open $url');
 }
 @override Widget build(BuildContext context)=>ListenableBuilder(listenable:widget.session,builder:(_,_)=>PopScope(
  canPop:page==null,
  onPopInvokedWithResult:(popped,_){if(!popped&&!saving)go(null);},
  child:Scaffold(backgroundColor:const Color(0xfff3f7f6),
   appBar:AppBar(backgroundColor:TeyzaDesign.marketplaceBlue,foregroundColor:Colors.white,
    title:Text(page==null?'Business tools':_tools[page!].$1),
    leading:page==null?null:BackButton(onPressed:(){if(!saving)go(null);})),
   body:!active?const Center(child:Text('Please sign in again.')):failed?Center(child:TextButton(onPressed:load,child:const Text('Could not read saved records. Retry'))):
    !ready?const Center(child:CircularProgressIndicator()):SingleChildScrollView(key:ValueKey(page),padding:const EdgeInsets.all(16),child:Column(
     crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Text(widget.name,style:const TextStyle(fontSize:22,fontWeight:FontWeight.bold,color:_green)),
      const SizedBox(height:8),
      const Text('Saved records stay on this device. Drafts are cleared when you leave a tool.'),
      const SizedBox(height:16),
      if(page==null)...priorities(),
      if(page==null)for(final (i,tool) in _tools.indexed)
       Card(color:Colors.white,elevation:0,child:ListTile(contentPadding:const EdgeInsets.all(10),
        leading:CircleAvatar(backgroundColor:const Color(0xffffedb7),child:Icon(tool.$2,color:_green)),
        title:Text(tool.$1,style:const TextStyle(fontWeight:FontWeight.bold)),subtitle:Text(tool.$3),
        trailing:const Icon(Icons.chevron_right),onTap:()=>go(i)))
      else ...section(),
     ])))));
 List<Widget> priorities(){
  final today=DateTime.now().toIso8601String().split('T').first;
  final due=(records['p4'] as List? ?? []).where((r)=>r[3].toString().compareTo(today)<=0).length;
  final low=(records['p5'] as List? ?? []).where((r)=>int.parse(r[1])<=int.parse(r[2])).length;
  final goal=records['goal'] as String? ?? 'Start';
  final steps=_journeys[goal]!;
  final index=steps.indexWhere((s)=>records['done-$goal-${s.$2}']!=true);
  return [
   if(due>0)action('Follow-ups due · $due',Icons.event,()=>go(4)),
   if(low>0)action('Low stock · $low',Icons.inventory_2_outlined,()=>go(5)),
   Card(color:_green,child:Padding(padding:const EdgeInsets.all(16),child:Column(
    crossAxisAlignment:CrossAxisAlignment.stretch,children:[
     const Text('What do you want to do?',style:TextStyle(color:Colors.white,fontWeight:FontWeight.bold,fontSize:18)),
     Wrap(spacing:8,children:[for(final name in _journeys.keys)
      ChoiceChip(label:Text(name),selected:name==goal,onSelected:saving?null:(_)=>save('goal',name))]),
     if(index>=0)...[
      Text('Step ${index+1} of ${steps.length}',style:const TextStyle(color:Colors.white70)),
      action(steps[index].$1,Icons.arrow_forward,()=>go(steps[index].$2)),
      TextButton(onPressed:saving?null:()=>save('done-$goal-${steps[index].$2}',true),
       child:const Text('Mark step complete',style:TextStyle(color:Colors.white))),
     ]else const Text('Plan complete. Review your results and choose another goal.',style:TextStyle(color:Colors.white)),
     if(index!=0)TextButton(onPressed:saving?null:()=>save('done-$goal-${steps[index<0?steps.length-1:index-1].$2}',false),
      child:const Text('Undo last step',style:TextStyle(color:Colors.white))),
    ]))),
   const Padding(padding:EdgeInsets.symmetric(vertical:10),child:Text('All business tools',style:TextStyle(fontSize:18,fontWeight:FontWeight.bold))),
  ];
 }
 List<Widget> section(){
  switch(page){
   case 0:
    return [
     for(final (i,check) in _checks.indexed)CheckboxListTile(title:Text(check.$1),value:records['check$i']==true,
      onChanged:saving?null:(v)=>save('check$i',v==true)),
     const Divider(),const Text('Your growth plan',style:TextStyle(fontSize:20,fontWeight:FontWeight.bold)),
     if(_checks.indexed.every((e)=>records['check${e.$1}']==true))const Text('All five habits are in place. Review orders and margins again next week.'),
     for(final (i,check) in _checks.indexed)if(records['check$i']!=true)
      action(check.$2,Icons.arrow_forward,()=>go([1,2,4,5,3][i])),
    ];
   case 1:case 3:return creative();
   case 2:
    final cost=_cents(field('Unit cost (R)')),fixed=_cents(field('Monthly fixed costs (R)'));
    final margin=int.tryParse(field('Target margin (%)'));
    final result=cost!=null&&cost>0&&fixed!=null&&margin!=null&&margin>=0&&margin<100?businessPrice(cost,margin,fixed):null;
    return [
     input('Unit cost (R)',number:true),input('Target margin (%)',number:true),input('Monthly fixed costs (R)',number:true),
     if(result==null)const Text('Enter a positive cost, a whole margin from 0 to 99 and monthly costs including zero.')
     else Card(child:Padding(padding:const EdgeInsets.all(18),child:Text('Selling price  ${_rand(result.price)}\nMargin  ${result.margin.toStringAsFixed(2)}%\nProfit per unit before fixed costs  ${_rand(result.price-cost!)}\nBreak-even per month  ${result.units??"Unreachable"} units',style:const TextStyle(fontSize:17,height:1.7)))),
    ];
   case 4:case 5:return register();
   case 6:
    final now=DateTime.now(),day=DateTime.now().toIso8601String().split('T').first;
    final lesson=_lessons[now.weekday-1];
    return [Text('Today · ${lesson.$1}',style:const TextStyle(fontWeight:FontWeight.bold,fontSize:20)),
     Padding(padding:const EdgeInsets.symmetric(vertical:16),child:Text(lesson.$2)),
     FilledButton(onPressed:saving||records['lesson']==day?null:()=>save('lesson',day),child:Text(records['lesson']==day?'Completed today':'Mark exercise complete')),
     const SizedBox(height:20),const Text('Weekly programme'),
     for(final item in _lessons)ExpansionTile(title:Text(item.$1),children:[Text(item.$2)])];
   default:return [
    action('Supply Connect',Icons.handshake_outlined,()=>leave(widget.suppliers)),
    action('Public tenders · National Treasury',Icons.account_balance,()=>open('https://www.etenders.gov.za/')),
    action('Funding · National Empowerment Fund',Icons.business,()=>open('https://www.nefcorp.co.za/')),
    const Text('Check eligibility, current openings and deadlines with each provider before applying.')];
  }
 }
 List<Widget> register(){
  final stock=page==5;
  final labels=stock?['Item','On hand','Reorder level']:['Customer','Enquiry or order','Next action'];
  final a=field(labels[0]),b=field(labels[1]),c=field(labels[2]);
  final date=field('date');
  final entries=rows;
  bool valid(String s)=>RegExp(r'^\d{1,8}$').hasMatch(s);
  return [
   if(!stock)...[
    action('Open orders and enquiries',Icons.receipt_long,()=>leave(widget.orders)),
    action('Customer chat',Icons.chat,()=>leave(widget.chat)),
   ],
   Text(stock?'Manual counts are separate from your shop listings.':'Record a follow-up',style:const TextStyle(fontWeight:FontWeight.bold)),
   const SizedBox(height:12),
   for(final label in labels)input(label,number:stock&&label!=labels.first),
   if(!stock)OutlinedButton(onPressed:()async{
    final now=DateTime.now();
    final selected=await showDatePicker(context:context,firstDate:DateTime(now.year-1),lastDate:DateTime(now.year+5),initialDate:now);
    if(active&&selected!=null)setState(()=>fields['date']=selected.toIso8601String().split('T').first);
   },child:Text(date.isEmpty?'Choose follow-up date':date)),
   FilledButton(onPressed:saving?null:(){
    if(a.isEmpty||b.isEmpty||c.isEmpty||(stock?(!valid(b)||!valid(c)):date.isEmpty)){
     message(stock?'Enter an item and two non-negative whole numbers.':'Complete all fields and choose a follow-up date.');return;
    }
    final next=[...entries],row=[a,b,c,date];
    if(editing==null){next.add(row);}else{next[editing!]=row;}
    if(!stock)next.sort((x,y)=>x[3].toString().compareTo(y[3].toString()));
    save('p$page',next,reset:true);
   },child:Text(editing==null?'Save record':'Update record')),
   if(editing!=null)TextButton(onPressed:()=>go(page),child:const Text('Cancel edit')),
   for(final (i,row) in entries.indexed)Card(child:ListTile(
    leading:Icon(stock?Icons.inventory_2_outlined:Icons.event),
    title:Text(row[0]),
    subtitle:Text(stock?'${row[1]} on hand · Reorder at ${row[2]}${int.parse(row[1])<=int.parse(row[2])?" · Restock now":""}':'${row[1]}\n${row[3]} · ${row[2]}'),
    onTap:saving?null:()=>setState((){
     editing=i;revision++;
     for(var j=0;j<3;j++){fields[labels[j]]=row[j];}
     fields['date']=row[3];
    }),
    trailing:IconButton(tooltip:'Delete record',icon:const Icon(Icons.delete_outline),onPressed:saving?null:()async{
     final yes=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:Text('Delete ${row[0]}?'),actions:[
      TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),
      TextButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Delete'))]));
     if(yes==true&&active)await save('p$page',[...entries]..removeAt(i),reset:true);
    }))),
  ];
 }
 Future<void> choosePhoto()async{
  final before=revision;
  try{
   final file=await ImagePicker().pickImage(source:ImageSource.gallery,maxWidth:1200,maxHeight:1200,imageQuality:85);
   if(file==null)return;
   final bytes=await file.readAsBytes();
   if(active&&revision==before)setState(()=>photo=bytes);
  }catch(_){message('Unable to load this photo. Please try a different image.');}
 }
 Future<void> share()async{
  try{
   await WidgetsBinding.instance.endOfFrame;
   if(!active||preview.currentContext==null)return;
   final box=preview.currentContext!.findRenderObject() as RenderRepaintBoundary;
   final picture=await box.toImage(pixelRatio:2);
   final bytes=await picture.toByteData(format:ui.ImageByteFormat.png);
   picture.dispose();
   if(bytes==null||!active||!box.attached)return;
   await SharePlus.instance.share(ShareParams(
    files:[XFile.fromData(bytes.buffer.asUint8List(),mimeType:'image/png')],
    fileNameOverrides:['Teyza-$format.png'],
    sharePositionOrigin:box.localToGlobal(Offset.zero)&box.size));
  }catch(_){message('Unable to share this preview. Please try again.');}
 }
 List<Widget> creative(){
  final doc=page==3;
  final title=field('Headline'),body=field('Details'),contact=field('Contact'),url=field('Website (https://)');
  final uri=Uri.tryParse(url);
  final link=url.length<=200&&uri!=null&&uri.scheme=='https'&&uri.host.isNotEmpty&&uri.userInfo.isEmpty;
  final qty=int.tryParse(field('Quantity')),unit=_cents(field('Unit price (R)'));
  final customer=field('Customer'),ref=field('Reference');
  final total=qty!=null&&qty>0&&qty<=999999&&unit!=null&&unit>0?qty*unit:null;
  final ok=contact.isNotEmpty&&body.isNotEmpty&&(doc?total!=null&&customer.isNotEmpty&&ref.isNotEmpty:title.isNotEmpty&&(link||url.isEmpty));
  return [
   Wrap(spacing:8,children:[for(final kind in doc?['Quote','Invoice']:['Poster','Advert','Catalogue'])
    ChoiceChip(label:Text(kind),selected:kind==format,onSelected:(_)=>setState(()=>format=kind))]),
   const SizedBox(height:12),
   if(doc)...[input('Customer'),input('Reference'),input('Quantity',number:true),input('Unit price (R)',number:true)]
   else ...[input('Headline'),input('Website (https://)'),const Text('Add a website for a QR code. Enter products and prices on separate lines.')],
   OutlinedButton.icon(onPressed:photo==null?choosePhoto:()=>setState(()=>photo=null),
    icon:const Icon(Icons.image_outlined),label:Text(photo!=null?'Remove image':doc?'Add business logo':'Add product photo')),
   input('Details',lines:4),input('Contact'),
   RepaintBoundary(key:preview,child:Container(color:_green,padding:const EdgeInsets.all(22),child:DefaultTextStyle(
    style:const TextStyle(color:Colors.white,fontSize:16,height:1.4),
    child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
     if(photo!=null)Padding(padding:const EdgeInsets.only(bottom:12),child:Image.memory(photo!,height:doc?64:180,fit:BoxFit.contain)),
     Text(widget.name,style:const TextStyle(fontSize:18,fontWeight:FontWeight.bold,color:Color(0xffffd56b))),
     const SizedBox(height:18),
     Text(doc?'$format  $ref':title,style:const TextStyle(fontSize:24,fontWeight:FontWeight.bold)),
     if(doc)Text('${DateTime.now().toIso8601String().split("T").first}\nFor $customer'),
     const Divider(color:Colors.white54,height:32),
     Text(body),
     if(doc&&total!=null)...[Text('$qty × ${_rand(unit!)}'),Text('Total  ${_rand(total)}',style:const TextStyle(fontSize:22,fontWeight:FontWeight.bold))],
     if(!doc&&link)Padding(padding:const EdgeInsets.only(top:14),child:QrImageView(data:url,size:140,backgroundColor:Colors.white)),
     const SizedBox(height:16),Text(contact),
    ])))),
   const SizedBox(height:12),
   FilledButton.icon(onPressed:ok?share:null,icon:const Icon(Icons.share_outlined),label:Text('Share ${format.toLowerCase()}')),
  ];
 }
}
