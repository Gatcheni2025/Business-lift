import 'package:flutter/material.dart';
import 'shopper_auth.dart';
import 'shopper_chat.dart';
import 'vps_commerce_api.dart';

/// Routes an approved listing to its business inbox by registration ID.
class ListingChat extends InheritedWidget {
  final void Function(String id, String name) start;
  const ListingChat({super.key, required this.start, required super.child});

  static VoidCallback? forBusiness(BuildContext context, String id, String name) {
    final scope = context.dependOnInheritedWidgetOfExactType<ListingChat>();
    if (scope == null || !vpsCommerceId(id)) return null;
    return () => scope.start(id, name);
  }

  @override
  bool updateShouldNotify(ListingChat oldWidget) => start != oldWidget.start;
}

Widget businessMessages(ShopperSession session, {ShopperConversation? shop, bool asOwner = false}) =>
    ShopperChatPage(session: session, api: VpsCommerceApi(session), initialShop: shop, asOwner: asOwner);
