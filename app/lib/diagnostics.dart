import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' show FontFeature;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import 'app_theme.dart';
import 'native_client.dart';
import 'pilot_controller.dart';

void reportNativeError(String message) {
  try {
    NativeClient.discover().request({
      'command': 'report_error',
      'message': String.fromCharCodes(message.runes.take(16 * 1024)),
    });
  } catch (error) {
    debugPrint('Native diagnostics unavailable: $error');
  }
}

void installErrorReporting() {
  final previous = FlutterError.onError;
  FlutterError.onError = (details) {
    reportNativeError(
      'Flutter: ${details.exceptionAsString()}\n${details.stack ?? ''}',
    );
    previous?.call(details);
  };
  final previousPlatform = PlatformDispatcher.instance.onError;
  PlatformDispatcher.instance.onError = (error, stack) {
    reportNativeError('Dart: $error\n$stack');
    return previousPlatform?.call(error, stack) ?? false;
  };
}

class DiagnosticsDialog extends StatefulWidget {
  final PilotController controller;
  const DiagnosticsDialog({super.key, required this.controller});
  @override
  State<DiagnosticsDialog> createState() => _DiagnosticsDialogState();
}

class _DiagnosticsDialogState extends State<DiagnosticsDialog> {
  late Future<Map<String, dynamic>> details = widget.controller.diagnostics();
  String? error;
  bool opening = false;
  Future<void> open() async {
    setState(() {
      opening = true;
      error = null;
    });
    try {
      await widget.controller.openLogs();
    } catch (failure) {
      if (mounted) setState(() => error = '$failure');
    } finally {
      if (mounted) setState(() => opening = false);
    }
  }

