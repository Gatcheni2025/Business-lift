import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

/// Shared, accessible surfaces for Teyza's shopper and business workspaces.
/// Keep the actual brand artwork and merchant photography as the visual focus.
abstract final class TeyzaDesign {
  // Emerald surfaces provide readable action contrast. Gold and soft lime
  // are restrained accents and never indicate a status on their own.
  static const ivory = Color(0xFFF8F9FA);
  // The blue-teal tones come from the approved Teyza wordmark.
  static const marketplaceBlue = Color(0xFF003A46);
  static const forest = Color(0xFF0A4D3C);
  static const deepTeal = Color(0xFF07382D);
  static const teal = Color(0xFF0B5D4A);
  static const leaf = Color(0xFF176B4D);
  static const lime = Color(0xFFC6E49B);
  static const orange = Color(0xFFFF8C12);
  static const gold = Color(0xFFD9B65C);
  static const mint = Color(0xFFD1EBDD);
  static const ink = Color(0xFF142F29);
  static const muted = Color(0xFF526760);
  static const border = Color(0xFFE0E8E3);
  static const softMint = Color(0xFFEAF4EE);
  static const softOrange = Color(0xFFFFF0DA);

  // Light editorial colours are decorative, never status indicators.
  static const shopCanvas = Color(0xFFF1F8F6);
  static const shopMint = Color(0xFFA9E5D2);
  static const shopPeach = Color(0xFFFFC38E);
  static const shopLilac = Color(0xFFD6BAF6);
  static const shopSky = Color(0xFFACDAF8);
  static const shopRose = Color(0xFFF8B9D0);
  static const shopLemon = Color(0xFFFFDF84);
  static const shopBackdrop = LinearGradient(
    begin: Alignment.topLeft, end: Alignment.bottomRight,
    colors: [Color(0xFFCDEFE8), Color(0xFFF8FAF9), Color(0xFFEDE3F9)],
  );
  static const nearbyBackdrop = LinearGradient(
    begin: Alignment.topLeft, end: Alignment.bottomRight,
    colors: [Color(0xFFFFE8D5), Color(0xFFF5FAF6), Color(0xFFF1E7FA)],
  );
  static const shopHeader = LinearGradient(
    begin: Alignment.topLeft, end: Alignment.bottomRight,
    colors: [marketplaceBlue, Color(0xFF075A65)],
  );
  static Color shopAisleTint(String key) => switch (key) {
    'Tech' || 'Auto' => shopSky,
    'Fashion' || 'Jewellery' || 'Crafts' => shopLilac,
    'Beauty' => shopRose,
    'Home' || 'Kids' => shopPeach,
    'Bags' || 'Hardware' || 'Stationery' => shopLemon,
    _ => shopMint,
  };
  static Color shopAisleInk(String key) => switch (key) {
    'Tech' || 'Auto' => const Color(0xFF1767A4),
    'Fashion' || 'Jewellery' || 'Crafts' => const Color(0xFF7045AB),
    'Beauty' => const Color(0xFFAF347F),
    'Home' || 'Kids' => const Color(0xFFB44D00),
    'Bags' || 'Hardware' || 'Stationery' => const Color(0xFF9B6500),
    'Garden' || 'Sports' => leaf,
    'Pets' => const Color(0xFF0B6E6A),
    _ => forest,
  };

  static const cardShadows = [
    BoxShadow(color: Color(0x140A4D3C), blurRadius: 6, offset: Offset(0, 2)),
    BoxShadow(color: Color(0x1A07382D), blurRadius: 24, offset: Offset(0, 10)),
  ];
  static const floatingShadows = [
    BoxShadow(color: Color(0x1407382D), blurRadius: 8, offset: Offset(0, 3)),
    BoxShadow(color: Color(0x2407382D), blurRadius: 28, offset: Offset(0, 12)),
  ];

