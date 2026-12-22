import 'live_market_policy.dart';
import 'dart:convert';
import 'dart:math' as math;
import 'package:http/http.dart' as http;
import 'public_discovery_card.dart';
import 'directory_profile_info.dart';

// Dedicated read-only public shopper directory on Teyza's independent server.
// Do not fall back to Firebase Places, Google Places, or a private contact route.
const teyzaPlacesBackend = String.fromEnvironment(
  'TEYZA_DIRECTORY_BASE_URL',
  defaultValue: 'https://api.teyza.co.za/v1');
Uri teyzaPlacesUrl(String path, [Map<String,String> params=const {}]) {
  if (teyzaPlacesBackend.trim() != 'https://api.teyza.co.za/v1' ||
      path != 'directory-search') {
    throw const FormatException('Teyza public directory URL is invalid.');
  }
  return Uri.https('api.teyza.co.za','/v1/directory-search',
    params.isEmpty ? null : params);
}
// Independent listings have no public verified contact feed. Approved merchant
// contact/chat remains handled by the merchant model. Never query Admin contacts.
Future<String> teyzaBusinessContact(String placeId, {http.Client? client}) async => '';

class OnlineShop {
  final String id, name, area, address, source, origin, claimUrl, phone, websiteUrl, placeId;
  final double? lat, lng;
  final List<Map<String,String>> providerAttributions;
  final List<Map<String,String>> photoAttributions;
  final String? photoRef;
  // Kept for reading historical source metadata.
  final String? photoUrl;
  final String shopCategory;
  final bool categorizationVerified;
  final bool verifiedListing;
  final PublicCardDetails publicDetails;
  final String businessType;
  final List<String> types;
  final double? rating;
  final int? ratingCount;
  final bool? openNow;
  final ReviewedDirectoryPhoto? directoryPhoto;
  bool get hasPhoto => displayPhotoUrl != null;
  // Independent listings have no licensed image feed. Merchant uploads use the merchant model.
  String? get displayPhotoUrl => null;
  const OnlineShop(this.id,this.name,this.area,this.address,this.source,
    this.origin,this.claimUrl,this.lat,this.lng,{
      this.phone='',this.websiteUrl='',this.placeId='',
    this.providerAttributions=const [],
      this.photoAttributions=const [],
      this.photoRef,
      this.photoUrl,
      this.shopCategory='spaza',
      this.categorizationVerified=false,this.verifiedListing=false,this.businessType='',this.publicDetails=const PublicCardDetails(),
      this.types=const [],this.rating,this.ratingCount,this.openNow,this.directoryPhoto,
    });
  factory OnlineShop.fromJson(Map<String,dynamic> p) => OnlineShop(
    (p['id']??'').toString(),(p['name']??'').toString(),
    (p['area']??'').toString(),(p['address']??'').toString(),
    (p['sourceUrl']??'').toString(),(p['origin']??'').toString(),
    (p['claimUrl']??'').toString(),
    (p['latitude'] as num?)?.toDouble(),(p['longitude'] as num?)?.toDouble(),
    phone:p['origin']=='overture_maps'?'':(p['phone']??'').toString(),websiteUrl:(p['websiteUrl']??'').toString(),
    directoryPhoto:p['origin']=='overture_maps'?ReviewedDirectoryPhoto.parse((p['id']??'').toString(),p['reviewedDirectoryPhoto']):null,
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
  if(shop.verifiedListing&&shop.origin=='teyza_verified')return true;
  if(category=='spaza'&&(teyzaIsLargeRetailer(shop.name)||
      RegExp(r'\b(tymebank|telkom|vodacom|capitec|nedbank|absa|fnb|standard bank|banking kiosk|cell c|freight|logistics|industrial equipment|liebherr)\b',caseSensitive:false).hasMatch(shop.name)||
      shop.types.any(const {'bank','atm','telecommunications_service_provider','cell_phone_store','mobile_phone_shop','freight_forwarding_service','logistics_service','industrial_equipment_supplier'}.contains)))return false;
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
// Dedicated first-party feed; generic JSON parsing cannot set verifiedListing.
const approvedListingsReady=bool.fromEnvironment('TEYZA_APPROVED_LISTINGS_READY');
Future<List<OnlineShop>> fetchApprovedListings(http.Client client,double lat,double lon,int radiusKm,String kind) async {
  final uri=Uri.https('teyza.co.za','/api/registration/v1/approved-listings',{
    'lat':lat.toStringAsFixed(4),'lon':lon.toStringAsFixed(4),
    'radius':(radiusKm.clamp(1,50)*1000).toString(),'category':kind});
  final response=await client.get(uri,headers:const {'Accept':'application/json'}).timeout(const Duration(seconds:8));
  if(response.statusCode!=200||response.bodyBytes.length>1000000)throw StateError('Verified listing feed unavailable');
  final data=jsonDecode(utf8.decode(response.bodyBytes));
  if(data is! Map||data['schema']!=1||data['provider']!='teyza_verified'||data['entries'] is! List||(data['entries'] as List).length>100)throw const FormatException('Invalid verified listing feed');
  // Discovery grants no selling entitlement: verified merchants remain visible whether or not they sell online.
  final rows=<OnlineShop>[];
  for(final x in data['entries'] as List){
    if(x is! Map||hiddenMarketRow(x)||x['teyzaVerified']!=true||x['mapPublicationPending']==true||x['shopCategory']!=kind||
       x['id'] is! String||!RegExp(r'^[a-f0-9-]{36}$').hasMatch(x['id'] as String)||
       x['name'] is! String||(x['name'] as String).trim().isEmpty||x['latitude'] is! num||x['longitude'] is! num)continue;
    final a=(x['latitude'] as num).toDouble(),b=(x['longitude'] as num).toDouble();
    if(!a.isFinite||!b.isFinite||a< -35||a> -22||b<16||b>34)continue;
    final claim=x['directoryPlaceId'];
    if(claim!=null&&(claim is! String||!RegExp(r'^ovt_[a-f0-9]{64}$').hasMatch(claim)))continue;
    rows.add(OnlineShop(x['id'] as String,x['name'] as String,(x['area']??'').toString(),(x['address']??'').toString(),
      'https://teyza.co.za','teyza_verified','',a,b,placeId:claim is String?claim:'',
      shopCategory:kind,verifiedListing:true,categorizationVerified:true,publicDetails:PublicCardDetails.parse(x),businessType:(x['businessType']??'').toString()));
  }
  return rows;
}

Future<List<OnlineShop>> findApprovedNearbyShops(double lat,double lon,int radiusKm,String kind) async {
  final client=http.Client();
  try{return await fetchApprovedListings(client,lat,lon,radiusKm,kind);}
  finally{client.close();}
}

Future<List<OnlineShop>> findOnlineShops({String area='',double? latitude,
  double? longitude,String category='spaza',int? radiusKm,String query='',http.Client? client,bool includeApproved=approvedListingsReady}) async {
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
    final unique=<String,OnlineShop>{};
    bool ordinaryAvailable=false,verifiedAvailable=false;
    Object? ordinaryError;
    // Start the verified lookup immediately so a slow directory request cannot
    // consume the map widget's entire category timeout before shop pins load.
    final Future<List<OnlineShop>?> approvedLookup = includeApproved
        ? fetchApprovedListings(remote,lat,lon,radiusKm??(kind=='wholesale'?50:kind=='variety'?40:22),kind)
            .then<List<OnlineShop>?>((rows)=>rows,onError:(Object _,StackTrace __)=>null)
        : Future<List<OnlineShop>?>.value(null);
    try{
      final response=await remote.get(uri,headers:const{'Accept':'application/json'})
        .timeout(const Duration(seconds:20));
      if(response.statusCode!=200)throw StateError('Shop discovery unavailable');
      final data=jsonDecode(utf8.decode(response.bodyBytes));
      if(data is! Map||data['ok']!=true||data['provider']!='overture_maps'||data['entries'] is! List)throw const FormatException('Unexpected online directory response.');
      for(final row in data['entries'] as List){
        if(row is! Map||hiddenMarketRow(row)||row['origin']!='overture_maps')continue;
        final s=OnlineShop.fromJson({...Map<String,dynamic>.from(row),'phone':''});
        if(s.name.trim().isEmpty||s.id.trim().isEmpty||!teyzaMatchesShopCategory(s,kind))continue;
        final previous=unique[s.id];
        if(previous==null||(!previous.hasPhoto&&s.hasPhoto))unique[s.id]=s;
      }
      ordinaryAvailable=true;
    }catch(error){
      ordinaryError=error;
      unique.clear();
      // Independently check Teyza listings, without a paid fallback.
    }
    final approved=await approvedLookup;
    if(approved!=null){
        final q=query.trim().toLowerCase();
        for(final row in approved){
          if(q.isNotEmpty&&!row.name.toLowerCase().contains(q)&&!row.address.toLowerCase().contains(q))continue;
          if(row.placeId.isNotEmpty)unique.remove(row.placeId);
          unique[row.id]=row;
        }
        verifiedAvailable=true;
    }
    if(!ordinaryAvailable&&!verifiedAvailable){
      throw ordinaryError??StateError('Shop discovery unavailable.');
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
