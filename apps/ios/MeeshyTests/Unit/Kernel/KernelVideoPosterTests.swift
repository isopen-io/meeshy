import AVFoundation
import XCTest
@testable import Meeshy

/// L'affiche d'une vidéo du Kernel (#23119) : tirée du clair EN MÉMOIRE, jamais écrite, scellée ensuite avec le
/// manifeste comme la vignette d'une image.
final class KernelVideoPosterTests: XCTestCase {

    func test_video_givesAJPEGPoster_atMost256Pixels() async throws {
        let data = try await Self.tinyMovie()
        let poster = await KernelVideoPoster.make(from: data, mimeType: "video/mp4")
        let image = try XCTUnwrap(poster.flatMap(UIImage.init(data:)), "une vidéo lisible a son affiche")
        XCTAssertLessThanOrEqual(max(image.size.width, image.size.height) * image.scale, 256)
        XCTAssertEqual(poster?.prefix(3), Data([0xFF, 0xD8, 0xFF]), "l'affiche est un JPEG, comme la vignette d'une image")
    }

    func test_notAVideo_orUnreadable_givesNoPoster() async {
        let notVideo = await KernelVideoPoster.make(from: Data("bonjour".utf8), mimeType: "application/pdf")
        XCTAssertNil(notVideo)
        let broken = await KernelVideoPoster.make(from: Data(repeating: 7, count: 512), mimeType: "video/mp4")
        XCTAssertNil(broken)
    }

    func test_thumbnailFor_aVideoIncoming_isItsPoster_andAnImageKeepsItsVignette() async throws {
        let movie = try await Self.tinyMovie()
        let videoThumb = await KernelThumbnail.make(from: movie, mimeType: "video/mp4", existing: nil)
        XCTAssertNotNil(videoThumb)
        let kept = Data([1, 2, 3])
        let already = await KernelThumbnail.make(from: movie, mimeType: "video/mp4", existing: kept)
        XCTAssertEqual(already, kept, "une vignette déjà faite ne se refait pas")
    }

    /// Une seconde de vidéo H.264 32×32, écrite par le TÉMOIN seul (le code de production n'écrit jamais rien).
    static func tinyMovie() async throws -> Data {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("poster-\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 32, AVVideoHeightKey: 32
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: 32, kCVPixelBufferHeightKey as String: 32
        ])
        writer.add(input)
        writer.startWriting()
        writer.startSession(atSourceTime: .zero)
        for frame in 0..<10 {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil, 32, 32, kCVPixelFormatType_32BGRA, nil, &buffer)
            guard let buffer else { throw URLError(.cannotCreateFile) }
            CVPixelBufferLockBaseAddress(buffer, [])
            memset(CVPixelBufferGetBaseAddress(buffer), Int32(frame * 20), CVPixelBufferGetDataSize(buffer))
            CVPixelBufferUnlockBaseAddress(buffer, [])
            adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 10))
        }
        input.markAsFinished()
        await writer.finishWriting()
        return try Data(contentsOf: url)
    }
}