  String _captureHealth(Map calibration) {
    final state = widget.controller.state;
    final platform = widget.controller.platformState;
    final ready = state?['capture_ready'] == true;
    final sharing = platform?['capture'] == true && ready;
    final active = widget.controller.isAndroid ? sharing : ready;
    if (!active) {
      final platformError = platform?['error'];
      final stateError = state?['error'];
      final reason = platformError is String && platformError.isNotEmpty
          ? platformError
          : stateError is String && stateError.isNotEmpty
          ? stateError
          : null;
      return reason == null ? 'Not active' : 'Stopped · $reason';
    }
    final age = calibration['captured_age_ms'];
    final parts = <String>[
      widget.controller.isAndroid ? 'Sharing display' : 'Capture ready',
      if (widget.controller.isAndroid && platform?['touch'] == true)
        'touch ready',
      if (age is num) 'frame ${age.round()} ms ago',
    ];
    return parts.join(' · ');
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Diagnostics'),
    content: SizedBox(
      width: 320,
      height: (MediaQuery.sizeOf(context).height * .62).clamp(220, 460),
      child: FutureBuilder<Map<String, dynamic>>(
        future: details,
        builder: (context, snapshot) {
          if (snapshot.hasError) return Text('${snapshot.error}');
          final info = snapshot.data;
          if (info == null) {
            return const Center(child: CircularProgressIndicator());
          }
          final system = info['system'] as Map;
          final calibration = info['calibration'] as Map? ?? const {};
          final stats = info['stats'] as Map? ?? const {};
          return SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${system['os']} · ${system['architecture']}\n${system['cpu_brand']}\n${system['cpu_cores']} logical CPUs',
                  style: const TextStyle(
                    fontSize: 12,
                    color: HxPalette.textSecondary,
                    height: 1.4,
                  ),
                ),
                const SizedBox(height: 10),
                _CalibrationPanel(
                  calibration: calibration,
                  android: widget.controller.isAndroid,
                  controller: widget.controller,
                ),
                const SizedBox(height: 10),
                _DiagnosticsSection(
                  title: 'Session statistics',
                  child: Column(
                    children: [
                      _StatRow(
                        label: 'Capture health',
                        value: _captureHealth(calibration),
                      ),
                      _StatRow(
                        label: 'Verified moves',
                        value: '${stats['verified_moves'] as num? ?? 0}',
                      ),
                      _StatRow(
                        label: 'Average think time',
                        value: _formatThinkTime(stats['average_think_ms']),
                      ),
                      _StatRow(
                        label: 'Detection retries',
                        value: '${stats['detection_retries'] as num? ?? 0}',
                      ),
                      _StatRow(
                        label: 'Detection failures',
                        value: '${stats['detection_failures'] as num? ?? 0}',
                      ),
                      _StatRow(
                        label: 'Capture losses',
                        value: '${stats['capture_losses'] as num? ?? 0}',
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 10),
                const Text(
                  'Logs',
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: HxPalette.text,
                  ),
                ),
                const SizedBox(height: 6),
                SelectableText(
                  info['log_path'] as String? ?? 'File logging unavailable',
                  style: const TextStyle(
                    fontSize: 12,
                    color: HxPalette.textMuted,
                  ),
                ),
                if (info['write_error'] != null)
                  Text(
                    info['write_error'] as String,
                    style: const TextStyle(color: HxPalette.warning),
                  ),
                if (info['dropped_records'] != 0)
                  Text(
                    'Log queue overflow: ${info['dropped_records']} file records omitted',
                    style: const TextStyle(color: HxPalette.warning),
                  ),
                const SizedBox(height: 8),
                if (error != null)
                  Text(
                    error!,
                    style: const TextStyle(color: HxPalette.warning),
                  ),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: HxPalette.background,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: HxPalette.border),
                  ),
                  child: SelectableText(
                    info['tail'] as String? ?? '',
                    style: const TextStyle(
                      fontFamily: 'monospace',
                      fontSize: 11,
                      height: 1.4,
                      color: HxPalette.textSecondary,
                    ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    ),
    actions: [
      TextButton(
        onPressed: opening ? null : open,
        child: Text(
          widget.controller.isAndroid
              ? 'Share recent logs'
              : 'Open logs folder',
        ),
      ),
      TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: const Text('Close'),
      ),
    ],
  );
}

String _formatThinkTime(dynamic value) {
  if (value is! num) return 'No moves yet';
  final millis = value.round();
  if (millis < 1000) return '$millis ms';
  final seconds = millis / 1000;
  return '${seconds.toStringAsFixed(seconds >= 10 ? 1 : 2)} s';
}

class _DiagnosticsSection extends StatelessWidget {
  final String title;
  final Widget child;
  const _DiagnosticsSection({required this.title, required this.child});
  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    padding: const EdgeInsets.all(10),
    decoration: BoxDecoration(
      color: HxPalette.surfaceRaised,
      borderRadius: BorderRadius.circular(8),
      border: Border.all(color: HxPalette.border),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: const TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w600,
            color: HxPalette.text,
          ),
        ),
        const SizedBox(height: 6),
        child,
      ],
    ),
  );
}

class _StatRow extends StatelessWidget {
  final String label;
  final String value;
  const _StatRow({required this.label, required this.value});
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 2),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 112,
          child: Text(
            label,
            style: const TextStyle(
              fontSize: 11.5,
              color: HxPalette.textMuted,
              height: 1.3,
            ),
          ),
        ),
        Expanded(
          child: Text(
            value,
            style: const TextStyle(
              fontSize: 11.5,
              color: HxPalette.textSecondary,
              height: 1.3,
            ),
          ),
        ),
      ],
    ),
  );
}

class _DetBox {
  final Rect rect;
  final int classId;
  const _DetBox(this.rect, this.classId);
}

class _CalibrationPanel extends StatefulWidget {
  final Map calibration;
  final bool android;
  final PilotController controller;
  const _CalibrationPanel({
    required this.calibration,
    required this.android,
    required this.controller,
  });

