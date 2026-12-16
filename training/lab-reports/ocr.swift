// Mac twin of the phone's lab-report text recognition (modules/lab-ocr/ios/LabOcrModule.swift):
// the same Apple Vision request (.accurate, no language correction), the same whole-page + overlapping
// bands read and the same merge, and for a PDF the same page render (about 2,500 px wide).
// Build: swiftc -O ocr.swift -o ocr     Run: ./ocr list.txt > boxes.jsonl  (one image or PDF path per line)
import Foundation
import Vision
import PDFKit
import AppKit

typealias Box = (text: String, x: Double, y: Double, w: Double, h: Double)

func read(_ image: CGImage) throws -> [Box] {
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.usesLanguageCorrection = false
  try VNImageRequestHandler(cgImage: image, orientation: .up, options: [:]).perform([req])
  return (req.results ?? []).compactMap { obs in
    guard let top = obs.topCandidates(1).first else { return nil }
    let b = obs.boundingBox
    return (top.string, Double(b.minX), Double(1 - b.maxY), Double(b.width), Double(b.height))
  }
}

func readBanded(_ image: CGImage) throws -> [Box] {
  var items = try read(image)
  let H = Double(image.height), W = Double(image.width)
  let bh = 0.2, step = 0.13
  var top = 0.0
  while top < 1 {
    let h = min(bh, 1 - top)
    try autoreleasepool {
      if let crop = image.cropping(to: CGRect(x: 0, y: top * H, width: W, height: h * H)) {
        for it in try read(crop) {
          if it.y < 0.02 && top > 0 { continue }
          if it.y + it.h > 0.98 && top + h < 1 { continue }
          items.append((it.text, it.x, top + it.y * h, it.w, it.h * h))
        }
      }
    }
    top += step
  }
  var kept: [Box] = []
  for it in items.sorted(by: { $0.text.count > $1.text.count }) {
    let dup = kept.contains { k in
      let ix = max(0, min(it.x + it.w, k.x + k.w) - max(it.x, k.x))
      let iy = max(0, min(it.y + it.h, k.y + k.h) - max(it.y, k.y))
      return ix * iy > 0.5 * min(it.w * it.h, k.w * k.h)
    }
    if !dup { kept.append(it) }
  }
  return kept
}

func pages(_ path: String) -> [CGImage] {
  let url = URL(fileURLWithPath: path)
  if path.lowercased().hasSuffix(".pdf") {
    guard let doc = PDFDocument(url: url) else { return [] }
    return (0..<doc.pageCount).compactMap { i in
      guard let page = doc.page(at: i) else { return nil }
      let box = page.bounds(for: .mediaBox)
      let scale = max(1, min(4, 2500 / max(box.width, 1)))
      let img = page.thumbnail(of: CGSize(width: box.width * scale, height: box.height * scale), for: .mediaBox)
      var r = CGRect(origin: .zero, size: img.size)
      return img.cgImage(forProposedRect: &r, context: nil, hints: nil)
    }
  }
  guard let src = CGImageSourceCreateWithURL(url as CFURL, nil), let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return [] }
  return [cg]
}

let list = try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).split(separator: "\n").map(String.init)
for path in list where !path.isEmpty {
  let t0 = Date()
  var out: [[[String: Any]]] = []
  for img in pages(path) {
    let boxes = (try? readBanded(img)) ?? []
    out.append(boxes.map { ["text": $0.text, "x": $0.x, "y": $0.y, "w": $0.w, "h": $0.h] })
  }
  let rec: [String: Any] = ["path": path, "pages": out, "ms": Int(Date().timeIntervalSince(t0) * 1000)]
  let data = try JSONSerialization.data(withJSONObject: rec)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}
