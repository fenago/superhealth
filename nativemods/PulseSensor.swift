internal import ExpoModulesCore
import AVFoundation

/// Fingertip pulse: the back camera with the flashlight on reads tiny changes in how red the fingertip
/// looks as blood pulses through it. Sends the average color of each frame to JavaScript in batches.
final class PulseSensor: Module {
  private var session: AVCaptureSession?
  private var camera: AVCaptureDevice?
  private var frames: PulseFrames?
  private let queue = DispatchQueue(label: "superhealth.pulse")

  public func definition() -> ModuleDefinition {
    Events("onSamples")

    Function("start") { () -> Bool in
      return self.startSession()
    }

    Function("stop") {
      self.stopSession()
    }

    /// Camera facts for the check log (lib/check-log.ts): settings only, never a picture.
    Function("describe") { () -> [String: Any] in
      guard let c = self.camera else { return [:] }
      let d = CMVideoFormatDescriptionGetDimensions(c.activeFormat.formatDescription)
      return [
        "camera": c.localizedName, "width": Int(d.width), "height": Int(d.height),
        "iso": Double(c.iso), "shutter": CMTimeGetSeconds(c.exposureDuration),
        "light": c.isTorchActive, "torch": Double(c.torchLevel), "maxIso": Double(c.activeFormat.maxISO), "lens": Double(c.lensPosition),
      ]
    }

    OnDestroy {
      self.stopSession()
    }
  }

  private func startSession() -> Bool {
    stopSession()
    guard let cam = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
          let input = try? AVCaptureDeviceInput(device: cam) else { return false }
    let s = AVCaptureSession()
    s.beginConfiguration()
    s.sessionPreset = s.canSetSessionPreset(.vga640x480) ? .vga640x480 : .low
    guard s.canAddInput(input) else { return false }
    s.addInput(input)
    let out = AVCaptureVideoDataOutput()
    out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    out.alwaysDiscardsLateVideoFrames = true
    let f = PulseFrames { [weak self] batch in
      self?.sendEvent("onSamples", ["samples": batch])
    }
    f.camera = cam
    out.setSampleBufferDelegate(f, queue: queue)
    guard s.canAddOutput(out) else { return false }
    s.addOutput(out)
    s.commitConfiguration()
    session = s
    camera = cam
    frames = f
    queue.async {
      s.startRunning()
      if (try? cam.lockForConfiguration()) != nil {
        if cam.hasTorch { try? cam.setTorchModeOn(level: 0.7) }
        // Fixed daylight white balance: on auto, the camera "corrects" the red glow of a lit fingertip
        // toward gray, and the finger is never seen.
        if cam.isLockingWhiteBalanceWithCustomDeviceGainsSupported {
          var g = cam.deviceWhiteBalanceGains(for: AVCaptureDevice.WhiteBalanceTemperatureAndTintValues(temperature: 5500, tint: 0))
          let top = cam.maxWhiteBalanceGain
          g.redGain = min(max(g.redGain, 1), top)
          g.greenGain = min(max(g.greenGain, 1), top)
          g.blueGain = min(max(g.blueGain, 1), top)
          cam.setWhiteBalanceModeLocked(with: g, completionHandler: nil)
        }
        // A finger on the lens is never in focus: hunting for focus only makes the picture flicker.
        if cam.isFocusModeSupported(.locked) { cam.focusMode = .locked }
        // Even frames, 30 a second.
        let thirty = CMTime(value: 1, timescale: 30)
        if cam.activeFormat.videoSupportedFrameRateRanges.contains(where: { $0.minFrameRate <= 30 && $0.maxFrameRate >= 30 }) {
          cam.activeVideoMinFrameDuration = thirty
          cam.activeVideoMaxFrameDuration = thirty
        }
        cam.unlockForConfiguration()
      }
      // The light sometimes doesn't come on right after the camera starts: without it no finger is seen. Try again.
      for wait in [1.0, 2.5] {
        self.queue.asyncAfter(deadline: .now() + wait) { [weak self] in
          guard let self = self, self.session === s, cam.hasTorch, cam.isTorchAvailable, !cam.isTorchActive,
                (try? cam.lockForConfiguration()) != nil else { return }
          try? cam.setTorchModeOn(level: 0.7)
          cam.unlockForConfiguration()
        }
      }
    }
    return true
  }

