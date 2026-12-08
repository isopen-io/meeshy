import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// **#22858 — deux moitiés de sticker réunies tiennent sur une ligne.**
/// `docs/product/stickers-a-deux.md` : la moitié absorbée quitte le fil, la ligne de l'autre porte le sticker
/// entier ; une moitié complétée plus loin reste à sa place ; un message supprimé ou protégé reste seul.
@MainActor
final class StickerFusionPlacementTests: XCTestCase {

    private static let calin = StickerCombination(
        key: "calin",
        a: "cat.animes.duo-calin-a",
        b: "cat.animes.duo-calin-b",
        fusion: "cat.animes.duo-calin"
    )
    private static let ours = StickerCombination(
        key: "ours.calin",
        a: calin.a,
        b: "pack.ours.calin-ours",
        fusion: "pack.ours.calin-entier"
    )
    private static let table = StickerCombinationTable([calin, ours])
    private static let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private static func record(
        _ localId: String,
        sender: String,
        template: String? = nil,
        serverId: String? = nil,
        replyTo: String? = nil,
        deletedAt: Date? = nil,
        expiresAt: Date? = nil,
        effectFlags: UInt32 = 0
    ) -> MessageRecord {
        MessageRecord(
            localId: localId, serverId: serverId,
            conversationId: "c1", senderId: sender,
            content: nil, originalLanguage: "fr",
            messageType: template == nil ? "text" : "image", messageSource: "user", contentType: "text",
            state: .sent, retryCount: 0, lastError: nil,
            isEncrypted: false, encryptionMode: nil, encryptedPayload: nil,
            replyToId: replyTo, storyReplyToId: nil,
            forwardedFromId: nil, forwardedFromConversationId: nil,
            replyToJson: nil, forwardedFromJson: nil,
            expiresAt: expiresAt, effectFlags: effectFlags,
            maxViewOnceCount: nil, viewOnceCount: 0,
            isEdited: false, editedAt: nil, deletedAt: deletedAt,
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
            stickerJson: template.map { "{\"templateId\":\"\($0)\",\"slots\":{}}" }
        )
    }

    private func place(_ records: [MessageRecord], table: StickerCombinationTable = StickerFusionPlacementTests.table) -> StickerFusionPlacement.Placement {
        StickerFusionPlacement.place(records, combinations: table)
    }

    // MARK: - La fusion

