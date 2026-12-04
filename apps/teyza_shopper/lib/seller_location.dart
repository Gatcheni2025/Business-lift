import 'package:flutter/material.dart';
import 'shopper_auth.dart';
import 'teyza_mobile_api.dart';
import 'owner_gps_address.dart';

class SellerLocationPage extends StatefulWidget {
  final ShopperSession session;
  final TeyzaMobileApi? api;
  final String shopAddress;
  final OwnerGpsCapture? captureLocation;
  const SellerLocationPage({super.key,required this.session,this.api,this.shopAddress='',this.captureLocation});
  @override State<SellerLocationPage> createState()=>_LocationState();
}
class _LocationState extends State<SellerLocationPage> {
  late final String? uid=widget.session.userId;
  late final TeyzaMobileApi api=widget.api??TeyzaMobileApi(widget.session);
  final unit=TextEditingController();
  late String currentAddress=widget.shopAddress,streetAddress=widget.shopAddress;
  OwnerGpsSelection? selection;
  bool loading=true,working=false,consent=false,changed=false,approved=false;String? error;
  @override void initState(){super.initState();widget.session.addListener(accountChanged);load();}
  @override void dispose(){widget.session.removeListener(accountChanged);unit.dispose();super.dispose();}
  void accountChanged(){if(mounted&&uid!=widget.session.userId){unit.clear();
    setState((){changed=true;currentAddress='';streetAddress='';selection=null;consent=false;error='Your account changed. Close this page and sign in again.';});}}
  Future<void> load() async {
    try{final data=await api.call('seller_location_read');if(!mounted||uid!=widget.session.userId)return;
      currentAddress=(data['address']??widget.shopAddress).toString();streetAddress=(data['streetAddress']??currentAddress).toString();unit.text=(data['unit']??'').toString();approved=data['approved']==true;
    }catch(e){if(mounted&&uid==widget.session.userId)setState(()=>error=mobileError(e));}
    finally{if(mounted)setState(()=>loading=false);}
  }
  Future<void> save() async {
    if(working||loading||changed||approved)return;final selected=selection;
    if(selected==null||!consent){setState(()=>error='Capture your shop GPS location and confirm that shoppers may see it after review.');return;}
    setState((){working=true;error=null;});
    try{await api.call('seller_location_save',{'ownerAddressReceipt':selected.receipt,'unit':unit.text.trim(),'consent':true});
      if(mounted&&uid==widget.session.userId){ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Shop location submitted for Teyza review.')));Navigator.pop(context,true);}
    }catch(e){if(mounted&&uid==widget.session.userId)setState(()=>error=mobileError(e));}
    finally{if(mounted)setState(()=>working=false);}
  }
  @override Widget build(BuildContext context)=>Scaffold(backgroundColor:const Color(0xFFF6F7F2),
    appBar:AppBar(title:const Text('Shop location')),body:ListView(padding:const EdgeInsets.all(20),children:[
      const Text('Put your shop on the map',style:TextStyle(fontSize:25,fontWeight:FontWeight.w800)),const SizedBox(height:8),
      const Text('Enter your full business address and confirm your on-site GPS location for independent review.'),
      const SizedBox(height:18),if(loading)const LinearProgressIndicator(),
      if(!changed&&!loading)...[
        if(currentAddress.isNotEmpty)Container(padding:const EdgeInsets.all(16),margin:const EdgeInsets.only(bottom:18),
          decoration:BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(16)),
          child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            const Text('Current business address',style:TextStyle(fontWeight:FontWeight.w700)),const SizedBox(height:6),Text(currentAddress),
            const SizedBox(height:6),const Text('Your submitted address and location must be reviewed.')])),
        if(approved)const Text('Contact Teyza support for changes to an approved business location. Your current address is preserved.') else ...[
        OwnerGpsAddressPicker(session:widget.session,api:api,initialAddress:streetAddress,enabled:!working,capture:widget.captureLocation,
          onChanged:(value){if(mounted)setState((){selection=value;consent=false;});}),
        const SizedBox(height:16),TextField(controller:unit,enabled:!working,maxLength:80,onChanged:(_)=>setState(()=>consent=false),
          decoration:const InputDecoration(labelText:'Shop / unit number (optional)',counterText:'',border:OutlineInputBorder())),
        CheckboxListTile(contentPadding:EdgeInsets.zero,value:consent,onChanged:working?null:(v)=>setState(()=>consent=v==true),
          title:const Text('This is my shop address. Show this business address and map location to shoppers after review.')),
        ],
      ],
      if(error!=null)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:Text(error!,style:const TextStyle(color:Color(0xFF9A3412)))),
      const SizedBox(height:12),FilledButton(onPressed:working||loading||changed||approved?null:save,child:Text(working?'Saving…':'Save shop location')),
    ]));
}
