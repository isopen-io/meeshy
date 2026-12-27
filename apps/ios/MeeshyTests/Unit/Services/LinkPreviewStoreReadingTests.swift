import XCTest
import MeeshySDK
@testable import Meeshy

/// **Qui va chercher la page d'un lien** (#26656) : Meeshy pour un contenu qu'il lit déjà, l'appareil sinon — et
/// l'image d'un aperçu servi se montre sans jamais joindre le site.
@MainActor
final class LinkPreviewStoreReadingTests: XCTestCase {

    private static let site = "https://exemple.org/article"
    private static let otherSite = "https://exemple.net/page"
    private static let picture = Data([0xFF, 0xD8, 0xFF, 0xE0])

    // MARK: - Doubles

    private final class MockLinkPreviewService: LinkPreviewServiceProviding, @unchecked Sendable {
        private let lock = NSLock()
        private var recorded: [String] = []
        var answer: LinkPreviewAnswer = .silent
        /// Retient la réponse tant que le témoin ne l'a pas libérée.
        var gate: AsyncStream<Void>?

        var asked: [String] { lock.withLock { recorded } }

        func preview(of address: String) async -> LinkPreviewAnswer {
            lock.withLock { recorded.append(address) }
            if let gate { for await _ in gate {} }
            return answer
        }
    }

    @MainActor
    private final class Device {
        var asked: [String] = []
        var page: LinkMetadata?
        var allowsReading = true
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        nonisolated deinit {}
    }

    private func makeSUT(answer: LinkPreviewAnswer = .silent)
        -> (store: LinkPreviewStore, meeshy: MockLinkPreviewService, device: Device, images: DiskCacheStore) {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("LinkPreviewStoreReadingTests-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let images = DiskCacheStore(policy: .mediaImages, baseDirectory: folder.appendingPathComponent("images", isDirectory: true))
        let meeshy = MockLinkPreviewService()
        meeshy.answer = answer
        let device = Device()
        let sources = LinkPreviewSources(
            meeshy: meeshy,
            page: { address in
                device.asked.append(address)
                return device.page
            },
            images: ServedLinkPreviewImages(store: images),
            allowsReading: { device.allowsReading },
            now: { device.now })
        let store = LinkPreviewStore(sources: sources, file: folder.appendingPathComponent("previews.json"))
        return (store, meeshy, device, images)
    }

    private static func served(title: String? = "Un titre", picture: Data? = LinkPreviewStoreReadingTests.picture) -> LinkPreviewAnswer {
        .read(ServedLinkPreview(title: title, description: nil, siteName: nil,
                                image: picture.map { ServedLinkPreview.Image(data: $0.base64EncodedString()) }))
    }

    private static func page(_ address: String) -> LinkMetadata {
        LinkMetadata(id: address, title: "Lu ici", description: nil, imageURL: "https://exemple.org/photo.jpg", siteName: nil)
    }

    // MARK: - Meeshy lit

    func test_clearContent_isReadByMeeshyOnce_andTheSiteIsNeverContacted() async throws {
        let (store, meeshy, device, images) = makeSUT(answer: Self.served())

        let first = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)
        let second = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)

