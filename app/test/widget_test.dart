import 'package:flutter/material.dart';

import 'dart:async';
import 'dart:ui' show AppExitResponse;

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hxegine/main.dart';
import 'package:hxegine/pilot_controller.dart';
import 'package:hxegine/desktop_platform.dart';
import 'package:hxegine/update_check.dart';
import 'package:hxegine/update_dialog.dart';

import 'dart:io';

class ActionController extends PilotController {
  int plays = 0;
  int logsOpened = 0;
  int captureRetries = 0;
  int humanSetups = 0;
  bool androidMode = false;
  Map<String, dynamic>? playedWith;
  @override
  bool get isAndroid => androidMode || super.isAndroid;
  @override
  Future<Map<String, dynamic>> diagnostics() async => {
    'system': {
      'os': 'fixture',
      'architecture': 'x86_64',
      'cpu_brand': 'Fixture CPU',
      'cpu_cores': 4,
    },
    'log_path': '/fixture/hxegine-native.log',
    'write_error': null,
    'dropped_records': 0,
    'tail': 'Diagnostic fixture',
    'calibration': {
      'available': true,
      'captured_age_ms': 42,
      'width': 80,
      'height': 60,
      'source': [0, 0, 80, 60],
      'preview': {
        'width': 80,
        'height': 60,
        'png_base64': 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      },
      'boxes': [
        {
          'x': 4,
          'y': 5,
          'width': 10,
          'height': 12,
          'confidence': 0.9,
          'class_id': 12,
        },
      ],
      'board': [4, 5, 44, 45],
      'fen': '8/8/8/8/8/8/8/K6k w - - 0 1',
      'error': null,
      'overlay': [50, 10, 60, 20],
    },
    'stats': {
      'verified_moves': 7,
      'think_samples': 7,
      'average_think_ms': 1500,
      'detection_retries': 11,
      'detection_failures': 13,
      'capture_losses': 17,
    },
  };
  @override
  Future<void> openLogs() async {
    logsOpened++;
  }

  final List<bool> autoRequests = [];
  @override
  void command(String name, [Map<String, dynamic> values = const {}]) {
    if (name == 'initialize_capture') {
      captureRetries++;
      return;
    }
    if (name == 'initialize_human') {
      humanSetups++;
      return;
    }
    if (name == 'play') {
      playedWith = values;
      plays++;
      return;
    }
    if (name == 'set_auto') {
      final enabled = values['enabled'] as bool;
      autoRequests.add(enabled);
      state!.addAll({'auto_mode': enabled, 'busy': false});
      notifyListeners();
      return;
    }
    super.command(name, values);
  }

  void presentCapabilities({required bool busy, bool canAuto = false}) {
    state!.addAll({
      'engine_ready': true,
      'capture_ready': true,
      'automation_ready': true,
      'busy': busy,
      'auto_mode': false,
      'auto_available': canAuto,
    });
    notifyListeners();
  }
}

class ClosingController extends ActionController {
  final pendingClose = Completer<void>();
  int closes = 0;
  @override
  Future<void> close() {
    closes++;
    return pendingClose.future;
  }

  Future<void> finishNativeClose() => super.close();
}