  static const brandGradient = LinearGradient(
    begin: Alignment.topLeft, end: Alignment.bottomRight,
    colors: [teal, deepTeal],
  );
  static const shopsGradient = LinearGradient(
    begin: Alignment.topLeft, end: Alignment.bottomRight,
    colors: [Color(0xFF176B4D), Color(0xFF0A4D3C)],
  );
  static const businessesGradient = LinearGradient(
    begin: Alignment.topLeft, end: Alignment.bottomRight,
    colors: [gold, orange],
  );

  static Color categoryAccent(String key) => switch (key) {
    'food' || 'Bakery' || 'Snacks' => const Color(0xFFB44D00),
    'manufacturing' || 'events' => const Color(0xFF7045AB),
    'beauty' || 'Personal Care' => const Color(0xFFAF347F),
    'home' || 'auto' || 'Drinks' || 'logistics' => const Color(0xFF1767A4),
    'retail' || 'spaza' || 'Fruit & Veg' || 'Pantry' => leaf,
    'professional' || 'wholesale' || 'Household' => const Color(0xFF9B6500),
    _ => forest,
  };

  static ThemeData theme() => ThemeData(
        useMaterial3: true,
        fontFamily: 'PT Sans',
        scaffoldBackgroundColor: ivory,
        colorScheme: ColorScheme.fromSeed(
          seedColor: forest,
          primary: forest,
          onPrimary: Colors.white,
          secondary: leaf,
          onSecondary: Colors.white,
          tertiary: gold,
          onTertiary: ink,
          surface: Colors.white,
          onSurface: ink,
          outlineVariant: border,
        ),
        textTheme: const TextTheme(
          headlineLarge: TextStyle(
              fontFamily: 'PT Sans',
              color: ink,
              fontSize: 34,
              fontWeight: FontWeight.w800,
              height: 1.08,
              letterSpacing: -0.4),
          headlineSmall: TextStyle(
              fontFamily: 'PT Sans',
              color: ink,
              fontSize: 26,
              fontWeight: FontWeight.w800,
              height: 1.12),
          titleLarge: TextStyle(
              fontFamily: 'PT Sans',
              color: ink,
              fontSize: 22,
              fontWeight: FontWeight.w800,
              height: 1.15),
          titleMedium: TextStyle(
              fontFamily: 'PT Sans',
              color: ink,
              fontSize: 17,
              fontWeight: FontWeight.w700),
          bodyLarge: TextStyle(
              fontFamily: 'PT Sans', color: ink, fontSize: 16, height: 1.4),
          bodyMedium: TextStyle(
              fontFamily: 'PT Sans', color: ink, fontSize: 14, height: 1.4),
          bodySmall: TextStyle(
              fontFamily: 'PT Sans', color: muted, fontSize: 12, height: 1.4),
        ),
        appBarTheme: const AppBarTheme(
            backgroundColor: ivory,
            foregroundColor: ink,
            surfaceTintColor: Colors.transparent,
            elevation: 0,
            centerTitle: false),
        chipTheme: ChipThemeData(
          backgroundColor: Colors.white,
          selectedColor: softMint,
          secondarySelectedColor: softMint,
          checkmarkColor: leaf,
          side: const BorderSide(color: border),
          labelStyle: const TextStyle(
              fontFamily: 'PT Sans', color: ink, fontWeight: FontWeight.w700),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        ),
        progressIndicatorTheme: const ProgressIndicatorThemeData(color: leaf),
        dividerTheme:
            const DividerThemeData(color: border, thickness: 1, space: 1),
        listTileTheme: const ListTileThemeData(
            iconColor: forest,
            textColor: ink,
            contentPadding: EdgeInsets.symmetric(horizontal: 18, vertical: 4)),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: Colors.white,
          contentPadding:
              const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
          border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(16),
              borderSide: const BorderSide(color: border)),
          enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(16),
              borderSide: const BorderSide(color: border)),
          focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(16),
              borderSide: const BorderSide(color: forest, width: 1.5)),
        ),
        filledButtonTheme: FilledButtonThemeData(
            style: FilledButton.styleFrom(
          backgroundColor: forest,
          foregroundColor: Colors.white,
          disabledBackgroundColor: const Color(0xFFD5E0DB),
          disabledForegroundColor: const Color(0xFF6C7F78),
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
          textStyle: const TextStyle(
              fontFamily: 'PT Sans', fontSize: 15, fontWeight: FontWeight.w700),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        ).copyWith(
          overlayColor: WidgetStateProperty.resolveWith((states) =>
              states.contains(WidgetState.pressed)
                  ? const Color(0x33FFFFFF)
                  : states.contains(WidgetState.hovered)
                      ? const Color(0x14FFFFFF)
                      : null),
        )),
        outlinedButtonTheme: OutlinedButtonThemeData(
            style: OutlinedButton.styleFrom(
          foregroundColor: forest,
          disabledForegroundColor: const Color(0xFF8AA099),
          minimumSize: const Size(48, 48),
          side: const BorderSide(color: Color(0xFFB7CDC4)),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        ).copyWith(
          overlayColor: WidgetStateProperty.resolveWith((states) =>
              states.contains(WidgetState.pressed)
                  ? const Color(0x1A0A4D3C)
                  : null),
        )),
        textButtonTheme: TextButtonThemeData(
            style: TextButton.styleFrom(
          foregroundColor: forest,
          minimumSize: const Size(48, 44),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        )),
        snackBarTheme: SnackBarThemeData(
          backgroundColor: forest,
          contentTextStyle: const TextStyle(
              fontFamily: 'PT Sans', color: Colors.white, fontSize: 14),
          behavior: SnackBarBehavior.floating,
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        ),
      );
}

