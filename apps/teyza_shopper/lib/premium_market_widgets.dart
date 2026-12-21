import 'package:flutter/material.dart';
import 'shopper_design.dart';

/// A quiet pressed state shared by discovery cards. Platform reduced-motion
/// preferences disable the transform without disabling feedback or actions.
class PremiumPressable extends StatefulWidget {
  final Widget child;
  final VoidCallback? onTap;
  final double borderRadius;
  final String? semanticsLabel;
  const PremiumPressable({super.key, required this.child, this.onTap,
    this.borderRadius = 18, this.semanticsLabel});

  @override
  State<PremiumPressable> createState() => _PremiumPressableState();
}

class _PremiumPressableState extends State<PremiumPressable> {
  bool _pressed = false;
  @override
  Widget build(BuildContext context) {
    final reducedMotion = MediaQuery.disableAnimationsOf(context);
    return Semantics(label: widget.semanticsLabel,
      child: AnimatedScale(
        scale: _pressed && !reducedMotion ? .98 : 1,
        duration: reducedMotion ? Duration.zero : const Duration(milliseconds: 140),
        curve: Curves.easeOutCubic,
        child: Material(type: MaterialType.transparency,
          child: InkWell(onTap: widget.onTap,
            borderRadius: BorderRadius.circular(widget.borderRadius),
            highlightColor: TeyzaDesign.forest.withValues(alpha: .035),
            splashColor: TeyzaDesign.forest.withValues(alpha: .06),
            onHighlightChanged: (value) {
              if (mounted && _pressed != value) setState(() => _pressed = value);
            },
            child: widget.child))));
  }
}

/// Only render this badge when the underlying business is actually verified.
class PremiumVerifiedBadge extends StatelessWidget {
  final bool compact;
  final String label;
  const PremiumVerifiedBadge({super.key, this.compact = false,
    this.label = 'Teyza Verified'});

  @override
  Widget build(BuildContext context) {
    final mark = Container(width: compact ? 20 : 16, height: compact ? 20 : 16,
      decoration: const BoxDecoration(color: TeyzaDesign.forest,
        shape: BoxShape.circle),
      child: Icon(Icons.check_rounded, size: compact ? 15 : 12,
        color: TeyzaDesign.gold));
    if (compact) return Semantics(label: label, child: ExcludeSemantics(child: mark));
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(color: TeyzaDesign.softMint,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: TeyzaDesign.gold.withValues(alpha: .45))),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        ExcludeSemantics(child: mark), const SizedBox(width: 5),
        Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w700,
            color: TeyzaDesign.forest, height: 1.15))),
      ]));
  }
}

class PremiumSheetHandle extends StatelessWidget {
  const PremiumSheetHandle({super.key});
  @override
  Widget build(BuildContext context) => ExcludeSemantics(child: Padding(
    padding: const EdgeInsets.symmetric(vertical: 10),
    child: Center(child: Container(width: 38, height: 4,
      decoration: BoxDecoration(color: TeyzaDesign.muted.withValues(alpha: .35),
        borderRadius: BorderRadius.circular(4))))));
}

/// Decorative shopping-bag and location artwork for honest, useful empty states.
class PremiumEmptyIllustration extends StatelessWidget {
  final double size;
  const PremiumEmptyIllustration({super.key, this.size = 88});
  @override
  Widget build(BuildContext context) => ExcludeSemantics(child: SizedBox(
    width: size, height: size,
    child: CustomPaint(painter: _EmptyMarketPainter())));
}

class _EmptyMarketPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / 88, size.height / 88);
    canvas.drawCircle(const Offset(44, 44), 39,
      Paint()..color = TeyzaDesign.softMint);
    canvas.drawOval(const Rect.fromLTWH(20, 68, 52, 9),
      Paint()..color = TeyzaDesign.forest.withValues(alpha: .06));
    final bag = RRect.fromRectAndRadius(const Rect.fromLTWH(18, 36, 38, 35),
      const Radius.circular(9));
    canvas.drawRRect(bag, Paint()..color = Colors.white);
    final stroke = Paint()..color = TeyzaDesign.forest
      ..style = PaintingStyle.stroke..strokeWidth = 2.3
      ..strokeCap = StrokeCap.round..strokeJoin = StrokeJoin.round;
    canvas.drawRRect(bag, stroke);
    canvas.drawPath(Path()..moveTo(28, 42)..lineTo(28, 34)
      ..cubicTo(28, 22, 46, 22, 46, 34)..lineTo(46, 42), stroke);
    final pin = Path()..moveTo(64, 57)
      ..cubicTo(61, 53, 49, 42, 49, 32)
      ..cubicTo(49, 13, 79, 13, 79, 32)
      ..cubicTo(79, 42, 67, 53, 64, 57)..close();
    canvas.drawPath(pin, Paint()..color = TeyzaDesign.forest);
    canvas.drawCircle(const Offset(64, 32), 5.5, Paint()..color = TeyzaDesign.gold);
    canvas.drawCircle(const Offset(15, 21), 2.5, Paint()..color = TeyzaDesign.gold);
    canvas.drawCircle(const Offset(77, 66), 3,
      Paint()..color = TeyzaDesign.mint);
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _EmptyMarketPainter oldDelegate) => false;
}
