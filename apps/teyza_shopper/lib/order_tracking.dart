import 'package:flutter/material.dart';
import 'shopper_design.dart';

const localDeliveryFeeCents = 3700;
int localFulfilmentFee(String mode) => mode == 'delivery' ? localDeliveryFeeCents : 0;

bool validLocalOrderQuote(Map<String,dynamic> quote,String mode) =>
  (mode == 'delivery' || mode == 'collection') &&
  quote['deliveryFeeCents'] is int &&
  quote['deliveryFeeCents'] == localFulfilmentFee(mode);

class OrderTrackingCard extends StatelessWidget {
  final Map<String,dynamic> order;
  final bool stale;
  const OrderTrackingCard({super.key,required this.order,this.stale=false});
  @override
  Widget build(BuildContext context) {
    final mode=order['mode'],status=order['status'];
    final delivery=mode=='delivery';
    final stages=['requested','confirmed','preparing',delivery?'out_for_delivery':'ready','completed'];
    final labels=['Order placed','Confirmed by seller','Preparing your order',delivery?'Out for delivery':'Ready for collection',delivery?'Delivered':'Collected'];
    final index=mode=='delivery'||mode=='collection'?stages.indexOf(status?.toString()??''):-1;
    final raw=order['updatedAt'];
    final updated=raw is int && raw>0 && raw<=DateTime.now().millisecondsSinceEpoch+300000?DateTime.fromMillisecondsSinceEpoch(raw).toLocal():null;
    final locale=MaterialLocalizations.of(context);
    return Container(
      key:const ValueKey('order-tracking-card'),
      margin:const EdgeInsets.symmetric(vertical:12),
      padding:const EdgeInsets.all(16),
      decoration:BoxDecoration(color:const Color(0xFFF5F8F5),borderRadius:BorderRadius.circular(20),border:Border.all(color:TeyzaDesign.border)),
      child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        const Text('Order tracking',style:TextStyle(fontSize:19,fontWeight:FontWeight.w800,color:TeyzaDesign.ink)),
        const SizedBox(height:8),
        if(stale)const Text('Last known status - refresh unavailable.',key:ValueKey('tracking-stale')),
        if(status=='cancelled')const ListTile(contentPadding:EdgeInsets.zero,leading:Icon(Icons.cancel_outlined,color:Color(0xFF9A3412)),title:Text('Order cancelled'),subtitle:Text('Check payment or refund status separately.'))
        else if(index<0)const Text('Tracking status is not available yet.')
        else for(var i=0;i<stages.length;i++)
          Semantics(label:labels[i]+(i==index?', current':i<index?', completed':', pending'),
            child:Row(key:ValueKey('tracking-'+stages[i]),children:[
              SizedBox(width:28,child:Column(children:[
                Icon(i<index||(i==index&&status=='completed')?Icons.check_circle:i==index?Icons.radio_button_checked:Icons.radio_button_unchecked,
                  size:23,color:i<=index?TeyzaDesign.forest:TeyzaDesign.muted),
                if(i<stages.length-1)Container(width:2,height:15,color:i<index?TeyzaDesign.forest:TeyzaDesign.border),
              ])),
              const SizedBox(width:10),
              Expanded(child:Text(labels[i],style:TextStyle(fontWeight:i==index?FontWeight.w800:FontWeight.w500,color:i<=index?TeyzaDesign.ink:TeyzaDesign.muted))),
            ])),
        if(updated!=null)Padding(padding:const EdgeInsets.only(top:8),child:Text('Last order update: '+locale.formatShortDate(updated)+' / '+locale.formatTimeOfDay(TimeOfDay.fromDateTime(updated)),style:const TextStyle(fontSize:12))),
        if(delivery&&status!='cancelled'&&status!='completed')const Padding(padding:EdgeInsets.only(top:8),child:Text('Tracking updates when the shop changes your order status. Live courier location is not available.',style:TextStyle(fontSize:12,color:TeyzaDesign.muted))),
      ]),
    );
  }
}
