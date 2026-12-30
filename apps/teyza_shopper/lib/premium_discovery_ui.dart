import 'package:flutter/material.dart';
import 'business_categories.dart';
import 'discover_businesses.dart';
import 'shopper_design.dart';
import 'cash_actions.dart';
import 'teyza_native_map.dart';

const exploreCategoryIds = ['spaza', 'food', 'beauty', 'retail', 'wholesale',
  'services', 'home', 'auto', 'manufacturing', 'professional', 'logistics', 'events'];

String exploreCategoryTitle(String id) => switch (id) {
  'spaza' => 'Spaza shops', 'food' => 'Food & restaurants',
  'beauty' => 'Beauty & salons', 'retail' => 'Retail & electronics',
  'wholesale' => 'Wholesale', 'services' => 'Health & local services',
  'home' => 'Home & repairs', 'auto' => 'Automotive',
  _ => teyzaDiscoveryCategoryLabel(id),
};
String exploreCategorySubtitle(String id) => switch (id) {
  'spaza' => 'Groceries & essentials', 'food' => 'Takeaways & dining',
  'beauty' => 'Hair, nails & skincare', 'retail' => 'Clothing, hardware & more',
  'wholesale' => 'Bulk & business supplies', 'services' => 'Find local professionals',
  'home' => 'Building, cleaning & repairs', 'auto' => 'Parts & vehicle care',
  _ => 'Discover nearby businesses',
};

/// Category artwork, deliberately not a photograph of a particular business.
class ExploreCategoryArt extends StatelessWidget {
  final String category;
  final bool light;
  const ExploreCategoryArt({super.key, required this.category, this.light = false});
  @override
  Widget build(BuildContext context) {
    final accent = teyzaMapCategoryColor(category);
    return DecoratedBox(decoration: BoxDecoration(
      gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
        colors: light ? [accent.withValues(alpha: .10), accent.withValues(alpha: .24)]
          : [Color.lerp(accent, Colors.white, .13)!, Color.lerp(accent, const Color(0xFF092C32), .32)!])),
      child: LayoutBuilder(builder: (context, size) {
        final extent = size.biggest.shortestSide.isFinite ? size.biggest.shortestSide : 70.0;
        return Stack(clipBehavior: Clip.hardEdge, children: [
          Positioned(right: -extent * .12, top: -extent * .14, child: Container(
            width: extent * .92, height: extent * .92, decoration: BoxDecoration(
              shape: BoxShape.circle, color: (light ? accent : Colors.white).withValues(alpha: .13)))),
          Positioned.fill(child: Center(child: Icon(teyzaDiscoveryIcon(category),
            size: (extent * .52).clamp(24.0, 90.0).toDouble(), color: light ? accent : Colors.white))),
        ]);
      }));
  }
}

class TeyzaExploreCategories extends StatelessWidget {
  final ValueChanged<String> onCategory;
  final VoidCallback onFavorites;
  const TeyzaExploreCategories({super.key, required this.onCategory, required this.onFavorites});
  @override
  Widget build(BuildContext context) => ColoredBox(color: TeyzaDesign.ivory,
    child: LayoutBuilder(builder: (context, size) {
      final compact = size.maxWidth < 330 || MediaQuery.textScalerOf(context).scale(16) > 22;
      return CustomScrollView(key: const ValueKey('explore-category-page'),
        slivers: [
          SliverToBoxAdapter(child: Padding(padding: const EdgeInsets.fromLTRB(18, 22, 18, 14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Explore', style: Theme.of(context).textTheme.headlineLarge),
              const SizedBox(height: 5),
              const Text('Discover, shop and support local.', style: TextStyle(color: TeyzaDesign.muted)),
              const SizedBox(height: 13),
              OutlinedButton.icon(key: const ValueKey('explore-favorites'), onPressed: onFavorites,
                icon: const Icon(Icons.favorite_border), label: const Text('Your favourites')),
            ]))),
          SliverPadding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 22),
            sliver: SliverGrid(delegate: SliverChildBuilderDelegate((context, i) {
              final id = exploreCategoryIds[i];
              final accent = teyzaMapCategoryColor(id);
              return Material(color: accent, borderRadius: BorderRadius.circular(20),
                clipBehavior: Clip.antiAlias, child: InkWell(
                  key: ValueKey('explore-category-' + id), onTap: () => onCategory(id),
                  child: Stack(children: [
                    Positioned.fill(child: ExploreCategoryArt(category: id)),
                    Positioned.fill(child: DecoratedBox(decoration: BoxDecoration(
                      gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter,
                        colors: [Colors.transparent, accent.withValues(alpha: .18), const Color(0xD5082224)],
                        stops: const [0, .42, 1])))),
                    Positioned(left: 12, right: 10, bottom: 12, child: Column(
                      mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(exploreCategoryTitle(id), maxLines: 2, overflow: TextOverflow.ellipsis,
                          style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800, height: 1.1)),
                        const SizedBox(height: 4),
                        Text(exploreCategorySubtitle(id), maxLines: 2, overflow: TextOverflow.ellipsis,
                          style: const TextStyle(color: Colors.white, fontSize: 11, height: 1.15)),
                      ])),
                  ])));
            }, childCount: exploreCategoryIds.length),
              gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: compact ? 1 : size.maxWidth >= 660 ? 3 : 2,
                mainAxisSpacing: 12, crossAxisSpacing: 12, mainAxisExtent: compact ? 145 : 156))),
        ]);
    }));
}

