import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import 'shopper_design.dart';

/// Only trim complete rows and columns of transparent or near-white pixels.
/// A shaded background, full-bleed photo or uncertain outline stays intact.
Rect productBounds(Uint8List rgba, int side) {
  const whole = Rect.fromLTWH(0, 0, 1, 1);
  int left = side, top = side, right = -1, bottom = -1;
  for (int y = 0; y < side; y++) {
    for (int x = 0; x < side; x++) {
      final i = 4 * (y * side + x);
      if (rgba[i + 3] < 6 ||
          (rgba[i] >= 249 && rgba[i + 1] >= 249 && rgba[i + 2] >= 249)) {
        continue;
      }
      left = math.min(x, left);
      right = math.max(x, right);
      top = math.min(y, top);
      bottom = math.max(y, bottom);
    }
  }
  if (right <= left || bottom <= top ||
      math.max(right - left, bottom - top) < side * .20) return whole;
  final guard = math.max(2, (side * .025).ceil());
  return Rect.fromLTRB(
    math.max(0, left - guard) / side,
    math.max(0, top - guard) / side,
    math.min(side, right + 1 + guard) / side,
    math.min(side, bottom + 1 + guard) / side,
  );
}

// Sample a small copy once. Only normalized bounds are retained in this cache.
Future<Rect> _measure(ui.Image image) async {
  const n = 128;
  final recorder = ui.PictureRecorder();
  final canvas = Canvas(recorder);
  canvas.drawColor(Colors.white, BlendMode.src);
  canvas.drawImageRect(image,
    Rect.fromLTWH(0, 0, image.width.toDouble(), image.height.toDouble()),
    const Rect.fromLTWH(0, 0, 128, 128),
    Paint()..filterQuality = FilterQuality.medium);
  final picture = recorder.endRecording();
  ui.Image? sample;
  try {
    sample = await picture.toImage(n, n);
    final data = await sample.toByteData(format: ui.ImageByteFormat.rawRgba);
    if (data != null) return productBounds(data.buffer.asUint8List(), n);
  } finally {
    sample?.dispose();
    picture.dispose();
  }
  return const Rect.fromLTWH(0, 0, 1, 1);
}

/// Uses Flutter's cached image stream, preserving the original for full zoom.
class FittedProductPhoto extends StatefulWidget {
  const FittedProductPhoto({super.key, required this.image, this.label});
  final ImageProvider<Object> image;
  final String? label;

  @override
  State<FittedProductPhoto> createState() => _FittedProductPhotoState();
}

class _FittedProductPhotoState extends State<FittedProductPhoto> {
  static final _bounds = <NetworkImage, Rect>{};
  static const _full = Rect.fromLTWH(0, 0, 1, 1);
  ImageStream? _stream;
  ImageStreamListener? _listener;
  ImageInfo? _info;
  Rect _source = _full;
  bool _failed = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _resolve();
  }

  @override
  void didUpdateWidget(FittedProductPhoto oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.image != widget.image) _resolve();
  }

  void _detach() {
    if (_listener != null) _stream?.removeListener(_listener!);
    _info?.dispose();
    _info = null;
  }

  void _resolve() {
    final provider = widget.image;
    final stream = provider.resolve(createLocalImageConfiguration(context));
    if (stream.key == _stream?.key) return;
    _detach();
    _failed = false;
    _source = _bounds[provider] ?? _full;
    _stream = stream;
    _listener = ImageStreamListener((info, synchronous) {
      if (!mounted || _stream != stream) {
        info.dispose();
        return;
      }
      final first = _info == null;
      _info?.dispose();
      _info = info;
      if (!synchronous) setState(() {});
      if (first && !_bounds.containsKey(provider)) {
        _fit(info, provider);
      }
    }, onError: (Object error, StackTrace? trace) {
      if (mounted && _stream == stream) setState(() => _failed = true);
    });
    stream.addListener(_listener!);
  }

  Future<void> _fit(ImageInfo info, ImageProvider<Object> provider) async {
    final copy = info.image.clone();
    try {
      final source = await _measure(copy);
      if (!mounted || _info != info) return;
      if (provider is NetworkImage) {
        if (_bounds.length >= 384) _bounds.remove(_bounds.keys.first);
        _bounds[provider] = source;
      }
      if (source != _source) setState(() => _source = source);
    } catch (_) {
      // Render the complete photograph if pixel readback is unavailable.
    } finally {
      copy.dispose();
    }
  }

  @override
  void dispose() {
    _detach();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final image = _info?.image;
    if (_failed) {
      return const Center(child: Icon(Icons.shopping_bag_outlined,
        color: TeyzaDesign.forest, semanticLabel: 'Product image unavailable'));
    }
    if (image == null) {
      return const Center(child: SizedBox.square(dimension: 20,
        child: CircularProgressIndicator(strokeWidth: 2,
          color: TeyzaDesign.forest, semanticsLabel: 'Loading product image')));
    }
    return Semantics(image: true, label: widget.label,
      child: CustomPaint(size: Size.infinite, painter: _PhotoPainter(image, _source)));
  }
}

class _PhotoPainter extends CustomPainter {
  _PhotoPainter(this.image, this.bounds);
  final ui.Image image;
  final Rect bounds;

  @override
  void paint(Canvas canvas, Size size) {
    final src = Rect.fromLTRB(bounds.left * image.width, bounds.top * image.height,
        bounds.right * image.width, bounds.bottom * image.height);
    final fit = applyBoxFit(BoxFit.contain, src.size, size);
    final dst = Alignment.center.inscribe(fit.destination, Offset.zero & size);
    canvas.drawImageRect(image, src, dst, Paint()..filterQuality = FilterQuality.medium);
  }

  @override
  bool shouldRepaint(_PhotoPainter old) => image != old.image || bounds != old.bounds;
}