  static Rect? parseBounds(dynamic value) {
    if (value is! List || value.length != 4) return null;
    final numbers = value.whereType<num>().toList();
    if (numbers.length != 4) return null;
    return Rect.fromLTRB(
      numbers[0].toDouble(),
      numbers[1].toDouble(),
      numbers[2].toDouble(),
      numbers[3].toDouble(),
    );
  }

  static List<_DetBox> parseBoxes(dynamic value) {
    final boxes = <_DetBox>[];
    if (value is! List) return boxes;
    for (final item in value) {
      if (item is! Map) continue;
      final x = (item['x'] as num?)?.toDouble();
      final y = (item['y'] as num?)?.toDouble();
      final w = (item['width'] as num?)?.toDouble();
      final h = (item['height'] as num?)?.toDouble();
      if (x == null || y == null || w == null || h == null) continue;
      if (!x.isFinite || !y.isFinite || !w.isFinite || !h.isFinite) continue;
      boxes.add(
        _DetBox(
          Rect.fromLTWH(x, y, w, h),
          (item['class_id'] as num?)?.toInt() ?? 0,
        ),
      );
    }
    return boxes;
  }

  static String describe(Rect? rect) => rect == null
      ? '—'
      : '${rect.width.round()}×${rect.height.round()} at (${rect.left.round()}, ${rect.top.round()})';

  @override
  State<_CalibrationPanel> createState() => _CalibrationPanelState();
}

class _CalibrationPanelState extends State<_CalibrationPanel> {
  late final TextEditingController _x;
  late final TextEditingController _y;
  late final TextEditingController _w;
  late final TextEditingController _h;
  late final TextEditingController _fen;
  String? _manualError;
  String? _notice;

