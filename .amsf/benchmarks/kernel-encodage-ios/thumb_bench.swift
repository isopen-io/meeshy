import Foundation
import ImageIO
import CoreGraphics
import UniformTypeIdentifiers
// Vignette de 256 px : décodage entier + dessin (≈ UIImage(data:) + UIGraphicsImageRenderer, l'actuel)
// contre CGImageSourceCreateThumbnailAtIndex (ImageIO, décodeur matériel, sous-échantillonnage).
func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e9 }
let dir = URL(fileURLWithPath: CommandLine.arguments[2])
let mode = CommandLine.arguments[1]
func makeSource(w: Int, h: Int) -> CGImage {
    let cs = CGColorSpaceCreateDeviceRGB()
    let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    // dégradés + bruit pour une compression réaliste
    for i in 0..<64 {
        ctx.setFillColor(CGColor(red: CGFloat(i % 7) / 7, green: CGFloat(i % 5) / 5, blue: CGFloat(i % 3) / 3, alpha: 1))
        ctx.fillEllipse(in: CGRect(x: (i * 997) % w, y: (i * 613) % h, width: w / 3, height: h / 3))
    }
    let buf = ctx.data!.assumingMemoryBound(to: UInt8.self)
    var x: UInt32 = 2463534242
    for k in stride(from: 0, to: ctx.bytesPerRow * h, by: 3) { x ^= x << 13; x ^= x >> 17; x ^= x << 5; buf[k] = buf[k] &+ UInt8(x & 15) }
    return ctx.makeImage()!
}
func write(_ img: CGImage, type: UTType, url: URL, embedThumb: Bool) {
    let d = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(d, img, [kCGImageDestinationLossyCompressionQuality: 0.85, kCGImageDestinationEmbedThumbnail: embedThumb] as CFDictionary)
    precondition(CGImageDestinationFinalize(d))
}
func jpeg(_ img: CGImage) -> Data {
    let out = NSMutableData()
    let d = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(d, img, [kCGImageDestinationLossyCompressionQuality: 0.7] as CFDictionary)
    CGImageDestinationFinalize(d); return out as Data
}
switch mode {
case "prepare":
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let img = makeSource(w: 8064, h: 6048)    // 48 Mpx, la taille d'une photo d'iPhone récent en ProRAW/48MP
    write(img, type: .jpeg, url: dir.appendingPathComponent("p48.jpg"), embedThumb: false)
    write(img, type: .heic, url: dir.appendingPathComponent("p48.heic"), embedThumb: true)
    let img12 = makeSource(w: 4032, h: 3024)
    write(img12, type: .heic, url: dir.appendingPathComponent("p12.heic"), embedThumb: true)
    write(img12, type: .jpeg, url: dir.appendingPathComponent("p12.jpg"), embedThumb: false)
    for f in ["p48.jpg", "p48.heic", "p12.heic", "p12.jpg"] {
        let s = (try! FileManager.default.attributesOfItem(atPath: dir.appendingPathComponent(f).path)[.size] as! Int)
        print(f, s / 1024, "Kio")
    }
default:
    let file = CommandLine.arguments[3]
    let data = try! Data(contentsOf: dir.appendingPathComponent(file))
    var times: [Double] = []; var bytes = 0
    for _ in 0..<5 {
        let t = now()
        let src = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary)!
        if mode == "full" {
            let full = CGImageSourceCreateImageAtIndex(src, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)!
            let side = 256.0, scale = min(1, side / Double(max(full.width, full.height)))
            let w = Int(Double(full.width) * scale), h = Int(Double(full.height) * scale)
            let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            ctx.interpolationQuality = .high
            ctx.draw(full, in: CGRect(x: 0, y: 0, width: w, height: h))
            bytes = jpeg(ctx.makeImage()!).count
        } else if mode == "app" {
            // L'algorithme de KernelThumbnail (apps/ios/.../KernelAddView.swift) : la vignette embarquée si elle
            // atteint 256 px (ou l'image entière si elle est plus petite), sinon le décodeur sous-échantillonne.
            func options(_ fromImage: Bool) -> CFDictionary {
                [(fromImage ? kCGImageSourceCreateThumbnailFromImageAlways : kCGImageSourceCreateThumbnailFromImageIfAbsent): true,
                 kCGImageSourceThumbnailMaxPixelSize: 256, kCGImageSourceCreateThumbnailWithTransform: true,
                 kCGImageSourceShouldCacheImmediately: true] as CFDictionary
            }
            let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as! [CFString: Any]
            let long = max(props[kCGImagePropertyPixelWidth] as! Int, props[kCGImagePropertyPixelHeight] as! Int)
            var th = CGImageSourceCreateThumbnailAtIndex(src, 0, options(false))!
            if max(th.width, th.height) < min(256, long) { th = CGImageSourceCreateThumbnailAtIndex(src, 0, options(true))! }
            bytes = jpeg(th).count
        } else {
            let th = CGImageSourceCreateThumbnailAtIndex(src, 0, [
                (mode == "embedded" ? kCGImageSourceCreateThumbnailFromImageIfAbsent : kCGImageSourceCreateThumbnailFromImageAlways): true,
                kCGImageSourceThumbnailMaxPixelSize: 256,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true] as CFDictionary)!
            bytes = jpeg(th).count
        }
        times.append(now() - t)
    }
    let s = times.sorted()
    print(String(format: "%@ %@ : médiane %.1f ms (min %.1f) vignette %d o", mode, file, s[2] * 1000, s[0] * 1000, bytes))
}
