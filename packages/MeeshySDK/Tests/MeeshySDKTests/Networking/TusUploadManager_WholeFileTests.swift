import GRDB
import XCTest
@testable import MeeshySDK

private final class TusWholeFileStub: URLProtocol {
    enum Reply {
        case respond(status: Int, headers: [String: String], body: Data)
        case cut
    }

    struct Sent {
        let method: String
        let headers: [String: String]
        let body: Data
    }

    nonisolated(unsafe) static var replies: [Reply] = []
    nonisolated(unsafe) static var sent: [Sent] = []

    static func reset() { replies = []; sent = [] }

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override nonisolated func startLoading() {
        Self.sent.append(Sent(method: request.httpMethod ?? "", headers: request.allHTTPHeaderFields ?? [:],
                              body: request.httpBody ?? Self.bytes(of: request.httpBodyStream)))
        let next = Self.replies.isEmpty ? Reply.respond(status: 500, headers: [:], body: Data()) : Self.replies.removeFirst()
        switch next {
        case .cut:
            client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
        case .respond(let status, let headers, let body):
            let response = HTTPURLResponse(url: request.url ?? URL(string: "https://stub.meeshy.test")!,
                                           statusCode: status, httpVersion: nil, headerFields: headers)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override nonisolated func stopLoading() {}

    /// `URLProtocol` remet le corps en flux.
    private nonisolated static func bytes(of stream: InputStream?) -> Data {
        guard let stream else { return Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 65_536)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: buffer.count)
            guard read > 0 else { break }
            data.append(contentsOf: buffer.prefix(read))
        }
        return data
    }
}

/// **Un petit fichier part en UNE requête** (#26656) : ses octets voyagent avec l'ouverture de sa session
/// (`creation-with-upload`, tus 1.0) au lieu d'attendre l'adresse qu'elle rend. Tout le reste garde la reprise.
final class TusUploadManager_WholeFileTests: XCTestCase {

    private static let session = "https://stub.meeshy.test/api/v1/uploads/s1"
    private var created: [URL] = []

    override func setUp() {
        super.setUp()
        TusWholeFileStub.reset()
    }

    override func tearDown() {
        TusWholeFileStub.reset()
        created.forEach { try? FileManager.default.removeItem(at: $0) }
        created = []
        super.tearDown()
    }

    private func makeSUT() throws -> (manager: TusUploadManager, checkpoints: TusUploadCheckpointStore) {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [TusWholeFileStub.self]
        let queue = try DatabaseQueue()
        var migrator = DatabaseMigrator()
        migrator.registerMigration("v6_tus_upload_checkpoint") { db in
            try db.create(table: "tus_upload_checkpoint") { t in
                t.column("checkpointKey", .text).primaryKey()
                t.column("uploadURL", .text).notNull()
                t.column("byteOffset", .integer).notNull()
                t.column("fileSize", .integer).notNull()
                t.column("fileName", .text).notNull()
                t.column("mimeType", .text).notNull()
                t.column("uploadContext", .text)
                t.column("thumbHash", .text)
                t.column("createdAt", .datetime).notNull()
                t.column("updatedAt", .datetime).notNull()
            }
        }
        try migrator.migrate(queue)
        let checkpoints = TusUploadCheckpointStore(pool: queue)
        let manager = TusUploadManager(
            baseURL: URL(string: "https://stub.meeshy.test")!,
            urlSession: URLSession(configuration: config),
            checkpointStore: checkpoints,
            refreshAuthSession: { $0 }
        )
        return (manager, checkpoints)
    }

    /// Des octets propres à chaque témoin : la tentative manquée de l'un ne se souvient jamais pour l'autre.
    private func writeFile(bytes count: Int) throws -> (url: URL, bytes: Data) {
        let seed = Data(UUID().uuidString.utf8)
        let bytes = seed + Data(repeating: 7, count: count - seed.count)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("tus-whole-\(UUID().uuidString).bin")
        try bytes.write(to: url)
        created.append(url)
        return (url, bytes)
    }

    private func upload(_ url: URL, with manager: TusUploadManager) async throws -> TusUploadResult {
        try await manager.performTusUpload(fileURL: url, mimeType: "application/octet-stream", credential: .bearer("t"))
    }

    private static let finish = TusWholeFileStub.Reply.respond(status: 200, headers: [:], body: Data("""
    {"success":true,"data":{"attachment":{"id":"att-1","fileName":"a.bin","mimeType":"application/octet-stream",\
    "fileSize":128,"fileUrl":"2026/12/a.bin"}}}
    """.utf8))

