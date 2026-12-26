import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:flutter/painting.dart';

import 'desktop_platform.dart';
import 'pilot_controller.dart';

/// Extra candidate colors chosen to stay distinct from the primary and from each other.
const List<int> arrowCandidatePalette = <int>[
  0xFFE0A13C,
  0xFF4A9FD8,
  0xFF5FB878,
  0xFFB58AD8,
  0xFFE87A8E,
];
const int _minArrowColorDistanceSq = 70 * 70;
const int _maxOverlaySide = 8192;
const int _maxOverlayPixels = 8000000;
const int _maxArrowLayerPixels = 2000000;

/// Pixel ratio used to match Android's density-scaled stroke and label sizes.
double arrowDevicePixelRatio() {
  for (final view in ui.PlatformDispatcher.instance.views) {
    final ratio = view.devicePixelRatio;
    if (ratio.isFinite && ratio > 0) return ratio;
  }
  return 1.0;
}

int _colorDistanceSq(int first, int second) {
  final dr = ((first >> 16) & 0xFF) - ((second >> 16) & 0xFF);
  final dg = ((first >> 8) & 0xFF) - ((second >> 8) & 0xFF);
  final db = (first & 0xFF) - (second & 0xFF);
  return dr * dr + dg * dg + db * db;
}

/// Returns the three candidate arrow colors, matching the Android overlay.
List<int> arrowCandidateColors(int baseColor) {
  final colors = List<int>.filled(3, 0);
  colors[0] = (baseColor & 0x00FFFFFF) | 0xFF000000;
  var count = 1;
  for (final candidate in arrowCandidatePalette) {
    if (count == colors.length) break;
    var distinct = true;
    for (var index = 0; index < count; index++) {
      if (_colorDistanceSq(candidate, colors[index]) <
          _minArrowColorDistanceSq) {
        distinct = false;
        break;
      }
    }
    if (distinct) colors[count++] = candidate;
  }
  while (count < colors.length) {
    var best = -1;
    var bestScore = -1;
    for (final candidate in arrowCandidatePalette) {
      if (colors.sublist(0, count).contains(candidate)) continue;
      var closest = 1 << 30;
      for (var index = 0; index < count; index++) {
        closest = math.min(closest, _colorDistanceSq(candidate, colors[index]));
      }
      if (closest > bestScore) {
        bestScore = closest;
        best = candidate;
      }
    }
    if (best < 0) break;
    colors[count++] = best;
  }
  return colors;
}

int arrowLayerAlpha(double opacity) =>
    (opacity.clamp(0.2, 1.0) * 255).round().clamp(16, 250);

int blendedArrowAlpha(int pixelAlpha, int layerAlpha) {
  if (pixelAlpha <= 0 || layerAlpha <= 0) return 0;
  final layer = layerAlpha.clamp(1, 250);
  return ((pixelAlpha.clamp(0, 255) * layer + 127) ~/ 255).clamp(1, layer);
}

class ArrowCandidate {
  final double x1;
  final double y1;
  final double x2;
  final double y2;
  final int probability;

  const ArrowCandidate({
    required this.x1,
    required this.y1,
    required this.x2,
    required this.y2,
    required this.probability,
  });
}

class ArrowLook {
  final int color;
  final double thickness;
  final double opacity;
  final String style;
  final int count;

  const ArrowLook({
    required this.color,
    required this.thickness,
    required this.opacity,
    required this.style,
    required this.count,
  });
}

class ArrowOverlayPlan {
  final String key;
  final List<ArrowCandidate> arrows;
  final ArrowLook look;
  final int sourceX;
  final int sourceY;
  final int sourceWidth;
  final int sourceHeight;
  final int boardX;
  final int boardY;
  final int boardWidth;
  final int boardHeight;
  final int left;
  final int top;
  final int width;
  final int height;
  final int layerAlpha;
  final double density;

  const ArrowOverlayPlan({
    required this.key,
    required this.arrows,
    required this.look,
    required this.sourceX,
    required this.sourceY,
    required this.sourceWidth,
    required this.sourceHeight,
    required this.boardX,
    required this.boardY,
    required this.boardWidth,
    required this.boardHeight,
    required this.left,
    required this.top,
    required this.width,
    required this.height,
    required this.layerAlpha,
    required this.density,
  });

  double get stroke =>
      math.max(4.0 * density, math.min(boardWidth, boardHeight) * 0.017) *
      look.thickness;

  double get headLength => stroke * 3.1;
  double get headHalf => stroke * 2.15;
  double get fontSize => math.max(
    11.0 * density,
    math.min(math.min(boardWidth, boardHeight) * 0.033, 20.0 * density),
  );

