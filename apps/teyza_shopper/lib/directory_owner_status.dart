import 'dart:convert';
import 'package:http/http.dart' as http;
import 'shopper_auth.dart';

// Enable only after the authenticated VPS read route and historical owner
// reconciliation have passed live acceptance. A missing route is not a
// missing registration, and Firebase sign-in is not merchant approval.
const directoryOwnerStatusReady = bool.fromEnvironment('TEYZA_OWNER_STATUS_READY');
const directoryOwnerStatusUrl = 'https://api.teyza.co.za/v1/owner-registration-status';
const publicFinalStatusUrl = 'https://teyza.co.za/api/registration/v1/public-evidence/final-status';

enum DirectoryOwnerStatus {
  unavailable, notRegistered, draft, pendingReview, approved, needsCorrection, rejected, accountReview,
}
typedef DirectoryOwnerStatusLookup = Future<DirectoryOwnerStatus> Function(ShopperSession session);

DirectoryOwnerStatus parseDirectoryOwnerStatus(Object? data) {
  if (data is! Map || data['schema'] != 1) return DirectoryOwnerStatus.unavailable;
  return switch (data['status']) {
    'not_registered' when data['registrationHistoryChecked'] == true => DirectoryOwnerStatus.notRegistered,
    'draft' => DirectoryOwnerStatus.draft,
    'pending_review' => DirectoryOwnerStatus.pendingReview,
    'approved' => DirectoryOwnerStatus.approved,
    'needs_correction' => DirectoryOwnerStatus.needsCorrection,
    'rejected' => DirectoryOwnerStatus.rejected,
    'account_review' => DirectoryOwnerStatus.accountReview,
    _ => DirectoryOwnerStatus.unavailable,
  };
}

// Public website applicants are checked directly against the authenticated VPS
// final-submission record. No deep-link hint can confer a business status.
DirectoryOwnerStatus parsePublicFinalStatus(Object? data) {
  if (data is! Map || data['schema'] != 1 || data['revision'] is! int ||
      (data['revision'] as int) < 0 || data['businessApproved'] is! bool ||
      data['membershipActive'] is! bool ||
      data['businessApproved'] != (data['state'] == 'approved') ||
      (data['membershipActive'] == true && data['businessApproved'] != true)) {
    return DirectoryOwnerStatus.unavailable;
  }
  if (data['state'] != 'not_submitted' && (data['revision'] as int) == 0) {
    return DirectoryOwnerStatus.unavailable;
  }
  return switch (data['state']) {
    'pending_review' => DirectoryOwnerStatus.pendingReview,
    'approved' => DirectoryOwnerStatus.approved,
    'needs_correction' => DirectoryOwnerStatus.needsCorrection,
    'rejected' => DirectoryOwnerStatus.rejected,
    'not_submitted' || 'withdrawn' => DirectoryOwnerStatus.draft,
    'verification_expired' => DirectoryOwnerStatus.accountReview,
    _ => DirectoryOwnerStatus.unavailable,
  };
}
// A diagnostic reference describes the failed stage without exposing tokens,
// server bodies, email, UID or provider identifiers.
class Membership {
  final String tier, state;
  final int cycle;
  final DateTime? due;
  final bool cancelled;
  final List<String> receipts;
  final bool firstPaymentCollected;
  final bool agentAssisted;
  int get firstRate => agentAssisted?rate:59;
  const Membership(this.tier,this.state,this.cycle,this.due,this.cancelled,this.receipts,{this.firstPaymentCollected=false,this.agentAssisted=false});
  String get name => tier=='plus'?'Business Plus':'Business Listing';
  int get rate => tier=='plus'?99:59;
  String get status => switch(state){
    'card_required'=>agentAssisted?'Activate your membership after approval.':'Complete R0 card verification during registration.',
    'activation_required'=>'Approved. Activate your membership to start trading.',
    'not_due'=>'Awaiting approval. No membership payment has been collected.',
    'failed'=>'R${cycle==0?firstRate:rate} collection failed. Contact Teyza support.',
    'review'=>'Payment under review. Check status again later.',
    'checkout'=>'R${cycle==0?firstRate:rate} payment not confirmed.',
    'queued'||'processing'=>'R${cycle==0?firstRate:rate} collection pending. Check status again later.',
    'cancelled'=>'Renewal cancelled.',
    'paid' when firstPaymentCollected=>'Payment confirmed.',
    _=>'Payment not yet confirmed.',
  };
  static Membership? parse(dynamic x){
    if(x is! Map||!['listing','plus'].contains(x['tier'])||
      !['activation_required','card_required','not_due','failed','review','checkout','queued','processing','cancelled','paid'].contains(x['paymentState'])||
      x['renewalCents']!=(x['tier']=='plus'?9900:5900)||x['cycle'] is! int||x['cycle']<0||
      x['cancelled'] is! bool||x['receipts'] is! List)return null;
    final receipts=<String>[];
    final mode=x['collectionMode'];
    if(mode!=null&&!['direct_r0_first','agent_approval_first'].contains(mode))return null;
    final assisted=mode=='agent_approval_first';
    final firstCents=assisted&&x['tier']=='plus'?9900:5900;
    var hasFirstReceipt=false;
    for(final r in x['receipts']){
      if(r is! Map||![5900,9900].contains(r['amountCents'])||!RegExp(r'^TZM-[a-f0-9]{32}$').hasMatch('${r['reference']}'))continue;
      final paid=DateTime.tryParse('${r['paidAt']}');
      if(paid!=null){
        receipts.add('${paid.toLocal().toString().split(' ').first} · R${r['amountCents']~/100} · ${r['reference']}');
        if(r['amountCents']==firstCents&&(!assisted||r['cycle']==0))hasFirstReceipt=true;
      }
    }
    return Membership(x['tier'],x['paymentState'],x['cycle'],DateTime.tryParse('${x['nextDue']}')?.toLocal(),x['cancelled'],receipts,
      firstPaymentCollected:x['cycle']>0&&hasFirstReceipt,agentAssisted:assisted);
  }
}

