import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import '../lib/work_cv_pdf.dart';
void main() {
  test('CV export generates PDF, escapes literal text and correct cross-reference',(){
    final bytes=buildWorkCvPdf('Fixture (candidate)\\CV\nSkills: sales');
    final value=latin1.decode(bytes);
    expect(value,startsWith('%PDF-1.4'));
    expect(value,contains(r'Fixture \(candidate\)\\CV'));
    expect(value,endsWith('%%EOF\n'));
    final xref=int.parse(RegExp(r'startxref\n(\d+)').firstMatch(value)!.group(1)!);
    expect(value.substring(xref),startsWith('xref'));
  });
}
