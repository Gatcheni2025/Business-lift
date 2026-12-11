import 'dart:async';
import 'package:flutter/material.dart';
import 'shopper_design.dart';

/// Branded loading state. Animation is a short decorative sweep, never a
/// fabricated progress percentage, and never delays the first usable frame.
class TeyzaPreloader extends StatelessWidget {
  final String message;
  final bool darkSurface, showLogo, compact;
  const TeyzaPreloader({super.key, required this.message, this.darkSurface = false,
    this.showLogo = true, this.compact = false});

  @override
  Widget build(BuildContext context) {
    final reduced = MediaQuery.disableAnimationsOf(context);
    final track = darkSurface ? const Color(0x3379D91B) : const Color(0xFFE1ECE6);
    final ink = darkSurface ? Colors.white : TeyzaDesign.forest;
    Widget bar(double position) => Container(width: compact ? 78 : 144, height: 5,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: track, borderRadius: BorderRadius.circular(8)),
      child: Align(alignment: Alignment(position, 0),
        child: Container(width: compact ? 32 : 58, height: 5,
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(8),
            gradient: const LinearGradient(colors: [TeyzaDesign.teal,
              TeyzaDesign.lime, TeyzaDesign.gold])))));
    return Semantics(liveRegion: true, label: message, child: Padding(
      padding: EdgeInsets.symmetric(vertical: compact ? 8 : 16, horizontal: 12),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        if (showLogo) TeyzaWordmark(width: compact ? 86 : 132, darkSurface: darkSurface),
        if (showLogo) const SizedBox(height: 12),
        if (reduced) bar(0) else TweenAnimationBuilder<double>(
          tween: Tween<double>(begin: -1, end: 1), duration: const Duration(milliseconds: 850),
          curve: Curves.easeInOut, builder: (_, value, __) => bar(value)),
        const SizedBox(height: 8),
        Text(message, textAlign: TextAlign.center,
          style: TextStyle(color: ink, fontSize: compact ? 11 : 13)),
      ])));
  }
}

