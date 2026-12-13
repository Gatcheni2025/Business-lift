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
    if (mode == 'courier') {
      return CourierTrackingCard(order: order, stale: stale);
    }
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

class CourierTrackingCard extends StatelessWidget {
  final Map<String, dynamic> order;
  final bool stale;
  const CourierTrackingCard({super.key, required this.order, this.stale = false});

  @override
  Widget build(BuildContext context) {
    final raw = order['courier'];
    final courier = raw is Map && raw['provider'] == 'courier_guy' ? raw : null;
    final reference = courier?['trackingReference'];
    final validReference = reference is String &&
        RegExp(r'^[A-Za-z0-9_-]{1,100}$').hasMatch(reference);
    final status = courier?['shipmentStatus'];
    final text = switch (status) {
      'booking_claimed' => 'Booking with The Courier Guy',
      'booking_review' => 'Shipment booking needs review',
      'booked' => 'Shipment booked',
      'in_transit' => 'In transit',
      'delivered' => 'Delivered',
      'cancelled' => 'Shipment cancelled',
      'returned' => 'Returned to sender',
      _ => 'Awaiting shipment booking',
    };
    final events = courier?['events'];
    final locale = MaterialLocalizations.of(context);
    String eventLabel(Object? status) => switch (status) {
      'submitted' => 'Shipment submitted',
      'collected' => 'Collected from seller',
      'at-hub' => 'At courier hub',
      'in-transit' => 'In transit',
      'out-for-delivery' => 'Out for delivery',
      'delivered' => 'Delivered',
      'cancelled' => 'Shipment cancelled',
      'returned' => 'Returned to sender',
      _ => 'Carrier status update',
    };
    return Container(
      key: const ValueKey('courier-tracking-card'),
      margin: const EdgeInsets.symmetric(vertical: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: const Color(0xFFF5F8F5),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: TeyzaDesign.border),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Text('The Courier Guy',
          style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800)),
        const SizedBox(height: 8),
        if (stale) const Text('Last known status - refresh unavailable.'),
        if (order['status'] == 'cancelled')
          const Text('Order cancelled. Check refund status separately.')
        else
          Text(text, key: const ValueKey('courier-shipment-status')),
        if (validReference) SelectableText('Tracking reference: $reference')
        else const Text('Tracking reference will appear after verified booking.'),
        if (validReference && events is List)
          for (final event in events.take(10))
            if (event is Map && event['occurredAt'] is int &&
                event['occurredAt'] > 0 &&
                event['occurredAt'] <= DateTime.now().millisecondsSinceEpoch + 300000)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  eventLabel(event['status']) + ' - ' +
                  locale.formatShortDate(DateTime.fromMillisecondsSinceEpoch(
                    event['occurredAt'] as int).toLocal()) +
                  ' / ' + locale.formatTimeOfDay(TimeOfDay.fromDateTime(
                    DateTime.fromMillisecondsSinceEpoch(event['occurredAt'] as int).toLocal())),
                  style: const TextStyle(fontSize: 12),
                ),
              ),
        const SizedBox(height: 8),
        const Text('Tracking reflects confirmed carrier updates, not live GPS.',
          style: TextStyle(fontSize: 12, color: TeyzaDesign.muted)),
      ]),
    );
  }
}
