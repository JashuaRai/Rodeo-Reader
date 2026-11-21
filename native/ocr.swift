// lsocr: OCR an image with Apple Vision and print JSON lines + word boxes.
// Usage: lsocr <image-path>          one image, one JSON result on stdout (with character boxes)
//        lsocr --serve [threads]     persistent helper (see below)
// Boxes are normalized (0..1) with a TOP-LEFT origin. Vision's .accurate reads
// sideways and upside-down text by itself (an orientation hint only hurts), so
// rotated scans need nothing special: their quads come back rotated.
//
// Serve protocol. Requests on stdin: one JSON header line, then `n` raw bytes.
//   {"id":1,"w":2550,"h":3300,"n":8415000}            8-bit gray pixels, row-major; n must be
//                                                       w * h (sides <= 20000, n <= 100M) or it's refused
//   {"id":2,"path":"/x/page.png"}                       an image file (n absent)
//   optional: "fast":true (.fast recognition, no language correction),
//             "chars":true (each word's character boxes too, as the one-image mode gives)
// Replies on stdout, one JSON line each, in completion order:
//   {"id":1,"width":..,"height":..,"lines":[..],"ms":123}  or  {"id":1,"error":".."}
// Up to `threads` requests run at once (default: performance cores). EOF on stdin quits.
import Foundation
import Vision
import AppKit

struct Char: Codable { let text: String; let x: Double; let y: Double; let w: Double; let h: Double }
struct Word: Codable { let text: String; let x: Double; let y: Double; let w: Double; let h: Double; let chars: [Char]? }
struct Line: Codable {
    let text: String; let confidence: Float
    let x: Double; let y: Double; let w: Double; let h: Double
    let quad: [Double]   // tl, tr, br, bl as x,y pairs (top-left origin)
    let words: [Word]
}
struct Result: Codable { let width: Int; let height: Int; let lines: [Line] }

func flip(_ p: CGPoint) -> (Double, Double) { (Double(p.x), 1 - Double(p.y)) }
func boxOf(_ pts: [CGPoint]) -> (Double, Double, Double, Double) {
    let q = pts.map(flip)
    let xs = q.map { $0.0 }, ys = q.map { $0.1 }
    return (xs.min()!, ys.min()!, xs.max()! - xs.min()!, ys.max()! - ys.min()!)
}
func corners(_ r: CGRect) -> [CGPoint] {
    [CGPoint(x: r.minX, y: r.maxY), CGPoint(x: r.maxX, y: r.maxY), CGPoint(x: r.maxX, y: r.minY), CGPoint(x: r.minX, y: r.minY)]
}

func recognize(_ cg: CGImage, fast: Bool, chars: Bool = false) throws -> [Line] {
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = fast ? .fast : .accurate
    req.usesLanguageCorrection = !fast
    if #available(macOS 13.0, *) { req.automaticallyDetectsLanguage = true }
    req.minimumTextHeight = 0.004
    try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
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
                let (x, y, w, h) = boxOf([box.topLeft, box.topRight, box.bottomRight, box.bottomLeft])
                // (each character's box: Remove Page Numbers erases a scanned number by them)
                var cs: [Char]? = nil
                if chars {
                    cs = []
                    var c = idx
                    while c < end {
                        let n = s.index(after: c)
                        if let cb = try? cand.boundingBox(for: c..<n) {
                            let (cx, cy, cw, ch) = boxOf([cb.topLeft, cb.topRight, cb.bottomRight, cb.bottomLeft])
                            cs!.append(Char(text: String(s[c..<n]), x: cx, y: cy, w: cw, h: ch))
                        }
                        c = n
                    }
                }
                words.append(Word(text: String(s[idx..<end]), x: x, y: y, w: w, h: h, chars: cs))
            }
            idx = end
        }
        let (x, y, w, h) = boxOf(corners(obs.boundingBox))
        let q = [obs.topLeft, obs.topRight, obs.bottomRight, obs.bottomLeft].flatMap { p -> [Double] in let (a, b) = flip(p); return [a, b] }
        out.append(Line(text: s, confidence: cand.confidence, x: x, y: y, w: w, h: h, quad: q, words: words))
    }
    return out
}

func grayImage(_ data: Data, _ w: Int, _ h: Int) -> CGImage? {
    guard data.count >= w * h, let prov = CGDataProvider(data: data as CFData) else { return nil }
    return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w,
                   space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: 0),
                   provider: prov, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
}
func fileImage(_ path: String) -> CGImage? {
    NSImage(contentsOfFile: path)?.cgImage(forProposedRect: nil, context: nil, hints: nil)
}

