import XCTest
import GRDB
import MeeshySDK
@testable import Meeshy

/// **Les fichiers déjà passés par Meeshy, lus du cache** (#22447, écran P3 du panneau d'ajout).
///
/// L'onglet Fichiers montre en tête les documents et les sons envoyés ou reçus, les plus récents d'abord, lus de la
/// base locale (cache d'abord, jamais le réseau). Il ne propose JAMAIS ce qu'un message protège — supprimé, éphémère,
/// vue unique, flouté, chiffré de bout en bout — ni une image, une vidéo, une carte de contact ou un vocal enregistré.
final class ShareableFileAttachmentsTests: XCTestCase {

    private static let me = "6a9e11d7c2b84f0193ac55e1"
    private static let lea = "6a9e11d7c2b84f0193ac55e2"

    private static let noLock = ConversationContentLocks(isKnown: true, ids: [])

    private func makeActor() throws -> MessagePersistenceActor {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return MessagePersistenceActor(dbWriter: queue)
    }

    private func file(_ id: String, mime: String, name: String, url: String? = nil,
                      extra: [String: Any] = [:]) -> [String: Any] {
        var json: [String: Any] = [
            "id": id, "mimeType": mime, "originalName": name, "fileName": name, "fileSize": 48_213,
            "fileUrl": url ?? "https://gate.example.test/u/\(id)/\(name)", "imageVariants": [String: Any](),
        ]
        extra.forEach { json[$0.key] = $0.value }
        return json
    }

