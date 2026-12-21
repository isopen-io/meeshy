import AVFoundation
import CoreVideo
import Foundation
import UniformTypeIdentifiers
// Affiche d'une vidéo : depuis la mémoire (chargeur de ressources, comme KernelVideoPoster) contre depuis un fichier.
func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e9 }
let dir = URL(fileURLWithPath: CommandLine.arguments[1]); let mode = CommandLine.arguments[2]
let url = dir.appendingPathComponent("clip.mov")
final class Loader: NSObject, AVAssetResourceLoaderDelegate {
    let queue = DispatchQueue(label: "l"); let data: Data; var requests = 0; var served = 0; var chunk = Int.max
    init(_ d: Data, chunk: Int = Int.max) { data = d; self.chunk = chunk }
    func resourceLoader(_ r: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource l: AVAssetResourceLoadingRequest) -> Bool {
        requests += 1
        if let info = l.contentInformationRequest { info.contentType = UTType.quickTimeMovie.identifier; info.contentLength = Int64(data.count); info.isByteRangeAccessSupported = true }
        guard let w = l.dataRequest else { l.finishLoading(); return true }
        if chunk == Int.max {
            let s = Int(w.currentOffset); let len = w.requestsAllDataToEndOfResource ? data.count - s : w.requestedLength
            let e = min(data.count, s + max(0, len)); if s < e { w.respond(with: data.subdata(in: s..<e)); served += e - s }
            l.finishLoading(); return true
        }
        let start = Int(w.requestedOffset)
        let end = w.requestsAllDataToEndOfResource ? data.count : min(data.count, start + w.requestedLength)
        pump(l, w, end: end)
        return true
    }
    func pump(_ l: AVAssetResourceLoadingRequest, _ w: AVAssetResourceLoadingDataRequest, end: Int) {
        guard !l.isCancelled, !l.isFinished else { return }
        let s = Int(w.currentOffset)
        guard s < end else { l.finishLoading(); return }
        let e = min(end, s + chunk)
        w.respond(with: data.subdata(in: s..<e)); served += e - s
        queue.async { self.pump(l, w, end: end) }
    }
}
func poster(_ asset: AVURLAsset) async -> Double {
    let g = AVAssetImageGenerator(asset: asset); g.appliesPreferredTrackTransform = true
    g.maximumSize = CGSize(width: 256, height: 256); g.requestedTimeToleranceAfter = .positiveInfinity
    let t = now(); _ = try! await g.image(at: .zero).image; return now() - t
}
let sema = DispatchSemaphore(value: 0)
Task {
    switch mode {
    case "prepare":
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true); try? FileManager.default.removeItem(at: url)
        let w = try! AVAssetWriter(outputURL: url, fileType: .mov)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.hevc, AVVideoWidthKey: 3840, AVVideoHeightKey: 2160,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 50_000_000]])
        let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 3840, kCVPixelBufferHeightKey as String: 2160])
        w.add(input); w.startWriting(); w.startSession(atSourceTime: .zero)
        var x: UInt32 = 12345
        for f in 0..<(30 * 20) {
            while !input.isReadyForMoreMediaData { usleep(1000) }
            var pb: CVPixelBuffer?; CVPixelBufferPoolCreatePixelBuffer(nil, ad.pixelBufferPool!, &pb)
            CVPixelBufferLockBaseAddress(pb!, []); let base = CVPixelBufferGetBaseAddress(pb!)!.assumingMemoryBound(to: UInt32.self)
            let n = CVPixelBufferGetBytesPerRow(pb!) * 2160 / 4
            for k in stride(from: 0, to: n, by: 1) { x ^= x << 13; x ^= x >> 17; x ^= x << 5; base[k] = (x & 0x3F3F3F3F) | UInt32(f & 0xFF) << 8 }
            CVPixelBufferUnlockBaseAddress(pb!, []); ad.append(pb!, withPresentationTime: CMTime(value: CMTimeValue(f), timescale: 30))
        }
        input.markAsFinished(); await w.finishWriting()
        print("clip :", (try! FileManager.default.attributesOfItem(atPath: url.path)[.size] as! Int) / 1_048_576, "Mio")
    case "file":
        var ts: [Double] = []; for _ in 0..<5 { ts.append(await poster(AVURLAsset(url: url))) }
        print(String(format: "affiche depuis fichier : médiane %.1f ms", ts.sorted()[2] * 1000))
    case "memory":
        let data = try! Data(contentsOf: url, options: .alwaysMapped)
        var ts: [Double] = []; var req = 0; var served = 0
        for _ in 0..<5 {
            let l = Loader(data); let a = AVURLAsset(url: URL(string: "meeshy-memory://poster/clip")!)
            a.resourceLoader.setDelegate(l, queue: l.queue); ts.append(await poster(a)); req = l.requests; served = l.served
            withExtendedLifetime(l) {}
        }
        print(String(format: "affiche depuis la mémoire (chargeur) : médiane %.1f ms, %d requêtes, %d Mio servis par passage", ts.sorted()[2] * 1000, req, served / 1_048_576))
    case "chunked":
        let data = try! Data(contentsOf: url, options: .alwaysMapped)
        var ts: [Double] = []; var req = 0; var served = 0
        for _ in 0..<5 {
            let l = Loader(data, chunk: 1_048_576); let a = AVURLAsset(url: URL(string: "meeshy-memory://poster/clip")!)
            a.resourceLoader.setDelegate(l, queue: l.queue); ts.append(await poster(a)); req = l.requests; served = l.served
            withExtendedLifetime(l) {}
        }
        print(String(format: "affiche, chargeur par tranches de 1 Mio : médiane %.1f ms, %d requêtes, %d Kio servis par passage", ts.sorted()[2] * 1000, req, served / 1024))
    default: break
    }
    sema.signal()
}
sema.wait()
