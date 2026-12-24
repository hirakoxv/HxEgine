import 'package:flutter/material.dart';

/// Semantic palette for the HxEgine control panel: warm near-black surfaces with
/// a single oxidized-red accent. Text roles are limited to primary, secondary
/// and muted so status color stays meaningful.
abstract final class HxPalette {
  static const background = Color(0xFF171011);
  static const surface = Color(0xFF211617);
  static const surfaceRaised = Color(0xFF2A1B1C);
  static const surfaceHigh = Color(0xFF342223);
  static const border = Color(0xFF4A2D2F);
  static const borderStrong = Color(0xFF6A3A3B);

  static const accent = Color(0xFFC94A40);
  static const accentPressed = Color(0xFFB23E35);
  static const accentSoft = Color(0xFFF0A39A);
  static const onAccent = Color(0xFFFFFFFF);

  static const text = Color(0xFFF6EAE7);
  static const textSecondary = Color(0xFFCDB6B2);
  static const textMuted = Color(0xFFA08884);

  static const success = Color(0xFF94C7A4);
  static const error = Color(0xFFFFB4AB);
  static const warning = Color(0xFFE8B56C);
}

ThemeData buildHxTheme() {
  const scheme = ColorScheme.dark(
    primary: HxPalette.accent,
    onPrimary: HxPalette.onAccent,
    primaryContainer: HxPalette.surfaceHigh,
    onPrimaryContainer: HxPalette.text,
    secondary: HxPalette.accentSoft,
    onSecondary: HxPalette.background,
    secondaryContainer: HxPalette.surfaceHigh,
    onSecondaryContainer: HxPalette.text,
    tertiary: HxPalette.success,
    onTertiary: HxPalette.background,
    error: HxPalette.error,
    onError: Color(0xFF690005),
    errorContainer: Color(0xFF5C1D1A),
    onErrorContainer: Color(0xFFFFDAD6),
    surface: HxPalette.surface,
    onSurface: HxPalette.text,
    surfaceContainerLowest: HxPalette.background,
    surfaceContainerLow: HxPalette.surface,
    surfaceContainer: HxPalette.surface,
    surfaceContainerHigh: HxPalette.surfaceRaised,
    surfaceContainerHighest: HxPalette.surfaceHigh,
    onSurfaceVariant: HxPalette.textSecondary,
    outline: HxPalette.border,
    outlineVariant: HxPalette.border,
    shadow: Colors.black,
    scrim: Colors.black,
    inverseSurface: HxPalette.text,
    onInverseSurface: HxPalette.background,
    inversePrimary: HxPalette.accentPressed,
    surfaceTint: Colors.transparent,
  );

  final base = ThemeData(brightness: Brightness.dark, colorScheme: scheme);
  final textTheme = base.textTheme
      .apply(bodyColor: HxPalette.text, displayColor: HxPalette.text)
      .copyWith(
        titleLarge: base.textTheme.titleLarge?.copyWith(
          color: HxPalette.text,
          fontSize: 18,
          fontWeight: FontWeight.w600,
        ),
        titleMedium: base.textTheme.titleMedium?.copyWith(
          color: HxPalette.text,
          fontSize: 15,
          fontWeight: FontWeight.w600,
        ),
        bodyMedium: base.textTheme.bodyMedium?.copyWith(
          color: HxPalette.textSecondary,
          fontSize: 14,
          height: 1.4,
        ),
        bodySmall: base.textTheme.bodySmall?.copyWith(
          color: HxPalette.textMuted,
          fontSize: 12,
          height: 1.35,
        ),
        labelLarge: base.textTheme.labelLarge?.copyWith(
          fontSize: 14,
          fontWeight: FontWeight.w600,
          letterSpacing: 0,
        ),
      );

  return base.copyWith(
    scaffoldBackgroundColor: HxPalette.background,
    canvasColor: HxPalette.background,
    textTheme: textTheme,
    splashFactory: InkRipple.splashFactory,
    highlightColor: HxPalette.accent.withValues(alpha: 0.06),
    hoverColor: HxPalette.text.withValues(alpha: 0.04),
    focusColor: HxPalette.accent.withValues(alpha: 0.18),
    appBarTheme: const AppBarTheme(
      backgroundColor: HxPalette.background,
      foregroundColor: HxPalette.text,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
    ),
    cardTheme: CardThemeData(
      color: HxPalette.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: const BorderSide(color: HxPalette.border),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: HxPalette.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: HxPalette.border),
      ),
      titleTextStyle: textTheme.titleLarge,
      contentTextStyle: textTheme.bodyMedium,
    ),
    dividerTheme: const DividerThemeData(
      color: HxPalette.border,
      thickness: 1,
      space: 1,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(64, 44)),
        padding: const WidgetStatePropertyAll(
          EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        ),
        shape: WidgetStatePropertyAll(
          RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        ),
        backgroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? HxPalette.surfaceHigh
              : states.contains(WidgetState.pressed)
              ? HxPalette.accentPressed
              : HxPalette.accent,
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? HxPalette.textMuted
              : HxPalette.onAccent,
        ),
        overlayColor: WidgetStatePropertyAll(
          Colors.white.withValues(alpha: 0.12),
        ),
        textStyle: const WidgetStatePropertyAll(
          TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w600,
            letterSpacing: 0,
          ),
        ),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(64, 40)),
        padding: const WidgetStatePropertyAll(
          EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        ),
        shape: WidgetStatePropertyAll(
          RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        ),
        side: WidgetStateProperty.resolveWith(
          (states) => BorderSide(
            color: states.contains(WidgetState.disabled)
                ? HxPalette.border.withValues(alpha: 0.5)
                : HxPalette.borderStrong,
          ),
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? HxPalette.textMuted
              : HxPalette.text,
        ),
        overlayColor: WidgetStatePropertyAll(
          HxPalette.text.withValues(alpha: 0.06),
        ),
        textStyle: const WidgetStatePropertyAll(
          TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w600,
            letterSpacing: 0,
          ),
        ),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(40, 36)),
        padding: const WidgetStatePropertyAll(
          EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        ),
        shape: WidgetStatePropertyAll(
          RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? HxPalette.textMuted
              : HxPalette.accentSoft,
        ),
        overlayColor: WidgetStatePropertyAll(
          HxPalette.accent.withValues(alpha: 0.12),
        ),
        textStyle: const WidgetStatePropertyAll(
          TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w600,
            letterSpacing: 0,
          ),
        ),
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: ButtonStyle(
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? HxPalette.textMuted.withValues(alpha: 0.5)
              : HxPalette.textSecondary,
        ),
        overlayColor: WidgetStatePropertyAll(
          HxPalette.text.withValues(alpha: 0.07),
        ),
        shape: const WidgetStatePropertyAll(
          RoundedRectangleBorder(
            borderRadius: BorderRadius.all(Radius.circular(10)),
          ),
        ),
      ),
    ),
    segmentedButtonTheme: SegmentedButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(Size(0, 40)),
        padding: const WidgetStatePropertyAll(
          EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        ),
        shape: WidgetStatePropertyAll(
          RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        ),
        side: WidgetStateProperty.resolveWith(
          (states) => BorderSide(
            color: states.contains(WidgetState.selected)
                ? HxPalette.accent
                : HxPalette.border,
          ),
        ),
        backgroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? HxPalette.accent.withValues(alpha: 0.16)
              : HxPalette.surfaceRaised,
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? HxPalette.text
              : HxPalette.textSecondary,
        ),
        textStyle: const WidgetStatePropertyAll(
          TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w600,
            letterSpacing: 0,
          ),
        ),
      ),
    ),
    checkboxTheme: CheckboxThemeData(
      shape: WidgetStatePropertyAll(
        RoundedRectangleBorder(borderRadius: BorderRadius.circular(4)),
      ),
      side: WidgetStateProperty.resolveWith(
        (states) => BorderSide(
          color: states.contains(WidgetState.selected)
              ? HxPalette.accent
              : HxPalette.borderStrong,
          width: 1.5,
        ),
      ),
      fillColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.selected)
            ? HxPalette.accent
            : Colors.transparent,
      ),
      checkColor: const WidgetStatePropertyAll(HxPalette.onAccent),
    ),
    sliderTheme: SliderThemeData(
      trackHeight: 4,
      activeTrackColor: HxPalette.accent,
      inactiveTrackColor: HxPalette.surfaceHigh,
      disabledActiveTrackColor: HxPalette.border,
      disabledInactiveTrackColor: HxPalette.surfaceHigh,
      thumbColor: HxPalette.accent,
      disabledThumbColor: HxPalette.textMuted,
      overlayColor: HxPalette.accent.withValues(alpha: 0.14),
      valueIndicatorColor: HxPalette.surfaceHigh,
      valueIndicatorTextStyle: const TextStyle(color: HxPalette.text),
      tickMarkShape: SliderTickMarkShape.noTickMark,
      thumbShape: const RoundSliderThumbShape(
        enabledThumbRadius: 7,
        disabledThumbRadius: 6,
        elevation: 0,
        pressedElevation: 0,
      ),
      overlayShape: const RoundSliderOverlayShape(overlayRadius: 16),
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: HxPalette.accent,
      linearTrackColor: HxPalette.surfaceHigh,
      linearMinHeight: 4,
      circularTrackColor: HxPalette.surfaceHigh,
    ),
    tooltipTheme: TooltipThemeData(
      decoration: BoxDecoration(
        color: HxPalette.surfaceHigh,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: HxPalette.borderStrong),
      ),
      textStyle: const TextStyle(color: HxPalette.text, fontSize: 12),
      waitDuration: const Duration(milliseconds: 450),
    ),
    expansionTileTheme: const ExpansionTileThemeData(
      textColor: HxPalette.text,
      collapsedTextColor: HxPalette.textSecondary,
      iconColor: HxPalette.textSecondary,
      collapsedIconColor: HxPalette.textSecondary,
    ),
    scrollbarTheme: ScrollbarThemeData(
      thumbColor: WidgetStatePropertyAll(
        HxPalette.textMuted.withValues(alpha: 0.35),
      ),
    ),
  );
}

/// Small board-square mark used beside the HxEgine wordmark.
class HxBrandMark extends StatelessWidget {
  const HxBrandMark({super.key, this.size = 18});
  final double size;

  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(
      color: HxPalette.accent,
      borderRadius: BorderRadius.circular(size * 0.24),
    ),
    alignment: Alignment.center,
    child: Container(
      width: size * 0.42,
      height: size * 0.42,
      decoration: BoxDecoration(
        color: HxPalette.background,
        borderRadius: BorderRadius.circular(1.5),
      ),
    ),
  );
}
