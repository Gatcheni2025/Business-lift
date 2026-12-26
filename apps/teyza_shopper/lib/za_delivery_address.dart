import 'dart:async';
import 'package:flutter/material.dart';
import 'package:geocoding/geocoding.dart';
import 'shopper_design.dart';

const zaProvinces = ['Eastern Cape', 'Free State', 'Gauteng', 'KwaZulu-Natal',
  'Limpopo', 'Mpumalanga', 'Northern Cape', 'North West', 'Western Cape'];

String? zaProvince(String? name) {
  final key = (name ?? '').toLowerCase().replaceAll(RegExp('[^a-z]'), '')
      .replaceFirst(RegExp(r'province$'), '');
  for (final p in zaProvinces) {
    if (p.toLowerCase().replaceAll(RegExp('[^a-z]'), '') == key) return p;
  }
  return const {'ec':'Eastern Cape','fs':'Free State','gp':'Gauteng','gt':'Gauteng',
    'kzn':'KwaZulu-Natal','nl':'KwaZulu-Natal','lp':'Limpopo','mp':'Mpumalanga',
    'nc':'Northern Cape','nw':'North West','wc':'Western Cape'}[key];
}

String _clean(String? s) => (s ?? '').trim().replaceAll(RegExp(r'\s+'), ' ');

class ZaAddress {
  final String street, suburb, city, postcode;
  final String? province;
  const ZaAddress({required this.street, required this.suburb, required this.city,
    required this.postcode, required this.province});

  String get area => [suburb,city,province ?? '',postcode,'South Africa']
      .where((s) => s.isNotEmpty).toSet().join(', ');
  String get full => '$street, $area';

  static ZaAddress? fromPlace(Placemark p, String typed) {
    if (_clean(p.isoCountryCode).toUpperCase() != 'ZA') return null;
    final road = _clean(p.thoroughfare);
    final house = _clean(p.subThoroughfare);
    var street = road.isEmpty ? _clean(p.street) : road;
    if (street.isEmpty || !RegExp('[a-zA-Z]').hasMatch(street)) return null;
    if (house.isNotEmpty && !street.toLowerCase().startsWith('${house.toLowerCase()} ')) {
      street = '$house $street';
    }
    // Never substitute a neighbouring house number for one the shopper typed.
    final number = RegExp(r'^\d+[a-zA-Z]?(?:[-/]\d+)?\b');
    final requested = number.firstMatch(typed.trim())?.group(0);
    final returned = number.firstMatch(street)?.group(0);
    if (requested != null && returned != null &&
        requested.toLowerCase() != returned.toLowerCase()) return null;
    if (requested != null && returned == null) street = '$requested $street';
    final city = _clean(p.locality);
    final suburb = _clean(p.subLocality);
    final province = zaProvince(p.administrativeArea);
    final code = _clean(p.postalCode);
    if (city.isEmpty && suburb.isEmpty && province == null) return null;
    return ZaAddress(street:street, suburb:suburb, city:city, province:province,
      postcode:RegExp(r'^\d{4}$').hasMatch(code) && code != '0000' ? code : '');
  }
}

typedef ZaAddressSearch = Future<List<ZaAddress>> Function(String query);

/// Use the phone's existing geocoder. No contacts, unit number, basket or
/// current GPS coordinates are needed to look up the typed street.
Future<List<ZaAddress>> searchZaAddresses(String query) async {
  final input = _clean(query);
  if (input.length < 4) return [];
  final country = RegExp(r'(south africa|,\s*za)$', caseSensitive:false);
  final places = await locationFromAddress(country.hasMatch(input)
      ? input : '$input, South Africa').timeout(const Duration(seconds:5));
  final found = <String,ZaAddress>{};
  final visited = <String>{};
  for (final point in places.take(4)) {
    if (!visited.add('${point.latitude},${point.longitude}')) continue;
    if (point.latitude < -35 || point.latitude > -22 ||
        point.longitude < 16 || point.longitude > 33) continue;
    try {
      final matches = await placemarkFromCoordinates(point.latitude,point.longitude)
          .timeout(const Duration(seconds:3));
      for (final place in matches) {
        final result = ZaAddress.fromPlace(place, input);
        if (result == null) continue;
        found[result.full.toLowerCase()] = result;
        break;
      }
    } catch (_) {
      // One failed lookup must not discard a previous match.
      break;
    }
    if (found.length >= 3) break;
  }
  return found.values.toList();
}

