#include "flutter_window.h"

#include <optional>
#include <cmath>
#include <cstdint>
#include <limits>
#include <vector>
#include <flutter/standard_method_codec.h>

#include "flutter/generated_plugin_registrant.h"

namespace {
#ifndef WDA_EXCLUDEFROMCAPTURE
#define WDA_EXCLUDEFROMCAPTURE 0x00000011
#endif

std::optional<double> Coordinate(const flutter::EncodableMap& arguments,
                                 const char* key) {
  const auto value = arguments.find(flutter::EncodableValue(key));
  if (value == arguments.end()) return std::nullopt;
  if (const auto* number = std::get_if<double>(&value->second)) return *number;
  if (const auto* number = std::get_if<int32_t>(&value->second)) return *number;
  if (const auto* number = std::get_if<int64_t>(&value->second)) return static_cast<double>(*number);
  return std::nullopt;
}

std::optional<int64_t> Integer(const flutter::EncodableMap& arguments,
                               const char* key) {
  const auto value = arguments.find(flutter::EncodableValue(key));
  if (value == arguments.end()) return std::nullopt;
  if (const auto* number = std::get_if<int32_t>(&value->second)) return *number;
  if (const auto* number = std::get_if<int64_t>(&value->second)) return *number;
  if (const auto* number = std::get_if<double>(&value->second)) {
    if (!std::isfinite(*number) || *number < std::numeric_limits<int32_t>::min() ||
        *number > std::numeric_limits<int32_t>::max()) {
      return std::nullopt;
    }
    return static_cast<int64_t>(std::llround(*number));
  }
  return std::nullopt;
}
}  // namespace

FlutterWindow::FlutterWindow(const flutter::DartProject& project)
    : project_(project) {}

FlutterWindow::~FlutterWindow() {}

bool FlutterWindow::OnCreate() {
  if (!Win32Window::OnCreate()) {
    return false;
  }

  RECT frame = GetClientArea();

  // The size here must match the window dimensions to avoid unnecessary surface
  // creation / destruction in the startup path.
  flutter_controller_ = std::make_unique<flutter::FlutterViewController>(
      frame.right - frame.left, frame.bottom - frame.top, project_);
  // Ensure that basic setup of the controller was successful.
  if (!flutter_controller_->engine() || !flutter_controller_->view()) {
    return false;
  }
  RegisterPlugins(flutter_controller_->engine());
  SetChildContent(flutter_controller_->view()->GetNativeWindow());
  desktop_channel_ = std::make_unique<flutter::MethodChannel<flutter::EncodableValue>>(
      flutter_controller_->engine()->messenger(), "hxegine/desktop",
      &flutter::StandardMethodCodec::GetInstance());
  desktop_channel_->SetMethodCallHandler([this](const auto& call, auto result) {
    HandleDesktopMethod(call, *result);
  });

  flutter_controller_->engine()->SetNextFrameCallback([&]() {
    this->Show();
  });

  // Flutter can complete the first frame before the "show window" callback is
  // registered. The following call ensures a frame is pending to ensure the
  // window is shown. It is a no-op if the first frame hasn't completed yet.
  flutter_controller_->ForceRedraw();

  return true;
}

void FlutterWindow::HandleDesktopMethod(
    const flutter::MethodCall<flutter::EncodableValue>& call,
    flutter::MethodResult<flutter::EncodableValue>& result) {
  if (call.method_name() == "setupWindow") {
    HandleSetupWindow(call.arguments(), result);
  } else if (call.method_name() == "returnTarget") {
    HandleReturnTarget(call.arguments(), result);
  } else if (call.method_name() == "updateArrows") {
    HandleUpdateArrows(call.arguments(), result);
  } else {
    result.NotImplemented();
  }
}

void FlutterWindow::HandleSetupWindow(
    const flutter::EncodableValue* arguments,
    flutter::MethodResult<flutter::EncodableValue>& result) {
  const auto* args = std::get_if<flutter::EncodableMap>(arguments);
  if (!args) { result.Error("setup", "Expected setup dimensions"); return; }
  const auto enabled_arg = args->find(flutter::EncodableValue("enabled"));
  const auto height_arg = args->find(flutter::EncodableValue("height"));
  const auto* enabled = enabled_arg == args->end() ? nullptr : std::get_if<bool>(&enabled_arg->second);
  const auto* height = height_arg == args->end() ? nullptr : std::get_if<int32_t>(&height_arg->second);
  if (!enabled || !height || *height < 160 || *height > 600) { result.Error("setup", "Invalid setup dimensions"); return; }
  if (!SetSetupMode(*enabled, static_cast<unsigned int>(*height))) { result.Error("setup", "Cannot resize setup window"); return; }
  result.Success();
}