let args = CommandLine.arguments
if args.count > 1 && args[1] == "--serve" {
    let cores = ProcessInfo.processInfo.activeProcessorCount
    let threads = args.count > 2 ? max(1, Int(args[2]) ?? 1) : max(1, cores - 2)
    let maxSide = 20000, maxPixels = 100_000_000 // main/ocr.js refuses bigger frames too
    let slots = DispatchSemaphore(value: threads)
    let work = DispatchQueue(label: "ocr", attributes: .concurrent)
    let outq = DispatchQueue(label: "out")
    let group = DispatchGroup()
    let stdin = FileHandle.standardInput
    var buf = Data()
    func reply(_ obj: [String: Any]) {
        outq.async {
            guard var d = try? JSONSerialization.data(withJSONObject: obj) else { return }
            d.append(0x0a)
            FileHandle.standardOutput.write(d)
        }
    }
    // read exactly n bytes (nil on EOF)
    func take(_ n: Int) -> Data? {
        while buf.count < n {
            let chunk = stdin.availableData
            if chunk.isEmpty { return nil }
            buf.append(chunk)
        }
        let d = buf.prefix(n)
        buf.removeFirst(n)
        return Data(d)
    }
    // drop n bytes without keeping them
    func skip(_ n: Int) -> Bool {
        var left = n
        while left > 0 {
            if buf.isEmpty {
                let chunk = stdin.availableData
                if chunk.isEmpty { return false }
                buf.append(chunk)
            }
            let k = min(left, buf.count)
            buf.removeFirst(k)
            left -= k
        }
        return true
    }
    func takeLine() -> Data? {
        while true {
            if let i = buf.firstIndex(of: 0x0a) {
                let d = buf[buf.startIndex..<i]
                buf.removeSubrange(buf.startIndex...i)
                return Data(d)
            }
            let chunk = stdin.availableData
            if chunk.isEmpty { return nil }
            buf.append(chunk)
        }
    }
    while let line = takeLine() {
        guard !line.isEmpty else { continue }
        guard let hdr = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else {
            reply(["error": "bad header"]); continue
        }
        let id = hdr["id"] ?? NSNull()
        var payload: Data? = nil
        if let nv = hdr["n"] {
            // a frame: exactly w * h bytes of 8-bit gray, at most maxPixels. A byte
            // count we can't trust can't be skipped either: stop rather than misread
            guard let n = nv as? Int, n >= 0, n <= maxPixels else {
                reply(["id": id, "error": "bad frame size"]); break
            }
            let w = hdr["w"] as? Int ?? 0, h = hdr["h"] as? Int ?? 0
            guard w > 0, h > 0, w <= maxSide, h <= maxSide, w * h == n else {
                guard skip(n) else { break }
                reply(["id": id, "error": "bad frame size"]); continue
            }
            guard let d = take(n) else { break }
            payload = d
        }
        slots.wait()
        group.enter()
        work.async {
            defer { slots.signal(); group.leave() }
            let t0 = Date()
            autoreleasepool {
                let cg: CGImage?
                if let p = payload, let w = hdr["w"] as? Int, let h = hdr["h"] as? Int { cg = grayImage(p, w, h) }
                else if let path = hdr["path"] as? String { cg = fileImage(path) }
                else { cg = nil }
                guard let img = cg else { reply(["id": id, "error": "cannot read image"]); return }
                let fast = hdr["fast"] as? Bool ?? false, chars = hdr["chars"] as? Bool ?? false
                do {
                    let enc = try JSONEncoder().encode(try recognize(img, fast: fast, chars: chars))
                    reply(["id": id, "width": img.width, "height": img.height, "lines": try JSONSerialization.jsonObject(with: enc),
                           "ms": Int(Date().timeIntervalSince(t0) * 1000)])
                } catch {
                    reply(["id": id, "error": "vision failed: \(error)"])
                }
            }
        }
    }
    group.wait()
    outq.sync {}
    exit(0)
}

guard args.count > 1, let cg = fileImage(args[1]) else {
    FileHandle.standardError.write("cannot read image\n".data(using: .utf8)!)
    exit(1)
}
do {
    let data = try JSONEncoder().encode(Result(width: cg.width, height: cg.height, lines: try recognize(cg, fast: false, chars: true)))
    FileHandle.standardOutput.write(data)
} catch {
    FileHandle.standardError.write("vision failed: \(error)\n".data(using: .utf8)!)
    exit(2)
}