/// Always render the approved vector artwork, including the original leaf Y.
/// The light variant changes the letters to white, preserving the leaf colours.
class TeyzaWordmark extends StatelessWidget {
  final double width;
  final bool darkSurface;
  const TeyzaWordmark({super.key, this.width = 124, this.darkSurface = false});

  @override
  Widget build(BuildContext context) => SvgPicture.asset(
    darkSurface
      ? 'assets/brand/teyza-sprout-wordmark-light.svg'
      : 'assets/brand/teyza-sprout-wordmark.svg',
    width: width, height: width * 370 / 1280,
    fit: BoxFit.contain, semanticsLabel: 'Teyza',
  );
}

/// Reusable brand surface. Decorative leaves sit behind the content, never
/// intercept input, and do not change the real dashboard/payment information.
class TeyzaBrandPanel extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;
  const TeyzaBrandPanel({super.key, required this.child,
    this.padding = const EdgeInsets.all(18), this.radius = 24});

  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(radius),
    child: DecoratedBox(
      decoration: const BoxDecoration(gradient: TeyzaDesign.brandGradient),
      child: Stack(children: [
        const Positioned.fill(child: IgnorePointer(
          child: CustomPaint(painter: _TeyzaLeafPainter()))),
        Padding(padding: padding, child: child),
      ]),
    ),
  );
}

class _TeyzaLeafPainter extends CustomPainter {
  const _TeyzaLeafPainter();
  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    // The motif is restrained and confined to the corner to preserve contrast.
    final green = Path()
      ..moveTo(w, h * .04)
      ..quadraticBezierTo(w * .79, h * .13, w * .82, h * .51)
      ..quadraticBezierTo(w * .96, h * .42, w, h * .21)
      ..close();
    final orange = Path()
      ..moveTo(w, h * .33)
      ..quadraticBezierTo(w * .88, h * .42, w * .88, h * .82)
      ..quadraticBezierTo(w * .97, h * .72, w, h * .51)
      ..close();
    canvas.drawPath(green, Paint()..color = const Color(0x19C6E49B));
    canvas.drawPath(orange, Paint()..color = const Color(0x19D9B65C));
  }
  @override
  bool shouldRepaint(covariant _TeyzaLeafPainter oldDelegate) => false;
}

