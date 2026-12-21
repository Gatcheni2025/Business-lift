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
      if(r.statusCode!=200)throw StateError(r.statusCode==403?'Verified business access required.':'Teyza Work is temporarily unavailable.');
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
  final bool employer,openProfile;
  final String displayName;
  const TeyzaWorkPage({super.key,required this.call,this.employer=false,this.openProfile=false,this.displayName=''});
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
    int step=0;
    final result=await Navigator.of(context).push<Map<String,dynamic>>(MaterialPageRoute(builder:(ctx)=>StatefulBuilder(builder:(ctx,update)=>Scaffold(
      appBar:AppBar(title:Text(vacancy?'Post a vacancy':'Build my CV')),
      body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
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
        FilledButton(onPressed:(){if(step<steps.length-1){update(()=>step++);return;}Navigator.pop(ctx,{for(final e in controllers.entries)e.key:e.value.text.trim(),'kind':kind,if(!vacancy)'visible':visible,if(!vacancy)'rate':int.tryParse(rate.text.trim())??-1,if(!vacancy)'rateUnit':rateUnit});},child:Text(step==steps.length-1?(vacancy?'Submit for review':'Save professional profile'):'Continue')),
        if(step>0)TextButton(onPressed:()=>update(()=>step--),child:const Text('Previous')),
      ])),
    ))));
    for(final c in controllers.values){c.dispose();}rate.dispose();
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
      ]else ...[
        if(items.isEmpty&&!busy&&view.isNotEmpty)const Padding(padding:EdgeInsets.all(20),child:Text('No opportunities or records here yet.')),
        for(final row in items)_card(row),
      ],
      if(view.isEmpty&&!busy)OutlinedButton(onPressed:()=>_load(widget.employer?'my_vacancies':'jobs'),child:const Text('Retry')),
    ])));
}
