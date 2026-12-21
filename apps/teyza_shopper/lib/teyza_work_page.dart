import 'package:url_launcher/url_launcher.dart';
import 'profile_pictures.dart';
import 'dart:convert';
import 'dart:typed_data';
import 'package:teyza_work_documents/teyza_work_documents.dart';
import 'work_cv_pdf.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'shopper_auth.dart';
import 'shopper_design.dart';

typedef WorkCall = Future<Map<String,dynamic>> Function(String action,Map<String,dynamic> data);
const workEnabled=bool.fromEnvironment('TEYZA_VPS_COMMERCE_ENABLED',defaultValue:false);
WorkCall socialWork(ShopperSession session){
  final uid=session.userId;
  return (action,data)async{
    if(uid==null||session.userId!=uid||session.anonymousShopper||session.idToken==null)throw StateError('Sign in again.');
    final token=await session.freshIdToken();
    if(session.userId!=uid||session.idToken==null)throw StateError('Account changed.');
    final c=http.Client();
    try{
      final req=http.Request('POST',Uri.parse('https://teyza.co.za/api/commerce/v1'))
       ..followRedirects=false
       ..headers.addAll({'Authorization':'Bearer $token','Content-Type':'application/json','Accept':'application/json','X-Teyza-Work':'1'})
       ..body=jsonEncode({'action':action,'data':data});
      final r=await c.send(req).timeout(const Duration(seconds:25));
      if(r.statusCode!=200)throw StateError(switch(r.statusCode){400=>'Check your profile details and rate.',401=>'Your account could not be verified. Check your sign-in.',403=>'Access denied for this account.',429=>'Please wait a minute and try again.',_=>'Teyza Work could not confirm the save. Please retry.'});
      final bytes=<int>[];
      await for(final b in r.stream.timeout(const Duration(seconds:12))){if(bytes.length+b.length>1000000)throw const FormatException();bytes.addAll(b);}
      final x=jsonDecode(utf8.decode(bytes));
      if(session.userId!=uid||session.idToken==null||x is! Map<String,dynamic>||x['schema']!=1||x['ok']!=true)throw StateError('Session or response changed.');
      return x;
    }finally{c.close();}
  };
}

