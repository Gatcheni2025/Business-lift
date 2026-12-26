import 'package:flutter/material.dart';
import 'shopper_design.dart';
import 'product_image_viewer.dart';
import 'premium_market_widgets.dart';
import 'product_catalogue.dart' show CataloguePhoto,cataloguePhotoKey;

/// Uses only merchant-published first-party imagery or the bundled
/// illustrative catalogue atlas. Never supplies invented merchant photos.
class PremiumPublishedProductImage extends StatelessWidget{
 final String picture;
 const PremiumPublishedProductImage(this.picture,{super.key});
 @override Widget build(BuildContext context){
  final key=cataloguePhotoKey(picture);
  if(key!=null)return LayoutBuilder(builder:(context,size)=>CataloguePhoto(photoKey:key,
   size:size.biggest.shortestSide.isFinite?size.biggest.shortestSide:96));
  final uri=Uri.tryParse(picture);
  const fallback=Icon(Icons.shopping_bag_outlined,color:TeyzaDesign.forest,size:38);
  if(uri==null||uri.scheme!='https'||uri.host!='teyza.co.za'||uri.userInfo.isNotEmpty||uri.port!=443)return fallback;
  return ProductImageFrame(image:NetworkImage(picture),padding:const EdgeInsets.all(3),fitProduct:true);
 }
}

/// Shared presentation only. Fulfilment text must come from the current offer.
class PremiumProductTile extends StatelessWidget{
 final String name,subtitle,price,fulfilmentLabel;
 final Widget image;
 final bool example,verifiedSeller;
 final Key? priceKey,buyKey;
 final VoidCallback? onBuy,onView;
 const PremiumProductTile({super.key,required this.name,required this.subtitle,
  required this.price,required this.image,this.fulfilmentLabel='',this.example=false,this.verifiedSeller=false,
  this.priceKey,this.buyKey,this.onBuy,this.onView});
 @override Widget build(BuildContext context){
  return PremiumPressable(onTap:example?onView:null,
   child:Container(decoration:BoxDecoration(color:Colors.white,
    borderRadius:BorderRadius.circular(18),border:Border.all(color:TeyzaDesign.border),
    boxShadow:const [
     BoxShadow(color:Color(0x070A4D3C),blurRadius:3,offset:Offset(0,1)),
     BoxShadow(color:Color(0x0A0A4D3C),blurRadius:14,offset:Offset(0,5)),
    ]),child:Padding(padding:const EdgeInsets.all(10),child:Column(
     crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Expanded(child:Stack(fit:StackFit.expand,children:[
       ClipRRect(borderRadius:BorderRadius.circular(12),child:ColoredBox(
        color:Colors.white,child:Center(child:AspectRatio(aspectRatio:1,child:image)))),
       if(verifiedSeller&&!example)const Positioned(top:6,left:6,child:Tooltip(
        message:'Teyza Verified seller',child:PremiumVerifiedBadge(compact:true,label:'Teyza Verified seller'))),
       Positioned(top:4,right:4,child:Material(color:Colors.white,shape:const CircleBorder(),
        elevation:1,child:IconButton(key:buyKey,tooltip:example?'Example only — purchase unavailable':'Add '+name+' to basket',
         onPressed:example?null:onBuy,icon:const Icon(Icons.add_shopping_cart_outlined,size:20),
         color:TeyzaDesign.forest,disabledColor:const Color(0xFF9CAAA5)))),
      ])),
      const SizedBox(height:10),
      Text(name,maxLines:2,overflow:TextOverflow.ellipsis,
       style:const TextStyle(color:TeyzaDesign.ink,fontSize:15,fontWeight:FontWeight.w700,height:1.18)),
      const SizedBox(height:3),
      Text(subtitle,maxLines:1,overflow:TextOverflow.ellipsis,
       style:const TextStyle(fontSize:11,color:TeyzaDesign.muted)),
      const SizedBox(height:6),
      Text(price,key:priceKey,maxLines:1,overflow:TextOverflow.ellipsis,
       style:const TextStyle(color:TeyzaDesign.forest,fontSize:20,fontWeight:FontWeight.w800,height:1.1)),
      if(fulfilmentLabel.isNotEmpty&&!example)...[
       const SizedBox(height:6),
       Row(children:[
        const Icon(Icons.location_on_outlined,size:13,color:TeyzaDesign.forest),
        const SizedBox(width:3),
        Expanded(child:Text(fulfilmentLabel,maxLines:1,overflow:TextOverflow.ellipsis,
         style:const TextStyle(fontSize:10,color:TeyzaDesign.muted,fontWeight:FontWeight.w600))),
       ]),
      ],
      if(example)...[
       const SizedBox(height:4),
       const Text('Example · View only',maxLines:1,overflow:TextOverflow.ellipsis,
        style:TextStyle(fontSize:10,color:TeyzaDesign.muted,fontWeight:FontWeight.w700)),
      ],
     ]))));
 }
}

/// Two generous image cards on phones, one column when larger text needs it.
class PremiumProductGrid extends StatelessWidget{
 final List<Widget> children;
 const PremiumProductGrid({super.key,required this.children});
 @override Widget build(BuildContext context)=>LayoutBuilder(builder:(context,c){
   final scale=MediaQuery.textScalerOf(context).scale(14)/14;
   final columns=c.maxWidth>=650&&scale<=1.3?3:c.maxWidth>=290&&scale<=1.6?2:1;
   return GridView.builder(shrinkWrap:true,physics:const NeverScrollableScrollPhysics(),
    gridDelegate:SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount:columns,
     mainAxisSpacing:14,crossAxisSpacing:12,mainAxisExtent:252.0+(scale>1?(scale-1)*150:0)),
    itemCount:children.length,itemBuilder:(_,i)=>children[i]);
 });
}

/// Compact image-led horizontal category strip, with no inventory claims.
class PremiumProductCategories extends StatelessWidget{
 final List<String> categories;
 final String selected;
 final String keyPrefix;
 final ValueChanged<String> onSelect;
 final Widget? Function(String) artwork;
 const PremiumProductCategories({super.key,required this.categories,required this.selected,
  required this.onSelect,required this.artwork,this.keyPrefix='catalogue-category-'});
 @override Widget build(BuildContext context)=>SingleChildScrollView(
  scrollDirection:Axis.horizontal,child:Row(crossAxisAlignment:CrossAxisAlignment.start,children:[
   for(final group in categories)Padding(padding:const EdgeInsets.only(right:12),
    child:Semantics(selected:group==selected,child:PremiumPressable(
     key:ValueKey(keyPrefix+group),onTap:()=>onSelect(group),
     child:SizedBox(width:82,child:Column(children:[
      Container(width:60,height:60,padding:const EdgeInsets.all(3),
       decoration:BoxDecoration(borderRadius:BorderRadius.circular(20),
        color:group==selected?TeyzaDesign.softMint:Colors.white,
        border:Border.all(color:group==selected?TeyzaDesign.forest:TeyzaDesign.border,width:group==selected?1.5:1)),
       child:ClipRRect(borderRadius:BorderRadius.circular(16),
        child:artwork(group)??const Icon(Icons.grid_view_rounded,color:TeyzaDesign.forest))),
      const SizedBox(height:7),
      Text(group,textAlign:TextAlign.center,maxLines:2,overflow:TextOverflow.ellipsis,
       style:TextStyle(fontSize:11,color:group==selected?TeyzaDesign.forest:TeyzaDesign.muted,
        fontWeight:group==selected?FontWeight.w700:FontWeight.w500)),
     ]))))),
  ]));
}
