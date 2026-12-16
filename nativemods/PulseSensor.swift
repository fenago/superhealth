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
    s.sessionPreset = .low
    guard s.canAddInput(input) else { return false }
    s.addInput(input)
    let out = AVCaptureVideoDataOutput()
    out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    out.alwaysDiscardsLateVideoFrames = true
    let f = PulseFrames { [weak self] batch in
      self?.sendEvent("onSamples", ["samples": batch])
    }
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
        cam.unlockForConfiguration()
      }
      s.stopRunning()
    }
  }
}

final class PulseFrames: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  private let onBatch: ([[Double]]) -> Void
  private var batch: [[Double]] = []

  init(onBatch: @escaping ([[Double]]) -> Void) {
    self.onBatch = onBatch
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
    var r = 0, g = 0, b = 0, n = 0
    var y = h / 4
    while y < h * 3 / 4 {
      var x = w / 4
      while x < w * 3 / 4 {
        let i = y * rowBytes + x * 4
        b += Int(p[i])
        g += Int(p[i + 1])
        r += Int(p[i + 2])
        n += 1
        x += 4
      }
      y += 4
    }
    guard n > 0 else { return }
    let t = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer))
    batch.append([t, Double(r) / Double(n), Double(g) / Double(n), Double(b) / Double(n)])
    if batch.count >= 10 {
      onBatch(batch)
      batch.removeAll()
    }
  }
}
