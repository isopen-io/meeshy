import XCTest
import GRDB
@testable import MeeshySDK

/// #26050 — un message nomme le Bring qu'il porte, bulle de départ (`bringSent`) ou réponse (`bringReplyTo`), par tous
/// les transports, conversation chiffrée comprise, et après la file hors ligne.
final class BringLinkTests: XCTestCase {

    private static let bringId = "0123456789abcdef01234567"
    private static let links: [(BringLink, key: String, other: String)] = [
        (.sent(bringId), "bringSent", "bringReplyTo"),
        (.reply(to: bringId), "bringReplyTo", "bringSent"),
    ]

    override func setUp() async throws {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        await OfflineQueue.shared.configure(pool: pool)
        await OfflineQueue.shared.clearAll()
    }

    override func tearDown() async throws {
        await OfflineQueue.shared.clearAll()
    }

    private func outgoing(_ link: BringLink?) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: ConversationID("c1"), content: "J'arrive avec le pain", relation: .none,
            attachments: OutgoingAttachments(ids: nil, previews: nil), bringLink: link
        )
    }

    private var context: SendAttemptContext {
        SendAttemptContext(
            clientMessageId: MessageID("cid_1"), startedAt: Date(timeIntervalSince1970: 0),
            intent: .none, language: "fr", reusesExistingRow: false
        )
    }

    private func body(_ request: SendMessageRequest) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
    }

    private func requests(_ link: BringLink?) -> [SendMessageRequest] {
        [
            outgoing(link).wireRequest(
                content: "J'arrive avec le pain", isEncrypted: false, encryptionMode: nil, context: context, wireEffectFlags: nil
            ),
            outgoing(link).libsignalWireRequest(
                context: context, wireEffectFlags: nil, senderDeviceId: 1, envelopes: [], unapprovedOwnDevices: []
            ),
        ]
    }

    private func roundTrip(_ item: OfflineQueueItem) throws -> OfflineQueueItem {
        try JSONDecoder().decode(OfflineQueueItem.self, from: JSONEncoder().encode(item))
    }

    private func queued(_ cid: String) async throws -> OfflineQueueItem {
        let maybePool = await OfflineQueue.shared.outboxPoolForTesting
        let pool = try XCTUnwrap(maybePool)
        let rows = try await pool.read { try OutboxRecord.filter(Column("clientMessageId") == cid).fetchAll($0) }
        XCTAssertEqual(rows.count, 1)
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(OfflineQueueItem.self, from: try XCTUnwrap(rows.first).payload)
    }

    private func tempFile(ext: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("bring_\(UUID().uuidString).\(ext)")
        try Data(repeating: 0xAB, count: 16).write(to: url)
        return url
    }

    func test_restBody_plainOrEndToEnd_namesTheBringUnderItsOnlyKey() throws {
        for (link, key, other) in Self.links {
            for request in requests(link) {
                let sent = try body(request)
                XCTAssertEqual(sent[key] as? String, Self.bringId)
                XCTAssertFalse(sent.keys.contains(other))
                XCTAssertFalse(sent.keys.contains("phrase"))
            }
        }
    }

    func test_anOrdinaryMessage_hasNeitherKey() throws {
        for request in requests(nil) {
            XCTAssertTrue(try Set(body(request).keys).isDisjoint(with: ["bringSent", "bringReplyTo", "bringLink"]))
        }
    }

    func test_socketPayloads_nameTheBring_andOmitTheKeysOtherwise() {
        let socket = MessageSocketManager.shared
        for (link, key, other) in Self.links {
            let text = SocketMessageFields.message(conversationId: "c1", content: "ok", clientMessageId: "cid_1", bringLink: link)
            let media = socket.buildAttachmentPayload(
                conversationId: "c1", content: nil, attachmentIds: ["a1"], replyToId: nil, originalLanguage: nil,
                isEncrypted: false, clientMessageId: "cid_1", bringLink: link
            )
            for payload in [text, media] {
                XCTAssertEqual(payload[key] as? String, Self.bringId)
                XCTAssertNil(payload[other])
            }
        }
        let plain = SocketMessageFields.message(conversationId: "c1", content: "ok", clientMessageId: "cid_1")
        XCTAssertEqual(plain.keys.sorted(), ["clientMessageId", "content", "conversationId"])
    }

    func test_socketTextPayload_keepsEveryOtherField() {
        let payload = SocketMessageFields.message(
            conversationId: "c1", content: "ok", originalLanguage: "fr", replyToId: "m1", storyReplyToId: "s1",
            forwardedFromId: "f1", forwardedFromConversationId: "fc1", messageType: "text", isBlurred: true,
            expiresAt: Date(timeIntervalSince1970: 0), effectFlags: 4, isViewOnce: true, maxViewOnceCount: 2,
            clientMessageId: "cid_1", origin: "external"
        )
        XCTAssertEqual(payload.keys.sorted(), [
            "clientMessageId", "content", "conversationId", "effectFlags", "expiresAt", "forwardedFromConversationId",
            "forwardedFromId", "isBlurred", "isViewOnce", "maxViewOnceCount", "messageType", "origin", "originalLanguage",
            "replyToId", "storyReplyToId"
        ])
    }

    func test_aQueuedMessage_survivesTheDisk_withItsKey() throws {
        for (link, _, _) in Self.links {
            let message = outgoing(link)
            for item in [message.offlineQueueItem(clientMessageId: MessageID("cid_1"), intent: .none), message.retryQueueItem(context: context)] {
                let restored = try roundTrip(item)
                XCTAssertEqual(restored.bringLink, link)
                XCTAssertEqual(restored.clientMessageId, "cid_1")
            }
        }
    }

    func test_aRowWrittenBeforeTheFields_stillDecodes() throws {
        let legacy = """
        {"id":"x","clientMessageId":"cid_legacy","conversationId":"c1","content":"Salut","createdAt":"2026-05-30T00:00:00Z"}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let item = try decoder.decode(OfflineQueueItem.self, from: Data(legacy.utf8))
        XCTAssertNil(item.bringLink)
        XCTAssertEqual(item.content, "Salut")
    }

    func test_editingAQueuedMessage_keepsItsBring() async throws {
        var item = OfflineQueueItem(conversationId: "c1", content: "J'arive", clientMessageId: "cid_edit")
        item.bringLink = .reply(to: Self.bringId)
        try await OfflineQueue.shared.enqueue(item)

        try await OfflineQueue.shared.enqueueEdit(OfflineEditPayload(
            messageId: "cid_edit", clientMessageId: "cid_edit", content: "J'arrive", conversationId: "c1"
        ))

        let merged = try await queued("cid_edit")
        XCTAssertEqual(merged.content, "J'arrive")
        XCTAssertEqual(merged.bringLink, .reply(to: Self.bringId))
    }

    func test_photosAndVoicesQueuedOffline_keepTheirBring() async throws {
        let queue: any OfflineMessageQueueing = OfflineQueue.shared
        for (link, key, _) in Self.links {
            _ = try await queue.enqueueMedia(
                sourceMediaURLs: [try tempFile(ext: "jpeg")], kinds: [AttachmentKind.image.rawValue],
                conversationId: "c1", content: nil, clientMessageId: "cid_photo_\(key)", originalLanguage: nil,
                replyToId: nil, forwardedFromId: nil, forwardedFromConversationId: nil,
                copyAttachmentsFromClientMessageId: nil, sticker: nil, deletesSourceFiles: true, createdAt: nil,
                protection: .none, originalNames: nil, provenances: nil, bringLink: link
            )
            _ = try await OfflineQueue.shared.enqueueAudios(
                sourceAudioURLs: [try tempFile(ext: "m4a")], conversationId: "c1", content: nil,
                clientMessageId: "cid_voice_\(key)", bringLink: link
            )
            let photo = try await queued("cid_photo_\(key)")
            let voice = try await queued("cid_voice_\(key)")
            XCTAssertEqual(photo.bringLink, link)
            XCTAssertEqual(voice.bringLink, link)
        }
    }

    func test_aPhotoQueuedWithoutBring_hasNone() async throws {
        _ = try await OfflineQueue.shared.enqueueMedia(
            sourceMediaURLs: [try tempFile(ext: "jpeg")], kinds: [AttachmentKind.image.rawValue],
            conversationId: "c1", content: nil, clientMessageId: "cid_plain"
        )
        let plain = try await queued("cid_plain")
        XCTAssertNil(plain.bringLink)
    }
}
