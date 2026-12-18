import ExpoModulesCore
import PDFKit
import UIKit
import Vision

/// On-phone text recognition for scanned lab reports (Apple Vision; nothing leaves the phone).
/// recognizePdf draws each PDF page as a picture (PDFKit) and reads it; recognizePdfPages does the same for
/// a range of pages (long files are read a few pages at a time); recognizeImage reads a photo.
/// Each result is a line of text with its box on the page (0–1, origin at the top left).
public class LabOcrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LabOcr")

    AsyncFunction("recognizePdf") { (uri: String, maxPages: Int) throws -> [[[String: Any]]] in
      let doc = try Self.openPdf(uri)
      var pages: [[[String: Any]]] = []
      for i in 0..<min(doc.pageCount, max(1, maxPages)) {
        if let page = try Self.readPage(doc, i) { pages.append(page) }
      }
      return pages
    }

    /// How many pages a PDF has (for reading a long one in ranges).
    AsyncFunction("pdfPageCount") { (uri: String) throws -> Int in
      return try Self.openPdf(uri).pageCount
    }

    /// Pages from..<to (0-based, `to` exclusive, clamped to the page count), one result per page in
    /// order. A page that can't be drawn comes back empty, so results line up with page numbers.
    AsyncFunction("recognizePdfPages") { (uri: String, from: Int, to: Int) throws -> [[[String: Any]]] in
      let doc = try Self.openPdf(uri)
      let lo = max(0, from), hi = min(doc.pageCount, to)
      var pages: [[[String: Any]]] = []
      if lo >= hi { return pages }
      for i in lo..<hi { pages.append(try Self.readPage(doc, i) ?? []) }
      return pages
    }

    AsyncFunction("recognizeImage") { (uri: String) throws -> [[String: Any]] in
      guard let url = Self.fileURL(uri), let data = try? Data(contentsOf: url), let img = UIImage(data: data), let cg = img.cgImage else {
        throw OcrError("unreadable")
      }
      // Turn the photo upright first, so the page can be read in bands like a PDF page.
      if img.imageOrientation == .up { return try Self.readBanded(cg) }
      let fmt = UIGraphicsImageRendererFormat.default()
      fmt.scale = 1
      let upright = UIGraphicsImageRenderer(size: img.size, format: fmt).image { _ in img.draw(in: CGRect(origin: .zero, size: img.size)) }
      guard let ucg = upright.cgImage else { return try Self.read(cg, orientation: Self.orientation(img.imageOrientation)) }
      return try Self.readBanded(ucg)
    }
  }

  static func openPdf(_ uri: String) throws -> PDFDocument {
    guard let url = Self.fileURL(uri), let doc = PDFDocument(url: url) else { throw OcrError("unreadable") }
    if doc.isLocked { throw OcrError("encrypted") }
    return doc
  }

  /// Draw one page as a picture and read it. Everything made for the page (the picture, Vision's
  /// buffers) is released before the next page, so a 500-page file doesn't keep growing in memory.
  static func readPage(_ doc: PDFDocument, _ i: Int) throws -> [[String: Any]]? {
    return try autoreleasepool { () throws -> [[String: Any]]? in
      guard let page = doc.page(at: i) else { return nil }
      let box = page.bounds(for: .mediaBox)
      // About 2,500 pixels wide (about 300 dpi for a letter page): sharp enough for small print, small enough for older phones.
      let scale = max(1, min(4, 2500 / max(box.width, 1)))
      let size = CGSize(width: box.width * scale, height: box.height * scale)
      let img = page.thumbnail(of: size, for: .mediaBox)
      guard let cg = img.cgImage else { return nil }
      return try Self.readBanded(cg)
    }
  }

  static func fileURL(_ uri: String) -> URL? {
    if uri.hasPrefix("/") { return URL(fileURLWithPath: uri) }
    return URL(string: uri)
  }

  static func read(_ image: CGImage, orientation: CGImagePropertyOrientation) throws -> [[String: Any]] {
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    // Lab values are numbers and codes: spelling correction would "fix" them into words.
    req.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: image, orientation: orientation, options: [:]).perform([req])
    return (req.results ?? []).compactMap { obs in
      guard let top = obs.topCandidates(1).first else { return nil }
      let b = obs.boundingBox  // 0–1, origin at the bottom left
      // Plain Doubles (not CGFloat), so readBanded can read them back.
      return ["text": top.string, "x": Double(b.minX), "y": Double(1 - b.maxY), "w": Double(b.width), "h": Double(b.height)]
    }
  }

  static func num(_ v: Any?) -> Double {
    if let d = v as? Double { return d }
    if let c = v as? CGFloat { return Double(c) }
    return 0
  }

  /// Vision reading a whole page can drop a short number standing alone in a column ("190").
  /// So the page is read whole and again in overlapping bands (each a fifth of the page), and the
  /// pieces are merged: a piece mostly covering one already kept is the same text read twice.
  static func readBanded(_ image: CGImage) throws -> [[String: Any]] {
    var items: [(text: String, x: Double, y: Double, w: Double, h: Double)] = try read(image, orientation: .up).map {
      ($0["text"] as? String ?? "", num($0["x"]), num($0["y"]), num($0["w"]), num($0["h"]))
    }
    let H = Double(image.height), W = Double(image.width)
    let bh = 0.2, step = 0.13
    var top = 0.0
    while top < 1 {
      let h = min(bh, 1 - top)
      // Each band's crop and Vision buffers are let go before the next band.
      try autoreleasepool {
        if let crop = image.cropping(to: CGRect(x: 0, y: top * H, width: W, height: h * H)) {
          for it in try read(crop, orientation: .up) {
            let y = num(it["y"]), ih = num(it["h"])
            // A piece cut by the band's edge: the next band has it whole.
            if y < 0.02 && top > 0 { continue }
            if y + ih > 0.98 && top + h < 1 { continue }
            items.append((it["text"] as? String ?? "", num(it["x"]), top + y * h, num(it["w"]), ih * h))
          }
        }
      }
      top += step
    }
    var kept: [(text: String, x: Double, y: Double, w: Double, h: Double)] = []
    for it in items.sorted(by: { $0.text.count > $1.text.count }) {
      let dup = kept.contains { k in
        let ix = max(0, min(it.x + it.w, k.x + k.w) - max(it.x, k.x))
        let iy = max(0, min(it.y + it.h, k.y + k.h) - max(it.y, k.y))
        return ix * iy > 0.5 * min(it.w * it.h, k.w * k.h)
      }
      if !dup { kept.append(it) }
    }
    return kept.map { ["text": $0.text, "x": $0.x, "y": $0.y, "w": $0.w, "h": $0.h] }
  }

  static func orientation(_ o: UIImage.Orientation) -> CGImagePropertyOrientation {
    switch o {
    case .up: return .up
    case .down: return .down
    case .left: return .left
    case .right: return .right
    case .upMirrored: return .upMirrored
    case .downMirrored: return .downMirrored
    case .leftMirrored: return .leftMirrored
    case .rightMirrored: return .rightMirrored
    @unknown default: return .up
    }
  }
}

/// Errors with a short code the app maps to its own words ("unreadable", "encrypted").
internal final class OcrError: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