class TeyzaWorkPage extends StatefulWidget{
  final WorkCall call;
  final ShopperSession? shopper;
  final bool employer,openProfile;
  final String displayName;
  const TeyzaWorkPage({super.key,required this.call,this.employer=false,this.shopper,this.openProfile=false,this.displayName=''});
  @override State<TeyzaWorkPage> createState()=>_WorkState();
}
class _WorkState extends State<TeyzaWorkPage>{
  bool busy=false;
  String? message;
  double? progress;
  String view='';
  Map<String,dynamic>? profile;
  List<Map<String,dynamic>> items=[];
  final search=TextEditingController();
  final projectArea=TextEditingController(),projectBrief=TextEditingController();
  String matchKind='any',matchUnit='day';
  int matchBudget=0;
  static const categories=['Sales','Marketing','Painting','Construction','Cleaning','Plumbing','Electrical','Administration','Retail','Delivery','IT','Design','Accounting','Hospitality','Other'];
  final names={'fulltime':'Full-time','parttime':'Part-time','freelance':'Freelance','temporary':'Temporary / contract','internship':'Internship / learnership','any':'Open to opportunities'};
  @override void initState(){super.initState();_load(widget.employer?'my_vacancies':widget.openProfile?'profile_get':'jobs');}
  @override void dispose(){search.dispose();projectArea.dispose();projectBrief.dispose();super.dispose();}
  Future<void> _run(Future<void> Function() fn)async{
    if(busy||!mounted)return;
    setState((){busy=true;message=null;});
    try{await fn();}catch(_){if(mounted)setState(()=>message='Could not complete this request. Check your connection, sign-in or business approval and try again.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Future<void> _load(String next,{String? id})=>_run(()async{
    final r=await widget.call(next,next=='match'?{'query':search.text.trim(),'kind':matchKind,'budget':matchBudget,'rateUnit':matchUnit,'area':projectArea.text.trim()}:next=='jobs'||next=='talent'?{'query':search.text.trim()}:id==null?{}:{'id':id});
    if(!mounted)return;
    setState((){
      view=next;
      items=(r['items'] as List? ?? []).whereType<Map>().map((x)=>Map<String,dynamic>.from(x)).toList();
      if(next=='profile_get')profile=r['profile'] is Map?Map<String,dynamic>.from(r['profile'] as Map):null;
    });
  });
  Future<void> _change(String action,Map<String,dynamic> data,String refresh,{String? refreshId})async{
    var ok=false;
    await _run(()async{await widget.call(action,data);ok=true;});
    if(ok&&mounted){await _load(refresh,id:refreshId);if(mounted)setState(()=>message='Saved successfully.');}
  }
  Future<void> _uploadPdf()async {
    if(!await _confirm('Upload private PDF CV?','Choose a PDF up to 512 KB. It is checked before saving. It will be shared only when you apply or accept an invitation. Replacing it revokes access to the previous PDF.'))return;
    var saved=false;
    await _run(()async{
      final file=await WorkDocuments.pickPdf();
      if(file==null)return;
      if(file.length<10||file.length>WorkDocuments.maxPdfBytes)throw const FormatException();
      final draft=await widget.call('pdf_begin',{});
      final ticket=draft['ticket'] as String;
      for(int off=0;off<file.length;){
        final end=(off+9000).clamp(0,file.length).toInt();
        final r=await widget.call('pdf_chunk',{'ticket':ticket,'offset':off,'base64':base64Encode(file.sublist(off,end))});
        if(r['offset']!=end)throw const FormatException();
        off=end;if(mounted)setState(()=>progress=off/file.length);
        if(!mounted)return;
      }
      await widget.call('pdf_finish',{'ticket':ticket});saved=true;
    });
    if(mounted)setState(()=>progress=null);
    if(saved&&mounted){await _load('profile_get');if(mounted)setState(()=>message='PDF CV uploaded and checked.');}
  }
  Future<void> _downloadPdf(String source,String id)async{
    await _run(()async{
      final b=BytesBuilder(copy:false);var sha='';int? total;
      while(total==null||b.length<total){
        final r=await widget.call('pdf_read',{'source':source,'id':id,'offset':b.length,'sha':sha});
        final size=r['total'];final digest=r['sha'];
        if(size is! int||size<10||size>WorkDocuments.maxPdfBytes||digest is! String||!RegExp(r'^[a-f0-9]{64}$').hasMatch(digest)||(total!=null&&(size!=total||digest!=sha)))throw const FormatException();
        sha=digest;total=size;
        final chunk=base64Decode((r['base64'] as String).replaceAll(RegExp(r'\s'), ''));
        if(chunk.isEmpty||b.length+chunk.length>size)throw const FormatException();
        b.add(chunk);if(!mounted)return;setState(()=>progress=b.length/size);
      }
      final saved=await WorkDocuments.savePdf(b.takeBytes());if(mounted&&saved)setState(()=>message='PDF saved to your selected location.');
    });
    if(mounted)setState(()=>progress=null);
  }
  Future<void> _saveProject()async{
    if(search.text.trim().isEmpty||projectArea.text.trim().length<2||projectBrief.text.trim().length<10){setState(()=>message='Select a service and enter the area and brief (at least 10 characters).');return;}
    await _change('project_save',{'query':search.text.trim(),'kind':matchKind,'budget':matchBudget,'rateUnit':matchUnit,'area':projectArea.text.trim(),'brief':projectBrief.text.trim()},'projects');
  }
  Future<bool> _confirm(String title,String description)async=>(await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:Text(title),content:Text(description),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Confirm'))])))==true;
  Future<void> _edit({bool vacancy=false})async{
    final data=profile?['details'] as Map? ?? {};
    final fields=vacancy?{'title':'Job or project title','area':'Town / area','description':'Role requirements and responsibilities','salary':'Salary or rate (optional)'}:{'name':'Professional name','headline':'Professional headline','area':'Town / area','skills':'Skills','experience':'Work experience','education':'Qualifications'};
    final controllers={for(final k in fields.keys)k:TextEditingController(text:vacancy?'':(data[k]??(k=='name'?widget.displayName:'')).toString())};
    String rateUnit=(data['rateUnit']??'day').toString();
    final rate=TextEditingController(text:(data['rate']??0).toString());
    String kind=vacancy?'fulltime':(data['kind']??'any').toString();
    bool visible=profile?['visible']==true;
    final steps=vacancy?[['title','area'],['description','salary']]:[['name','headline','area'],['skills','experience'],['education']];
    int step=0;bool saving=false;String? problem;
    final route=MaterialPageRoute<Map<String,dynamic>>(builder:(ctx)=>StatefulBuilder(builder:(ctx,update)=>PopScope(canPop:!saving,child:Scaffold(
      appBar:AppBar(title:Text(vacancy?'Post a vacancy':'Build my CV')),
      body:AbsorbPointer(absorbing:saving,child:SafeArea(child:ListView(key:ValueKey(step),padding:const EdgeInsets.all(20),children:[
        if(!vacancy)Text(['Your details','Skills and experience','Education and rates'][step],style:Theme.of(ctx).textTheme.titleMedium),
        LinearProgressIndicator(value:(step+1)/steps.length),
        const SizedBox(height:16),
        Text('Step ${step+1} of ${steps.length}',style:Theme.of(ctx).textTheme.titleLarge),
        const SizedBox(height:12),
        for(final k in steps[step])Padding(padding:const EdgeInsets.only(bottom:14),child:TextField(controller:controllers[k],maxLength:k=='experience'||k=='description'?2000:k=='education'?1000:k=='skills'?500:k=='name'?80:100,maxLines:['experience','education','description','skills'].contains(k)?4:1,decoration:InputDecoration(labelText:fields[k],border:const OutlineInputBorder()))),
        if(step==0)DropdownButtonFormField<String>(initialValue:kind,decoration:const InputDecoration(labelText:'Opportunity type',border:OutlineInputBorder()),items:names.entries.where((e)=>vacancy?e.key!='any':e.key!='internship').map((e)=>DropdownMenuItem(value:e.key,child:Text(e.value))).toList(),onChanged:(v){if(v!=null)update(()=>kind=v);}),
        if(!vacancy&&step==steps.length-1)...[TextField(controller:rate,keyboardType:TextInputType.number,decoration:const InputDecoration(labelText:'Expected rate in rand (0 = negotiable)')),DropdownButtonFormField<String>(initialValue:rateUnit,decoration:const InputDecoration(labelText:'Rate per'),items:['hour','day','month','project'].map((v)=>DropdownMenuItem(value:v,child:Text(v))).toList(),onChanged:(v){if(v!=null)update(()=>rateUnit=v);})],
        if(!vacancy&&step==steps.length-1)SwitchListTile(title:const Text('Allow verified businesses to find my skills'),subtitle:const Text('Your name and CV are not shown in talent search. Share your CV only when applying.'),value:visible,onChanged:(v)=>update(()=>visible=v)),
        const SizedBox(height:16),
        if(step==steps.length-1)Text(vacancy?'Vacancies are free and reviewed before publication. Do not request payment from applicants.':'Keep phone numbers, identity numbers, home addresses and third-party details out of your CV.'),
        const SizedBox(height:16),
        if(problem!=null)Text(problem!,style:TextStyle(color:Theme.of(ctx).colorScheme.error)),
        if(saving)const LinearProgressIndicator(),
        FilledButton(onPressed:saving?null:()async{
          FocusScope.of(ctx).unfocus();
          const minimum={'name':2,'headline':3,'area':2,'skills':2,'title':3,'description':20};
          for(final k in steps[step]){
            final min=minimum[k]??0;
            if(controllers[k]!.text.trim().length<min){update(()=>problem='${fields[k]} needs at least $min characters.');return;}
          }
          if(step<steps.length-1){update((){step++;problem=null;});return;}
          final amount=int.tryParse(rate.text.trim().replaceAll(RegExp(r'^[Rr] *'),'').replaceAll(' ',''));
          if(!vacancy&&(amount==null||amount<0||amount>1000000)){update(()=>problem='Enter a whole rand amount from 0 to 1 000 000.');return;}
          final payload=<String,dynamic>{for(final e in controllers.entries)e.key:e.value.text.trim(),'kind':kind,if(!vacancy)'visible':visible,if(!vacancy)'rate':amount,if(!vacancy)'rateUnit':rateUnit};
          if(vacancy){Navigator.pop(ctx,payload);return;}
          update((){saving=true;problem=null;});
          try{
            final reply=await widget.call('profile_save',payload);
            if(reply['saved']!=true)throw const FormatException();
            if(ctx.mounted)Navigator.pop(ctx,payload);
          }catch(e){if(ctx.mounted)update((){saving=false;problem=e is StateError?e.message:'Save could not be confirmed. Your entries are still here. Please retry.';});}
        },child:Text(step==steps.length-1?(vacancy?'Submit for review':'Save professional profile'):'Continue')),
        if(step>0)TextButton(onPressed:saving?null:()=>update((){step--;problem=null;}),child:const Text('Previous')),
      ]))),
    ))));
    final result=await Navigator.of(context).push(route);
    await route.completed;
    for(final c in controllers.values){c.dispose();}
    rate.dispose();
    if(result!=null&&mounted&&!vacancy){
      await _load('profile_get');
      if(mounted&&message==null)setState(()=>message='Professional profile saved.');
      return;
    }
    if(result!=null&&mounted)await _change(vacancy?'vacancy_create':'profile_save',result,vacancy?'my_vacancies':'profile_get');
  }
  String _cv(Map d)=>"${d['name']??''}\n${d['headline']??''}\n${d['area']??''}\n\nSKILLS\n${d['skills']??''}\n\nEXPERIENCE\n${d['experience']??''}\n\nEDUCATION\n${d['education']??''}";
  Future<void> _preview(Map d)async{
    final cv=_cv(d);
    await showDialog<void>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Professional CV'),content:SingleChildScrollView(child:SelectableText(cv)),actions:[TextButton(onPressed:()async{await Clipboard.setData(ClipboardData(text:cv));if(ctx.mounted)Navigator.pop(ctx);},child:const Text('Copy CV')),TextButton(onPressed:()async{Navigator.pop(ctx);await _run(()async{final saved=await WorkDocuments.savePdf(buildWorkCvPdf(cv));if(saved&&mounted)setState(()=>message='CV PDF saved.');});},child:const Text('Save as PDF')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
  }
  Widget _tab(String label,String action,IconData icon)=>ActionChip(avatar:Icon(icon,size:18),label:Text(label),onPressed:busy?null:()=>_load(action));
  Widget _card(Map<String,dynamic> row){
    final d=row['details'] is Map?row['details'] as Map:row;
    final id=row['id']?.toString()??'';
    final state=row['state']?.toString()??'';
    return Card(child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Text((d['title']??d['headline']??row['title']??row['business']??'Application').toString(),style:Theme.of(context).textTheme.titleMedium),
      if(row['business']!=null)Text(row['business'].toString()),
      if(d['kind']!=null)Text(names[d['kind']]??d['kind'].toString()),
      if(d['area']!=null)Text(d['area'].toString()),
      if(d['salary']!=null&&d['salary']!='')Text(d['salary'].toString()),
      if(d['description']!=null)Text(d['description'].toString()),
      if(d['skills']!=null)Text(d['skills'].toString()),
      if(d['rate']!=null)Text(d['rate']==0?'Rate negotiable':'R${d['rate']} per ${d['rateUnit']}'),
      if(row['message']!=null)Text(row['message'].toString()),
      if(state.isNotEmpty)Text(state.replaceAll('_',' '),style:const TextStyle(fontWeight:FontWeight.bold)),
      if(view=='jobs')Wrap(children:[
        FilledButton(onPressed:busy?null:()async{if(await _confirm('Apply for this opportunity?','Share your saved professional CV and current PDF attachment (if any) with this verified employer. No application fee is required.'))await _change('apply',{'id':id,'consent':true},'my_applications');},child:const Text('Apply')),
        TextButton(onPressed:busy?null:()async{final reason=await showDialog<String>(context:context,builder:(ctx)=>SimpleDialog(title:const Text('Report vacancy'),children:[for(final reason in ['fee','fraud','unsafe','other'])SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,reason),child:Text(reason))]));if(reason!=null)await _change('report',{'id':id,'reason':reason},'jobs');},child:const Text('Report')),
      ]),
      if(view=='my_applications'&&['applied','shortlisted','interview'].contains(state))TextButton(onPressed:busy?null:()=>_change('withdraw',{'id':id},view),child:const Text('Withdraw application')),
      if(view=='my_vacancies')Wrap(children:[
        TextButton(onPressed:busy?null:()=>_load('applicants',id:id),child:Text('Applications (${row['applications']??0})')),
        if(['published','pending'].contains(state))TextButton(onPressed:busy?null:()=>_change('vacancy_close',{'id':id},view),child:const Text('Close vacancy')),
      ]),
      if(view=='applicants'&&row['cv'] is Map)...[
        OutlinedButton(onPressed:()=>_preview(row['cv'] as Map),child:const Text('View shared CV')),
        Wrap(children:[for(final next in state=='applied'?['shortlisted','declined']:state=='shortlisted'?['interview','declined']:state=='interview'?['hired','declined']:<String>[])
          TextButton(onPressed:busy?null:()=>_change('application_update',{'id':id,'state':next},'my_vacancies'),child:Text(next))]),
      ],
      if(view=='talent'||view=='match')TextButton(onPressed:busy?null:()async{
        final c=TextEditingController();final m=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Invite candidate'),content:TextField(controller:c,maxLength:500,maxLines:4,decoration:const InputDecoration(labelText:'Describe the opportunity')),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,c.text.trim()),child:const Text('Send invitation'))]));c.dispose();if(m!=null)await _change('invite',{'id':id,'message':m},view);
      },child:const Text('Invite')),
      if((view=='applicants'||view=='my_invitations')&&row['pdfReady']==true)
        OutlinedButton.icon(onPressed:busy?null:()=>_downloadPdf(view=='applicants'?'application':'invitation',id),icon:const Icon(Icons.download),label:const Text('Download shared PDF CV')),
      if(view=='projects')...[
        Text((d['query']??'Project').toString()),Text((d['brief']??'').toString()),
        Text('Budget: R${d['budget']} per ${d['rateUnit']}'),
        if(state=='open')Wrap(children:[
          TextButton(onPressed:busy?null:(){search.text=d['query'].toString();matchKind=d['kind'].toString();matchBudget=d['budget'] as int;matchUnit=d['rateUnit'].toString();projectArea.text=d['area'].toString();projectBrief.text=d['brief'].toString();_load('match');},child:const Text('Find matching people')),
          TextButton(onPressed:busy?null:()=>_change('project_close',{'id':id},'projects'),child:const Text('Close project')),
        ]),
      ],
      if(view=='my_invitations'&&row['cv'] is Map)OutlinedButton(onPressed:()=>_preview(row['cv'] as Map),child:const Text('View shared CV')),
      if(view=='invitations'&&state=='pending')Wrap(children:[for(final next in ['accepted','declined'])TextButton(onPressed:busy?null:()async{if(next=='declined'||await _confirm('Accept invitation?','Share your professional CV and current PDF attachment (if any) with this verified employer.'))await _change('invite_reply',{'id':id,'state':next,'consent':next=='accepted'},view);},child:Text(next))]),
    ])));
  }
  @override Widget build(BuildContext context)=>Scaffold(
    appBar:AppBar(title:Text(widget.employer?'Staffing & recruitment':'Teyza Work')),
    body:SafeArea(child:ListView(padding:const EdgeInsets.all(16),children:[
      TeyzaBrandPanel(padding:const EdgeInsets.all(20),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[Text(widget.employer?'Find local talent':'Find your next opportunity',style:const TextStyle(fontSize:24,fontWeight:FontWeight.bold,color:Colors.white)),const SizedBox(height:8),const Text('Free on Teyza. No application or recruitment fees.',style:TextStyle(color:Colors.white))])),
      const SizedBox(height:12),
      Wrap(spacing:8,runSpacing:6,children:widget.employer?[_tab('Vacancies','my_vacancies',Icons.work_outline),_tab('My projects','projects',Icons.assignment_outlined),ActionChip(avatar:const Icon(Icons.handshake_outlined),label:const Text('Add a project or service'),onPressed:busy?null:(){setState((){view='match';items=[];search.clear();projectArea.clear();projectBrief.clear();matchBudget=0;matchKind='any';matchUnit='day';});}),_tab('Invitations','my_invitations',Icons.mail_outline),ActionChip(avatar:const Icon(Icons.add),label:const Text('Post vacancy'),onPressed:busy?null:()=>_edit(vacancy:true))]:[_tab('Find work','jobs',Icons.search),_tab('My CV','profile_get',Icons.description_outlined),_tab('Applications','my_applications',Icons.list_alt),_tab('Invitations','invitations',Icons.mail_outline)]),
      if(view=='match')...[
        const SizedBox(height:12),
        DropdownButtonFormField<String>(initialValue:categories.contains(search.text)?search.text:null,decoration:const InputDecoration(labelText:'Choose project or service'),items:categories.map((v)=>DropdownMenuItem(value:v,child:Text(v))).toList(),onChanged:busy?null:(v){if(v!=null){search.text=v;_load('match');}}),
        DropdownButtonFormField<String>(initialValue:matchKind,decoration:const InputDecoration(labelText:'Employment type'),items:names.entries.where((e)=>e.key!='internship').map((e)=>DropdownMenuItem(value:e.key,child:Text(e.value))).toList(),onChanged:busy?null:(v){if(v!=null){setState(()=>matchKind=v);if(search.text.isNotEmpty)_load('match');}}),
        TextFormField(initialValue:matchBudget==0?'':matchBudget.toString(),keyboardType:TextInputType.number,decoration:const InputDecoration(labelText:'Maximum budget (R; blank = any)'),onChanged:(v)=>matchBudget=int.tryParse(v)??0),
        DropdownButtonFormField<String>(initialValue:matchUnit,decoration:const InputDecoration(labelText:'Budget per'),items:['hour','day','month','project'].map((v)=>DropdownMenuItem(value:v,child:Text(v))).toList(),onChanged:(v){if(v!=null)setState(()=>matchUnit=v);}),
        FilledButton(onPressed:busy?null:()=>_load('match'),child:const Text('Find matching people')),
        TextField(controller:projectArea,maxLength:100,decoration:const InputDecoration(labelText:'Project area')),
        TextField(controller:projectBrief,maxLength:1000,maxLines:3,decoration:const InputDecoration(labelText:'Project brief')),
        OutlinedButton(onPressed:busy?null:_saveProject,child:const Text('Save project')),
      ],
      if(view=='jobs'||view=='talent')...[
        const SizedBox(height:12),
        TextField(controller:search,maxLength:100,decoration:InputDecoration(labelText:'Search skills, role or area',suffixIcon:IconButton(icon:const Icon(Icons.search),onPressed:busy?null:()=>_load(view))),onSubmitted:(_)=>_load(view)),
      ],
      if(busy)LinearProgressIndicator(value:progress),
      if(message!=null)Padding(padding:const EdgeInsets.all(12),child:Text(message!)),
      if(view=='profile_get')...[
        if(widget.shopper!=null)ListTile(leading:PersonalPicture(widget.shopper!,size:48),title:const Text('Edit profile picture'),subtitle:const Text('Uses your Teyza account photo'),onTap:()=>editProfilePicture(context,widget.shopper!)),
        if(profile!=null)WorkSummary(profile!['details'] as Map),
        Card(child:ListTile(title:Text(profile==null?'Create professional profile':(profile?['details'] as Map)['headline'].toString()),subtitle:Text(profile?['visible']==true?'Searchable by verified businesses':'Private profile'),trailing:const Icon(Icons.edit_outlined),onTap:busy?null:()=>_edit())),
        if(profile!=null)...[
          OutlinedButton(onPressed:()=>_preview(profile?['details'] as Map),child:const Text('Preview / export CV')),
          OutlinedButton.icon(onPressed:busy?null:_uploadPdf,icon:const Icon(Icons.upload_file),label:Text(profile?['pdfReady']==true?'Replace PDF CV':'Upload PDF CV')),
          if(profile?['pdfReady']==true)...[
            OutlinedButton.icon(onPressed:busy?null:()=>_downloadPdf('own',''),icon:const Icon(Icons.download),label:const Text('Download my PDF CV')),
            TextButton(onPressed:busy?null:()async{if(await _confirm('Remove PDF CV?','Existing employers will no longer be able to download this attachment.'))await _change('pdf_delete',{},'profile_get');},child:const Text('Remove PDF CV')),
          ],
          TextButton(onPressed:busy?null:()async{if(await _confirm('Delete your Work profile?','Your CV, applications and invitations will be deleted. Your Teyza account remains unchanged.'))await _change('profile_delete',{},'profile_get');},child:const Text('Delete Work profile')),
        ],
        const Divider(height:32),
        const Text('Invite someone who is looking for a job',style:TextStyle(fontWeight:FontWeight.w700)),
        const Text('Share a link to Teyza Work. Your CV stays private.'),
      FilledButton.icon(style:FilledButton.styleFrom(backgroundColor:const Color(0xff087753)),onPressed:()async{
        final link=Uri.https('wa.me','/',{'text':'Looking for work in your area? Add your skills and CV on Teyza Work for free. https://teyza.co.za/referral.html?work=1'});
        try{if(await launchUrl(link,mode:LaunchMode.externalApplication))return;}catch(_){}
        if(mounted)setState(()=>message='Could not open WhatsApp. Please try again.');
      },icon:const Icon(Icons.share),label:const Text('Invite someone on WhatsApp')),
      ]else ...[
        if(items.isEmpty&&!busy&&view.isNotEmpty)const Padding(padding:EdgeInsets.all(20),child:Text('No opportunities or records here yet.')),
        for(final row in items)_card(row),
      ],
      if(view.isEmpty&&!busy)OutlinedButton(onPressed:()=>_load(widget.employer?'my_vacancies':'jobs'),child:const Text('Retry')),
    ])));
}

