import XCTest
import UIKit
@testable import MeeshySDK

/// Une réponse par adresse, servie après `delay`.
private final class EraseStubURLProtocol: URLProtocol {
    nonisolated(unsafe) private static let lock = NSLock()
    nonisolated(unsafe) private static var replies: [String: (body: Data, delay: TimeInterval)] = [:]
    nonisolated(unsafe) private static var started: Set<String> = []

    static func set(_ body: Data, delay: TimeInterval, for url: String) {
        lock.withLock { replies[url] = (body, delay) }
    }

    static func hasStarted(_ url: String) -> Bool { lock.withLock { started.contains(url) } }

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override nonisolated func startLoading() {
        let url = request.url?.absoluteString ?? ""
        let reply = Self.lock.withLock { () -> (body: Data, delay: TimeInterval)? in
            Self.started.insert(url)
            return Self.replies[url]
        }
        if let delay = reply?.delay, delay > 0 { Thread.sleep(forTimeInterval: delay) }
        let response = HTTPURLResponse(url: request.url!, statusCode: reply == nil ? 500 : 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: reply?.body ?? Data())
        client?.urlProtocolDidFinishLoading(self)
    }

    override nonisolated func stopLoading() {}
}

/// #25229 — effacer un média l'efface partout : fichier, octets, image décodée,
/// et le transfert encore en vol, qui le réécrirait.
final class DiskCacheStoreEraseTests: XCTestCase {

    private var tempDir: URL!

