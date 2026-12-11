import 'package:flutter/material.dart';

/// Demonstrations are deliberately not Shop, Product, directory or basket models.
/// No live identifier, coordinate, payment reference, rating or contact is invented.
class SampleStorefront {
  final String name, description, cover;
  final bool isDemoShowcase = true;
  final List<SampleProduct> products;
  const SampleStorefront(this.name,this.description,this.cover,this.products);
}
class SampleProduct {
  final String name, asset;
  final int cents;
  const SampleProduct(this.name,this.asset,this.cents);
  String get price=>'R${(cents/100).toStringAsFixed(2)}';
}
const sampleStorefront=SampleStorefront('Neighbourhood Market · Sample',
  'A fictional local grocery store showcasing a Teyza merchant profile.',
  'assets/images/grocery-basket.png',[
    SampleProduct('Fresh white bread · 700 g','bread.webp',1599),
    SampleProduct('Free-range eggs · 6','eggs.webp',2499),
    SampleProduct('Fresh milk · 1 L','milk.webp',1899),
    SampleProduct('Maize meal · 2.5 kg','maize.webp',4299),
    SampleProduct('Cooking oil · 750 ml','oil.webp',3499),
    SampleProduct('Long grain rice · 1 kg','rice.webp',2999),
    SampleProduct('Snack selection','snacks.webp',1299),
    SampleProduct('Bath soap · 175 g','soap.webp',1599),
  ]);
Future<void> openSampleStorefront(BuildContext context,{required VoidCallback onRegister}) async {
 await Navigator.of(context).push<void>(MaterialPageRoute(builder:(_)=>SampleStorefrontPage(onRegister:onRegister)));
}
class SampleStorefrontPage extends StatelessWidget {
 final VoidCallback onRegister;
 const SampleStorefrontPage({super.key,required this.onRegister});
 static const accent=Color(0xFF0D5456);
 void showPrompt(BuildContext context) {
  showDialog<void>(context:context,builder:(ctx)=>AlertDialog(
    title:const Text('Make this your storefront'),
    content:const Text('This is a sample storefront showing what Teyza merchants can do. Want your shop to look like this?'),
    actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Keep exploring')),
     FilledButton(onPressed:(){Navigator.pop(ctx);onRegister();},child:const Text('Register / claim'))]));
 }
 @override Widget build(BuildContext context)=>Scaffold(
   appBar:AppBar(title:const Text('Sample Storefront')),
   body:SafeArea(child:ListView(padding:const EdgeInsets.fromLTRB(16,12,16,24),children:[
    ClipRRect(borderRadius:BorderRadius.circular(24),child:AspectRatio(aspectRatio:2,child:Stack(fit:StackFit.expand,children:[
      Image.asset(sampleStorefront.cover,fit:BoxFit.cover,errorBuilder:(_,__,___)=>const ColoredBox(color:Color(0xFFEAF4F2))),
      const Align(alignment:Alignment.topLeft,child:Padding(padding:EdgeInsets.all(12),child:Chip(label:Text('Sample Storefront')))),
    ]))),
    const SizedBox(height:12),
    const Row(children:[CircleAvatar(radius:28,backgroundColor:Color(0xFFEAF4F2),child:Icon(Icons.storefront,color:accent,size:32)),SizedBox(width:12),
      Expanded(child:Text('Neighbourhood Market',style:TextStyle(fontSize:22,fontWeight:FontWeight.w900)))]),
    Text(sampleStorefront.description),
    const SizedBox(height:12),
    const Wrap(spacing:7,runSpacing:5,children:[
      Chip(avatar:Icon(Icons.schedule,size:18),label:Text('Example hours · 07:00–19:00')),
      Chip(avatar:Icon(Icons.payments_outlined,size:18),label:Text('Cash · example')),
      Chip(avatar:Icon(Icons.credit_card,size:18),label:Text('Card · example')),
      Chip(avatar:Icon(Icons.storefront_outlined,size:18),label:Text('Collection · example')),
    ]),
    const SizedBox(height:12),
    const Text('Example products',style:TextStyle(fontSize:19,fontWeight:FontWeight.w800)),
    const Text('Illustrative prices and images. Not available for purchase.'),
    const SizedBox(height:10),
    LayoutBuilder(builder:(context,size){
     final cols=size.maxWidth>=500?3:2;
     return GridView.builder(shrinkWrap:true,physics:const NeverScrollableScrollPhysics(),itemCount:sampleStorefront.products.length,
       gridDelegate:SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount:cols,crossAxisSpacing:10,mainAxisSpacing:10,
         mainAxisExtent:250+((MediaQuery.textScalerOf(context).scale(14)-14).clamp(0,30)*4).toDouble()),
       itemBuilder:(context,i){final p=sampleStorefront.products[i];
        return Card(elevation:0,clipBehavior:Clip.antiAlias,child:Padding(padding:const EdgeInsets.all(10),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          Expanded(child:Image.asset('assets/images/essentials/'+p.asset,fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Icon(Icons.shopping_bag_outlined,size:42))),
          Text(p.name,maxLines:2,overflow:TextOverflow.ellipsis,style:const TextStyle(fontWeight:FontWeight.w700)),
          Text(p.price,style:const TextStyle(color:accent,fontSize:17,fontWeight:FontWeight.w800)),
          OutlinedButton(key:ValueKey('sample-product-$i'),onPressed:()=>showPrompt(context),child:const Text('Order preview')),
        ])));});
    }),
    const SizedBox(height:16),
    OutlinedButton(key:const ValueKey('sample-checkout'),onPressed:()=>showPrompt(context),child:const Text('Preview checkout')),
    FilledButton(key:const ValueKey('sample-register'),onPressed:onRegister,style:FilledButton.styleFrom(backgroundColor:accent),child:const Text('Register or claim your business')),
    const Text('12 months free listing, subject to eligibility, approval and voucher redemption. Selling and advertising are separate paid services.',textAlign:TextAlign.center),
   ])));
}