  @override
  void initState() {
    super.initState();
    _x = TextEditingController();
    _y = TextEditingController();
    _w = TextEditingController();
    _h = TextEditingController();
    _fen = TextEditingController();
    final state = widget.controller.state;
    final manual = state?['manual_board'];
    final detected = _detectedBoardPercent();
    final initial = _percentRect(manual) ?? detected;
    if (initial != null) {
      _setBoardFields(initial);
    }
    _fen.text = state?['manual_fen'] as String? ?? '';
    widget.controller.addListener(_controllerChanged);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_controllerChanged);
    _x.dispose();
    _y.dispose();
    _w.dispose();
    _h.dispose();
    _fen.dispose();
    super.dispose();
  }

  void _controllerChanged() {
    if (mounted) setState(() {});
  }

  static String _formatPercent(double fraction) {
    final text = (fraction * 100).clamp(0, 100).toStringAsFixed(2);
    return text.replaceFirst(RegExp(r'\.?0+$'), '');
  }

  List<double>? _percentRect(dynamic value) {
    if (value is! List || value.length != 4) return null;
    final numbers = value.whereType<num>().map((n) => n.toDouble()).toList();
    if (numbers.length != 4 || numbers.any((n) => !n.isFinite)) return null;
    return [
      numbers[0] * 100,
      numbers[1] * 100,
      numbers[2] * 100,
      numbers[3] * 100,
    ];
  }

  List<double>? _detectedBoardPercent() {
    final board = _CalibrationPanel.parseBounds(widget.calibration['board']);
    final width = (widget.calibration['width'] as num?)?.toDouble();
    final height = (widget.calibration['height'] as num?)?.toDouble();
    if (board == null ||
        width == null ||
        height == null ||
        !width.isFinite ||
        !height.isFinite ||
        width <= 0 ||
        height <= 0) {
      return null;
    }
    return [
      board.left / width * 100,
      board.top / height * 100,
      board.width / width * 100,
      board.height / height * 100,
    ];
  }

  void _setBoardFields(List<double> values) {
    _x.text = _CalibrationPanelState._formatPercent(values[0] / 100);
    _y.text = _CalibrationPanelState._formatPercent(values[1] / 100);
    _w.text = _CalibrationPanelState._formatPercent(values[2] / 100);
    _h.text = _CalibrationPanelState._formatPercent(values[3] / 100);
  }

  double? _percentage(TextEditingController field) {
    final text = field.text.trim().replaceAll(',', '.');
    if (text.isEmpty) return null;
    final value = double.tryParse(text);
    return value != null && value.isFinite ? value : null;
  }

  void _apply(Map<String, dynamic> values, String notice) {
    widget.controller.configure(values);
    final error = widget.controller.error;
    if (!mounted) return;
    setState(() {
      _manualError = error;
      _notice = error == null ? notice : null;
      if (error == null && values.containsKey('manual_fen')) {
        final normalized =
            widget.controller.state?['manual_fen'] as String? ??
            values['manual_fen'] as String?;
        if (normalized != null) _fen.text = normalized;
      }
    });
  }

  void _applyBoard() {
    final x = _percentage(_x);
    final y = _percentage(_y);
    final w = _percentage(_w);
    final h = _percentage(_h);
    String? problem;
    if (x == null || y == null || w == null || h == null) {
      problem = 'Enter numbers for X, Y, width and height in percent.';
    } else if (x < 0 ||
        y < 0 ||
        w <= 0 ||
        h <= 0 ||
        x + w > 100.01 ||
        y + h > 100.01) {
      problem = 'Use a positive rectangle that fits inside the frame (0–100%).';
    }
    if (problem != null) {
      setState(() {
        _manualError = problem;
        _notice = null;
      });
      return;
    }
    var left = x!.clamp(0, 100).toDouble();
    var top = y!.clamp(0, 100).toDouble();
    var width = w!.clamp(0, 100).toDouble();
    var height = h!.clamp(0, 100).toDouble();
    if (left + width > 100) width = 100 - left;
    if (top + height > 100) height = 100 - top;
    if (width <= 0 || height <= 0) {
      setState(() {
        _manualError = 'Use a positive rectangle that fits inside the frame.';
        _notice = null;
      });
      return;
    }
    _apply({
      'manual_board': [left / 100, top / 100, width / 100, height / 100],
    }, 'Board rectangle saved. It applies to the next capture.');
  }

  void _applyFen() {
    final text = _fen.text.trim();
    if (text.isEmpty) {
      setState(() {
        _manualError = 'Enter a corrected FEN first.';
        _notice = null;
      });
      return;
    }
    _apply({'manual_fen': text}, 'Corrected FEN saved as fallback.');
  }

  Widget _boardField(String label, Key key, TextEditingController controller) =>
      TextField(
        key: key,
        controller: controller,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        textInputAction: TextInputAction.next,
        style: const TextStyle(
          fontSize: 12.5,
          color: HxPalette.text,
          fontFeatures: [FontFeature.tabularFigures()],
        ),
        decoration: InputDecoration(
          labelText: label,
          suffixText: '%',
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 8,
            vertical: 10,
          ),
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
        ),
      );

  Widget _manualCalibration() {
    final state = widget.controller.state;
    final manualColor = state?['manual_color'] as String?;
    final hasBoard = state?['manual_board'] != null;
    final hasFen = state?['manual_fen'] != null;
    final summary = <String>[
      if (hasBoard) 'Board rectangle',
      if (manualColor != null)
        manualColor == 'w' ? 'White fallback' : 'Black fallback',
      if (hasFen) 'Corrected FEN',
    ];
    final detected = _detectedBoardPercent();
    return ExpansionTile(
      key: const Key('manual-calibration'),
      tilePadding: EdgeInsets.zero,
      childrenPadding: const EdgeInsets.only(bottom: 6),
      expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
      shape: const Border(),
      collapsedShape: const Border(),
      backgroundColor: Colors.transparent,
      collapsedBackgroundColor: Colors.transparent,
      dense: true,
      title: const Text(
        'Manual calibration',
        style: TextStyle(fontSize: 13, color: HxPalette.textSecondary),
      ),
      subtitle: Text(
        summary.isEmpty ? 'Automatic detection' : summary.join(' · '),
        style: const TextStyle(fontSize: 11.5, color: HxPalette.textMuted),
      ),
      children: [
        const Text(
          'Fallback color in Auto',
          style: TextStyle(fontSize: 12.5, color: HxPalette.textSecondary),
        ),
        const SizedBox(height: 4),
        SegmentedButton<String>(
          key: const Key('manual-color'),
          showSelectedIcon: false,
          style: SegmentedButton.styleFrom(
            minimumSize: const Size(0, 38),
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
          ),
          segments: const [
            ButtonSegment(value: 'auto', label: Text('Auto')),
            ButtonSegment(value: 'w', label: Text('White')),
            ButtonSegment(value: 'b', label: Text('Black')),
          ],
          selected: {manualColor ?? 'auto'},
          onSelectionChanged: (value) {
            final color = value.single;
            _apply(
              {'manual_color': color},
              color == 'auto'
                  ? 'Color fallback cleared; Automatic detection applies.'
                  : 'Color fallback set to ${color == 'w' ? 'White' : 'Black'}.',
            );
          },
        ),
        const SizedBox(height: 12),
        const Text(
          'Board rectangle (% of captured frame)',
          style: TextStyle(fontSize: 12.5, color: HxPalette.textSecondary),
        ),
        const SizedBox(height: 6),
        Row(
          children: [
            Expanded(child: _boardField('X', const Key('manual-board-x'), _x)),
            const SizedBox(width: 6),
            Expanded(child: _boardField('Y', const Key('manual-board-y'), _y)),
          ],
        ),
        const SizedBox(height: 6),
        Row(
          children: [
            Expanded(
              child: _boardField('Width', const Key('manual-board-w'), _w),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: _boardField('Height', const Key('manual-board-h'), _h),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 6,
          runSpacing: 4,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            FilledButton(
              key: const Key('manual-board-apply'),
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 38),
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              onPressed: _applyBoard,
              child: const Text('Apply board'),
            ),
            OutlinedButton(
              key: const Key('manual-board-clear'),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 38),
                padding: const EdgeInsets.symmetric(horizontal: 10),
              ),
              onPressed: hasBoard
                  ? () => _apply({
                      'manual_board': null,
                    }, 'Board rectangle cleared.')
                  : null,
              child: const Text('Clear'),
            ),
            TextButton(
              key: const Key('manual-board-use-detected'),
              onPressed: detected == null
                  ? null
                  : () {
                      setState(() {
                        _setBoardFields(detected);
                        _manualError = null;
                        _notice = 'Copied the detected board; review it, then Apply board.';
                      });
                    },
              child: const Text('Use detected'),
            ),
          ],
        ),
        const SizedBox(height: 12),
        const Text(
          'Corrected FEN fallback',
          style: TextStyle(fontSize: 12.5, color: HxPalette.textSecondary),
        ),
        const SizedBox(height: 2),
        const Text(
          'Used only when automatic piece reading fails. The active side follows Play/Auto.',
          style: TextStyle(
            fontSize: 11,
            color: HxPalette.textMuted,
            height: 1.3,
          ),
        ),
        const SizedBox(height: 6),
        TextField(
          key: const Key('manual-fen-field'),
          controller: _fen,
          minLines: 2,
          maxLines: 4,
          style: const TextStyle(
            fontFamily: 'monospace',
            fontSize: 11.5,
            height: 1.35,
            color: HxPalette.text,
          ),
          decoration: InputDecoration(
            hintText: '8/8/8/8/8/8/8/K6k w - - 0 1',
            hintStyle: const TextStyle(
              fontFamily: 'monospace',
              fontSize: 11.5,
              color: HxPalette.textMuted,
            ),
            isDense: true,
            contentPadding: const EdgeInsets.all(8),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
          ),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 6,
          runSpacing: 4,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            FilledButton(
              key: const Key('manual-fen-apply'),
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 38),
                padding: const EdgeInsets.symmetric(horizontal: 12),
              ),
              onPressed: _applyFen,
              child: const Text('Apply FEN'),
            ),
            OutlinedButton(
              key: const Key('manual-fen-clear'),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 38),
                padding: const EdgeInsets.symmetric(horizontal: 10),
              ),
              onPressed: hasFen
                  ? () {
                      _fen.clear();
                      _apply({'manual_fen': null}, 'Corrected FEN cleared.');
                    }
                  : null,
              child: const Text('Clear'),
            ),
          ],
        ),
        if (_manualError != null || _notice != null) ...[
          const SizedBox(height: 8),
          Text(
            _manualError ?? _notice!,
            key: const Key('manual-calibration-status'),
            style: TextStyle(
              fontSize: 11.5,
              height: 1.3,
              color: _manualError != null
                  ? HxPalette.error
                  : HxPalette.textSecondary,
            ),
          ),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final calibration = widget.calibration;
    final android = widget.android;
    final preview = calibration['preview'];
    final width = (calibration['width'] as num?)?.toDouble();
    final height = (calibration['height'] as num?)?.toDouble();
    final board = _CalibrationPanel.parseBounds(calibration['board']);
    final overlay = _CalibrationPanel.parseBounds(calibration['overlay']);
    final fen = calibration['fen'] as String?;
    final detectionError = calibration['error'] as String?;
    final age = calibration['captured_age_ms'];
    Uint8List? image;
    if (preview is Map && preview['png_base64'] is String) {
      try {
        final bytes = base64Decode(preview['png_base64'] as String);
        if (bytes.isNotEmpty) image = bytes;
      } catch (_) {
        image = null;
      }
    }
    final hasPreview =
        image != null &&
        width != null &&
        height != null &&
        width > 0 &&
        height > 0;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: HxPalette.surfaceRaised,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: HxPalette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Board calibration',
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: HxPalette.text,
                  ),
                ),
              ),
              if (age is num)
                Text(
                  'frame ${age.round()} ms ago',
                  style: const TextStyle(
                    fontSize: 11,
                    color: HxPalette.textMuted,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          if (!hasPreview)
            const Text(
              'No captured frame yet. Run Play or Auto, then reopen Diagnostics to inspect the board, detections and floating overlay.',
              style: TextStyle(
                fontSize: 11.5,
                color: HxPalette.textSecondary,
                height: 1.35,
              ),
            )
          else ...[
            LayoutBuilder(
              builder: (context, constraints) {
                const maxHeight = 230.0;
                final scale = math.min(
                  constraints.maxWidth / width,
                  maxHeight / height,
                );
                final displayWidth = math.max(1.0, width * scale);
                final displayHeight = math.max(1.0, height * scale);
                return Center(
                  child: SizedBox(
                    width: displayWidth,
                    height: displayHeight,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(6),
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          Container(color: HxPalette.background),
                          Image.memory(
                            image!,
                            key: const Key('calibration-preview'),
                            fit: BoxFit.fill,
                            gaplessPlayback: true,
                          ),
                          CustomPaint(
                            painter: _CalibrationPainter(
                              frameWidth: width,
                              frameHeight: height,
                              board: board,
                              overlay: overlay,
                              boxes: _CalibrationPanel.parseBoxes(
                                calibration['boxes'],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              },
            ),
            const SizedBox(height: 8),
            const Wrap(
              spacing: 10,
              runSpacing: 4,
              children: [
                _LegendSwatch(color: HxPalette.warning, label: 'detections'),
                _LegendSwatch(color: HxPalette.success, label: 'board'),
                _LegendSwatch(color: HxPalette.error, label: 'overlay'),
              ],
            ),
            const SizedBox(height: 6),
            _CalibrationLine(
              label: 'Board',
              value: _CalibrationPanel.describe(board),
            ),
            _CalibrationLine(
              label: 'Overlay',
              value: overlay != null
                  ? _CalibrationPanel.describe(overlay)
                  : android
                  ? 'not reported yet'
                  : 'none on desktop',
            ),
            _CalibrationLine(
              label: 'Read',
              value: fen ?? detectionError ?? 'no result yet',
              warn: fen == null && detectionError != null,
            ),
            if (fen != null && detectionError != null)
              _CalibrationLine(
                label: 'Issue',
                value: detectionError,
                warn: true,
              ),
          ],
          const Divider(height: 22),
          _manualCalibration(),
        ],
      ),
    );
  }
}

class _LegendSwatch extends StatelessWidget {
  final Color color;
  final String label;
  const _LegendSwatch({required this.color, required this.label});
  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Container(
        width: 10,
        height: 3,
        decoration: BoxDecoration(
          color: color,
          borderRadius: BorderRadius.circular(2),
        ),
      ),
      const SizedBox(width: 4),
      Text(
        label,
        style: const TextStyle(fontSize: 10.5, color: HxPalette.textMuted),
      ),
    ],
  );
}

