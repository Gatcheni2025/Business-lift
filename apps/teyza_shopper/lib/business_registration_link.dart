import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

// Enable only after the independent website registration flow is accepted.
const teyzaBusinessRegistrationReady = bool.fromEnvironment(
  'TEYZA_WEB_REGISTRATION_READY', defaultValue: false);
const teyzaBusinessRegistrationUrl = 'https://teyza.co.za/business-registration-public.html';
/// This is a claim hint, never evidence or an approval. The secure website must
/// independently match the exact directory record and verify owner authority.
Uri teyzaRegistrationUri({String? placeId}) {
 final base=Uri.parse(teyzaBusinessRegistrationUrl);
 if(placeId==null||!RegExp(r'^ovt_[a-f0-9]{64}$').hasMatch(placeId))return base;
 return base.replace(queryParameters:{'claim':placeId});
}
// The entry page may be published before the secure submission service.
// This flag permits opening the information page, never a registration grant.
const teyzaBusinessRegistrationEntryAvailable = bool.fromEnvironment(
  'TEYZA_WEB_REGISTRATION_ENTRY_AVAILABLE', defaultValue: false);

String? registrationReturnProvider(String route) {
  final uri = Uri.tryParse(route);
  if (uri == null || uri.hasFragment || uri.userInfo.isNotEmpty ||
      uri.hasPort || uri.path != '/business-registration/login' ||
      !(uri.scheme == 'teyza' && uri.host == 'open' ||
        !uri.hasScheme && !uri.hasAuthority) ||
      uri.queryParametersAll.length != 1) return null;
  final values = uri.queryParametersAll['provider'];
  if (values == null || values.length != 1 ||
      !const ['google','apple','facebook'].contains(values.single)) return null;
  return values.single;
}

String registrationProviderLabel(String provider) => switch (provider) {
  'google' => 'Google',
  'apple' => 'Apple',
  'facebook' => 'Facebook',
  _ => throw ArgumentError('Invalid registration provider'),
};

// Never interpret a deep link as a verified registration or approval.
class BusinessRegistrationReturnPage extends StatelessWidget {
  final String provider;
  final VoidCallback onContinue;
  final bool loginReady;
  const BusinessRegistrationReturnPage({super.key,required this.provider,
    required this.onContinue,this.loginReady=teyzaBusinessRegistrationReady});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Business account')),
    body: SafeArea(child: Center(child: Padding(padding: const EdgeInsets.all(24),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        const Icon(Icons.storefront_outlined,size: 54),
        const SizedBox(height:16),
        Text('Sign in with ${registrationProviderLabel(provider)}',
          style:Theme.of(context).textTheme.headlineSmall,textAlign:TextAlign.center),
        const SizedBox(height:12),
        Text(loginReady
          ? 'Use the same account you registered with. Your registration and approval status will be checked by the account service.'
          : 'Business account login is not connected yet. A return link cannot confirm your registration or approval.',
          textAlign:TextAlign.center),
        const SizedBox(height:20),
        FilledButton(onPressed:loginReady?onContinue:null,
          child:const Text('Continue to login')),
        TextButton(onPressed:()=>launchUrl(Uri.parse(teyzaBusinessRegistrationUrl),
          mode:LaunchMode.externalApplication),child:const Text('Business registration website'))
      ])))));
}


Future<void> openTeyzaBusinessRegistration(BuildContext context) async {
  if (!teyzaBusinessRegistrationReady && !teyzaBusinessRegistrationEntryAvailable) {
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

// The directory account entrypoint hands off to the same official public registration URL.
// Website itself enforces registration availability and verified identity.
Future<void> openLocalMerchantRegistration(BuildContext context) async {
 try {
  if(await launchUrl(teyzaRegistrationUri(),mode:LaunchMode.externalApplication))return;
 }catch(_){}
 if(context.mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Could not open the registration website. Try again later.')));
}
