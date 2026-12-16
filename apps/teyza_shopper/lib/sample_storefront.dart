import 'package:flutter/material.dart';
import 'public_discovery_card.dart';
import 'premium_product_tile.dart';
import 'product_catalogue.dart' show CataloguePhoto;

/// Deliberately separate from the live Shop, Product, payment and basket types.
/// Photographic crops are illustrative assets from the supplied reference mockup.
class SampleStorefront {
 final String name, description, cover;
 final int photoTile;
 final bool services;
 final bool isDemoShowcase=true;
 final List<SampleProduct> products;
 const SampleStorefront(this.name,this.description,this.cover,this.products,{this.photoTile=0,this.services=false});
}
class SampleProduct {
 final String name, asset, detail,category,cataloguePhoto;
 final int cents, photoTile;
 const SampleProduct(this.name,this.asset,this.cents,{this.detail='',this.photoTile=-1,this.category='Laundry',this.cataloguePhoto=''});
 String get price=>'R${(cents/100).toStringAsFixed(2)}';
}
const sampleStorefront=SampleStorefront('Neighbourhood Market',
 'Groceries · Convenience · Everyday essentials','assets/images/sample-photos.webp',[
 SampleProduct('White bread','bread.webp',1599,detail:'700 g',category:'Bakery'),
 SampleProduct('Free-range eggs','eggs.webp',2499,detail:'6 pack',category:'Dairy & Eggs'),
 SampleProduct('Fresh milk','milk.webp',1899,detail:'1 litre',category:'Dairy & Eggs'),
 SampleProduct('Maize meal','maize.webp',4299,detail:'2.5 kg',category:'Pantry'),
 SampleProduct('Cooking oil','oil.webp',3499,detail:'750 ml',category:'Pantry'),
 SampleProduct('Long grain rice','rice.webp',2999,detail:'1 kg',category:'Pantry'),
 SampleProduct('Snack selection','snacks.webp',1299,detail:'Each',category:'Snacks'),
 SampleProduct('Bath soap','soap.webp',1599,detail:'175 g',category:'Personal Care'),
 ]);
const sampleLaundry=SampleStorefront('Fresh & Clean Laundry','Laundry · Cleaning · Garment care',
 'assets/images/sample-photos.webp',[
 SampleProduct('Wash & fold','',3500,detail:'Per kg',photoTile:2),
 SampleProduct('Duvet cleaning','',12000,detail:'From',photoTile:3),
 SampleProduct('Ironing','',1500,detail:'Per item',photoTile:4),
 SampleProduct('Dry cleaning','',9500,detail:'From',photoTile:5),
 SampleProduct('Towel cleaning','',4500,detail:'Per load',photoTile:2),
 SampleProduct('Linen cleaning','',8500,detail:'Per load',photoTile:3),
 ],photoTile:1,services:true);

/// Additional illustrative products use the existing bundled product photo atlas.
final sampleMarketCatalogue=SampleStorefront(sampleStorefront.name,sampleStorefront.description,
 sampleStorefront.cover,[
 ...sampleStorefront.products,
 const SampleProduct('Brown bread','',1699,detail:'700 g',category:'Bakery',cataloguePhoto:'brown-bread'),
 const SampleProduct('Apples','',2499,detail:'1 kg',category:'Fruit & Veg',cataloguePhoto:'apples'),
 const SampleProduct('Tomatoes','',1899,detail:'500 g',category:'Fruit & Veg',cataloguePhoto:'tomatoes'),
 const SampleProduct('Fruit juice','',2499,detail:'1 litre',category:'Drinks',cataloguePhoto:'fruit-juice'),
 const SampleProduct('Bottled water','',999,detail:'500 ml',category:'Drinks',cataloguePhoto:'water'),
 const SampleProduct('Chocolate','',1499,detail:'Each',category:'Snacks',cataloguePhoto:'chocolate'),
 const SampleProduct('Washing powder','',3999,detail:'1 kg',category:'Household',cataloguePhoto:'washing-powder'),
 const SampleProduct('Dishwashing liquid','',2299,detail:'750 ml',category:'Household',cataloguePhoto:'dishwashing'),
 const SampleProduct('Toothpaste','',2199,detail:'100 ml',category:'Personal Care',cataloguePhoto:'toothpaste'),
 ]);
 
