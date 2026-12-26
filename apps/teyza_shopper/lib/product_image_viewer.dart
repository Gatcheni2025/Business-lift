import 'package:flutter/material.dart';
import 'shopper_design.dart';
import 'product_photo_fit.dart';

/// Shows all of the original image without stretching, cropping or requesting
/// a resized supplier URL. Presentation only; callers keep existing URL policy.
class ProductImageFrame extends StatelessWidget {
  final ImageProvider<Object> image;
  final String? label;
  final EdgeInsets padding;
  final Color background;
  final bool fitProduct;
  const ProductImageFrame({super.key, required this.image, this.label,
    this.padding = const EdgeInsets.all(4), this.background = Colors.white, this.fitProduct = false});

  @override
  Widget build(BuildContext context) => ColoredBox(
    color: background,
    child: Padding(
      padding: padding,
      child: fitProduct ? FittedProductPhoto(image: image, label: label) : Image(
        image: image,
        semanticLabel: label,
        width: double.infinity,
        height: double.infinity,
        fit: BoxFit.contain,
        alignment: Alignment.center,
        filterQuality: FilterQuality.medium,
        frameBuilder: (context, child, frame, loadedSynchronously) {
          if (loadedSynchronously || frame != null) return child;
          return const Center(child: SizedBox(
            width: 20, height: 20,
            child: CircularProgressIndicator(strokeWidth: 2,
              color: TeyzaDesign.forest, semanticsLabel: 'Loading product image'),
          ));
        },
        errorBuilder: (_, __, ___) => const Center(
          child: Icon(Icons.shopping_bag_outlined, size: 34,
            color: TeyzaDesign.forest, semanticLabel: 'Product image unavailable'),
        ),
      ),
    ),
  );
}

/// The main detail image has its own zoom entry point. Home and Shop image
/// tiles remain ordinary children of their existing product navigation taps.
class ZoomableProductImage extends StatelessWidget {
  final ImageProvider<Object> image;
  final String label;
  final Color background;
  final bool fitProduct;
  const ZoomableProductImage({super.key, required this.image,
    required this.label, this.background = Colors.white, this.fitProduct = false});

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: 'Enlarge product image: $label',
    child: Material(
      color: background,
      child: InkWell(
        key: const ValueKey('product-image-enlarge'),
        onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => ProductImageViewer(image: image, label: label),
          fullscreenDialog: true,
        )),
        child: Stack(fit: StackFit.expand, children: [
          ProductImageFrame(image: image, label: label,
            padding: const EdgeInsets.all(6), background: background, fitProduct: fitProduct),
          const Positioned(top: 8, right: 8, child: IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(color: Colors.white,
                shape: BoxShape.circle),
              child: Padding(padding: EdgeInsets.all(9),
                child: Icon(Icons.zoom_in, color: TeyzaDesign.forest,
                  size: 22)),
            ),
          )),
        ]),
      ),
    ),
  );
}

class ProductImageViewer extends StatefulWidget {
  final ImageProvider<Object> image;
  final String label;
  const ProductImageViewer({super.key, required this.image, required this.label});

  @override
  State<ProductImageViewer> createState() => _ProductImageViewerState();
}

class _ProductImageViewerState extends State<ProductImageViewer> {
  final TransformationController _transform = TransformationController();
  Offset _tap = Offset.zero;

  @override
  void dispose() {
    _transform.dispose();
    super.dispose();
  }

  void _toggleZoom() {
    if (_transform.value.getMaxScaleOnAxis() > 1.01) {
      _transform.value = Matrix4.identity();
      return;
    }
    const scale = 2.5;
    _transform.value = Matrix4.diagonal3Values(scale, scale, 1)
      ..setTranslationRaw(-_tap.dx * (scale - 1), -_tap.dy * (scale - 1), 0);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Colors.white,
    appBar: AppBar(
      backgroundColor: TeyzaDesign.forest,
      foregroundColor: Colors.white,
      title: Text(widget.label, maxLines: 1, overflow: TextOverflow.ellipsis),
      leading: IconButton(
        key: const ValueKey('product-image-close'),
        tooltip: 'Close product image',
        onPressed: () => Navigator.of(context).pop(),
        icon: const Icon(Icons.close),
      ),
      actions: [
        IconButton(
          key: const ValueKey('product-image-reset'),
          tooltip: 'Reset image zoom',
          onPressed: () => _transform.value = Matrix4.identity(),
          icon: const Icon(Icons.zoom_out_map),
        ),
      ],
    ),
    body: SafeArea(
      child: Column(children: [
        Expanded(
          child: GestureDetector(
            key: const ValueKey('product-image-double-tap'),
            behavior: HitTestBehavior.opaque,
            onDoubleTapDown: (details) => _tap = details.localPosition,
            onDoubleTap: _toggleZoom,
            child: InteractiveViewer(
              key: const ValueKey('product-image-zoom'),
              transformationController: _transform,
              minScale: 1,
              maxScale: 4,
              child: SizedBox.expand(
                child: ProductImageFrame(image: widget.image,
                  label: widget.label, padding: const EdgeInsets.all(8)),
              ),
            ),
          ),
        ),
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          child: Text('Pinch or double-tap to zoom. Drag to move.',
            textAlign: TextAlign.center,
            style: TextStyle(color: TeyzaDesign.muted)),
        ),
      ]),
    ),
  );
}
