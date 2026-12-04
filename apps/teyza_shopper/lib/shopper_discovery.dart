import 'dart:convert';
import 'dart:math' as math;
import 'package:http/http.dart' as http;

// Shared Teyza public directory URL. Existing clients keep their endpoint contract.
const teyzaPlacesBackend = String.fromEnvironment(
  'TEYZA_PLACES_FUNCTION_URL',
  defaultValue:'https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces');
Uri teyzaPlacesUrl(String path,[Map<String,String> params=const {}]) {
  final base=Uri.tryParse(teyzaPlacesBackend.trim());
  if(base==null || base.scheme!='https' ||
      base.host!='us-central1-business-lift-3c19c.cloudfunctions.net' ||
      base.path!='/teyzaPlaces' || base.userInfo.isNotEmpty ||
      base.hasQuery || base.hasFragment ||
      !['directory-search','shopper-place-photo.php','directory-contact'].contains(path)) {
    throw const FormatException('Teyza directory Function URL is invalid.');
  }
  return base.replace(path:'/teyzaPlaces/$path',
    queryParameters:params.isEmpty?null:params);
}
Uri teyzaGooglePhotoUrl(String ref)=>teyzaPlacesUrl('shopper-place-photo.php',{'ref':ref});
Future<String> teyzaBusinessContact(String placeId,{http.Client? client})async{
  if(!RegExp(r'^ovt_[a-f0-9]{64}$').hasMatch(placeId))return '';
  final remote=client??http.Client();
  try{
    final response=await remote.get(teyzaPlacesUrl('directory-contact',{'placeId':placeId}))
      .timeout(const Duration(seconds:12));
    if(response.statusCode!=200)return '';
    final parsed=jsonDecode(response.body);
    if(parsed is! Map||parsed['ok']!=true||parsed['provider']!='overture_maps')return '';
    return parsed['phone'] is String?parsed['phone'] as String:'';
  }catch(_){return '';}finally{if(client==null)remote.close();}
}

class OnlineShop {
  final String id, name, area, address, source, origin, claimUrl, phone, websiteUrl, placeId;
  final double? lat, lng;
  final List<Map<String,String>> providerAttributions;
  final List<Map<String,String>> photoAttributions;
  final String? photoRef;
  // R3.4 backend returns a short-lived photo proxy URL; older releases send photoRef.
  final String? photoUrl;
  final String shopCategory;
  final bool categorizationVerified;
  final List<String> types;
  final double? rating;
  final int? ratingCount;
  final bool? openNow;
  bool get hasPhoto => displayPhotoUrl != null;
  String? get displayPhotoUrl {
    if(origin=='overture_maps')return null;
    final direct = photoUrl;
    final uri = direct == null ? null : Uri.tryParse(direct);
    if(uri != null && uri.scheme == 'https' &&
      uri.host == 'us-central1-business-lift-3c19c.cloudfunctions.net' &&
      uri.path == '/teyzaPlaces/shopper-place-photo.php' &&
      uri.userInfo.isEmpty && !uri.hasFragment &&
      (!uri.hasPort || uri.port == 443)) return direct;
    if(photoRef != null && photoRef!.isNotEmpty) {
      return teyzaGooglePhotoUrl(photoRef!).toString();
    }
    return null;
  }
  const OnlineShop(this.id,this.name,this.area,this.address,this.source,
    this.origin,this.claimUrl,this.lat,this.lng,{
      this.phone='',this.websiteUrl='',this.placeId='',
    this.providerAttributions=const [],
      this.photoAttributions=const [],
      this.photoRef,
      this.photoUrl,
      this.shopCategory='spaza',
      this.categorizationVerified=false,
      this.types=const [],this.rating,this.ratingCount,this.openNow,
    });
  factory OnlineShop.fromJson(Map<String,dynamic> p) => OnlineShop(
    (p['id']??'').toString(),(p['name']??'').toString(),
    (p['area']??'').toString(),(p['address']??'').toString(),
    (p['sourceUrl']??'').toString(),(p['origin']??'').toString(),
    (p['claimUrl']??'').toString(),
    (p['latitude'] as num?)?.toDouble(),(p['longitude'] as num?)?.toDouble(),
    phone:(p['phone']??'').toString(),websiteUrl:(p['websiteUrl']??'').toString(),
    placeId:(p['placeId']??'').toString(),
    photoRef:p['photoRef'] is String ? p['photoRef'] as String : null,
    photoUrl:p['photoUrl'] is String ? p['photoUrl'] as String : null,
    shopCategory:p['shopCategory']=='wholesale'?'wholesale':['variety','retail'].contains(p['shopCategory'])?'variety':'spaza',
    categorizationVerified:p['categorizationVerified']==true,
    types:[if(p['primaryType'] is String) p['primaryType'] as String,
      ...((p['types'] as List?)??const []).whereType<String>()],
    rating:(p['rating'] as num?)?.toDouble(),
    ratingCount:(p['ratingCount'] as num?)?.toInt(),
    openNow:p['openNow'] is bool?p['openNow'] as bool:null,
    photoAttributions:((p['photoAttributions'] as List?)??const [])
      .whereType<Map>()
      .map((v)=>{'name':(v['name']??'').toString(),'url':(v['url']??'').toString()})
      .where((v)=>v['name']!.isNotEmpty)
      .toList(),
    providerAttributions:((p['attributions'] as List?)??const [])
      .whereType<Map>()
      .map((v)=>{'name':(v['name']??'').toString(),'url':(v['url']??'').toString()})
      .where((v)=>v['name']!.isNotEmpty && v['url']!.startsWith('https://'))
      .toList());
}