/// Branded opening screen. The account-enabled shopper entrypoint can opt
/// into a short sliding benefits introduction; legacy loading stays static.
class ShopperLaunchScreen extends StatefulWidget {
  final String message;
  final bool showBenefits;
  const ShopperLaunchScreen({super.key,
    this.message = 'Opening your neighbourhood…',this.showBenefits=false});
  @override
  State<ShopperLaunchScreen> createState()=>_ShopperLaunchScreenState();
}
class _ShopperLaunchScreenState extends State<ShopperLaunchScreen>{
  static const _benefits=<({IconData icon,String title,String description})>[
    (icon:Icons.location_on_outlined,title:'Discover local businesses',
     description:'Find shops and services close to where you are.'),
    (icon:Icons.shopping_bag_outlined,title:'Shop close to home',
     description:'Browse products and order from participating local shops.'),
    (icon:Icons.storefront_outlined,title:'Connect with local businesses',
     description:'Explore services, find directions and support your neighbourhood.'),
  ];
  Timer? _slides;
  int _index=0;
  @override
  void didChangeDependencies(){
    super.didChangeDependencies();
    if(!widget.showBenefits||MediaQuery.disableAnimationsOf(context)){
      _slides?.cancel();_slides=null;
      return;
    }
    if(_slides==null&&_index<_benefits.length-1){
      _slides=Timer.periodic(const Duration(milliseconds:1000),(timer){
        if(!mounted){timer.cancel();return;}
        setState(()=>_index++);
        if(_index>=_benefits.length-1){timer.cancel();_slides=null;}
      });
    }
  }
  @override
  void dispose(){_slides?.cancel();super.dispose();}
  Widget _benefit(BuildContext context){
    final item=_benefits[_index];
    final reduced=MediaQuery.disableAnimationsOf(context);
    return Column(mainAxisSize:MainAxisSize.min,children:[
      AnimatedSwitcher(key:const ValueKey('shopper-benefit-slides'),
        duration:reduced?Duration.zero:const Duration(milliseconds:280),
        transitionBuilder:(child,animation)=>FadeTransition(opacity:animation,
          child:SlideTransition(position:Tween<Offset>(begin:const Offset(.28,0),end:Offset.zero)
            .animate(CurvedAnimation(parent:animation,curve:Curves.easeOut)),child:child)),
        child:Column(key:ValueKey('shopper-benefit-$_index'),mainAxisSize:MainAxisSize.min,children:[
          Container(width:76,height:76,decoration:BoxDecoration(
            color:Colors.white.withValues(alpha:.12),borderRadius:BorderRadius.circular(24)),
            child:Icon(item.icon,size:42,color:TeyzaDesign.mint)),
          const SizedBox(height:20),
          Text(item.title,textAlign:TextAlign.center,
            style:const TextStyle(color:Colors.white,fontSize:24,fontWeight:FontWeight.w800)),
          const SizedBox(height:9),
          Text(item.description,textAlign:TextAlign.center,
            style:const TextStyle(color:TeyzaDesign.mint,fontSize:15,height:1.35)),
        ])),
      const SizedBox(height:18),
      Row(mainAxisAlignment:MainAxisAlignment.center,children:[
        for(var i=0;i<_benefits.length;i++)AnimatedContainer(
          duration:reduced?Duration.zero:const Duration(milliseconds:220),
          margin:const EdgeInsets.symmetric(horizontal:3),height:6,
          width:i==_index?22:6,
          decoration:BoxDecoration(color:i==_index?TeyzaDesign.gold:Colors.white38,
            borderRadius:BorderRadius.circular(9))),
      ]),
    ]);
  }
  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: TeyzaDesign.deepTeal,
        body: TeyzaBrandPanel(radius: 0, padding: EdgeInsets.zero,
          child: SafeArea(
            child: Center(
                child: SingleChildScrollView(
          padding: const EdgeInsets.all(32),
          child: Semantics(
              liveRegion: true,
              label: 'Teyza. ${widget.message}',
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                const TeyzaWordmark(width: 240, darkSurface: true),
                const SizedBox(height: 22),
                if(widget.showBenefits)_benefit(context)else ...[
                  const Text('Good things, close to home.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Colors.white, fontSize: 21,
                      fontWeight: FontWeight.w800)),
                  const SizedBox(height: 10),
                  const Text('Shop · Discover · Order · Grow',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: TeyzaDesign.mint, fontSize: 14,
                      fontWeight: FontWeight.w700)),
                ],
                const SizedBox(height: 36),
                TeyzaPreloader(message: widget.message, darkSurface: true, showLogo: false),
              ])),
        )))),
      );
}

/// Non-animated loading content. Navigation and location stay usable while
/// remote data loads, including for people who request reduced motion.
class ShopperShelfLoading extends StatelessWidget {
  final String label;
  const ShopperShelfLoading({super.key, required this.label});
  @override
  Widget build(BuildContext context) => Semantics(
        liveRegion: true,
        label: label,
        child: Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
                color: Colors.white,
                border: Border.all(color: TeyzaDesign.border),
                borderRadius: BorderRadius.circular(20)),
            child: Row(children: [
              Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                      color: TeyzaDesign.softMint,
                      borderRadius: BorderRadius.circular(14)),
                  child: const Icon(Icons.storefront_outlined,
                      color: TeyzaDesign.muted)),
              const SizedBox(width: 14),
              Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                    Text(label,
                        style: const TextStyle(
                            color: TeyzaDesign.muted, fontSize: 13)),
                    const SizedBox(height: 10),
                    Container(
                        height: 5,
                        decoration: BoxDecoration(
                            color: TeyzaDesign.softMint,
                            borderRadius: BorderRadius.circular(5))),
                  ])),
            ])),
      );
}
