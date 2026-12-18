import AVFoundation
import ExpoModulesCore
import UIKit
import Vision

/// Front-camera face checks (Apple Vision; nothing is recorded, saved or sent).
/// - start/stop: a live camera that sends, for each frame, the color of the forehead and cheeks (pulse from the
///   face) and, with landmarks on, the size of each pupil and how open each eye is (pupil light response).
/// - analyzePhoto: face landmarks of one photo (mouth corners, eye corners and lids) for the droop check, plus
///   the color of the whites of the eyes and of a white paper next to the face.
/// - the view: the live camera picture while start() runs, like a mirror, so people can place their face.
/// - photoColors: the color of one spot in a photo (inner eyelid, nail bed) and of a white paper in it.
/// The math is in src/lib/face-math.ts.
public class FaceSensorModule: Module {
  private var session: AVCaptureSession?
  private var camera: AVCaptureDevice?
  private var frames: FaceFrames?
  private var out: AVCaptureVideoDataOutput?
  private let queue = DispatchQueue(label: "superhealth.face")
  private var angle: CGFloat = 90
  private var firstAngle: CGFloat = 90

  /// How far to turn this camera's picture so it's upright when the phone is. Not the same on every iPhone:
  /// newer front cameras sit turned in the phone, and 90 degrees leaves the face lying on its side.
  private static func uprightAngle(_ cam: AVCaptureDevice) -> CGFloat {
    if #available(iOS 27.0, *) {
      return AVCaptureDevice.RotationCoordinator(device: cam, previewLayer: nil).videoRotationAngleRelative(toDeviceOrientation: .portrait)
    }
    return 90 // older systems can't say: the face itself does (see onSideways)
  }

  static func turn(_ conn: AVCaptureConnection, _ angle: CGFloat) {
    if #available(iOS 17.0, *) {
      if conn.isVideoRotationAngleSupported(angle) { conn.videoRotationAngle = angle }
    } else if conn.isVideoOrientationSupported {
      conn.videoOrientation = .portrait
    }
  }

  public func definition() -> ModuleDefinition {
    Name("FaceSensor")
    Events("onFrames")

    Function("start") { (position: String, landmarks: Bool) -> Bool in
      return self.startSession(front: position != "back", landmarks: landmarks)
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
        "turn": Double(self.angle), "firstTurn": Double(self.firstAngle), "centerStage": c.isCenterStageActive,
      ]
    }

    /// This build can show the live picture (older builds can't).
    Function("hasPreview") { () -> Bool in true }

    /// The running camera's view across the picture's long side, in degrees (0 when not running). With the face's
    /// share of the picture it gives how far away the face is (lib/face-distance.ts).
    Function("fieldOfView") { () -> Double in
      guard let c = self.camera else { return 0 }
      return Double(c.activeFormat.videoFieldOfView)
    }

    View(FacePreviewView.self) {}

    Function("torch") { (on: Bool) in
      guard let cam = self.camera, cam.hasTorch else { return }
      self.queue.async {
        guard (try? cam.lockForConfiguration()) != nil else { return }
        if on { try? cam.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel) } else { cam.torchMode = .off }
        cam.unlockForConfiguration()
      }
    }

    AsyncFunction("setBrightness") { (level: Double) -> Double in
      let before = Double(UIScreen.main.brightness)
      if level < 0 { return before }
      UIScreen.main.brightness = CGFloat(min(1, max(0, level)))
      return before
    }.runOnQueue(.main)

    AsyncFunction("analyzePhoto") { (uri: String) throws -> [String: Any]? in
      return try FacePhotoReader.analyze(uri)
    }

    AsyncFunction("photoColors") { (uri: String, x: Double, y: Double, radius: Double) throws -> [String: Any]? in
      return try FacePhotoReader.colors(uri, x: x, y: y, radius: radius)
    }

    OnDestroy {
      self.stopSession()
    }
  }

  private func startSession(front: Bool, landmarks: Bool) -> Bool {
    stopSession()
    guard let cam = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back),
          let input = try? AVCaptureDeviceInput(device: cam) else { return false }
    // Center Stage moves and zooms the picture by itself, which would swamp a pulse.
    if front {
      AVCaptureDevice.centerStageControlMode = .app
      AVCaptureDevice.isCenterStageEnabled = false
    }
    angle = FaceSensorModule.uprightAngle(cam)
    firstAngle = angle
    let s = AVCaptureSession()
    s.beginConfiguration()
    // Pupils need sharper frames; the face color for the pulse doesn't.
    s.sessionPreset = landmarks ? .hd1280x720 : .vga640x480
    guard s.canAddInput(input) else { s.commitConfiguration(); return false }
    s.addInput(input)
    let out = AVCaptureVideoDataOutput()
    out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    out.alwaysDiscardsLateVideoFrames = true
    let f = FaceFrames(landmarks: landmarks) { [weak self] batch in
      self?.sendEvent("onFrames", ["frames": batch])
    }
    // Pulse: hold the brightness once the face has been in view for a moment. Held sooner, while the phone is still
    // being lifted, the face can stay too dark or too bright to read. If the face goes away, start over.
    if !landmarks {
      f.onFace = { [weak self] here in
        guard let self = self, self.session === s else { return }
        self.holdExposure(cam, here)
      }
      // Set the brightness for the face, not for a window behind it.
      f.onAim = { [weak self] x, y in
        guard let self = self, self.session === s, cam.isExposurePointOfInterestSupported, (try? cam.lockForConfiguration()) != nil else { return }
        // The point in the camera's own, unturned picture.
        let p: CGPoint
        switch Int(self.angle) {
        case 90: p = CGPoint(x: y, y: 1 - x)
        case 180: p = CGPoint(x: 1 - x, y: 1 - y)
        case 270: p = CGPoint(x: 1 - y, y: x)
        default: p = CGPoint(x: x, y: y)
        }
        cam.exposurePointOfInterest = p
        if cam.isExposureModeSupported(.continuousAutoExposure) { cam.exposureMode = .continuousAutoExposure }
        cam.unlockForConfiguration()
      }
    }
    // Safety net: if the faces found lie on their side, turn the picture a quarter and look again.
    f.onSideways = { [weak self] in
      guard let self = self, self.session === s, let conn = self.out?.connection(with: .video) else { return }
      self.angle = CGFloat((Int(self.angle) + 90) % 360)
      FaceSensorModule.turn(conn, self.angle)
      FacePreviewView.show(s, self.angle)
    }
    out.setSampleBufferDelegate(f, queue: queue)
    guard s.canAddOutput(out) else { s.commitConfiguration(); return false }
    s.addOutput(out)
    // Upright frames, so Vision and the pixel math work in the same picture.
    if let conn = out.connection(with: .video) {
      FaceSensorModule.turn(conn, angle)
    }
    s.commitConfiguration()
    self.out = out
    session = s
    camera = cam
    FacePreviewView.show(s, angle)
    frames = f
    queue.async {
      s.startRunning()
      // Even frames, 30 a second, even in a dim room.
      let thirty = CMTime(value: 1, timescale: 30)
      if cam.activeFormat.videoSupportedFrameRateRanges.contains(where: { $0.minFrameRate <= 30 && $0.maxFrameRate >= 30 }),
         (try? cam.lockForConfiguration()) != nil {
        cam.activeVideoMinFrameDuration = thirty
        cam.activeVideoMaxFrameDuration = thirty
        cam.unlockForConfiguration()
      }
      // Pupils: once the camera has settled, hold exposure and color still, or their automatic changes would
      // hide the pupil's response to the light.
      guard landmarks else { return }
      self.queue.asyncAfter(deadline: .now() + 1.5) { [weak self] in
        guard let self = self, self.session === s else { return }
        self.holdExposure(cam, true)
      }
    }
    return true
  }

  /// Hold brightness and color still (their automatic changes would look like a pulse), or let them adjust again.
  private func holdExposure(_ cam: AVCaptureDevice, _ hold: Bool) {
    guard (try? cam.lockForConfiguration()) != nil else { return }
    let e: AVCaptureDevice.ExposureMode = hold ? .locked : .continuousAutoExposure
    let w: AVCaptureDevice.WhiteBalanceMode = hold ? .locked : .continuousAutoWhiteBalance
    if cam.isExposureModeSupported(e) { cam.exposureMode = e }
    if cam.isWhiteBalanceModeSupported(w) { cam.whiteBalanceMode = w }
    cam.unlockForConfiguration()
  }

  private func stopSession() {
    guard let s = session else { return }
    let cam = camera
    session = nil
    camera = nil
    FacePreviewView.show(nil)
    frames = nil
    out = nil
    queue.async {
      if let cam = cam, (try? cam.lockForConfiguration()) != nil {
        if cam.hasTorch { cam.torchMode = .off }
        if cam.isExposureModeSupported(.continuousAutoExposure) { cam.exposureMode = .continuousAutoExposure }
        if cam.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) { cam.whiteBalanceMode = .continuousAutoWhiteBalance }
        cam.unlockForConfiguration()
      }
      s.stopRunning()
    }
  }
}

