import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'shopper_auth.dart';

typedef LocalRow = Map<String, dynamic>;
typedef LocalRequest = Future<LocalRow> Function(String action, LocalRow data);
const localOrigin = 'https://teyza.co.za/local';

class LocalApi {
  final ShopperSession session;
  final http.Client? client;
  const LocalApi(this.session, {this.client});
  Future<LocalRow> call(String action, LocalRow data) async {
    final uid = session.userId;
    bool valid() =>
        uid != null &&
        session.userId == uid &&
        session.idToken != null &&
        !session.anonymousShopper;
    if (!valid()) throw StateError('Sign in again to use Local.');
    final token = await session.freshIdToken();
    if (!valid()) throw StateError('Your account changed.');
    final request = http.Request('POST', Uri.parse('$localOrigin/v1'))
      ..followRedirects = false
      ..headers.addAll({
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $token',
        'Accept': 'application/json',
      })
      ..bodyBytes = utf8.encode(jsonEncode({'action': action, 'data': data}));
    final remote = client ?? http.Client();
    try {
      final response = await remote
          .send(request)
          .timeout(const Duration(seconds: 50));
      final bytes = <int>[];
      await for (final chunk in response.stream.timeout(
        const Duration(seconds: 15),
      )) {
        if (bytes.length + chunk.length > 6000000)
          throw const FormatException('Local response too large');
        bytes.addAll(chunk);
      }
      if (!valid()) throw StateError('Your account changed.');
      final body = jsonDecode(utf8.decode(bytes));
      if (body is LocalRow &&
          response.statusCode == 200 &&
          body['ok'] == true &&
          body['result'] is LocalRow)
        return body['result'] as LocalRow;
      if (body is LocalRow &&
          body['error'] is String &&
          response.statusCode >= 400 &&
          response.statusCode < 500)
        throw StateError(body['error'] as String);
      throw StateError('Local services are unavailable. Try again shortly.');
    } finally {
      if (client == null) remote.close();
    }
  }
}

DateTime saTime(DateTime t) => t.toUtc().add(const Duration(hours: 2));
bool? tradingNow(LocalRow shop, DateTime utc) {
  final t = saTime(utc), minute = t.hour * 60 + t.minute;
  final days = shop['days'], open = shop['opens'], close = shop['closes'];
  if (days is! List || days.isEmpty || open is! int || close is! int)
    return null;
  if (open == close) return days.contains(t.weekday);
  if (open < close)
    return days.contains(t.weekday) && minute >= open && minute < close;
  return (days.contains(t.weekday) && minute >= open) ||
      (days.contains(t.weekday == 1 ? 7 : t.weekday - 1) && minute < close);
}

int? localCents(String text) {
  final parts = text.trim().replaceAll(',', '.').split('.');
  if (!RegExp(r'^\d{1,5}([.,]\d{1,2})?$').hasMatch(text.trim())) return null;
  final result =
      int.parse(parts.first) * 100 +
      (parts.length == 1 ? 0 : int.parse(parts.last.padRight(2, '0')));
  return result <= 5000000 ? result : null;
}

String localMoney(dynamic n) =>
    'R' + ((num.tryParse('$n') ?? 0) / 100).toStringAsFixed(2);
String productKey(LocalRow p) => [p['category'], p['name']]
    .map(
      (s) => s.toString().toLowerCase().trim().replaceAll(RegExp(r'\s+'), ' '),
    )
    .join('|');
