// Run against the two public feed files. Print aggregate coverage only.
import 'dart:convert';
import 'dart:io';
import '../lib/supplier_categories.dart';
import '../lib/live_market_policy.dart';

void main(List<String> args) {
  final counts = <String,int>{};
  final unmatched = <String,int>{};
  for (final path in args) {
    final feed = jsonDecode(File(path).readAsStringSync()) as Map;
    for (final row in [...feed['entries'], ...?feed['previews']]) {
      if (hiddenMarketRow(row) || !retailProduct(row['category'],row['title'])) continue;
      final c=productCategory(row['category'],row['title']);
      final label=[c.aisle, if (c.section.isNotEmpty) c.section].join(' / ');
      counts[label]=(counts[label]??0)+1;
      if (c.aisle=='More'||c.section=='Other') {
        final category=row['category'] as String;
        unmatched[category]=(unmatched[category]??0)+1;
      }
    }
  }
  print(jsonEncode(counts));
  final keys=unmatched.keys.toList()..sort((a,b)=>unmatched[b]!.compareTo(unmatched[a]!));
  print(jsonEncode({for(final k in keys.take(30)) k:unmatched[k]}));
}
