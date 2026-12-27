import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'dart:ui' show AppExitResponse, FontFeature;
import 'dart:async';
import 'dart:io' show Platform, ProcessSignal;

import 'arrow_overlay.dart';
import 'pilot_controller.dart';
import 'diagnostics.dart';
import 'desktop_platform.dart';
import 'update_check.dart';
import 'update_dialog.dart';
import 'app_theme.dart';

/// Direct Elo entry accepts any whole number in this range; the slider is a coarse control.
const int minElo = 100;
const int maxElo = 3500;
const int ratingSliderMin = 400;
const int ratingSliderMax = 2800;

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  installErrorReporting();
  runApp(const HxEgineApp());
}

class HxEgineApp extends StatelessWidget {
  final PilotController? controller;
  const HxEgineApp({super.key, this.controller});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'HxEgine',
    debugShowCheckedModeBanner: false,
    theme: buildHxTheme(),
    home: PilotControls(controller: controller),
  );
}

Color _hexColor(String value, {Color fallback = HxPalette.accent}) {
  final hex = value.replaceFirst('#', '');
  if (hex.length != 6) return fallback;
  final parsed = int.tryParse(hex, radix: 16);
  return parsed == null ? fallback : Color(0xFF000000 | parsed);
}

String _recordingClock(int elapsedMs) {
  final totalSeconds = elapsedMs < 0 ? 0 : elapsedMs ~/ 1000;
  final seconds = totalSeconds % 60;
  final minutes = (totalSeconds ~/ 60) % 60;
  final hours = totalSeconds ~/ 3600;
  String two(int value) => value.toString().padLeft(2, '0');
  return hours > 0
      ? '$hours:${two(minutes)}:${two(seconds)}'
      : '$minutes:${two(seconds)}';
}

class _ArrowColorDialog extends StatefulWidget {
  final String initial;
  const _ArrowColorDialog({required this.initial});

  @override
  State<_ArrowColorDialog> createState() => _ArrowColorDialogState();
}

class _ArrowColorDialogState extends State<_ArrowColorDialog> {
  late final TextEditingController _field;
  String? _problem;

  @override
  void initState() {
    super.initState();
    _field = TextEditingController(text: widget.initial);
  }

  @override
  void dispose() {
    _field.dispose();
    super.dispose();
  }

  void _submit() {
    var text = _field.text.trim();
    if (!text.startsWith('#')) text = '#$text';
    if (!RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(text)) {
      setState(() => _problem = 'Use six hex digits, for example #c94a40');
      return;
    }
    Navigator.of(context).pop(text.toLowerCase());
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Arrow color'),
    content: TextField(
      controller: _field,
      autofocus: true,
      maxLength: 7,
      style: const TextStyle(color: HxPalette.text),
      decoration: InputDecoration(
        labelText: 'Hex color',
        hintText: '#c94a40',
        errorText: _problem,
      ),
      onSubmitted: (_) => _submit(),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: const Text('Cancel'),
      ),
      FilledButton(onPressed: _submit, child: const Text('Apply')),
    ],
  );
}

class _RatingField extends StatefulWidget {
  final int value;
  final ValueChanged<int> onApply;
  const _RatingField({required this.value, required this.onApply});

  @override
  State<_RatingField> createState() => _RatingFieldState();
}

class _RatingFieldState extends State<_RatingField> {
  late final TextEditingController _field;
  final FocusNode _focus = FocusNode();
  String? _error;

  @override
  void initState() {
    super.initState();
    _field = TextEditingController(text: '${widget.value}');
  }

  @override
  void didUpdateWidget(covariant _RatingField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value != oldWidget.value &&
        int.tryParse(_field.text.trim()) != widget.value) {
      _field.text = '${widget.value}';
      _error = null;
    }
  }

  @override
  void dispose() {
    _field.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _apply() {
    final value = int.tryParse(_field.text.trim());
    if (value == null || value < minElo || value > maxElo) {
      setState(() => _error = 'Enter a whole number from $minElo to $maxElo');
      return;
    }
    setState(() => _error = null);
    _focus.unfocus();
    widget.onApply(value);
  }

  @override
  Widget build(BuildContext context) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Expanded(
        child: TextField(
          key: const Key('rating-input'),
          controller: _field,
          focusNode: _focus,
          keyboardType: TextInputType.number,
          textInputAction: TextInputAction.done,
          inputFormatters: [
            FilteringTextInputFormatter.digitsOnly,
            LengthLimitingTextInputFormatter(4),
          ],
          style: const TextStyle(color: HxPalette.text, fontSize: 13),
          decoration: InputDecoration(
            labelText: 'Custom Elo',
            hintText: '1500',
            errorText: _error,
            isDense: true,
            counterText: '',
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 10,
              vertical: 10,
            ),
          ),
          onSubmitted: (_) => _apply(),
        ),
      ),
      const SizedBox(width: 8),
      Padding(
        padding: const EdgeInsets.only(top: 2),
        child: OutlinedButton(
          key: const Key('rating-apply'),
          style: OutlinedButton.styleFrom(minimumSize: const Size(64, 44)),
          onPressed: _apply,
          child: const Text('Set'),
        ),
      ),
    ],
  );
}

class PilotControls extends StatefulWidget {
  final PilotController? controller;
  const PilotControls({super.key, this.controller});
  @override
  State<PilotControls> createState() => _PilotControlsState();
}

class _PilotControlsState extends State<PilotControls> {
  late final PilotController controller;
  late final AppLifecycleListener lifecycle;
  final playKey = GlobalKey();
  late final DesktopArrowOverlay _arrowOverlay;
  bool requestingPlay = false;
  bool? setupWindow;
  int? setupHeight;
  final setupKey = GlobalKey();
  UpdateInfo? update;
  bool updateDismissed = false;

  /// Why the last update didn't install, shown in the next update pop-up.
  String? updateFailure;