  int get cropX => sourceX + left;
  int get cropY => sourceY + top;
}

/// Parses the snapshot into a renderable, bounded crop in capture-pixel coordinates.
ArrowOverlayPlan? planArrowOverlay(
  Map<String, dynamic>? snapshot, {
  double density = 1.0,
}) {
  if (snapshot == null || snapshot['show_arrows'] == false) return null;
  final live = snapshot['live'];
  if (live is! Map) return null;
  final source = live['source'];
  if (source is! Map) return null;
  final sourceX = _intValue(source['x']);
  final sourceY = _intValue(source['y']);
  final sourceWidth = _intValue(source['width']);
  final sourceHeight = _intValue(source['height']);
  if (sourceX == null ||
      sourceY == null ||
      sourceWidth == null ||
      sourceHeight == null ||
      sourceWidth <= 0 ||
      sourceHeight <= 0 ||
      sourceWidth > _maxOverlaySide ||
      sourceHeight > _maxOverlaySide ||
      sourceWidth * sourceHeight > _maxOverlayPixels) {
    return null;
  }
  final board = live['board'];
  if (board is! Map) return null;
  final boardX = _intValue(board['x']);
  final boardY = _intValue(board['y']);
  final boardWidth = _intValue(board['width']);
  final boardHeight = _intValue(board['height']);
  if (boardX == null ||
      boardY == null ||
      boardWidth == null ||
      boardHeight == null ||
      boardWidth <= 0 ||
      boardHeight <= 0 ||
      boardX < sourceX ||
      boardY < sourceY ||
      boardX + boardWidth > sourceX + sourceWidth ||
      boardY + boardHeight > sourceY + sourceHeight) {
    return null;
  }
  final effectiveDensity = density.isFinite && density > 0
      ? density.clamp(0.5, 8.0)
      : 1.0;
  final rawArrows = live['arrows'];
  if (rawArrows is! List || rawArrows.isEmpty) return null;
  final count = (_intValue(snapshot['arrow_count']) ?? 3).clamp(1, 3);
  final arrows = <ArrowCandidate>[];
  for (final raw in rawArrows) {
    if (arrows.length == count) break;
    if (raw is! Map) continue;
    final x1 = _doubleValue(raw['x1']);
    final y1 = _doubleValue(raw['y1']);
    final x2 = _doubleValue(raw['x2']);
    final y2 = _doubleValue(raw['y2']);
    if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
    final localX1 = x1 - sourceX;
    final localY1 = y1 - sourceY;
    final localX2 = x2 - sourceX;
    final localY2 = y2 - sourceY;
    if (localX1 < 0 ||
        localY1 < 0 ||
        localX2 < 0 ||
        localY2 < 0 ||
        localX1 >= sourceWidth ||
        localY1 >= sourceHeight ||
        localX2 >= sourceWidth ||
        localY2 >= sourceHeight) {
      continue;
    }
    arrows.add(
      ArrowCandidate(
        x1: x1,
        y1: y1,
        x2: x2,
        y2: y2,
        probability: (_intValue(raw['probability']) ?? 0).clamp(0, 100),
      ),
    );
  }
  if (arrows.isEmpty) return null;

  final colorText = (snapshot['arrow_color'] as String? ?? '#c94a40')
      .trim()
      .replaceFirst('#', '');
  final parsedColor = RegExp(r'^[0-9a-fA-F]{6}$').hasMatch(colorText)
      ? int.parse(colorText, radix: 16)
      : 0xc94a40;
  final thickness = (_doubleValue(snapshot['arrow_thickness']) ?? 1.0).clamp(
    0.6,
    2.0,
  );
  final opacity = (_doubleValue(snapshot['arrow_opacity']) ?? 0.8).clamp(
    0.2,
    1.0,
  );
  final style = snapshot['arrow_style'] == 'dashed'
      ? 'dashed'
      : snapshot['arrow_style'] == 'outline'
      ? 'outline'
      : 'solid';
  final look = ArrowLook(
    color: 0xFF000000 | parsedColor,
    thickness: thickness,
    opacity: opacity,
    style: style,
    count: count,
  );
  final stroke =
      math.max(
        4.0 * effectiveDensity,
        math.min(boardWidth, boardHeight) * 0.017,
      ) *
      look.thickness;
  final fontSize = math.max(
    11.0 * effectiveDensity,
    math.min(
      math.min(boardWidth, boardHeight) * 0.033,
      20.0 * effectiveDensity,
    ),
  );
  final margin = stroke * 4 + fontSize * 2.5 + 12 * effectiveDensity;
  var minX = double.infinity;
  var minY = double.infinity;
  var maxX = double.negativeInfinity;
  var maxY = double.negativeInfinity;
  for (final arrow in arrows) {
    final x1 = arrow.x1 - sourceX;
    final y1 = arrow.y1 - sourceY;
    final x2 = arrow.x2 - sourceX;
    final y2 = arrow.y2 - sourceY;
    minX = math.min(minX, math.min(x1, x2));
    minY = math.min(minY, math.min(y1, y2));
    maxX = math.max(maxX, math.max(x1, x2));
    maxY = math.max(maxY, math.max(y1, y2));
  }
  final boardLeft = boardX - sourceX;
  final boardTop = boardY - sourceY;
  final boardRight = boardLeft + boardWidth;
  final boardBottom = boardTop + boardHeight;
  final left = (minX - margin).floor().clamp(boardLeft, boardRight - 1);
  final top = (minY - margin).floor().clamp(boardTop, boardBottom - 1);
  final right = (maxX + margin).ceil().clamp(left + 1, boardRight);
  final bottom = (maxY + margin).ceil().clamp(top + 1, boardBottom);
  final width = right - left;
  final height = bottom - top;
  if (width <= 0 ||
      height <= 0 ||
      width > _maxOverlaySide ||
      height > _maxOverlaySide ||
      width * height > _maxOverlayPixels) {
    return null;
  }
  final key = <String>[
    style,
    look.color.toRadixString(16),
    thickness.toStringAsFixed(3),
    opacity.toStringAsFixed(3),
    '$count',
    '$sourceX,$sourceY,${sourceWidth}x$sourceHeight',
    '$boardX,$boardY,${boardWidth}x$boardHeight',
    effectiveDensity.toStringAsFixed(3),
    '$left,$top,${width}x$height',
    for (final arrow in arrows)
      '${arrow.x1},${arrow.y1},${arrow.x2},${arrow.y2},${arrow.probability}',
  ].join('|');
  return ArrowOverlayPlan(
    key: key,
    arrows: arrows,
    look: look,
    sourceX: sourceX,
    sourceY: sourceY,
    sourceWidth: sourceWidth,
    sourceHeight: sourceHeight,
    boardX: boardX,
    boardY: boardY,
    boardWidth: boardWidth,
    boardHeight: boardHeight,
    left: left,
    top: top,
    width: width,
    height: height,
    layerAlpha: arrowLayerAlpha(opacity),
    density: effectiveDensity,
  );
}

