import XCTest
@testable import MeeshySDK
@testable import MeeshyUI
@testable import Meeshy

/// **#26351 — les stickers d'un fil se lisent AVANT que leurs lignes paraissent.** La règle dit quoi lire : les
/// items de pack par référence et l'image de repos des gabarits hérités du catalogue, pour un nombre borné de
/// lignes, chacune regardée une seule fois ; le lanceur ne lit que ce que l'appareil garde, et la mémoire des
/// vues s'en trouve remplie.
@MainActor
final class StickerRefWarmUpTests: XCTestCase {

    private static let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private static func packJSON(_ key: String) -> String {
        #"{"emoji":"🐱","ref":{"kind":"pack","pack":"chats","rev":3,"key":"\#(key)","alt":"🐱"}}"#
    }

    private static func packRef(_ key: String) throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "chats", rev: 3, key: key, alt: "🐱")))
    }

    private static let emojiJSON = #"{"emoji":"🎉","ref":{"kind":"emoji","key":"🎉"}}"#
    private static let libraryJSON = #"{"ref":{"kind":"user","id":"0f1e2d3c4b5a69788796a5b4c3d2e1f0","alt":"🐱"}}"#
    private static let legacyJSON = #"{"templateId":"cat.animaux.chat","emoji":"🐱"}"#

    private static func record(_ localId: String, at offset: TimeInterval = 0, stickerJson: String?,
                               deletedAt: Date? = nil) -> MessageRecord {
        MessageRecord(
            localId: localId, serverId: localId,
            conversationId: "c1", senderId: "alice",
            content: nil, originalLanguage: "fr",
            messageType: stickerJson == nil ? "text" : "sticker", messageSource: "user", contentType: "text",
            state: .sent, retryCount: 0, lastError: nil,
            isEncrypted: false, encryptionMode: nil, encryptedPayload: nil,
            replyToId: nil, storyReplyToId: nil,
            forwardedFromId: nil, forwardedFromConversationId: nil,
            replyToJson: nil, forwardedFromJson: nil,
            expiresAt: nil, effectFlags: 0,
            maxViewOnceCount: nil, viewOnceCount: 0,
            isEdited: false, editedAt: nil, deletedAt: deletedAt,
            pinnedAt: nil, pinnedBy: nil,
            senderName: nil, senderUsername: nil,
            senderColor: nil, senderAvatarURL: nil,
            deliveredCount: 1, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil,
            createdAt: t0.addingTimeInterval(offset), sentAt: nil,
            deliveredAt: nil, readAt: nil, updatedAt: t0,
            attachmentsJson: nil, reactionsJson: nil,
            reactionCount: 0, currentUserReactionsJson: nil,
            mentionedUsersJson: nil,
            cachedBubbleWidth: nil, cachedBubbleHeight: nil,
            cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil,
            layoutVersion: 0, layoutMaxWidth: nil,
            changeVersion: 0,
            stickerJson: stickerJson,
            ephemeralDuration: nil,
            viewOnceOpenedAt: nil
        )
    }

    // MARK: - La règle

    func test_batch_readsPackReferences_newestFirst_withoutDuplicate() throws {
        let records = [
            Self.record("m1", at: 1, stickerJson: Self.packJSON("miaou")),
            Self.record("m2", at: 3, stickerJson: Self.packJSON("carte")),
            Self.record("m3", at: 2, stickerJson: Self.packJSON("miaou")),
            Self.record("m4", at: 4, stickerJson: nil),
        ]

        let carte = try Self.packRef("carte")
        let miaou = try Self.packRef("miaou")

        let batch = StickerRefWarmUpRule.batch(citedBy: records, skipping: [])

        XCTAssertEqual(batch.references, [carte, miaou])
        XCTAssertEqual(batch.rows, ["m:m1", "m:m2", "m:m3"], "une ligne sans sticker ne se regarde pas")
        XCTAssertTrue(batch.restStills.isEmpty)
    }

    func test_batch_keepsNeitherAnEmoji_norALibrarySticker_norADeletedMessage() {
        let records = [
            Self.record("m1", stickerJson: Self.emojiJSON),
            Self.record("m2", stickerJson: Self.libraryJSON),
            Self.record("m3", stickerJson: Self.packJSON("miaou"), deletedAt: Self.t0),
        ]

        let batch = StickerRefWarmUpRule.batch(citedBy: records, skipping: [])

        XCTAssertTrue(batch.isEmpty, "un emoji se peint sans lecture, un sticker de bibliothèque ne se garde pas")
        XCTAssertEqual(batch.rows, ["m:m1", "m:m2"], "ces lignes sont regardées : elles ne se relisent pas")
    }

    func test_batch_ofALegacyCatalogueSticker_restoresItsRestStill() {
        let records = [
            Self.record("m1", stickerJson: Self.legacyJSON),
            Self.record("m2", at: 1, stickerJson: Self.legacyJSON),
        ]

        let batch = StickerRefWarmUpRule.batch(citedBy: records, skipping: [])

        XCTAssertEqual(batch.restStills, ["cat.animaux.chat"])
        XCTAssertTrue(batch.references.isEmpty)
    }

    func test_batch_skipsTheRowsAlreadyLookedAt_andStopsAtItsLimit() throws {
        let records = (1...5).map { Self.record("m\($0)", at: TimeInterval($0), stickerJson: Self.packJSON("k\($0)")) }

        let fourth = try Self.packRef("k4")
        let third = try Self.packRef("k3")

        let batch = StickerRefWarmUpRule.batch(citedBy: records, skipping: ["m:m5"], limit: 2)

        XCTAssertEqual(batch.rows, ["m:m4", "m:m3"])
        XCTAssertEqual(batch.references, [fourth, third])
    }

    func test_batch_ofComments_readsTheirPackReferences_andTheirLegacyRestStills() throws {
        let miaou = try Self.packRef("miaou")
        let comments = [
            FeedComment(id: "c1", author: "Ada", content: "", sticker: MessageSticker.byReference(miaou)),
            FeedComment(id: "c2", author: "Ada", content: "sans sticker"),
            FeedComment(id: "c3", author: "Ada", content: "", sticker: MessageSticker(templateId: "cat.animaux.chat")),
            FeedComment(id: "c4", author: "Ada", content: "", sticker: MessageSticker.emoji("🎉")),
        ]

        let batch = StickerRefWarmUpRule.batch(in: comments, skipping: [])

        XCTAssertEqual(batch.references, [miaou])
        XCTAssertEqual(batch.restStills, ["cat.animaux.chat"])
        XCTAssertEqual(batch.rows, ["c:c1", "c:c3", "c:c4"])
    }

    // MARK: - Le lanceur

    func test_warm_withNothingToRead_launchesNothing() {
        StickerRefWarmUp.forget()

        XCTAssertNil(StickerRefWarmUp.warm(citedBy: [Self.record("vide-1", stickerJson: nil)], loader: StoredPackStub()))
        XCTAssertNil(StickerRefWarmUp.warm(citedBy: [Self.record("vide-2", stickerJson: Self.emojiJSON)], loader: StoredPackStub()))
        XCTAssertNil(StickerRefWarmUp.warm(in: [FeedComment(id: "vide-3", author: "Ada", content: "texte")], loader: StoredPackStub()))
    }

    func test_warm_fillsTheMemoryTheViewsReadAtInit_andLooksAtARowOnlyOnce() async throws {
        StickerRefWarmUp.forget()
        StickerRefMemory.purge()
        let stub = StoredPackStub()
        let records = [Self.record("lu-1", stickerJson: Self.packJSON("miaou"))]
        let prism = ReaderPrism.resolve(for: AuthManager.shared.currentUser)
        let miaou = try Self.packRef("miaou")

        let task = try XCTUnwrap(StickerRefWarmUp.warm(citedBy: records, loader: stub))
        await task.value

        XCTAssertEqual(StickerRefMemory.artwork(for: miaou, prism: prism), StoredPackStub.drawn,
                       "la vue trouve le dessin à son init, sans lecture")
        XCTAssertNil(StickerRefWarmUp.warm(citedBy: records, loader: stub), "une fenêtre reposée ne relit rien")
        let reads = await stub.networkReads
        XCTAssertEqual(reads, 0, "lire d'avance ne touche jamais le réseau")

        StickerRefWarmUp.forget()
        let again = try XCTUnwrap(StickerRefWarmUp.warm(citedBy: records, loader: stub), "une session neuve relit")
        await again.value
        StickerRefMemory.purge()
        StickerRefWarmUp.forget()
    }
}

/// Un appareil qui garde tout item de pack qu'on lui demande, et compte ce qui partirait au réseau.
private actor StoredPackStub: StickerRefLoading {
    static let drawn: StickerRefArtwork = .pack(StickerPackArtwork(
        format: .webp, sha256: String(repeating: "a", count: 64), data: Data("a".utf8), texts: [], title: "Miaou"))

    private(set) var networkReads = 0

    func storedArtwork(for ref: StickerReference, prism: [String]) async -> StickerRefArtwork? {
        Self.drawn
    }

    func artwork(for ref: StickerReference, prism: [String]) async -> StickerRefArtwork {
        networkReads += 1
        return .unavailable(.of(ref))
    }
}
