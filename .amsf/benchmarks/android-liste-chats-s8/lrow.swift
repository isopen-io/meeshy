import AVFoundation
import CoreVideo
// lrow <video>... : lancement = 1re image qui s'écarte de l'image 0 (>3) ; 1re rangée = 1re image ultérieure, fond clair
// (lum moyenne > 200), avec > 400 pixels de texte sombre (< 70) dans la zone des lignes (x 20-79 %, y 52-86 %).
for path in CommandLine.arguments.dropFirst() {
  let asset = AVURLAsset(url: URL(fileURLWithPath: path))
  let reader = try! AVAssetReader(asset: asset)
  let out = AVAssetReaderTrackOutput(track: asset.tracks(withMediaType: .video)[0], outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  reader.add(out); reader.startReading()
  var f0: [UInt8]? = nil; var launch: Double? = nil; var row: Double? = nil; var chrome: Double? = nil
  while let sb = out.copyNextSampleBuffer() {
    guard let pb = CMSampleBufferGetImageBuffer(sb) else { continue }
    let t = CMSampleBufferGetPresentationTimeStamp(sb).seconds
    CVPixelBufferLockBaseAddress(pb, .readOnly)
    let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb), bpr = CVPixelBufferGetBytesPerRow(pb)
    let base = CVPixelBufferGetBaseAddress(pb)!.assumingMemoryBound(to: UInt8.self)
    func lum(_ x: Int, _ y: Int) -> Int { let p = base + y * bpr + x * 4; return (Int(p[2]) * 299 + Int(p[1]) * 587 + Int(p[0]) * 114) / 1000 }
    var s: [UInt8] = []; var y = h / 20
    while y < h * 92 / 100 { var x = 0; while x < w { s.append(UInt8(lum(x, y))); x += 8 }; y += 8 }
    var dark = 0; y = h * 52 / 100
    while y < h * 86 / 100 { var x = w * 20 / 100; while x < w * 79 / 100 { if lum(x, y) < 70 { dark += 1 }; x += 2 }; y += 2 }
    var teal = 0; y = h * 20 / 100
    while y < h * 45 / 100 { var x = 0; while x < w * 30 / 100 { let p = base + y * bpr + x * 4; if Int(p[1]) > 180 && Int(p[2]) < 120 && Int(p[0]) > 150 { teal += 1 }; x += 2 }; y += 2 }
    CVPixelBufferUnlockBaseAddress(pb, .readOnly)
    let mean = Double(s.reduce(0) { $0 + Int($1) }) / Double(s.count)
    if f0 == nil { f0 = s }
    if launch == nil { let d = Double(zip(s, f0!).reduce(0) { $0 + abs(Int($1.0) - Int($1.1)) }) / Double(s.count); if d > 3 { launch = t } }
    else {
      if chrome == nil && teal > 200 { chrome = t }
      if row == nil && mean > 200 && dark > 400 { row = t }
    }
  }
  let name = (path as NSString).lastPathComponent
  if let l = launch, let r = row { print(String(format: "%@\tlancement=%.3f\ttete=%.3f\trangee=%.3f\tlancement->rangee_ms=%d\ttete->rangee_ms=%d", name, l, chrome ?? -1, r, Int((r - l) * 1000), Int((r - (chrome ?? r)) * 1000))) }
  else { print("\(name)\tlancement=\(String(describing: launch))\trangee=\(String(describing: row))") }
}