int? _intValue(Object? value) =>
    value is num && value.isFinite ? value.toInt() : null;

double? _doubleValue(Object? value) =>
    value is num && value.isFinite ? value.toDouble() : null;

class ArrowOverlayFrame {
  final int x;
  final int y;
  final int width;
  final int height;
  final int sourceX;
  final int sourceY;
  final int sourceWidth;
  final int sourceHeight;
  final int layerAlpha;
  final Uint8List pixels;
  final Uint32List sparse;

  const ArrowOverlayFrame({
    required this.x,
    required this.y,
    required this.width,
    required this.height,
    required this.sourceX,
    required this.sourceY,
    required this.sourceWidth,
    required this.sourceHeight,
    required this.layerAlpha,
    required this.pixels,
    required this.sparse,
  });
}

Future<ArrowOverlayFrame?> renderArrowOverlay(ArrowOverlayPlan plan) async {
  final width = plan.width;
  final height = plan.height;
  final recorder = ui.PictureRecorder();
  final canvas = ui.Canvas(recorder);
  final colors = arrowCandidateColors(plan.look.color);
  final stroke = plan.stroke;
  final headLength = plan.headLength;
  final headHalf = plan.headHalf;
  final fontSize = plan.fontSize;
  final originX = plan.cropX.toDouble();
  final originY = plan.cropY.toDouble();
  final linePaint = ui.Paint()
    ..isAntiAlias = true
    ..style = ui.PaintingStyle.stroke
    ..strokeCap = ui.StrokeCap.round
    ..strokeJoin = ui.StrokeJoin.round;
  final headPaint = ui.Paint()..isAntiAlias = true;
  final labelPaint = ui.Paint()
    ..isAntiAlias = true
    ..style = ui.PaintingStyle.fill
    ..color = const Color(0xFF211617);
  final labelBorder = ui.Paint()
    ..isAntiAlias = true
    ..style = ui.PaintingStyle.stroke
    ..strokeWidth = math.max(1.5 * plan.density, plan.density);
  final padH = fontSize * 0.42;
  final padV = fontSize * 0.22;
  final textStyle = TextStyle(
    color: const Color(0xFFF6EAE7),
    fontSize: fontSize,
    fontWeight: FontWeight.bold,
    height: 1.0,
  );

  for (var index = plan.arrows.length - 1; index >= 0; index--) {
    final arrow = plan.arrows[index];
    final x1 = arrow.x1 - originX;
    final y1 = arrow.y1 - originY;
    final x2 = arrow.x2 - originX;
    final y2 = arrow.y2 - originY;
    final dx = x2 - x1;
    final dy = y2 - y1;
    final length = math.sqrt(dx * dx + dy * dy);
    if (length < 1) continue;
    final ux = dx / length;
    final uy = dy / length;
    final color = Color(colors[index % colors.length]);
    labelBorder.color = color;
    final start = math.min(length * 0.16, stroke * 2.2);
    final end = math.max(start + 1, length - headLength * 0.82);
    final ax = x1 + ux * start;
    final ay = y1 + uy * start;
    final bx = x1 + ux * end;
    final by = y1 + uy * end;
    linePaint
      ..color = color
      ..strokeWidth = stroke * (index == 0 ? 1.15 : 1.0);
    if (plan.look.style == 'dashed') {
      final dash = stroke * 2.4;
      final gap = stroke * 1.6;
      final segment = end - start;
      var position = 0.0;
      while (position < segment) {
        final segmentEnd = math.min(position + dash, segment);
        final from = position / segment;
        final to = segmentEnd / segment;
        canvas.drawLine(
          Offset(ax + (bx - ax) * from, ay + (by - ay) * from),
          Offset(ax + (bx - ax) * to, ay + (by - ay) * to),
          linePaint,
        );
        position = segmentEnd + gap;
      }
    } else {
      canvas.drawLine(Offset(ax, ay), Offset(bx, by), linePaint);
    }
    final tipX = x1 + ux * (length - stroke * 0.35);
    final tipY = y1 + uy * (length - stroke * 0.35);
    final baseX = tipX - ux * headLength;
    final baseY = tipY - uy * headLength;
    final perpX = -uy;
    final perpY = ux;
    final head = ui.Path()
      ..moveTo(tipX, tipY)
      ..lineTo(baseX + perpX * headHalf, baseY + perpY * headHalf)
      ..lineTo(baseX - perpX * headHalf, baseY - perpY * headHalf)
      ..close();
    if (plan.look.style == 'outline') {
      headPaint
        ..style = ui.PaintingStyle.stroke
        ..strokeWidth = math.max(1.5 * plan.density, stroke * 0.55)
        ..strokeJoin = ui.StrokeJoin.round
        ..color = color;
    } else {
      headPaint
        ..style = ui.PaintingStyle.fill
        ..color = color;
    }
    canvas.drawPath(head, headPaint);
    final painter = TextPainter(
      text: TextSpan(text: '${arrow.probability}%', style: textStyle),
      textDirection: TextDirection.ltr,
      maxLines: 1,
    )..layout();
    final boxW = painter.width + padH * 2;
    final boxH = fontSize + padV * 2;
    final midX = arrow.x1 + (arrow.x2 - arrow.x1) * 0.5;
    final midY = arrow.y1 + (arrow.y2 - arrow.y1) * 0.5;
    final side = index.isEven ? 1.0 : -1.0;
    final shift = stroke * 2.1 + boxH * 0.45;
    final edge = 2.0 * plan.density;
    var left = midX + perpX * shift * side - boxW / 2;
    var top = midY + perpY * shift * side - boxH / 2;
    left = left.clamp(
      plan.boardX + edge,
      math.max(plan.boardX + edge, plan.boardX + plan.boardWidth - boxW - edge),
    );
    top = top.clamp(
      plan.boardY + edge,
      math.max(
        plan.boardY + edge,
        plan.boardY + plan.boardHeight - boxH - edge,
      ),
    );
    final rect = Rect.fromLTWH(left - originX, top - originY, boxW, boxH);
    final corner = math.min(boxH * 0.32, 9.0 * plan.density);
    final rrect = RRect.fromRectAndRadius(rect, Radius.circular(corner));
    canvas.drawRRect(rrect, labelPaint);
    canvas.drawRRect(rrect, labelBorder);
    painter.paint(
      canvas,
      Offset(
        rect.left + (boxW - painter.width) / 2,
        rect.top + (boxH - painter.height) / 2,
      ),
    );
    painter.dispose();
  }
  final picture = recorder.endRecording();
  ui.Image? image;
  try {
    image = await picture.toImage(width, height);
    final data = await image.toByteData(format: ui.ImageByteFormat.rawRgba);
    if (data == null) return null;
    final pixels = Uint8List.fromList(
      data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
    );
    final sparse = <int>[];
    for (var index = 0; index < width * height; index++) {
      final offset = index * 4;
      final alpha = pixels[offset + 3];
      if (alpha == 0) continue;
      final r = ((pixels[offset] * 255) / alpha).round().clamp(0, 255);
      final g = ((pixels[offset + 1] * 255) / alpha).round().clamp(0, 255);
      final b = ((pixels[offset + 2] * 255) / alpha).round().clamp(0, 255);
      final effective = blendedArrowAlpha(alpha, plan.layerAlpha);
      sparse
        ..add(index)
        ..add((effective << 24) | (r << 16) | (g << 8) | b);
      if (sparse.length ~/ 2 > _maxArrowLayerPixels) return null;
    }
    if (sparse.isEmpty) return null;
    return ArrowOverlayFrame(
      x: plan.cropX,
      y: plan.cropY,
      width: width,
      height: height,
      sourceX: plan.sourceX,
      sourceY: plan.sourceY,
      sourceWidth: plan.sourceWidth,
      sourceHeight: plan.sourceHeight,
      layerAlpha: plan.layerAlpha,
      pixels: pixels,
      sparse: Uint32List.fromList(sparse),
    );
  } catch (error) {
    debugPrint('Arrow overlay render failed: $error');
    return null;
  } finally {
    image?.dispose();
    picture.dispose();
  }
}

