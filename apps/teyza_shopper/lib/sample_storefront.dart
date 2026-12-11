import 'package:flutter/material.dart';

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
 final String name, asset, detail;
 final int cents, photoTile;
 const SampleProduct(this.name,this.asset,this.cents,{this.detail='',this.photoTile=-1});
 String get price=>'R${(cents/100).toStringAsFixed(2)}';
}
const sampleStorefront=SampleStorefront('Neighbourhood Market',
 'Groceries · Convenience · Everyday essentials','assets/images/sample-photos.webp',[
 SampleProduct('White bread','bread.webp',1599,detail:'700 g'),
 SampleProduct('Free-range eggs','eggs.webp',2499,detail:'6 pack'),
 SampleProduct('Fresh milk','milk.webp',1899,detail:'1 litre'),
 SampleProduct('Maize meal','maize.webp',4299,detail:'2.5 kg'),
 SampleProduct('Cooking oil','oil.webp',3499,detail:'750 ml'),
 SampleProduct('Long grain rice','rice.webp',2999,detail:'1 kg'),
 SampleProduct('Snack selection','snacks.webp',1299,detail:'Each'),
 SampleProduct('Bath soap','soap.webp',1599,detail:'175 g'),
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
  Image.asset('assets/images/essentials/'+product.asset,fit:BoxFit.contain,
   errorBuilder:(_,__,___)=>const Icon(Icons.shopping_bag_outlined,size:30));
}
Future<void> openSampleStorefront(BuildContext context,{required VoidCallback onRegister,bool services=false}) async {
 await Navigator.of(context).push<void>(MaterialPageRoute(builder:(_)=>SampleStorefrontPage(onRegister:onRegister,store:services?sampleLaundry:sampleStorefront)));
}
class SampleShowcaseLink extends StatelessWidget{
 final VoidCallback onRegister;
 final bool services;
 const SampleShowcaseLink({super.key,required this.onRegister,this.services=false});
 @override Widget build(BuildContext context)=>Material(color:const Color(0xFFFFF3D8),borderRadius:BorderRadius.circular(13),
  child:InkWell(key:const ValueKey('home-sample-storefront'),borderRadius:BorderRadius.circular(13),
    onTap:()=>openSampleStorefront(context,onRegister:onRegister,services:services),
    child:Padding(padding:const EdgeInsets.all(7),child:Row(children:[
      ClipRRect(borderRadius:BorderRadius.circular(8),child:SizedBox(width:58,height:40,child:SamplePhoto(services?1:0))),
      const SizedBox(width:9),const Expanded(child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.start,children:[
        Text('See a sample storefront',style:TextStyle(fontWeight:FontWeight.w800,fontSize:14)),
        Text('Explore example products & services',maxLines:2,style:TextStyle(fontSize:11)),
      ])),const Icon(Icons.chevron_right,color:Color(0xFF0D5456)),
    ]))));
}
class SampleCatalogueGrid extends StatelessWidget {
 final SampleStorefront store;
 final void Function(int) onPreview;
 final int? limit;
 const SampleCatalogueGrid({super.key,required this.store,required this.onPreview,this.limit});
 @override Widget build(BuildContext context)=>LayoutBuilder(builder:(context,size){
  final textScale=MediaQuery.textScalerOf(context).scale(14)/14;
  final cols=size.maxWidth>=520?4:size.maxWidth>=330&&textScale<=1.25?3:2;
  final count=limit==null?store.products.length:store.products.length.clamp(0,limit!).toInt();
  final extent=150.0+(textScale>1?(textScale-1)*88:0);
  return GridView.builder(shrinkWrap:true,physics:const NeverScrollableScrollPhysics(),itemCount:count,
    gridDelegate:SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount:cols,crossAxisSpacing:7,mainAxisSpacing:7,mainAxisExtent:extent),
    itemBuilder:(context,i){final p=store.products[i];return Material(color:Colors.white,
      shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(12),side:const BorderSide(color:Color(0xFFE4E9E5))),
      clipBehavior:Clip.antiAlias,child:InkWell(onTap:()=>onPreview(i),child:Padding(padding:const EdgeInsets.all(7),child:Column(
        crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Expanded(child:ClipRRect(borderRadius:BorderRadius.circular(7),child:SampleProductImage(p))),
        const SizedBox(height:4),Text(p.name,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:12,fontWeight:FontWeight.w800)),
        if(p.detail.isNotEmpty)Text(p.detail,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:10)),
        Row(children:[Expanded(child:Text(p.price,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(color:Color(0xFF0D5456),fontSize:13,fontWeight:FontWeight.w900))),
         IconButton(key:ValueKey('sample-product-$i'),tooltip:'Preview '+p.name,padding:EdgeInsets.zero,visualDensity:VisualDensity.compact,
           constraints:const BoxConstraints(minWidth:32,minHeight:40),onPressed:()=>onPreview(i),
           icon:const Icon(Icons.add_circle,color:Color(0xFF0D5456),size:24))]),
      ]))));});
 });
}
class SampleStorefrontPage extends StatelessWidget {
 final VoidCallback onRegister;
 final SampleStorefront store;
 const SampleStorefrontPage({super.key,required this.onRegister,this.store=sampleStorefront});
 static const accent=Color(0xFF0D5456);
 void showPrompt(BuildContext context){
  showDialog<void>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Make this your storefront'),
   content:const Text('This is a sample storefront showing what Teyza merchants can do. Want your shop to look like this?'),
   actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Keep exploring')),
    FilledButton(onPressed:(){Navigator.pop(ctx);onRegister();},child:const Text('Register / claim'))]));
 }
 @override Widget build(BuildContext context)=>Scaffold(
  backgroundColor:const Color(0xFFF6F8F6),
  appBar:AppBar(backgroundColor:accent,foregroundColor:Colors.white,title:const Text('Sample Storefront')),
  body:SafeArea(bottom:false,child:ListView(padding:const EdgeInsets.fromLTRB(12,8,12,12),children:[
   ClipRRect(borderRadius:BorderRadius.circular(16),child:SizedBox(height:145,child:Stack(fit:StackFit.expand,children:[
    SamplePhoto(store.photoTile),
    const Positioned(right:8,bottom:8,child:DecoratedBox(decoration:BoxDecoration(color:Color(0xFF7642A5),borderRadius:BorderRadius.all(Radius.circular(12))),
     child:Padding(padding:EdgeInsets.symmetric(horizontal:10,vertical:6),child:Text('Sample Storefront',style:TextStyle(color:Colors.white,fontSize:12,fontWeight:FontWeight.w800))))),
   ]))),
   const SizedBox(height:8),Row(children:[CircleAvatar(radius:24,backgroundColor:accent,child:Icon(store.services?Icons.local_laundry_service:Icons.storefront,color:Colors.white)),
    const SizedBox(width:8),Expanded(child:Text(store.name,style:const TextStyle(fontSize:21,fontWeight:FontWeight.w900)))]),
   Text(store.description,style:const TextStyle(fontSize:12)),
   const SizedBox(height:5),const Text('Example hours 07:00–19:00 · Cash / Card (examples)',style:TextStyle(fontSize:11,color:accent,fontWeight:FontWeight.w700)),
   const SizedBox(height:8),
   Row(children:[Expanded(child:FilledButton.icon(onPressed:()=>showPrompt(context),icon:Icon(store.services?Icons.calendar_month:Icons.shopping_cart_outlined,size:17),
    label:Text(store.services?'Book preview':'Shop preview'),style:FilledButton.styleFrom(backgroundColor:accent))),
    const SizedBox(width:6),OutlinedButton(onPressed:()=>openSampleStorefront(context,onRegister:onRegister,services:!store.services),child:Text(store.services?'Grocery example':'Laundry example'))]),
   const SizedBox(height:5),Text(store.services?'Example services':'Example products',style:const TextStyle(fontSize:18,fontWeight:FontWeight.w900)),
   const Text('Illustrative prices and images. Not for purchase.',style:TextStyle(fontSize:11)),const SizedBox(height:5),
   SampleCatalogueGrid(store:store,onPreview:(_)=>showPrompt(context)),
   OutlinedButton(key:const ValueKey('sample-checkout'),onPressed:()=>showPrompt(context),child:const Text('Preview checkout')),
  ])),
  bottomNavigationBar:SafeArea(child:Material(color:const Color(0xFFEAF4F2),child:Padding(padding:const EdgeInsets.fromLTRB(12,6,12,8),
   child:Column(mainAxisSize:MainAxisSize.min,children:[
     const Text('Sample only · No real orders or charges',style:TextStyle(fontSize:11,fontWeight:FontWeight.w700)),
     FilledButton(key:const ValueKey('sample-register'),onPressed:onRegister,style:FilledButton.styleFrom(backgroundColor:accent,minimumSize:const Size.fromHeight(44)),
      child:const Text('Want your shop to look like this? →',textAlign:TextAlign.center)),
     const Text('12 months free listing subject to eligibility, approval and voucher redemption. Selling is separate.',textAlign:TextAlign.center,style:TextStyle(fontSize:10)),
   ]))))));
}
