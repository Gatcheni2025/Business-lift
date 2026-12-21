import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'native_agent_owner.dart';
import 'shopper_design.dart';

const _mapboxToken=String.fromEnvironment('TEYZA_MAPBOX_ACCESS_TOKEN');

class NativeOwnerLocationPage extends StatefulWidget {
  final NativeOwnerClient client;
  final NativeBusinessProfile? profile;
  const NativeOwnerLocationPage({super.key,required this.client,required this.profile});
  @override State<NativeOwnerLocationPage> createState()=>_NativeOwnerLocationPageState();
}
class _NativeOwnerLocationPageState extends State<NativeOwnerLocationPage>{
  late NativeBusinessProfile? profile=widget.profile;
  late final address=TextEditingController(text:profile?.address??'');
  late final area=TextEditingController(text:profile?.area??'');
  late final city=TextEditingController(text:profile?.city??'');
  final search=TextEditingController();
  final form=GlobalKey<FormState>();
  Timer? debounce;
  int generation=0;
  bool busy=true,consent=false,searching=false;
  String? state,message;
  List<Map<String,dynamic>> suggestions=[];
  @override void initState(){super.initState();_load();}
  @override void dispose(){debounce?.cancel();address.dispose();area.dispose();city.dispose();search.dispose();super.dispose();}
  Future<void> _load()async{
    try{
      if(profile==null){
        final next=await widget.client.status();
        if(!mounted)return;
        if(next?.businessApproved!=true||next?.profile==null){
          setState(()=>message='Your approved business details could not be loaded. Refresh to try again.');return;
        }
        final p=next!.profile!;
        setState((){profile=p;address.text=p.address;area.text=p.area;city.text=p.city;});
      }
      final s=await widget.client.locationStatus();
      if(mounted)setState((){state=s;message=null;});
    }
    catch(_){if(mounted)setState(()=>message='Location confirmation is temporarily unavailable.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Future<List<Map<String,dynamic>>> _lookup(String query,{required bool permanent})async{
    if(!_mapboxToken.startsWith('pk.'))return [];
    final uri=Uri.https('api.mapbox.com','/search/geocode/v6/forward',{'q':query,'country':'za','types':'address','limit':permanent?'1':'5','autocomplete':permanent?'false':'true','permanent':permanent?'true':'false','access_token':_mapboxToken});
    final r=await http.get(uri).timeout(const Duration(seconds:10));
    if(r.statusCode!=200)throw StateError('Address lookup unavailable');
    final j=jsonDecode(r.body) as Map<String,dynamic>;
    return (j['features'] as List).whereType<Map<String,dynamic>>().map((f)=>f['properties']).whereType<Map<String,dynamic>>().where((p)=>p['full_address'] is String).toList();
  }
  void _changed(String v){
    debounce?.cancel();final id=++generation;
    setState((){suggestions=[];searching=false;});
    if(v.trim().length<5||v.length>200)return;
    debounce=Timer(const Duration(milliseconds:550),()async{
      if(!mounted||id!=generation)return;setState(()=>searching=true);
      try{final rows=await _lookup(v.trim(),permanent:false);if(mounted&&id==generation)setState(()=>suggestions=rows);}
      catch(_){if(mounted&&id==generation)setState(()=>message='Address search unavailable. Enter the address manually.');}
      finally{if(mounted&&id==generation)setState(()=>searching=false);}
    });
  }
  Future<void> _choose(Map<String,dynamic> suggestion)async{
    // Obtain a permanent result only after the owner explicitly selects an
    // address. Temporary suggestions are not persisted or copied into fields.
    final id=++generation;debounce?.cancel();
    setState((){searching=true;suggestions=[];message=null;});
    try{
      final rows=await _lookup(suggestion['full_address'] as String,permanent:true);
      if(!mounted||id!=generation)return;
      if(rows.isEmpty)throw StateError('No address match');
      final p=rows.first,c=p['context'] as Map<String,dynamic>?;
      String part(String key){final x=c?[key];return x is Map&&x['name'] is String?x['name'] as String:'';}
      setState((){
        address.text=(p['name'] as String?)??'';
        final local=part('neighborhood').isNotEmpty?part('neighborhood'):part('locality');
        if(local.isNotEmpty)area.text=local;
        if(part('place').isNotEmpty)city.text=part('place');
        if(part('region').isNotEmpty&&part('region').toLowerCase()!=profile!.province.toLowerCase())message='Check the province: changes across provinces require Teyza review.';
        search.clear();
      });
    }catch(_){if(mounted&&id==generation)setState(()=>message='Could not confirm this address. Enter it manually.');}
    finally{if(mounted&&id==generation)setState(()=>searching=false);}
  }
  Future<void> _save()async{
    if(busy||profile==null||!consent||!form.currentState!.validate())return;
    final proposed={'address':address.text.trim(),'area':area.text.trim(),'city':city.text.trim(),'province':profile!.province};
    setState((){busy=true;message=null;});
    try{
      if(!await Geolocator.isLocationServiceEnabled())throw StateError('GPS disabled');
      var permission=await Geolocator.checkPermission();
      if(permission==LocationPermission.denied)permission=await Geolocator.requestPermission();
      if(permission==LocationPermission.denied||permission==LocationPermission.deniedForever)throw StateError('GPS permission');
      final p=await Geolocator.getCurrentPosition(locationSettings:const LocationSettings(accuracy:LocationAccuracy.high,timeLimit:Duration(seconds:25)));
      if(p.isMocked||p.accuracy<=0||p.accuracy>100||p.latitude< -35||p.latitude> -22||p.longitude<16||p.longitude>34||DateTime.now().difference(p.timestamp).abs()>const Duration(minutes:2))throw StateError('GPS accuracy');
      final next=await widget.client.locationStatus(address:proposed,capture:{'latitude':p.latitude,'longitude':p.longitude,'accuracyM':p.accuracy,'capturedAt':p.timestamp.millisecondsSinceEpoch,'onSite':true,'publicationConsent':true});
      if(mounted)setState(()=>state=next);
    }on NativeOwnerUnavailable catch(e){if(mounted)setState(()=>message=e.status==409?'A review may already be pending. Refresh before submitting again.':'Location could not be saved. Check the address and try again.');}
    catch(_){if(mounted)setState(()=>message='We could not capture an accurate location. Please enable location access and try again at your business premises.');}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Widget _field(TextEditingController c,String label,IconData icon)=>Padding(
    padding:const EdgeInsets.only(bottom:14),
    child:TextFormField(controller:c,enabled:!busy,maxLength:200,
      decoration:InputDecoration(labelText:label,prefixIcon:Icon(icon),counterText:''),
      validator:(v)=>v==null||v.trim().isEmpty?'Required':null),
  );
  Widget _panel(Widget child)=>Material(
    color:Colors.white,
    shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20),side:const BorderSide(color:TeyzaDesign.border)),
    clipBehavior:Clip.antiAlias,
    child:SizedBox(width:double.infinity,child:Padding(padding:const EdgeInsets.all(18),child:child)),
  );
  void _reload(){setState((){busy=true;message=null;});_load();}
  @override Widget build(BuildContext context){
    final editable=profile!=null&&(state=='capture_required'||state=='needs_correction');
    final pending=state=='pending_review';
    final confirmed=state=='approved'||state=='not_required';
    final completeAddress=[address.text,area.text,city.text,profile?.province??''].where((v)=>v.isNotEmpty).join(', ');
    return Scaffold(
      backgroundColor:TeyzaDesign.ivory,
      appBar:AppBar(title:const Text('Business address'),actions:[IconButton(tooltip:'Refresh address status',onPressed:busy?null:_reload,icon:const Icon(Icons.refresh_rounded))]),
      body:SafeArea(child:ListView(padding:const EdgeInsets.all(18),children:[
        if(busy)const LinearProgressIndicator(),
        if(busy)const SizedBox(height:12),
        TeyzaBrandPanel(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          const Icon(Icons.location_on_outlined,color:Colors.white,size:28),
          const SizedBox(height:12),
          Text(pending?'Location under review':confirmed?'Location confirmed':'Confirm your business address',style:const TextStyle(color:Colors.white,fontSize:25,fontWeight:FontWeight.w800,height:1.1)),
          if(profile!=null)Padding(padding:const EdgeInsets.only(top:8),child:Text(profile!.name,style:const TextStyle(color:Colors.white70,fontSize:15))),
        ])),
        const SizedBox(height:16),
        if(pending||confirmed)_panel(Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Icon(pending?Icons.hourglass_top_rounded:Icons.check_circle_outline_rounded,color:TeyzaDesign.forest,size:30),
          const SizedBox(height:10),
          if(completeAddress.isNotEmpty)Text(completeAddress,style:Theme.of(context).textTheme.titleMedium),
          const SizedBox(height:8),
          Text(pending?'Your location has been submitted. Teyza will review it before publishing the map pin.':'Your approved address is recorded. Public map visibility is checked separately.'),
          if(confirmed)const Padding(padding:EdgeInsets.only(top:8),child:Text('Contact Teyza if you need to change an already confirmed location.')),
        ])),
        if(editable)...[
          _panel(Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text('Business location',style:Theme.of(context).textTheme.titleMedium),
            const SizedBox(height:6),
            const Text('Search for your business address or enter it manually.'),
            const SizedBox(height:16),
            if(_mapboxToken.startsWith('pk.'))...[
              TextField(controller:search,enabled:!busy,onChanged:_changed,decoration:const InputDecoration(prefixIcon:Icon(Icons.search),labelText:'Search business address')),
              if(searching)const LinearProgressIndicator(),
              for(final s in suggestions)ListTile(contentPadding:EdgeInsets.zero,title:Text(s['full_address'] as String),leading:const Icon(Icons.location_on_outlined),onTap:busy?null:()=>_choose(s)),
              const SizedBox(height:16),
            ],
            Form(key:form,child:Column(children:[
              _field(address,'Street address',Icons.home_work_outlined),
              _field(area,'Suburb / area',Icons.map_outlined),
              _field(city,'Town / city',Icons.location_city_outlined),
              ListTile(contentPadding:EdgeInsets.zero,leading:const Icon(Icons.public),title:Text(profile!.province),subtitle:const Text('Approved province')),
            ])),
          ])),
          const SizedBox(height:14),
          _panel(Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text('Confirm your location',style:Theme.of(context).textTheme.titleMedium),
            const SizedBox(height:6),
            const Text('Be at your business premises when saving so we can capture the correct map pin.'),
            CheckboxListTile(contentPadding:EdgeInsets.zero,controlAffinity:ListTileControlAffinity.leading,value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:const Text('I am at the business and consent to publishing its address and pin.')),
            SizedBox(width:double.infinity,child:FilledButton.icon(
              onPressed:busy||searching||!consent?null:_save,
              icon:busy?const SizedBox(width:18,height:18,child:CircularProgressIndicator(strokeWidth:2)):const Icon(Icons.location_on_outlined),
              label:Text(busy?'Saving location…':'Save business address'),
              style:FilledButton.styleFrom(backgroundColor:TeyzaDesign.forest,foregroundColor:Colors.white,padding:const EdgeInsets.symmetric(vertical:16),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(14))),
            )),
          ])),
        ],
        if(message!=null)Padding(padding:const EdgeInsets.only(top:14),child:_panel(Text(message!,style:const TextStyle(color:TeyzaDesign.ink)))),
        if(!editable&&!busy)Padding(padding:const EdgeInsets.only(top:16),child:OutlinedButton(onPressed:_reload,child:const Text('Refresh status'))),
      ])),
    );
  }
}