class _CalibrationLine extends StatelessWidget {
  final String label;
  final String value;
  final bool warn;
  const _CalibrationLine({
    required this.label,
    required this.value,
    this.warn = false,
  });
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 1.5),
    child: SelectableText.rich(
      TextSpan(
        children: [
          TextSpan(
            text: '$label: ',
            style: const TextStyle(fontSize: 11.5, color: HxPalette.textMuted),
          ),
          TextSpan(
            text: value,
            style: TextStyle(
              fontSize: 11.5,
              color: warn ? HxPalette.warning : HxPalette.textSecondary,
              height: 1.3,
            ),
          ),
        ],
      ),
    ),
  );
}

class _CalibrationPainter extends CustomPainter {
  final double frameWidth;
  final double frameHeight;
  final Rect? board;
  final Rect? overlay;
  final List<_DetBox> boxes;
  const _CalibrationPainter({
    required this.frameWidth,
    required this.frameHeight,
    required this.board,
    required this.overlay,
    required this.boxes,
  });

  @override
  void paint(Canvas canvas, Size size) {
    if (frameWidth <= 0 ||
        frameHeight <= 0 ||
        size.width <= 0 ||
        size.height <= 0) {
      return;
    }
    final sx = size.width / frameWidth;
    final sy = size.height / frameHeight;
    double mapX(double value) => (value * sx).clamp(0.0, size.width).toDouble();
    double mapY(double value) =>
        (value * sy).clamp(0.0, size.height).toDouble();
    Rect mapRect(Rect rect) => Rect.fromLTRB(
      mapX(rect.left),
      mapY(rect.top),
      mapX(rect.right),
      mapY(rect.bottom),
    );
    for (final box in boxes) {
      final isBoard = box.classId == 12;
      canvas.drawRect(
        mapRect(box.rect),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = isBoard ? 1.2 : 0.8
          ..color = (isBoard ? HxPalette.accentSoft : HxPalette.warning)
              .withValues(alpha: 0.55),
      );
    }
    if (board != null) {
      canvas.drawRect(
        mapRect(board!),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..color = HxPalette.success,
      );
    }
    if (overlay != null) {
      final rect = mapRect(overlay!);
      canvas.drawRect(
        rect,
        Paint()
          ..style = PaintingStyle.fill
          ..color = HxPalette.error.withValues(alpha: 0.18),
      );
      canvas.drawRect(
        rect,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5
          ..color = HxPalette.error,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _CalibrationPainter old) =>
      old.frameWidth != frameWidth ||
      old.frameHeight != frameHeight ||
      old.board != board ||
      old.overlay != overlay ||
      !listEquals(old.boxes, boxes);
}