/// The running camera's picture (mirrored for the front camera). Shows nothing when no check is running.
final class FacePreviewView: ExpoView {
  private static let views = NSHashTable<FacePreviewView>.weakObjects()
  private static var current: AVCaptureSession?
  private static var angle: CGFloat = 90
  private let preview = AVCaptureVideoPreviewLayer()

  /// Any thread: hands the running session (or none) to every view on screen.
  static func show(_ s: AVCaptureSession?, _ turn: CGFloat = 90) {
    let apply = {
      current = s
      angle = turn
      for v in views.allObjects { v.attach() }
    }
    if Thread.isMainThread { apply() } else { DispatchQueue.main.async(execute: apply) }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    isUserInteractionEnabled = false
    preview.videoGravity = .resizeAspectFill
    layer.addSublayer(preview)
    FacePreviewView.views.add(self)
    attach()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    preview.frame = bounds
    CATransaction.commit()
  }

  private func attach() {
    preview.session = FacePreviewView.current
    guard let conn = preview.connection else { return }
    FaceSensorModule.turn(conn, FacePreviewView.angle)
  }
}

/// Pixels of an upright picture, origin at the top left (BGRA camera frames or RGBX photos).
struct Pixels {
  let p: UnsafePointer<UInt8>
  let rowBytes: Int
  let w: Int
  let h: Int
  let bgra: Bool