        XCTAssertEqual(first?.title, "Un titre")
        XCTAssertEqual(first?.siteName, "exemple.org")
        XCTAssertEqual(first, second)
        XCTAssertEqual(meeshy.asked, [Self.site])
        XCTAssertEqual(device.asked, [], "le site n'apprend rien de cet appareil")
        let address = try XCTUnwrap(first?.imageURL)
        XCTAssertTrue(address.hasPrefix(MeeshyConfig.shared.serverOrigin), "jamais une adresse du site")
        XCTAssertEqual(MeeshyConfig.resolveMediaURL(address)?.absoluteString, address, "la clé que les vues d'image relisent")
        let file = try XCTUnwrap(images.cachedFileURL(for: address), "les octets reçus sont déjà là")
        XCTAssertEqual(try Data(contentsOf: file), Self.picture)
    }

    func test_twoCardsOfTheSameLink_areReadOnce() async throws {
        let (store, meeshy, _, _) = makeSUT(answer: Self.served(picture: nil))
        let (gate, opening) = AsyncStream<Void>.makeStream()
        meeshy.gate = gate

        let site = Self.site

        async let bubble = store.resolvedMetadata(for: site, reading: .throughMeeshy)
        async let hub = store.resolvedMetadata(for: site, reading: .throughMeeshy)
        try await waitForCondition { !meeshy.asked.isEmpty }
        opening.finish()
        let titles = await [bubble?.title, hub?.title]

        XCTAssertEqual(titles, ["Un titre", "Un titre"])
        XCTAssertEqual(meeshy.asked, [site])
    }

    func test_silence_isAskedAgainMinutesLater_andNeverFallsBackToTheSite() async {
        let (store, meeshy, device, _) = makeSUT(answer: .silent)

        let first = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)
        _ = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)
        XCTAssertNil(first)
        XCTAssertEqual(meeshy.asked.count, 1)

        device.now += 3 * 60
        meeshy.answer = Self.served(picture: nil)
        let later = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)

        XCTAssertEqual(later?.title, "Un titre")
        XCTAssertEqual(meeshy.asked.count, 2)
        XCTAssertEqual(device.asked, [], "un silence peut être le choix du lecteur : l'appareil ne le contourne pas")
    }

    // MARK: - L'appareil lit

    func test_unknownContent_isReadHere_andMeeshyNeverLearnsTheAddress() async {
        let (store, meeshy, device, _) = makeSUT(answer: Self.served())
        device.page = Self.page(Self.site)

        let metadata = await store.resolvedMetadata(for: Self.site)

        XCTAssertEqual(metadata?.title, "Lu ici")
        XCTAssertEqual(device.asked, [Self.site])
        XCTAssertEqual(meeshy.asked, [])
    }

    func test_olderGatewayOrGuest_isAskedOnce_thenEveryPageIsReadHere() async {
        let (store, meeshy, device, _) = makeSUT(answer: .notOffered)
        device.page = Self.page(Self.site)

        let first = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)
        _ = await store.resolvedMetadata(for: Self.otherSite, reading: .throughMeeshy)

        XCTAssertEqual(first?.title, "Lu ici")
        XCTAssertEqual(meeshy.asked, [Self.site])
        XCTAssertEqual(device.asked, [Self.site, Self.otherSite])

        store.clearAll()
        _ = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)
        XCTAssertEqual(meeshy.asked.count, 2, "un autre compte repose la question")
    }

    func test_pageUnreadableHere_restsHalfAnHour() async {
        let (store, _, device, _) = makeSUT()

        _ = await store.resolvedMetadata(for: Self.site)
        device.now += 3 * 60
        _ = await store.resolvedMetadata(for: Self.site)
        XCTAssertEqual(device.asked.count, 1)

        device.now += 30 * 60
        _ = await store.resolvedMetadata(for: Self.site)
        XCTAssertEqual(device.asked.count, 2)
    }

    // MARK: - Ni l'un ni l'autre

    func test_previewsTurnedOff_nobodyReadsThePage() async {
        let (store, meeshy, device, _) = makeSUT(answer: Self.served())
        device.allowsReading = false

        let served = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)
        let read = await store.resolvedMetadata(for: Self.otherSite)

        XCTAssertNil(served)
        XCTAssertNil(read)
        XCTAssertEqual(meeshy.asked, [])
        XCTAssertEqual(device.asked, [])
    }

    // MARK: - Une image effacée du cache

    func test_imageErasedFromTheCache_isServedAgain() async throws {
        let (store, meeshy, _, images) = makeSUT(answer: Self.served())
        let first = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)
        let address = try XCTUnwrap(first?.imageURL)
        await images.remove(for: address)

        let healed = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)

        XCTAssertEqual(meeshy.asked.count, 2)
        XCTAssertEqual(healed?.imageURL, address)
        XCTAssertNotNil(images.cachedFileURL(for: address))
    }

    func test_imageErasedFromTheCacheWhileOffline_keepsTheWordsWithoutAnAddressToFetch() async throws {
        let (store, meeshy, _, images) = makeSUT(answer: Self.served())
        let first = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)
        let address = try XCTUnwrap(first?.imageURL)
        await images.remove(for: address)
        meeshy.answer = .failed

        let offline = await store.resolvedMetadata(for: Self.site, reading: .throughMeeshy)

        XCTAssertEqual(offline?.title, "Un titre")
        XCTAssertNil(offline?.imageURL)
    }
}
