import 'package:flutter/material.dart';
import 'shopper_design.dart';
import 'teyza_reward_promotions.dart';
import 'teyza_referral_copy.dart';

const _ink = TeyzaDesign.ink,
    _teal = TeyzaDesign.forest,
    _lime = Color(0xffd8f796);
typedef _Item = (String, String, String, IconData);
const _shopper = <_Item>[
  (
    'Prices',
    'Compare prices',
    'See which shops have it for less.',
    Icons.sell_outlined,
  ),
  (
    'Find it for me',
    'Request quotes',
    'Ask for a product or service.',
    Icons.forum_outlined,
  ),
  (
    'Today',
    'Local deals',
    'See specials near you.',
    Icons.local_offer_outlined,
  ),
  (
    'Bookings',
    'My bookings',
    'Book a time or view appointments.',
    Icons.calendar_month_outlined,
  ),
  (
    'Rewards',
    'Loyalty cards',
    'Track stamps and birthday offers.',
    Icons.loyalty_outlined,
  ),
  (
    'Alerts',
    'Stock alerts',
    'Know when items are back.',
    Icons.notifications_active_outlined,
  ),
  (
    'Receipts',
    'My receipts',
    'Find purchases and collection passes.',
    Icons.receipt_long_outlined,
  ),
  (
    'Businesses',
    'Find businesses',
    'Search by name or area.',
    Icons.storefront_outlined,
  ),
  (
    'invite',
    'Share & Earn',
    'Invite friends and track rewards.',
    Icons.card_giftcard_rounded,
  ),
];
const _seller = <_Item>[
  (
    'Publish',
    'Post a special',
    'Share a deal, status or birthday offer.',
    Icons.campaign_outlined,
  ),
  (
    'Requests',
    'Customer requests',
    'Respond with a quote.',
    Icons.mark_chat_unread_outlined,
  ),
  (
    'Appointments',
    'Appointments',
    'Manage time slots and bookings.',
    Icons.calendar_month_outlined,
  ),
  (
    'Loyalty',
    'Loyalty cards',
    'Reward repeat customers.',
    Icons.loyalty_outlined,
  ),
  (
    'Overview',
    'Sales insights',
    'Check sales and low stock.',
    Icons.insights_rounded,
  ),
  (
    'Wholesale',
    'Bulk orders',
    'Get quotes from wholesalers.',
    Icons.inventory_2_outlined,
  ),
  (
    'Reviews',
    'Reviews',
    'Reply to verified shoppers.',
    Icons.star_outline_rounded,
  ),
  (
    'Customers',
    'Customers',
    'See your regular shoppers.',
    Icons.people_outline_rounded,
  ),
  (
    'Business page',
    'Business page',
    'Share your link and QR code.',
    Icons.qr_code_rounded,
  ),
];

/// Public descriptions. Private actions still go through sign-in and owner verification.
class BenefitsHub extends StatefulWidget {
  final ValueChanged<String>? onShopper;
  final ValueChanged<String> onSeller;
  final VoidCallback? onRegister;
  const BenefitsHub({
    super.key,
    this.onShopper,
    required this.onSeller,
    this.onRegister,
  });
  @override
  State<BenefitsHub> createState() => _HubState();
}