  private func stopSession() {
    guard let s = session else { return }
    let cam = camera
    session = nil
    camera = nil
    frames = nil
    queue.async {
      if let cam = cam, cam.hasTorch, (try? cam.lockForConfiguration()) != nil {
        cam.torchMode = .off
        if cam.isExposureModeSupported(.continuousAutoExposure) { cam.exposureMode = .continuousAutoExposure }
        if cam.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) { cam.whiteBalanceMode = .continuousAutoWhiteBalance }
        if cam.isFocusModeSupported(.continuousAutoFocus) { cam.focusMode = .continuousAutoFocus }
        cam.unlockForConfiguration()
      }
      s.stopRunning()
    }
  }
}

/// Reads each frame's average color, and sets the brightness for a lit fingertip.
///
/// Left on automatic, the camera aims for a middling gray and the red of a lit finger hits its ceiling (255):
/// then every heartbeat looks the same and the line is flat. It also keeps correcting the brightness, which
/// cancels the pulse. So once a finger is on, red is brought into the middle of its range and held there.
///
/// Each row: [time, red, green, blue, share of pixels at the red ceiling, setting number, 1 when brightness is held,
/// unevenness (a finger is a smooth glow near 0; a room has edges)].
/// The setting number goes up each time the brightness changes, so the math never mixes two settings.
final class PulseFrames: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  private let onBatch: ([[Double]]) -> Void
  private var batch: [[Double]] = []
  weak var camera: AVCaptureDevice?
  private var manual = false
  private var held = false
  private var setting = 0
  private var wait = 15
  private var good = 0
  private var bad = 0
  private var off = 0
  private var tries = 0
  private var probes = 0
  private var heldAt = 0.0
  private var dark = 0
  private var brighter = 0
  private var fullLight = false

  init(onBatch: @escaping ([[Double]]) -> Void) {
    self.onBatch = onBatch
  }

  private func change(_ body: (AVCaptureDevice) -> Void) {
    guard let cam = camera, (try? cam.lockForConfiguration()) != nil else { return }
    body(cam)
    cam.unlockForConfiguration()
    setting += 1
    held = false
    good = 0
    bad = 0
    wait = 6
  }

  private func tune(_ r: Double, _ g: Double, _ b: Double, _ clip: Double) {
    if wait > 0 { wait -= 1; return }
    // The same loose rule as fingerOn in lib/pulse.ts. A finger is not always deep red: on a phone whose light sits far
    // from the lens, and on darker skin, it is a tan glow. Whether it IS a finger is decided by the heartbeat.
    let finger = r > 25 && r > g * 1.05 && r > b * 1.2
    guard finger else {
      // Nearly black: most likely a finger pressed over the lens with the light far away. Automatic brightness stops too
      // early for that, and a brightness held from before can't follow. So: full light, then a brighter picture.
      if r + g + b < 60 {
        dark += 1
        guard dark > 10 else { return }
        if !fullLight { fullLight = true; light() }
        if brighter < 8 {
          brighter = scale(min(6, max(1.5, pow(120 / max(r, 5), 2.2)))) ? brighter + 1 : 8
        }
        return
      }
      dark = 0
      // Very strong light through a finger washes out to white: darken a little and look again.
      if probes < 3, clip > 0.4, r >= g, r >= b {
        probes += 1
        if scale(0.35) { return }
      }
      off += 1
      // No finger for a second: back to automatic, or the room looks black and the finger is never seen again.
      if manual, off > 30 {
        change { if $0.isExposureModeSupported(.continuousAutoExposure) { $0.exposureMode = .continuousAutoExposure } }
        manual = false
        tries = 0
        probes = 0
        brighter = 0
        wait = 15
      }
      return
    }
    off = 0
    probes = 0
    dark = 0
    brighter = 0
    if held {
      // Pressed much harder or lighter: set it again, but not for a moment's slip.
      bad = (clip > 0.15 || r < heldAt * 0.5) ? bad + 1 : 0
      if bad > 45 { held = false; tries = 0 } else { return }
    }
    if clip < 0.02, r >= 95, r <= 215 {
      good += 1
      if good >= 5 { hold(r) }
      return
    }
    tries += 1
    // The picture's brightness grows slower than the light (a curve of about 2.2).
    let ask = clip > 0.02 ? (clip > 0.5 ? 0.35 : 0.6) : pow(160 / max(r, 20), 2.2)
    // Can't do better (the camera is at its limit, or it won't settle): hold what there is.
    if tries > 12 || !scale(min(4, max(0.25, ask))) { hold(r) }
  }

  /// The flashlight at its brightest.
  private func light() {
    change { if $0.hasTorch, $0.isTorchAvailable { try? $0.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel) } }
  }

  private func hold(_ r: Double) {
    held = true
    manual = true
    heldAt = r
    lock()
  }

  /// Makes the picture brighter or darker by this much. False when the camera can't go any further.
  private func scale(_ factor: Double) -> Bool {
    guard let cam = camera, cam.isExposureModeSupported(.custom) else { return false }
    let now = CMTimeGetSeconds(cam.exposureDuration) * Double(cam.iso)
    guard now.isFinite, now > 0 else { return false }
    let f = cam.activeFormat
    let want = now * factor
    // Longest light first (less grain), up to one frame's time; then sensitivity.
    let lo = CMTimeGetSeconds(f.minExposureDuration), hi = min(1.0 / 32, CMTimeGetSeconds(f.maxExposureDuration))
    let dur = min(hi, max(lo, want / Double(f.minISO)))
    let iso = min(Double(f.maxISO), max(Double(f.minISO), want / dur))
    if abs(dur * iso / now - 1) < 0.05 { return false }
    manual = true
    // Kept inside the camera's own limits: a rounding step outside them would crash the app.
    let time = CMTimeMaximum(f.minExposureDuration, CMTimeMinimum(CMTime(seconds: dur, preferredTimescale: 1_000_000_000), f.maxExposureDuration))
    change { $0.setExposureModeCustom(duration: time, iso: min(f.maxISO, max(f.minISO, Float(iso))), completionHandler: nil) }
    return true
  }

  /// Already custom: nothing moves by itself. Still automatic (it was right from the start): freeze it.
  private func lock() {
    guard let cam = camera, cam.exposureMode != .custom, cam.isExposureModeSupported(.locked), (try? cam.lockForConfiguration()) != nil else { return }
    cam.exposureMode = .locked
    cam.unlockForConfiguration()
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let px = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    CVPixelBufferLockBaseAddress(px, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(px, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(px) else { return }
    let w = CVPixelBufferGetWidth(px)
    let h = CVPixelBufferGetHeight(px)
    let rowBytes = CVPixelBufferGetBytesPerRow(px)
    let p = base.assumingMemoryBound(to: UInt8.self)
    // Every pixel of the middle: the more that are averaged, the less grain, and a weak heartbeat is smaller than grain.
    var r = 0, g = 0, b = 0, n = 0, top = 0
    var cell = [Int](repeating: 0, count: 16), count = [Int](repeating: 0, count: 16)
    var y = h / 4
    while y < h * 3 / 4 {
      var x = w / 4
      while x < w * 3 / 4 {
        let i = y * rowBytes + x * 4
        b += Int(p[i])
        g += Int(p[i + 1])
        r += Int(p[i + 2])
        if p[i + 2] >= 250 { top += 1 }
        let c = min(3, (y - h / 4) * 8 / h) * 4 + min(3, (x - w / 4) * 8 / w)
        cell[c] += Int(p[i + 1]) + Int(p[i + 2])
        count[c] += 1
        n += 1
        x += 1
      }
      y += 1
    }
    guard n > 0 else { return }
    let t = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer))
    let k = Double(n)
    let row = [Double(r) / k, Double(g) / k, Double(b) / k, Double(top) / k]
    let cells = (0..<16).map { Double(cell[$0]) / Double(max(1, count[$0])) }
    let uneven = ((cells.max() ?? 0) - (cells.min() ?? 0)) / max(1, cells.reduce(0, +) / 16)
    batch.append([t] + row + [Double(setting), held ? 1 : 0, uneven])
    tune(row[0], row[1], row[2], row[3])
    if batch.count >= 10 {
      onBatch(batch)
      batch.removeAll()
    }
  }
}
