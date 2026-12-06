import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

// Enable only after the independent website registration flow is accepted.
const teyzaBusinessRegistrationReady = bool.fromEnvironment(
  'TEYZA_WEB_REGISTRATION_READY', defaultValue: false);
const teyzaBusinessRegistrationUrl = 'https://teyza.co.za/business-register.html';

Future<void> openTeyzaBusinessRegistration(BuildContext context) async {
  if (!teyzaBusinessRegistrationReady) {
    await showDialog<void>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('Register your business online'),
      content: const Text('Business, shop and warehouse registration is moving to the Teyza Business Account Centre. The registration service is not available yet. Existing owners can sign in to their account in this app.'),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close'))],
    ));
    return;
  }
  try {
    final opened = await launchUrl(Uri.parse(teyzaBusinessRegistrationUrl), mode: LaunchMode.externalApplication);
    if (opened) return;
  } catch (_) { /* Keep a clear failure state. */ }
  if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(
    const SnackBar(content: Text('Could not open the registration website. Try again later.')));
}