  @inline(__always) func rgb(_ x: Int, _ y: Int) -> (Double, Double, Double) {
    let i = y * rowBytes + x * 4
    return bgra ? (Double(p[i + 2]), Double(p[i + 1]), Double(p[i])) : (Double(p[i]), Double(p[i + 1]), Double(p[i + 2]))
  }

  func mean(_ rects: [CGRect], step: Int = 2) -> [Double]? {
    var r = 0.0, g = 0.0, b = 0.0, n = 0.0
    for rc in rects {
      let x0 = max(0, Int(rc.minX)), x1 = min(w - 1, Int(rc.maxX))
      let y0 = max(0, Int(rc.minY)), y1 = min(h - 1, Int(rc.maxY))
      if x0 > x1 || y0 > y1 { continue }
      var y = y0
      while y <= y1 {
        var x = x0
        while x <= x1 {
          let c = rgb(x, y)
          r += c.0; g += c.1; b += c.2; n += 1
          x += step
        }
        y += step
      }
    }
    return n > 0 ? [r / n, g / n, b / n] : nil
  }
}

enum FaceGeometry {
  static func area(_ o: VNFaceObservation) -> CGFloat { o.boundingBox.width * o.boundingBox.height }

  /// Landmark points in pixels, origin at the top left (Vision's are at the bottom left).
  static func points(_ r: VNFaceLandmarkRegion2D?, _ w: Int, _ h: Int) -> [CGPoint] {
    guard let r = r else { return [] }
    return r.pointsInImage(imageSize: CGSize(width: w, height: h)).map { CGPoint(x: $0.x, y: CGFloat(h) - $0.y) }
  }

  static func centerX(_ pts: [CGPoint]) -> CGFloat { pts.isEmpty ? 0 : pts.reduce(0) { $0 + $1.x } / CGFloat(pts.count) }

