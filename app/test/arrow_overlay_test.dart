import 'dart:typed_data';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hxegine/arrow_overlay.dart';
import 'package:hxegine/desktop_platform.dart';
import 'package:hxegine/pilot_controller.dart';

class _ArrowLayerController extends PilotController {
  final List<Map<String, Object>> published = [];
  int clears = 0;

  @override
  void publishDesktopArrowLayer({
    required int x,
    required int y,
    required int width,
    required int height,
    required Uint32List pairs,
  }) {
    published.add({
      'x': x,
      'y': y,
      'width': width,
      'height': height,
      'pairs': pairs,
    });
  }

  @override
  void clearDesktopArrowLayer() {
    clears++;
  }
}

Map<String, dynamic> _snapshot({int probability = 55}) => {
  'show_arrows': true,
  'arrow_count': 2,
  'arrow_color': '#c94a40',
  'arrow_thickness': 1.0,
  'arrow_opacity': 0.8,
  'arrow_style': 'solid',
  'live': {
    'source': {'x': 100, 'y': 50, 'width': 400, 'height': 400},
    'board': {'x': 140, 'y': 90, 'width': 320, 'height': 320},
    'arrows': [
      {
        'x1': 160.0,
        'y1': 350.0,
        'x2': 160.0,
        'y2': 210.0,
        'probability': probability,
      },
      {'x1': 200.0, 'y1': 350.0, 'x2': 260.0, 'y2': 280.0, 'probability': 30},
    ],
  },
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test(
    'arrow colors, layer opacity and blended alpha match Android bounds',
    () {
      final colors = arrowCandidateColors(0xFFC94A40);
      expect(colors, hasLength(3));
      expect(colors[0], 0xFFC94A40);
      expect(colors.toSet(), hasLength(3));
      expect(colors.every((color) => color >>> 24 == 0xFF), isTrue);
      expect(arrowLayerAlpha(0.2), 51);
      expect(arrowLayerAlpha(0.8), closeTo(204, 1));
      expect(arrowLayerAlpha(0), 51);
      expect(arrowLayerAlpha(2), 250);
      expect(blendedArrowAlpha(0, 204), 0);
      expect(blendedArrowAlpha(255, 16), 16);
      expect(blendedArrowAlpha(204, 204), 163);
      expect(blendedArrowAlpha(255, 250), 250);
    },
  );

  test(
    'arrow overlay plan bounds the crop and validates source coordinates',
    () {
      final snapshot = _snapshot();
      final plan = planArrowOverlay(snapshot);
      expect(plan, isNotNull);
      expect(plan!.sourceX, 100);
      expect(plan.sourceY, 50);
      expect(plan.boardX, 140);
      expect(plan.boardY, 90);
      expect(plan.boardWidth, 320);
      expect(plan.boardHeight, 320);
      expect(plan.arrows, hasLength(2));
      expect(plan.look.color, 0xFFC94A40);
      expect(plan.look.style, 'solid');
      expect(plan.layerAlpha, closeTo(204, 1));
      expect(plan.density, 1.0);
      expect(plan.stroke, closeTo(5.44, 0.001));
      expect(plan.fontSize, 11.0);
      expect(plan.left, greaterThanOrEqualTo(40));
      expect(plan.top, greaterThanOrEqualTo(40));
      expect(plan.left + plan.width, lessThanOrEqualTo(360));
      expect(plan.top + plan.height, lessThanOrEqualTo(360));
      expect(plan.cropX, 100 + plan.left);
      expect(plan.cropY, 50 + plan.top);
      expect(plan.width, lessThanOrEqualTo(400));
      final dense = planArrowOverlay(snapshot, density: 2.0)!;
      expect(dense.density, 2.0);
      expect(dense.stroke, closeTo(8.0, 0.001));
      expect(dense.fontSize, 22.0);

      expect(planArrowOverlay({...snapshot, 'show_arrows': false}), isNull);
      expect(planArrowOverlay({...snapshot, 'live': null}), isNull);
      Map<String, dynamic> variant() {
        final copy = Map<String, dynamic>.from(snapshot);
        copy['live'] = Map<String, dynamic>.from(snapshot['live'] as Map);
        return copy;
      }

      final missingSource = variant();
      (missingSource['live'] as Map<String, dynamic>)['source'] = {
        'x': 0,
        'y': 0,
        'width': 0,
        'height': 400,
      };
      expect(planArrowOverlay(missingSource), isNull);
      final missingBoard = variant();
      (missingBoard['live'] as Map<String, dynamic>).remove('board');
      expect(planArrowOverlay(missingBoard), isNull);
      final outsideBoard = variant();
      (outsideBoard['live'] as Map<String, dynamic>)['board'] = {
        'x': 140,
        'y': 90,
        'width': 500,
        'height': 320,
      };
      expect(planArrowOverlay(outsideBoard), isNull);
      final outside = variant();
      (outside['live'] as Map<String, dynamic>)['arrows'] = [
        {'x1': 10.0, 'y1': 10.0, 'x2': 600.0, 'y2': 20.0, 'probability': 50},
      ];
      expect(planArrowOverlay(outside), isNull);
      final capped = variant();
      capped['arrow_count'] = 3;
      (capped['live'] as Map<String, dynamic>)['arrows'] = [
        {'x1': 160.0, 'y1': 350.0, 'x2': 160.0, 'y2': 210.0, 'probability': 55},
        {'x1': 200.0, 'y1': 350.0, 'x2': 260.0, 'y2': 280.0, 'probability': 30},
        {'x1': 250.0, 'y1': 200.0, 'x2': 320.0, 'y2': 200.0, 'probability': 20},
        {'x1': 300.0, 'y1': 300.0, 'x2': 300.0, 'y2': 250.0, 'probability': 10},
      ];
      expect(planArrowOverlay(capped)!.arrows, hasLength(3));
    },
  );

  testWidgets(
    'rendered overlay produces premultiplied RGBA and ascending sparse pairs',
    (tester) async {
      final plan = planArrowOverlay(_snapshot())!;
      final frame = await tester.runAsync(() => renderArrowOverlay(plan));
      expect(frame, isNotNull);
      expect(frame!.x, plan.cropX);
      expect(frame.y, plan.cropY);
      expect(frame.width, plan.width);
      expect(frame.height, plan.height);
      expect(frame.layerAlpha, plan.layerAlpha);
      expect(frame.pixels, hasLength(plan.width * plan.height * 4));
      expect(frame.sparse.length.isEven, isTrue);
      expect(frame.sparse, isNotEmpty);
      var previous = -1;
      final area = plan.width * plan.height;
      for (var index = 0; index < frame.sparse.length; index += 2) {
        final local = frame.sparse[index];
        final argb = frame.sparse[index + 1];
        expect(local, greaterThan(previous));
        expect(local, lessThan(area));
        previous = local;
        final alpha = (argb >>> 24) & 0xFF;
        expect(alpha, inInclusiveRange(1, 250));
      }
      expect(frame.pixels.any((byte) => byte != 0), isTrue);
    },
  );

  testWidgets(
    'desktop overlay lifecycle publishes, deduplicates, hides and retries',
    (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final calls = <MethodCall>[];
      var fail = false;
      messenger.setMockMethodCallHandler(DesktopPlatform.channel, (call) async {
        calls.add(call);
        if (fail) {
          throw PlatformException(code: 'arrows', message: 'no overlay');
        }
        return null;
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(DesktopPlatform.channel, null),
      );
      final controller = _ArrowLayerController();
      final overlay = DesktopArrowOverlay();
      final snapshot = _snapshot();

      await tester.runAsync(
        () =>
            overlay.update(snapshot, isAndroid: false, controller: controller),
      );
      expect(calls, hasLength(1));
      expect(calls.single.method, 'updateArrows');
      final shown = calls.single.arguments as Map;
      expect(shown['visible'], isTrue);
      expect(shown['x'], isA<int>());
      expect(shown['width'], greaterThan(0));
      expect(shown['source_x'], 100);
      expect(shown['source_y'], 50);
      expect(shown['source_width'], 400);
      expect(shown['layer_alpha'], inInclusiveRange(16, 250));
      expect(
        (shown['pixels'] as Uint8List).length,
        (shown['width'] as int) * (shown['height'] as int) * 4,
      );
      expect(controller.published, hasLength(1));
      expect(controller.published.single['x'], shown['x']);
      final pairs = controller.published.single['pairs'] as Uint32List;
      expect(pairs, isNotEmpty);
      expect(pairs.length.isEven, isTrue);

      await tester.runAsync(
        () =>
            overlay.update(snapshot, isAndroid: false, controller: controller),
      );
      expect(calls, hasLength(1), reason: 'unchanged arrows must not rerender');
      expect(controller.published, hasLength(1));

      await tester.runAsync(
        () => overlay.update(null, isAndroid: false, controller: controller),
      );
      expect(calls, hasLength(2));
      expect((calls.last.arguments as Map)['visible'], isFalse);
      expect(controller.clears, 1);

      fail = true;
      final changed = _snapshot(probability: 60);
      await tester.runAsync(
        () => overlay.update(changed, isAndroid: false, controller: controller),
      );
      expect(calls, hasLength(3));
      expect(controller.clears, 2);
      await tester.runAsync(
        () => overlay.update(changed, isAndroid: false, controller: controller),
      );
      expect(
        calls,
        hasLength(3),
        reason: 'failed key waits for a hide or change',
      );

      fail = false;
      await tester.runAsync(
        () => overlay.update(null, isAndroid: false, controller: controller),
      );
      await tester.runAsync(
        () => overlay.update(changed, isAndroid: false, controller: controller),
      );
      expect(calls, hasLength(4));
      expect((calls.last.arguments as Map)['visible'], isTrue);
    },
  );

  test(
    'desktop platform arrow channel returns false when unavailable',
    () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(DesktopPlatform.channel, null);
      expect(await DesktopPlatform.updateArrows(visible: false), isFalse);
      messenger.setMockMethodCallHandler(DesktopPlatform.channel, (call) async {
        throw PlatformException(code: 'arrows');
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(DesktopPlatform.channel, null),
      );
      expect(await DesktopPlatform.updateArrows(visible: false), isFalse);
    },
  );
}
