// lsfont: the font file macOS (and so Chromium) uses for a CSS family + weight
// + style, or for a PostScript / full name, as a standalone sfnt (a face out
// of a .ttc becomes its own file), plus per-character system fallback.
//
//   lsfont face <family> <bold 0|1> <italic 0|1> <out.otf>   -> JSON face info, writes the file
//   lsfont name <postscript-or-full-name> <out.otf>          -> JSON face info, writes the file
//   lsfont fallback <base postscript name> <text>            -> JSON [postscript name per UTF-16 unit]
//
// Face info: { ps, family, bold, italic, weight } where bold/italic are the
// face's own traits (a missing one is synthesized by the browser). Exit 3 when
// nothing matches.
//
// Family matching follows Chromium's MatchNSFontFamily (font_matcher_mac.mm):
// case-insensitive family name, else a PostScript name; members chosen by
// italic trait first, then the closest AppKit weight.
import AppKit
import CoreText
import Foundation

func fail(_ msg: String, _ code: Int32) -> Never {
    FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
    exit(code)
}

func json(_ v: Any) {
    let d = try! JSONSerialization.data(withJSONObject: v, options: [])
    FileHandle.standardOutput.write(d)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

// A standalone sfnt from the tables CoreText gives for the face.
func sfnt(_ font: CTFont) -> Data? {
    // (the array holds the tags themselves, not CFNumbers)
    guard let arr = CTFontCopyAvailableTables(font, []) else { return nil }
    let tags = (0..<CFArrayGetCount(arr)).map { UInt32(UInt(bitPattern: CFArrayGetValueAtIndex(arr, $0))) }
    var tables: [(UInt32, Data)] = []
    for tag in tags.sorted() {
        if tag == 0x44534947 { continue } // DSIG: no longer matches
        if tag == 0x636D6170 { tables.append((tag, cmap(font))); continue } // cmap: one plain format 12
        guard let t = CTFontCopyTable(font, CTFontTableTag(tag), []) as Data? else { continue }
        tables.append((tag, t))
    }
    if tables.isEmpty { return nil }
    let cff = tables.contains { $0.0 == 0x43464620 || $0.0 == 0x43464632 }
    var out = Data()
    func u16(_ v: Int) { out.append(UInt8((v >> 8) & 255)); out.append(UInt8(v & 255)) }
    func u32(_ v: UInt32) { for s in [24, 16, 8, 0] { out.append(UInt8((v >> UInt32(s)) & 255)) } }
    let n = tables.count
    var pow2 = 1, log = 0
    while pow2 * 2 <= n { pow2 *= 2; log += 1 }
    u32(cff ? 0x4F54544F : 0x00010000)
    u16(n); u16(pow2 * 16); u16(log); u16(n * 16 - pow2 * 16)
    var offset = 12 + 16 * n
    for (tag, t) in tables {
        var sum: UInt32 = 0
        let bytes = [UInt8](t) + [UInt8](repeating: 0, count: (4 - t.count % 4) % 4)
        for i in stride(from: 0, to: bytes.count, by: 4) {
            sum = sum &+ (UInt32(bytes[i]) << 24 | UInt32(bytes[i + 1]) << 16 | UInt32(bytes[i + 2]) << 8 | UInt32(bytes[i + 3]))
        }
        u32(tag); u32(sum); u32(UInt32(offset)); u32(UInt32(t.count))
        offset += bytes.count
    }
    for (_, t) in tables {
        out.append(t)
        out.append(Data(repeating: 0, count: (4 - t.count % 4) % 4))
    }
    return out
}

// A cmap with one format 12 subtable (Windows, UCS-4) built from what CoreText
// maps: some Apple fonts only have formats other tools can't read.
func cmap(_ font: CTFont) -> Data {
    let cs = CTFontCopyCharacterSet(font) as CharacterSet
    var groups: [(UInt32, UInt32, UInt32)] = [] // start, end, first glyph
    for plane in 0..<17 where cs.hasMember(inPlane: UInt8(plane)) {
        for cp in UInt32(plane << 16)..<UInt32((plane + 1) << 16) {
            guard let u = Unicode.Scalar(cp), cs.contains(u) else { continue }
            var units = Array(String(Character(u)).utf16)
            var glyphs = [CGGlyph](repeating: 0, count: units.count)
            guard CTFontGetGlyphsForCharacters(font, &units, &glyphs, units.count), glyphs[0] != 0 else { continue }
            let g = UInt32(glyphs[0])
            if let last = groups.last, last.1 + 1 == cp, last.2 + (cp - last.0) == g { groups[groups.count - 1].1 = cp }
            else { groups.append((cp, cp, g)) }
        }
    }
    var d = Data()
    func u16(_ v: Int) { d.append(UInt8((v >> 8) & 255)); d.append(UInt8(v & 255)) }
    func u32(_ v: UInt32) { for s in [24, 16, 8, 0] { d.append(UInt8((v >> UInt32(s)) & 255)) } }
    u16(0); u16(1); u16(3); u16(10); u32(12)
    u16(12); u16(0); u32(UInt32(16 + 12 * groups.count)); u32(0); u32(UInt32(groups.count))
    for (a, b, g) in groups { u32(a); u32(b); u32(g) }
    return d
}

func info(_ f: NSFont) -> [String: Any] {
    let fm = NSFontManager.shared
    let traits = fm.traits(of: f)
    return [
        "ps": f.fontName,
        "family": f.familyName ?? "",
        "bold": traits.contains(.boldFontMask) || fm.weight(of: f) >= 8,
        "italic": traits.contains(.italicFontMask),
        "weight": fm.weight(of: f),
    ]
}

func write(_ f: NSFont, _ path: String) {
    guard let data = sfnt(f as CTFont) else { fail("no tables", 4) }
    do { try data.write(to: URL(fileURLWithPath: path)) } catch { fail("write failed: \(error)", 5) }
    json(info(f))
}

// Chromium's CSS weight -> AppKit weight table
func appKitWeight(_ bold: Bool) -> Int { bold ? 9 : 5 }

func matchFamily(_ family: String, bold: Bool, italic: Bool) -> NSFont? {
    let fm = NSFontManager.shared
    // (some system families, Times and Courier among them, are left out of the
    // list but still have members)
    let listed = fm.availableFontFamilies.first(where: { $0.caseInsensitiveCompare(family) == .orderedSame })
    guard let fam = listed ?? ((fm.availableMembers(ofFontFamily: family)?.isEmpty == false) ? family : nil) else {
        // a PostScript name
        if let ps = fm.availableFonts.first(where: { $0.caseInsensitiveCompare(family) == .orderedSame }) {
            return NSFont(name: ps, size: 12)
        }
        return nil
    }
    let want = appKitWeight(bold)
    var best: (name: String, traits: Int, weight: Int)? = nil
    for m in fm.availableMembers(ofFontFamily: fam) ?? [] {
        guard m.count >= 4, let name = m[0] as? String, let w = (m[2] as? NSNumber)?.intValue, let t = (m[3] as? NSNumber)?.intValue else { continue }
        let it = (t & Int(NSFontTraitMask.italicFontMask.rawValue)) != 0
        guard let b = best else { best = (name, t, w); continue }
        let bit = (b.traits & Int(NSFontTraitMask.italicFontMask.rawValue)) != 0
        if it == italic && bit != italic { best = (name, t, w); continue }
        if it != italic && bit == italic { continue }
        let dc = abs(w - want), db = abs(b.weight - want)
        // same distance: the one further from medium (5)
        if dc < db || (dc == db && abs(w - 5) > abs(b.weight - 5)) { best = (name, t, w) }
    }
    guard let b = best else { return nil }
    return NSFont(name: b.name, size: 12)
}

func matchName(_ name: String) -> NSFont? {
    if let f = NSFont(name: name, size: 12), f.fontName.caseInsensitiveCompare(name) == .orderedSame { return f }
    // full name (local() accepts either)
    let fm = NSFontManager.shared
    for ps in fm.availableFonts {
        if let f = NSFont(name: ps, size: 12), let dn = CTFontCopyFullName(f as CTFont) as String?, dn.caseInsensitiveCompare(name) == .orderedSame { return f }
    }
    return nil
}

let a = CommandLine.arguments
guard a.count >= 2 else { fail("usage: lsfont face|name|fallback ...", 1) }
switch a[1] {
case "face":
    guard a.count == 6 else { fail("usage: lsfont face <family> <bold> <italic> <out>", 1) }
    guard let f = matchFamily(a[2], bold: a[3] == "1", italic: a[4] == "1") else { fail("no such family", 3) }
    write(f, a[5])
case "name":
    guard a.count == 4 else { fail("usage: lsfont name <name> <out>", 1) }
    guard let f = matchName(a[2]) else { fail("no such font", 3) }
    write(f, a[3])
case "fallback":
    guard a.count == 4 else { fail("usage: lsfont fallback <base> <text>", 1) }
    let base = (NSFont(name: a[2], size: 12) ?? NSFont.systemFont(ofSize: 12)) as CTFont
    let s = a[3] as NSString
    var out: [String] = []
    var i = 0
    while i < s.length {
        let r = s.rangeOfComposedCharacterSequence(at: i)
        let f = CTFontCreateForString(base, s as CFString, CFRange(location: r.location, length: r.length))
        let ps = CTFontCopyPostScriptName(f) as String
        for _ in 0..<r.length { out.append(ps) }
        i = r.location + r.length
    }
    json(out)
default:
    fail("unknown command", 1)
}
