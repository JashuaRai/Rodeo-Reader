// Open a PDF with PDFKit / CoreGraphics (the engine behind Preview), render
// every page into an offscreen bitmap and print JSON: page count, per page
// whether it rendered and how much of it is not white, its text, and any
// CoreGraphics complaints written to stderr meanwhile. No window.
//   pdfkit_check <file.pdf>
import Foundation
import PDFKit
import CoreGraphics

let path = CommandLine.arguments[1]
// capture what CoreGraphics prints while parsing and drawing
let pipe = Pipe()
let saved = dup(2)
dup2(pipe.fileHandleForWriting.fileDescriptor, 2)
var out: [String: Any] = [:]
if let doc = PDFDocument(url: URL(fileURLWithPath: path)) {
  var pages: [[String: Any]] = []
  for i in 0..<doc.pageCount {
    guard let page = doc.page(at: i) else { pages.append(["ok": false]); continue }
    let box = page.bounds(for: .mediaBox)
    let s = 600 / max(box.width, box.height)
    let w = Int(box.width * s), h = Int(box.height * s)
    var ink = 0
    var ok = false
    if let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
      ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
      ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
      ctx.scaleBy(x: s, y: s)
      page.draw(with: .mediaBox, to: ctx)
      if let data = ctx.data {
        let p = data.bindMemory(to: UInt8.self, capacity: w * h * 4)
        for k in 0..<(w * h) where p[k * 4] < 200 || p[k * 4 + 1] < 200 || p[k * 4 + 2] < 200 { ink += 1 }
        ok = true
      }
    }
    pages.append(["ok": ok, "ink": ink, "text": page.string ?? ""])
  }
  out["pages"] = pages
} else {
  out["error"] = "PDFKit could not open the file"
}
fflush(stderr)
dup2(saved, 2)
pipe.fileHandleForWriting.closeFile()
let log = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
out["log"] = log
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out))
