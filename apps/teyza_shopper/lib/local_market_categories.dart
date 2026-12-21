import 'package:flutter/material.dart';
import 'business_categories.dart';

/// Stable shopper categories, independent of whether a merchant has stock.
/// Labels and aliases are presentation only; they never grant commerce access.
class LocalMarketCategory {
 final String label;
 final IconData icon;
 final List<String> terms;
 const LocalMarketCategory(this.label,this.icon,this.terms);
}

const _allShoppingGroups=<LocalMarketCategory>[
 LocalMarketCategory('Groceries',Icons.shopping_basket_outlined,['grocery','supermarket','spaza','pantry','food']),
 LocalMarketCategory('Clothing & fashion',Icons.checkroom,['clothing','fashion','clothes','shoes','apparel','boutique']),
 LocalMarketCategory('Homeware & furniture',Icons.chair_outlined,['furniture','homeware','household','decor','bedding']),
 LocalMarketCategory('Electronics & appliances',Icons.devices_other,['electronics','appliances','cellphone','computer','phone']),
 LocalMarketCategory('Hardware & building',Icons.handyman_outlined,['hardware','building supplies','tools','building materials']),
 LocalMarketCategory('Beauty & personal care',Icons.face_retouching_natural,['cosmetics','beauty products','personal care','toiletries']),
 LocalMarketCategory('Baby & kids',Icons.child_care,['baby','children','toys','kids']),
 LocalMarketCategory('Sports & outdoor',Icons.sports_soccer,['sports','sporting goods','outdoor','camping']),
 LocalMarketCategory('Books & stationery',Icons.menu_book,['books','stationery','school supplies']),
 LocalMarketCategory('Pet supplies',Icons.pets,['pet supplies','pet care','pet shop','pet food']),
 LocalMarketCategory('Automotive',Icons.directions_car_outlined,['auto parts','motor spares','car parts','vehicle accessories']),
 LocalMarketCategory('Garden & agriculture',Icons.yard_outlined,['garden','agricultural supplies','farm supplies','nursery']),
 LocalMarketCategory('Food & takeaways',Icons.restaurant,['takeaway','restaurant','fast food','cafe']),
 LocalMarketCategory('Wholesale',Icons.warehouse_outlined,['wholesale','bulk supply','distributor']),
 LocalMarketCategory('Health & pharmacy',Icons.local_pharmacy_outlined,['pharmacy','chemist','health products']),
 LocalMarketCategory('Other products',Icons.storefront_outlined,[]),
];

final shoppingMarketCategories = _allShoppingGroups.where(
 (g)=>g.label!='Groceries'&&g.label!='Food & takeaways').toList(growable:false);