/// Owns the desktop overlay lifecycle: renders only when the visible arrows change,
/// publishes the layer for capture restoration, and keeps the native window in sync.
class DesktopArrowOverlay {
  String? _key;
  String? _failedKey;
  _OverlayRequest? _active;
  bool _showing = false;
  int _generation = 0;

  Future<void> update(
    Map<String, dynamic>? snapshot, {
    required bool isAndroid,
    required PilotController controller,
  }) async {
    if (isAndroid) return;
    final plan = planArrowOverlay(snapshot, density: arrowDevicePixelRatio());
    if (plan == null) {
      await hide(controller: controller);
      return;
    }
    if (_showing && _key == plan.key) return;
    if (_active?.key == plan.key || _failedKey == plan.key) return;
    final request = _OverlayRequest(plan.key, ++_generation);
    _active = request;
    ArrowOverlayFrame? frame;
    try {
      frame = await renderArrowOverlay(plan);
    } catch (error) {
      debugPrint('Arrow overlay plan failed: $error');
      frame = null;
    }
    if (_active != request || request.generation != _generation) return;
    if (frame == null) {
      final hiddenGeneration = _generation + 1;
      await hide(controller: controller);
      if (_generation == hiddenGeneration && _active == null) {
        _failedKey = plan.key;
      }
      return;
    }
    controller.publishDesktopArrowLayer(
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      pairs: frame.sparse,
    );
    final shown = await DesktopPlatform.updateArrows(
      visible: true,
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      sourceX: frame.sourceX,
      sourceY: frame.sourceY,
      sourceWidth: frame.sourceWidth,
      sourceHeight: frame.sourceHeight,
      layerAlpha: frame.layerAlpha,
      pixels: frame.pixels,
    );
    if (request.generation != _generation) {
      if (shown && !_showing && _active == null) {
        controller.clearDesktopArrowLayer();
        unawaited(DesktopPlatform.updateArrows(visible: false));
      }
      return;
    }
    _active = null;
    if (!shown) {
      controller.clearDesktopArrowLayer();
      _showing = false;
      _key = null;
      _failedKey = plan.key;
      debugPrint('Desktop arrow overlay is unavailable on this display');
      return;
    }
    _key = plan.key;
    _showing = true;
  }

  Future<void> hide({required PilotController controller}) async {
    final generation = ++_generation;
    final hadOverlay = _showing || _active != null;
    _active = null;
    _showing = false;
    _key = null;
    _failedKey = null;
    if (!hadOverlay) return;
    try {
      await DesktopPlatform.updateArrows(visible: false);
    } finally {
      // A newer update may have started while hiding; keep its layer registered.
      if (_generation == generation && _active == null && !_showing) {
        controller.clearDesktopArrowLayer();
      }
    }
  }
}

class _OverlayRequest {
  final String key;
  final int generation;
  const _OverlayRequest(this.key, this.generation);
}