  /// "Later" closes the pop-up; the small notice stays so the update is one tap away.
  void showUpdate(UpdateInfo info) => showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => UpdateDialog(
      controller: controller,
      update: info,
      previousFailure: updateFailure,
    ),
  );

  Widget _updateNotice(UpdateInfo info) => Container(
    padding: const EdgeInsets.fromLTRB(12, 8, 4, 8),
    decoration: BoxDecoration(
      color: HxPalette.accent.withValues(alpha: 0.1),
      border: Border.all(color: HxPalette.accent.withValues(alpha: 0.34)),
      borderRadius: BorderRadius.circular(10),
    ),
    child: Row(
      children: [
        const Padding(
          padding: EdgeInsets.only(right: 10),
          child: Icon(
            Icons.system_update_alt,
            size: 18,
            color: HxPalette.accentSoft,
          ),
        ),
        Expanded(
          child: Text(
            'A new version of HxEgine is ready.',
            style: const TextStyle(
              fontSize: 13,
              color: HxPalette.textSecondary,
            ),
          ),
        ),
        TextButton(
          onPressed: () => showUpdate(info),
          child: const Text('Update'),
        ),
        IconButton(
          tooltip: 'Not now',
          iconSize: 18,
          onPressed: () => setState(() => updateDismissed = true),
          icon: const Icon(Icons.close),
        ),
      ],
    ),
  );

  /// [returnPointer] puts the mouse back on the Play button after the move; a global shortcut
  /// leaves it on the board, where the player is.
  Future<void> play({bool returnPointer = true}) async {
    if (!canPlay || requestingPlay) return;
    requestingPlay = true;
    final generation = controller.state!['generation'];
    Map<String, dynamic>? target;
    try {
      final box = playKey.currentContext?.findRenderObject();
      if (returnPointer &&
          !controller.isAndroid &&
          box is RenderBox &&
          box.hasSize) {
        try {
          target = await DesktopPlatform.returnTarget(
            box.localToGlobal(box.size.center(Offset.zero)),
          );
        } catch (error, stack) {
          FlutterError.reportError(
            FlutterErrorDetails(
              exception: error,
              stack: stack,
              context: ErrorDescription('reading the pointer return target'),
            ),
          );
        }
      }
      if (Platform.isMacOS) await DesktopPlatform.focusBoard();
      if (mounted && canPlay && generation == controller.state!['generation']) {
        controller.command('play', {'return_target': ?target});
      }
    } finally {
      requestingPlay = false;
    }
  }

  /// White, Black, Auto (found from the board on Play) or null before choosing.
  String? get color => switch (controller.state?['color']) {
    'w' => 'White',
    'b' => 'Black',
    _ => controller.state?['auto_color'] == true ? 'Auto' : null,
  };
  String get mode => controller.state!['mode'] as String;
  int get depth => controller.state!['depth'] as int;
  double get delay => (controller.state!['delay'] as num).toDouble();
  bool get kingside => controller.state!['kingside'] as bool;
  bool get queenside => controller.state!['queenside'] as bool;
  bool get showArrows => controller.state?['show_arrows'] != false;
  String get arrowColor =>
      controller.state?['arrow_color'] as String? ?? '#c94a40';
  double get arrowThickness =>
      ((controller.state?['arrow_thickness'] as num?)?.toDouble() ?? 1.0)
          .clamp(0.6, 2.0)
          .toDouble();
  double get arrowOpacity =>
      ((controller.state?['arrow_opacity'] as num?)?.toDouble() ?? 0.8)
          .clamp(0.2, 1.0)
          .toDouble();
  String get arrowStyle =>
      controller.state?['arrow_style'] as String? ?? 'solid';
  int get arrowCount =>
      ((controller.state?['arrow_count'] as num?)?.toInt() ?? 3)
          .clamp(1, 3)
          .toInt();
  bool get humanize => controller.state?['humanize'] == true;
  double get humanDelayMin =>
      ((controller.state?['human_delay_min'] as num?)?.toDouble() ?? 0.8)
          .clamp(0.0, 15.0)
          .toDouble();
  double get humanDelayMax =>
      ((controller.state?['human_delay_max'] as num?)?.toDouble() ?? 3.0)
          .clamp(0.0, 15.0)
          .toDouble();
  double get humanPauseChance =>
      ((controller.state?['human_pause_chance'] as num?)?.toDouble() ?? 0.2)
          .clamp(0.0, 1.0)
          .toDouble();
  double get humanVariation =>
      ((controller.state?['human_variation'] as num?)?.toDouble() ?? 0.5)
          .clamp(0.0, 1.0)
          .toDouble();
  bool get eloGuard => controller.state?['elo_guard'] != false;
  String get timeControl {
    final value = controller.state?['time_control'];
    return const {'bullet', 'blitz', 'rapid', 'classical'}.contains(value)
        ? value as String
        : 'blitz';
  }

  int get streakGuard =>
      ((controller.state?['streak_guard'] as num?)?.toInt() ?? 6)
          .clamp(0, 20)
          .toInt();
  int get restAfterGames =>
      ((controller.state?['rest_after_games'] as num?)?.toInt() ?? 0)
          .clamp(0, 50)
          .toInt();
  double get restSeconds =>
      ((controller.state?['rest_seconds'] as num?)?.toDouble() ?? 30.0)
          .clamp(0.0, 120.0)
          .toDouble();
  Map<String, dynamic>? get performance {
    final value = controller.state?['performance'];
    return value is Map ? Map<String, dynamic>.from(value) : null;
  }

  bool get canPlay =>
      color != null &&
      controller.state!['game_result'] == null &&
      controller.state!['auto_mode'] != true &&
      controller.state!['busy'] != true &&
      controller.state!['engine_ready'] == true &&
      controller.state!['automation_ready'] == true;
  bool get autoMode => controller.state!['auto_mode'] == true;
  bool get canStartAuto =>
      canPlay && controller.state!['auto_available'] == true;
  Timer? hotkeys;
  List<StreamSubscription<ProcessSignal>> signals = const [];
  void toggleAuto() => setAuto(!autoMode);
  Future<void> setAuto(bool enabled) async {
    if (enabled ? !canStartAuto : !autoMode) return;
    if (enabled && Platform.isMacOS) await DesktopPlatform.focusBoard();
    if (!mounted) return;
    controller.command('set_auto', {'enabled': enabled});
  }

  void selectColor(String value) => controller.configure({
    'color': switch (value) {
      'White' => 'w',
      'Black' => 'b',
      _ => 'auto',
    },
  });
  void changeColor() {
    controller.command('stop');
    controller.configure({'color': null});
  }

  /// With Auto, a new game finds the color again instead of going back to the picker.
  void newGame() {
    if (controller.state?['auto_color'] != true) return changeColor();
    controller.command('stop');
    controller.configure({'color': 'auto'});
  }

  void refresh() {
    if (!mounted) return;
    setState(() {});
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _syncSetupWindow();
      if (!mounted) return;
      unawaited(
        _arrowOverlay.update(
          controller.state,
          isAndroid: controller.isAndroid,
          controller: controller,
        ),
      );
    });
  }

  void _syncSetupWindow() {
    if (!mounted || controller.isAndroid || controller.state == null) return;
    final enabled = _compactSetup;
    final box = setupKey.currentContext?.findRenderObject();
    final height = enabled && box is RenderBox && box.hasSize
        ? box.size.height.ceil().clamp(160, 600)
        : 160;
    if (setupWindow == enabled && setupHeight == height) return;
    setupWindow = enabled;
    setupHeight = height;
    DesktopPlatform.setupWindow(enabled, height: height).catchError((
      Object error,
      StackTrace stack,
    ) {
      setupWindow = null;
      FlutterError.reportError(
        FlutterErrorDetails(
          exception: error,
          stack: stack,
          context: ErrorDescription('switching the Stockfish setup window'),
        ),
      );
    });
  }

  @override
  void initState() {
    super.initState();
    controller = widget.controller ?? PilotController();
    _arrowOverlay = DesktopArrowOverlay();
    controller.addListener(refresh);
    controller.initialize();
    // Tests never reach the network.
    if (widget.controller == null &&
        !Platform.environment.containsKey('FLUTTER_TEST')) {
      // Wait a moment so the check never slows down startup.
      Future.delayed(const Duration(seconds: 5), () async {
        updateFailure = await controller.lastUpdateFailure();
        await controller.clearOldUpdates();
        return checkForUpdate();
      }).then((found) {
        if (mounted && found != null) {
          setState(() => update = found);
          // Never interrupt a move or Auto; the small notice is enough then.
          final idle =
              controller.state?['busy'] != true &&
              controller.state?['auto_mode'] != true;
          if (idle) showUpdate(found);
        }
      });
    }
    // Tests never take keys away from the machine they run on.
    if (!controller.isAndroid &&
        !Platform.environment.containsKey('FLUTTER_TEST')) {
      // Alt+Shift+P / A / S work while another window has the keyboard (native/runtime hotkeys.rs).
      hotkeys = Timer.periodic(const Duration(milliseconds: 100), (_) {
        if (!mounted || controller.state == null) return;
        // Stop always works. Play and Auto wait while a dialog is open (an update, the logs),
        // as the single keys do.
        final open = ModalRoute.of(context)?.isCurrent ?? true;
        for (final key in controller.takeHotkeys()) {
          switch (key) {
            case 'play':
              if (open) play(returnPointer: false);
            case 'auto':
              if (open || autoMode) toggleAuto();
            case 'stop':
              controller.command('stop');
          }
        }
      });
      // Wayland hides other windows' keys from apps, so a compositor key binding sends these.
      if (Platform.isLinux) {
        signals = [
          ProcessSignal.sigusr1.watch().listen((_) {
            if (mounted && controller.state != null) {
              play(returnPointer: false);
            }
          }),
          ProcessSignal.sigusr2.watch().listen((_) {
            if (mounted && controller.state != null) toggleAuto();
          }),
        ];
      }
    }
    lifecycle = AppLifecycleListener(
      onExitRequested: () async {
        if (controller.isAndroid) return AppExitResponse.exit;
        await _arrowOverlay.hide(controller: controller);
        controller.command('stop');
        try {
          await controller.close();
          return AppExitResponse.exit;
        } catch (error, stack) {
          controller.error = 'Cannot close HxEgine: $error';
          refresh();
          FlutterError.reportError(
            FlutterErrorDetails(
              exception: error,
              stack: stack,
              context: ErrorDescription('waiting for native shutdown'),
            ),
          );
          return AppExitResponse.cancel;
        }
      },
    );
  }

  @override
  void dispose() {
    hotkeys?.cancel();
    for (final signal in signals) {
      signal.cancel();
    }
    lifecycle.dispose();
    controller.removeListener(refresh);
    unawaited(_arrowOverlay.hide(controller: controller));
    if (widget.controller == null) controller.dispose();
    super.dispose();
  }

  bool get busy => controller.state!['busy'] == true;
  bool get _showSetup {
    if (controller.isAndroid) {
      return controller.setupAttempted &&
          controller.state!['engine_ready'] != true;
    }
    return controller.state!['download'] != null ||
        busy && _setupOperation ||
        controller.setupAttempted &&
            (controller.state!['engine_ready'] != true ||
                !controller.isAndroid &&
                    controller.state!['capture_ready'] != true) ||
        controller.error != null && controller.state!['capture_ready'] != true;
  }

  bool get _compactSetup =>
      !controller.isAndroid &&
      _showSetup &&
      (controller.state!['engine_ready'] != true || busy && _setupOperation);

  /// Engine and capture setup take over the window; the Maia check does not.
  bool get _setupOperation {
    final operation = controller.state!['operation'] as String? ?? '';
    return operation.startsWith('initialize') &&
        operation != 'initialize_human';
  }

  Widget _header() => SizedBox(
    height: controller.isAndroid ? 48 : 40,
    child: Row(
      children: [
        SizedBox(
          width: controller.isAndroid ? 48 : 40,
          child: color == null
              ? null
              : IconButton(
                  tooltip: 'Back to the color screen (Esc)',
                  onPressed: changeColor,
                  icon: const Icon(Icons.arrow_back, size: 20),
                  padding: EdgeInsets.zero,
                ),
        ),
        const Expanded(
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                HxBrandMark(size: 18),
                SizedBox(width: 8),
                Text(
                  'HxEgine',
                  style: TextStyle(
                    color: HxPalette.text,
                    fontSize: 21,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.1,
                  ),
                ),
              ],
            ),
          ),
        ),
        SizedBox(
          width: controller.isAndroid ? 48 : 40,
          child: IconButton(
            tooltip: controller.isAndroid ? 'Help and logs' : 'Shortcuts',
            icon: Icon(
              controller.isAndroid
                  ? Icons.help_outline
                  : Icons.keyboard_outlined,
              size: 22,
            ),
            padding: EdgeInsets.zero,
            onPressed: () => showDialog<void>(
              context: context,
              builder: (_) => AlertDialog(
                scrollable: true,
                title: Text(
                  controller.isAndroid
                      ? 'Phone controls'
                      : 'Keyboard shortcuts',
                ),
                content: Text(
                  controller.isAndroid
                      ? 'Choose your color (Auto finds it from the board), enable touch control, then share your entire display.\n\nSwitch to the board and tap the floating bubble for Play, Auto and Stop. The small W / B / Auto button in the panel switches your color between moves. Drag the bubble or panel header to move it away from the board.\n\nThe Arrows button toggles live move arrows and percentages over the board. Record screen in the floating panel or this dashboard saves the shared display, arrows and controls to Movies/HxEgine; Share recording sends the latest clip to another app. Start Play or Auto on your turn. Tap Stop to pause; opening this dashboard also pauses moves.'
                      : 'Color screen\nF — find my color from the board (Auto)\nW / B — White / Black\nD / C — drag / click moves\n↑ / ↓ — screenshot delay\n\nWhile playing\nP — play next move\nA — Auto play on / off (start on your turn)\nK / Q — kingside / queenside castling\nEsc — stop and go back to the color screen\n\nAnywhere\n← / → — depth (Stockfish) or rating (Maia); type any exact Elo from 100 to 3500\n\nLive move arrows draw over the board while enabled.\n\nWithout clicking HxEgine first\n${Platform.isMacOS ? '⌥⇧P / ⌥⇧A / ⌥⇧S' : 'Alt+Shift+P / A / S'} — play next move / Auto on or off / stop${controller.hotkeyProblem == null ? '' : '\n\n${controller.hotkeyProblem}'}',
                ),
                actions: [
                  TextButton(
                    onPressed: () => showDialog<void>(
                      context: context,
                      builder: (_) => DiagnosticsDialog(controller: controller),
                    ),
                    child: const Text('Diagnostics / logs'),
                  ),
                  TextButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: const Text('Close'),
                  ),
                ],
              ),
            ),
          ),
        ),
        if (controller.isAndroid)
          IconButton(
            tooltip: 'Stop sharing and exit',
            onPressed: () => controller.platformAction('exit'),
            icon: const Icon(Icons.close, size: 22),
          ),
      ],
    ),
  );

  Widget _setup() {
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncSetupWindow());
    final download = controller.state!['download'] as Map?;
    final engineReady = controller.state!['engine_ready'] == true;
    return Card(
      key: setupKey,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              controller.error != null
                  ? 'Setup needs attention'
                  : engineReady
                  ? 'Preparing screen capture'
                  : 'Preparing Stockfish',
              style: const TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: HxPalette.text,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              controller.error ??
                  download?['stage'] as String? ??
                  controller.state!['status'] as String,
              style: const TextStyle(
                color: HxPalette.textSecondary,
                fontSize: 13,
                height: 1.35,
              ),
            ),
            if (download != null) ...[
              if (download['cpu'] != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    download['cpu'] as String,
                    style: const TextStyle(
                      fontSize: 12,
                      color: HxPalette.textMuted,
                    ),
                  ),
                ),
              const SizedBox(height: 12),
              LinearProgressIndicator(
                value:
                    download['total'] is num && (download['total'] as num) > 0
                    ? ((download['downloaded'] as num? ?? 0) /
                              (download['total'] as num))
                          .clamp(0, 1)
                          .toDouble()
                    : null,
              ),
              const SizedBox(height: 8),
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 12,
                children: [
                  if (download['total'] != null)
                    Text(
                      '${((download['downloaded'] as num? ?? 0) / 1048576).toStringAsFixed(1)} / ${((download['total'] as num) / 1048576).toStringAsFixed(1)} MB',
                      style: const TextStyle(
                        fontSize: 12,
                        color: HxPalette.textSecondary,
                        fontFeatures: [FontFeature.tabularFigures()],
                      ),
                    ),
                  if (download['bytes_per_second'] case final num speed)
                    Text(
                      '${(speed / 1048576).toStringAsFixed(1)} MB/s',
                      style: const TextStyle(
                        fontSize: 12,
                        color: HxPalette.textSecondary,
                        fontFeatures: [FontFeature.tabularFigures()],
                      ),
                    ),
                  if (download['total'] is num &&
                      (download['total'] as num) > 0)
                    Text(
                      '${(((download['downloaded'] as num? ?? 0) / (download['total'] as num)) * 100).clamp(0, 100).round()}%',
                      style: const TextStyle(
                        fontSize: 12,
                        color: HxPalette.textSecondary,
                        fontFeatures: [FontFeature.tabularFigures()],
                      ),
                    ),
                ],
              ),
            ] else if (busy) ...[
              const SizedBox(height: 12),
              const LinearProgressIndicator(),
            ],
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerRight,
              child: OutlinedButton(
                onPressed: busy
                    ? () => controller.command('stop')
                    : () => controller.command(
                        engineReady ? 'initialize_capture' : 'initialize',
                      ),
                child: Text(busy ? 'Cancel' : 'Try again'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _enablePhoneTouch() async {
    final allowed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Touch control for chess moves'),
        content: const SingleChildScrollView(
          child: Text(
            'HxEgine uses Android Accessibility to tap and drag chess pieces when you start Play or Auto. '
            'The touch service does not read accessibility window text.\n\n'
            'Screen sharing is a separate permission. Captured images are processed on your device. '
            'Stop pauses moves; Exit also ends screen sharing.\n\n'
            'Continue to Android settings, then choose HxEgine touch control. You can disable it there at any time.',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Continue'),
          ),
        ],
      ),
    );
    if (allowed == true && mounted) {
      await controller.platformAction('enableTouch');
    }
  }

  Widget _phoneSetup() {
    final touch = controller.platformState?['touch'] == true;
    final sharing = controller.platformState?['capture'] == true;
    final ready = sharing && controller.state!['capture_ready'] == true;
    final preparing =
        busy && controller.state!['operation'] == 'initialize_capture';
    final failure =
        controller.platformState?['error'] as String? ?? controller.error;
    final recording = controller.platformState?['recording'] == true;
    final saving = controller.platformState?['recording_saving'] == true;
    final saved = controller.platformState?['recording_saved'] as String?;
    final recordError = controller.platformState?['recording_error'] as String?;
    final shareable = controller.platformState?['recording_shareable'] == true;
    final elapsed =
        (controller.platformState?['recording_elapsed_ms'] as num?)?.toInt() ??
        0;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              !touch
                  ? 'Enable touch control'
                  : ready
                  ? 'Ready for your board'
                  : preparing
                  ? 'Preparing screen capture'
                  : sharing
                  ? 'Restart screen sharing'
                  : 'Share your board',
              style: const TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: HxPalette.text,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              !touch
                  ? 'Allow HxEgine to tap and drag chess pieces. Turn on HxEgine touch control in Android Accessibility.'
                  : ready
                  ? 'Switch to your board. Use the movable bubble for Play, Auto and Stop.'
                  : preparing
                  ? 'Checking the shared display and board detector…'
                  : sharing
                  ? failure ?? 'Capture is not ready. Restart sharing to reconnect your display.'
                  : 'Share your entire display so HxEgine can read the board. Allow notifications for visible Stop and Exit controls while sharing.',
              style: const TextStyle(
                fontSize: 13,
                color: HxPalette.textSecondary,
                height: 1.4,
              ),
            ),
            const SizedBox(height: 10),
            if (!touch) ...[
              OutlinedButton(
                onPressed: _enablePhoneTouch,
                child: const Text('Open accessibility settings'),
              ),
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: const Text(
                  "Can't enable touch control?",
                  style: TextStyle(fontSize: 13),
                ),
                children: [
                  const Text(
                    'If Android shows “Restricted setting”, open HxEgine App info, tap the three-dot menu, '
                    'and choose Allow restricted settings if you trust this installation. '
                    'If the menu is missing, open Settings → Apps → App management (or See all apps) → HxEgine yourself. '
                    'Some phones hide this menu when App info is opened from a shortcut. '
                    'Then return to Accessibility and enable HxEgine touch control.\n\n'
                    'The option varies by phone and may be unavailable on managed devices. '
                    'HxEgine cannot enable this permission for you.',
                    style: TextStyle(
                      fontSize: 13,
                      color: HxPalette.textSecondary,
                      height: 1.4,
                    ),
                  ),
                  TextButton.icon(
                    onPressed: () => controller.platformAction('appInfo'),
                    icon: const Icon(Icons.info_outline),
                    label: const Text('Open HxEgine App info'),
                  ),
                ],
              ),
            ] else ...[
              const Text(
                'Touch control enabled',
                style: TextStyle(fontSize: 12, color: HxPalette.success),
              ),
              const SizedBox(height: 6),
              OutlinedButton(
                onPressed: preparing
                    ? null
                    : () async {
                        if (sharing) {
                          await controller.platformAction('stopCapture');
                        }
                        if (!sharing || !ready) {
                          await controller.platformAction('startCapture');
                        }
                      },
                child: Text(
                  sharing
                      ? ready
                            ? 'Stop screen sharing'
                            : 'Restart screen sharing'
                      : 'Share entire display',
                ),
              ),
              if (sharing) ...[
                const SizedBox(height: 8),
                OutlinedButton(
                  key: const Key('android-record'),
                  onPressed: saving
                      ? null
                      : () => controller.platformAction(
                          recording ? 'stopRecording' : 'startRecording',
                        ),
                  child: Text(
                    recording
                        ? 'Stop recording · ${_recordingClock(elapsed)}'
                        : saving
                        ? 'Saving recording…'
                        : 'Record screen',
                  ),
                ),
                if (recording) ...[
                  const SizedBox(height: 6),
                  const Text(
                    'Recording includes the shared display, arrows and floating controls. Stop here or from the floating panel.',
                    style: TextStyle(
                      fontSize: 12,
                      color: HxPalette.textSecondary,
                      height: 1.35,
                    ),
                  ),
                ],
              ],
              if (recordError != null) ...[
                const SizedBox(height: 8),
                Text(
                  recordError,
                  style: const TextStyle(
                    fontSize: 12,
                    color: HxPalette.error,
                    height: 1.35,
                  ),
                ),
              ],
              if (saved != null) ...[
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        saved,
                        style: const TextStyle(
                          fontSize: 12,
                          color: HxPalette.textSecondary,
                          height: 1.35,
                        ),
                      ),
                    ),
                    if (shareable) ...[
                      const SizedBox(width: 8),
                      OutlinedButton(
                        key: const Key('android-share-recording'),
                        onPressed: () =>
                            controller.platformAction('shareRecording'),
                        child: const Text('Share recording'),
                      ),
                    ],
                  ],
                ),
              ],
            ],
          ],
        ),
      ),
    );
  }

  Widget _checkbox(
    String label,
    bool value,
    ValueChanged<bool>? changed, {
    Key? key,
  }) => CheckboxListTile(
    key: key,
    title: Text(
      label,
      style: const TextStyle(fontSize: 14, color: HxPalette.text),
    ),
    value: value,
    onChanged: changed == null ? null : (value) => changed(value!),
    controlAffinity: ListTileControlAffinity.leading,
    contentPadding: EdgeInsets.zero,
    dense: true,
    visualDensity: controller.isAndroid
        ? VisualDensity.standard
        : const VisualDensity(horizontal: -4, vertical: -4),
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(5)),
  );

  bool get maia => controller.state!['engine'] == 'maia';
  int get rating => (controller.state!['rating'] as num?)?.toInt() ?? 1500;
  String _ratingLabel(int value) => '$value';

  Widget _engineControl() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      SegmentedButton<String>(
        style: SegmentedButton.styleFrom(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
          minimumSize: Size(0, controller.isAndroid ? 44 : 40),
        ),
        showSelectedIcon: false,
        segments: const [
          ButtonSegment(
            value: 'stockfish',
            label: Text('Stockfish'),
            tooltip: 'Plays the strongest move',
          ),
          ButtonSegment(
            value: 'maia',
            label: Text('Maia'),
            tooltip: 'Plays like a human at the chosen rating',
          ),
        ],
        selected: {maia ? 'maia' : 'stockfish'},
        onSelectionChanged: (value) =>
            controller.configure({'engine': value.single}),
      ),
      const SizedBox(height: 10),
      Text(
        maia ? 'Maia rating:' : 'Stockfish Depth:',
        style: const TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w500,
          color: HxPalette.textSecondary,
        ),
      ),
      SizedBox(
        height: controller.isAndroid ? 44 : 30,
        child: maia
            ? Slider(
                key: const Key('rating-slider'),
                padding: const EdgeInsets.symmetric(horizontal: 8),
                min: ratingSliderMin.toDouble(),
                max: ratingSliderMax.toDouble(),
                divisions: 24,
                value: rating
                    .clamp(ratingSliderMin, ratingSliderMax)
                    .toDouble(),
                semanticFormatterCallback: (value) => 'Rating ${value.round()}',
                onChanged: (value) =>
                    controller.configure({'rating': value.round()}),
              )
            : Slider(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                min: controller.isAndroid ? 8 : 10,
                max: 30,
                divisions: controller.isAndroid ? 22 : 20,
                value: depth.toDouble(),
                semanticFormatterCallback: (value) => 'Depth ${value.round()}',
                onChanged: (value) =>
                    controller.configure({'depth': value.round()}),
              ),
      ),
      Text(
        maia ? 'Plays like: ${_ratingLabel(rating)}' : 'Depth: $depth',
        textAlign: TextAlign.center,
        style: const TextStyle(
          fontSize: 12,
          color: HxPalette.textSecondary,
          fontFeatures: [FontFeature.tabularFigures()],
        ),
      ),
      if (maia) ...[
        const SizedBox(height: 8),
        _RatingField(
          value: rating,
          onApply: (value) => controller.configure({'rating': value}),
        ),
        const SizedBox(height: 6),
        _maiaStatus(),
      ],
    ],
  );

  /// Shown only while Maia is not ready: first-use download, checking, or a retry.
  Widget _maiaStatus() {
    final human = controller.state!['human'] as Map? ?? const {};
    if (human['ready'] == true) return const SizedBox.shrink();
    final progress = controller.humanProgress;
    final size = ((human['size'] as num?) ?? 0) / 1048576;
    final failed =
        controller.humanError ??
        (!busy && progress == null && controller.error != null
            ? 'Maia could not be set up.'
            : null);
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (progress != null) ...[
            LinearProgressIndicator(value: progress),
            const SizedBox(height: 4),
          ],
          Row(
            children: [
              Expanded(
                child: Text(
                  failed ??
                      (progress != null
                          ? 'Downloading Maia: ${(progress * size).toStringAsFixed(1)} / ${size.toStringAsFixed(1)} MB'
                          : 'Preparing Maia (one-time ${size.round()} MB download)...'),
                  style: TextStyle(
                    fontSize: 12,
                    color: failed != null
                        ? Theme.of(context).colorScheme.error
                        : HxPalette.textSecondary,
                  ),
                ),
              ),
              if (failed != null)
                TextButton(
                  onPressed: controller.retryHuman,
                  child: const Text('Try again'),
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _delayControl() => Wrap(
    alignment: WrapAlignment.spaceBetween,
    crossAxisAlignment: WrapCrossAlignment.center,
    spacing: 12,
    runSpacing: 8,
    children: [
      const Text(
        'Screenshot delay',
        style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
      ),
      DecoratedBox(
        decoration: BoxDecoration(
          color: HxPalette.surfaceRaised,
          border: Border.all(color: HxPalette.border),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            IconButton(
              tooltip: 'Decrease screenshot delay',
              icon: const Icon(Icons.remove, size: 16),
              visualDensity: controller.isAndroid
                  ? VisualDensity.standard
                  : VisualDensity.compact,
              onPressed: delay <= 0
                  ? null
                  : () => controller.configure({
                      'delay': ((delay * 10).round() - 1) / 10,
                    }),
            ),
            Text(
              '${delay.toStringAsFixed(1)} s',
              style: const TextStyle(
                fontSize: 13,
                color: HxPalette.text,
                fontFeatures: [FontFeature.tabularFigures()],
              ),
            ),
            IconButton(
              tooltip: 'Increase screenshot delay',
              icon: const Icon(Icons.add, size: 16),
              visualDensity: controller.isAndroid
                  ? VisualDensity.standard
                  : VisualDensity.compact,
              onPressed: delay >= 1
                  ? null
                  : () => controller.configure({
                      'delay': ((delay * 10).round() + 1) / 10,
                    }),
            ),
          ],
        ),
      ),
    ],
  );

  Widget _moveStatus() {
    final result = controller.state!['game_result'] as String?;
    final error = controller.error;
    final invalidPosition =
        error != null &&
        (error.contains('Unsupported position') ||
            error.contains('King can be captured') ||
            error.contains('Invalid FEN') ||
            error.contains('Expected one king'));
    final controlsOverlap =
        error != null &&
        error.contains('Move floating controls outside the chessboard');
    final accent = error != null
        ? HxPalette.error
        : result != null
        ? HxPalette.success
        : HxPalette.textSecondary;
    final title = error != null
        ? invalidPosition
              ? 'Check the board position'
              : controlsOverlap
              ? 'Move floating controls off the board'
              : 'Move could not be completed'
        : switch (result) {
            'checkmate' => 'Checkmate!',
            'stalemate' => 'Draw by stalemate',
            'game_over' => 'Game over',
            _ => controller.state!['status'] as String,
          };
    final move = (controller.state!['analysis'] as Map?)?['best_move'];
    final icon = error != null
        ? Icons.info_outline
        : result == 'checkmate'
        ? Icons.emoji_events_outlined
        : result != null
        ? Icons.flag_outlined
        : Icons.play_circle_outline;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: HxPalette.surfaceRaised,
        border: Border.all(
          color: error != null
              ? HxPalette.error.withValues(alpha: 0.42)
              : HxPalette.border,
        ),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 28,
                height: 28,
                decoration: BoxDecoration(
                  color: accent.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Icon(icon, color: accent, size: 17),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    title,
                    style: TextStyle(
                      fontSize: result != null ? 15 : 13,
                      color: error != null || result != null
                          ? accent
                          : HxPalette.text,
                      fontWeight: result != null || error != null
                          ? FontWeight.w600
                          : FontWeight.w500,
                      height: 1.3,
                    ),
                  ),
                ),
              ),
            ],
          ),
          if (error != null || result != null) ...[
            const SizedBox(height: 10),
            Text(
              error != null
                  ? invalidPosition
                        ? 'Make sure the board is fully visible and your selected color is correct, then try Play again.'
                        : controlsOverlap
                        ? 'Drag the floating bubble or panel to an empty area outside the chessboard, then try Play again.'
                        : 'Check the board before trying Play again. Your settings are unchanged.'
                  : move != null
                  ? 'Move played: $move'
                  : 'This game has finished.',
              style: const TextStyle(
                fontSize: 12,
                color: HxPalette.textSecondary,
                height: 1.4,
              ),
            ),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerRight,
              child: error != null
                  ? TextButton(
                      onPressed: () => showDialog<void>(
                        context: context,
                        builder: (_) => AlertDialog(
                          title: const Text('Move details'),
                          scrollable: true,
                          content: SelectableText(error),
                          actions: [
                            TextButton(
                              onPressed: () => Navigator.of(context).pop(),
                              child: const Text('Close'),
                            ),
                          ],
                        ),
                      ),
                      child: const Text('Details'),
                    )
                  : OutlinedButton(
                      onPressed: newGame,
                      child: const Text('New game'),
                    ),
            ),
          ],
        ],
      ),
    );
  }

  static const _arrowPresets = <(String, String)>[
    ('#c94a40', 'Brick'),
    ('#f0a39a', 'Rose'),
    ('#e8b56c', 'Amber'),
    ('#94c7a4', 'Sage'),
    ('#7fb2e5', 'Sky'),
    ('#d6b8e8', 'Lilac'),
    ('#f6eae7', 'Chalk'),
  ];

  Future<void> _customArrowColor() async {
    final picked = await showDialog<String>(
      context: context,
      builder: (_) => _ArrowColorDialog(initial: arrowColor),
    );
    if (picked != null) controller.configure({'arrow_color': picked});
  }

  Widget _arrowStyleTile() => ExpansionTile(
    key: const Key('arrow-style-tile'),
    tilePadding: EdgeInsets.zero,
    childrenPadding: const EdgeInsets.only(bottom: 8),
    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
    shape: const Border(),
    collapsedShape: const Border(),
    backgroundColor: Colors.transparent,
    collapsedBackgroundColor: Colors.transparent,
    dense: true,
    title: const Text(
      'Arrow style',
      style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
    ),
    subtitle: Text(
      '$arrowCount ${arrowCount == 1 ? 'arrow' : 'arrows'} · ${switch (arrowStyle) {
        'dashed' => 'Dashed',
        'outline' => 'Outline',
        _ => 'Solid',
      }} · ${(arrowOpacity * 100).round()}%',
      style: const TextStyle(fontSize: 11.5, color: HxPalette.textMuted),
    ),
    children: [
      const SizedBox(height: 2),
      Row(
        children: [
          const Expanded(
            child: Text(
              'Candidates',
              style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
            ),
          ),
          SegmentedButton<int>(
            key: const Key('arrow-count'),
            showSelectedIcon: false,
            style: SegmentedButton.styleFrom(
              minimumSize: const Size(0, 36),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            ),
            segments: const [
              ButtonSegment(value: 1, label: Text('1'), tooltip: 'Best move'),
              ButtonSegment(value: 2, label: Text('2'), tooltip: 'Top two'),
              ButtonSegment(value: 3, label: Text('3'), tooltip: 'Top three'),
            ],
            selected: {arrowCount},
            onSelectionChanged: (value) =>
                controller.configure({'arrow_count': value.single}),
          ),
        ],
      ),
      const SizedBox(height: 8),
      const Text(
        'Line style',
        style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
      ),
      const SizedBox(height: 4),
      SegmentedButton<String>(
        key: const Key('arrow-style-select'),
        showSelectedIcon: false,
        style: SegmentedButton.styleFrom(
          minimumSize: const Size(0, 38),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
        ),
        segments: const [
          ButtonSegment(
            value: 'solid',
            label: FittedBox(child: Text('Solid')),
          ),
          ButtonSegment(
            value: 'dashed',
            label: FittedBox(child: Text('Dashed')),
          ),
          ButtonSegment(
            value: 'outline',
            label: FittedBox(child: Text('Outline')),
          ),
        ],
        selected: {
          const {'solid', 'dashed', 'outline'}.contains(arrowStyle)
              ? arrowStyle
              : 'solid',
        },
        onSelectionChanged: (value) =>
            controller.configure({'arrow_style': value.single}),
      ),
      const SizedBox(height: 8),
      Row(
        children: [
          const Expanded(
            child: Text(
              'Thickness',
              style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
            ),
          ),
          Text(
            '${arrowThickness.toStringAsFixed(1)}×',
            style: const TextStyle(
              fontSize: 12,
              color: HxPalette.textSecondary,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
      Slider(
        key: const Key('arrow-thickness'),
        min: 0.6,
        max: 2.0,
        divisions: 14,
        value: arrowThickness,
        label: '${arrowThickness.toStringAsFixed(1)}×',
        semanticFormatterCallback: (value) =>
            'Arrow thickness ${value.toStringAsFixed(1)}',
        onChanged: (value) => controller.configure({
          'arrow_thickness': (value * 10).round() / 10,
        }),
      ),
      Row(
        children: [
          const Expanded(
            child: Text(
              'Opacity',
              style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
            ),
          ),
          Text(
            '${(arrowOpacity * 100).round()}%',
            style: const TextStyle(
              fontSize: 12,
              color: HxPalette.textSecondary,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
      Slider(
        key: const Key('arrow-opacity'),
        min: 0.2,
        max: 1.0,
        divisions: 8,
        value: arrowOpacity,
        label: '${(arrowOpacity * 100).round()}%',
        semanticFormatterCallback: (value) =>
            'Arrow opacity ${(value * 100).round()} percent',
        onChanged: (value) =>
            controller.configure({'arrow_opacity': (value * 10).round() / 10}),
      ),
      const SizedBox(height: 4),
      const Text(
        'Color',
        style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
      ),
      const SizedBox(height: 8),
      Wrap(
        spacing: 10,
        runSpacing: 10,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          for (final (hex, name) in _arrowPresets)
            Tooltip(
              message: name,
              child: Semantics(
                button: true,
                selected: arrowColor.toLowerCase() == hex,
                label: 'Arrow color $name',
                child: InkWell(
                  key: Key('arrow-color-${hex.substring(1)}'),
                  customBorder: const CircleBorder(),
                  onTap: () => controller.configure({'arrow_color': hex}),
                  child: Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: _hexColor(hex),
                      border: Border.all(
                        color: arrowColor.toLowerCase() == hex
                            ? HxPalette.text
                            : HxPalette.borderStrong,
                        width: arrowColor.toLowerCase() == hex ? 2.5 : 1,
                      ),
                    ),
                    child: arrowColor.toLowerCase() == hex
                        ? Icon(
                            Icons.check,
                            size: 18,
                            color: _hexColor(hex).computeLuminance() > 0.5
                                ? HxPalette.background
                                : HxPalette.text,
                          )
                        : null,
                  ),
                ),
              ),
            ),
          Tooltip(
            message: 'Custom arrow color',
            child: InkWell(
              key: const Key('arrow-color-custom'),
              customBorder: const CircleBorder(),
              onTap: _customArrowColor,
              child: Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: HxPalette.surfaceHigh,
                  border: Border.all(color: HxPalette.borderStrong),
                ),
                child: const Icon(
                  Icons.colorize_outlined,
                  size: 17,
                  color: HxPalette.textSecondary,
                ),
              ),
            ),
          ),
        ],
      ),
    ],
  );

  Widget _humanLikeTile() => ExpansionTile(
    key: const Key('human-like-tile'),
    tilePadding: EdgeInsets.zero,
    childrenPadding: const EdgeInsets.only(bottom: 8),
    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
    shape: const Border(),
    collapsedShape: const Border(),
    backgroundColor: Colors.transparent,
    collapsedBackgroundColor: Colors.transparent,
    dense: true,
    title: const Text(
      'Human-like play',
      style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
    ),
    subtitle: Text(
      humanize
          ? '${humanDelayMin.toStringAsFixed(1)}–${humanDelayMax.toStringAsFixed(1)} s · ${(humanPauseChance * 100).round()}% pause · ${(humanVariation * 100).round()}% variation'
          : 'Off',
      style: const TextStyle(fontSize: 11.5, color: HxPalette.textMuted),
    ),
    children: [
      Tooltip(
        message: 'Add a randomized think delay, occasional pause and less robotic pointer/touch timing',
        child: _checkbox(
          'Human-like timing',
          humanize,
          (value) => controller.configure({'humanize': value}),
          key: const Key('humanize-toggle'),
        ),
      ),
      if (humanize) ...[
        Row(
          children: [
            const Expanded(
              child: Text(
                'Think delay',
                style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
              ),
            ),
            Text(
              '${humanDelayMin.toStringAsFixed(1)}–${humanDelayMax.toStringAsFixed(1)} s',
              style: const TextStyle(
                fontSize: 12,
                color: HxPalette.textSecondary,
                fontFeatures: [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ),
        RangeSlider(
          key: const Key('human-delay-range'),
          min: 0,
          max: 15,
          divisions: 30,
          values: RangeValues(humanDelayMin, humanDelayMax),
          labels: RangeLabels(
            '${humanDelayMin.toStringAsFixed(1)} s',
            '${humanDelayMax.toStringAsFixed(1)} s',
          ),
          semanticFormatterCallback: (value) =>
              'Think delay ${value.toStringAsFixed(1)} seconds',
          onChanged: (value) => controller.configure({
            'human_delay_min': (value.start * 2).round() / 2,
            'human_delay_max': (value.end * 2).round() / 2,
          }),
        ),
        Row(
          children: [
            const Expanded(
              child: Text(
                'Occasional pause chance',
                style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
              ),
            ),
            Text(
              '${(humanPauseChance * 100).round()}%',
              style: const TextStyle(
                fontSize: 12,
                color: HxPalette.textSecondary,
                fontFeatures: [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ),
        Slider(
          key: const Key('human-pause'),
          min: 0,
          max: 1,
          divisions: 20,
          value: humanPauseChance,
          label: '${(humanPauseChance * 100).round()}%',
          semanticFormatterCallback: (value) =>
              'Pause chance ${(value * 100).round()} percent',
          onChanged: (value) => controller.configure({
            'human_pause_chance': (value * 20).round() / 20,
          }),
        ),
        Row(
          children: [
            const Expanded(
              child: Text(
                'Pointer and touch variation',
                style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
              ),
            ),
            Text(
              '${(humanVariation * 100).round()}%',
              style: const TextStyle(
                fontSize: 12,
                color: HxPalette.textSecondary,
                fontFeatures: [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ),
        Slider(
          key: const Key('human-variation'),
          min: 0,
          max: 1,
          divisions: 20,
          value: humanVariation,
          label: '${(humanVariation * 100).round()}%',
          semanticFormatterCallback: (value) =>
              'Movement variation ${(value * 100).round()} percent',
          onChanged: (value) => controller.configure({
            'human_variation': (value * 20).round() / 20,
          }),
        ),
      ],
      Tooltip(
        message: 'Keep move quality near the chosen target Elo instead of drifting above it',
        child: _checkbox(
          'Performance guard (IPR)',
          eloGuard,
          (value) => controller.configure({'elo_guard': value}),
          key: const Key('elo-guard-toggle'),
        ),
      ),
      const SizedBox(height: 4),
      const Text(
        'Time control',
        style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
      ),
      const SizedBox(height: 4),
      SegmentedButton<String>(
        key: const Key('time-control-select'),
        showSelectedIcon: false,
        style: SegmentedButton.styleFrom(
          minimumSize: const Size(0, 36),
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 4),
        ),
        segments: const [
          ButtonSegment(
            value: 'bullet',
            label: FittedBox(child: Text('Bullet')),
          ),
          ButtonSegment(
            value: 'blitz',
            label: FittedBox(child: Text('Blitz')),
          ),
          ButtonSegment(
            value: 'rapid',
            label: FittedBox(child: Text('Rapid')),
          ),
          ButtonSegment(
            value: 'classical',
            label: FittedBox(child: Text('Classical')),
          ),
        ],
        selected: {timeControl},
        onSelectionChanged: (value) =>
            controller.configure({'time_control': value.single}),
      ),
      const SizedBox(height: 8),
      Row(
        children: [
          const Expanded(
            child: Text(
              'Strong-move streak guard',
              style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
            ),
          ),
          Text(
            streakGuard == 0 ? 'Off' : '$streakGuard moves',
            style: const TextStyle(
              fontSize: 12,
              color: HxPalette.textSecondary,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
      Slider(
        key: const Key('streak-guard'),
        min: 0,
        max: 20,
        divisions: 20,
        value: streakGuard.toDouble(),
        label: streakGuard == 0 ? 'Off' : '$streakGuard',
        semanticFormatterCallback: (value) =>
            'Streak guard ${value.round() == 0 ? 'off' : '${value.round()} moves'}',
        onChanged: (value) =>
            controller.configure({'streak_guard': value.round()}),
      ),
      Row(
        children: [
          const Expanded(
            child: Text(
              'Take a break after games',
              style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
            ),
          ),
          Text(
            restAfterGames == 0 ? 'Off' : '$restAfterGames games',
            style: const TextStyle(
              fontSize: 12,
              color: HxPalette.textSecondary,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
      Slider(
        key: const Key('rest-after-games'),
        min: 0,
        max: 50,
        divisions: 50,
        value: restAfterGames.toDouble(),
        label: restAfterGames == 0 ? 'Off' : '$restAfterGames',
        semanticFormatterCallback: (value) =>
            'Rest after ${value.round() == 0 ? 'never' : '${value.round()} games'}',
        onChanged: (value) =>
            controller.configure({'rest_after_games': value.round()}),
      ),
      Row(
        children: [
          const Expanded(
            child: Text(
              'Break length',
              style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
            ),
          ),
          Text(
            '${restSeconds.round()} s',
            style: const TextStyle(
              fontSize: 12,
              color: HxPalette.textSecondary,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
      Slider(
        key: const Key('rest-seconds'),
        min: 0,
        max: 120,
        divisions: 24,
        value: restSeconds,
        label: '${restSeconds.round()} s',
        semanticFormatterCallback: (value) =>
            'Break length ${value.round()} seconds',
        onChanged: (value) =>
            controller.configure({'rest_seconds': value.round().toDouble()}),
      ),
      if (performance != null &&
          (performance!['moves'] as num? ?? 0).toInt() > 0) ...[
        const SizedBox(height: 4),
        Text(
          'Performance · ${(performance!['accuracy'] as num? ?? 0).toStringAsFixed(1)}% accuracy'
          ' · IPR ${(performance!['ipr'] as num? ?? 0).round()}'
          ' · effective Elo ${(performance!['effective_elo'] as num? ?? 0).round()}',
          key: const Key('human-performance'),
          textAlign: TextAlign.center,
          style: const TextStyle(
            fontSize: 11.5,
            color: HxPalette.textMuted,
            fontFeatures: [FontFeature.tabularFigures()],
          ),
        ),
      ],
    ],
  );

  Widget _controls() => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (color == null) ...[
            const Text(
              'Select Your Color:',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w500,
                color: HxPalette.textSecondary,
              ),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: Tooltip(
                    message: 'Find your color from the board when you press Play (F)',
                    child: FilledButton(
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(0, 44),
                      ),
                      onPressed: () => selectColor('Auto'),
                      child: const FittedBox(child: Text('Auto')),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Tooltip(
                    message: 'Play as White (W)',
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 44),
                        backgroundColor: HxPalette.surfaceRaised,
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                      ),
                      onPressed: () => selectColor('White'),
                      child: const FittedBox(child: Text('White')),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Tooltip(
                    message: 'Play as Black (B)',
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 44),
                        backgroundColor: HxPalette.surfaceRaised,
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                      ),
                      onPressed: () => selectColor('Black'),
                      child: const FittedBox(child: Text('Black')),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 18),
            _engineControl(),
            const Divider(height: 26),
            _delayControl(),
            const SizedBox(height: 16),
            const Text(
              'Move Mode:',
              style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
            ),
            const SizedBox(height: 8),
            SegmentedButton<String>(
              style: SegmentedButton.styleFrom(
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
                minimumSize: const Size(0, 40),
              ),
              segments: const [
                ButtonSegment(value: 'drag', label: Text('Drag')),
                ButtonSegment(value: 'click', label: Text('Click')),
              ],
              selected: {mode},
              onSelectionChanged: (value) =>
                  controller.configure({'mode': value.single}),
            ),
            const SizedBox(height: 14),
            Tooltip(
              message: controller.isAndroid
                  ? 'Draw live Stockfish or Maia move arrows with percentages over the shared board'
                  : 'Draw live Stockfish or Maia move arrows with percentages over the board',
              child: _checkbox(
                'Live move arrows',
                showArrows,
                (value) => controller.command('set_arrows', {'enabled': value}),
                key: const Key('live-arrows-toggle'),
              ),
            ),
            _arrowStyleTile(),
            const SizedBox(height: 4),
            _humanLikeTile(),
          ] else ...[
            Row(
              children: [
                Expanded(
                  child: FilledButton(
                    key: playKey,
                    style: FilledButton.styleFrom(
                      minimumSize: Size(0, controller.isAndroid ? 48 : 45),
                    ),
                    onPressed: !canPlay
                        ? null
                        : controller.isAndroid
                        ? () => controller.platformAction('showControls')
                        : play,
                    child: Text(
                      controller.isAndroid
                          ? 'Show floating controls'
                          : 'Play Next Move',
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  style: OutlinedButton.styleFrom(
                    minimumSize: Size(68, controller.isAndroid ? 48 : 45),
                  ),
                  onPressed: busy || autoMode
                      ? () => controller.command('stop')
                      : null,
                  child: const Text('Stop'),
                ),
              ],
            ),
            const SizedBox(height: 16),
            const Text(
              'Castling Rights:',
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w500,
                color: HxPalette.textSecondary,
              ),
            ),
            const SizedBox(height: 4),
            Row(
              children: [
                Expanded(
                  child: _checkbox(
                    'Kingside',
                    kingside,
                    (value) => controller.configure({'kingside': value}),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _checkbox(
                    'Queenside',
                    queenside,
                    (value) => controller.configure({'queenside': value}),
                  ),
                ),
              ],
            ),
            const Divider(height: 18),
            if (!controller.isAndroid)
              Tooltip(
                message: 'Start on your turn. Auto plays the first move, then waits for the opponent.',
                child: _checkbox(
                  'Auto Next Moves',
                  autoMode,
                  autoMode || canStartAuto ? (value) => setAuto(value) : null,
                ),
              ),
            const SizedBox(height: 8),
            _moveStatus(),
            const Divider(height: 26),
            _engineControl(),
            if (!controller.isAndroid) ...[
              const SizedBox(height: 8),
              _checkbox(
                'Live move arrows',
                showArrows,
                (value) => controller.command('set_arrows', {'enabled': value}),
                key: const Key('live-arrows-toggle-playing'),
              ),
            ],
          ],
        ],
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => controller.state == null
      ? Scaffold(
          body: Center(
            child: Text(
              controller.error ?? 'Starting HxEgine...',
              style: const TextStyle(
                color: HxPalette.textSecondary,
                fontSize: 14,
              ),
            ),
          ),
        )
      : CallbackShortcuts(
          bindings: controller.isAndroid
              ? {}
              : {
                  const SingleActivator(LogicalKeyboardKey.escape): changeColor,
                  // Color keys only on the color screen: a stray key mid-game would
                  // switch sides and drop the tracked game. Esc goes back first.
                  const SingleActivator(LogicalKeyboardKey.keyF): () {
                    if (color == null) selectColor('Auto');
                  },
                  const SingleActivator(LogicalKeyboardKey.keyW): () {
                    if (color == null) selectColor('White');
                  },
                  const SingleActivator(LogicalKeyboardKey.keyB): () {
                    if (color == null) selectColor('Black');
                  },
                  const SingleActivator(LogicalKeyboardKey.arrowRight): () =>
                      controller.configure(
                        maia
                            ? {'rating': (rating + 100).clamp(minElo, maxElo)}
                            : {'depth': (depth + 1).clamp(10, 30)},
                      ),
                  const SingleActivator(LogicalKeyboardKey.arrowLeft): () =>
                      controller.configure(
                        maia
                            ? {'rating': (rating - 100).clamp(minElo, maxElo)}
                            : {'depth': (depth - 1).clamp(10, 30)},
                      ),
                  const SingleActivator(LogicalKeyboardKey.keyP): () {
                    play();
                  },
                  const SingleActivator(LogicalKeyboardKey.keyA): toggleAuto,
                  const SingleActivator(LogicalKeyboardKey.keyD): () {
                    if (color == null) controller.configure({'mode': 'drag'});
                  },
                  const SingleActivator(LogicalKeyboardKey.keyC): () {
                    if (color == null) controller.configure({'mode': 'click'});
                  },
                  const SingleActivator(LogicalKeyboardKey.arrowUp): () {
                    if (color == null) {
                      controller.configure({
                        'delay': ((delay * 10).round() + 1).clamp(0, 10) / 10,
                      });
                    }
                  },
                  const SingleActivator(LogicalKeyboardKey.arrowDown): () {
                    if (color == null) {
                      controller.configure({
                        'delay': ((delay * 10).round() - 1).clamp(0, 10) / 10,
                      });
                    }
                  },
                  const SingleActivator(LogicalKeyboardKey.keyK): () {
                    if (color != null) {
                      controller.configure({'kingside': !kingside});
                    }
                  },
                  const SingleActivator(LogicalKeyboardKey.keyQ): () {
                    if (color != null) {
                      controller.configure({'queenside': !queenside});
                    }
                  },
                },
          child: Focus(
            autofocus: true,
            child: Stack(
              fit: StackFit.expand,
              children: [
                if (!_compactSetup) ...[
                  Image.asset(
                    'assets/background.jpg',
                    key: const Key('app-background'),
                    fit: BoxFit.cover,
                    alignment: Alignment.topCenter,
                    gaplessPlayback: true,
                    filterQuality: FilterQuality.medium,
                    errorBuilder: (_, _, _) =>
                        const ColoredBox(color: HxPalette.background),
                  ),
                  const ColoredBox(color: Color(0x99171011)),
                ],
                Theme(
                  data: Theme.of(context).copyWith(
                    cardTheme: Theme.of(context).cardTheme.copyWith(
                      color: _compactSetup
                          ? HxPalette.surface
                          : HxPalette.surface.withValues(alpha: 0.86),
                    ),
                  ),
                  child: Scaffold(
                    backgroundColor: _compactSetup
                        ? HxPalette.surface
                        : Colors.transparent,
                    appBar: controller.isAndroid
                        ? AppBar(
                            automaticallyImplyLeading: false,
                            title: _header(),
                            titleSpacing: 15,
                            toolbarHeight: 60,
                            backgroundColor: Colors.transparent,
                            scrolledUnderElevation: 0,
                          )
                        : null,
                    body: SafeArea(
                      child: ListView(
                        padding: _compactSetup
                            ? EdgeInsets.zero
                            : const EdgeInsets.symmetric(
                                horizontal: 16,
                                vertical: 12,
                              ),
                        children: [
                          if (!_compactSetup && !controller.isAndroid) ...[
                            _header(),
                            const SizedBox(height: 12),
                          ],
                          if (update case final info?
                              when !updateDismissed && !_compactSetup) ...[
                            _updateNotice(info),
                            const SizedBox(height: 12),
                          ],
                          if (_showSetup) ...[
                            _setup(),
                            const SizedBox(height: 12),
                          ],
                          if (!_showSetup ||
                              controller.state!['engine_ready'] == true &&
                                  !busy) ...[
                            if (controller.isAndroid) ...[
                              _phoneSetup(),
                              const SizedBox(height: 12),
                            ],
                            _controls(),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
}
