import 'package:flutter/material.dart';
import 'shopper_design.dart';
import 'teyza_reward_promotions.dart';
import 'teyza_referral_copy.dart';

const _ink = TeyzaDesign.ink,
    _teal = TeyzaDesign.forest,
    _lime = Color(0xffd8f796);
const _sellerActions = [
  ('Publish', 'Specials', Icons.campaign_outlined),
  ('Requests', 'Requests', Icons.forum_outlined),
  ('Appointments', 'Bookings', Icons.calendar_month_outlined),
  ('Overview', 'Sales & stock', Icons.insights_rounded),
  ('Loyalty', 'Loyalty', Icons.loyalty_outlined),
  ('Customers', 'Customers', Icons.people_outline_rounded),
  ('Wholesale', 'Bulk orders', Icons.inventory_2_outlined),
  ('Reviews', 'Reviews', Icons.star_outline_rounded),
  ('Business page', 'Shop QR', Icons.qr_code_rounded),
];

class SellerActions extends StatefulWidget {
  final ValueChanged<String> onOpen;
  const SellerActions({super.key, required this.onOpen});
  @override
  State<SellerActions> createState() => _SellerActionsState();
}

class _SellerActionsState extends State<SellerActions> {
  bool expanded = false;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.fromLTRB(12, 4, 12, 10),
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
                'Manage shop',
                style: TextStyle(
                  fontSize: 18,
                  color: _ink,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
            TextButton(
              key: const ValueKey('seller-local-tools'),
              onPressed: () => setState(() => expanded = !expanded),
              child: Text(expanded ? 'Show less' : 'All tools'),
            ),
          ],
        ),
        for (int i = 0; i < (expanded ? _sellerActions.length : 3); i += 3)
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final item in _sellerActions.skip(i).take(3))
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.all(3),
                      child: Material(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(14),
                        child: InkWell(
                          key: ValueKey('seller-shortcut-' + item.$1),
                          onTap: () => widget.onOpen(item.$1),
                          borderRadius: BorderRadius.circular(14),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 3,
                              vertical: 11,
                            ),
                            child: Column(
                              children: [
                                Icon(item.$3, size: 23, color: _teal),
                                const SizedBox(height: 5),
                                Text(
                                  item.$2,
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
