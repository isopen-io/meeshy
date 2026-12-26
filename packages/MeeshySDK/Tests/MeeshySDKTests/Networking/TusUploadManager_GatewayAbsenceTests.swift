import GRDB
import XCTest
@testable import MeeshySDK

private final class TusAbsenceStub: URLProtocol {
    struct Exchange { let status: Int; let headers: [String: String]; let body: Data }
    nonisolated(unsafe) static var exchanges: [Exchange] = []
    nonisolated(unsafe) static var methods: [String] = []

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override nonisolated func startLoading() {
        Self.methods.append(request.httpMethod ?? "")
        let next = Self.exchanges.isEmpty ? Exchange(status: 500, headers: [:], body: Data()) : Self.exchanges.removeFirst()
        let response = HTTPURLResponse(url: request.url ?? URL(string: "https://stub.meeshy.test")!,
                                       statusCode: next.status, httpVersion: nil, headerFields: next.headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: next.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override nonisolated func stopLoading() {}
}

/// #26629 — un média qui part pendant un redémarrage de la passerelle rencontre
/// d'abord le téléversement : lui aussi dit « serveur injoignable », sans quoi le
/// message compte ses essais et finit abandonné avec son fichier.
final class TusUploadManager_GatewayAbsenceTests: XCTestCase {

    override func setUp() {
        super.setUp()
        TusAbsenceStub.exchanges = []
        TusAbsenceStub.methods = []
    }

    func test_opening_answeredByTheProxy_saysTheServerIsUnreachable() async throws {
        for (status, body) in [(404, "404 page not found\n"), (503, "no available server\n")] {
            let error = try await failure(after: [.init(status: status, headers: [:], body: Data(body.utf8))])

            guard case MeeshyError.network(.serverUnreachable)? = error else { XCTFail("reçu \(String(describing: error))"); continue }
        }
    }

    func test_sendingAPart_answeredByTheProxy_saysTheServerIsUnreachable_andResumesAtTheSamePlace() async throws {
        let store = try Self.makeCheckpointStore()
        let opened = TusAbsenceStub.Exchange(status: 201, headers: ["Location": "https://stub.meeshy.test/api/v1/uploads/a"], body: Data())
        let absent = TusAbsenceStub.Exchange(status: 503, headers: [:], body: Data("no available server\n".utf8))
        let file = try Self.makeFile()
        defer { try? FileManager.default.removeItem(at: file) }

        let first = await failure(of: file, store: store, after: [opened, absent])
        guard case MeeshyError.network(.serverUnreachable)? = first else { return XCTFail("reçu \(String(describing: first))") }
        TusAbsenceStub.methods = []
        _ = await failure(of: file, store: store, after: [absent])

        XCTAssertEqual(TusAbsenceStub.methods, ["PATCH"], "la session ouverte sert encore : aucune seconde ouverture")
    }

    func test_opening_refusedByTheGateway_isNotAnAbsence() async throws {
        let signed = Data(#"{"message":"Route POST:/api/v1/uploads not found","error":"Not Found","statusCode":404}"#.utf8)
        let error = try await failure(after: [.init(status: 404, headers: [:], body: signed)])

        XCTAssertTrue(error is URLError, "reçu \(String(describing: error))")
    }

    // MARK: - Fabrique

    private func failure(after exchanges: [TusAbsenceStub.Exchange]) async throws -> (any Error)? {
        let file = try Self.makeFile()
        defer { try? FileManager.default.removeItem(at: file) }
        return await failure(of: file, store: try Self.makeCheckpointStore(), after: exchanges)
    }

    private func failure(
        of file: URL, store: TusUploadCheckpointStore, after exchanges: [TusAbsenceStub.Exchange]
    ) async -> (any Error)? {
        TusAbsenceStub.exchanges = exchanges
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [TusAbsenceStub.self]
        let manager = TusUploadManager(baseURL: URL(string: "https://stub.meeshy.test")!,
                                       urlSession: URLSession(configuration: config), checkpointStore: store)
        do {
            _ = try await manager.performTusUpload(fileURL: file, mimeType: "audio/mp4", credential: .bearer("token"))
            return nil
        } catch {
            return error
        }
    }

    private static func makeFile() throws -> URL {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("tus-absence-\(UUID().uuidString).m4a")
        try Data(repeating: 7, count: 64).write(to: file)
        return file
    }

    private static func makeCheckpointStore() throws -> TusUploadCheckpointStore {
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
        return TusUploadCheckpointStore(pool: queue)
    }
}