    func test_place_twoAdjacentHalvesFromTwoPeople_absorbTheEarlierIntoTheLater() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a),
            Self.record("m2", sender: "bob", template: Self.calin.b),
        ]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m2"])
        XCTAssertEqual(placement.fusions, [
            "m2": StickerFusionPlacement.Fusion(
                combination: Self.calin,
                partnerLocalId: "m1",
                authorAId: "alice",
                authorBId: "bob"
            ),
        ])
    }

    func test_place_creatorComplement_showsTheCreatorFusion() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a),
            Self.record("m2", sender: "bob", template: Self.ours.b),
        ]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m2"])
        XCTAssertEqual(placement.fusions["m2"]?.combination, Self.ours)
    }

    func test_place_replyAtADistance_keepsTheEarlierHalfInPlace() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record("m2", sender: "carol"),
            Self.record("m3", sender: "bob", template: Self.calin.b, replyTo: "s1"),
        ]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2", "m3"])
        XCTAssertEqual(placement.fusions["m3"]?.partnerLocalId, "m1")
        XCTAssertEqual(Set(placement.fusions.keys), ["m3"])
    }

    func test_place_optimisticReply_pairsBeforeTheServerNamesIt() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record("local-2", sender: "bob", template: Self.calin.b, replyTo: "s1"),
        ]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["local-2"])
        XCTAssertEqual(placement.fusions["local-2"]?.partnerLocalId, "m1")
    }

    func test_place_pairingId_isTheServerIdAsSoonAsItExists() {
        XCTAssertEqual(StickerFusionPlacement.pairingId(of: Self.record("m1", sender: "alice")), "m1")
        XCTAssertEqual(StickerFusionPlacement.pairingId(of: Self.record("m1", sender: "alice", serverId: "")), "m1")
        XCTAssertEqual(StickerFusionPlacement.pairingId(of: Self.record("m1", sender: "alice", serverId: "s1")), "s1")
    }

    // MARK: - Ce qui reste seul

    func test_place_samePersonTwice_staysTwoStickers() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a),
            Self.record("m2", sender: "alice", template: Self.calin.b),
        ]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"])
        XCTAssertTrue(placement.fusions.isEmpty)
    }

    func test_place_deletedHalf_isNotAHalf() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, deletedAt: Self.t0),
            Self.record("m2", sender: "bob", template: Self.calin.b),
        ]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"])
        XCTAssertTrue(placement.fusions.isEmpty)
    }

    func test_place_protectedHalf_staysAlone() {
        let protections: [(expiresAt: Date?, flags: MessageEffectFlags)] = [
            (Self.t0.addingTimeInterval(60), []),
            (nil, .ephemeral),
            (nil, .blurred),
            (nil, .viewOnce),
            (nil, .ephemeralAfterRead),
        ]
        for protection in protections {
            let records = [
                Self.record("m1", sender: "alice", template: Self.calin.a),
                Self.record(
                    "m2",
                    sender: "bob",
                    template: Self.calin.b,
                    expiresAt: protection.expiresAt,
                    effectFlags: protection.flags.rawValue
                ),
            ]

            let placement = place(records)

            XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"], "\(protection)")
            XCTAssertTrue(placement.fusions.isEmpty, "\(protection)")
        }
    }

    func test_place_visualEffectOnAHalf_stillFuses() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, effectFlags: MessageEffectFlags.confetti.rawValue),
            Self.record("m2", sender: "bob", template: Self.calin.b),
        ]

        XCTAssertEqual(place(records).displayed.map(\.localId), ["m2"])
    }

    // MARK: - Ce qui ne coûte rien

    func test_place_emptyTable_leavesTheWindowUntouched() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a),
            Self.record("m2", sender: "bob", template: Self.calin.b),
        ]

        let placement = place(records, table: .empty)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"])
        XCTAssertTrue(placement.fusions.isEmpty)
    }

    func test_place_windowWithoutHalves_leavesTheWindowUntouched() {
        let records = [
            Self.record("m1", sender: "alice"),
            Self.record("m2", sender: "bob", template: "cat.animes.arc-en-ciel"),
            Self.record("m3", sender: "alice", template: Self.calin.fusion),
        ]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2", "m3"])
        XCTAssertTrue(placement.fusions.isEmpty)
    }

    func test_place_unreadableStickerBlob_isAnOrdinaryMessage() {
        var broken = Self.record("m1", sender: "alice", template: Self.calin.a)
        broken.stickerJson = "{"
        let records = [broken, Self.record("m2", sender: "bob", template: Self.calin.b)]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"])
        XCTAssertTrue(placement.fusions.isEmpty)
    }

    // MARK: - Retrouver la moitié absorbée

    func test_place_absorbedHalf_isFoundAgainThroughItsServerId() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2"),
        ]

        XCTAssertEqual(place(records).absorbedServerIds, ["s1": "m2"])
    }

    func test_place_halfCompletedAtADistance_isNotAbsorbed() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record("m2", sender: "carol"),
            Self.record("m3", sender: "bob", template: Self.calin.b, replyTo: "s1"),
        ]

        XCTAssertTrue(place(records).absorbedServerIds.isEmpty)
    }

    // MARK: - La citation de la ligne réunie

    func test_quotesItsOwnRow_aComplementSentAsAReplyToTheHalfItAbsorbed_quotesItself() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2", replyTo: "s1"),
        ]
        let placement = place(records)

        XCTAssertTrue(StickerFusionPlacement.quotesItsOwnRow(
            replyToId: "s1", rowLocalId: "m2", rowOfServerId: placement.absorbedServerIds))
    }

    func test_quotesItsOwnRow_aHalfCompletedAtADistance_keepsItsQuote() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record("m2", sender: "carol", serverId: "s2"),
            Self.record("m3", sender: "bob", template: Self.calin.b, serverId: "s3", replyTo: "s1"),
        ]
        let placement = place(records)

        XCTAssertFalse(
            StickerFusionPlacement.quotesItsOwnRow(
                replyToId: "s1", rowLocalId: "m3", rowOfServerId: placement.absorbedServerIds.merging(["s1": "m1"]) { $1 }),
            "la moitié est restée à sa place : la citation y mène")
    }

    func test_quotesItsOwnRow_anOrdinaryReply_keepsItsQuote() {
        XCTAssertFalse(StickerFusionPlacement.quotesItsOwnRow(replyToId: "s9", rowLocalId: "m2", rowOfServerId: ["s9": "m9"]))
        XCTAssertFalse(StickerFusionPlacement.quotesItsOwnRow(replyToId: "s9", rowLocalId: "m2", rowOfServerId: [:]))
    }

    func test_quotesItsOwnRow_withoutAReply_quotesNothing() {
        XCTAssertFalse(StickerFusionPlacement.quotesItsOwnRow(replyToId: nil, rowLocalId: "m2", rowOfServerId: ["": "m2"]))
        XCTAssertFalse(StickerFusionPlacement.quotesItsOwnRow(replyToId: "", rowLocalId: "m2", rowOfServerId: ["": "m2"]))
    }

    // MARK: - Les lignes à redessiner

    func test_changedRows_namesWhatAppearedDisappearedOrChanged() {
        let calin = StickerFusionPlacement.Fusion(
            combination: Self.calin, partnerLocalId: "m1", authorAId: "alice", authorBId: "bob")
        let ours = StickerFusionPlacement.Fusion(
            combination: Self.ours, partnerLocalId: "m1", authorAId: "alice", authorBId: "bob")

        XCTAssertEqual(StickerFusionPlacement.changedRows(from: [:], to: ["m2": calin]), ["m2"])
        XCTAssertEqual(StickerFusionPlacement.changedRows(from: ["m2": calin], to: [:]), ["m2"])
        XCTAssertEqual(StickerFusionPlacement.changedRows(from: ["m2": calin], to: ["m2": ours]), ["m2"])
        XCTAssertEqual(
            StickerFusionPlacement.changedRows(from: ["m2": calin, "m5": ours], to: ["m2": calin, "m7": ours]),
            ["m5", "m7"]
        )
        XCTAssertTrue(StickerFusionPlacement.changedRows(from: ["m2": calin], to: ["m2": calin]).isEmpty)
    }

    // MARK: - Les deux auteurs, nommés pour ce lecteur

    func test_fusion_namesTheRowSenderAndThePartnerByTheirRole() {
        let placed = StickerFusionPlacement.Fusion(
            combination: Self.calin, partnerLocalId: "m1", authorAId: "alice", authorBId: "bob")

        let fusion = StickerFusionPlacement.fusion(
            placed, rowSenderId: "bob", rowSenderName: "Bob", partnerName: "Alice", viewerId: "carol", viewerName: "Vous")

        XCTAssertEqual(fusion.combination, Self.calin)
        XCTAssertEqual(fusion.templateId, Self.calin.fusion)
        XCTAssertEqual(fusion.authorAId, "alice")
        XCTAssertEqual(fusion.authorBId, "bob")
        XCTAssertEqual(fusion.authorAName, "Alice")
        XCTAssertEqual(fusion.authorBName, "Bob")
    }

    func test_fusion_theViewerReadsUnderTheirOwnName_whicheverHalfTheySent() {
        let placed = StickerFusionPlacement.Fusion(
            combination: Self.calin, partnerLocalId: "m1", authorAId: "alice", authorBId: "bob")

        let asPartner = StickerFusionPlacement.fusion(
            placed, rowSenderId: "bob", rowSenderName: "Bob", partnerName: nil, viewerId: "alice", viewerName: "Vous")
        let asRowSender = StickerFusionPlacement.fusion(
            placed, rowSenderId: "bob", rowSenderName: nil, partnerName: "Alice", viewerId: "bob", viewerName: "Vous")

        XCTAssertEqual([asPartner.authorAName, asPartner.authorBName], ["Vous", "Bob"])
        XCTAssertEqual([asRowSender.authorAName, asRowSender.authorBName], ["Alice", "Vous"])
    }

    func test_place_twoFusionsInARow_keepTheirOrder() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a),
            Self.record("m2", sender: "bob", template: Self.calin.b),
            Self.record("m3", sender: "carol"),
            Self.record("m4", sender: "bob", template: Self.calin.b),
            Self.record("m5", sender: "alice", template: Self.calin.a),
        ]

        let placement = place(records)

        XCTAssertEqual(placement.displayed.map(\.localId), ["m2", "m3", "m5"])
        XCTAssertEqual(placement.fusions["m5"]?.authorAId, "alice")
        XCTAssertEqual(placement.fusions["m5"]?.authorBId, "bob")
    }
}
