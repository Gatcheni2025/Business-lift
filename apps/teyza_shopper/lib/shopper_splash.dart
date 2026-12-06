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

/// A quiet first frame, never a gate on authentication, photos or location.
/// The home shell replaces this after its first frame; data loads in the feed.
class ShopperLaunchScreen extends StatelessWidget {
  final String message;
  const ShopperLaunchScreen(
      {super.key, this.message = 'Opening your neighbourhood…'});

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
              label: 'Teyza. $message',
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                const TeyzaWordmark(width: 240, darkSurface: true),
                const SizedBox(height: 22),
                const Text('Good things, close to home.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Colors.white, fontSize: 21,
                      fontWeight: FontWeight.w800)),
                const SizedBox(height: 10),
                const Text('Shop · Discover · Order · Grow',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: TeyzaDesign.mint, fontSize: 14,
                      fontWeight: FontWeight.w700)),
                const SizedBox(height: 44),
                TeyzaPreloader(message: message, darkSurface: true, showLogo: false),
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