    private func message(_ id: String, sender: String = lea, senderName: String = "Léa",
                         at stamp: String = "2026-12-03T10:00:00.000Z", attachments: [[String: Any]],
                         extra: [String: Any] = [:]) throws -> APIMessage {
        var json: [String: Any] = [
            "id": id, "conversationId": "6ab16c0b67c87be0efa9a50e", "senderId": sender, "content": "",
            "messageType": "file", "messageSource": "user", "isEncrypted": false,
            "createdAt": stamp, "updatedAt": stamp, "attachments": attachments,
            "sender": ["id": sender, "username": senderName.lowercased(), "displayName": senderName],
        ]
        extra.forEach { json[$0.key] = $0.value }
        let data = try JSONSerialization.data(withJSONObject: json)
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: data)
    }

    func test_read_servesDocumentsAndSounds_newestFirst() async throws {
        let actor = try makeActor()
        try await actor.upsertFromAPIMessages([
            try message("6ab3e5ac5654dc8abab48f01", at: "2026-12-03T10:00:00.000Z",
                        attachments: [file("att-billet", mime: "application/pdf", name: "Billet-train.pdf")]),
            try message("6ab3e5ac5654dc8abab48f02", sender: Self.me, senderName: "Moi", at: "2026-12-07T18:00:00.000Z",
                        attachments: [file("att-interview", mime: "audio/mp4", name: "Interview.m4a",
                                           extra: ["audioKind": "file"])]),
        ])

        let files = try ShareableFileAttachments.rejoinable(in: actor, locks: Self.noLock)

        XCTAssertEqual(files.map(\.attachmentId), ["att-interview", "att-billet"])
        XCTAssertEqual(files.first?.name, "Interview.m4a")
        XCTAssertEqual(files.first?.kind, .audio)
        XCTAssertEqual(files.last?.kind, .document)
        XCTAssertEqual(files.last?.senderId, Self.lea)
        XCTAssertEqual(files.last?.conversationId, "6ab16c0b67c87be0efa9a50e")
    }

    func test_read_neverServesVisualsContactsOrRecordedVoices() async throws {
        let actor = try makeActor()
        try await actor.upsertFromAPIMessages([
            try message("6ab3e5ac5654dc8abab48f03", attachments: [
                file("att-photo", mime: "image/jpeg", name: "IMG_0001.jpg"),
                file("att-video", mime: "video/mp4", name: "clip.mp4"),
                file("att-card", mime: "text/vcard", name: "Marc.vcf"),
                file("att-voice", mime: "audio/mp4", name: "voice.m4a", extra: ["audioKind": "voice"]),
                file("att-talkie", mime: "audio/mp4", name: "talkie.m4a", extra: ["audioKind": "talkie"]),
                file("att-undeclared", mime: "audio/mp4", name: "voice.m4a"),
            ]),
        ])

        XCTAssertTrue(try ShareableFileAttachments.rejoinable(in: actor, locks: Self.noLock).isEmpty)
    }

    func test_read_neverServesAProtectedMessageOrPiece() async throws {
        let actor = try makeActor()
        let pdf = { (id: String) in self.file(id, mime: "application/pdf", name: "\(id).pdf") }
        try await actor.upsertFromAPIMessages([
            try message("6ab3e5ac5654dc8abab48f04", attachments: [pdf("a1")], extra: ["isViewOnce": true, "effectFlags": 4]),
            try message("6ab3e5ac5654dc8abab48f05", attachments: [pdf("a2")], extra: ["isBlurred": true, "effectFlags": 2]),
            try message("6ab3e5ac5654dc8abab48f06", attachments: [pdf("a3")], extra: ["expiresAt": "2099-01-01T00:00:00.000Z"]),
            try message("6ab3e5ac5654dc8abab48f07", attachments: [pdf("a4")], extra: ["deletedAt": "2026-12-03T11:00:00.000Z"]),
            try message("6ab3e5ac5654dc8abab48f08", attachments: [pdf("a5")], extra: ["isEncrypted": true, "encryptionMode": "e2ee"]),
            try message("6ab3e5ac5654dc8abab48f09", attachments: [
                file("a6", mime: "application/pdf", name: "a6.pdf", extra: ["isViewOnce": true]),
                file("a7", mime: "application/pdf", name: "a7.pdf", extra: ["isBlurred": true]),
            ]),
            try message("6ab3e5ac5654dc8abab48f0e", attachments: [pdf("a8")], extra: ["encryptionMode": "e2ee"]),
            try message("6ab3e5ac5654dc8abab48f00", at: "2026-12-01T10:00:00.000Z", attachments: [pdf("a0")]),
        ])

        XCTAssertEqual(try ShareableFileAttachments.rejoinable(in: actor, locks: Self.noLock).map(\.attachmentId), ["a0"])
    }

    /// Une rafale de photos plus récentes ne cache jamais un document plus ancien : l'état vide ne ment pas.
    func test_read_aBurstOfNewerPhotos_neverHidesAnOlderDocument() async throws {
        let actor = try makeActor()
        let photos = try (0..<300).map { index in
            try message(String(format: "6ab3e5ac5654dc8abab4%04x", index), at: "2026-12-07T10:00:00.000Z",
                        attachments: [file("photo-\(index)", mime: "image/jpeg", name: "IMG_\(index).jpg")])
        }
        try await actor.upsertFromAPIMessages(photos + [
            try message("6ab3e5ac5654dc8abab5ffff", at: "2026-11-02T10:00:00.000Z",
                        attachments: [file("att-bail", mime: "application/pdf", name: "Bail.pdf")]),
        ])

        XCTAssertEqual(try ShareableFileAttachments.rejoinable(in: actor, locks: Self.noLock).map(\.attachmentId), ["att-bail"])
    }

    /// La lecture tourne les pages (ici de deux messages) tant que la limite n'est pas atteinte : des vocaux plus
    /// récents ne cachent pas un document.
    func test_read_pagesPastRecordedVoices_untilItFindsTheDocuments() async throws {
        let actor = try makeActor()
        let voices = try (0..<5).map { index in
            try message("6ab3e5ac5654dc8abab48f2\(index)", at: "2026-12-0\(index + 3)T10:00:00.000Z",
                        attachments: [file("voice-\(index)", mime: "audio/mp4", name: "v\(index).m4a",
                                           extra: ["audioKind": "voice"])])
        }
        try await actor.upsertFromAPIMessages(voices + [
            try message("6ab3e5ac5654dc8abab48f2f", at: "2026-12-01T10:00:00.000Z",
                        attachments: [file("att-devis", mime: "application/pdf", name: "Devis.pdf")]),
        ])

        XCTAssertEqual(try ShareableFileAttachments.rejoinable(in: actor, pageSize: 2, locks: Self.noLock).map(\.attachmentId), ["att-devis"])
    }

    func test_read_sameFileForwardedTwice_isServedOnce_atItsNewestPassage() async throws {
        let actor = try makeActor()
        let url = "https://gate.example.test/u/contrat/Contrat.pdf"
        try await actor.upsertFromAPIMessages([
            try message("6ab3e5ac5654dc8abab48f0a", at: "2026-12-01T10:00:00.000Z",
                        attachments: [file("att-old", mime: "application/pdf", name: "Contrat.pdf", url: url)]),
            try message("6ab3e5ac5654dc8abab48f0b", at: "2026-12-06T10:00:00.000Z",
                        attachments: [file("att-new", mime: "application/pdf", name: "Contrat.pdf", url: url)]),
        ])

        XCTAssertEqual(try ShareableFileAttachments.rejoinable(in: actor, locks: Self.noLock).map(\.attachmentId), ["att-new"])
    }

    /// Le même document envoyé trois fois (trois téléversements, trois adresses) ne fait qu'une ligne.
    func test_read_sameNameAndSizeUploadedTwice_isServedOnce() async throws {
        let actor = try makeActor()
        try await actor.upsertFromAPIMessages([
            try message("6ab3e5ac5654dc8abab48f0c", at: "2026-12-05T10:00:00.000Z",
                        attachments: [file("att-a", mime: "application/pdf", name: "Recette-billets.pdf")]),
            try message("6ab3e5ac5654dc8abab48f0d", at: "2026-12-06T10:00:00.000Z",
                        attachments: [file("att-b", mime: "application/pdf", name: "Recette-billets.pdf")]),
        ])

        XCTAssertEqual(try ShareableFileAttachments.rejoinable(in: actor, locks: Self.noLock).map(\.attachmentId), ["att-b"])
    }

    func test_read_keepsTheLimit() async throws {
        let actor = try makeActor()
        try await actor.upsertFromAPIMessages((0..<5).map { index in
            try! message("6ab3e5ac5654dc8abab48f1\(index)", at: "2026-12-0\(index + 1)T10:00:00.000Z",
                         attachments: [file("att-\(index)", mime: "application/zip", name: "\(index).zip")])
        })

        XCTAssertEqual(try ShareableFileAttachments.rejoinable(in: actor, limit: 2, locks: Self.noLock).map(\.attachmentId), ["att-4", "att-3"])
    }

    // MARK: - Les conversations verrouillées (#26286)

    /// Cinq fichiers plus récents d'une conversation verrouillée ne prennent la place de rien : le verrou se juge avant
    /// la limite et la page.
    func test_read_lockedConversation_neverServed_andNeverFillsTheLimit() async throws {
        let actor = try makeActor()
        let locked = try (0..<5).map { index in
            try message("6ab3e5ac5654dc8abab48f3\(index)", at: "2026-12-0\(index + 3)T10:00:00.000Z",
                        attachments: [file("secret-\(index)", mime: "application/pdf", name: "secret-\(index).pdf")],
                        extra: ["conversationId": "6ab16c0b67c87be0efa9a5ff"])
        }
        try await actor.upsertFromAPIMessages(locked + [
            try message("6ab3e5ac5654dc8abab48f3f", at: "2026-12-01T10:00:00.000Z",
                        attachments: [file("att-devis", mime: "application/pdf", name: "Devis.pdf")]),
        ])
        let locks = ConversationContentLocks(isKnown: true, ids: ["6ab16c0b67c87be0efa9a5ff"])

        XCTAssertEqual(try ShareableFileAttachments.rejoinable(in: actor, limit: 2, pageSize: 2, locks: locks).map(\.attachmentId), ["att-devis"])
    }

    func test_read_locksNotReadYet_servesNothing() async throws {
        let actor = try makeActor()
        try await actor.upsertFromAPIMessages([
            try message("6ab3e5ac5654dc8abab48f40", attachments: [file("att-devis", mime: "application/pdf", name: "Devis.pdf")]),
        ])

        XCTAssertTrue(try ShareableFileAttachments.rejoinable(in: actor, locks: ConversationContentLocks(isKnown: false, ids: [])).isEmpty)
    }
}
