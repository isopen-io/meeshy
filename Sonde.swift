import AVFoundation
import Foundation
func unwrap<T>(_ v: T?) -> T { v! }
@main struct Main {
    @MainActor static func main() async throws {
        for (name, seconds, movie) in [
            ("10 s fragmentee", 10.0, try await KernelNoiseMovie.make(side: 256, frames: 300, bitRate: 24_000_000, fragmented: true)),
            ("4 s fragmentee", 4.0, try await KernelNoiseMovie.make(side: 256, frames: 120, bitRate: 24_000_000, fragmented: true)),
            ("10 s ordinaire", 10.0, try await KernelNoiseMovie.make(side: 256, frames: 300, bitRate: 24_000_000)),
        ] {
            for precise in [false, true] {
                var (wrong, seen, served) = (0, Set<Double>(), 0)
                for _ in 0..<40 {
                    let loader = KernelMemoryResourceLoader(data: movie, mimeType: "video/mp4", openWindow: KernelMemoryResourceLoader.window)
                    let asset = unwrap(loader.asset(scheme: "kernel-memory", precise: precise))
                    let generator = AVAssetImageGenerator(asset: asset)
                    generator.requestedTimeToleranceAfter = .positiveInfinity
                    _ = try? await generator.image(at: .zero)
                    let duration = (try? await asset.load(.duration).seconds) ?? -1
                    if abs(duration - seconds) > 0.1 { wrong += 1 }
                    seen.insert(duration)
                    served = max(served, loader.servedBytes)
                }
                print("DUREE \(name), \(movie.count) octets, exacte \(precise) : fausses \(wrong)/40, lues \(seen.sorted()), servis au plus \(served)")
            }
        }
    }
}
enum KernelNoiseMovie {
    /// Une vidéo de bruit, assez lourde pour peser plusieurs tranches, écrite par le TÉMOIN seul.
    static func make(side: Int, frames: Int, bitRate: Int, fragmented: Bool = false) async throws -> Data {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("poster-\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        let fragments = KernelMovieFragments()
        let writer = fragmented ? AVAssetWriter(contentType: .mpeg4Movie) : try AVAssetWriter(outputURL: url, fileType: .mp4)
        if fragmented {
            writer.outputFileTypeProfile = .mpeg4AppleHLS
            writer.preferredOutputSegmentInterval = CMTime(value: 1, timescale: 1)
            writer.initialSegmentStartTime = .zero
            writer.delegate = fragments
        }
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: side, AVVideoHeightKey: side,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bitRate],
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: side, kCVPixelBufferHeightKey as String: side,
        ])
        writer.add(input)
        writer.startWriting()
        writer.startSession(atSourceTime: .zero)
        var seed: UInt32 = 0x9E37_79B9
        for frame in 0..<frames {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil, side, side, kCVPixelFormatType_32BGRA, nil, &buffer)
            guard let buffer else { throw URLError(.cannotCreateFile) }
            CVPixelBufferLockBaseAddress(buffer, [])
            let words = CVPixelBufferGetDataSize(buffer) / 4
            let base = CVPixelBufferGetBaseAddress(buffer)?.assumingMemoryBound(to: UInt32.self)
            for index in 0..<words {
                seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5
                base?[index] = seed
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 30))
        }
        input.markAsFinished()
        await writer.finishWriting()
        return fragmented ? fragments.movie : try Data(contentsOf: url)
    }
}

/// Les morceaux d'un MP4 fragmenté, mis bout à bout dans l'ordre où l'écrivain les rend.
private final class KernelMovieFragments: NSObject, AVAssetWriterDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var written = Data()
    var movie: Data { lock.withLock { written } }

    func assetWriter(_ writer: AVAssetWriter, didOutputSegmentData segmentData: Data, segmentType: AVAssetSegmentType,
                     segmentReport: AVAssetSegmentReport?) {
        lock.withLock { written.append(segmentData) }
    }
}

/// SONDE (branche ci/ seulement) : ce qu'iOS lit d'une vidéo servie par le chargeur du Kernel, selon la fenêtre et l'option.
@MainActor
final class Probe {
    func test_dixSecondes_fragmentee() async throws {
        try await probe("10 s fragmentee", seconds: 10, movie: KernelNoiseMovie.make(side: 256, frames: 300, bitRate: 24_000_000, fragmented: true))
    }

    func test_quatreSecondes_fragmentee_sousQuatorzeMo() async throws {
        try await probe("4 s fragmentee", seconds: 4, movie: KernelNoiseMovie.make(side: 256, frames: 120, bitRate: 24_000_000, fragmented: true))
    }

    func test_dixSecondes_fragmentee_legere() async throws {
        try await probe("10 s fragmentee legere", seconds: 10, movie: KernelNoiseMovie.make(side: 64, frames: 300, bitRate: 1_000_000, fragmented: true))
    }

    func test_dixSecondes_ordinaire() async throws {
        try await probe("10 s ordinaire", seconds: 10, movie: KernelNoiseMovie.make(side: 256, frames: 300, bitRate: 24_000_000))
    }

    private func probe(_ name: String, seconds: Double, movie: Data) async throws {
        var lines = ["\(name), \(movie.count) octets"]
        for window in [KernelMemoryResourceLoader.window, Int.max / 2] {
            for precise in [false, true] {
                let loader = KernelMemoryResourceLoader(data: movie, mimeType: "video/mp4", openWindow: window)
                let asset = unwrap(loader.asset(scheme: "kernel-memory", precise: precise))
                let duration = try? await asset.load(.duration).seconds
                lines.append("fenetre \(window == KernelMemoryResourceLoader.window ? "4Mo" : "aucune"), precise \(precise) : duree \(duration ?? -1), servis \(loader.servedBytes)")
            }
            let loader = KernelMemoryResourceLoader(data: movie, mimeType: "video/mp4", openWindow: window)
            let asset = unwrap(loader.asset(scheme: "kernel-memory"))
            lines.append("  LECTURE : " + (await played(asset, seconds: seconds)) + ", servis \(loader.servedBytes)")
        }
        print("SONDE " + lines.joined(separator: " | "))
    }

    /// Comme `KernelMemoryPlayer` : l'élément est donné au lecteur sans que rien ne soit chargé avant.
    private func played(_ asset: AVURLAsset, seconds: Double) async -> String {
        let item = AVPlayerItem(asset: asset)
        let output = AVPlayerItemVideoOutput(pixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        item.add(output)
        let player = AVPlayer(playerItem: item)
        player.isMuted = true
        var ended = false
        let watch = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { _ in
            MainActor.assumeIsolated { ended = true }
        }
        defer { NotificationCenter.default.removeObserver(watch) }
        player.play()
        var (clock, lastFrame, frames) = (0.0, -1.0, 0)
        let limit = Date().addingTimeInterval(seconds + 8)
        while Date() < limit, !ended {
            try? await Task.sleep(for: .milliseconds(15))
            clock = max(clock, player.currentTime().seconds)
            let time = item.currentTime()
            var shown = CMTime.invalid
            if output.hasNewPixelBuffer(forItemTime: time), output.copyPixelBuffer(forItemTime: time, itemTimeForDisplay: &shown) != nil {
                frames += 1
                lastFrame = max(lastFrame, shown.seconds)
            }
        }
        player.pause()
        return "fin annoncee \(ended), horloge \(clock), derniere image \(lastFrame), images \(frames), duree \(item.duration.seconds), "
            + "statut \(item.status.rawValue), erreur \(item.error?.localizedDescription ?? "aucune")"
    }
}
