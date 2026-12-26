import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  private var desktopChannel: FlutterMethodChannel?
  /// The app that was in front before HxEgine, normally the browser with the board.
  private weak var boardApp: NSRunningApplication?
  private var activationObserver: NSObjectProtocol?
  private var arrowWindow: NSWindow?
  private var arrowLayer: CALayer?

  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    self.contentViewController = flutterViewController
    // Same logical baseline as Windows and Linux: 380x520, at least 360x480.
    self.title = "HxEgine"
    self.appearance = NSAppearance(named: .darkAqua)
    self.backgroundColor = NSColor(
      calibratedRed: 23.0 / 255.0, green: 16.0 / 255.0, blue: 17.0 / 255.0, alpha: 1.0)
    self.contentMinSize = NSSize(width: 360, height: 480)
    self.setContentSize(NSSize(width: 380, height: 520))
    self.center()
    // Stay above the browser like on Windows and Linux: HxEgine clicks the board in
    // another app, which would otherwise push this window behind it. Also show it on
    // every desktop and over a full-screen browser.
    self.level = .floating
    self.collectionBehavior.insert([.canJoinAllSpaces, .fullScreenAuxiliary])
    self.hidesOnDeactivate = false

    RegisterGeneratedPlugins(registry: flutterViewController)

    let channel = FlutterMethodChannel(
      name: "hxegine/desktop",
      binaryMessenger: flutterViewController.engine.binaryMessenger)
    channel.setMethodCallHandler { [weak self] call, result in
      switch call.method {
      case "setupWindow":
        self?.setupWindow(call.arguments, result: result)
      case "focusBoard":
        self?.focusBoard(result: result)
      case "returnTarget":
        // Returning the pointer to the Play button is not implemented on macOS yet.
        result(nil)
      case "updateArrows":
        self?.updateArrows(call.arguments, result: result)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
    desktopChannel = channel

    let own = ProcessInfo.processInfo.processIdentifier
    if let front = NSWorkspace.shared.frontmostApplication,
       front.processIdentifier != own,
       front.activationPolicy == .regular {
      boardApp = front
    }
    activationObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
    ) { [weak self] note in
      guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
            app.processIdentifier != own,
            app.activationPolicy == .regular else { return }
      self?.boardApp = app
    }

    super.awakeFromNib()
  }

  private func resolveBoardApp() -> NSRunningApplication? {
    if let app = boardApp, !app.isTerminated, !app.isHidden {
      return app
    }
    let own = ProcessInfo.processInfo.processIdentifier
    guard let list = CGWindowListCopyWindowInfo(
      [.optionOnScreenOnly, .excludeDesktopElements],
      kCGNullWindowID
    ) as? [[String: Any]] else {
      return nil
    }
    for info in list {
      guard let layer = info[kCGWindowLayer as String] as? Int, layer == 0,
            let pid = info[kCGWindowOwnerPID as String] as? pid_t, pid != own,
            let alpha = info[kCGWindowAlpha as String] as? Double, alpha > 0,
            let app = NSRunningApplication(processIdentifier: pid),
            app.activationPolicy == .regular,
            !app.isTerminated, !app.isHidden else {
        continue
      }
      return app
    }
    return nil
  }

  private func waitForActivation(
    of app: NSRunningApplication,
    deadline: Date,
    result: @escaping FlutterResult
  ) {
    if app.isActive {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.04) { result(true) }
      return
    }
    if Date() >= deadline {
      result(false)
      return
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.015) { [weak self] in
      self?.waitForActivation(of: app, deadline: deadline, result: result)
    }
  }

  /// Pressing Play or Auto makes HxEgine the active app. Some Mac browsers treat the
  /// first click on an inactive window as "bring to front" only, so the move would be
  /// lost; hand focus back to the board's app first. HxEgine stays visible because
  /// its window floats.
  private func focusBoard(result: @escaping FlutterResult) {
    guard let app = resolveBoardApp() else {
      result(false)
      return
    }
    if app.isActive {
      result(true)
      return
    }
    if #available(macOS 14.0, *) {
      // Cooperative activation on macOS 14+ ignores activate() unless the active app yields.
      NSApplication.shared.yieldActivation(to: app)
      app.activate(from: NSRunningApplication.current, options: [])
    } else {
      app.activate(options: [.activateIgnoringOtherApps])
    }
    waitForActivation(of: app, deadline: Date().addingTimeInterval(0.25), result: result)
  }

  /// Live arrows are rendered to an RGBA crop by Dart and shown in a click-through
  /// borderless window above the board. Coordinates arrive in capture pixels on the
  /// main display and are converted to Cocoa points here.
  private func updateArrows(_ arguments: Any?, result: FlutterResult) {
    guard let args = arguments as? [String: Any] else {
      hideArrowOverlay()
      result(FlutterError(code: "arrows", message: "Expected arrow overlay arguments", details: nil))
      return
    }
    guard let visible = args["visible"] as? Bool else {
      hideArrowOverlay()
      result(FlutterError(code: "arrows", message: "Expected arrow visibility", details: nil))
      return
    }
    if !visible {
      hideArrowOverlay()
      result(nil)
      return
    }
    guard let x = intArgument(args["x"]), let y = intArgument(args["y"]),
          let width = intArgument(args["width"]), let height = intArgument(args["height"]),
          let layerAlpha = intArgument(args["layer_alpha"]),
          x >= Int(Int32.min), x <= Int(Int32.max),
          y >= Int(Int32.min), y <= Int(Int32.max),
          width > 0, height > 0, width <= 8192, height <= 8192,
          width * height <= 8_000_000,
          layerAlpha >= 1, layerAlpha <= 255,
          let typed = args["pixels"] as? FlutterStandardTypedData else {
      hideArrowOverlay()
      result(FlutterError(code: "arrows", message: "Invalid arrow overlay bitmap", details: nil))
      return
    }
    let bytes = typed.data
    guard bytes.count == width * height * 4 else {
      hideArrowOverlay()
      result(FlutterError(code: "arrows", message: "Invalid arrow overlay bitmap", details: nil))
      return
    }
    let sourceWidth = intArgument(args["source_width"]) ?? 0
    let sourceHeight = intArgument(args["source_height"]) ?? 0
    let screen = NSScreen.screens.first(where: { $0.frame.origin == .zero }) ?? NSScreen.main
    guard let screen else {
      hideArrowOverlay()
      result(FlutterError(code: "arrows", message: "No display for arrow overlay", details: nil))
      return
    }
    let backing = screen.backingScaleFactor > 0 ? screen.backingScaleFactor : 1
    let scaleX = sourceWidth > 0 ? CGFloat(sourceWidth) / screen.frame.width : backing
    let scaleY = sourceHeight > 0 ? CGFloat(sourceHeight) / screen.frame.height : backing
    guard scaleX.isFinite, scaleY.isFinite, scaleX > 0, scaleY > 0 else {
      hideArrowOverlay()
      result(FlutterError(code: "arrows", message: "Invalid display scale", details: nil))
      return
    }
    let pointWidth = CGFloat(width) / scaleX
    let pointHeight = CGFloat(height) / scaleY
    let pointX = screen.frame.minX + CGFloat(x) / scaleX
    let pointY = screen.frame.minY + screen.frame.height
      - (CGFloat(y) + CGFloat(height)) / scaleY

    var scaled = [UInt8](repeating: 0, count: bytes.count)
    bytes.withUnsafeBytes { raw in
      guard let input = raw.bindMemory(to: UInt8.self).baseAddress else { return }
      scaled.withUnsafeMutableBufferPointer { output in
        guard let destination = output.baseAddress else { return }
        let alpha = UInt32(layerAlpha)
        for index in 0..<bytes.count {
          destination[index] = UInt8((UInt32(input[index]) * alpha + 127) / 255)
        }
      }
    }
    let data = Data(scaled)
    guard let provider = CGDataProvider(data: data as CFData),
          let image = CGImage(
            width: width,
            height: height,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent) else {
      hideArrowOverlay()
      result(FlutterError(code: "arrows", message: "Cannot build arrow overlay image", details: nil))
      return
    }

    let window = arrowOverlayWindow()
    let layer = arrowOverlayLayer(in: window)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    window.setFrame(
      NSRect(x: pointX, y: pointY, width: pointWidth, height: pointHeight),
      display: true)
    layer.contentsScale = scaleX
    layer.bounds = CGRect(x: 0, y: 0, width: pointWidth, height: pointHeight)
    layer.contents = image
    layer.setNeedsDisplay()
    CATransaction.commit()
    window.orderFrontRegardless()
    result(nil)
  }

  private func intArgument(_ value: Any?) -> Int? {
    if let int = value as? Int { return int }
    if let number = value as? NSNumber {
      let double = number.doubleValue
      if !double.isFinite || double != double.rounded() { return nil }
      return number.intValue
    }
    return nil
  }

  private func arrowOverlayWindow() -> NSWindow {
    if let window = arrowWindow { return window }
    let window = NSWindow(
      contentRect: .zero,
      styleMask: [.borderless],
      backing: .buffered,
      defer: false)
    window.isOpaque = false
    window.backgroundColor = .clear
    window.hasShadow = false
    window.ignoresMouseEvents = true
    window.hidesOnDeactivate = false
    window.isMovable = false
    window.isReleasedWhenClosed = false
    window.animationBehavior = .none
    window.isExcludedFromWindowsMenu = true
    window.acceptsMouseMovedEvents = false
    window.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue + 1)
    window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    // Exclude the overlay from screen capture, matching the Windows implementation.
    // Linux capture strips the overlay pixels in Rust instead.
    window.sharingType = .none
    let view = NSView(frame: .zero)
    view.wantsLayer = true
    view.layer?.backgroundColor = NSColor.clear.cgColor
    window.contentView = view
    arrowWindow = window
    return window
  }

  private func arrowOverlayLayer(in window: NSWindow) -> CALayer {
    if let layer = arrowLayer { return layer }
    let layer = CALayer()
    layer.backgroundColor = NSColor.clear.cgColor
    layer.contentsGravity = .resize
    layer.magnificationFilter = .nearest
    layer.minificationFilter = .nearest
    layer.isGeometryFlipped = false
    window.contentView?.layer = layer
    arrowLayer = layer
    return layer
  }

  private func hideArrowOverlay() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    arrowLayer?.contents = nil
    CATransaction.commit()
    arrowWindow?.orderOut(nil)
  }

  /// During engine setup the window shrinks to the setup panel's height.
  private func setupWindow(_ arguments: Any?, result: FlutterResult) {
    guard let args = arguments as? [String: Any],
          let enabled = args["enabled"] as? Bool,
          let height = args["height"] as? Int,
          (160...600).contains(height) else {
      result(FlutterError(code: "setup", message: "Invalid setup dimensions", details: nil))
      return
    }
    let size = NSSize(width: 380, height: enabled ? CGFloat(height) : 520)
    self.contentMinSize = NSSize(width: 360, height: enabled ? CGFloat(height) : 480)
    self.setContentSize(size)
    result(nil)
  }
  deinit {
    if let observer = activationObserver {
      NSWorkspace.shared.notificationCenter.removeObserver(observer)
    }
    hideArrowOverlay()
    arrowWindow = nil
    arrowLayer = nil
  }
}
