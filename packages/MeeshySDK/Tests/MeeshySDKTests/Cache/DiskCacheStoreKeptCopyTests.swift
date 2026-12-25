import XCTest
@testable import MeeshySDK

/// Le réseau de ces témoins : une réponse par URL, comptée.
private final class KeptCopyStubURLProtocol: URLProtocol {
    struct Reply {
        var status: Int = 200
        var cacheControl: String?
        var body: Data
    }

    nonisolated(unsafe) private static let lock = NSLock()
    nonisolated(unsafe) private static var replies: [String: Reply] = [:]
    nonisolated(unsafe) private static var hitCounts: [String: Int] = [:]

    static func reset() {
        lock.withLock {
            replies = [:]
            hitCounts = [:]
        }
    }

    static func set(_ reply: Reply, for url: String) {
        lock.withLock { replies[url] = reply }
    }

    static func hits(_ url: String) -> Int {
        lock.withLock { hitCounts[url, default: 0] }
    }

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override nonisolated func startLoading() {
        let url = request.url?.absoluteString ?? ""
        let reply = Self.lock.withLock { () -> Reply in
            Self.hitCounts[url, default: 0] += 1
            return Self.replies[url] ?? Reply(status: 500, body: Data())
        }
        let headers = reply.cacheControl.map { ["Cache-Control": $0] } ?? [:]
        let response = HTTPURLResponse(url: request.url!, statusCode: reply.status, httpVersion: nil, headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: reply.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override nonisolated func stopLoading() {}
}

/// #26356 — le fichier déposé pour être le fond d'une conversation est servi en
/// `private, no-cache` : chaque lecture rejoue le droit de le voir. L'app en
/// garde une copie qu'elle DEMANDE, pour peindre hors ligne et lire une vidéo
/// depuis un fichier. Une vue unique (`no-store`) ne se garde jamais.
final class DiskCacheStoreKeptCopyTests: XCTestCase {

    private var tempDir: URL!
    private let photo = "https://media.kept.meeshy.test/api/v1/attachments/file/fond.jpg"
    private let bytes = Data("octets".utf8)

    override func setUp() {
        super.setUp()
        KeptCopyStubURLProtocol.reset()
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("DiskCacheStoreKeptCopyTests-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDown() {
        KeptCopyStubURLProtocol.reset()
        try? FileManager.default.removeItem(at: tempDir)
        super.tearDown()
    }

    private func makeStore(_ transfer: DiskCacheStore.NetworkTransfer = .inMemory) -> DiskCacheStore {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [KeptCopyStubURLProtocol.self]
        configuration.urlCache = nil
        return DiskCacheStore(
            policy: transfer == .inMemory ? .mediaImages : .mediaVideo,
            baseDirectory: tempDir.appendingPathComponent("store", isDirectory: true),
            urlSession: URLSession(configuration: configuration),
            networkTransfer: transfer,
            fileDownloader: MediaFileDownloader(
                configuration: configuration,
                stagingDirectory: tempDir.appendingPathComponent("staging", isDirectory: true),
                cadenceInterval: 0
            )
        )
    }

    private func reply(_ url: String, status: Int = 200, _ cacheControl: String?) {
        KeptCopyStubURLProtocol.set(.init(status: status, cacheControl: cacheControl, body: bytes), for: url)
    }

    private func signed(until deadline: Int) -> String {
        "https://media.kept.meeshy.test/api/v1/attachments/signed/piece.lecteur.\(deadline).mac/2026%2F12%2Ffond.jpg"
    }

    // MARK: - La copie demandée

    func test_aCopyAskedFor_isWrittenOnce_thenServedWithoutNetwork() async throws {
        reply(photo, "private, no-cache")
        let store = makeStore()
        await store.keepCopy(of: photo)

        _ = try await store.data(for: photo)
        let second = try await store.data(for: photo)

        XCTAssertEqual(second, bytes)
        XCTAssertEqual(KeptCopyStubURLProtocol.hits(photo), 1)
        XCTAssertNotNil(store.cachedFileURL(for: photo))
        let refused = await store.refusesStorage(of: photo)
        XCTAssertFalse(refused)
    }

    /// Une vidéo de fond se lit depuis un fichier : sans copie, elle ne se lirait jamais.
    func test_aVideoAskedFor_isReadableFromItsFile() async throws {
        let video = "https://media.kept.meeshy.test/api/v1/attachments/file/fond.mp4"
        reply(video, "private, no-cache")
        let store = makeStore(.streamedToFile)
        await store.keepCopy(of: video)

        _ = try await store.data(for: video)

        let file = try XCTUnwrap(store.cachedFileURL(for: video))
        XCTAssertEqual(try Data(contentsOf: file), bytes)
    }

    /// L'adresse signée change à chaque pas d'heure : c'est le même fichier, donc la même copie.
    func test_theCopy_survivesANewSignature() async throws {
        let first = signed(until: 1_790_000_000)
        let next = signed(until: 1_790_003_600)
        reply(first, "private, no-cache")
        let store = makeStore()
        await store.keepCopy(of: next)

        _ = try await store.data(for: first)

        XCTAssertNotNil(store.cachedFileURL(for: next))
    }

    /// Une couche qui n'avait rien demandé a pu charger le fichier avant : sa copie se garde quand même ensuite.
    func test_askingAfterARefusal_keepsTheNextDownload() async throws {
        reply(photo, "private, no-cache")
        let store = makeStore()
        _ = try await store.data(for: photo)

        await store.keepCopy(of: photo)
        let stillRefused = await store.refusesStorage(of: photo)
        XCTAssertFalse(stillRefused)
        _ = try await store.data(for: photo)

        XCTAssertNotNil(store.cachedFileURL(for: photo))
        XCTAssertEqual(KeptCopyStubURLProtocol.hits(photo), 2)
    }

    // MARK: - Ce que la demande n'ouvre pas

    func test_aMediaNobodyAskedToKeep_isStillRevalidated() async throws {
        reply(photo, "private, no-cache")
        let store = makeStore()

        _ = try await store.data(for: photo)

        XCTAssertNil(store.cachedFileURL(for: photo))
        let refused = await store.refusesStorage(of: photo)
        XCTAssertTrue(refused, "la redemander pour un fichier la téléchargerait pour rien")
    }

    func test_aViewOnce_isNeverKept_evenWhenAsked() async throws {
        reply(photo, "private, no-store")
        let store = makeStore()
        await store.keepCopy(of: photo)

        _ = try await store.data(for: photo)

        XCTAssertNil(store.cachedFileURL(for: photo))
    }

    /// Le compte qui part emporte ses demandes : le suivant ne garde rien en son nom.
    func test_erasingEverything_forgetsWhatWasAsked() async throws {
        reply(photo, "private, no-cache")
        let store = makeStore()
        await store.keepCopy(of: photo)
        await store.invalidateAll()

        _ = try await store.data(for: photo)

        XCTAssertNil(store.cachedFileURL(for: photo))
    }
}
