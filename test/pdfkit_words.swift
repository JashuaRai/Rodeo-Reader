// Words of a PDF page as PDFKit (Preview's engine) selects them: text and bounds in
// page units of the page as shown, top-left origin. swift test/pdfkit_words.swift FILE PAGE(1-based)
import Foundation
import PDFKit

let doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!
let page = doc.page(at: Int(CommandLine.arguments[2])! - 1)!
let box = page.bounds(for: .cropBox)
let s = (page.string ?? "") as NSString
var out: [[String: Any]] = []
let re = try! NSRegularExpression(pattern: "\\S+")
for m in re.matches(in: s as String, range: NSRange(location: 0, length: s.length)) {
    guard let sel = page.selection(for: m.range) else { continue }
    let b = sel.bounds(for: page)
    // display-space: PDFKit bounds are in the page's own space; turn by the page rotation
    let r = page.rotation
    let w = box.width, h = box.height
    let (x0, y0, x1, y1) = (b.minX - box.minX, b.minY - box.minY, b.maxX - box.minX, b.maxY - box.minY)
    var rect: (Double, Double, Double, Double)
    switch r {
    case 90: rect = (Double(y0), Double(x0), Double(y1 - y0), Double(x1 - x0))
    case 180: rect = (Double(w - x1), Double(y0), Double(x1 - x0), Double(y1 - y0))
    case 270: rect = (Double(h - y1), Double(w - x1), Double(y1 - y0), Double(x1 - x0))
    default: rect = (Double(x0), Double(h - y1), Double(x1 - x0), Double(y1 - y0))
    }
    out.append(["text": s.substring(with: m.range), "x": rect.0, "y": rect.1, "w": rect.2, "h": rect.3])
}
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
