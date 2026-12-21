import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// **#22858 — deux moitiés de sticker réunies tiennent sur une ligne.**
/// `docs/product/stickers-a-deux.md` : la moitié absorbée quitte le fil, la ligne de l'autre porte le sticker
/// entier ; une moitié complétée plus loin reste à sa place ; un message supprimé reste seul.
///
/// **#22947 — une moitié protégée fusionne une fois ouverte par le lecteur.** Floutée, dès que le flou a été levé
/// une fois ; éphémère, tant qu'elle vit ; à vue unique, jamais ici. Avant, chaque moitié reste à sa place.
///
/// **#22976 — une moitié que le lecteur n'a pas ouverte ne prend rien.** La loi se joue par lecteur, sur les seules
/// moitiés ouvertes : le complément d'une moitié voilée reste une moitié seule, et lever le voile rejoue tout.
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
        effectFlags: UInt32 = 0,
        attachmentsJson: String? = nil,
        ephemeralDuration: Int? = nil,
        viewOnceOpenedAt: Date? = nil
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
            attachmentsJson: attachmentsJson.map { Data($0.utf8) }, reactionsJson: nil,
            reactionCount: 0, currentUserReactionsJson: nil,
            mentionedUsersJson: nil,
            cachedBubbleWidth: nil, cachedBubbleHeight: nil,
            cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil,
            layoutVersion: 0, layoutMaxWidth: nil,
            changeVersion: 0,
            stickerJson: template.map { "{\"templateId\":\"\($0)\",\"slots\":{}}" },
            ephemeralDuration: ephemeralDuration,
            viewOnceOpenedAt: viewOnceOpenedAt
        )
    }

    private func place(
        _ records: [MessageRecord],
        table: StickerCombinationTable = StickerFusionPlacementTests.table,
        openings: StickerHalfOpenings = .closed
    ) -> StickerFusionPlacement.Placement {
        StickerFusionPlacement.place(records, combinations: table, openings: openings)
    }

    private static func reader(_ viewerId: String, revealed: Set<String> = []) -> StickerHalfOpenings {
        StickerHalfOpenings(viewerId: viewerId, revealedOnce: revealed)
    }

    /// La moitié d'Alice sous `flags`, puis celle de Bob, sans protection.
    private static func halves(protecting flags: MessageEffectFlags) -> [MessageRecord] {
        [
            record("m1", sender: "alice", template: calin.a, serverId: "s1", effectFlags: flags.rawValue),
            record("m2", sender: "bob", template: calin.b, serverId: "s2"),
        ]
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

    // MARK: - Les moitiés protégées (#22947)

    func test_place_blurredHalfNotYetRevealed_staysInPlace_andNothingIsAbsorbed() {
        let placement = place(Self.halves(protecting: .blurred), openings: Self.reader("carol"))

        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"])
        XCTAssertTrue(placement.fusions.isEmpty)
        XCTAssertTrue(placement.absorbedServerIds.isEmpty)
    }

    func test_place_blurredHalfRevealedOnce_fuses_underEitherOfItsIds() {
        for noted in ["s1", "m1"] {
            let placement = place(Self.halves(protecting: .blurred), openings: Self.reader("carol", revealed: [noted]))

            XCTAssertEqual(placement.fusions["m2"]?.combination, Self.calin, noted)
            XCTAssertEqual(placement.fusions["m2"]?.partnerLocalId, "m1", noted)
        }
    }

    func test_place_aProtectedHalf_keepsItsRow_evenOnceItsFusionIsFormed() {
        let protectedHalves: [(label: String, half: MessageRecord)] = [
            ("floutée", Self.record(
                "m1", sender: "alice", template: Self.calin.a, serverId: "s1",
                effectFlags: MessageEffectFlags.blurred.rawValue)),
            ("pièce floutée", Self.record(
                "m1", sender: "alice", template: Self.calin.a, serverId: "s1",
                attachmentsJson: #"[{"id":"a1","effectFlags":2}]"#)),
            ("éphémère par son drapeau", Self.record(
                "m1", sender: "alice", template: Self.calin.a, serverId: "s1",
                effectFlags: MessageEffectFlags.ephemeral.rawValue)),
            ("éphémère par son échéance", Self.record(
                "m1", sender: "alice", template: Self.calin.a, serverId: "s1",
                expiresAt: Self.t0.addingTimeInterval(3600))),
            ("éphémère par sa durée", Self.record(
                "m1", sender: "alice", template: Self.calin.a, serverId: "s1", ephemeralDuration: 30)),
        ]
        for protected in protectedHalves {
            let records = [protected.half, Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2")]

            let placement = place(records, openings: Self.reader("carol", revealed: ["s1"]))

            XCTAssertEqual(placement.fusions["m2"]?.combination, Self.calin, protected.label)
            XCTAssertEqual(
                placement.displayed.map(\.localId), ["m1", "m2"],
                "\(protected.label) : sa ligne tient sa protection, elle ne s'absorbe pas"
            )
            XCTAssertTrue(placement.absorbedServerIds.isEmpty, protected.label)
        }
    }

    func test_place_anOrdinaryHalf_isStillAbsorbed_underAProtectedCompleter() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record(
                "m2", sender: "bob", template: Self.calin.b, serverId: "s2",
                expiresAt: Self.t0.addingTimeInterval(3600), effectFlags: MessageEffectFlags.ephemeral.rawValue),
        ]

        let placement = place(records, openings: Self.reader("carol"))

        XCTAssertEqual(placement.displayed.map(\.localId), ["m2"], "la fusion vit dans la ligne de celui qui complète")
        XCTAssertEqual(placement.absorbedServerIds, ["s1": "m2"])
    }

    func test_keepsItsRowWhenFused_isTrueForEveryProtectionARowHolds() {
        let ordinary = Self.record("m1", sender: "alice", template: Self.calin.a)
        let decorated = Self.record(
            "m1", sender: "alice", template: Self.calin.a, effectFlags: MessageEffectFlags.confetti.rawValue)
        let protected = [
            Self.record("m1", sender: "alice", template: Self.calin.a, effectFlags: MessageEffectFlags.blurred.rawValue),
            Self.record("m1", sender: "alice", template: Self.calin.a, effectFlags: MessageEffectFlags.viewOnce.rawValue),
            Self.record("m1", sender: "alice", template: Self.calin.a, effectFlags: MessageEffectFlags.ephemeral.rawValue),
            Self.record("m1", sender: "alice", template: Self.calin.a, expiresAt: Self.t0),
            Self.record("m1", sender: "alice", template: Self.calin.a, ephemeralDuration: 30),
            Self.record("m1", sender: "alice", template: Self.calin.a, viewOnceOpenedAt: Self.t0),
            Self.record("m1", sender: "alice", template: Self.calin.a, attachmentsJson: #"[{"id":"a1","isViewOnce":true}]"#),
        ]

        XCTAssertFalse(ordinary.keepsItsRowWhenFused)
        XCTAssertFalse(decorated.keepsItsRowWhenFused, "un effet visuel n'est pas une protection")
        XCTAssertFalse(Self.record("m1", sender: "alice", template: Self.calin.a, ephemeralDuration: 0).keepsItsRowWhenFused)
        for (index, record) in protected.enumerated() {
            XCTAssertTrue(record.keepsItsRowWhenFused, "protection \(index)")
        }
    }

    func test_place_aViewOnceHalfAlreadyOpened_neverFuses() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1", viewOnceOpenedAt: Self.t0),
            Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2"),
        ]

        XCTAssertTrue(place(records, openings: Self.reader("carol", revealed: ["s1", "m1"])).fusions.isEmpty)
    }

    func test_place_blurredCompletingHalf_needsItsOwnRevealToo() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record(
                "m2", sender: "bob", template: Self.calin.b, serverId: "s2",
                effectFlags: MessageEffectFlags.blurred.rawValue),
        ]

        XCTAssertTrue(place(records, openings: Self.reader("carol", revealed: ["s1"])).fusions.isEmpty)
        XCTAssertEqual(place(records, openings: Self.reader("carol", revealed: ["s2"])).displayed.map(\.localId), ["m2"])
    }

    func test_place_theAuthorOfABlurredHalf_hasAlwaysSeenIt() {
        let placement = place(Self.halves(protecting: .blurred), openings: Self.reader("alice"))

        XCTAssertEqual(placement.fusions["m2"]?.combination, Self.calin)
    }

    func test_place_viewOnceHalf_neverFuses_evenForItsAuthor_evenNotedAsRevealed() {
        for viewer in ["carol", "alice"] {
            let placement = place(
                Self.halves(protecting: .viewOnce), openings: Self.reader(viewer, revealed: ["s1", "m1"]))

            XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"], viewer)
            XCTAssertTrue(placement.fusions.isEmpty, viewer)
        }
    }

    func test_place_livingEphemeralHalf_fuses() {
        let protections: [(expiresAt: Date?, flags: MessageEffectFlags)] = [
            (Self.t0.addingTimeInterval(3600), []),
            (Self.t0.addingTimeInterval(3600), .ephemeral),
            (nil, .ephemeral),
            (nil, [.ephemeral, .ephemeralAfterRead]),
        ]
        for protection in protections {
            let records = [
                Self.record(
                    "m1",
                    sender: "alice",
                    template: Self.calin.a,
                    expiresAt: protection.expiresAt,
                    effectFlags: protection.flags.rawValue
                ),
                Self.record("m2", sender: "bob", template: Self.calin.b),
            ]

            XCTAssertEqual(place(records).fusions["m2"]?.combination, Self.calin, "\(protection)")
        }
    }

    // MARK: - Une moitié non ouverte ne prend rien (#22976)

    /// La moitié voilée d'Alice, le complément de Bob, puis une autre première moitié, de Carol, posée dessous.
    private static func veiledHalfThenItsComplementThenAnother(protecting flags: MessageEffectFlags) -> [MessageRecord] {
        [
            record("m1", sender: "alice", template: calin.a, serverId: "s1", effectFlags: flags.rawValue),
            record("m2", sender: "bob", template: calin.b, serverId: "s2", replyTo: "s1"),
            record("m3", sender: "carol", template: calin.a, serverId: "s3"),
        ]
    }

    func test_place_aHalfNotYetOpened_takesNothing_soItsComplementJoinsAnother() {
        let records = Self.veiledHalfThenItsComplementThenAnother(protecting: .blurred)

        let placement = place(records, openings: Self.reader("dave"))

        XCTAssertEqual(placement.fusions.keys.sorted(), ["m3"], "pour qui n'a pas levé le voile, la moitié de Bob est restée seule")
        XCTAssertEqual(placement.fusions["m3"]?.partnerLocalId, "m2")
        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m3"])
        XCTAssertEqual(placement.absorbedServerIds, ["s2": "m3"])
    }

    func test_place_liftingTheVeil_replaysThePairing() {
        let records = Self.veiledHalfThenItsComplementThenAnother(protecting: .blurred)

        let placement = place(records, openings: Self.reader("dave", revealed: ["s1"]))

        XCTAssertEqual(placement.fusions.keys.sorted(), ["m2"], "le voile levé, Bob a complété Alice, et Carol attend")
        XCTAssertEqual(placement.fusions["m2"]?.partnerLocalId, "m1")
        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2", "m3"])
        XCTAssertTrue(placement.absorbedServerIds.isEmpty)
    }

    func test_place_theAuthorOfTheVeiledHalf_readsTheFusionTheOthersDoNotYet() {
        let records = Self.veiledHalfThenItsComplementThenAnother(protecting: .blurred)

        XCTAssertEqual(place(records, openings: Self.reader("alice")).fusions.keys.sorted(), ["m2"])
        XCTAssertEqual(place(records, openings: Self.reader("carol")).fusions.keys.sorted(), ["m3"])
    }

    func test_place_aVeiledCompletingHalf_takesNothingEither() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
            Self.record(
                "m2", sender: "bob", template: Self.calin.b, serverId: "s2",
                effectFlags: MessageEffectFlags.blurred.rawValue),
            Self.record("m3", sender: "carol", template: Self.calin.b, serverId: "s3", replyTo: "s1"),
        ]

        let veiled = place(records, openings: Self.reader("dave"))
        let lifted = place(records, openings: Self.reader("dave", revealed: ["s2"]))

        XCTAssertEqual(veiled.fusions.keys.sorted(), ["m3"], "sous son voile, la moitié de Bob n'a pas pris celle d'Alice")
        XCTAssertEqual(veiled.displayed.map(\.localId), ["m1", "m2", "m3"], "complétée de loin, la moitié d'Alice reste à sa place")
        XCTAssertEqual(lifted.fusions.keys.sorted(), ["m2"])
        XCTAssertEqual(lifted.displayed.map(\.localId), ["m2", "m3"])
    }

    func test_place_aViewOnceHalf_takesNothing_forAnyone_itsAuthorIncluded() {
        let unopened = Self.veiledHalfThenItsComplementThenAnother(protecting: .viewOnce)
        let consumed = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1", viewOnceOpenedAt: Self.t0),
            Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2", replyTo: "s1"),
            Self.record("m3", sender: "carol", template: Self.calin.a, serverId: "s3"),
        ]
        for (label, records) in [("non ouverte", unopened), ("consommée", consumed)] {
            for viewer in ["alice", "dave"] {
                let placement = place(records, openings: Self.reader(viewer, revealed: ["s1", "m1"]))

                XCTAssertEqual(placement.fusions.keys.sorted(), ["m3"], "\(label), lue par \(viewer)")
                XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m3"], "\(label), lue par \(viewer)")
            }
        }
    }

    func test_place_aMessageNobodyHereHasOpened_behavesLikeAnOrdinaryOne() {
        let veiled = Self.veiledHalfThenItsComplementThenAnother(protecting: .blurred)
        let ordinary = [
            Self.record("m1", sender: "alice", template: "cat.fait-main.jeune-tkt", serverId: "s1"),
            veiled[1],
            veiled[2],
        ]

        let behindTheVeil = place(veiled, openings: Self.reader("dave"))
        let withoutAnyHalf = place(ordinary, openings: Self.reader("dave"))

        XCTAssertEqual(behindTheVeil.fusions, withoutAnyHalf.fusions, "rien dans le fil ne dit que le message voilé est une moitié")
        XCTAssertEqual(behindTheVeil.displayed.map(\.localId), withoutAnyHalf.displayed.map(\.localId))
        XCTAssertEqual(behindTheVeil.absorbedServerIds, withoutAnyHalf.absorbedServerIds)
    }

    /// L'état que la production fabrique : une réponse à un message flouté part floutée (la contagion, #8557).
    /// La moitié floutée d'Alice, le complément de Bob flouté lui aussi, puis une autre première moitié, de Carol.
    private static func veiledHalfThenItsContaminatedComplementThenAnother() -> [MessageRecord] {
        let blurred = MessageEffectFlags.blurred.rawValue
        return [
            record("m1", sender: "alice", template: calin.a, serverId: "s1", effectFlags: blurred),
            record("m2", sender: "bob", template: calin.b, serverId: "s2", replyTo: "s1", effectFlags: blurred),
            record("m3", sender: "carol", template: calin.a, serverId: "s3"),
        ]
    }

    func test_place_aContaminatedComplement_withNothingLifted_leavesTheWindowUntouched() {
        let records = Self.veiledHalfThenItsContaminatedComplementThenAnother()

        let placement = place(records, openings: Self.reader("dave"))

        XCTAssertTrue(placement.fusions.isEmpty, "deux voiles : ni l'un ni l'autre n'est une moitié pour ce lecteur")
        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2", "m3"])
        XCTAssertTrue(placement.absorbedServerIds.isEmpty)
    }

    func test_place_aContaminatedComplement_liftedAlone_joinsTheNextHalf_andKeepsItsRow() {
        let records = Self.veiledHalfThenItsContaminatedComplementThenAnother()

        let placement = place(records, openings: Self.reader("dave", revealed: ["s2"]))

        XCTAssertEqual(placement.fusions.keys.sorted(), ["m3"], "le flou d'Alice n'est pas levé : Bob est seul, Carol le rejoint")
        XCTAssertEqual(placement.fusions["m3"]?.partnerLocalId, "m2")
        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2", "m3"], "flouté, le sticker de Bob garde sa ligne")
        XCTAssertTrue(placement.absorbedServerIds.isEmpty)
    }

    func test_place_aContaminatedComplement_withBothLifted_completesTheFirstHalf() {
        let records = Self.veiledHalfThenItsContaminatedComplementThenAnother()

        let placement = place(records, openings: Self.reader("dave", revealed: ["s1", "s2"]))

        XCTAssertEqual(placement.fusions.keys.sorted(), ["m2"])
        XCTAssertEqual(placement.fusions["m2"]?.partnerLocalId, "m1")
        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2", "m3"])
        XCTAssertTrue(placement.absorbedServerIds.isEmpty)
    }

    func test_place_aVeiledHalf_wherever_itStands_behavesLikeAnOrdinaryStickerUnderTheSameVeil() {
        let blurred = MessageEffectFlags.blurred.rawValue
        let ordinary = "cat.fait-main.jeune-tkt"
        let windows: [(label: String, veiledAt: Int, records: [MessageRecord])] = [
            ("la plus ancienne, citée", 0, [
                Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1", effectFlags: blurred),
                Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2", replyTo: "s1"),
                Self.record("m3", sender: "carol", template: Self.calin.a, serverId: "s3"),
            ]),
            ("la plus ancienne, complétée juste dessous sans réponse", 0, [
                Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1", effectFlags: blurred),
                Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2"),
            ]),
            ("celle qui complète, juste dessous", 1, [
                Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
                Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2", effectFlags: blurred),
                Self.record("m3", sender: "carol", template: Self.calin.b, serverId: "s3", replyTo: "s1"),
            ]),
            ("celle qui complète, en réponse", 1, [
                Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"),
                Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2", replyTo: "s1", effectFlags: blurred),
            ]),
        ]
        for window in windows {
            let veiled = window.records[window.veiledAt]
            let stand = Self.record(
                veiled.localId, sender: veiled.senderId, template: ordinary, serverId: veiled.serverId,
                replyTo: veiled.replyToId, effectFlags: blurred)
            let withoutTheHalf = window.records.enumerated().map { $0.offset == window.veiledAt ? stand : $0.element }

            let behindTheVeil = place(window.records, openings: Self.reader("dave"))
            let ordinaryWindow = place(withoutTheHalf, openings: Self.reader("dave"))

            XCTAssertEqual(behindTheVeil.fusions, ordinaryWindow.fusions, window.label)
            XCTAssertEqual(behindTheVeil.displayed.map(\.localId), ordinaryWindow.displayed.map(\.localId), window.label)
            XCTAssertEqual(behindTheVeil.absorbedServerIds, ordinaryWindow.absorbedServerIds, window.label)
        }
    }

    func test_place_aHalfWhosePiecesCannotBeRead_isNeverPlayedForTwo() {
        let records = [
            Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1", attachmentsJson: "pas du json"),
            Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2"),
        ]

        let placement = place(records, openings: Self.reader("alice", revealed: ["s1", "m1"]))

        XCTAssertTrue(StickerHalfOpenings.Half(record: records[0]).holdsViewOnce, "on ne peut pas dire qu'aucune pièce n'est protégée")
        XCTAssertTrue(records[0].keepsItsRowWhenFused)
        XCTAssertTrue(placement.fusions.isEmpty)
        XCTAssertEqual(placement.displayed.map(\.localId), ["m1", "m2"])
    }

    func test_declaredProtections_withoutPieces_orWithNone_readsTheMessageAlone() {
        let withoutPieces = Self.record("m1", sender: "alice", template: Self.calin.a)
        let withEmptyPieces = Self.record("m1", sender: "alice", template: Self.calin.a, attachmentsJson: "")
        let withNoPiece = Self.record("m1", sender: "alice", template: Self.calin.a, attachmentsJson: "[]")

        XCTAssertTrue(withoutPieces.declaredProtections.isEmpty)
        XCTAssertTrue(withEmptyPieces.declaredProtections.isEmpty)
        XCTAssertTrue(withNoPiece.declaredProtections.isEmpty)
    }

    func test_halfOfARecord_readsWhatTheOpeningsRuleNeeds() {
        let plain = StickerHalfOpenings.Half(record: Self.record("m1", sender: "alice", template: Self.calin.a, serverId: "s1"))
        let pending = StickerHalfOpenings.Half(record: Self.record("m1", sender: "alice", template: Self.calin.a))
        let deleted = StickerHalfOpenings.Half(
            record: Self.record("m1", sender: "alice", template: Self.calin.a, deletedAt: Self.t0))
        let protected = StickerHalfOpenings.Half(
            record: Self.record(
                "m1", sender: "alice", template: Self.calin.a,
                effectFlags: MessageEffectFlags([.blurred, .viewOnce]).rawValue))

        XCTAssertEqual(
            plain,
            StickerHalfOpenings.Half(ids: ["s1", "m1"], senderId: "alice", isDeleted: false, holdsViewOnce: false, isBlurred: false)
        )
        XCTAssertEqual(pending.ids, ["m1"])
        XCTAssertTrue(deleted.isDeleted)
        XCTAssertTrue(protected.holdsViewOnce)
        XCTAssertTrue(protected.isBlurred)
    }

    func test_halfOfARecord_aProtectedPieceProtectsTheHalf_byItsFieldOrByItsFlagsAlone() {
        let pieces: [(json: String, blurred: Bool, viewOnce: Bool)] = [
            (#"[{"id":"a1","isBlurred":true}]"#, true, false),
            (#"[{"id":"a1","effectFlags":2}]"#, true, false),
            (#"[{"id":"a1","isViewOnce":true}]"#, false, true),
            (#"[{"id":"a1","effectFlags":4}]"#, false, true),
            (#"[{"id":"a1"},{"id":"a2","effectFlags":6}]"#, true, true),
            (#"[{"id":"a1","isBlurred":false,"isViewOnce":false,"effectFlags":256}]"#, false, false),
            (#"[{"id":"a1"}]"#, false, false),
        ]
        for piece in pieces {
            let half = StickerHalfOpenings.Half(
                record: Self.record("m1", sender: "alice", template: Self.calin.a, attachmentsJson: piece.json))

            XCTAssertEqual(half.isBlurred, piece.blurred, piece.json)
            XCTAssertEqual(half.holdsViewOnce, piece.viewOnce, piece.json)
        }
    }

    func test_place_aHalfWhosePieceIsViewOnceByItsFlagsAlone_neverFuses() {
        let records = [
            Self.record(
                "m1", sender: "alice", template: Self.calin.a, serverId: "s1",
                attachmentsJson: #"[{"id":"a1","effectFlags":4}]"#),
            Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2"),
        ]

        XCTAssertTrue(place(records, openings: Self.reader("carol", revealed: ["s1", "m1"])).fusions.isEmpty)
        XCTAssertTrue(place(records, openings: Self.reader("alice")).fusions.isEmpty)
    }

    func test_place_aHalfWhosePieceIsBlurred_waitsForItsRevealToo() {
        let records = [
            Self.record(
                "m1", sender: "alice", template: Self.calin.a, serverId: "s1",
                attachmentsJson: #"[{"id":"a1","isBlurred":true}]"#),
            Self.record("m2", sender: "bob", template: Self.calin.b, serverId: "s2"),
        ]

        XCTAssertTrue(place(records, openings: Self.reader("carol")).fusions.isEmpty)
        XCTAssertEqual(
            place(records, openings: Self.reader("carol", revealed: ["s1"])).fusions["m2"]?.combination, Self.calin)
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
