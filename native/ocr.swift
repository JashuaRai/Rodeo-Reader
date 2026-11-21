// lsocr: OCR an image with Apple Vision and print JSON lines + word boxes
// (and each word's character boxes).
// Usage: lsocr <image-path>
// Boxes are normalized (0..1) with a TOP-LEFT origin.
import Foundation
import Vision
import AppKit

struct Char: Codable { let text: String; let x: Double; let y: Double; let w: Double; let h: Double }
struct Word: Codable { let text: String; let x: Double; let y: Double; let w: Double; let h: Double; let chars: [Char] }
struct Line: Codable {
    let text: String; let confidence: Float
    let x: Double; let y: Double; let w: Double; let h: Double
    let quad: [Double]   // tl, tr, br, bl as x,y pairs (top-left origin)
    let words: [Word]
}

func flip(_ r: CGRect) -> (Double, Double, Double, Double) {
    (Double(r.minX), Double(1 - r.maxY), Double(r.width), Double(r.height))
}

let args = CommandLine.arguments
guard args.count > 1, let img = NSImage(contentsOfFile: args[1]),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    FileHandle.standardError.write("cannot read image\n".data(using: .utf8)!)
    exit(1)
}

let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.usesLanguageCorrection = true
if #available(macOS 13.0, *) { req.automaticallyDetectsLanguage = true }
req.minimumTextHeight = 0.004

let handler = VNImageRequestHandler(cgImage: cg, options: [:])
do { try handler.perform([req]) } catch {
    FileHandle.standardError.write("vision failed: \(error)\n".data(using: .utf8)!)
    exit(2)
}

var out: [Line] = []
for obs in req.results ?? [] {
    guard let cand = obs.topCandidates(1).first else { continue }
    let s = cand.string
    var words: [Word] = []
    var idx = s.startIndex
    while idx < s.endIndex {
        while idx < s.endIndex && s[idx].isWhitespace { idx = s.index(after: idx) }
        if idx >= s.endIndex { break }
        var end = idx
        while end < s.endIndex && !s[end].isWhitespace { end = s.index(after: end) }
        if let box = try? cand.boundingBox(for: idx..<end) {
            let (x, y, w, h) = flip(box.boundingBox)
            var chars: [Char] = []
            var c = idx
            while c < end {
                let n = s.index(after: c)
                if let cb = try? cand.boundingBox(for: c..<n) {
                    let (cx, cy, cw, ch) = flip(cb.boundingBox)
                    chars.append(Char(text: String(s[c..<n]), x: cx, y: cy, w: cw, h: ch))
                }
                c = n
            }
            words.append(Word(text: String(s[idx..<end]), x: x, y: y, w: w, h: h, chars: chars))
        }
        idx = end
    }
    let (x, y, w, h) = flip(obs.boundingBox)
    let q = [obs.topLeft, obs.topRight, obs.bottomRight, obs.bottomLeft]
        .flatMap { [Double($0.x), Double(1 - $0.y)] }
    out.append(Line(text: s, confidence: cand.confidence, x: x, y: y, w: w, h: h, quad: q, words: words))
}

struct Result: Codable { let width: Int; let height: Int; let lines: [Line] }
let data = try! JSONEncoder().encode(Result(width: cg.width, height: cg.height, lines: out))
FileHandle.standardOutput.write(data)