const serviceMarketCategories=<LocalMarketCategory>[
 LocalMarketCategory('Plumbing',Icons.plumbing,['plumb','drain','leak detection']),
 LocalMarketCategory('Electrical',Icons.electrical_services,['electrician','electrical','electricity','electric fence']),
 LocalMarketCategory('Building & construction',Icons.construction,['construction','builder','building','building contractor','bricklay','renovation']),
 LocalMarketCategory('Painting & decorating',Icons.format_paint_outlined,['painting','painter','decorating']),
 LocalMarketCategory('Carpentry & joinery',Icons.handyman_outlined,['carpent','joinery','cabinet']),
 LocalMarketCategory('Roofing & waterproofing',Icons.roofing,['roof','waterproof']),
 LocalMarketCategory('Tiling & flooring',Icons.grid_on,['tiling','flooring','tile installer']),
 LocalMarketCategory('Welding & fabrication',Icons.precision_manufacturing_outlined,['weld','fabricat','manufacturing','metalwork']),
 LocalMarketCategory('Solar & air conditioning',Icons.solar_power_outlined,['solar','air conditioning','hvac','refrigeration']),
 LocalMarketCategory('Cleaning',Icons.cleaning_services_outlined,['cleaning','cleaner','janitorial','pest control']),
 LocalMarketCategory('Laundry & dry cleaning',Icons.local_laundry_service_outlined,['laundry','dry clean','wash and fold']),
 LocalMarketCategory('Garden & landscaping',Icons.grass,['landscap','garden service','tree felling']),
 LocalMarketCategory('Security & locksmiths',Icons.security,['security','locksmith','cctv','alarm']),
 LocalMarketCategory('Beauty & hair',Icons.content_cut,['salon','barber','hair','beauty','nail','spa']),
 LocalMarketCategory('Mechanics & vehicle repair',Icons.car_repair,['mechanic','vehicle repair','auto repair','panel beat','tyre repair','tyres']),
 LocalMarketCategory('Car wash & detailing',Icons.local_car_wash_outlined,['car wash','detailing']),
 LocalMarketCategory('Phone & appliance repairs',Icons.build_outlined,['phone repair','electronics repair','appliance repair','computer repair']),
 LocalMarketCategory('Tailoring & upholstery',Icons.chair_alt_outlined,['tailor','alteration','upholster','furniture repair']),
 LocalMarketCategory('Transport & delivery',Icons.local_shipping_outlined,['transport','courier','logistics','delivery','moving']),
 LocalMarketCategory('Catering',Icons.room_service_outlined,['cater','food preparation']),
 LocalMarketCategory('Events & photography',Icons.camera_alt_outlined,['event','photograph','videograph','entertainment']),
 LocalMarketCategory('IT & digital services',Icons.computer,['software','it services','digital services','technology','web design']),
 LocalMarketCategory('Printing & design',Icons.print_outlined,['printing','graphic design','internet cafe']),
 LocalMarketCategory('Education & training',Icons.school_outlined,['education','tutor','training','school']),
 LocalMarketCategory('Health & wellness',Icons.health_and_safety_outlined,['doctor','dentist','clinic','wellness','fitness','physio','gym']),
 LocalMarketCategory('Accounting & finance',Icons.calculate_outlined,['account','finance','financial','bookkeep','insurance']),
 LocalMarketCategory('Professional & legal',Icons.work_outline,['professional','consult','lawyer','attorney','legal','estate agent']),
 LocalMarketCategory('Accommodation & tourism',Icons.hotel_outlined,['hotel','accommodation','tourism','guest house']),
 LocalMarketCategory('Agricultural services',Icons.agriculture_outlined,['farm','agricultur']),
 LocalMarketCategory('General repairs & maintenance',Icons.home_repair_service_outlined,['handyman','maintenance','repair','trades']),
 LocalMarketCategory('Other services',Icons.miscellaneous_services_outlined,[]),
];

String marketWords(String s)=>s.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'),' ').trim();
bool marketHasTerm(String text,String term){
 final words=marketWords(text),q=marketWords(term);
 if(q.isEmpty)return false;
 // Prefix matches permit plumber/plumbing and contractor/contractors.
 return (' '+words+' ').contains(' '+q+' ')||
   (q.length>=4&&words.split(' ').any((w)=>w.startsWith(q)&&q.split(' ').length==1));
}
String? _firstCategory(String text,List<LocalMarketCategory> categories){
 for(final group in categories){
  if(marketWords(group.label)==marketWords(text))return group.label;
 }
 for(final group in categories){
  if(group.terms.any((q)=>marketHasTerm(text,q)))return group.label;
 }
 return null;
}
String localShoppingGroup(String category){
 final key=marketWords(category);
 const groceries=['fruit veg','fruit and vegetables','fresh','dairy eggs','dairy','bakery','meat','pantry','tea coffee','drinks','snacks','groceries','staples','food goods','food beverages','beverages','frozen food','fresh produce','food products'];
 if(groceries.contains(key))return 'Groceries';
 const aliases={
  'fashion accessories':'Clothing & fashion','fashion':'Clothing & fashion','clothes':'Clothing & fashion',
  'household':'Homeware & furniture','household goods':'Homeware & furniture','furniture home living':'Homeware & furniture',
  'electronics':'Electronics & appliances','building goods':'Hardware & building','hardware building supplies':'Hardware & building',
  'beauty goods':'Beauty & personal care','beauty personal care products':'Beauty & personal care',
  'sport':'Sports & outdoor','stationery':'Books & stationery','agricultural goods':'Garden & agriculture',
  'auto goods':'Automotive','baby care':'Baby & kids','pet care':'Pet supplies',
  'food':'Food & takeaways','speciality food beverages':'Groceries',
 };
 return aliases[key]??_firstCategory(category,_allShoppingGroups)??'Other products';
}