// Display guidance only for authenticated, incomplete applications.
List<String> ownerCheckHints(Object? data) {
  final status=parsePublicFinalStatus(data);
  if(status!=DirectoryOwnerStatus.needsCorrection && status!=DirectoryOwnerStatus.draft)return const [];
  final missing=data is Map?data['missingChecks']:null;
  if(missing is! List)return const [];
  const labels={'phone':'Verify your mobile number','face':'Complete a live face scan','id':'Check your ID photo','address':'Confirm your proof of address','gps':'Check your location at the business','ownership':'Confirm ownership of this business','bank':'Verify your payout account'};
  return List<String>.unmodifiable([for(final entry in labels.entries)if(missing.contains(entry.key))entry.value]);
}

class DirectoryOwnerSnapshot {
  final List<String> checkHints;
  final Membership? membership;
  final DirectoryOwnerStatus status;
  final bool? membershipActive;
  // Legacy approved records may have no paid membership object. For a
  // selected paid plan require both server entitlement and a verified initial membership receipt.
  bool get verifiedMembershipActive => status==DirectoryOwnerStatus.approved&&membershipActive==true&&
    (membership==null||membership!.firstPaymentCollected);
  final bool? mapPublicationPending;
  final String? registrationId;
  final ApprovedBusinessProfile? profile;
  final String? diagnostic;
  const DirectoryOwnerSnapshot(this.status,{this.membership,this.membershipActive,this.mapPublicationPending,this.registrationId,this.profile,this.diagnostic,this.checkHints=const []});
}

class ApprovedBusinessProfile {
  final String name, category, businessType, address, area, city, province;
  final bool freeListingActive;
  final DateTime? membershipEndsAt;
  const ApprovedBusinessProfile({required this.name,required this.category,
    required this.businessType,required this.address,required this.area,
    required this.city,required this.province,required this.freeListingActive,
    this.membershipEndsAt});
  static ApprovedBusinessProfile? parse(Object? data) {
    if(data is! Map || data['name'] is! String ||
       (data['name'] as String).trim().isEmpty || data['freeListingActive'] is! bool) return null;
    String field(String key) => data[key] is String ? data[key] as String : '';
    final end=DateTime.tryParse(field('membershipEndsAt'));
    return ApprovedBusinessProfile(name:field('name'),category:field('category'),
      businessType:field('businessType'),address:field('address'),area:field('area'),
      city:field('city'),province:field('province'),freeListingActive:data['freeListingActive'] as bool,
      membershipEndsAt:end);
  }
}