InputDecoration deliveryInput(String label, IconData icon, {String? hint}) =>
  InputDecoration(labelText:label,hintText:hint,filled:true,fillColor:Colors.white,
    prefixIcon:Icon(icon,color:TeyzaDesign.forest,size:21),
    enabledBorder:OutlineInputBorder(borderRadius:BorderRadius.circular(13),
      borderSide:const BorderSide(color:Color(0xFFD2DEDA))),
    border:OutlineInputBorder(borderRadius:BorderRadius.circular(13)),
    focusedBorder:OutlineInputBorder(borderRadius:BorderRadius.circular(13),
      borderSide:const BorderSide(color:TeyzaDesign.forest,width:1.6)));

class DeliveryStreetField extends StatefulWidget {
  const DeliveryStreetField({super.key,required this.controller,
    required this.enabled,required this.onSelected,this.lookup=searchZaAddresses,
    this.singleField=false,this.onEdited});
  final TextEditingController controller;
  final bool enabled, singleField;
  final ValueChanged<ZaAddress> onSelected;
  final VoidCallback? onEdited;
  final ZaAddressSearch lookup;
  @override
  State<DeliveryStreetField> createState()=>_StreetState();
}

class _StreetState extends State<DeliveryStreetField> {
  Timer? _timer;
  int _request=0;
  bool _searching=false;
  String? _message;
  List<ZaAddress> _matches=[];
  final _focus=FocusNode();

  void _reset(){
    _timer?.cancel();
    _request++;
    _matches=[];
    _message=null;
    _searching=false;
  }

  @override
  void didUpdateWidget(DeliveryStreetField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.enabled || oldWidget.controller!=widget.controller) _reset();
  }
  @override
  void dispose(){
    _reset();
    _focus.dispose();
    super.dispose();
  }

  void _changed(String raw) {
    widget.onEdited?.call();
    setState(_reset);
    final query=raw.trim();
    if (query.length<4) return;
    final ticket=_request;
    _timer=Timer(const Duration(milliseconds:550),() async {
      if (!mounted || ticket!=_request || !widget.enabled) return;
      setState(()=>_searching=true);
      List<ZaAddress> matches=[];
      try {
        matches=await widget.lookup(query).timeout(const Duration(seconds:9));
      } catch (_) {
        // Address entry works offline too.
      }
      if (!mounted || ticket!=_request || !widget.enabled) return;
      if (widget.controller.text.trim()!=query) {
        setState(_reset);
        return;
      }
      setState((){
        _searching=false;
        _matches=matches;
        if (matches.isEmpty) _message='Add the suburb or city to search, or enter the address manually.';
      });
    });
  }

  @override
  Widget build(BuildContext context)=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    TextField(key:const ValueKey('delivery-street'),controller:widget.controller,
      focusNode:_focus,enabled:widget.enabled,autocorrect:false,
      keyboardType:TextInputType.streetAddress,textCapitalization:TextCapitalization.words,
      textInputAction:TextInputAction.next,maxLines:widget.singleField?3:1,
      scrollPadding:const EdgeInsets.only(bottom:230),
      autofillHints:const [AutofillHints.streetAddressLine1],
      decoration:deliveryInput(widget.singleField?'Full delivery address':'Street address',
        Icons.search_rounded,hint:'House number, street and suburb'),
      onChanged:_changed),
    if (_searching) const LinearProgressIndicator(minHeight:2,color:TeyzaDesign.forest),
    if (_matches.isNotEmpty && widget.enabled)
      Material(color:Colors.white,shape:RoundedRectangleBorder(
        side:const BorderSide(color:Color(0xFFD2DEDA)),borderRadius:BorderRadius.circular(14)),
        child:Column(children:[
          for(final match in _matches)
            ListTile(key:ValueKey('delivery-match-${match.full}'),
              leading:const Icon(Icons.place_outlined,color:TeyzaDesign.forest),
              title:Text(match.street,style:const TextStyle(fontWeight:FontWeight.w700)),
              subtitle:Text(match.area),onTap:(){
                _focus.unfocus();
                setState(_reset);
                widget.onSelected(match);
              }),
          TextButton(onPressed:()=>setState(_reset),child:const Text('Enter address manually')),
        ])),
    if(_message!=null)Padding(padding:const EdgeInsets.only(top:5),child:Text(_message!,
      style:const TextStyle(fontSize:13,color:TeyzaDesign.muted))),
  ]);
}