String localServiceGroup(String type,{String name=''}){
 // Explicit published type takes precedence; generic labels may be refined
 // from the published offer's own name.
 final key=marketWords(type);
 if(!['','other','other service','other services','trades','repairs','general repairs maintenance','construction plumbing electrical'].contains(key)){
  final direct=_firstCategory(type,serviceMarketCategories);
  if(direct!=null)return direct;
 }
 return _firstCategory(name,serviceMarketCategories)??_firstCategory(type,serviceMarketCategories)??'Other services';
}

/// Use registered business types and public directory evidence, never inferred
/// stock, pricing, verification, or trading permissions.
String? localDirectoryMarketGroup({required bool services,required String shopCategory,
 required String businessType,required List<String> types,required String name}){
 final classification=teyzaDiscoveryClassification(shopCategory:shopCategory,businessType:businessType,placeTypes:types,name:name);
 final group=classification.$1,sub=classification.$2;
 final evidence=[businessType,...types,name].join(' ');
 final typedRetail=_firstCategory(types.join(' '),_allShoppingGroups);
 final specialtyRetail=typedRetail!=null&&['Baby & kids','Pet supplies','Health & pharmacy','Garden & agriculture'].contains(typedRetail)&&types.any((t)=>marketWords(t).contains('store')||marketWords(t).contains('shop')||marketWords(t)=='pharmacy'||marketWords(t)=='nursery');
 if(services){
  if(specialtyRetail)return null;
  if(['spaza','retail','wholesale'].contains(group)||(group=='food'&&sub!='catering'))return null;
  final direct=localServiceGroup(businessType.isEmpty?types.join(' '):businessType,name:name);
  if(direct!='Other services')return direct;
  if(group=='manufacturing')return 'Welding & fabrication';
  return switch(sub){
   'trades'=>'General repairs & maintenance','hair'||'beauty_treatments'=>'Beauty & hair',
   'cleaning'=>'Cleaning','tailoring'=>'Tailoring & upholstery','repairs'=>'General repairs & maintenance',
   'electronics_repair'=>'Phone & appliance repairs','vehicle_repair'||'tyres'=>'Mechanics & vehicle repair',
   'car_wash'=>'Car wash & detailing','consulting'=>'Professional & legal','finance'=>'Accounting & finance',
   'technology'=>'IT & digital services','printing'=>'Printing & design','transport'=>'Transport & delivery',
   'photography'||'event_services'=>'Events & photography','catering'=>'Catering','education'=>'Education & training',
   'health'=>'Health & wellness','agriculture'=>'Agricultural services','tourism'=>'Accommodation & tourism',
   _=>'Other services',
  };
 }
 if(specialtyRetail)return typedRetail;
 if(group=='spaza')return 'Groceries';
 if(group=='wholesale')return 'Wholesale';
 if(group=='food')return sub=='catering'?null:sub=='bakery_butchery'?'Groceries':'Food & takeaways';
 if(group=='retail')return sub=='other_goods'?(_firstCategory(evidence,_allShoppingGroups)??'Other products'):localShoppingGroup(sub);
 if(group=='manufacturing')return switch(sub){
  'manufacturing_food'=>'Groceries','manufacturing_clothing'=>'Clothing & fashion',
  'manufacturing_furniture'=>'Homeware & furniture','manufacturing_building_materials'=>'Hardware & building',
  'manufacturing_household'=>'Homeware & furniture',_=>'Other products',
 };
 // Some typed local retailers have not yet been added to the older taxonomy.
 final extra=typedRetail;
 return extra!=null&&['Baby & kids','Pet supplies','Health & pharmacy','Garden & agriculture'].contains(extra)?extra:null;
}
