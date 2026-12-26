import 'dart:convert';
import 'dart:ffi';
import 'dart:io';
import 'dart:typed_data';

typedef _AllocNative = Pointer<Uint8> Function(UintPtr);
typedef _Alloc = Pointer<Uint8> Function(int);
typedef _RequestNative = Pointer<Uint8> Function(Pointer<Uint8>, UintPtr);
typedef _Request = Pointer<Uint8> Function(Pointer<Uint8>, int);
typedef _FreeInputNative = Void Function(Pointer<Uint8>, UintPtr);
typedef _FreeInput = void Function(Pointer<Uint8>, int);
typedef _FreeResponseNative = Void Function(Pointer<Uint8>);
typedef _FreeResponse = void Function(Pointer<Uint8>);
typedef _ArrowLayerNative = Int32 Function(
  Uint64,
  Int32,
  Int32,
  Uint32,
  Uint32,
  Pointer<Uint8>,
  UintPtr,
);
typedef _ArrowLayer = int Function(
  int,
  int,
  int,
  int,
  int,
  Pointer<Uint8>,
  int,
);

/// Memory for both buffers is allocated/freed by the same Rust library.
class NativeClient {
  final String path;
  late final DynamicLibrary _library = DynamicLibrary.open(path);
  late final _Alloc _alloc = _library.lookupFunction<_AllocNative, _Alloc>(
    'hxegine_alloc',
  );
  late final _Request _request = _library
      .lookupFunction<_RequestNative, _Request>('hxegine_request');
  late final _FreeInput _freeInput = _library
      .lookupFunction<_FreeInputNative, _FreeInput>('hxegine_free_input');
  late final _FreeResponse _freeResponse = _library
      .lookupFunction<_FreeResponseNative, _FreeResponse>(
        'hxegine_free_response',
      );
  late final _ArrowLayer _arrowLayer = _library
      .lookupFunction<_ArrowLayerNative, _ArrowLayer>('hxegine_arrow_layer');

  NativeClient(this.path);
  factory NativeClient.discover() {
    final override = Platform.environment['HXEGINE_LIBRARY_PATH'];
    if (override != null) return NativeClient(override);
    final name = Platform.isWindows
        ? 'hxegine_runtime.dll'
        : Platform.isMacOS
        ? 'libhxegine_runtime.dylib'
        : 'libhxegine_runtime.so';
    if (Platform.isAndroid) return NativeClient(name);
    final executableDirectory = File(Platform.resolvedExecutable).parent;
    for (final file in [
      File('${executableDirectory.path}/$name'),
      File('${executableDirectory.path}/lib/$name'),
      // HxEgine.app/Contents/MacOS -> Contents/Frameworks
      File('${executableDirectory.path}/../Frameworks/$name'),
      File('${Directory.current.path}/../native/target/debug/$name'),
    ]) {
      if (file.existsSync()) return NativeClient(file.absolute.path);
    }
    throw StateError(
      'HxEgine native library is missing. Build the Rust runtime first.',
    );
  }

  /// Publishes sparse overlay pixels (local index + translucent ARGB pairs) so Linux
  /// capture can restore the covered board pixels before detection.
  void setArrowLayer({
    required int session,
    required int x,
    required int y,
    required int width,
    required int height,
    required Uint32List pairs,
  }) {
    final bytes = pairs.buffer.asUint8List(
      pairs.offsetInBytes,
      pairs.lengthInBytes,
    );
    Pointer<Uint8> input = nullptr;
    if (bytes.isNotEmpty) {
      input = _alloc(bytes.length);
      if (input == nullptr) {
        throw StateError('Arrow layer is too large to allocate');
      }
      input.asTypedList(bytes.length).setAll(0, bytes);
    }
    try {
      final code = _arrowLayer(
        session,
        x,
        y,
        width,
        height,
        input,
        bytes.length,
      );
      if (code != 0) {
        throw StateError('Native arrow layer was rejected ($code)');
      }
    } finally {
      if (input != nullptr) _freeInput(input, bytes.length);
    }
  }

  Map<String, dynamic> request(Map<String, dynamic> command) {
    final bytes = utf8.encode(jsonEncode(command));
    final input = _alloc(bytes.length);
    if (input == nullptr) {
      throw StateError('Native request is too large or cannot be allocated');
    }
    Pointer<Uint8> response = nullptr;
    try {
      input.asTypedList(bytes.length).setAll(0, bytes);
      response = _request(input, bytes.length);
      if (response == nullptr) throw StateError('Native response is missing');
      final output = <int>[];
      for (var i = 0; ; i++) {
        if (i >= 1024 * 1024) {
          throw StateError('Native response exceeded its size limit');
        }
        final byte = (response + i).value;
        if (byte == 0) break;
        output.add(byte);
      }
      final envelope = jsonDecode(utf8.decode(output)) as Map<String, dynamic>;
      if (envelope['ok'] != true) {
        throw StateError(
          envelope['error'] as String? ?? 'Native operation failed',
        );
      }
      return envelope['result'] as Map<String, dynamic>;
    } finally {
      if (response != nullptr) _freeResponse(response);
      _freeInput(input, bytes.length);
    }
  }
}