class WorkSummary extends StatelessWidget{
  final Map details;
  const WorkSummary(this.details,{super.key});
  @override Widget build(BuildContext context)=>Card(color:const Color(0xffe8f5ef),child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Text(details['headline']??'',style:Theme.of(context).textTheme.titleMedium),
    Text(details['area']??''),
    Wrap(spacing:6,children:[for(final skill in (details['skills']??'').toString().split(RegExp(r'[,;\n]')).map((v)=>v.trim()).where((v)=>v.isNotEmpty).take(6))Chip(label:Text(skill,maxLines:1,overflow:TextOverflow.ellipsis))]),
    if((details['experience']??'').toString().isNotEmpty)...[const Text('Experience',style:TextStyle(fontWeight:FontWeight.bold)),Text(details['experience'],maxLines:4,overflow:TextOverflow.ellipsis)]
  ])));
}
class ShopperWorkCard extends StatefulWidget{
 final ShopperSession session;
 const ShopperWorkCard(this.session,{super.key});
 @override State<ShopperWorkCard> createState()=>_ShopperWorkCardState();
}
class _ShopperWorkCardState extends State<ShopperWorkCard>{
 late Future<Map<String,dynamic>> data=socialWork(widget.session)('profile_get',{});
 @override Widget build(BuildContext context)=>Column(children:[
   Card(child:ListTile(key:const ValueKey('account-skills-centre'),leading:const Icon(Icons.work_outline),title:const Text('Teyza Work · Skills Centre'),subtitle:const Text('Add skills, build your CV and find work'),trailing:const Icon(Icons.chevron_right),onTap:()async{
     final session=widget.session;
     await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>TeyzaWorkPage(call:socialWork(session),shopper:session,displayName:session.name??'',openProfile:true)));
     if(mounted)setState(()=>data=socialWork(session)('profile_get',{}));
   })),
   FutureBuilder<Map<String,dynamic>>(future:data,builder:(_,snapshot){
     final profile=snapshot.data?['profile'];
     return profile is Map&&profile['details'] is Map?WorkSummary(profile['details'] as Map):const SizedBox.shrink();
   })
 ]);
}

