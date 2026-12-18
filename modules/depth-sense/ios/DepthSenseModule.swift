import ARKit
import CoreImage
import ExpoModulesCore
import SceneKit
import UIKit

/// Depth-sensor body checks (nothing leaves the phone; the math is done in JavaScript, src/lib/depth-math.ts).
///
/// - capabilities(): what this phone has. `depth` = LiDAR scene depth (iPhone 12 Pro and later Pro models),
///   `body` = ARKit body tracking (A12 chip or later), `ar` = ARKit world tracking (camera-motion fallback).
/// - DepthSenseView: a live camera view running an ARKit session. `mode`:
///   - "photo":  capture() returns a portrait JPEG, the camera's focal length at that size, a small depth grid and a
///               small color grid (for the wound-size outline).
///   - "scan":   startScan() collects depth points around the lower leg in world space (5 mm cells, y = up);
///               stopScan() returns them with the floor height when a floor was found.
///   - "breath": onSample sends the chest distance (LiDAR, or the front depth sensor with facing "front") or the camera's up-down motion (no LiDAR), many a second.
///   - "body":   onBody sends the skeleton's joint positions (world space, y = up) about 10 times a second.
public class DepthSenseModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DepthSense")

    Function("capabilities") { () -> [String: Any] in
      let ar = ARWorldTrackingConfiguration.isSupported
      return [
        "platform": "ios",
        "ar": ar,
        "depth": ar && ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth),
        "body": ARBodyTrackingConfiguration.isSupported,
        "motion": ar,
        "front": ARFaceTrackingConfiguration.isSupported,
      ]
    }

    View(DepthSenseView.self) {
      Events("onSample", "onBody", "onStatus")

      Prop("mode") { (view: DepthSenseView, mode: String) in
        view.setMode(mode)
      }

      // "back" (default) or "front"; only "breath" can use the front camera.
      Prop("facing") { (view: DepthSenseView, facing: String) in
        view.setFacing(facing)
      }

      AsyncFunction("capture") { (view: DepthSenseView) throws -> [String: Any] in
        return try view.capture()
      }

      AsyncFunction("startScan") { (view: DepthSenseView) in
        view.startScan()
      }

      AsyncFunction("stopScan") { (view: DepthSenseView) -> [String: Any] in
        return view.stopScan()
      }
    }
  }
}

struct DepthError: Error, CustomStringConvertible {
  let description: String
  init(_ d: String) { description = d }
}

final class DepthSenseView: ExpoView, ARSessionDelegate {
  let onSample = EventDispatcher()
  let onBody = EventDispatcher()
  let onStatus = EventDispatcher()

  private let arView = ARSCNView(frame: .zero)
  private var mode = "photo"
  private var running = false
  private var front = false
  private var startedAt: TimeInterval = 0
  private var frontDepth = false
  private let ci = CIContext()

  // breath
  private var batch: [[Double]] = []
  private var prevProfile: [Float]? = nil
  private var motion: Double = 0

  // scan
  private var scanning = false
  private var lastScan: TimeInterval = 0
  private var cells: [Int64: (Float, Float, Float)] = [:]

