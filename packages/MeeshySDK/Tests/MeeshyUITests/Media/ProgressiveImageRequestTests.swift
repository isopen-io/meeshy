import XCTest
import SwiftUI
import UIKit
import os
import MeeshySDK
@testable import MeeshyUI

/// #26656 — ce qu'une image progressive DEMANDE au réseau, compté sur la vue montée : une adresse par requête.
@MainActor
final class ProgressiveImageRequestTests: XCTestCase {

    private static let thumbHash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"

    private struct Addresses {
        let thumbnail: String
        let full: String

        /// Une adresse neuve par témoin : ni le cache image ni un témoin voisin ne peut y répondre.
        static func fresh() -> Addresses {
            let id = UUID().uuidString
            return Addresses(thumbnail: "https://cdn.example.test/\(id)-thumb.webp",
                             full: "https://cdn.example.test/\(id)-1080.webp")
        }
    }

    private struct HostedImage {
        let window: UIWindow
        let loader: RecordingImageLoader

        func close() { window.isHidden = true }
    }

    private final class MediaSource: ObservableObject {
        @Published var addresses: Addresses
        @Published var thumbHash: String?
        init(addresses: Addresses, thumbHash: String?) {
            self.addresses = addresses
            self.thumbHash = thumbHash
        }
    }

    private struct RecycledCell: View {
        @ObservedObject var source: MediaSource
        let loader: RecordingImageLoader

        var body: some View {
            ProgressiveCachedImage(thumbHash: source.thumbHash, thumbnailUrl: source.addresses.thumbnail,
                                   fullUrl: source.addresses.full, autoLoad: true, imageLoader: loader) { Color.clear }
        }
    }

    private func host(_ view: some View, loader: RecordingImageLoader) -> HostedImage {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
        window.rootViewController = UIHostingController(rootView: view)
        window.isHidden = false
        window.layoutIfNeeded()
        return HostedImage(window: window, loader: loader)
    }

    private func image(thumbHash: String?, thumbnailUrl: String?, fullUrl: String?,
                       stage: ThumbnailStage = .whenUncovered, loader: RecordingImageLoader) -> HostedImage {
        host(ProgressiveCachedImage(thumbHash: thumbHash, thumbnailUrl: thumbnailUrl, fullUrl: fullUrl, autoLoad: true,
                                    thumbnailStage: stage, imageLoader: loader) { Color.clear },
             loader: loader)
    }

    /// Attend la condition, puis laisse le temps à une requête de TROP d'apparaître.
    private func settle(until condition: () -> Bool) {
        let deadline = Date().addingTimeInterval(3)
        while !condition() && Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    }

    func test_anImageWithAThumbHash_asksItsFullFormatAlone() {
        let urls = Addresses.fresh()
        let hosted = image(thumbHash: Self.thumbHash, thumbnailUrl: urls.thumbnail, fullUrl: urls.full, loader: RecordingImageLoader())
        defer { hosted.close() }
        settle { hosted.loader.requested.contains(urls.full) }

        XCTAssertEqual(hosted.loader.requested, [urls.full])
    }

    func test_anImageWithoutAThumbHash_keepsItsThumbnailWhileTheFullFormatArrives() {
        let urls = Addresses.fresh()
        let hosted = image(thumbHash: nil, thumbnailUrl: urls.thumbnail, fullUrl: urls.full,
                           loader: RecordingImageLoader(held: [urls.full]))
        defer { hosted.close() }
        settle { Set(hosted.loader.requested) == [urls.thumbnail, urls.full] }

        XCTAssertEqual(Set(hosted.loader.requested), [urls.thumbnail, urls.full])
    }

    /// Une empreinte illisible ne peint rien : elle ne tient lieu de fond à personne.
    func test_anUnreadableThumbHash_doesNotDispenseFromTheThumbnail() {
        let urls = Addresses.fresh()
        let hosted = image(thumbHash: "###", thumbnailUrl: urls.thumbnail, fullUrl: urls.full,
                           loader: RecordingImageLoader(held: [urls.full]))
        defer { hosted.close() }
        settle { hosted.loader.requested.contains(urls.thumbnail) }

        XCTAssertTrue(hosted.loader.requested.contains(urls.thumbnail))
    }