void main() {
  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(DesktopPlatform.channel, (_) async => null);
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(DesktopPlatform.channel, null);
  });
  testWidgets('game results offer New game and block Play and Auto shortcuts', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(380, 520);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = ActionController()..initialize(initializeEngine: false);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    controller.configure({'color': 'w'});
    controller.setupAttempted = true;
    controller.presentCapabilities(busy: false, canAuto: true);
    controller.state!.addAll({
      'game_result': 'checkmate',
      'status': 'Checkmate!',
      'analysis': {'best_move': 'b6b7'},
    });
    await tester.pumpWidget(HxEgineApp(controller: controller));
    expect(find.text('Checkmate!'), findsOneWidget);
    expect(find.textContaining('Move played: b6b7'), findsOneWidget);
    expect(find.text('Setup needs attention'), findsNothing);
    expect(
      tester
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Play Next Move'),
          )
          .onPressed,
      isNull,
    );
    await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyA);
    expect(controller.plays, 0);
    expect(controller.autoRequests, isEmpty);
    controller.state!.addAll({'game_result': 'stalemate', 'analysis': null});
    controller.notifyListeners();
    await tester.pump();
    expect(find.text('Draw by stalemate'), findsOneWidget);
    await tester.ensureVisible(find.text('New game'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('New game'));
    expect(controller.state!['color'], isNull);
    controller.presentCapabilities(busy: false);
    await tester.pump();
    expect(find.text('Select Your Color:'), findsOneWidget);
    expect(controller.state!['game_result'], isNull);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets(
    'position errors stay in controls with readable details at large text size',
    (tester) async {
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      controller.configure({'color': 'w'});
      controller.setupAttempted = true;
      controller.presentCapabilities(busy: false, canAuto: true);
      controller.error = 'Engine error: info string CRITICAL ERROR: Unsupported position. King can be captured.';
      await tester.pumpWidget(HxEgineApp(controller: controller));
      expect(find.text('Check the board position'), findsOneWidget);
      expect(find.text('Setup needs attention'), findsNothing);
      expect(find.text('Try again'), findsNothing);
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'Play Next Move'),
            )
            .onPressed,
        isNotNull,
      );
      await tester.ensureVisible(find.text('Details'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Details'));
      await tester.pumpAndSettle();
      expect(find.text(controller.error!), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'covered-board errors explain how to move the floating controls',
    (tester) async {
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      controller.configure({'color': 'w'});
      controller.setupAttempted = true;
      controller.presentCapabilities(busy: false, canAuto: true);
      controller.error = 'Board detection failed: Move floating controls outside the chessboard';
      await tester.pumpWidget(HxEgineApp(controller: controller));
      expect(find.text('Move floating controls off the board'), findsOneWidget);
      expect(
        find.textContaining('Drag the floating bubble or panel'),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'phone can change color without a keyboard and preserves settings at large text size',
    (tester) async {
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      controller.configure({'depth': 19, 'delay': 0.7, 'mode': 'click'});
      await tester.pumpWidget(HxEgineApp(controller: controller));
      await tester.tap(find.text('White'));
      await tester.pump();
      expect(find.byTooltip('Back to the color screen (Esc)'), findsOneWidget);
      await tester.tap(find.byTooltip('Back to the color screen (Esc)'));
      await tester.pump();
      expect(controller.state!['color'], isNull);
      expect(controller.state!['depth'], 19);
      expect(controller.state!['delay'], 0.7);
      expect(controller.state!['mode'], 'click');
      expect(find.text('Select Your Color:'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'manual Play includes the native return target and ignores a stopped pending request',
    (tester) async {
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      Completer<Map<String, dynamic>?>? pending;
      messenger.setMockMethodCallHandler(DesktopPlatform.channel, (call) async {
        if (call.method == 'setupWindow') return null;
        expect(call.method, 'returnTarget');
        expect((call.arguments as Map)['x'], isA<double>());
        if (pending != null) return await pending.future;
        return {'window': 123, 'x': 50, 'y': 60};
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(DesktopPlatform.channel, null),
      );
      await tester.pumpWidget(HxEgineApp(controller: controller));
      await tester.tap(find.text('White'));
      controller.presentCapabilities(busy: false);
      await tester.pump();
      await tester.tap(find.text('Play Next Move'));
      await tester.pump();
      expect(controller.plays, 1);
      expect(controller.playedWith?['return_target'], {
        'window': 123,
        'x': 50,
        'y': 60,
      });
      pending = Completer<Map<String, dynamic>?>();
      await tester.tap(find.text('Play Next Move'));
      await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
      controller.command('stop');
      pending.complete(null);
      await tester.pump();
      expect(
        controller.plays,
        1,
        reason: 'Stop must invalidate pending platform mapping',
      );
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'desktop exit waits for native shutdown before allowing termination',
    (tester) async {
      final controller = ClosingController()
        ..initialize(initializeEngine: false);
      await tester.pumpWidget(HxEgineApp(controller: controller));
      AppExitResponse? response;
      final exit = WidgetsBinding.instance.handleRequestAppExit().then((value) {
        response = value;
      });
      await tester.pump();
      expect(controller.closes, 1);
      expect(response, isNull);
      controller.pendingClose.complete();
      await exit;
      expect(response, AppExitResponse.exit);
      await tester.pumpWidget(const SizedBox());
      // Close the actual fixture session; the override above only delays the lifecycle callback.
      await tester.runAsync(controller.finishNativeClose);
      controller.dispose();
    },
  );
  testWidgets(
    'diagnostics opens from help without launching the file manager in tests',
    (tester) async {
      tester.view.physicalSize = const Size(380, 520);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      await tester.pumpWidget(HxEgineApp(controller: controller));
      await tester.tap(find.byTooltip('Shortcuts'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Diagnostics / logs'));
      await tester.pumpAndSettle();
      expect(find.text('Diagnostic fixture'), findsOneWidget);
      await tester.tap(find.text('Open logs folder'));
      await tester.pumpAndSettle();
      expect(controller.logsOpened, 1);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'diagnostics shows board calibration preview and session statistics',
    (tester) async {
      tester.view.physicalSize = const Size(380, 520);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      controller.state!.addAll({'capture_ready': true});
      await tester.pumpWidget(HxEgineApp(controller: controller));
      await tester.tap(find.byTooltip('Shortcuts'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Diagnostics / logs'));
      await tester.pumpAndSettle();
      expect(find.text('Board calibration'), findsOneWidget);
      expect(find.byKey(const Key('calibration-preview')), findsOneWidget);
      expect(find.text('detections'), findsOneWidget);
      expect(find.text('board'), findsOneWidget);
      expect(find.text('overlay'), findsOneWidget);
      Finder calibrationLine(String value) => find.byWidgetPredicate(
        (widget) =>
            widget is SelectableText &&
            (widget.textSpan?.toPlainText().contains(value) ?? false),
      );
      expect(calibrationLine('Board: 40×40 at (4, 5)'), findsOneWidget);
      expect(calibrationLine('Overlay: 10×10 at (50, 10)'), findsOneWidget);
      expect(
        calibrationLine('Read: 8/8/8/8/8/8/8/K6k w - - 0 1'),
        findsOneWidget,
      );
      expect(find.text('Session statistics'), findsOneWidget);
      expect(find.text('Capture ready · frame 42 ms ago'), findsOneWidget);
      expect(find.text('Verified moves'), findsOneWidget);
      expect(find.text('7'), findsOneWidget);
      expect(find.text('Average think time'), findsOneWidget);
      expect(find.text('1.50 s'), findsOneWidget);
      expect(find.text('Detection retries'), findsOneWidget);
      expect(find.text('11'), findsOneWidget);
      expect(find.text('Detection failures'), findsOneWidget);
      expect(find.text('13'), findsOneWidget);
      expect(find.text('Capture losses'), findsOneWidget);
      expect(find.text('17'), findsOneWidget);
      expect(find.text('Diagnostic fixture'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.tap(find.widgetWithText(TextButton, 'Close').last);
      await tester.pumpAndSettle();
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'manual calibration applies a board, color and corrected FEN with validation',
    (tester) async {
      tester.view.physicalSize = const Size(380, 520);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      Future<void> reveal(Finder finder) async {
        await tester.ensureVisible(finder);
        await tester.pumpAndSettle();
      }

      String field(Key key) =>
          tester.widget<TextField>(find.byKey(key)).controller!.text;

      await tester.pumpWidget(HxEgineApp(controller: controller));
      await tester.tap(find.byTooltip('Shortcuts'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Diagnostics / logs'));
      await tester.pumpAndSettle();
      await reveal(find.byKey(const Key('manual-calibration')));
      await tester.tap(find.text('Manual calibration'));
      await tester.pumpAndSettle();

      // The detected board is offered as percentages of the captured frame.
      expect(field(const Key('manual-board-x')), '5');
      expect(field(const Key('manual-board-y')), '8.33');
      expect(field(const Key('manual-board-w')), '50');
      expect(field(const Key('manual-board-h')), '66.67');
      expect(controller.state!['manual_board'], isNull);

      await reveal(find.byKey(const Key('manual-board-x')));
      await tester.enterText(find.byKey(const Key('manual-board-x')), '80');
      await reveal(find.byKey(const Key('manual-board-w')));
      await tester.enterText(find.byKey(const Key('manual-board-w')), '30');
      await reveal(find.byKey(const Key('manual-board-apply')));
      await tester.tap(find.byKey(const Key('manual-board-apply')));
      await tester.pumpAndSettle();
      expect(controller.state!['manual_board'], isNull);
      expect(find.textContaining('fits inside the frame'), findsOneWidget);

      await reveal(find.byKey(const Key('manual-board-x')));
      await tester.enterText(find.byKey(const Key('manual-board-x')), '10');
      await reveal(find.byKey(const Key('manual-board-y')));
      await tester.enterText(find.byKey(const Key('manual-board-y')), '20');
      await reveal(find.byKey(const Key('manual-board-w')));
      await tester.enterText(find.byKey(const Key('manual-board-w')), '50');
      await reveal(find.byKey(const Key('manual-board-h')));
      await tester.enterText(find.byKey(const Key('manual-board-h')), '60');
      await reveal(find.byKey(const Key('manual-board-apply')));
      await tester.tap(find.byKey(const Key('manual-board-apply')));
      await tester.pumpAndSettle();
      expect(controller.state!['manual_board'], [0.1, 0.2, 0.5, 0.6]);
      expect(
        find.text('Board rectangle saved. It applies to the next capture.'),
        findsOneWidget,
      );

      await reveal(find.byKey(const Key('manual-board-clear')));
      await tester.tap(find.byKey(const Key('manual-board-clear')));
      await tester.pumpAndSettle();
      expect(controller.state!['manual_board'], isNull);
      expect(find.text('Board rectangle cleared.'), findsOneWidget);

      await reveal(find.byKey(const Key('manual-board-use-detected')));
      await tester.tap(find.byKey(const Key('manual-board-use-detected')));
      await tester.pumpAndSettle();
      expect(field(const Key('manual-board-x')), '5');
      expect(field(const Key('manual-board-w')), '50');
      expect(find.textContaining('Copied the detected board'), findsOneWidget);
      expect(controller.state!['manual_board'], isNull);

      await reveal(find.byKey(const Key('manual-color')));
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('manual-color')),
          matching: find.text('White'),
        ),
      );
      await tester.pumpAndSettle();
      expect(controller.state!['manual_color'], 'w');
      expect(find.text('Color fallback set to White.'), findsOneWidget);
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('manual-color')),
          matching: find.text('Auto'),
        ),
      );
      await tester.pumpAndSettle();
      expect(controller.state!['manual_color'], isNull);
      expect(
        find.text('Color fallback cleared; Automatic detection applies.'),
        findsOneWidget,
      );

      await reveal(find.byKey(const Key('manual-fen-field')));
      await tester.enterText(
        find.byKey(const Key('manual-fen-field')),
        '8/8/8/8/8/8/8/8 w - - 0 1',
      );
      await reveal(find.byKey(const Key('manual-fen-apply')));
      await tester.tap(find.byKey(const Key('manual-fen-apply')));
      await tester.pumpAndSettle();
      expect(controller.state!['manual_fen'], isNull);
      expect(
        tester
            .widget<Text>(find.byKey(const Key('manual-calibration-status')))
            .data,
        contains('exactly one white king'),
      );

      await reveal(find.byKey(const Key('manual-fen-field')));
      await tester.enterText(
        find.byKey(const Key('manual-fen-field')),
        '8/8/8/8/8/8/8/K6k',
      );
      await reveal(find.byKey(const Key('manual-fen-apply')));
      await tester.tap(find.byKey(const Key('manual-fen-apply')));
      await tester.pumpAndSettle();
      expect(controller.state!['manual_fen'], '8/8/8/8/8/8/8/K6k w - - 0 1');
      expect(
        field(const Key('manual-fen-field')),
        '8/8/8/8/8/8/8/K6k w - - 0 1',
      );
      expect(find.text('Corrected FEN saved as fallback.'), findsOneWidget);

      await reveal(find.byKey(const Key('manual-fen-clear')));
      await tester.tap(find.byKey(const Key('manual-fen-clear')));
      await tester.pumpAndSettle();
      expect(controller.state!['manual_fen'], isNull);
      expect(field(const Key('manual-fen-field')), isEmpty);
      expect(find.text('Corrected FEN cleared.'), findsOneWidget);

      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'capture recovery stays available after its error is cleared and reuses the ready engine',
    (tester) async {
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      controller.setupAttempted = true;
      controller.state!.addAll({'engine_ready': true, 'capture_ready': false});
      controller.error = 'Capture failed';
      await tester.pumpWidget(HxEgineApp(controller: controller));
      expect(find.text('Capture failed'), findsOneWidget);
      controller.error = null;
      controller.notifyListeners();
      await tester.pump();
      expect(find.text('Preparing screen capture'), findsOneWidget);
      await tester.tap(find.text('Try again'));
      expect(controller.captureRetries, 1);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets('download progress exposes Cancel before choosing a color', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(380, 520);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = ActionController()..initialize(initializeEngine: false);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    controller.state!.addAll({
      'busy': true,
      'download': {
        'stage': 'Downloading Stockfish',
        'asset': 'fixture-avx2.zip',
        'cpu': 'Fixture CPU',
        'bytes_per_second': 2097152,
        'downloaded': 5000,
        'total': 10000,
      },
    });
    await tester.pumpWidget(HxEgineApp(controller: controller));
    expect(find.text('Fixture CPU'), findsOneWidget);
    expect(find.text('2.0 MB/s'), findsOneWidget);
    expect(
      tester
          .widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator))
          .value,
      .5,
    );
    await tester.tap(find.widgetWithText(OutlinedButton, 'Cancel'));
    await tester.pump();
    expect(controller.state!['busy'], false);
    expect(find.byType(LinearProgressIndicator), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('380x520 controls retain depth across color selection', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(380, 520);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = PilotController()..initialize(initializeEngine: false);
    expect(controller.error, isNull);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    await tester.pumpWidget(HxEgineApp(controller: controller));
    expect(find.text('Select Your Color:'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await tester.pump();
    expect(find.text('Depth: 16'), findsOneWidget);
    await tester.tap(find.text('Black'));
    await tester.pump();
    expect(find.text('Playing as Black'), findsOneWidget);
    expect(
      tester
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Play Next Move'),
          )
          .onPressed,
      isNull,
    );
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(find.text('Depth: 16'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('The color choices fit a small phone with large text', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    final controller = PilotController()..initialize(initializeEngine: false);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    await tester.pumpWidget(HxEgineApp(controller: controller));
    for (final label in ['Auto', 'White', 'Black']) {
      expect(find.text(label), findsOneWidget);
    }
    // A layout overflow is reported as an exception.
    expect(tester.takeException(), isNull);
  });
  testWidgets('Auto color waits for the board and Esc returns to the picker', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(380, 520);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = PilotController()..initialize(initializeEngine: false);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    await tester.pumpWidget(HxEgineApp(controller: controller));
    // A is only Auto play; it never picks a color.
    await tester.sendKeyEvent(LogicalKeyboardKey.keyA);
    await tester.pump();
    expect(find.text('Select Your Color:'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyF);
    await tester.pump();
    expect(controller.state!['auto_color'], true);
    // Color keys do nothing mid-game.
    await tester.sendKeyEvent(LogicalKeyboardKey.keyW);
    await tester.pump();
    expect(controller.state!['color'], isNull);
    expect(
      find.text('Your color is found from the board when you press Play'),
      findsOneWidget,
    );
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(find.text('Select Your Color:'), findsOneWidget);
    await tester.tap(find.text('Auto'));
    await tester.pump();
    expect(controller.state!['auto_color'], true);
    expect(tester.takeException(), isNull);
  });
  testWidgets(
    'Auto can start directly after color selection without a manual Play request',
    (tester) async {
      tester.view.physicalSize = const Size(380, 520);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      await tester.pumpWidget(HxEgineApp(controller: controller));
      await tester.tap(find.text('White'));
      controller.presentCapabilities(busy: false, canAuto: true);
      await tester.pump();
      expect(controller.state!['confirmed_fen'], isNull);
      expect(
        find.byTooltip(
          'Start on your turn. Auto plays the first move, then waits for the opponent.',
        ),
        findsOneWidget,
      );
      await tester.tap(
        find.widgetWithText(CheckboxListTile, 'Auto Next Moves'),
      );
      await tester.pump();
      expect(controller.autoRequests, [true]);
      expect(controller.plays, 0);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyA);
      await tester.pump();
      expect(controller.autoRequests, [true, false]);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'Play dispatch and shortcuts respect native readiness and busy state',
    (tester) async {
      tester.view.physicalSize = const Size(380, 520);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      await tester.pumpWidget(HxEgineApp(controller: controller));
      await tester.sendKeyEvent(LogicalKeyboardKey.keyC);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
      await tester.pump();
      expect(controller.state!['mode'], 'click');
      expect(controller.state!['delay'], 0.5);
      await tester.tap(find.text('White'));
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
      expect(controller.plays, 0);
      controller.presentCapabilities(busy: false);
      await tester.pump();
      await tester.tap(find.text('Play Next Move'));
      await tester.pump();
      expect(controller.plays, 1);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
      await tester.pump();
      expect(controller.plays, 2);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyK);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyQ);
      expect(controller.state!['kingside'], true);
      expect(controller.state!['queenside'], true);
      controller.presentCapabilities(busy: false, canAuto: true);
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.keyA);
      await tester.pump();
      expect(controller.state!['auto_mode'], true);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
      expect(controller.plays, 2);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyA);
      await tester.pump();
      expect(controller.autoRequests, [true, false]);
      expect(controller.state!['auto_mode'], false);
      controller.presentCapabilities(busy: true);
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
      expect(controller.plays, 2);
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'Play Next Move'),
            )
            .onPressed,
        isNull,
      );
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets('Maia switch swaps depth for rating and sets Maia up once', (
    tester,
  ) async {
    final controller = ActionController()..initialize(initializeEngine: false);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    await tester.pumpWidget(HxEgineApp(controller: controller));
    expect(find.text('Stockfish Depth:'), findsOneWidget);
    await tester.tap(find.text('Maia'));
    await tester.pump();
    expect(controller.state!['engine'], 'maia');
    expect(controller.humanSetups, 1);
    expect(find.text('Maia rating:'), findsOneWidget);
    expect(find.text('Plays like: 1500'), findsOneWidget);
    final ratingSlider = tester.widget<Slider>(
      find.byKey(const Key('rating-slider')),
    );
    expect(ratingSlider.min, 400);
    expect(ratingSlider.max, 2800);
    expect(ratingSlider.divisions, 24);
    expect(find.textContaining('Preparing Maia'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await tester.pump();
    expect(controller.state!['rating'], 1600);
    // The fake never runs the setup it was sent, so the next idle state shows it
    // as stopped with a retry instead of waiting forever.
    expect(controller.humanError, 'Maia setup was stopped.');
    controller.retryHuman();
    expect(controller.humanSetups, 2);
    controller.state!['human'] = {
      ...(controller.state!['human'] as Map),
      'ready': true,
    };
    controller.notifyListeners();
    await tester.pump();
    expect(find.textContaining('Preparing Maia'), findsNothing);
    await tester.tap(find.text('Stockfish'));
    await tester.pump();
    expect(controller.state!['engine'], 'stockfish');
    expect(find.text('Stockfish Depth:'), findsOneWidget);
    expect(controller.humanSetups, 2);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'Maia accepts a custom Elo field between 100 and 3500 and clamps shortcut keys',
    (tester) async {
      tester.view.physicalSize = const Size(420, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = ActionController()
        ..initialize(initializeEngine: false);
      addTearDown(() async {
        await controller.close();
        controller.dispose();
      });
      await tester.pumpWidget(HxEgineApp(controller: controller));
      await tester.tap(find.text('Maia'));
      await tester.pump();
      expect(controller.state!['engine'], 'maia');

      Future<void> applyRating(String value) async {
        await tester.ensureVisible(find.byKey(const Key('rating-input')));
        await tester.pumpAndSettle();
        await tester.enterText(find.byKey(const Key('rating-input')), value);
        await tester.tap(find.byKey(const Key('rating-apply')));
        await tester.pumpAndSettle();
      }

      await applyRating('1550');
      expect(controller.state!['rating'], 1550);
      expect(find.text('Plays like: 1550'), findsOneWidget);

      await applyRating('99');
      expect(controller.state!['rating'], 1550);
      expect(
        find.text('Enter a whole number from 100 to 3500'),
        findsOneWidget,
      );

      await applyRating('3500');
      expect(controller.state!['rating'], 3500);
      expect(find.text('Plays like: 3500'), findsOneWidget);
      expect(
        tester.widget<Slider>(find.byKey(const Key('rating-slider'))).value,
        2800,
      );
      FocusManager.instance.primaryFocus?.unfocus();
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
      await tester.pump();
      expect(controller.state!['rating'], 3500);

      await applyRating('100');
      expect(controller.state!['rating'], 100);
      FocusManager.instance.primaryFocus?.unfocus();
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
      await tester.pump();
      expect(controller.state!['rating'], 100);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('desktop setup and playing views toggle live move arrows', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(420, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = ActionController()..initialize(initializeEngine: false);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    controller.presentCapabilities(busy: false, canAuto: true);
    await tester.pumpWidget(HxEgineApp(controller: controller));
    expect(controller.isAndroid, isFalse);
    final setupToggle = find.byKey(const Key('live-arrows-toggle'));
    await tester.ensureVisible(setupToggle);
    await tester.pumpAndSettle();
    expect(controller.state!['show_arrows'], true);
    await tester.tap(setupToggle);
    await tester.pumpAndSettle();
    expect(controller.state!['show_arrows'], false);
    await tester.tap(setupToggle);
    await tester.pumpAndSettle();
    expect(controller.state!['show_arrows'], true);

    controller.configure({'color': 'w'});
    await tester.pumpAndSettle();
    final playingToggle = find.byKey(const Key('live-arrows-toggle-playing'));
    await tester.ensureVisible(playingToggle);
    await tester.pumpAndSettle();
    await tester.tap(playingToggle);
    await tester.pumpAndSettle();
    expect(controller.state!['show_arrows'], false);
    await tester.tap(playingToggle);
    await tester.pumpAndSettle();
    expect(controller.state!['show_arrows'], true);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('main screen uses the artwork background and translucent cards', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(380, 520);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = ActionController()..initialize(initializeEngine: false);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    controller.setupAttempted = true;
    controller.presentCapabilities(busy: false);
    await tester.pumpWidget(HxEgineApp(controller: controller));
    final background = tester.widget<Image>(
      find.byKey(const Key('app-background')),
    );
    expect((background.image as AssetImage).assetName, 'assets/background.jpg');
    expect(background.fit, BoxFit.cover);
    final theme = Theme.of(tester.element(find.byType(Scaffold)));
    expect(theme.cardTheme.color?.a, lessThan(1));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets('arrow style and human-like settings persist through the panel', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(420, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = ActionController()..initialize(initializeEngine: false);
    addTearDown(() async {
      await controller.close();
      controller.dispose();
    });
    controller.androidMode = true;
    controller.presentCapabilities(busy: false);
    Future<void> reveal(Finder finder) async {
      await tester.ensureVisible(finder);
      await tester.pumpAndSettle();
    }

    await tester.pumpWidget(HxEgineApp(controller: controller));
    await reveal(find.byKey(const Key('arrow-style-tile')));
    await tester.tap(find.text('Arrow style'));
    await tester.pumpAndSettle();

    await reveal(find.byKey(const Key('arrow-count')));
    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('arrow-count')),
        matching: find.text('2'),
      ),
    );
    await tester.pumpAndSettle();
    expect(controller.state!['arrow_count'], 2);

    await reveal(find.byKey(const Key('arrow-style-select')));
    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('arrow-style-select')),
        matching: find.text('Dashed'),
      ),
    );
    await tester.pumpAndSettle();
    expect(controller.state!['arrow_style'], 'dashed');

    await reveal(find.byKey(const Key('arrow-color-94c7a4')));
    await tester.tap(find.byKey(const Key('arrow-color-94c7a4')));
    await tester.pumpAndSettle();
    expect(controller.state!['arrow_color'], '#94c7a4');

    await reveal(find.byKey(const Key('arrow-color-custom')));
    await tester.tap(find.byKey(const Key('arrow-color-custom')));
    await tester.pumpAndSettle();
    expect(find.text('Arrow color'), findsOneWidget);
    await tester.enterText(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.byType(TextField),
      ),
      '112233',
    );
    await tester.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.widgetWithText(FilledButton, 'Apply'),
      ),
    );
    await tester.pumpAndSettle();
    expect(controller.state!['arrow_color'], '#112233');

    await reveal(find.byKey(const Key('arrow-thickness')));
    tester.widget<Slider>(find.byKey(const Key('arrow-thickness'))).onChanged!(
      1.5,
    );
    await tester.pumpAndSettle();
    expect(controller.state!['arrow_thickness'], 1.5);

    await reveal(find.byKey(const Key('arrow-opacity')));
    tester.widget<Slider>(find.byKey(const Key('arrow-opacity'))).onChanged!(
      0.6,
    );
    await tester.pumpAndSettle();
    expect(controller.state!['arrow_opacity'], 0.6);
    expect(find.text('2 arrows · Dashed · 60%'), findsOneWidget);

    await reveal(find.byKey(const Key('human-like-tile')));
    await tester.tap(find.text('Human-like play'));
    await tester.pumpAndSettle();
    await reveal(find.byKey(const Key('humanize-toggle')));
    await tester.tap(find.byKey(const Key('humanize-toggle')));
    await tester.pumpAndSettle();
    expect(controller.state!['humanize'], true);

    await reveal(find.byKey(const Key('human-delay-range')));
    tester
        .widget<RangeSlider>(find.byKey(const Key('human-delay-range')))
        .onChanged!(const RangeValues(1.5, 4.0));
    await tester.pumpAndSettle();
    expect(controller.state!['human_delay_min'], 1.5);
    expect(controller.state!['human_delay_max'], 4.0);

    await reveal(find.byKey(const Key('human-pause')));
    tester.widget<Slider>(find.byKey(const Key('human-pause'))).onChanged!(
      0.35,
    );
    await tester.pumpAndSettle();
    expect(controller.state!['human_pause_chance'], 0.35);

    await reveal(find.byKey(const Key('human-variation')));
    tester.widget<Slider>(find.byKey(const Key('human-variation'))).onChanged!(
      0.75,
    );
    await tester.pumpAndSettle();
    expect(controller.state!['human_variation'], 0.75);
    expect(find.text('1.5–4.0 s · 35% pause · 75% variation'), findsOneWidget);

    await reveal(find.byKey(const Key('elo-guard-toggle')));
    await tester.tap(find.byKey(const Key('elo-guard-toggle')));
    await tester.pumpAndSettle();
    expect(controller.state!['elo_guard'], false);

    await reveal(find.byKey(const Key('time-control-select')));
    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('time-control-select')),
        matching: find.text('Rapid'),
      ),
    );
    await tester.pumpAndSettle();
    expect(controller.state!['time_control'], 'rapid');

    await reveal(find.byKey(const Key('streak-guard')));
    tester.widget<Slider>(find.byKey(const Key('streak-guard'))).onChanged!(4);
    await tester.pumpAndSettle();
    expect(controller.state!['streak_guard'], 4);

    await reveal(find.byKey(const Key('rest-after-games')));
    tester.widget<Slider>(find.byKey(const Key('rest-after-games'))).onChanged!(
      3,
    );
    await tester.pumpAndSettle();
    expect(controller.state!['rest_after_games'], 3);

    await reveal(find.byKey(const Key('rest-seconds')));
    tester.widget<Slider>(find.byKey(const Key('rest-seconds'))).onChanged!(45);
    await tester.pumpAndSettle();
    expect(controller.state!['rest_seconds'], 45);

    controller.state!['performance'] = {
      'moves': 4,
      'accuracy': 88.5,
      'ipr': 1800,
      'effective_elo': 1500,
    };
    controller.notifyListeners();
    await tester.pump();
    await reveal(find.byKey(const Key('human-performance')));
    expect(find.textContaining('IPR 1800'), findsOneWidget);

    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });

  for (final (size, scale) in [
    (const Size(320, 640), 2.0),
    (const Size(380, 520), 1.0),
    (const Size(1280, 800), 1.0),
  ]) {
    testWidgets(
      'The update pop-up fits $size at text scale $scale, buttons always visible',
      (tester) async {
        tester.view.physicalSize = size;
        tester.view.devicePixelRatio = 1;
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        final controller = PilotController()
          ..initialize(initializeEngine: false);
        addTearDown(() async {
          await controller.close();
          controller.dispose();
        });
        final info = UpdateInfo(
          '3.3.2',
          '${releasePagePrefix}tag/v3.3.2',
          'Bug fixes',
          summarize(File('../docs/releases/3.3.2.md').readAsStringSync()),
          const [],
        );
        await tester.pumpWidget(
          MaterialApp(
            theme: ThemeData.dark(),
            home: Scaffold(
              body: Center(
                child: UpdateDialog(
                  controller: controller,
                  update: info,
                  previousFailure: 'The file is in use by another program',
                ),
              ),
            ),
          ),
        );
        // A layout overflow is reported as an exception.
        expect(tester.takeException(), isNull);
        final screen = Offset.zero & size;
        final notes = tester.getRect(find.byKey(const Key('update-notes')));
        for (final label in ['Later', 'Update now']) {
          final button = tester.getRect(find.text(label));
          expect(screen.contains(button.center), isTrue, reason: label);
          // The notes never run under the buttons.
          expect(button.top, greaterThanOrEqualTo(notes.bottom), reason: label);
        }
        expect(find.textContaining("couldn't finish"), findsOneWidget);
        expect(
          find.text('Auto no longer stops on one odd frame.'),
          findsOneWidget,
        );
      },
    );
  }
}