    override func setUp() {
        super.setUp()
        tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("Erase-\(UUID().uuidString)", isDirectory: true)
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: tempDir)
        super.tearDown()
    }

    private func makeStore() -> DiskCacheStore {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [EraseStubURLProtocol.self]
        return DiskCacheStore(policy: .mediaImages, baseDirectory: tempDir, urlSession: URLSession(configuration: configuration))
    }

    private func picture(side: CGFloat = 64) throws -> (image: UIImage, data: Data) {
        let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { context in
            UIColor.orange.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        }
        return (image, try XCTUnwrap(image.jpegData(compressionQuality: 0.8)))
    }

    private func address() -> String { "https://cdn.test/\(UUID().uuidString).jpg" }

    // MARK: - L'image décodée

    func test_remove_decodedImage_isNoLongerServedAtAnySize() async throws {
        let store = makeStore(), url = address()
        await store.store(try picture().data, for: url)
        _ = await store.image(for: url)
        _ = await store.image(for: url, maxPixelSize: 100)
        XCTAssertNotNil(DiskCacheStore.cachedImage(for: url))

        await store.remove(for: url)

        XCTAssertFalse(DiskCacheStore.hasAnyCachedImageVariant(for: url))
    }

    func test_purge_decodedImage_isNoLongerServed() async throws {
        let store = makeStore(), url = address()
        DiskCacheStore.cacheImageForPreview(try picture().image, key: url)

        await store.purge(urls: [url])

        XCTAssertNil(DiskCacheStore.cachedImage(for: url))
    }

    func test_purgeUnattributed_decodedImage_isNoLongerServed() async throws {
        let store = makeStore(), url = address()
        await store.store(try picture().data, for: url)
        DiskCacheStore.cacheImageForPreview(try picture().image, key: url)

        await store.purgeUnattributed(excluding: [])

        XCTAssertNil(DiskCacheStore.cachedImage(for: url))
    }

    func test_remove_whileTheImageIsDecoding_keepsNoDecodedImage() async throws {
        let store = makeStore()
        let data = try picture(side: 2400).data
        for _ in 0..<12 {
            let url = address()
            await store.store(data, for: url)
            let decoding = Task { await store.image(for: url) }
            try await Task.sleep(for: .milliseconds(2))

            await store.remove(for: url)
            _ = await decoding.value

            XCTAssertNil(DiskCacheStore.cachedImage(for: url))
        }
    }

    // MARK: - Le transfert en vol

    func test_remove_transferInFlight_writesNothing() async throws {
        let store = makeStore(), url = address()
        EraseStubURLProtocol.set(try picture().data, delay: 0.3, for: url)
        let transfer = Task { try await store.data(for: url) }
        try await waitForTransfer(of: url)

        await store.remove(for: url)
        _ = await transfer.result

        let cached = await store.isCached(url)
        XCTAssertFalse(cached)
    }

    /// Les octets arrivent pendant l'effacement même : selon le tour, la réponse
    /// précède l'annulation ou la suit, et rien ne reste dans les deux cas.
    func test_remove_transferFinishingDuringTheErasure_writesNothing() async throws {
        let store = makeStore(), body = try picture().data
        for turn in 0..<40 {
            let url = address()
            EraseStubURLProtocol.set(body, delay: 0.02, for: url)
            let transfer = Task { await store.image(for: url) }
            try await waitForTransfer(of: url)
            try await Task.sleep(for: .microseconds(17_000 + 200 * turn))

            await store.remove(for: url)
            _ = await transfer.value

            let cached = await store.isCached(url)
            XCTAssertFalse(cached, "tour \(turn)")
            XCTAssertNil(DiskCacheStore.cachedImage(for: url), "tour \(turn)")
        }
    }

    /// La déconnexion vide le cache : le compte suivant n'hérite pas du fichier
    /// que le précédent téléchargeait encore.
    func test_invalidateAll_transferInFlight_leavesNothingToTheNextAccount() async throws {
        let store = makeStore(), url = address()
        EraseStubURLProtocol.set(try picture().data, delay: 0.3, for: url)
        let transfer = Task { await store.image(for: url) }
        try await waitForTransfer(of: url)

        await store.invalidateAll()
        _ = await transfer.value

        let cached = await store.isCached(url)
        XCTAssertFalse(cached)
        XCTAssertNil(DiskCacheStore.cachedImage(for: url))
    }

    func test_invalidateAll_decodedImage_isNoLongerServed() async throws {
        let store = makeStore(), url = address()
        DiskCacheStore.cacheImageForPreview(try picture().image, key: url)

        await store.invalidateAll()

        XCTAssertNil(DiskCacheStore.cachedImage(for: url))
    }

    private func waitForTransfer(of url: String) async throws {
        for _ in 0..<500 where !EraseStubURLProtocol.hasStarted(url) { try await Task.sleep(for: .milliseconds(2)) }
        XCTAssertTrue(EraseStubURLProtocol.hasStarted(url))
    }

    // MARK: - Une vue unique, sous ses deux adresses

    func test_forgetMedia_signedAddress_erasesWhatTheStableAddressStored_andTheReverse() async throws {
        let image = try picture().image
        for forgetsSigned in [true, false] {
            let file = "\(UUID().uuidString.lowercased()).jpg"
            let stable = "https://gate.test/api/v1/attachments/file/2026/10/68c07400/\(file)"
            let signed = "https://gate.test/api/v1/attachments/signed/piece.lecteur.1790000000.mac/2026%2F10%2F68c07400%2F\(file)"
            let (stored, forgotten) = forgetsSigned ? (stable, signed) : (signed, stable)
            for key in [stored, "thumb:" + stored] {
                await CacheCoordinator.shared.images.store(Data([1]), for: key)
                await CacheCoordinator.shared.thumbnails.store(Data([1]), for: key)
                DiskCacheStore.cacheImageForPreview(image, key: key)
            }

            await CacheCoordinator.shared.forgetMedia(at: forgotten)

            for key in [stored, "thumb:" + stored] {
                XCTAssertNil(CacheCoordinator.imageLocalFileURL(for: key), key)
                XCTAssertNil(CacheCoordinator.thumbnailLocalFileURL(for: key), key)
                XCTAssertNil(DiskCacheStore.cachedImage(for: key), key)
            }
        }
    }
}
