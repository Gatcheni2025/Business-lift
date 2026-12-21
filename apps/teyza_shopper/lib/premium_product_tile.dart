import 'package:flutter/material.dart';
import 'shopper_design.dart';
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
  return Image.network(picture,fit:BoxFit.cover,width:double.infinity,height:double.infinity,errorBuilder:(_,__,___)=>fallback);
 }
}

/// Shared presentation only: preview tiles never carry a merchant, basket or order id.
class PremiumProductTile extends StatelessWidget{
 final String name,subtitle,price;
 final Widget image;
 final bool example;
 final Key? priceKey,buyKey;
 final VoidCallback? onBuy,onView;
 const PremiumProductTile({super.key,required this.name,required this.subtitle,
  required this.price,required this.image,this.example=false,this.priceKey,this.buyKey,
  this.onBuy,this.onView});
 @override Widget build(BuildContext context){
  const accent=Color(0xFF0A4D3C);
  return Card(margin:EdgeInsets.zero,elevation:2,shadowColor:const Color(0x180A4D3C),color:Colors.white,
   shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20),
    side:const BorderSide(color:Color(0xFFE1EAE5))),
   clipBehavior:Clip.antiAlias,child:InkWell(onTap:example?onView:onBuy,
    child:Padding(padding:const EdgeInsets.all(7),child:Column(
     crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Expanded(child:Stack(fit:StackFit.expand,children:[
       ClipRRect(borderRadius:BorderRadius.circular(12),child:ColoredBox(
        color:const Color(0xFFF0F5F0),child:Center(child:image))),
       Positioned(top:5,right:5,child:Material(color:Colors.white,shape:const CircleBorder(),
        elevation:1,child:IconButton(key:buyKey,tooltip:example?'Example only — purchase unavailable':'Add '+name+' to basket',
         onPressed:example?null:onBuy,icon:const Icon(Icons.shopping_cart_outlined,size:19),
         color:accent,disabledColor:const Color(0xFF9CAAA5)))),
      ])),
      const SizedBox(height:6),
      Text(name,maxLines:2,overflow:TextOverflow.ellipsis,
       style:const TextStyle(fontSize:14,fontWeight:FontWeight.w800)),
      Text(subtitle,maxLines:1,overflow:TextOverflow.ellipsis,
       style:const TextStyle(fontSize:11,color:TeyzaDesign.muted)),
      const SizedBox(height:5),
      Wrap(spacing:5,runSpacing:3,crossAxisAlignment:WrapCrossAlignment.center,children:[
       DecoratedBox(decoration:BoxDecoration(color:const Color(0xFFEAF4EE),borderRadius:BorderRadius.circular(14)),
        child:Padding(padding:const EdgeInsets.symmetric(horizontal:8,vertical:4),
         child:Text(price,key:priceKey,style:const TextStyle(color:accent,fontSize:15,fontWeight:FontWeight.w800)))),
       if(example)const Text('Example · View only',maxLines:1,overflow:TextOverflow.ellipsis,
        style:TextStyle(fontSize:10,color:TeyzaDesign.muted,fontWeight:FontWeight.w700)),
      ]),
     ]))));
 }
}

/// Two generous image cards on phones; one column for very narrow/large text layouts.
class PremiumProductGrid extends StatelessWidget{
 final List<Widget> children;
 const PremiumProductGrid({super.key,required this.children});
 @override Widget build(BuildContext context)=>LayoutBuilder(builder:(context,c){
   final scale=MediaQuery.textScalerOf(context).scale(14)/14;
   final columns=c.maxWidth>=650&&scale<=1.3?3:c.maxWidth>=290&&scale<=1.6?2:1;
   return GridView.builder(shrinkWrap:true,physics:const NeverScrollableScrollPhysics(),
    gridDelegate:SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount:columns,
     mainAxisSpacing:10,crossAxisSpacing:10,mainAxisExtent:224.0+(scale>1?(scale-1)*130:0)),
    itemCount:children.length,itemBuilder:(_,i)=>children[i]);
 });
}

/// Compact image-led horizontal category strip; no fictitious inventory counts.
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
   for(final group in categories)Padding(padding:const EdgeInsets.only(right:10),
    child:Semantics(button:true,selected:group==selected,child:InkWell(
     key:ValueKey(keyPrefix+group),borderRadius:BorderRadius.circular(14),
     onTap:()=>onSelect(group),child:SizedBox(width:78,child:Column(children:[
      Container(width:58,height:58,padding:const EdgeInsets.all(3),
       decoration:BoxDecoration(shape:BoxShape.circle,color:const Color(0xFFEAF4F2),
        border:Border.all(color:group==selected?TeyzaDesign.forest:const Color(0xFFDCE8E0),width:group==selected?2:1)),
       child:ClipOval(child:artwork(group)??const Icon(Icons.grid_view_rounded,color:TeyzaDesign.forest))),
      const SizedBox(height:5),
      Text(group,textAlign:TextAlign.center,maxLines:2,overflow:TextOverflow.ellipsis,
       style:TextStyle(fontSize:11,color:group==selected?TeyzaDesign.forest:TeyzaDesign.muted,
        fontWeight:group==selected?FontWeight.w900:FontWeight.w600)),
     ]))))),
  ]));
}
