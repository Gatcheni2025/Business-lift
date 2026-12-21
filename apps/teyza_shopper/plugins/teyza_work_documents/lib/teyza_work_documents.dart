import 'dart:typed_data';
import 'package:flutter/services.dart';

class WorkDocuments {
  static const _channel = MethodChannel('za.co.teyza/work_documents');
  static const maxPdfBytes = 524288;
  static Future<Uint8List?> pickPdf() => _channel.invokeMethod<Uint8List>('pickPdf');
  static Future<bool> savePdf(Uint8List data) async {
    if (data.isEmpty || data.length > maxPdfBytes) throw ArgumentError('Invalid PDF size.');
    return await _channel.invokeMethod<bool>('savePdf', data) ?? false;
  }
}