  /// Corners and lids of one eye. On the image's left eye the inner corner is the right-most point.
  static func eyeMarks(_ pts: [CGPoint], imageLeft: Bool) -> [String: [Double]]? {
    guard let minX = pts.min(by: { $0.x < $1.x }), let maxX = pts.max(by: { $0.x < $1.x }),
          let top = pts.min(by: { $0.y < $1.y }), let bottom = pts.max(by: { $0.y < $1.y }) else { return nil }
    let pair = { (p: CGPoint) -> [Double] in [Double(p.x), Double(p.y)] }
    return ["inner": pair(imageLeft ? maxX : minX), "outer": pair(imageLeft ? minX : maxX), "top": pair(top), "bottom": pair(bottom)]
  }

  static func inside(_ p: CGPoint, _ poly: [CGPoint]) -> Bool {
    var c = false
    var j = poly.count - 1
    for i in 0..<poly.count {
      let a = poly[i], b = poly[j]
      if (a.y > p.y) != (b.y > p.y), p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x { c.toggle() }
      j = i
    }
    return c
  }

  /// Pupil size as a share of the eye's width, and how open the eye is (lid gap / width).
  /// The pupil is the darkest round spot around Vision's pupil point.
  static func pupil(_ img: Pixels, contour: [CGPoint], center: CGPoint?) -> (Double, Double) {
    guard contour.count >= 4 else { return (-1, -1) }
    let xs = contour.map { Double($0.x) }, ys = contour.map { Double($0.y) }
    let minX = xs.min()!, maxX = xs.max()!, minY = ys.min()!, maxY = ys.max()!
    let ew = maxX - minX
    guard ew > 6 else { return (-1, -1) }
    let open = (maxY - minY) / ew
    let cx = Double(center?.x ?? CGFloat((minX + maxX) / 2)), cy = Double(center?.y ?? CGFloat((minY + maxY) / 2))
    let half = ew * 0.28
    let x0 = max(0, Int(cx - half)), x1 = min(img.w - 1, Int(cx + half))
    let y0 = max(0, Int(max(minY, cy - half))), y1 = min(img.h - 1, Int(min(maxY, cy + half)))
    guard x1 > x0 + 2, y1 > y0 + 2 else { return (-1, open) }
    var lum: [Double] = []
    lum.reserveCapacity((x1 - x0 + 1) * (y1 - y0 + 1))
    for y in y0...y1 {
      for x in x0...x1 {
        let c = img.rgb(x, y)
        lum.append(0.299 * c.0 + 0.587 * c.1 + 0.114 * c.2)
      }
    }
    lum.sort()
    let lo = lum[Int(Double(lum.count) * 0.02)], med = lum[lum.count / 2]
    if med - lo < 8 { return (-1, open) }
    let thr = lo + 0.35 * (med - lo)
    var k = 0
    for v in lum { if v < thr { k += 1 } else { break } }
    return (2 * (Double(k) / Double.pi).squareRoot() / ew, open)
  }
}

