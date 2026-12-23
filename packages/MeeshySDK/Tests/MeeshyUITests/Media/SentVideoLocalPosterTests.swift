import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #25459 — l'affiche d'une vidéo déjà sur l'appareil se tire du fichier, sans réseau.
final class SentVideoLocalPosterTests: XCTestCase {

    private func address() throws -> String {
        try XCTUnwrap(MeeshyConfig.resolveMediaURL("2026/10/68c07400/\(UUID().uuidString.lowercased()).mp4")).absoluteString
    }

    func test_localFirstFrame_videoOnDevice_isItsFirstImage() async throws {
        let movie = FileManager.default.temporaryDirectory.appendingPathComponent("sent-\(UUID().uuidString).mp4")
        addTeardownBlock { try? FileManager.default.removeItem(at: movie) }
        try await PosterFixture.write(to: movie, segments: [(seconds: 1, bgra: (0, 0, 255, 255))])
        let video = try address()
        await CacheCoordinator.shared.video.seed(copyingLocalFile: movie, for: video)

        let image = await MeeshyVideoThumbnail.localFirstFrame(ofVideoAt: video)

        XCTAssertEqual(try PosterFixture.dominant(image?.cgImage), .red)
        await CacheCoordinator.shared.video.remove(for: video)
    }

    func test_keep_videoErasedDuringTheExtraction_leavesNoPoster() async throws {
        let (erased, kept) = (try address(), try address())
        let poster = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8)) }
        let loader = CoordinatorImageLoader.thumbnails

        let markBefore = await loader.erasureMark()
        await CacheCoordinator.shared.forgetMedia(at: erased)
        await MeeshyVideoThumbnail.keep(poster, forKey: "thumb:" + erased, unlessErasedSince: markBefore, using: loader)
        XCTAssertNil(CacheCoordinator.thumbnailLocalFileURL(for: "thumb:" + erased))

        let markAfter = await loader.erasureMark()
        await MeeshyVideoThumbnail.keep(poster, forKey: "thumb:" + kept, unlessErasedSince: markAfter, using: loader)
        XCTAssertNotNil(CacheCoordinator.thumbnailLocalFileURL(for: "thumb:" + kept))
        await CacheCoordinator.shared.forgetMedia(at: kept)
    }

    func test_localFirstFrame_videoNotOnDevice_isNil() async throws {
        let image = await MeeshyVideoThumbnail.localFirstFrame(ofVideoAt: try address())

        XCTAssertNil(image)
    }
}