  // body
  private var lastBody: TimeInterval = 0
  private static let joints = [
    "head_joint", "neck_1_joint",
    "left_shoulder_1_joint", "right_shoulder_1_joint",
    "left_arm_joint", "right_arm_joint", "left_forearm_joint", "right_forearm_joint",
    "left_hand_joint", "right_hand_joint",
    "left_upLeg_joint", "right_upLeg_joint", "left_leg_joint", "right_leg_joint",
    "left_foot_joint", "right_foot_joint",
  ]

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    arView.session.delegate = self
    arView.automaticallyUpdatesLighting = false
    arView.isAccessibilityElement = false
    addSubview(arView)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    arView.frame = bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      arView.session.pause()
      running = false
    } else {
      run()
    }
  }

  func setMode(_ m: String) {
    if m == mode && running { return }
    mode = m
    if window != nil { run() }
  }

  func setFacing(_ f: String) {
    let on = f == "front"
    if on == front { return }
    front = on
    if window != nil && running { run() }
  }

  private func status(_ state: String, _ message: String = "") {
    onStatus(["state": state, "message": message, "mode": mode])
  }

  private func run() {
    let s = arView.session
    batch = []
    prevProfile = nil
    motion = 0
    startedAt = 0
    frontDepth = false
    if mode == "breath" && front {
      guard ARFaceTrackingConfiguration.isSupported else { return status("unsupported") }
      s.run(ARFaceTrackingConfiguration(), options: [.resetTracking, .removeExistingAnchors])
    } else if mode == "body" {
      guard ARBodyTrackingConfiguration.isSupported else { return status("unsupported") }
      s.run(ARBodyTrackingConfiguration(), options: [.resetTracking, .removeExistingAnchors])
    } else {
      guard ARWorldTrackingConfiguration.isSupported else { return status("unsupported") }
      let c = ARWorldTrackingConfiguration()
      if ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) { c.frameSemantics.insert(.sceneDepth) }
      if mode == "scan" { c.planeDetection = [.horizontal] }
      s.run(c, options: [.resetTracking, .removeExistingAnchors])
    }
    running = true
    status("running")
  }

  func session(_ session: ARSession, didFailWithError error: Error) {
    status("error", error.localizedDescription)
  }

  func sessionWasInterrupted(_ session: ARSession) {
    status("interrupted")
  }

  // MARK: frames

  func session(_ session: ARSession, didUpdate frame: ARFrame) {
    if mode == "breath" {
      breathSample(frame)
    } else if mode == "scan", scanning, frame.timestamp - lastScan > 0.2 {
      lastScan = frame.timestamp
      addScanPoints(frame)
    }
  }

  func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) {
    guard mode == "body" else { return }
    for a in anchors {
      guard let body = a as? ARBodyAnchor else { continue }
      let now = Date().timeIntervalSince1970
      if now - lastBody < 0.1 { return }
      lastBody = now
      var out: [String: [Double]] = [:]
      for name in Self.joints {
        guard let m = body.skeleton.modelTransform(for: ARSkeleton.JointName(rawValue: name)) else { continue }
        let w = simd_mul(body.transform, m).columns.3
        out[name] = [Double(w.x), Double(w.y), Double(w.z)]
      }
      onBody(["t": now * 1000, "joints": out, "tracked": body.isTracked])
    }
  }

  private func breathSample(_ frame: ARFrame) {
    let t = frame.timestamp * 1000
    if let sd = frame.sceneDepth {
      let v = Self.centerDepth(sd.depthMap, confidence: sd.confidenceMap)
      if v > 0 { batch.append([t, Double(v)]) }
      if batch.count >= 6 { flush("depth") }
      return
    }
    if front {
      // The front depth sensor sends a picture only every few frames. Phones without one never do: after a second,
      // follow the movement in the picture instead.
      if startedAt == 0 { startedAt = frame.timestamp }
      if let dd = frame.capturedDepthData {
        frontDepth = true
        let v = Self.centerDepth(dd.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32).depthDataMap, confidence: nil)
        if v > 0 { batch.append([t, Double(v)]) }
        if batch.count >= 6 { flush("depth") }
        return
      }
      if frontDepth || frame.timestamp - startedAt < 1 { return }
    }
    // No LiDAR: how far the picture moved up or down since the last frame (a chest rising and falling).
    let p = Self.rowProfile(frame.capturedImage)
    if let prev = prevProfile, !p.isEmpty { motion += Double(Self.shift(prev, p)) }
    prevProfile = p
    batch.append([t, motion])
    if batch.count >= 6 { flush("motion") }
  }

  private func flush(_ kind: String) {
    onSample(["kind": kind, "samples": batch])
    batch = []
  }

  /// Mean depth (m) of the middle of the picture, skipping low-confidence pixels.
  static func centerDepth(_ dm: CVPixelBuffer, confidence: CVPixelBuffer?) -> Float {
    CVPixelBufferLockBaseAddress(dm, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(dm, .readOnly) }
    if let c = confidence { CVPixelBufferLockBaseAddress(c, .readOnly) }
    defer { if let c = confidence { CVPixelBufferUnlockBaseAddress(c, .readOnly) } }
    guard let base = CVPixelBufferGetBaseAddress(dm) else { return 0 }
    let w = CVPixelBufferGetWidth(dm), h = CVPixelBufferGetHeight(dm), rb = CVPixelBufferGetBytesPerRow(dm)
    let cBase = confidence.flatMap { CVPixelBufferGetBaseAddress($0) }
    let crb = confidence.map { CVPixelBufferGetBytesPerRow($0) } ?? 0
    var sum: Float = 0
    var n: Float = 0
    for y in stride(from: Int(Float(h) * 0.35), to: Int(Float(h) * 0.65), by: 2) {
      let row = base.advanced(by: y * rb).assumingMemoryBound(to: Float32.self)
      let crow = cBase?.advanced(by: y * crb).assumingMemoryBound(to: UInt8.self)
      for x in stride(from: Int(Float(w) * 0.35), to: Int(Float(w) * 0.65), by: 2) {
        if let cr = crow, cr[x] < 1 { continue }
        let d = row[x]
        if d > 0.1 && d < 3 { sum += d; n += 1 }
      }
    }
    return n > 0 ? sum / n : 0
  }

  /// Brightness of each of 120 bands across the camera's long side, in the middle third (the chest).
  static func rowProfile(_ pb: CVPixelBuffer) -> [Float] {
    CVPixelBufferLockBaseAddress(pb, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
    guard CVPixelBufferGetPlaneCount(pb) > 0, let base = CVPixelBufferGetBaseAddressOfPlane(pb, 0) else { return [] }
    let w = CVPixelBufferGetWidthOfPlane(pb, 0), h = CVPixelBufferGetHeightOfPlane(pb, 0), rb = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
    // The sensor is landscape: a person's up-down in a portrait picture is the sensor's x.
    let bins = 120
    var out = [Float](repeating: 0, count: bins)
    var cnt = [Float](repeating: 0, count: bins)
    for y in stride(from: h / 3, to: 2 * h / 3, by: 4) {
      let row = base.advanced(by: y * rb).assumingMemoryBound(to: UInt8.self)
      for x in stride(from: 0, to: w, by: 4) {
        let b = min(bins - 1, x * bins / w)
        out[b] += Float(row[x])
        cnt[b] += 1
      }
    }
    for i in 0..<bins where cnt[i] > 0 { out[i] /= cnt[i] }
    return out
  }

  /// The shift (in bands, with a sub-band fraction) that best lines up two profiles.
  static func shift(_ a: [Float], _ b: [Float]) -> Float {
    guard a.count == b.count, a.count > 20 else { return 0 }
    let n = a.count
    var best = 0
    var errs: [Float] = []
    for s in -4...4 {
      var e: Float = 0
      for i in 8..<(n - 8) { let d = a[i] - b[i + s]; e += d * d }
      errs.append(e)
      if e < errs[best] { best = errs.count - 1 }
    }
    if best == 0 || best == errs.count - 1 { return Float(best - 4) }
    let l = errs[best - 1], c = errs[best], r = errs[best + 1]
    let den = l - 2 * c + r
    return Float(best - 4) + (den != 0 ? 0.5 * (l - r) / den : 0)
  }

  // MARK: photo

  func capture() throws -> [String: Any] {
    guard let frame = arView.session.currentFrame else { throw DepthError("no_frame") }
    let img = CIImage(cvPixelBuffer: frame.capturedImage).oriented(.right)
    guard let cg = ci.createCGImage(img, from: img.extent) else { throw DepthError("no_image") }
    guard let jpeg = UIImage(cgImage: cg).jpegData(compressionQuality: 0.9) else { throw DepthError("no_image") }
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("depth-\(UUID().uuidString).jpg")
    try jpeg.write(to: url)
    let res = frame.camera.imageResolution // landscape sensor size
    let k = frame.camera.intrinsics
    // Portrait picture: width = sensor height. A sensor pixel (x, y) shows at (H - y, x).
    let W = Double(res.height), H = Double(res.width)
    var out: [String: Any] = [
      "uri": url.absoluteString,
      "width": W, "height": H,
      "fx": Double(k[1][1]), "fy": Double(k[0][0]),
      "cx": Double(res.height) - Double(k[2][1]), "cy": Double(k[2][0]),
    ]
    let gw = 24, gh = 32
    if let sd = frame.sceneDepth {
      out["depth"] = Self.depthGrid(sd.depthMap, confidence: sd.confidenceMap, gw: gw, gh: gh)
      out["gridW"] = gw
      out["gridH"] = gh
    }
    let rw = 48, rh = 64
    out["rgb"] = Self.colorGrid(cg, w: rw, h: rh)
    out["rgbW"] = rw
    out["rgbH"] = rh
    return out
  }

  /// A gw × gh grid of depths (m) laid over the portrait picture, row by row; 0 where unsure.
  static func depthGrid(_ dm: CVPixelBuffer, confidence: CVPixelBuffer?, gw: Int, gh: Int) -> [Double] {
    CVPixelBufferLockBaseAddress(dm, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(dm, .readOnly) }
    if let c = confidence { CVPixelBufferLockBaseAddress(c, .readOnly) }
    defer { if let c = confidence { CVPixelBufferUnlockBaseAddress(c, .readOnly) } }
    guard let base = CVPixelBufferGetBaseAddress(dm) else { return [] }
    let w = CVPixelBufferGetWidth(dm), h = CVPixelBufferGetHeight(dm), rb = CVPixelBufferGetBytesPerRow(dm)
    let cBase = confidence.flatMap { CVPixelBufferGetBaseAddress($0) }
    let crb = confidence.map { CVPixelBufferGetBytesPerRow($0) } ?? 0
    var out: [Double] = []
    for j in 0..<gh {
      for i in 0..<gw {
        let un = (Double(i) + 0.5) / Double(gw), vn = (Double(j) + 0.5) / Double(gh)
        let x = min(w - 1, Int(vn * Double(w))), y = min(h - 1, Int((1 - un) * Double(h)))
        if let cb = cBase, cb.advanced(by: y * crb).assumingMemoryBound(to: UInt8.self)[x] < 1 { out.append(0); continue }
        out.append(Double(base.advanced(by: y * rb).assumingMemoryBound(to: Float32.self)[x]))
      }
    }
    return out
  }

  /// The picture shrunk to w × h, as r, g, b numbers (0–255) row by row.
  static func colorGrid(_ cg: CGImage, w: Int, h: Int) -> [Int] {
    var px = [UInt8](repeating: 0, count: w * h * 4)
    let ok = px.withUnsafeMutableBytes { buf -> Bool in
      guard let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
      ctx.interpolationQuality = .medium
      ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
      return true
    }
    guard ok else { return [] }
    var out: [Int] = []
    out.reserveCapacity(w * h * 3)
    for k in 0..<(w * h) { out.append(Int(px[k * 4])); out.append(Int(px[k * 4 + 1])); out.append(Int(px[k * 4 + 2])) }
    return out
  }

  // MARK: scan

  func startScan() {
    cells = [:]
    lastScan = 0
    scanning = true
    status("scanning")
  }

  func stopScan() -> [String: Any] {
    scanning = false
    var pts: [Double] = []
    pts.reserveCapacity(cells.count * 3)
    for (_, p) in cells { pts.append(Double(p.0)); pts.append(Double(p.1)); pts.append(Double(p.2)) }
    var floor: Any = NSNull()
    let planes = (arView.session.currentFrame?.anchors ?? []).compactMap { $0 as? ARPlaneAnchor }.filter { $0.alignment == .horizontal }
    if let low = planes.map({ $0.transform.columns.3.y }).min() { floor = Double(low) }
    cells = [:]
    status("running")
    return ["points": pts, "floorY": floor]
  }

  /// Depth pixels within 1 m, turned into world points and kept one per 5 mm cell (up to 80,000).
  private func addScanPoints(_ frame: ARFrame) {
    guard let sd = frame.sceneDepth else { return }
    let dm = sd.depthMap
    let conf = sd.confidenceMap
    CVPixelBufferLockBaseAddress(dm, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(dm, .readOnly) }
    if let c = conf { CVPixelBufferLockBaseAddress(c, .readOnly) }
    defer { if let c = conf { CVPixelBufferUnlockBaseAddress(c, .readOnly) } }
    guard let base = CVPixelBufferGetBaseAddress(dm) else { return }
    let w = CVPixelBufferGetWidth(dm), h = CVPixelBufferGetHeight(dm), rb = CVPixelBufferGetBytesPerRow(dm)
    let cBase = conf.flatMap { CVPixelBufferGetBaseAddress($0) }
    let crb = conf.map { CVPixelBufferGetBytesPerRow($0) } ?? 0
    let res = frame.camera.imageResolution
    let k = frame.camera.intrinsics
    let sx = Float(w) / Float(res.width), sy = Float(h) / Float(res.height)
    let fx = k[0][0] * sx, fy = k[1][1] * sy, cx = k[2][0] * sx, cy = k[2][1] * sy
    let T = frame.camera.transform
    for y in stride(from: 0, to: h, by: 2) {
      let row = base.advanced(by: y * rb).assumingMemoryBound(to: Float32.self)
      let crow = cBase?.advanced(by: y * crb).assumingMemoryBound(to: UInt8.self)
      for x in stride(from: 0, to: w, by: 2) {
        if let cr = crow, cr[x] < 2 { continue }
        let d = row[x]
        if !(d > 0.1 && d < 1.0) { continue }
        // Camera space: x right, y up, looking down -z.
        let p = simd_float4((Float(x) - cx) * d / fx, -(Float(y) - cy) * d / fy, -d, 1)
        let wp = simd_mul(T, p)
        let key = (Int64((wp.x * 200).rounded()) & 0x1FFFFF) << 42 | (Int64((wp.y * 200).rounded()) & 0x1FFFFF) << 21 | (Int64((wp.z * 200).rounded()) & 0x1FFFFF)
        if cells[key] == nil, cells.count < 80_000 { cells[key] = (wp.x, wp.y, wp.z) }
      }
    }
    onStatus(["state": "scanning", "message": "", "mode": mode, "points": cells.count])
  }
}