class TeyzaExploreNavigation extends StatelessWidget {
  final int selectedIndex;
  final ValueChanged<int> onSelect;
  final VoidCallback? onGrow,onProducts,onCash;
  final bool marketplace;
  const TeyzaExploreNavigation({super.key, required this.selectedIndex, required this.onSelect,this.onGrow,this.onProducts,this.onCash,this.marketplace=false});
  Widget _destination(int index, String label, IconData active, IconData idle,
      {String? navigationKey, VoidCallback? onTap}) {
    final selected = index == selectedIndex;
    return Expanded(child: Semantics(button: true, selected: selected, label: label,
      child: InkWell(key: ValueKey(navigationKey ?? 'nav-' + label.toLowerCase()),
        onTap: onTap ?? () => onSelect(index),
        borderRadius: BorderRadius.circular(18), child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4, horizontal: 2),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            Container(padding: EdgeInsets.symmetric(horizontal: marketplace && onGrow != null ? 5 : 13, vertical: 4),
              decoration: BoxDecoration(color: selected ? (marketplace?const Color(0xFFD9F3E6):TeyzaDesign.shopMint) : Colors.transparent,
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color:selected ? const Color(0xFFCDEFE0) : Colors.transparent)),
              child: Icon(selected ? active : idle, size: 22,
                color: selected ? TeyzaDesign.forest : TeyzaDesign.muted)),
            const SizedBox(height: 2),
            Flexible(child: FittedBox(fit: BoxFit.scaleDown, child: Text(label,
              style: TextStyle(fontSize: 11, fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                color: selected ? TeyzaDesign.forest : TeyzaDesign.muted)))),
          ])))));
  }
  @override
  Widget build(BuildContext context) => SizedBox(height:64,child:Padding(
    padding:const EdgeInsets.fromLTRB(9,2,9,3),child:DecoratedBox(
    decoration: BoxDecoration(color: Colors.white,
      border:Border.all(color:marketplace?const Color(0xFFE7ECE9):const Color(0xFFC5E1D9)),
      borderRadius:BorderRadius.circular(30),
      boxShadow: TeyzaDesign.floatingShadows),
    child: Material(color: Colors.white,
      borderRadius: BorderRadius.circular(30),
      clipBehavior: Clip.antiAlias, child: Row(children: [
      _destination(0, 'Home', Icons.home_rounded, Icons.home_outlined),
      _destination(5, marketplace?'Discover':'Explore', Icons.explore_rounded, marketplace?Icons.search_rounded:Icons.explore_outlined),
      if(marketplace) _destination(1,'Buy',Icons.shopping_bag_rounded,Icons.shopping_bag_outlined,
        navigationKey:'nav-shop')
      else if(onProducts!=null||onGrow!=null) Expanded(child: Center(child: Container(
        decoration: BoxDecoration(shape: BoxShape.circle,
          gradient: TeyzaDesign.brandGradient, boxShadow: TeyzaDesign.cardShadows,
          border: Border.all(color: TeyzaDesign.gold.withValues(alpha: .45))),
        child: IconButton(
          key:const ValueKey('nav-grow'),
          tooltip:onProducts!=null?'Products near you':'Advertise or sell on Teyza',
          onPressed:onProducts??onGrow,
          style:IconButton.styleFrom(foregroundColor:Colors.white,
            minimumSize:const Size(48,48),shape:const CircleBorder()),
          icon:const Icon(Icons.add_rounded,size:28))))),
      if(marketplace&&onCash!=null) CashNavAction(onTap:onCash!)
      else if(marketplace&&onGrow!=null) _destination(6,'Sell',Icons.storefront_rounded,Icons.storefront_outlined,
        onTap:onGrow),
      _destination(3, 'Orders', Icons.receipt_long_rounded, Icons.receipt_long_outlined),
      _destination(4, 'Account', Icons.person_rounded, Icons.person_outline_rounded),
    ])))));
}

class ExploreCommerceEmpty extends StatelessWidget {
  final bool orders;
  final VoidCallback onExplore;
  const ExploreCommerceEmpty({super.key, required this.orders, required this.onExplore});
  @override
  Widget build(BuildContext context) => ColoredBox(color: TeyzaDesign.ivory,
    child: ListView(padding: const EdgeInsets.fromLTRB(20, 20, 20, 24), children: [
      Text(orders ? 'My orders' : 'My cart', style: Theme.of(context).textTheme.headlineLarge),
      const SizedBox(height: 28),
      Center(child: Container(width: 104, height: 104, decoration: BoxDecoration(
        color: TeyzaDesign.softMint, borderRadius: BorderRadius.circular(34)),
        child: Icon(orders ? Icons.receipt_long_outlined : Icons.shopping_cart_outlined,
          size: 46, color: TeyzaDesign.forest))),
      const SizedBox(height: 22),
      Text(orders ? 'No orders to display' : 'Your cart is empty',
        textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge),
      const SizedBox(height: 9),
      const Text('Online shopping is not connected in this discovery release. Browse local businesses in the meantime.',
        textAlign: TextAlign.center, style: TextStyle(color: TeyzaDesign.muted)),
      const SizedBox(height: 22),
      FilledButton.icon(onPressed: onExplore, icon: const Icon(Icons.explore_outlined),
        label: const Text('Explore businesses')),
    ]));
}