/// Keep categories honest even when older deployed Places functions return
/// mixed search results. Google results are not verified Teyza merchants.
// Keep major supermarket and national retail chains out of township spaza searches.
// Google grocery/supermarket types are too broad to establish that a shop is a spaza.
bool teyzaIsLargeRetailer(String name) => RegExp(
  r'\b(checkers|checkers hyper|spar|superspar|kwikspar|shoprite|pick\s*n\s*pay|pnp|woolworths|food\s*lovers|makro|game|boxer\s*(?:superstore|supermarket)|ok\s*foods)\b',
  caseSensitive:false).hasMatch(name);

bool teyzaMatchesShopCategory(OnlineShop shop, String category) {
  if(shop.shopCategory!=category)return false;
  if(category=='spaza'&&teyzaIsLargeRetailer(shop.name))return false;
  if(!['google_places','openstreetmap','overture_maps'].contains(shop.origin))return true;
  final name=shop.name.toLowerCase();
  if(category=='spaza'){
    if(shop.types.contains('supermarket')||shop.types.contains('department_store')||
       shop.types.contains('shopping_mall'))return false;
    final local=RegExp(r'\b(spaza|tuck\s*shop|mini\s*market|superette|general\s*dealer|corner\s*shop|kiosk|neighbourhood\s*shop)\b').hasMatch(name);
    // A Google "grocery_store" type alone could describe a national chain.
    return local||shop.types.contains('convenience_store');
  }
  if(category=='wholesale')return shop.types.any(
      const {'wholesaler','warehouse_store'}.contains)||
    RegExp(r'wholesal|cash\s*(?:&|and|n)\s*carry|bulk\s*(?:food|grocery|suppl)|distribut|trading\s*depot').hasMatch(name);
  if(category=='variety'){
    if(RegExp(r'spaza|tuck\s?shop|wholesal|cash\s?(and|&)\s?carry').hasMatch(name))return false;
    return shop.origin=='overture_maps'||shop.categorizationVerified||
      shop.types.any(const {'beauty_salon','hair_care','plumber','electrician',
        'furniture_store','hardware_store','barber_shop','clothing_store',
        'home_goods_store','shopping_mall','department_store'}.contains)||
      RegExp(r'salon|barber|hairdress|beauty|nail|upholster|furniture|plumb|electrician|handyman|carpent|hardware|china\s?mall|shopping|mall|variety|department|retail|clothing|fashion|repair|tailor|printing').hasMatch(name);
  }
  return false;
}

// One shared discovery endpoint. No automatic public Overpass fallback.
Future<List<OnlineShop>> findOnlineShops({String area='',double? latitude,
  double? longitude,String category='spaza',int? radiusKm,String query='',http.Client? client}) async {
  if(latitude==null||longitude==null)return <OnlineShop>[];
  final lat=latitude,lon=longitude;
  final kind=category=='wholesale'?'wholesale':category=='variety'?'variety':'spaza';
  final uri=teyzaPlacesUrl('directory-search',{
    if(area.isNotEmpty)'area':area,'category':kind,if(query.trim().isNotEmpty)'q':query.trim(),
    'lat':lat.toStringAsFixed(4),'lon':lon.toStringAsFixed(4),
    'radius':((radiusKm??(kind=='wholesale'?50:kind=='variety'?40:22)).clamp(1,50)*1000).toString(),
  });
  final remote=client??http.Client();
  try{
    final response=await remote.get(uri,headers:const{'Accept':'application/json'})
      .timeout(const Duration(seconds:25));
    if(response.statusCode!=200){
      throw StateError('Shop discovery unavailable (HTTP '+response.statusCode.toString()+').');
    }
    final data=jsonDecode(utf8.decode(response.bodyBytes));
    if(data is! Map||data['ok']!=true||data['provider']!='overture_maps'||data['entries'] is! List){
      throw const FormatException('Unexpected online directory response.');
    }
    final unique=<String,OnlineShop>{};
    for(final row in data['entries'] as List){
      if(row is! Map||row['origin']!='overture_maps')continue;
      final s=OnlineShop.fromJson(Map<String,dynamic>.from(row));
      if(s.name.trim().isEmpty||s.id.trim().isEmpty||!teyzaMatchesShopCategory(s,kind))continue;
      final previous=unique[s.id];
      if(previous==null||(!previous.hasPhoto&&s.hasPhoto))unique[s.id]=s;
    }
    double distance(OnlineShop s) {
      if(s.lat==null||s.lng==null)return double.infinity;
      const radius=6371.0;
      final a=(s.lat!-lat)*math.pi/180,b=(s.lng!-lon)*math.pi/180;
      final v=math.sin(a/2)*math.sin(a/2)+math.cos(lat*math.pi/180)*math.cos(s.lat!*math.pi/180)*math.sin(b/2)*math.sin(b/2);
      return radius*2*math.asin(math.sqrt(v.clamp(0.0,1.0)));
    }
    return unique.values.toList()..sort((a,b)=>distance(a).compareTo(distance(b)));
  }finally{if(client==null)remote.close();}
}