    /// Le plein format n'arrive pas (404, 410, coupure) : la vignette prend sa place, au lieu d'un flou sans fin.
    func test_aFullFormatThatFails_letsTheThumbnailTakeItsPlace() {
        let urls = Addresses.fresh()
        let hosted = image(thumbHash: Self.thumbHash, thumbnailUrl: urls.thumbnail, fullUrl: urls.full,
                           loader: RecordingImageLoader(failing: [urls.full]))
        defer { hosted.close() }
        settle { hosted.loader.requested.contains(urls.thumbnail) }

        XCTAssertEqual(hosted.loader.requested, [urls.full, urls.thumbnail])
    }

    /// Une tuile qui ne montre que la vignette (son plein format EST la vignette) ne la redemande pas après un échec.
    func test_aThumbnailShownAsTheFullFormat_isAskedOnce_evenWhenItFails() {
        let urls = Addresses.fresh()
        let hosted = image(thumbHash: Self.thumbHash, thumbnailUrl: urls.thumbnail, fullUrl: urls.thumbnail,
                           loader: RecordingImageLoader(failing: [urls.thumbnail]))
        defer { hosted.close() }
        settle { hosted.loader.requested.contains(urls.thumbnail) }

        XCTAssertEqual(hosted.loader.requested, [urls.thumbnail])
    }

    func test_withoutAFullFormat_theThumbnailIsTheImage() {
        let urls = Addresses.fresh()
        let hosted = image(thumbHash: Self.thumbHash, thumbnailUrl: urls.thumbnail, fullUrl: nil, loader: RecordingImageLoader())
        defer { hosted.close() }
        settle { hosted.loader.requested.contains(urls.thumbnail) }

        XCTAssertEqual(hosted.loader.requested, [urls.thumbnail])
    }

    func test_aStageElectedByTheHost_isAskedDespiteTheThumbHash() {
        let urls = Addresses.fresh()
        let hosted = image(thumbHash: Self.thumbHash, thumbnailUrl: urls.thumbnail, fullUrl: urls.full, stage: .elected,
                           loader: RecordingImageLoader(held: [urls.full]))
        defer { hosted.close() }
        settle { hosted.loader.requested.contains(urls.thumbnail) }

        XCTAssertEqual(Set(hosted.loader.requested), [urls.thumbnail, urls.full])
    }

    /// Une cellule recyclée change de média : le suivant suit la même règle, sans une requête de vignette.
    func test_aRecycledCell_asksTheNextFullFormatAlone() {
        let first = Addresses.fresh()
        let second = Addresses.fresh()
        let source = MediaSource(addresses: first, thumbHash: Self.thumbHash)
        let loader = RecordingImageLoader()
        let hosted = host(RecycledCell(source: source, loader: loader), loader: loader)
        defer { hosted.close() }
        settle { loader.requested.contains(first.full) }

        source.addresses = second
        source.thumbHash = "OQgGBoCQibl3d3eddqhoqGiF0IANCZU="
        settle { loader.requested.contains(second.full) }

        XCTAssertEqual(loader.requested, [first.full, second.full])
    }
}

/// Note chaque adresse demandée. Une adresse `held` attend sans fin, une adresse `failing` ne rend rien.
nonisolated private final class RecordingImageLoader: MediaImageLoading, @unchecked Sendable {
    private let lock = OSAllocatedUnfairLock(initialState: [String]())
    private let held: Set<String>
    private let failing: Set<String>

    init(held: Set<String> = [], failing: Set<String> = []) {
        self.held = held
        self.failing = failing
    }

    var requested: [String] { lock.withLock { $0 } }

    func image(for urlString: String) async -> UIImage? {
        lock.withLock { $0.append(urlString) }
        if held.contains(urlString) { try? await Task.sleep(for: .seconds(60)) }
        guard !Task.isCancelled, !failing.contains(urlString) else { return nil }
        return UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2)).image { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 2, height: 2))
        }
    }

    func image(for urlString: String, maxPixelSize: CGFloat) async -> UIImage? { await image(for: urlString) }

    func data(for urlString: String) async throws -> Data { throw URLError(.fileDoesNotExist) }

    func store(_ data: Data, for key: String) async {}

    func persistedFileURL(for key: String) async -> URL? { nil }
}
