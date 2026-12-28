import 'package:flutter_test/flutter_test.dart';
import 'package:teyza_shopper/supplier_storefront.dart';
import 'gadgetgyz_163_test.dart' as fixture;

void main(){
  final now=DateTime.now().toUtc();
  final rows=parseGadgetGyzFeed(fixture.envelope(now,[
    for(var n=0;n<9;n++) {...fixture.row(now,idValue:n.toString().padLeft(64,'0')),'title':'Keyboard $n'},
  ]),now:now);
  test('rotates without losing results, suggests four distinct alternatives',(){
    expect(discoveryOrder(rows,0).first,rows.first);
    expect(discoveryOrder(rows,1).first,rows[1]);
    expect(discoveryOrder(rows,1).toSet(),rows.toSet());
    final suggestions=relatedOffers(rows.first,rows,1);
    expect(suggestions.toSet().length,4);
    expect(suggestions, isNot(contains(rows.first)));
  });
  test('description only on exact match and no duplicate IDs',(){
    final p=rows.first;
    const key='gg-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    final item='<item><g:id>$key</g:id><g:description>${p.title} — ${p.category} · Colour: Black &amp; gold</g:description></item>';
    Map<String,String> parse(String s)=>parseShopDescriptions('<rss xmlns:g="http://base.google.com/ns/1.0"><channel>$s</channel></rss>');
    final value=parse(item)[p.id];
    expect(shopDetails(p,value),['Colour: Black & gold']);
    expect(shopDetails(rows[1],value),isEmpty);
    expect(parse(item+item),isEmpty);
    expect(shopDetails(p,null),isEmpty);
  });
  test('recent products are opt-in, bounded and clearable',()async{
    final store=SupplierStore(loader:()async=>rows);
    addTearDown(store.dispose);
    await store.refresh();
    expect(store.recent,isEmpty);
    for(final p in rows){store.recordView(p.id);}
    expect(store.recent.length,6);
    expect(store.recent.first,rows.last);
    store.recordView(null);
    expect(store.remember,isFalse);
    expect(store.recent,isEmpty);
  });
}