void FlutterWindow::HandleReturnTarget(
    const flutter::EncodableValue* arguments,
    flutter::MethodResult<flutter::EncodableValue>& result) {
  const auto* args = std::get_if<flutter::EncodableMap>(arguments);
  if (!args) { result.Error("coordinates", "Expected a point"); return; }
  const auto x = Coordinate(*args, "x"), y = Coordinate(*args, "y");
  const HWND view = flutter_controller_->view()->GetNativeWindow();
  RECT rect{};
  const double scale = GetDpiForWindow(view) / 96.0;
  if (!x || !y || !std::isfinite(*x) || !std::isfinite(*y) || scale <= 0 ||
      !IsWindowVisible(view) || !GetClientRect(view, &rect) || *x < 0 || *y < 0 ||
      *x * scale >= rect.right || *y * scale >= rect.bottom) {
    result.Success(); return;
  }
  result.Success(flutter::EncodableValue(flutter::EncodableMap{
    {flutter::EncodableValue("window"), flutter::EncodableValue(reinterpret_cast<int64_t>(view))},
    {flutter::EncodableValue("x"), flutter::EncodableValue(static_cast<int32_t>(std::floor(*x * scale)))},
    {flutter::EncodableValue("y"), flutter::EncodableValue(static_cast<int32_t>(std::floor(*y * scale)))}}));
}

