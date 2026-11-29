import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import 'shopper_design.dart';
import 'teyza_mobile_api.dart';

class TeyzaAppRelease {
  final String platform, version, notes;
  final int build;
  const TeyzaAppRelease(this.platform, this.version, this.build, this.notes);

  // Links are compiled into the app; remote metadata cannot redirect users.
  Uri get storeUri => Uri.parse(platform == 'android'
      ? 'https://play.google.com/store/apps/details?id=com.asiyedriver.asiye'
      : 'https://apps.apple.com/za/app/id6827037733');

  static TeyzaAppRelease? newer(dynamic value, String platform, int installed) {
    if (installed < 1 || (platform != 'android' && platform != 'ios') ||
        value is! Map || value['available'] != true ||
        value['platform'] != platform) return null;
    final build = value['build'], version = value['version'];
    if (build is! int || build <= installed || build > 2147483647 ||
        version is! String ||
        !RegExp(r'^\d{1,5}\.\d{1,5}\.\d{1,5}$').hasMatch(version)) return null;
    final rawNotes = value['notes'];
    final notes = rawNotes is String ? rawNotes.trim() : '';
    return TeyzaAppRelease(platform, version, build,
        notes.length > 240 ? notes.substring(0, 240) : notes);
  }
}

int? bundledTeyzaBuild(String pubspec) {
  final m = RegExp(r'^version:\s*\d+\.\d+\.\d+\+(\d+)\s*$',
      multiLine: true).firstMatch(pubspec);
  final build = int.tryParse(m?.group(1) ?? '');
  return build != null && build > 0 && build <= 2147483647 ? build : null;
}

Future<TeyzaAppRelease?> checkTeyzaAppRelease() async {
  // Debug, browser and direct/sideload QA builds are not store releases.
  if (!kReleaseMode || kIsWeb ||
      const String.fromEnvironment('TEYZA_PAYMENT_CHANNEL', defaultValue: 'store') != 'store') return null;
  final platform = defaultTargetPlatform == TargetPlatform.android
      ? 'android'
      : defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : null;
  if (platform == null) return null;
  final installed = bundledTeyzaBuild(await rootBundle.loadString('pubspec.yaml'));
  if (installed == null) return null;
  final client = http.Client();
  try {
    final response = await client.get(
      Uri.parse(teyzaMobileEndpoint).replace(queryParameters: {'appUpdate': platform}),
    ).timeout(const Duration(seconds: 6));
    if (response.statusCode != 200 || response.bodyBytes.length > 8192) return null;
    return TeyzaAppRelease.newer(jsonDecode(response.body), platform, installed);
  } finally {
    client.close();
  }
}

class TeyzaAppUpdateNotice extends StatefulWidget {
  final Widget child;
  final Future<TeyzaAppRelease?> Function() check;
  final Future<bool> Function(Uri)? openStore;
  const TeyzaAppUpdateNotice({super.key, required this.child,
    this.check = checkTeyzaAppRelease, this.openStore});
  @override
  State<TeyzaAppUpdateNotice> createState() => _TeyzaAppUpdateNoticeState();
}

class _TeyzaAppUpdateNoticeState extends State<TeyzaAppUpdateNotice>
    with WidgetsBindingObserver {
  TeyzaAppRelease? release;
  bool checking = false, opening = false;
  String? storeError;
  DateTime? lastCheck;
  final Map<String, int> sessionSnoozes = {};
  String _key(TeyzaAppRelease r) => 'teyza.update.later.' + r.platform;
  String _releaseKey(TeyzaAppRelease r) => r.platform + ':' + r.build.toString();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_check());
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_check());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<void> _check() async {
    final now = DateTime.now();
    if (checking || !mounted ||
        (lastCheck != null && now.difference(lastCheck!) < const Duration(minutes: 1))) return;
    lastCheck = now;
    checking = true;
    try {
      final next = await widget.check().timeout(const Duration(seconds: 10));
      if (!mounted) return;
      var suppressed = false;
      if (next != null) {
        final cutoff = now.millisecondsSinceEpoch;
        suppressed = (sessionSnoozes[_releaseKey(next)] ?? 0) > cutoff;
        try {
          final prefs = await SharedPreferences.getInstance();
          final parts = (prefs.getString(_key(next)) ?? '').split(':');
          final until = parts.length == 2 ? int.tryParse(parts[1]) : null;
          if (parts.first == next.build.toString() && until != null &&
              until > cutoff && until <= cutoff + const Duration(days: 1).inMilliseconds) {
            suppressed = true;
          }
        } catch (_) { /* Preferences unavailable: keep the optional prompt. */ }
      }
      if (mounted) setState(() {
        release = suppressed ? null : next;
        storeError = null;
      });
    } catch (_) {
      // Offline or unavailable metadata must not block any app journey.
      if (mounted) setState(() { release = null; storeError = null; });
    } finally {
      checking = false;
    }
  }

  Future<void> _later(TeyzaAppRelease item) async {
    final until = DateTime.now().add(const Duration(days: 1)).millisecondsSinceEpoch;
    sessionSnoozes[_releaseKey(item)] = until;
    setState(() { release = null; storeError = null; });
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_key(item), item.build.toString() + ':' + until.toString());
    } catch (_) { /* Keep the in-session dismissal even without disk access. */ }
  }

  Future<void> _update(TeyzaAppRelease item) async {
    if (opening) return;
    setState(() { opening = true; storeError = null; });
    try {
      final ok = await (widget.openStore?.call(item.storeUri) ??
          launchUrl(item.storeUri, mode: LaunchMode.externalApplication));
      if (!ok && mounted) setState(() => storeError = 'Could not open the app store. Please try again.');
    } catch (_) {
      if (mounted) setState(() => storeError = 'Could not open the app store. Please try again.');
    } finally {
      if (mounted) setState(() => opening = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = release;
    // Keep the child in the same keyed subtree when a notice appears or is
    // dismissed, so baskets, auth and open screens are never reset.
    return Column(children: [
      if (item != null) Material(
        color: TeyzaDesign.forest,
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 8),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const Icon(Icons.system_update_alt, color: Colors.white),
                const SizedBox(width: 9),
                Expanded(child: Text('A better Teyza is here! ' + item.version,
                  style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
                  maxLines: 2, overflow: TextOverflow.ellipsis)),
              ]),
              const SizedBox(height: 5),
              Text(item.notes.isEmpty ? 'Update for the latest improvements.' : item.notes,
                style: const TextStyle(color: Colors.white), maxLines: 2,
                overflow: TextOverflow.ellipsis),
              if (storeError != null) Text(storeError!,
                  style: const TextStyle(color: Colors.white)),
              Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                FilledButton(
                  key: const ValueKey('teyza-update-now'),
                  onPressed: opening ? null : () => _update(item),
                  style: FilledButton.styleFrom(backgroundColor: Colors.white,
                    foregroundColor: TeyzaDesign.forest),
                  child: const Text('Update now')),
                TextButton(
                  key: const ValueKey('teyza-update-later'),
                  onPressed: () => _later(item),
                  style: TextButton.styleFrom(foregroundColor: Colors.white),
                  child: const Text('Remind me later')),
              ]),
            ]),
          ),
        ),
      ),
      Expanded(key: const ValueKey('teyza-update-content'),
        child: MediaQuery.removePadding(
          context: context, removeTop: item != null, child: widget.child)),
    ]);
  }
}
