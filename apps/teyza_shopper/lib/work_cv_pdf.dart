import 'dart:convert';
import 'dart:typed_data';

// Text-only CV PDF. WinAnsi-compatible Latin characters; unsupported glyphs become '?'.
Uint8List buildWorkCvPdf(String text) {
  final lines=<String>[];
  for(final raw in text.replaceAll('\r','').split('\n')){
    final chars=raw.runes.map((c)=>c>=32&&c<=255?String.fromCharCode(c):'?').join();
    if(chars.isEmpty){lines.add('');continue;}
    for(var i=0;i<chars.length;i+=52){lines.add(chars.substring(i,(i+52).clamp(0,chars.length).toInt()));}
  }
  if(lines.isEmpty)lines.add('Professional CV');
  String escaped(String value)=>value.replaceAll('\\','\\\\').replaceAll('(','\\(').replaceAll(')','\\)');
  final objects=<String>[];
  final pages=<String>[];
  objects.add('<< /Type /Catalog /Pages 2 0 R >>');objects.add('');
  objects.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  for(int i=0;i<lines.length;i+=48){
    final page=objects.length+1, stream=page+1;pages.add('$page 0 R');
    objects.add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents $stream 0 R >>');
    final commands=StringBuffer('BT /F1 14 Tf 48 794 Td (TEYZA WORK - PROFESSIONAL CV) Tj /F1 10 Tf 0 -22 Td 14 TL\n');
    for(final line in lines.skip(i).take(48)){commands.write('(${escaped(line)}) Tj T*\n');}
    commands.write('ET\n');final body=commands.toString();
    objects.add('<< /Length ${latin1.encode(body).length} >>\nstream\n${body}endstream');
  }
  objects[1]='<< /Type /Pages /Kids [${pages.join(' ')}] /Count ${pages.length} >>';
  final out=BytesBuilder(copy:false);void add(String s)=>out.add(latin1.encode(s));
  add('%PDF-1.4\n');final offsets=<int>[0];
  for(int i=0;i<objects.length;i++){offsets.add(out.length);add('${i+1} 0 obj\n${objects[i]}\nendobj\n');}
  final xref=out.length;add('xref\n0 ${offsets.length}\n0000000000 65535 f \n');
  for(final offset in offsets.skip(1)){add('${offset.toString().padLeft(10,'0')} 00000 n \n');}
  add('trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n');
  return out.takeBytes();
}