class _HubState extends State<BenefitsHub> {
  late bool seller = widget.onShopper == null;
  void open(_Item item) =>
      (seller ? widget.onSeller : widget.onShopper!)(item.$1);
  Widget segment(bool business) {
    final active = seller == business;
    return Expanded(
      child: Semantics(
        selected: active,
        button: true,
        child: Material(
          color: active ? _teal : Colors.transparent,
          borderRadius: BorderRadius.circular(14),
          child: InkWell(
            key: ValueKey(business ? 'benefits-sellers' : 'benefits-shoppers'),
            borderRadius: BorderRadius.circular(14),
            onTap: () => setState(() => seller = business),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 12),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    business
                        ? Icons.storefront_outlined
                        : Icons.shopping_bag_outlined,
                    size: 19,
                    color: active ? Colors.white : _teal,
                  ),
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      business ? 'For sellers' : 'For shoppers',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 15,
                        color: active ? Colors.white : _teal,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget featured(_Item item) => Material(
    color: _teal,
    borderRadius: BorderRadius.circular(22),
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: () => open(item),
      key: ValueKey('benefit-' + item.$1),
      child: Stack(
        children: [
          const Positioned(
            right: -45,
            top: -60,
            child: CircleAvatar(radius: 95, backgroundColor: Color(0x1400ffff)),
          ),
          Positioned(
            right: 18,
            top: 25,
            child: Transform.rotate(
              angle: .15,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: seller ? TeyzaDesign.gold : _lime,
                  borderRadius: BorderRadius.circular(19),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Icon(item.$4, size: 39, color: TeyzaDesign.deepTeal),
                ),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 17, 92, 17),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  item.$2,
                  style: const TextStyle(
                    fontSize: 23,
                    fontWeight: FontWeight.w700,
                    height: 1.1,
                    color: Colors.white,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  item.$3,
                  style: const TextStyle(
                    fontSize: 14,
                    height: 1.25,
                    color: Colors.white,
                  ),
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        seller ? 'Create an offer' : 'Find products',
                        style: const TextStyle(
                          fontSize: 15,
                          color: _lime,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    const Icon(
                      Icons.arrow_forward_rounded,
                      size: 18,
                      color: _lime,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
  Widget tile(_Item item, int i) {
    final (bg, fg) = const [
      (Color(0xffdef4e8), Color(0xff097159)),
      (Color(0xffffedcc), Color(0xff995012)),
      (Color(0xffe4edff), Color(0xff335da1)),
      (Color(0xfff4e6fc), Color(0xff73429b)),
    ][i % 4];
    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: const BorderSide(color: TeyzaDesign.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        key: ValueKey('benefit-' + item.$1),
        onTap: () => open(item),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(13, 10, 13, 11),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: bg,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(item.$4, color: fg, size: 21),
                  ),
                  const Spacer(),
                  const Icon(
                    Icons.chevron_right_rounded,
                    color: Color(0xff78918f),
                    size: 21,
                  ),
                ],
              ),
              const SizedBox(height: 7),
              Text(
                item.$2,
                style: const TextStyle(
                  color: _ink,
                  fontSize: 16,
                  fontWeight: FontWeight.bold,
                  height: 1.15,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                item.$3,
                style: const TextStyle(
                  color: TeyzaDesign.muted,
                  fontSize: 13,
                  height: 1.24,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final items = seller ? _seller : _shopper;
    final cols =
        MediaQuery.sizeOf(context).width >= 345 &&
            MediaQuery.textScalerOf(context).scale(14) < 19
        ? 2
        : 1;
    return Scaffold(
      backgroundColor: const Color(0xfff4f8f6),
      appBar: AppBar(
        backgroundColor: const Color(0xfff4f8f6),
        foregroundColor: _ink,
        title: Text(
          widget.onShopper == null ? 'Seller benefits' : 'Benefits',
          style: const TextStyle(
            fontSize: 22,
            fontWeight: FontWeight.bold,
            color: _ink,
          ),
        ),
      ),
      body: SafeArea(
        child: Column(
          children: [
            if (widget.onShopper != null)
              Container(
                margin: const EdgeInsets.fromLTRB(16, 4, 16, 0),
                decoration: BoxDecoration(
                  color: const Color(0xffe2eeea),
                  borderRadius: BorderRadius.circular(18),
                ),
                padding: const EdgeInsets.all(4),
                child: Row(children: [segment(false), segment(true)]),
              ),
            Expanded(
              child: ListView(
                key: ValueKey(seller),
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 26),
                children: [
                  featured(items.first),
                  const SizedBox(height: 14),
                  Text(
                    seller ? 'Grow your business' : 'Shopping tools',
                    style: const TextStyle(
                      fontSize: 19,
                      fontWeight: FontWeight.bold,
                      color: _ink,
                    ),
                  ),
                  if (widget.onShopper != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Text(
                        seller
                            ? 'Seller tools require an approved business account.'
                            : 'Explore first. Sign in when you use a tool.',
                        style: const TextStyle(
                          fontSize: 13,
                          color: TeyzaDesign.muted,
                        ),
                      ),
                    ),
                  for (var i = 1; i < items.length; i += cols)
                    Padding(
                      padding: const EdgeInsets.only(top: 10),
                      child: cols == 1
                          ? tile(items[i], i - 1)
                          : IntrinsicHeight(
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Expanded(child: tile(items[i], i - 1)),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: i + 1 < items.length
                                        ? tile(items[i + 1], i)
                                        : const SizedBox.shrink(),
                                  ),
                                ],
                              ),
                            ),
                    ),
                  if (seller && widget.onRegister != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 16),
                      child: OutlinedButton.icon(
                        onPressed: widget.onRegister,
                        icon: const Icon(Icons.add_business_outlined),
                        label: const Text('Register my business'),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class SellerBenefitsPanel extends StatelessWidget {
  final ValueChanged<String> onOpen;
  final VoidCallback onAll;
  const SellerBenefitsPanel({
    super.key,
    required this.onOpen,
    required this.onAll,
  });
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
    decoration: BoxDecoration(
      color: const Color(0xffe4f4ec),
      borderRadius: BorderRadius.circular(20),
    ),
    child: Column(
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                'Seller benefits',
                style: TextStyle(
                  fontSize: 18,
                  color: _ink,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
            TextButton(
              key: const ValueKey('seller-local-tools'),
              onPressed: onAll,
              child: const Text('View all'),
            ),
          ],
        ),
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final item in _seller.take(3))
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 3),
                    child: Material(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(14),
                      child: InkWell(
                        onTap: () => onOpen(item.$1),
                        borderRadius: BorderRadius.circular(14),
                        key: ValueKey('seller-shortcut-' + item.$1),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 3,
                            vertical: 11,
                          ),
                          child: Column(
                            children: [
                              Icon(item.$4, size: 23, color: _teal),
                              const SizedBox(height: 5),
                              Text(
                                switch (item.$1) {
                                  'Publish' => 'Specials',
                                  'Requests' => 'Requests',
                                  _ => 'Bookings',
                                },
                                textAlign: TextAlign.center,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w700,
                                  fontSize: 13,
                                  color: _ink,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ],
    ),
  );
}

/// Shared by the home launch and the shopper's Share & Earn shortcut.
Future<void> showEarnPopup(
  BuildContext context,
  Future<bool> Function() signIn,
  VoidCallback open,
) async {
  bool busy = false, failed = false;
  final details = await showDialog<bool>(
    context: context,
    barrierColor: const Color(0x99001e24),
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, update) => Dialog(
        key: const ValueKey('earn-popup'),
        backgroundColor: Colors.white,
        insetPadding: const EdgeInsets.symmetric(horizontal: 22, vertical: 20),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(26)),
        clipBehavior: Clip.antiAlias,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 370),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                DecoratedBox(
                  decoration: const BoxDecoration(
                    gradient: TeyzaDesign.brandGradient,
                  ),
                  child: Stack(
                    children: [
                      const Positioned(
                        right: -30,
                        bottom: -60,
                        child: CircleAvatar(
                          radius: 108,
                          backgroundColor: Color(0x162fffcc),
                        ),
                      ),
                      const Positioned(
                        right: 34,
                        bottom: 31,
                        child: Icon(
                          Icons.card_giftcard_rounded,
                          size: 70,
                          color: TeyzaDesign.gold,
                        ),
                      ),
                      Padding(
                        padding: const EdgeInsets.fromLTRB(21, 10, 8, 16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                const Expanded(
                                  child: Text(
                                    'Share & Earn',
                                    style: TextStyle(
                                      color: Colors.white,
                                      fontSize: 18,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),
                                ),
                                IconButton(
                                  key: const ValueKey(
                                    'close-teyza-reward-offer',
                                  ),
                                  tooltip: 'Close offer',
                                  onPressed: () => Navigator.pop(ctx),
                                  icon: const Icon(
                                    Icons.close_rounded,
                                    color: Colors.white,
                                  ),
                                ),
                              ],
                            ),
                            const Padding(
                              padding: EdgeInsets.only(right: 108),
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                child: Text(
                                  'R50',
                                  style: TextStyle(
                                    color: _lime,
                                    fontSize: 78,
                                    height: 1.06,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 19, 22, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Text(
                        referralHeadline,
                        style: TextStyle(
                          fontSize: 24,
                          color: _ink,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      const SizedBox(height: 6),
                      const Text(
                        referralSummary,
                        style: TextStyle(
                          fontSize: 16,
                          color: _ink,
                          height: 1.35,
                        ),
                      ),
                      const SizedBox(height: 8),
                      const Text(
                        'Teyza tracks eligible sign-ins automatically.',
                        style: TextStyle(
                          color: TeyzaDesign.muted,
                          fontSize: 14,
                        ),
                      ),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton(
                          onPressed: busy
                              ? null
                              : () => Navigator.pop(ctx, true),
                          style: TextButton.styleFrom(
                            foregroundColor: _teal,
                            padding: EdgeInsets.zero,
                          ),
                          child: const Text(
                            'How it works',
                            style: TextStyle(
                              decoration: TextDecoration.underline,
                            ),
                          ),
                        ),
                      ),
                      if (failed) const Text('Sign in to start sharing.'),
                      FilledButton.icon(
                        key: const ValueKey('open-referral-dashboard'),
                        onPressed: busy
                            ? null
                            : () async {
                                update(() {
                                  busy = true;
                                  failed = false;
                                });
                                var success = false;
                                try {
                                  success = await signIn();
                                } catch (_) {}
                                if (!ctx.mounted) return;
                                if (!success ||
                                    ModalRoute.of(ctx)?.isCurrent != true) {
                                  update(() {
                                    failed = !success;
                                    busy = false;
                                  });
                                  return;
                                }
                                Navigator.pop(ctx);
                                open();
                              },
                        style: FilledButton.styleFrom(
                          backgroundColor: _teal,
                          foregroundColor: Colors.white,
                          minimumSize: const Size(100, 50),
                        ),
                        icon: const Icon(Icons.share_outlined, size: 19),
                        label: Text(
                          busy ? 'Signing in…' : 'Earn now',
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                      TextButton(
                        onPressed: () => Navigator.pop(ctx),
                        style: TextButton.styleFrom(foregroundColor: _teal),
                        child: const Text('Continue shopping'),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
  if (details == true && context.mounted) {
    TeyzaRewardCard(
      offer: TeyzaRewardOffer.referral,
      onSignIn: signIn,
      onOpenReferrals: open,
    ).showDetails(context);
  }
}