final class FaceFrames: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  private let landmarks: Bool
  private let onBatch: ([[Double]]) -> Void
  private var batch: [[Double]] = []
  private var box: CGRect? // 0–1, top left origin
  private var n = 0
  private var miss = 0
  /// Called with true once a face has been in view for about a second, false after it's been gone for 2.
  var onFace: ((Bool) -> Void)?
  /// Where the face is (0 to 1, upright picture), once, shortly before the brightness is held.
  var onAim: ((CGFloat, CGFloat) -> Void)?
  /// The faces found are lying on their side: the picture needs a quarter turn.
  var onSideways: (() -> Void)?
  private var sideways = 0
  private var turns = 0
  private var roll = 0.0
  private var skin: CGRect? // the box, steadied, for reading color
  private var seen = 0
  private var gone = 0
  private var held = false

  init(landmarks: Bool, onBatch: @escaping ([[Double]]) -> Void) {
    self.landmarks = landmarks
    self.onBatch = onBatch
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let px = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    let t = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer))
    let w = CVPixelBufferGetWidth(px), h = CVPixelBufferGetHeight(px)
    n += 1
    var face: VNFaceObservation?
    // Finding the face box every third frame is enough for the pulse; pupils need landmarks every frame.
    if landmarks || box == nil || n % 3 == 0 {
      let req: VNImageBasedRequest = landmarks ? VNDetectFaceLandmarksRequest() : VNDetectFaceRectanglesRequest()
      try? VNImageRequestHandler(cvPixelBuffer: px, orientation: .up, options: [:]).perform([req])
      face = ((req.results as? [VNFaceObservation]) ?? []).max { FaceGeometry.area($0) < FaceGeometry.area($1) }
      if let bb = face?.boundingBox {
        let now = CGRect(x: bb.minX, y: 1 - bb.maxY, width: bb.width, height: bb.height)
        box = now
        miss = 0
        // The box jitters a little from frame to frame; reading slightly different skin each time hides the pulse.
        if let k = skin, abs(k.midX - now.midX) < k.width * 0.25, abs(k.width - now.width) < k.width * 0.3 {
          let m = { (a: CGFloat, b: CGFloat) in a + (b - a) * 0.15 }
          skin = CGRect(x: m(k.minX, now.minX), y: m(k.minY, now.minY), width: m(k.width, now.width), height: m(k.height, now.height))
        } else { skin = now }
        roll = (face?.roll?.doubleValue ?? 0) * 180 / Double.pi
        sideways = abs(roll) > 55 ? sideways + 1 : 0
        if sideways >= 4, turns < 4 {
          turns += 1
          sideways = 0
          box = nil
          skin = nil
          seen = 0
          if held { held = false; onFace?(false) }
          onSideways?()
          return
        }
      } else {
        miss += 1
        if miss > 3 { box = nil; skin = nil }
      }
    }
    if let onFace = onFace {
      if box != nil { seen += 1; gone = 0 } else { gone += 1; if !held || gone > 60 { seen = 0 } }
      if !held, seen == 8, let b = box { onAim?(b.midX, b.midY) }
      if !held, seen >= 40 { held = true; onFace(true) }
      if held, gone > 60 { held = false; onFace(false) }
    }
    CVPixelBufferLockBaseAddress(px, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(px, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(px) else { return }
    let img = Pixels(p: UnsafePointer(base.assumingMemoryBound(to: UInt8.self)), rowBytes: CVPixelBufferGetBytesPerRow(px), w: w, h: h, bgra: true)
    var row: [Double] = [t, 0, 0, 0, 0, 0, 0, 0, 0, -1, -1, -1, -1]
    if let b = box {
      let sk = skin ?? b
      let fx = Double(sk.minX) * Double(w), fy = Double(sk.minY) * Double(h), fw = Double(sk.width) * Double(w), fh = Double(sk.height) * Double(h)
      let r = { (x0: Double, y0: Double, x1: Double, y1: Double) in CGRect(x: fx + x0 * fw, y: fy + y0 * fh, width: (x1 - x0) * fw, height: (y1 - y0) * fh) }
      // Forehead and both cheeks: skin with the most blood flow and the least movement.
      if let c = img.mean([r(0.3, 0.05, 0.7, 0.18), r(0.15, 0.5, 0.38, 0.68), r(0.62, 0.5, 0.85, 0.68)]) {
        row[1] = 1
        row[2] = c[0]; row[3] = c[1]; row[4] = c[2]
      }
      row[5] = Double(b.minX); row[6] = Double(b.minY); row[7] = Double(b.width); row[8] = Double(b.height)
      if landmarks, let lm = face?.landmarks {
        let eyes = [
          (FaceGeometry.points(lm.leftEye, w, h), FaceGeometry.points(lm.leftPupil, w, h).first),
          (FaceGeometry.points(lm.rightEye, w, h), FaceGeometry.points(lm.rightPupil, w, h).first),
        ].sorted { FaceGeometry.centerX($0.0) < FaceGeometry.centerX($1.0) }
        let a = FaceGeometry.pupil(img, contour: eyes[0].0, center: eyes[0].1)
        let bb = FaceGeometry.pupil(img, contour: eyes[1].0, center: eyes[1].1)
        row[9] = a.0; row[10] = bb.0; row[11] = a.1; row[12] = bb.1
      }
    }
    // Then: picture width and height, head tilt (degrees), and 1 when the brightness is held.
    row += [Double(w), Double(h), roll, held ? 1 : 0]
    batch.append(row)
    if batch.count >= 6 {
      onBatch(batch)
      batch.removeAll()
    }
  }
}

