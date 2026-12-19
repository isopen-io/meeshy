import XCTest
import GRDB
@testable import MeeshySDK

/// #21938 — la date d'une pièce jointe est celle que l'API sert, à défaut celle
/// de son message, jamais l'instant de la projection. La bulle audio en dérive
/// la fenêtre d'attente de sa transcription (`AudioTranscriptionPending`,
/// 90 s) : datée de « maintenant », une pièce vieille d'une heure gardait un
/// squelette gris pour toute la vie de la bulle.
final class AttachmentCreatedAtProjectionTests: XCTestCase {

    private static let messageStamp = "2026-10-02T20:00:00.000Z"
    private static let attachmentStamp = "2026-10-02T19:59:58.000Z"

    private func makeAPI(attachment: [String: Any]) throws -> APIMessage {
        let json: [String: Any] = [
            "id": "srv1",
            "conversationId": "conv1",
            "senderId": "participant_1",
            "content": "",
            "createdAt": Self.messageStamp,
            "updatedAt": Self.messageStamp,
            "attachments": [attachment],
        ]
        let data = try JSONSerialization.data(withJSONObject: json)
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: data)
    }

    private func audio(createdAt: String?) -> [String: Any] {
        var attachment: [String: Any] = [
            "id": "att1",
            "mimeType": "audio/mp4",
            "fileUrl": "https://example.test/a.m4a",
            "imageVariants": [String: Any](),
        ]
        if let createdAt { attachment["createdAt"] = createdAt }
        return attachment
    }

    private func date(_ stamp: String) throws -> Date {
        let data = try JSONSerialization.data(withJSONObject: ["d": stamp])
        return try MeeshyCoders.decoder(.api).decode([String: Date].self, from: data)["d"].unwrap()
    }

    // MARK: - Projection réseau (`APIMessage.toMessage`)

    func test_toMessage_keepsTheServedAttachmentDate() throws {
        let api = try makeAPI(attachment: audio(createdAt: Self.attachmentStamp))
        let attachment = try XCTUnwrap(api.toMessage(currentUserId: "me").attachments.first)
        XCTAssertEqual(attachment.createdAt, try date(Self.attachmentStamp))
    }

    func test_toMessage_withoutAnAttachmentDate_takesTheMessageDate_neverNow() throws {
        let api = try makeAPI(attachment: audio(createdAt: nil))
        let attachment = try XCTUnwrap(api.toMessage(currentUserId: "me").attachments.first)
        XCTAssertEqual(attachment.createdAt, try date(Self.messageStamp))
    }

    // MARK: - Projection du cache (`APIMessageUpsert`) et relecture à froid

    func test_upsertProjection_keepsTheServedAttachmentDate() throws {
        let api = try makeAPI(attachment: audio(createdAt: Self.attachmentStamp))
        let apiAttachment = try XCTUnwrap(api.attachments?.first)
        let projected = APIMessageUpsert.attachment(from: apiAttachment, api: api, thumbColor: "#000000")
        XCTAssertEqual(projected.createdAt, try date(Self.attachmentStamp))
    }

    func test_upsertProjection_withoutAnAttachmentDate_takesTheMessageDate() throws {
        let api = try makeAPI(attachment: audio(createdAt: nil))
        let apiAttachment = try XCTUnwrap(api.attachments?.first)
        let projected = APIMessageUpsert.attachment(from: apiAttachment, api: api, thumbColor: "#000000")
        XCTAssertEqual(projected.createdAt, try date(Self.messageStamp))
    }

    func test_coldStart_readsBackTheServedAttachmentDateFromTheCache() throws {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        let api = try makeAPI(attachment: audio(createdAt: Self.attachmentStamp))
        let context = APIMessageUpsert.Context(currentUserId: "me", preferredLanguages: [])
        _ = try queue.write { try APIMessageUpsert.upsertBatch([api], context: context, in: $0) }

        let record = try XCTUnwrap(try queue.read { try MessageRecord.fetchOne($0) })
        let attachment = try XCTUnwrap(record.toMessage(currentUserId: "me").attachments.first)
        XCTAssertEqual(attachment.createdAt, try date(Self.attachmentStamp))
    }
}

private extension Optional {
    func unwrap() throws -> Wrapped {
        try XCTUnwrap(self)
    }
}
