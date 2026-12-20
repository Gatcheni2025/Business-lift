import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'native_agent_owner.dart';

const _mapboxToken=String.fromEnvironment('TEYZA_MAPBOX_ACCESS_TOKEN');

class NativeOwnerLocationPage extends StatefulWidget {
  final NativeOwnerClient client;
  final NativeBusinessProfile profile;
  const NativeOwnerLocationPage({super.key,required this.client,required this.profile});
  @override State<NativeOwnerLocationPage> createState()=>_NativeOwnerLocationPageState();
}
class _NativeOwnerLocationPageState extends State<NativeOwnerLocationPage>{
  late final address=TextEditingController(text:widget.profile.address);
  late final area=TextEditingController(text:widget.profile.area);
  late final city=TextEditingController(text:widget.profile.city);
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
    try{final s=await widget.client.locationStatus();if(mounted)setState(()=>state=s);}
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
        if(part('region').isNotEmpty&&part('region').toLowerCase()!=widget.profile.province.toLowerCase())message='Check the province: changes across provinces require Teyza review.';
        search.clear();
      });
    }catch(_){if(mounted&&id==generation)setState(()=>message='Could not confirm this address. Enter it manually.');}
    finally{if(mounted&&id==generation)setState(()=>searching=false);}
  }
  Future<void> _save()async{
    if(busy||!consent||!form.currentState!.validate())return;
    final proposed={'address':address.text.trim(),'area':area.text.trim(),'city':city.text.trim(),'province':widget.profile.province};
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
  Widget _field(TextEditingController c,String label)=>Padding(padding:const EdgeInsets.only(bottom:12),child:TextFormField(controller:c,enabled:!busy,maxLength:200,decoration:InputDecoration(labelText:label,border:const OutlineInputBorder()),validator:(v)=>v==null||v.trim().isEmpty?'Required':null));
  @override Widget build(BuildContext context){
    final editable=state=='capture_required'||state=='needs_correction';
    return Scaffold(appBar:AppBar(title:const Text('Confirm business address')),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
      if(busy)const LinearProgressIndicator(),
      Text(widget.profile.name,style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:12),
      if(state=='pending_review')const Text('Address saved. Teyza will review your business location before publishing the map pin.'),
      if(state=='approved'||state=='not_required')const Text('Your business location is confirmed.'),
      if(editable)...[
        const Text('Confirm the correct business address and capture your location while at the premises.'),
        const SizedBox(height:16),
        if(_mapboxToken.startsWith('pk.'))...[
          TextField(controller:search,enabled:!busy,onChanged:_changed,decoration:const InputDecoration(prefixIcon:Icon(Icons.search),labelText:'Search business address',border:OutlineInputBorder())),
          if(searching)const LinearProgressIndicator(),
          for(final s in suggestions)ListTile(title:Text(s['full_address'] as String),onTap:busy?null:()=>_choose(s)),
          const SizedBox(height:12),
        ],
        Form(key:form,child:Column(children:[_field(address,'Street address'),_field(area,'Suburb / area'),_field(city,'Town / city'),ListTile(title:Text(widget.profile.province),subtitle:const Text('Approved province'))])),
        CheckboxListTile(value:consent,onChanged:busy?null:(v)=>setState(()=>consent=v==true),title:const Text('I am at the business premises and consent to publishing this business address and pin.')),
        FilledButton.icon(onPressed:busy||searching||!consent?null:_save,icon:const Icon(Icons.location_on_outlined),label:const Text('Save business address')),
      ],
      if(message!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(message!)),
      if(!editable&&!busy)OutlinedButton(onPressed:(){setState(()=>busy=true);_load();},child:const Text('Refresh status')),
    ])));
  }
}