/// Six photographic tiles, each cropped from the illustrative storyboard;
/// not a real business photograph or a claim about a real merchant.
class SamplePhoto extends StatelessWidget{
 final int tile;
 const SamplePhoto(this.tile,{super.key});
 @override Widget build(BuildContext context)=>ClipRect(child:FittedBox(fit:BoxFit.cover,
  child:SizedBox(width:96,height:54,child:Stack(clipBehavior:Clip.hardEdge,children:[
   Positioned(left:-(tile%3)*96.0,top:-(tile~/3)*54.0,width:288,height:108,
    child:Image.asset('assets/images/sample-photos.webp',fit:BoxFit.fill,
     errorBuilder:(_,__,___)=>const ColoredBox(color:Color(0xFFEAF4F2)))),
  ]))));
}
class SampleProductImage extends StatelessWidget{
 final SampleProduct product;
 const SampleProductImage(this.product,{super.key});
 @override Widget build(BuildContext context)=>product.photoTile>=0?SamplePhoto(product.photoTile):
  product.cataloguePhoto.isNotEmpty?LayoutBuilder(builder:(context,size)=>CataloguePhoto(photoKey:product.cataloguePhoto,size:size.biggest.shortestSide.isFinite?size.biggest.shortestSide:96)):
  Image.asset('assets/images/essentials/'+product.asset,fit:BoxFit.contain,
   errorBuilder:(_,__,___)=>const Icon(Icons.shopping_bag_outlined,size:30));
}
Future<void> openSampleStorefront(BuildContext context,{required VoidCallback onRegister,bool services=false}) async {
 await Navigator.of(context).push<void>(MaterialPageRoute(builder:(_)=>SampleStorefrontPage(onRegister:onRegister,store:services?sampleLaundry:sampleMarketCatalogue)));
}
/// Normal discovery presentation, but never a real directory record.
class SampleBusinessCard extends StatelessWidget{
 final SampleStorefront store;
 final VoidCallback onRegister;
 final bool businessCard;
 const SampleBusinessCard({super.key,required this.store,required this.onRegister,this.businessCard=false});
 @override Widget build(BuildContext context)=>PublicDiscoveryCard(
   name:store.name,description:store.description,location:'Illustrative catalogue · View only',
   compact:true,businessCard:businessCard,isDemoShowcase:true,verified:false,shopEnabled:false,
   artwork:SamplePhoto(store.photoTile),
   onOpen:()=>openSampleStorefront(context,onRegister:onRegister,services:store.services));
}
class SampleCatalogueGrid extends StatelessWidget {
 final SampleStorefront store;
 final void Function(int)? onPreview;
 final int? limit;
 final String category,query;
 const SampleCatalogueGrid({super.key,required this.store,this.onPreview,this.limit,this.category='All',this.query=''});
 @override Widget build(BuildContext context){
  final indexes=[for(var i=0;i<store.products.length;i++)
    if((category=='All'||store.products[i].category==category)&&
      (store.products[i].name+' '+store.products[i].detail+' '+store.products[i].category).toLowerCase().contains(query.trim().toLowerCase()))i];
  final visible=indexes.take(limit??indexes.length);
  return PremiumProductGrid(children:[
    for(final i in visible)PremiumProductTile(name:store.products[i].name,
      subtitle:store.products[i].detail,price:store.products[i].price,
      priceKey:ValueKey('sample-product-$i'),buyKey:ValueKey('sample-buy-$i'),
      image:SampleProductImage(store.products[i]),example:true,
      onView:onPreview==null?null:()=>onPreview!(i)),
  ]);
 }
}
class SampleStorefrontPage extends StatefulWidget {
 final VoidCallback onRegister;
 final SampleStorefront store;
 const SampleStorefrontPage({super.key,required this.onRegister,this.store=sampleStorefront});
 @override State<SampleStorefrontPage> createState()=>_SampleStorefrontPageState();
}
class _SampleStorefrontPageState extends State<SampleStorefrontPage>{
 SampleStorefront get store=>widget.store;
 static const accent=Color(0xFF0D5456);
 String category='All',query='';
 @override Widget build(BuildContext context)=>Scaffold(
  backgroundColor:const Color(0xFFF6F8F6),
  appBar:AppBar(backgroundColor:accent,foregroundColor:Colors.white,title:Text(store.name,maxLines:1,overflow:TextOverflow.ellipsis)),
  body:SafeArea(bottom:false,child:ListView(padding:const EdgeInsets.fromLTRB(12,8,12,12),children:[
   ClipRRect(borderRadius:BorderRadius.circular(16),child:SizedBox(height:145,child:Stack(fit:StackFit.expand,children:[
    SamplePhoto(store.photoTile),
    const Positioned(right:8,bottom:8,child:DecoratedBox(decoration:BoxDecoration(color:Color(0xFF5F6B69),borderRadius:BorderRadius.all(Radius.circular(12))),
     child:Padding(padding:EdgeInsets.symmetric(horizontal:10,vertical:6),child:Text('Unverified',style:TextStyle(color:Colors.white,fontSize:12,fontWeight:FontWeight.w800))))),
   ]))),
   const SizedBox(height:8),Row(children:[CircleAvatar(radius:24,backgroundColor:accent,child:Icon(store.services?Icons.local_laundry_service:Icons.storefront,color:Colors.white)),
    const SizedBox(width:8),Expanded(child:Text(store.name,style:const TextStyle(fontSize:21,fontWeight:FontWeight.w900)))]),
   Text(store.description,style:const TextStyle(fontSize:12)),
   const SizedBox(height:8),
   Row(children:[
    Expanded(child:OutlinedButton.icon(key:const ValueKey('sample-profile-chat'),onPressed:null,icon:const Icon(Icons.chat_bubble_outline),label:const Text('Chat'))),
    const SizedBox(width:8),Expanded(child:OutlinedButton.icon(key:const ValueKey('sample-profile-call'),onPressed:null,icon:const Icon(Icons.call_outlined),label:const Text('Call'))),
   ]),
   const SizedBox(height:6),
   const Text('Illustrative catalogue. Not a trading business; online orders and bookings are unavailable.',key:ValueKey('demo-read-only-notice'),style:TextStyle(fontSize:12,color:accent,fontWeight:FontWeight.w600)),
   const SizedBox(height:10),
   Text(store.services?'Services':'Products',style:const TextStyle(fontSize:18,fontWeight:FontWeight.w900)),
   const Text('Illustrative prices and images · View only',style:TextStyle(fontSize:11)),
   const SizedBox(height:9),
   TextField(onChanged:(v)=>setState(()=>query=v),decoration:const InputDecoration(prefixIcon:Icon(Icons.search),hintText:'Search catalogue')),
   if(!store.services)...[
    const SizedBox(height:12),
    PremiumProductCategories(categories:['All',...store.products.map((p)=>p.category).toSet()],selected:category,
      onSelect:(v)=>setState(()=>category=v),artwork:(group){for(final p in store.products){if(p.category==group)return SampleProductImage(p);}return null;}),
   ],
   const SizedBox(height:12),
   if(!store.products.any((p)=>(category=='All'||p.category==category)&&(p.name+' '+p.detail+' '+p.category).toLowerCase().contains(query.trim().toLowerCase())))const Text('No matching catalogue examples.'),
   SampleCatalogueGrid(store:store,category:category,query:query),
  ])),
  bottomNavigationBar:SafeArea(child:Material(color:const Color(0xFFEAF4F2),child:Padding(padding:const EdgeInsets.fromLTRB(12,6,12,8),
   child:Column(mainAxisSize:MainAxisSize.min,children:[
     const Text('Online orders unavailable',style:TextStyle(fontSize:11,fontWeight:FontWeight.w700)),
     FilledButton(key:const ValueKey('sample-register'),onPressed:widget.onRegister,style:FilledButton.styleFrom(backgroundColor:accent,minimumSize:const Size.fromHeight(44)),
      child:const Text('Register your own business →',textAlign:TextAlign.center)),
     const Text('Register for R0. After approval, Listing costs R59 a month. Business Plus includes selling for R59 in month one, then R99 a month.',textAlign:TextAlign.center,style:TextStyle(fontSize:10)),
   ])))));
}
