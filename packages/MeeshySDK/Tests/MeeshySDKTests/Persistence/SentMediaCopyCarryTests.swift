import XCTest
import GRDB
@testable import MeeshySDK

/// Le média que j'ai envoyé reste sur mon iPhone : quand l'adresse de ma pièce
/// change (fichier local, clé de stockage, adresse signée), la copie que
/// j'avais la suit (#9839, #25229).
final class SentMediaCopyCarryTests: XCTestCase {

    private static let me = "user_me"
    private static let bytes = Data([0x4D, 0x45, 0x45, 0x53])

    private struct SUT {
        let actor: MessagePersistenceActor
        let queue: DatabaseQueue
    }

    private var scratch: URL!

    override func setUp() async throws {
        try await super.setUp()
        scratch = FileManager.default.temporaryDirectory.appendingPathComponent("carry-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: scratch)
        try await super.tearDown()
    }

    private func makeSUT() throws -> SUT {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return SUT(actor: MessagePersistenceActor(dbWriter: queue, currentUserId: Self.me), queue: queue)
    }

    private func localFile(_ ext: String) throws -> String {
        let url = scratch.appendingPathComponent("\(UUID().uuidString).\(ext)")
        try Self.bytes.write(to: url)
        return url.absoluteString
    }

    private static func storageKey(_ ext: String) -> String {
        "2026/10/68c07400/\(UUID().uuidString.lowercased()).\(ext)"
    }

    private static func signedPath(_ key: String, expiresAt: Int = 1_760_000_400) -> String {
        "/api/v1/attachments/signed/68f0c0c0c0c0c0c0c0c0c0c0.68f1c1c1c1c1c1c1c1c1c1c1.\(expiresAt).AAAAAAAAAAAAAAAAAAAAAA/"
            + key.replacingOccurrences(of: "/", with: "%2F")
    }

    private static func resolved(_ address: String) -> String {
        MeeshyConfig.resolveMediaURL(address)?.absoluteString ?? address
    }

    private func insertRow(
        _ sut: SUT, id: String, pieces: [MeeshyMessageAttachment], effectFlags: UInt32 = 0
    ) async throws {
        var record = MessageRecordFactory.make(localId: id, conversationId: "conv_\(id)", senderId: Self.me)
        record.attachmentsJson = try JSONEncoder().encode(pieces)
        record.effectFlags = effectFlags
        try await sut.actor.insertOptimistic(record)
    }

    private func acknowledge(_ sut: SUT, id: String, pieces: [MeeshyMessageAttachment]) async throws {
        try await sut.actor.updateServerAckedFields(
            localId: id, content: nil, attachmentsJson: try JSONEncoder().encode(pieces), reactionsJson: nil,
            pinnedAt: nil, pinnedBy: nil, isEdited: false, editedAt: nil, deletedAt: nil,
            deliveredCount: 0, readCount: 0, deliveredToAllAt: nil, readByAllAt: nil, updatedAt: Date()
        )
    }

    private func served(id: String, clientId: String, pieceId: String, mime: String, fileUrl: String,
                        extra: [String: Any] = [:]) throws -> APIMessage {
        var body: [String: Any] = [
            "id": id, "conversationId": "conv_\(clientId)", "senderId": Self.me, "clientMessageId": clientId,
            "content": "", "createdAt": "2026-10-20T10:00:00.000Z",
            "attachments": [["id": pieceId, "fileName": "f", "originalName": "f", "mimeType": mime,
                             "fileSize": 4, "fileUrl": fileUrl]]
        ]
        body.merge(extra) { _, new in new }
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: JSONSerialization.data(withJSONObject: body))
    }