class QuickJobs extends StatefulWidget {
  final WorkCall call;
  final VoidCallback openCV;
  const QuickJobs({super.key,required this.call,required this.openCV});
  @override State<QuickJobs> createState()=>_QuickJobsState();
}
class _QuickJobsState extends State<QuickJobs> {
  bool sent=false,checking=false;
  String draft='';
  Future<void> apply()async{
    if(checking||sent)return;
    setState(()=>checking=true);
    try{
      final p=(await widget.call('profile_get',{}))['profile'];
      if(!mounted)return;
      if(p is Map&&p['agentApplied']==true){setState(()=>sent=true);return;}
      if(p is! Map||p['pdfReady']!=true){
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Add a PDF in My CV before applying.')));
        widget.openCV();return;
      }
      bool sending=false;
      String? error;
      final ok=await showDialog<bool>(context:context,barrierDismissible:false,builder:(ctx)=>StatefulBuilder(builder:(ctx,update)=>PopScope(canPop:!sending,child:AlertDialog(
        title:const Text('Apply for Quick jobs'),
        scrollable:true,
        content:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.start,children:[
          const Text('How would you invite businesses in your area to join Teyza?'),
          const SizedBox(height:12),
          TextFormField(initialValue:draft,onChanged:(v)=>draft=v,enabled:!sending,minLines:3,maxLines:6,maxLength:1000,decoration:const InputDecoration(labelText:'Your message',border:OutlineInputBorder())),
          const Text('Teyza Admin will receive your message, name, area and access to your current PDF CV.'),
          if(error!=null)Text(error!,style:TextStyle(color:Theme.of(ctx).colorScheme.error)),
        ]),
        actions:[
          TextButton(onPressed:sending?null:()=>Navigator.pop(ctx),child:const Text('Cancel')),
          FilledButton(onPressed:sending?null:()async{
            if(draft.trim().isEmpty){update(()=>error='Write a message first.');return;}
            update((){sending=true;error=null;});
            try{
              final r=await widget.call('agent_apply',{'message':draft.trim()});
              if(r['submitted']!=true)throw const FormatException();
              if(ctx.mounted)Navigator.pop(ctx,true);
            }catch(_){if(ctx.mounted)update((){sending=false;error='Could not confirm receipt. Your message is still here. Please retry.';});}
          },child:Text(sending?'Sending…':'Send to Admin'))
        ],
      ))));
      if(mounted&&ok==true)setState((){sent=true;draft='';});
    }catch(_){if(mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Could not check your CV. Please try again.')));}
    finally{if(mounted)setState(()=>checking=false);}
  }

  @override Widget build(BuildContext context)=>Card(color:const Color(0xfffff1df),child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    const Text('Quick jobs',style:TextStyle(fontSize:18,fontWeight:FontWeight.bold,color:Color(0xff753500))),
    const SizedBox(height:6),
    const Text('Local business agent',style:TextStyle(fontSize:21,fontWeight:FontWeight.w800,color:Color(0xff372a1d))),
    const SizedBox(height:6),
    const Text('Basic salary: Just over R5,000 per month',style:TextStyle(fontSize:16,fontWeight:FontWeight.w700,color:Color(0xff00664b))),
    const SizedBox(height:10),
    const Text('Plus commission for every business you sign up.',style:TextStyle(fontWeight:FontWeight.w700,color:Color(0xff00664b))),
    const SizedBox(height:10),
    const Text('Invite businesses in your area to join Teyza. Help owners sign up, list their products and start selling on the app.',style:TextStyle(height:1.4,color:Color(0xff372a1d))),
    const SizedBox(height:10),
    const Text('Start as soon as possible. Training provided.',style:TextStyle(fontWeight:FontWeight.w600,color:Color(0xff753500))),
    const SizedBox(height:10),
    if(sent)const Text('Application sent to Admin',style:TextStyle(color:Color(0xff00664b),fontWeight:FontWeight.bold))
    else FilledButton(onPressed:checking?null:apply,child:Text(checking?'Checking CV…':'Apply')),
  ])));
}
