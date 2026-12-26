import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/services.dart';

class DesktopPlatform {
  static const channel = MethodChannel('hxegine/desktop');
  static Future<void> setupWindow(bool enabled, {required int height}) async {
    try {
      await channel.invokeMethod<void>('setupWindow', {
        'enabled': enabled,
        'height': height,
      });
    } on MissingPluginException {
      // Non-desktop frontends keep their normal screen size.
    }
  }

  /// macOS: hands focus back to the app showing the board before HxEgine clicks it.
  static Future<void> focusBoard() async {
    try {
      await channel
          .invokeMethod<bool>('focusBoard')
          .timeout(const Duration(milliseconds: 800));
    } on MissingPluginException {
      // Only macOS needs this.
    } on PlatformException {
      // Not fatal: the click may still activate the browser.
    } on TimeoutException {
      // Same as above.
    }
  }

  /// Updates the click-through desktop arrow overlay. Returns false when the native
  /// runner does not expose the overlay channel.
  static Future<bool> updateArrows({
    required bool visible,
    int x = 0,
    int y = 0,
    int width = 0,
    int height = 0,
    int sourceX = 0,
    int sourceY = 0,
    int sourceWidth = 0,
    int sourceHeight = 0,
    int layerAlpha = 0,
    Uint8List? pixels,
  }) async {
    try {
      await channel.invokeMethod<void>('updateArrows', {
        'visible': visible,
        'x': x,
        'y': y,
        'width': width,
        'height': height,
        'source_x': sourceX,
        'source_y': sourceY,
        'source_width': sourceWidth,
        'source_height': sourceHeight,
        'layer_alpha': layerAlpha,
        if (visible) 'pixels': pixels ?? Uint8List(0),
      });
      return true;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  static Future<Map<String, dynamic>?> returnTarget(Offset point) async {
    try {
      final value = await channel
          .invokeMapMethod<String, dynamic>('returnTarget', {
            'x': point.dx,
            'y': point.dy,
          })
          .timeout(const Duration(milliseconds: 500), onTimeout: () => null);
      return value;
    } on MissingPluginException {
      return null;
    }
  }
}