    private func piece(_ id: String, mime: String, url: String, viewOnce: Bool = false, flags: UInt32? = nil) -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(id: id, fileName: "f", originalName: "f", mimeType: mime, fileSize: 4,
                                fileUrl: url, isViewOnce: viewOnce, effectFlags: flags, uploadedBy: Self.me)
    }

    private func copy(_ localFile: (String) -> URL?, _ address: String) -> Data? {
        localFile(Self.resolved(address)).flatMap { try? Data(contentsOf: $0) }
    }

    // MARK: - À l'accusé

    func test_updateServerAckedFields_localVideoToStorageKey_keepsTheCopy() async throws {
        let sut = try makeSUT()
        let key = Self.storageKey("mp4")
        try await insertRow(sut, id: "cid_a", pieces: [piece("p", mime: "video/mp4", url: try localFile("mp4"))])

        try await acknowledge(sut, id: "cid_a", pieces: [piece("srv", mime: "video/mp4", url: key)])

        XCTAssertEqual(copy(CacheCoordinator.videoLocalFileURL, key), Self.bytes)
    }

    func test_updateServerAckedFields_localAudioToSignedPath_keepsTheCopy() async throws {
        let sut = try makeSUT()
        let path = Self.signedPath(Self.storageKey("m4a"))
        try await insertRow(sut, id: "cid_b", pieces: [piece("p", mime: "audio/mp4", url: try localFile("m4a"))])

        try await acknowledge(sut, id: "cid_b", pieces: [piece("srv", mime: "audio/mp4", url: path)])

        XCTAssertEqual(copy(CacheCoordinator.audioLocalFileURL, path), Self.bytes)
    }

    // MARK: - Au rafraîchissement REST

    func test_upsertFromAPIMessages_localVideoToSignedPath_keepsTheCopy() async throws {
        let sut = try makeSUT()
        let path = Self.signedPath(Self.storageKey("mp4"))
        try await insertRow(sut, id: "cid_c", pieces: [piece("p", mime: "video/mp4", url: try localFile("mp4"))])

        try await sut.actor.upsertFromAPIMessages(
            [try served(id: "srv_c", clientId: "cid_c", pieceId: "srv", mime: "video/mp4", fileUrl: path)])

        XCTAssertEqual(copy(CacheCoordinator.videoLocalFileURL, path), Self.bytes)
    }

    /// Le scellement RENOMME le fichier : la clé servie n'est plus celle que le
    /// téléversement avait rendue et sous laquelle la copie est rangée.
    func test_upsertFromAPIMessages_renamedBySealing_copyFollowsTheNewKey() async throws {
        let sut = try makeSUT()
        let uploaded = Self.storageKey("jpg")
        let sealed = Self.signedPath(Self.storageKey("jpg"))
        let source = try XCTUnwrap(URL(string: try localFile("jpg")))
        await CacheCoordinator.shared.images.seed(copyingLocalFile: source, for: Self.resolved(uploaded))
        try await insertRow(sut, id: "cid_d", pieces: [piece("srv", mime: "image/jpeg", url: uploaded)])

        try await sut.actor.upsertFromAPIMessages(
            [try served(id: "srv_d", clientId: "cid_d", pieceId: "srv", mime: "image/jpeg", fileUrl: sealed)])

        XCTAssertEqual(copy(CacheCoordinator.imageLocalFileURL, sealed), Self.bytes)
    }

    func test_upsertFromAPIMessages_piecesReordered_eachCopyFollowsItsOwnPiece() async throws {
        let sut = try makeSUT()
        let (first, second) = (Self.storageKey("jpg"), Self.storageKey("mp4"))
        try await insertRow(sut, id: "cid_e", pieces: [
            piece("one", mime: "image/jpeg", url: try localFile("jpg")),
            piece("two", mime: "video/mp4", url: try localFile("mp4"))
        ])
        var api = try JSONSerialization.jsonObject(with: Data("[]".utf8)) as? [[String: Any]] ?? []
        api = [["id": "s2", "fileName": "f", "originalName": "f", "mimeType": "video/mp4", "fileUrl": second],
               ["id": "s1", "fileName": "f", "originalName": "f", "mimeType": "image/jpeg", "fileUrl": first]]

        try await sut.actor.upsertFromAPIMessages(
            [try served(id: "srv_e", clientId: "cid_e", pieceId: "-", mime: "-", fileUrl: "-", extra: ["attachments": api])])

        let movie = try XCTUnwrap(CacheCoordinator.videoLocalFileURL(for: Self.resolved(second)))
        XCTAssertEqual(movie.pathExtension, "mp4")
        XCTAssertNotNil(copy(CacheCoordinator.imageLocalFileURL, first))
    }

    // MARK: - Les documents (#25945)

    /// Le répertoire que l'app lit pour un document reçu : la même copie doit s'y trouver.
    private static let documents = DiskCacheStore(policy: CachePolicy(
        ttl: .months(6), staleTTL: nil, maxItemCount: nil,
        storageLocation: .disk(subdir: "Documents", maxBytes: 500_000_000)))

    func test_updateServerAckedFields_localDocumentToStorageKey_keepsTheCopy() async throws {
        let sut = try makeSUT()
        let key = Self.storageKey("pdf")
        try await insertRow(sut, id: "cid_doc", pieces: [piece("p", mime: "application/pdf", url: try localFile("pdf"))])

        try await acknowledge(sut, id: "cid_doc", pieces: [piece("srv", mime: "application/pdf", url: key)])

        XCTAssertEqual(copy(Self.documents.cachedFileURL, key), Self.bytes)
    }

    func test_seedMediaCache_document_isKeptOnTheDevice() async throws {
        let key = Self.storageKey("pdf")
        let result = try JSONDecoder().decode(TusUploadResult.self, from: Data("""
        {"id":"d","fileName":"a.pdf","mimeType":"application/pdf","fileSize":4,"fileUrl":"\(key)"}
        """.utf8))

        await TusUploadManager.seedMediaCache(localFile: try XCTUnwrap(URL(string: try localFile("pdf"))), result: result)

        XCTAssertEqual(copy(Self.documents.cachedFileURL, key), Self.bytes)
    }

    // MARK: - L'affiche d'une vidéo (#25459)

    func test_updateServerAckedFields_localPoster_followsTheVideo() async throws {
        let sut = try makeSUT()
        let key = Self.storageKey("mp4")
        var local = piece("p", mime: "video/mp4", url: try localFile("mp4"))
        local.thumbnailUrl = try localFile("jpg")
        try await insertRow(sut, id: "cid_poster", pieces: [local])

        try await acknowledge(sut, id: "cid_poster", pieces: [piece("srv", mime: "video/mp4", url: key)])

        let poster = CacheCoordinator.thumbnailLocalFileURL(for: "thumb:" + Self.resolved(key))
        XCTAssertEqual(poster.flatMap { try? Data(contentsOf: $0) }, Self.bytes)
    }

    func test_upsertFromAPIMessages_renamedBySealing_posterFollowsTheNewKey() async throws {
        let sut = try makeSUT()
        let (uploaded, sealed) = (Self.storageKey("mp4"), Self.signedPath(Self.storageKey("mp4")))
        await CacheCoordinator.shared.thumbnails.store(Self.bytes, for: "thumb:" + Self.resolved(uploaded))
        try await insertRow(sut, id: "cid_sealed_poster", pieces: [piece("srv", mime: "video/mp4", url: uploaded)])

        try await sut.actor.upsertFromAPIMessages(
            [try served(id: "srv_p", clientId: "cid_sealed_poster", pieceId: "srv", mime: "video/mp4", fileUrl: sealed)])

        let poster = CacheCoordinator.thumbnailLocalFileURL(for: "thumb:" + Self.resolved(sealed))
        XCTAssertEqual(poster.flatMap { try? Data(contentsOf: $0) }, Self.bytes)
    }

    // MARK: - Une pièce qui disparaît ne laisse pas de copie

    func test_updateServerAckedFields_viewOncePiece_isNotKept() async throws {
        let sut = try makeSUT()
        let path = Self.signedPath(Self.storageKey("mp4"))
        try await insertRow(sut, id: "cid_f", pieces: [piece("p", mime: "video/mp4", url: try localFile("mp4"), viewOnce: true)])

        try await acknowledge(sut, id: "cid_f", pieces: [piece("srv", mime: "video/mp4", url: path, viewOnce: true)])

        XCTAssertNil(copy(CacheCoordinator.videoLocalFileURL, path))
    }

    func test_upsertFromAPIMessages_ephemeralMessage_isNotKept() async throws {
        let sut = try makeSUT()
        let path = Self.signedPath(Self.storageKey("mp4"))
        try await insertRow(sut, id: "cid_g", pieces: [piece("p", mime: "video/mp4", url: try localFile("mp4"))],
                            effectFlags: MessageEffectFlags.ephemeral.rawValue)

        try await sut.actor.upsertFromAPIMessages(
            [try served(id: "srv_g", clientId: "cid_g", pieceId: "srv", mime: "video/mp4", fileUrl: path)])

        XCTAssertNil(copy(CacheCoordinator.videoLocalFileURL, path))
    }

    func test_upsertFromAPIMessages_messageOfSomeoneElse_carriesNothing() async throws {
        let sut = try makeSUT()
        let path = Self.signedPath(Self.storageKey("mp4"))
        var record = MessageRecordFactory.make(localId: "srv_h", conversationId: "conv_cid_h", senderId: "user_other", state: .sent)
        record.serverId = "srv_h"
        record.attachmentsJson = try JSONEncoder().encode([piece("srv", mime: "video/mp4", url: try localFile("mp4"))])
        try await sut.actor.insertOptimistic(record)

        try await sut.actor.upsertFromAPIMessages(
            [try served(id: "srv_h", clientId: "", pieceId: "srv", mime: "video/mp4", fileUrl: path)])

        XCTAssertNil(copy(CacheCoordinator.videoLocalFileURL, path))
    }
}