void FlutterWindow::HandleUpdateArrows(
    const flutter::EncodableValue* arguments,
    flutter::MethodResult<flutter::EncodableValue>& result) {
  const auto* args = std::get_if<flutter::EncodableMap>(arguments);
  if (!args) {
    HideArrowOverlay();
    result.Error("arrows", "Expected arrow overlay arguments");
    return;
  }
  const auto visible_arg = args->find(flutter::EncodableValue("visible"));
  const auto* visible = visible_arg == args->end() ? nullptr
      : std::get_if<bool>(&visible_arg->second);
  if (!visible) {
    HideArrowOverlay();
    result.Error("arrows", "Expected arrow visibility");
    return;
  }
  if (!*visible) {
    HideArrowOverlay();
    result.Success();
    return;
  }
  const auto x = Integer(*args, "x");
  const auto y = Integer(*args, "y");
  const auto width = Integer(*args, "width");
  const auto height = Integer(*args, "height");
  const auto layer_alpha = Integer(*args, "layer_alpha");
  const auto pixels_arg = args->find(flutter::EncodableValue("pixels"));
  const auto* pixels = pixels_arg == args->end() ? nullptr
      : std::get_if<std::vector<uint8_t>>(&pixels_arg->second);
  if (!x || !y || !width || !height || !layer_alpha || !pixels ||
      *width <= 0 || *height <= 0 || *width > 8192 || *height > 8192 ||
      *width > std::numeric_limits<int>::max() / 4 / *height ||
      *width * *height > 8000000 || *layer_alpha < 1 || *layer_alpha > 255 ||
      *x < std::numeric_limits<int32_t>::min() || *x > std::numeric_limits<int32_t>::max() ||
      *y < std::numeric_limits<int32_t>::min() || *y > std::numeric_limits<int32_t>::max() ||
      pixels->size() != static_cast<size_t>(*width * *height * 4)) {
    HideArrowOverlay();
    result.Error("arrows", "Invalid arrow overlay bitmap");
    return;
  }
  const int w = static_cast<int>(*width);
  const int h = static_cast<int>(*height);
  const int alpha = static_cast<int>(*layer_alpha);
  const wchar_t* class_name = L"HxEgineArrowOverlay";
  if (!arrow_overlay_ || !IsWindow(arrow_overlay_)) {
    WNDCLASSEXW window_class{sizeof(WNDCLASSEXW)};
    window_class.lpfnWndProc = DefWindowProcW;
    window_class.hInstance = GetModuleHandleW(nullptr);
    window_class.lpszClassName = class_name;
    RegisterClassExW(&window_class);
    arrow_overlay_ = CreateWindowExW(
        WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW |
            WS_EX_NOACTIVATE | WS_EX_TOPMOST,
        class_name, L"", WS_POPUP, static_cast<int>(*x), static_cast<int>(*y),
        w, h, nullptr, nullptr, window_class.hInstance, nullptr);
    if (!arrow_overlay_) {
      HideArrowOverlay();
      result.Error("arrows", "Cannot create arrow overlay window");
      return;
    }
    SetWindowDisplayAffinity(arrow_overlay_, WDA_EXCLUDEFROMCAPTURE);
  }
  HDC screen = GetDC(nullptr);
  if (!screen) { HideArrowOverlay(); result.Error("arrows", "Desktop DC unavailable"); return; }
  HDC memory = CreateCompatibleDC(screen);
  BITMAPINFO info{};
  info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  info.bmiHeader.biWidth = w;
  info.bmiHeader.biHeight = -h;
  info.bmiHeader.biPlanes = 1;
  info.bmiHeader.biBitCount = 32;
  info.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HBITMAP bitmap = memory ? CreateDIBSection(screen, &info, DIB_RGB_COLORS, &bits, nullptr, 0) : nullptr;
  if (!memory || !bitmap || !bits) {
    if (bitmap) DeleteObject(bitmap);
    if (memory) DeleteDC(memory);
    ReleaseDC(nullptr, screen);
    HideArrowOverlay();
    result.Error("arrows", "Cannot allocate arrow overlay bitmap");
    return;
  }
  HGDIOBJ previous = SelectObject(memory, bitmap);
  auto* output = static_cast<uint8_t*>(bits);
  const size_t count = static_cast<size_t>(w) * static_cast<size_t>(h);
  for (size_t i = 0; i < count; ++i) {
    const uint8_t* source = pixels->data() + i * 4;
    output[i * 4 + 0] = static_cast<uint8_t>((source[2] * alpha + 127) / 255);
    output[i * 4 + 1] = static_cast<uint8_t>((source[1] * alpha + 127) / 255);
    output[i * 4 + 2] = static_cast<uint8_t>((source[0] * alpha + 127) / 255);
    output[i * 4 + 3] = static_cast<uint8_t>((source[3] * alpha + 127) / 255);
  }
  POINT destination{static_cast<LONG>(*x), static_cast<LONG>(*y)};
  POINT source{0, 0};
  SIZE size{w, h};
  BLENDFUNCTION blend{AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
  const BOOL updated = UpdateLayeredWindow(
      arrow_overlay_, screen, &destination, &size, memory, &source, 0, &blend, ULW_ALPHA);
  if (previous && previous != reinterpret_cast<HGDIOBJ>(-1)) SelectObject(memory, previous);
  DeleteObject(bitmap);
  DeleteDC(memory);
  ReleaseDC(nullptr, screen);
  if (!updated) {
    HideArrowOverlay();
    result.Error("arrows", "Cannot draw arrow overlay");
    return;
  }
  SetWindowPos(arrow_overlay_, HWND_TOPMOST, static_cast<int>(*x), static_cast<int>(*y),
      w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
  result.Success();
}

void FlutterWindow::HideArrowOverlay() {
  if (arrow_overlay_) {
    DestroyWindow(arrow_overlay_);
    arrow_overlay_ = nullptr;
  }
}

void FlutterWindow::OnDestroy() {
  HideArrowOverlay();
  desktop_channel_.reset();
  if (flutter_controller_) {
    flutter_controller_ = nullptr;
  }

  Win32Window::OnDestroy();
}

LRESULT
FlutterWindow::MessageHandler(HWND hwnd, UINT const message,
                              WPARAM const wparam,
                              LPARAM const lparam) noexcept {
  // Give Flutter, including plugins, an opportunity to handle window messages.
  if (flutter_controller_) {
    std::optional<LRESULT> result =
        flutter_controller_->HandleTopLevelWindowProc(hwnd, message, wparam,
                                                      lparam);
    if (result) {
      return *result;
    }
  }

  switch (message) {
    case WM_FONTCHANGE:
      flutter_controller_->engine()->ReloadSystemFonts();
      break;
  }

  return Win32Window::MessageHandler(hwnd, message, wparam, lparam);
}
