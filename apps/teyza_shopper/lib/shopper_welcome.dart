import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'directory_location.dart' show directoryLocationKey;
import 'shopper_design.dart';
import 'teyza_referral_copy.dart';

const _welcomeSeen = 'teyza.shopper.welcome.v1';

Future<bool> needsShopperWelcome() async {
  try {
    final prefs = await SharedPreferences.getInstance();
    // A saved area predates this screen on existing installations.
    return prefs.getBool(_welcomeSeen) != true &&
        !prefs.containsKey(directoryLocationKey);
  } catch (_) {
    return true;
  }
}

Future<void> rememberShopperWelcome() async {
  try {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_welcomeSeen, true);
  } catch (_) {
    // A storage failure must never prevent guest browsing or sign-in.
  }
}

class ShopperWelcome extends StatelessWidget {
  final String? invitation;
  final bool signedIn;
  final VoidCallback? onShare;
  final VoidCallback? onAccept;
  final VoidCallback onExplore;

  const ShopperWelcome({
    super.key,
    this.invitation,
    required this.signedIn,
    required this.onShare,
    required this.onAccept,
    required this.onExplore,
  });

  static const _benefits = [
    (Icons.map_outlined, 'Find what’s nearby',
      'Explore shops and services on the map. Check hours, ratings and directions.'),
    (Icons.chat_bubble_outline_rounded, 'Talk to local businesses',
      'Chat with verified businesses about products, prices and services.'),
    (Icons.shopping_bag_outlined, 'Shop online',
      'Order from participating shops and choose collection or delivery where available.'),
    (Icons.storefront_outlined, 'Grow your business',
      'List your business, advertise and sell to customers nearby.'),
  ];

  @override
  Widget build(BuildContext context) {
    final type = Theme.of(context).textTheme;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 540),
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(18, 14, 18, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TeyzaBrandPanel(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const TeyzaWordmark(width: 116, darkSurface: true),
                        const SizedBox(height: 14),
                        Text('Thank you for selecting Teyza!',
                            style: type.headlineSmall?.copyWith(color: Colors.white)),
                        if (invitation != null) ...[
                          const SizedBox(height: 8),
                          Text(signedIn
                              ? 'Teyza checks your invitation automatically when you sign in.'
                              : 'Sign in now or when you’re ready. Teyza will link your invitation automatically.',
                              style: const TextStyle(color: Colors.white)),
                        ],
                      ],
                    ),
                  ),
                  if (invitation != null) ...[
                    const SizedBox(height: 10),
                    OutlinedButton(
                      key: const ValueKey('welcome-accept'),
                      onPressed: onAccept,
                      child: Text(signedIn ? 'View my rewards' : 'Sign in to Teyza',
                          textAlign: TextAlign.center),
                    ),
                  ],
                  const SizedBox(height: 8),
                  for (final (icon, title, detail) in _benefits)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 7),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          CircleAvatar(
                            backgroundColor: TeyzaDesign.softMint,
                            foregroundColor: TeyzaDesign.forest,
                            child: Icon(icon, size: 22),
                          ),
                          const SizedBox(width: 12),
                          Expanded(child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(title, style: type.titleMedium),
                              Text(detail, style: type.bodyMedium),
                            ],
                          )),
                        ],
                      ),
                    ),
                  const SizedBox(height: 8),
                  DecoratedBox(
                    decoration: BoxDecoration(
                      color: TeyzaDesign.softOrange,
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(referralHeadline, style: type.titleLarge),
                          const SizedBox(height: 4),
                          const Text(referralSummary),
                          const SizedBox(height: 5),
                          Text('Teyza counts sign-ins automatically. A receipt or purchase photo is required to claim. '
                              'After R50, earn R1 for each eligible new friend who joins.',
                              style: type.bodySmall),
                          const SizedBox(height: 12),
                          FilledButton.icon(
                            key: const ValueKey('welcome-share'),
                            onPressed: onShare,
                            icon: const Icon(Icons.share_outlined, size: 20),
                            label: const Text('Share & earn R50', textAlign: TextAlign.center),
                          ),
                        ],
                      ),
                    ),
                  ),
                  TextButton(
                    key: const ValueKey('welcome-explore'),
                    onPressed: onExplore,
                    child: const Text('Explore nearby businesses', textAlign: TextAlign.center),
                  ),
                  if (invitation != null)
                    ExpansionTile(
                      title: const Text('Invitation code'),
                      children: [SelectableText(invitation!)],
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
