import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// **#23147, lot I3 — deux moitiés citées par RÉFÉRENCE se réunissent d'après le manifeste de leur pack.** La
/// combinaison se lit dans la version que cite chaque message (`StickerRevisionCombinations`), la fusion porte le
/// sticker entier par sa référence, un item que son manifeste ne combine pas reste un sticker ordinaire, et un
/// message hérité garde la table héritée.
@MainActor
final class StickerFusionPlacementReferenceTests: XCTestCase {

    private static let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    /// Un manifeste de trois items : `miaou` se combine à lui-même, `bonne-nuit` en est la fusion, `carte` ne
    /// tient aucun rôle.
    private static func revision() throws -> StickerPackRevision {
        func item(_ key: String, alt: String, digit: String) -> [String: Any] {
            let variant: [String: Any] = ["lang": "*", "format": "lottie",
                                          "sha256": String(repeating: digit, count: 64), "bytes": 1_024]
            return ["key": key, "titles": ["fr": key], "alt": alt, "meaning": ["keywords": ["fr": [key]]],
                    "variants": [variant]]
        }
        let manifest: [String: Any] = [
            "pack": "chats", "rev": 3,
            "publisher": ["slug": "meeshy", "name": "Meeshy", "verified": true, "official": true],
            "names": ["fr": ["name": "Chats", "description": "Des chats"]],
            "items": [item("miaou", alt: "🐱", digit: "a"), item("bonne-nuit", alt: "🌙", digit: "b"),
                      item("carte", alt: "💌", digit: "c")],
            "combinations": [["key": "calin", "a": "miaou", "b": "miaou", "fusion": "bonne-nuit"]],
        ]
        let data = try JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys])
        let reading = StickerPackRevision.read(try JSONDecoder().decode(StickerJSONValue.self, from: data))
        return try XCTUnwrap(reading.revision, "manifeste refusé : \(reading.problems)")
    }

    private static func refJSON(_ key: String, alt: String) -> String {
        #"{"emoji":"\#(alt)","ref":{"kind":"pack","pack":"chats","rev":3,"key":"\#(key)","alt":"\#(alt)"}}"#
    }

    private static func record(_ localId: String, sender: String, stickerJson: String?) -> MessageRecord {
        MessageRecord(
            localId: localId, serverId: localId,
            conversationId: "c1", senderId: sender,
            content: nil, originalLanguage: "fr",
            messageType: stickerJson == nil ? "text" : "sticker", messageSource: "user", contentType: "text",
            state: .sent, retryCount: 0, lastError: nil,
            isEncrypted: false, encryptionMode: nil, encryptedPayload: nil,
            replyToId: nil, storyReplyToId: nil,
            forwardedFromId: nil, forwardedFromConversationId: nil,
            replyToJson: nil, forwardedFromJson: nil,
            expiresAt: nil, effectFlags: 0,
            maxViewOnceCount: nil, viewOnceCount: 0,
            isEdited: false, editedAt: nil, deletedAt: nil,
            pinnedAt: nil, pinnedBy: nil,
            senderName: nil, senderUsername: nil,
            senderColor: nil, senderAvatarURL: nil,
            deliveredCount: 1, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil,
            createdAt: t0, sentAt: nil,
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

    func test_twoHalvesCitingAManifest_fuseIntoTheWholeStickerByReference() throws {
        let records = [
            Self.record("m1", sender: "alice", stickerJson: Self.refJSON("miaou", alt: "🐱")),
            Self.record("m2", sender: "bob", stickerJson: Self.refJSON("miaou", alt: "🐱")),
        ]
        let placement = StickerFusionPlacement.place(records, combinations: .empty, revisions: [try Self.revision()])

        let fusion = try XCTUnwrap(placement.fusions["m2"], "la moitié qui complète porte la fusion")
        XCTAssertEqual(fusion.combination.key, "chats.calin")
        XCTAssertEqual(fusion.fusionRef, PackStickerRef(pack: "chats", rev: 3, key: "bonne-nuit", alt: "🌙"))
        XCTAssertEqual(placement.displayed.map(\.localId), ["m2"], "la moitié absorbée quitte le fil")
    }

    func test_anItemWithoutARole_doesNotCombine() throws {
        let records = [
            Self.record("m1", sender: "alice", stickerJson: Self.refJSON("carte", alt: "💌")),
            Self.record("m2", sender: "bob", stickerJson: Self.refJSON("carte", alt: "💌")),
        ]
        let placement = StickerFusionPlacement.place(records, combinations: .empty, revisions: [try Self.revision()])

        XCTAssertTrue(placement.fusions.isEmpty)
        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"])
    }

    func test_aCitedRevisionThatIsMissing_leavesBothHalvesAlone() {
        let records = [
            Self.record("m1", sender: "alice", stickerJson: Self.refJSON("miaou", alt: "🐱")),
            Self.record("m2", sender: "bob", stickerJson: Self.refJSON("miaou", alt: "🐱")),
        ]
        let placement = StickerFusionPlacement.place(records, combinations: .empty, revisions: [])

        XCTAssertTrue(placement.fusions.isEmpty)
    }

    func test_legacyHalves_keepTheLegacyTable_whenManifestsAreAlsoKnown() throws {
        let calin = StickerCombination(key: "calin", a: "cat.animes.duo-calin-a", b: "cat.animes.duo-calin-b",
                                       fusion: "cat.animes.duo-calin")
        let records = [
            Self.record("m1", sender: "alice", stickerJson: #"{"templateId":"cat.animes.duo-calin-a","slots":{}}"#),
            Self.record("m2", sender: "bob", stickerJson: #"{"templateId":"cat.animes.duo-calin-b","slots":{}}"#),
        ]
        let placement = StickerFusionPlacement.place(records, combinations: StickerCombinationTable([calin]),
                                                     revisions: [try Self.revision()])

        XCTAssertEqual(placement.fusions["m2"]?.combination, calin)
        XCTAssertNil(placement.fusions["m2"]?.fusionRef)
    }

    // MARK: - La préparation de la liste (#23147, relecture)

    private static func calendar() -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar
    }

    func test_snapshotPrep_fusesTwoHalvesFromTheStoredManifest() throws {
        let records = [
            Self.record("m1", sender: "alice", stickerJson: Self.refJSON("miaou", alt: "🐱")),
            Self.record("m2", sender: "bob", stickerJson: Self.refJSON("miaou", alt: "🐱")),
        ]
        let without = MessageListSnapshotPrep(records: records, calendar: Self.calendar())
        let with = MessageListSnapshotPrep(records: records, calendar: Self.calendar(), revisions: [try Self.revision()])

        XCTAssertTrue(without.fusions.isEmpty, "sans manifeste, rien ne se réunit")
        XCTAssertEqual(with.fusions["m2"]?.fusionRef, PackStickerRef(pack: "chats", rev: 3, key: "bonne-nuit", alt: "🌙"))
        XCTAssertNotEqual(without.fingerprint, with.fingerprint, "un manifeste arrivé refait la préparation")
    }

    func test_aReferenceWhoseRevisionIsUnknown_fallsBackToItsLegacyTemplate() {
        let calin = StickerCombination(key: "calin", a: "cat.animes.duo-calin-a", b: "cat.animes.duo-calin-b",
                                       fusion: "cat.animes.duo-calin")
        let both = { (template: String) in
            #"{"templateId":"\#(template)","emoji":"🐱","ref":{"kind":"pack","pack":"chats","rev":9,"key":"miaou","alt":"🐱"}}"#
        }
        let records = [
            Self.record("m1", sender: "alice", stickerJson: both(calin.a)),
            Self.record("m2", sender: "bob", stickerJson: both(calin.b)),
        ]
        let prep = MessageListSnapshotPrep(records: records, calendar: Self.calendar(),
                                           combinations: StickerCombinationTable([calin]), revisions: [])

        XCTAssertEqual(prep.fusions["m2"]?.combination, calin)
    }

    func test_listFusions_readCitedManifestsFromTheLocalStore_once() async throws {
        let fusions = MessageListStickerFusions()
        let stub = StoredRevisionsStub(kept: [try Self.revision()])
        fusions.revisionStore = stub
        let records = [Self.record("m1", sender: "alice", stickerJson: Self.refJSON("miaou", alt: "🐱"))]

        await fusions.requestStoredRevisions(citedBy: records)?.value

        XCTAssertEqual(fusions.revisions.map(\.pack), ["chats"])
        XCTAssertNil(fusions.requestStoredRevisions(citedBy: records), "une version déjà demandée ne se redemande pas")
    }
}

/// Un magasin de manifestes LOCAL : il rend ce qu'il garde et ne télécharge jamais.
nonisolated struct StoredRevisionsStub: StickerPackRevisionStoreProviding {
    let kept: [StickerPackRevision]

    func revision(_ key: StickerPackRevisionKey) async throws -> StickerPackRevision {
        throw StickerStoreError.unreachable
    }

    func storedRevision(_ key: StickerPackRevisionKey) async -> StickerPackRevision? {
        kept.first { $0.pack == key.slug && $0.rev == key.rev }
    }

    func hasRevision(_ key: StickerPackRevisionKey) async -> Bool {
        kept.contains { $0.pack == key.slug && $0.rev == key.rev }
    }
}
