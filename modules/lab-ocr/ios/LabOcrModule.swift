import ExpoModulesCore
import PDFKit
import UIKit
import Vision

/// On-phone text recognition for scanned lab reports (Apple Vision; nothing leaves the phone).
/// recognizePdf draws each PDF page as a picture (PDFKit) and reads it; recognizeImage reads a photo.
/// Each result is a line of text with its box on the page (0–1, origin at the top left).
public class LabOcrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LabOcr")

    AsyncFunction("recognizePdf") { (uri: String, maxPages: Int) throws -> [[[String: Any]]] in
      guard let url = Self.fileURL(uri), let doc = PDFDocument(url: url) else { throw OcrError("unreadable") }
      if doc.isLocked { throw OcrError("encrypted") }
      var pages: [[[String: Any]]] = []
      for i in 0..<min(doc.pageCount, max(1, maxPages)) {
        guard let page = doc.page(at: i) else { continue }
        let box = page.bounds(for: .mediaBox)
        // About 2,500 pixels wide (about 300 dpi for a letter page): sharp enough for small print, small enough for older phones.
        let scale = max(1, min(4, 2500 / max(box.width, 1)))
        let size = CGSize(width: box.width * scale, height: box.height * scale)
        let img = page.thumbnail(of: size, for: .mediaBox)
        guard let cg = img.cgImage else { continue }
        pages.append(try Self.read(cg, orientation: .up))
      }
      return pages
    }

    AsyncFunction("recognizeImage") { (uri: String) throws -> [[String: Any]] in
      guard let url = Self.fileURL(uri), let data = try? Data(contentsOf: url), let img = UIImage(data: data), let cg = img.cgImage else {
        throw OcrError("unreadable")
      }
      return try Self.read(cg, orientation: Self.orientation(img.imageOrientation))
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
      return ["text": top.string, "x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height]
    }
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
internal final class OcrError: GenericException<String> {
  override var reason: String { param }
}