enum FacePhotoReader {
  struct Img {
    let buf: [UInt8]
    let w: Int
    let h: Int
    let cg: CGImage
  }

  /// The photo turned upright and made at most 1280 pixels on its long side.
  static func load(_ uri: String) throws -> Img {
    let url = uri.hasPrefix("/") ? URL(fileURLWithPath: uri) : URL(string: uri)
    guard let url = url, let data = try? Data(contentsOf: url), let ui = UIImage(data: data), ui.size.width > 0 else {
      throw FaceError("unreadable")
    }
    let s = min(1, 1280 / max(ui.size.width, ui.size.height))
    let size = CGSize(width: floor(ui.size.width * s), height: floor(ui.size.height * s))
    let fmt = UIGraphicsImageRendererFormat.default()
    fmt.scale = 1
    let up = UIGraphicsImageRenderer(size: size, format: fmt).image { _ in ui.draw(in: CGRect(origin: .zero, size: size)) }
    guard let cg = up.cgImage, let space = CGColorSpace(name: CGColorSpace.sRGB) else { throw FaceError("unreadable") }
    let w = cg.width, h = cg.height
    var buf = [UInt8](repeating: 0, count: w * h * 4)
    let drawn = buf.withUnsafeMutableBytes { raw -> Bool in
      guard let ctx = CGContext(data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
      ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
      return true
    }
    if !drawn { throw FaceError("unreadable") }
    return Img(buf: buf, w: w, h: h, cg: cg)
  }

  static func withPixels<T>(_ im: Img, _ body: (Pixels) -> T) -> T {
    return im.buf.withUnsafeBufferPointer { bp in body(Pixels(p: bp.baseAddress!, rowBytes: im.w * 4, w: im.w, h: im.h, bgra: false)) }
  }

  /// The whites of the eyes: the brightest quarter of each eye's pixels, skipping shiny glints.
  static func sclera(_ img: Pixels, _ eyes: [[CGPoint]]) -> [Double]? {
    var px: [(Double, Double, Double, Double)] = []
    for poly in eyes where poly.count >= 4 {
      let xs = poly.map { $0.x }, ys = poly.map { $0.y }
      let x0 = max(0, Int(xs.min()!)), x1 = min(img.w - 1, Int(xs.max()!))
      let y0 = max(0, Int(ys.min()!)), y1 = min(img.h - 1, Int(ys.max()!))
      if x0 >= x1 || y0 >= y1 { continue }
      for y in y0...y1 {
        for x in x0...x1 where FaceGeometry.inside(CGPoint(x: Double(x) + 0.5, y: Double(y) + 0.5), poly) {
          let c = img.rgb(x, y)
          px.append((0.299 * c.0 + 0.587 * c.1 + 0.114 * c.2, c.0, c.1, c.2))
        }
      }
    }
    if px.count < 20 { return nil }
    px.sort { $0.0 > $1.0 }
    let from = Int(Double(px.count) * 0.03), to = max(from + 1, Int(Double(px.count) * 0.28))
    let pick = px[from..<to]
    let k = Double(pick.count)
    return [pick.reduce(0) { $0 + $1.1 } / k, pick.reduce(0) { $0 + $1.2 } / k, pick.reduce(0) { $0 + $1.3 } / k]
  }

  /// A white paper somewhere outside `skip`: bright, close to gray, not blown out. The brightest fifth of those.
  static func white(_ img: Pixels, skip: [CGRect]) -> [Double]? {
    var px: [(Double, Double, Double, Double)] = []
    var y = 0
    while y < img.h {
      var x = 0
      while x < img.w {
        let p = CGPoint(x: x, y: y)
        if !skip.contains(where: { $0.contains(p) }) {
          let c = img.rgb(x, y)
          let hi = max(c.0, c.1, c.2), lo = min(c.0, c.1, c.2)
          if lo >= 100, hi <= 250, (hi - lo) / hi <= 0.38 { px.append((c.0 + c.1 + c.2, c.0, c.1, c.2)) }
        }
        x += 2
      }
      y += 2
    }
    if px.count < 150 { return nil }
    px.sort { $0.0 > $1.0 }
    let pick = px[0..<max(1, px.count / 5)]
    let k = Double(pick.count)
    return [pick.reduce(0) { $0 + $1.1 } / k, pick.reduce(0) { $0 + $1.2 } / k, pick.reduce(0) { $0 + $1.3 } / k]
  }

  static func analyze(_ uri: String) throws -> [String: Any]? {
    let im = try load(uri)
    let req = VNDetectFaceLandmarksRequest()
    try VNImageRequestHandler(cgImage: im.cg, orientation: .up, options: [:]).perform([req])
    guard let o = (req.results ?? []).max(by: { FaceGeometry.area($0) < FaceGeometry.area($1) }), let lm = o.landmarks else { return nil }
    let lips = FaceGeometry.points(lm.outerLips, im.w, im.h)
    let eyes = [FaceGeometry.points(lm.leftEye, im.w, im.h), FaceGeometry.points(lm.rightEye, im.w, im.h)].sorted { FaceGeometry.centerX($0) < FaceGeometry.centerX($1) }
    guard let mA = lips.min(by: { $0.x < $1.x }), let mB = lips.max(by: { $0.x < $1.x }),
          let eA = FaceGeometry.eyeMarks(eyes[0], imageLeft: true), let eB = FaceGeometry.eyeMarks(eyes[1], imageLeft: false) else { return nil }
    let bb = o.boundingBox
    let faceRect = CGRect(x: bb.minX * CGFloat(im.w), y: (1 - bb.maxY) * CGFloat(im.h), width: bb.width * CGFloat(im.w), height: bb.height * CGFloat(im.h))
    var out: [String: Any] = [
      "width": im.w,
      "height": im.h,
      "face": [Double(faceRect.minX), Double(faceRect.minY), Double(faceRect.width), Double(faceRect.height)],
      "mouthA": [Double(mA.x), Double(mA.y)],
      "mouthB": [Double(mB.x), Double(mB.y)],
      "eyeA": eA,
      "eyeB": eB,
    ]
    if let v = o.yaw { out["yaw"] = v.doubleValue * 180 / Double.pi }
    if let v = o.roll { out["roll"] = v.doubleValue * 180 / Double.pi }
    withPixels(im) { img in
      if let s = sclera(img, eyes) { out["sclera"] = s }
      // Hair and forehead lights can look white: skip the face and a margin around it.
      if let w = white(img, skip: [faceRect.insetBy(dx: -faceRect.width * 0.15, dy: -faceRect.height * 0.25)]) { out["white"] = w }
    }
    return out
  }

  static func colors(_ uri: String, x: Double, y: Double, radius: Double) throws -> [String: Any]? {
    let im = try load(uri)
    let cx = x * Double(im.w), cy = y * Double(im.h), r = max(3, radius * Double(min(im.w, im.h)))
    return withPixels(im) { img -> [String: Any]? in
      var sr = 0.0, sg = 0.0, sb = 0.0, n = 0.0
      let y0 = max(0, Int(cy - r)), y1 = min(im.h - 1, Int(cy + r)), x0 = max(0, Int(cx - r)), x1 = min(im.w - 1, Int(cx + r))
      if x0 > x1 || y0 > y1 { return nil }
      for yy in y0...y1 {
        for xx in x0...x1 where (Double(xx) - cx) * (Double(xx) - cx) + (Double(yy) - cy) * (Double(yy) - cy) <= r * r {
          let c = img.rgb(xx, yy)
          sr += c.0; sg += c.1; sb += c.2; n += 1
        }
      }
      if n == 0 { return nil }
      var out: [String: Any] = ["width": im.w, "height": im.h, "target": [sr / n, sg / n, sb / n]]
      if let w = white(img, skip: [CGRect(x: cx - r * 1.5, y: cy - r * 1.5, width: r * 3, height: r * 3)]) { out["white"] = w }
      return out
    }
  }
}

internal final class FaceError: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
