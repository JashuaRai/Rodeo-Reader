// Render one page of a PDF with PDFKit / CoreGraphics (Preview's engine) to
// a PNG at a given dpi, on white. No window.
//   pdfkit_render <file.pdf> <page, 1-based> <dpi> <out.png>
import Foundation
import PDFKit
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
guard a.count == 5, let doc = PDFDocument(url: URL(fileURLWithPath: a[1])), let n = Int(a[2]), let dpi = Double(a[3]), let page = doc.page(at: n - 1) else {
  FileHandle.standardError.write("usage: pdfkit_render file.pdf page dpi out.png\n".data(using: .utf8)!)
  exit(1)
}
let box = page.bounds(for: .mediaBox)
let s = dpi / 72
let w = Int((box.width * s).rounded()), h = Int((box.height * s).rounded())
guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { exit(1) }
ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.scaleBy(x: s, y: s)
page.draw(with: .mediaBox, to: ctx)
guard let img = ctx.makeImage(), let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[4]) as CFURL, UTType.png.identifier as CFString, 1, nil) else { exit(1) }
CGImageDestinationAddImage(dst, img, nil)
exit(CGImageDestinationFinalize(dst) ? 0 : 1)