Future<DirectoryOwnerSnapshot> fetchDirectoryOwnerSnapshot(ShopperSession session,
    {http.Client? httpClient}) async {
  DirectoryOwnerSnapshot unavailable(String code) =>
    DirectoryOwnerSnapshot(DirectoryOwnerStatus.unavailable,diagnostic:code);
  if (session.userId == null || session.idToken == null ||
      session.anonymousShopper) return unavailable('REG-SESSION');
  final uid = session.userId;
  final client = httpClient ?? http.Client();
  try {
    final String token;
    try {
      token = await session.freshIdToken();
    } catch (_) {
      return unavailable('REG-SESSION');
    }
    if (session.userId != uid) return unavailable('REG-SESSION');
    Future<http.StreamedResponse> get(String url) => client.send(
      http.Request('GET', Uri.parse(url))..followRedirects = false
        ..headers.addAll({'Authorization': 'Bearer $token', 'Accept': 'application/json'}))
      .timeout(const Duration(seconds: 12));
    Future<Object?> read(http.StreamedResponse response) async {
      final bytes = <int>[];
      await for (final part in response.stream.timeout(const Duration(seconds: 8))) {
        if (bytes.length + part.length > 16384) return null;
        bytes.addAll(part);
      }
      if (session.userId != uid) return null;
      try { return jsonDecode(utf8.decode(bytes)); }
      catch (_) { return null; }
    }
    final phoneOwner=session.agentPhoneOwner;
    final response = phoneOwner
      ? await client.send(http.Request('POST',Uri.https('teyza.co.za','/api/registration/v1/agent-assist/owner_status'))
          ..followRedirects=false
          ..headers.addAll({'Authorization':'Bearer $token','Accept':'application/json','Content-Type':'application/json'})
          ..body='{}').timeout(const Duration(seconds:12))
      : await get(publicFinalStatusUrl);
    if (response.statusCode == 200) {
      final data = await read(response);
      final status = parsePublicFinalStatus(data);
      if (status == DirectoryOwnerStatus.unavailable) return unavailable('REG-RESPONSE');
      final rawMembership=data is Map?data['membership']:null;
      final membership=Membership.parse(rawMembership);
      // Never mistake a malformed paid-plan payload for a legacy entitlement.
      return DirectoryOwnerSnapshot(status,checkHints:ownerCheckHints(data),
        membership: status==DirectoryOwnerStatus.approved||status==DirectoryOwnerStatus.pendingReview?membership:null,
        membershipActive: rawMembership!=null&&membership==null?false:
          data is Map && data['membershipActive'] is bool?data['membershipActive'] as bool:null,
        mapPublicationPending: data is Map && data['mapPublicationPending'] is bool
          ? data['mapPublicationPending'] as bool : null,
        registrationId: status==DirectoryOwnerStatus.approved && data is Map && data['registrationId'] is String
          ? data['registrationId'] as String : null,
        profile: status==DirectoryOwnerStatus.approved && data is Map
          ? ApprovedBusinessProfile.parse(data['businessProfile']) : null);
    }
    await response.stream.drain<void>().timeout(const Duration(seconds: 8));
    if (phoneOwner || response.statusCode != 403 || !directoryOwnerStatusReady) {
      return unavailable('REG-HTTP-'+response.statusCode.toString());
    }
    // Older reconciled accounts may have no public intake. Only the separately
    // accepted legacy lookup can establish that a business is not registered.
    if (session.userId != uid) return unavailable('REG-SESSION');
    final legacy = await get(directoryOwnerStatusUrl);
    if (legacy.statusCode != 200) {
      await legacy.stream.drain<void>().timeout(const Duration(seconds: 8));
      return unavailable('REG-LEGACY-'+legacy.statusCode.toString());
    }
    final status = parseDirectoryOwnerStatus(await read(legacy));
    return status == DirectoryOwnerStatus.unavailable ? unavailable('REG-RESPONSE')
      : DirectoryOwnerSnapshot(status);
  } catch (_) {
    return unavailable('REG-NETWORK');
  } finally {
    if (httpClient == null) client.close();
  }
}

Future<DirectoryOwnerStatus> fetchDirectoryOwnerStatus(ShopperSession session,
    {http.Client? httpClient}) async =>
    (await fetchDirectoryOwnerSnapshot(session,httpClient:httpClient)).status;

// Never display a raw OAuth exception, credential or provider response.
// Map known setup failures to useful, non-sensitive diagnostic references.
String directorySignInMessage(Object error, String? provider) {
  final value = error.toString();
  if (value.contains('DEVELOPER_ERROR') || RegExp(r'ApiException:\s*10\b').hasMatch(value) ||
      value.contains('sign_in_failed, 10')) {
    return authMessage(error) + ' (Ref: AUTH-GOOGLE-10)';
  }
  if (value.contains('INVALID_IDP_RESPONSE') || value.contains('INVALID_OAUTH_CLIENT_ID') ||
      value.contains('INVALID_CERT_HASH')) {
    return authMessage(error) + ' (Ref: AUTH-PROVIDER-CONFIG)';
  }
  if (value.contains('OPERATION_NOT_ALLOWED') || value.contains('API_KEY_SERVICE_BLOCKED') ||
      value.contains('CONFIGURATION_NOT_FOUND')) {
    return 'This sign-in provider is not ready. Try another available provider or contact Teyza support. (Ref: AUTH-CONFIG)';
  }
  if (value.contains('sign-in is not configured')) {
    return 'This sign-in provider is not configured for this build. Try another available provider. (Ref: AUTH-SETUP)';
  }
  if (value.contains('ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL')) {
    return 'This account uses another sign-in method. Continue with your original Google, Apple or Facebook account.';
  }
  final message = authMessage(error);
  if (message.contains('email login') || message.contains('email or contact')) {
    return 'Sign-in could not be completed. Use another available provider or contact Teyza support. (Ref: AUTH-PROVIDER)';
  }
  return message + (message == 'Could not complete sign-in. Please try again.'
      ? ' (Ref: AUTH-${(provider ?? 'LOGIN').toUpperCase()})' : '');
}
