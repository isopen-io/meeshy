import GRDB
import XCTest
@testable import MeeshySDK

private final class TusAbsenceStub: URLProtocol {
    struct Exchange { let status: Int; let headers: [String: String]; let body: Data }
    nonisolated(unsafe) static var exchanges: [Exchange] = []
    nonisolated(unsafe) static var methods: [String] = []
    nonisolated(unsafe) static var offsets: [String] = []

    override nonisolated class func canInit(with request: URLRequest) -> Bool { true }
    override nonisolated class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override nonisolated func startLoading() {
        Self.methods.append(request.httpMethod ?? "")
        if let offset = request.value(forHTTPHeaderField: "Upload-Offset") { Self.offsets.append(offset) }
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
        TusAbsenceStub.offsets = []
    }

    func test_opening_answeredByTheProxy_saysTheServerIsUnreachable() async throws {
        for (status, body) in [(404, "404 page not found\n"), (503, "no available server\n")] {
            let error = try await failure(after: [.init(status: status, headers: [:], body: Data(body.utf8))])

            guard case MeeshyError.network(.serverUnreachable)? = error else { XCTFail("reçu \(String(describing: error))"); continue }
        }
    }

    func test_sendingAPart_answeredByTheProxy_saysTheServerIsUnreachable_andResumesAtTheSamePlace() async throws {
        for (status, body) in [(404, "404 page not found\n"), (503, "no available server\n")] {
            let store = try Self.makeCheckpointStore()
            let absent = TusAbsenceStub.Exchange(status: status, headers: [:], body: Data(body.utf8))
            let file = try Self.makeFile()
            defer { try? FileManager.default.removeItem(at: file) }

            let first = await failure(of: file, store: store, after: [Self.opened, absent])
            guard case MeeshyError.network(.serverUnreachable)? = first else { XCTFail("reçu \(String(describing: first))"); continue }
            TusAbsenceStub.methods = []
            _ = await failure(of: file, store: store, after: [absent])

            XCTAssertEqual(TusAbsenceStub.methods, ["PATCH"], "la session ouverte sert encore : aucune seconde ouverture")
        }
    }

    func test_sendingAPart_toASessionTheUploadServerForgot_opensAnother() async throws {
        let store = try Self.makeCheckpointStore()
        let forgotten = TusAbsenceStub.Exchange(
            status: 404, headers: ["Tus-Resumable": "1.0.0"], body: Data("The file for this url was not found\n".utf8))
        let file = try Self.makeFile()
        defer { try? FileManager.default.removeItem(at: file) }

        let first = await failure(of: file, store: store, after: [Self.opened, forgotten])
        XCTAssertTrue(first is TusResumeRetriableError, "reçu \(String(describing: first))")
        TusAbsenceStub.methods = []
        _ = await failure(of: file, store: store, after: [Self.opened, forgotten])

        XCTAssertEqual(TusAbsenceStub.methods, ["POST", "PATCH"])
    }

    // MARK: - Une coupure en cours d'envoi (#26630)

    func test_aPartCutByTheProxy_resumesAtTheLastByteReceived_withoutFailing() async throws {
        let file = try Self.makeFile()
        defer { try? FileManager.default.removeItem(at: file) }

        let error = await failure(of: file, store: try Self.makeCheckpointStore(), after: [
            Self.opened, Self.cut, Self.held(20), Self.cut, Self.held(50), Self.finished,
        ])

        XCTAssertNil(error)
        XCTAssertEqual(TusAbsenceStub.methods, ["POST", "PATCH", "HEAD", "PATCH", "HEAD", "PATCH"])
        XCTAssertEqual(TusAbsenceStub.offsets, ["0", "20", "50"])
    }

    func test_aPartCutBeforeAnyByte_countsAsAFailure_andKeepsItsPlace() async throws {
        let store = try Self.makeCheckpointStore()
        let file = try Self.makeFile()
        defer { try? FileManager.default.removeItem(at: file) }

        let error = await failure(of: file, store: store, after: [Self.opened, Self.cut, Self.held(20), Self.cut, Self.held(20)])
        XCTAssertEqual((error as? URLError)?.code, .badServerResponse)
        TusAbsenceStub.offsets = []
        _ = await failure(of: file, store: store, after: [Self.finished])

        XCTAssertEqual(TusAbsenceStub.offsets, ["20"])
    }

    func test_opening_refusedByTheGateway_isNotAnAbsence() async throws {
        let signed = Data(#"{"message":"Route POST:/api/v1/uploads not found","error":"Not Found","statusCode":404}"#.utf8)
        let error = try await failure(after: [.init(status: 404, headers: [:], body: signed)])

        XCTAssertTrue(error is URLError, "reçu \(String(describing: error))")
    }

    // MARK: - Fabrique

    private static let opened = TusAbsenceStub.Exchange(
        status: 201, headers: ["Location": "https://stub.meeshy.test/api/v1/uploads/a"], body: Data())
    private static let cut = TusAbsenceStub.Exchange(status: 502, headers: [:], body: Data("Bad Gateway".utf8))
    private static let finished = TusAbsenceStub.Exchange(status: 200, headers: ["Tus-Resumable": "1.0.0"], body: Data("""
        {"success":true,"data":{"attachment":{"id":"att","fileName":"a.m4a","mimeType":"audio/mp4",\
        "fileSize":64,"fileUrl":"https://stub.meeshy.test/a.m4a"}}}
        """.utf8))

    private static func held(_ offset: Int) -> TusAbsenceStub.Exchange {
        .init(status: 200, headers: ["Tus-Resumable": "1.0.0", "Upload-Offset": "\(offset)"], body: Data())
    }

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