    private static func opened(_ headers: [String: String] = [:]) -> TusWholeFileStub.Reply {
        .respond(status: 201, headers: headers.merging(["Location": session]) { given, _ in given }, body: Data())
    }

    private var methods: [String] { TusWholeFileStub.sent.map(\.method) }

    // MARK: - Une requête

    func test_smallFile_travelsWithTheOpeningOfItsSession() async throws {
        let (manager, checkpoints) = try makeSUT()
        let file = try writeFile(bytes: 128)
        TusWholeFileStub.replies = [Self.finish]

        let result = try await upload(file.url, with: manager)

        XCTAssertEqual(result.id, "att-1")
        XCTAssertEqual(methods, ["POST"])
        let request = try XCTUnwrap(TusWholeFileStub.sent.first)
        XCTAssertEqual(request.body, file.bytes)
        XCTAssertEqual(request.headers["Content-Type"], "application/offset+octet-stream")
        XCTAssertEqual(request.headers["Upload-Length"], "128")
        XCTAssertNotNil(request.headers["Upload-Metadata"])
        let left = await checkpoints.allCheckpoints()
        XCTAssertTrue(left.isEmpty, "rien à reprendre : l'envoi est fini")
    }

    func test_smallFileRefusedAtTheEnd_keepsItsTypedRefusal() async throws {
        let (manager, _) = try makeSUT()
        let file = try writeFile(bytes: 128)
        TusWholeFileStub.replies = [.respond(status: 415, headers: [:], body: Data("Image format not supported by the server\n".utf8))]

        do {
            _ = try await upload(file.url, with: manager)
            XCTFail("un format illisible ne réussit pas")
        } catch {
            XCTAssertTrue(error is UnsupportedImageFormatRefusal, "\(error)")
        }
        XCTAssertEqual(methods, ["POST"])
    }

    // MARK: - La reprise reste

    func test_largeFile_opensItsSessionBeforeSendingItsBytes() async throws {
        let (manager, _) = try makeSUT()
        let file = try writeFile(bytes: Int(TusUploadManager.wholeFileLimit) + 1)
        TusWholeFileStub.replies = [Self.opened(), Self.finish]

        _ = try await upload(file.url, with: manager)

        XCTAssertEqual(methods, ["POST", "PATCH"])
        XCTAssertEqual(TusWholeFileStub.sent.map(\.body.count), [0, file.bytes.count])
    }

    func test_serverThatIgnoredTheBytes_receivesThemNext() async throws {
        let (manager, _) = try makeSUT()
        let file = try writeFile(bytes: 128)
        TusWholeFileStub.replies = [Self.opened(), Self.finish]

        let result = try await upload(file.url, with: manager)

        XCTAssertEqual(result.id, "att-1")
        XCTAssertEqual(methods, ["POST", "PATCH"])
        XCTAssertEqual(TusWholeFileStub.sent.last?.headers["Upload-Offset"], "0")
        XCTAssertEqual(TusWholeFileStub.sent.last?.body, file.bytes)
    }

    func test_serverThatKeptAPart_receivesOnlyTheRest() async throws {
        let (manager, _) = try makeSUT()
        let file = try writeFile(bytes: 128)
        TusWholeFileStub.replies = [Self.opened(["Upload-Offset": "100"]), Self.finish]

        _ = try await upload(file.url, with: manager)

        XCTAssertEqual(TusWholeFileStub.sent.last?.headers["Upload-Offset"], "100")
        XCTAssertEqual(TusWholeFileStub.sent.last?.body, file.bytes.suffix(28))
    }

    func test_senselessOffset_countsAsNothingReceived() async throws {
        let (manager, _) = try makeSUT()
        let file = try writeFile(bytes: 128)
        TusWholeFileStub.replies = [Self.opened(["Upload-Offset": "-5"]), Self.finish]

        _ = try await upload(file.url, with: manager)

        XCTAssertEqual(TusWholeFileStub.sent.last?.body, file.bytes)
    }

    func test_smallFileCutOnTheWay_isRetriedInAResumableSession() async throws {
        let (manager, _) = try makeSUT()
        let file = try writeFile(bytes: 128)
        TusWholeFileStub.replies = [.cut]
        do {
            _ = try await upload(file.url, with: manager)
            XCTFail("la coupure remonte à l'appelant, qui rejoue")
        } catch {}
        TusWholeFileStub.sent = []
        TusWholeFileStub.replies = [Self.opened(), Self.finish]

        _ = try await upload(file.url, with: manager)

        XCTAssertEqual(methods, ["POST", "PATCH"])
        XCTAssertEqual(TusWholeFileStub.sent.map(\.body.count), [0, 128], "un réseau fragile ne reperd pas tout le fichier")
    }
}
