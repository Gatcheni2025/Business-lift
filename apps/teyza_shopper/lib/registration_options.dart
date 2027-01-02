import 'package:flutter/material.dart';
import 'business_categories.dart';
import 'shopper_design.dart';

/// Registration preferences only. Existing account records decide access.
class TeyzaRegistrationOptions extends StatefulWidget {
  final void Function(String role, String? category) onSelected;
  final ValueChanged<String>? onBusinessTypeSelected;
  final bool businessOnly;
  final VoidCallback? onBack;
  const TeyzaRegistrationOptions({super.key, required this.onSelected,
    this.onBusinessTypeSelected,this.businessOnly=false,this.onBack});
  @override
  State<TeyzaRegistrationOptions> createState() => _RegistrationOptionsState();
}

class _RegistrationOptionsState extends State<TeyzaRegistrationOptions> {
  late bool seller = widget.businessOnly;
  String search = '',filter='all',group='all';
  void selectBusiness(TeyzaBusinessType type){
    widget.onBusinessTypeSelected?.call(type.id);
    widget.onSelected('seller',type.accountCategory);
  }
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (!seller) Container(
        margin: const EdgeInsets.only(bottom: 18),
        padding: const EdgeInsets.fromLTRB(20, 22, 20, 20),
        decoration: BoxDecoration(
          gradient: TeyzaDesign.brandGradient,
          borderRadius: BorderRadius.circular(28),
          boxShadow: TeyzaDesign.floatingShadows,
        ),
        child: const Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('START HERE', style: TextStyle(fontFamily: 'PT Sans', color: Color(0xFFC6E49B), fontSize: 12, letterSpacing: 1.6, fontWeight: FontWeight.w800)),
          SizedBox(height: 8),
          Text('Your neighbourhood,\nin your pocket.', style: TextStyle(fontFamily: 'PT Sans', color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, height: 1.05)),
          SizedBox(height: 8),
          Text('Shop local, borrow what you need, or open your business. Step 1 of 2.', style: TextStyle(fontFamily: 'PT Sans', color: Color(0xFFD0E0D7), height: 1.35)),
        ]),
      ),
      Text(seller ? 'Choose your business type' : 'Join Teyza as',
        style: const TextStyle(fontFamily: 'PT Sans', fontSize: 22, fontWeight: FontWeight.w800)),
      const SizedBox(height: 16),
      if (!seller) ...[
        option('shopper', Icons.shopping_basket_outlined, 'Shopper',
          'Find nearby shops, browse products and place orders.',
          () => widget.onSelected('shopper', null)),
        option('seller', Icons.storefront_outlined, 'Business owner',
          'Spaza shops, manufacturers, product sellers, food outlets and service businesses.',
          () => widget.onSelected('seller', null)),
      ] else ...[
        const Text('Choose Shops or Businesses, then the category that best describes what you offer.',
          style:TextStyle(color:Color(0xFF547363),height:1.4)),
        const SizedBox(height:12),
        TextField(key:const ValueKey('teyza-business-type-search'),
          onChanged:(value)=>setState(()=>search=value.trim().toLowerCase()),
          decoration:const InputDecoration(
            prefixIcon:Icon(Icons.search),hintText:'Search manufacturers, spaza, salon, products…',
            border:OutlineInputBorder())),
        const SizedBox(height:10),
        Wrap(spacing:7,runSpacing:7,children:[
          for(final item in [('all','All'),('shops','Shops'),('businesses','Businesses')])
            ChoiceChip(label:Text(item.$2),selected:filter==item.$1,
              onSelected:(_)=>setState(() {filter=item.$1;group='all';})),
        ]),
        if(filter!='shops') Wrap(spacing:7,runSpacing:7,children:[
          for(final item in teyzaDiscoveryCategories.where((c)=>c.id!='spaza'))
            ChoiceChip(label:Text(item.label),selected:group==item.id,
              onSelected:(_)=>setState(() {group=item.id;if(group!='all')filter='businesses';})),
        ]),
        const SizedBox(height:13),
        for(final type in teyzaBusinessTypes.where((type)=>
          (filter=='all'||(filter=='shops'?type.discoveryGroup=='spaza':type.discoveryGroup!='spaza'))&&
          (group=='all'||type.discoveryGroup==group)&&
          (search.isEmpty||[type.label,teyzaDiscoveryCategoryLabel(type.discoveryGroup),
            teyzaDiscoveryCategoryLabel(type.discoverySubcategory)].join(' ').toLowerCase().contains(search))))
          option('business-'+type.id,
            type.accountCategory=='wholesale'?Icons.inventory_2_outlined:
            type.accountCategory=='retail'?Icons.handyman_outlined:
            Icons.storefront_outlined,
            type.label,
            teyzaDiscoveryCategoryLabel(type.discoveryGroup)+' · '+
              teyzaDiscoveryCategoryLabel(type.discoverySubcategory),
            ()=>selectBusiness(type)),
        if(!widget.businessOnly||widget.onBack!=null)TextButton.icon(onPressed:widget.businessOnly?widget.onBack:()=>setState(() {seller=false;search='';filter='all';group='all';}),
          icon:const Icon(Icons.arrow_back),label:Text(widget.businessOnly?'Back to accounts':'Back to Shopper / Business owner')),
      ],
    ]);

  Widget option(String id, IconData icon, String title, String description,
    VoidCallback onTap) => Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: DecoratedBox(
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(24), boxShadow: TeyzaDesign.cardShadows),
        child: Material(color: Colors.white,
        borderRadius: BorderRadius.circular(24),
        child: ListTile(key: ValueKey('registration-$id'),
          contentPadding: const EdgeInsets.fromLTRB(16, 14, 12, 14),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
          leading: CircleAvatar(radius: 24, backgroundColor: id == 'wholesale' || id == 'seller'
            ? TeyzaDesign.softOrange : TeyzaDesign.softMint,
            child: Icon(icon, color: id == 'wholesale' || id == 'seller'
              ? const Color(0xFFB44D00) : TeyzaDesign.leaf)),
          title: Text(title, style: const TextStyle(fontFamily: 'PT Sans', fontWeight: FontWeight.w800, fontSize: 18)),
          subtitle: Text(description, style: const TextStyle(fontFamily: 'PT Sans', height: 1.3)),
          trailing: const Icon(Icons.arrow_forward_rounded, color: TeyzaDesign.forest),
          onTap: onTap))));
}
