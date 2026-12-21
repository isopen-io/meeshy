// apps/ios/MeeshyTests/Unit/Views/MessageListStickerFusionTests.swift

import XCTest
import GRDB
import UIKit
@testable import Meeshy
@testable import MeeshySDK

/// **#22858 — deux moitiés de sticker réunies tiennent sur UNE ligne du fil.**
///
/// La préparation de la liste retire la moitié absorbée et marque la ligne qui porte la fusion ; l'empreinte
/// bouge avec tout ce que la loi d'appariement lit, et avec rien d'autre ; le contrôleur pose la fusion sur le
/// message au moment de dessiner sa ligne, et redessine la ligne quand c'est l'AUTRE moitié qui change.
///
/// **#22947 — une moitié protégée se réunit une fois ouverte par le lecteur**, sans quitter sa ligne ; une moitié
/// ordinaire absorbée garde ce que sa ligne lui devait : être comptée comme vue.
@MainActor
final class MessageListStickerFusionTests: XCTestCase {

    // MARK: - Harnais

    private static let calin = StickerCombination(
        key: "calin",
        a: "cat.animes.duo-calin-a",
        b: "cat.animes.duo-calin-b",
        fusion: "cat.animes.duo-calin"
    )
    private static let table = StickerCombinationTable([calin])
    private static let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Paris")!
        return calendar
    }

    private static func record(
        _ localId: String,
        sender: String,
        name: String? = nil,
        template: String? = nil,
        serverId: String? = nil,
        replyTo: String? = nil,
        after seconds: TimeInterval = 0,
        deletedAt: Date? = nil,
        effectFlags: UInt32 = 0,
        changeVersion: Int64 = 0
    ) -> MessageRecord {
        MessageRecord(
            localId: localId, serverId: serverId,
            conversationId: "c1", senderId: sender,
            content: template == nil ? "Bonjour" : nil, originalLanguage: "fr",
            messageType: template == nil ? "text" : "image", messageSource: "user", contentType: "text",
            state: .sent, retryCount: 0, lastError: nil,
            isEncrypted: false, encryptionMode: nil, encryptedPayload: nil,
            replyToId: replyTo, storyReplyToId: nil,
            forwardedFromId: nil, forwardedFromConversationId: nil,
            replyToJson: nil, forwardedFromJson: nil,
            expiresAt: nil, effectFlags: effectFlags,
            maxViewOnceCount: nil, viewOnceCount: 0,
            isEdited: false, editedAt: nil, deletedAt: deletedAt,
            pinnedAt: nil, pinnedBy: nil,
            senderName: name, senderUsername: nil,
            senderColor: nil, senderAvatarURL: nil,
            deliveredCount: 1, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil,
            createdAt: t0.addingTimeInterval(seconds), sentAt: nil,
            deliveredAt: nil, readAt: nil, updatedAt: t0.addingTimeInterval(seconds),
            attachmentsJson: nil, reactionsJson: nil,
            reactionCount: 0, currentUserReactionsJson: nil,
            mentionedUsersJson: nil,
            cachedBubbleWidth: nil, cachedBubbleHeight: nil,
            cachedLastLineWidth: nil, cachedLineCount: nil,
            cachedTimestampInline: nil,
            layoutVersion: 0, layoutMaxWidth: nil,
            changeVersion: changeVersion,
            stickerJson: template.map { "{\"templateId\":\"\($0)\",\"slots\":{}}" }
        )
    }

    private static func twoHalves() -> [MessageRecord] {
        [
            record("m1", sender: "alice", name: "Alice", template: calin.a, serverId: "s1"),
            record("m2", sender: "bob", name: "Bob", template: calin.b, serverId: "s2", after: 60),
        ]
    }

    private func prep(
        _ records: [MessageRecord],
        table: StickerCombinationTable = MessageListStickerFusionTests.table,
        openings: StickerHalfOpenings = .closed
    ) -> MessageListSnapshotPrep {
        MessageListSnapshotPrep(records: records, calendar: Self.calendar, combinations: table, openings: openings)
    }

    private func fingerprint(
        _ records: [MessageRecord],
        table: StickerCombinationTable = MessageListStickerFusionTests.table,
        openings: StickerHalfOpenings = .closed
    ) -> MessageListSnapshotPrep.Fingerprint {
        MessageListSnapshotPrep.Fingerprint(
            records: records, calendar: Self.calendar, combinations: table, openings: openings)
    }

    private static func reader(_ viewerId: String, revealed: Set<String> = []) -> StickerHalfOpenings {
        StickerHalfOpenings(viewerId: viewerId, revealedOnce: revealed)
    }

    /// Les deux moitiés, celle d'Alice floutée. Des identifiants à elles : la mémoire des flous levés est celle de
    /// la session, et un autre témoin a pu y noter un identifiant courant.
    private static func aVeiledHalfAndItsComplement() -> [MessageRecord] {
        [
            record(
                "voile-1", sender: "alice", name: "Alice", template: calin.a, serverId: "sv-22947-1",
                effectFlags: MessageEffectFlags.blurred.rawValue),
            record("voile-2", sender: "bob", name: "Bob", template: calin.b, serverId: "sv-22947-2", after: 60),
        ]
    }

    // MARK: - La préparation

    func test_prep_twoHalves_keepOneRow_thatCarriesTheFusion() {
        let prepared = prep(Self.twoHalves())

        XCTAssertEqual(prepared.messageItems, [.message(localId: "m2")])
        XCTAssertEqual(prepared.displayedRecords.map(\.localId), ["m2"])
        XCTAssertEqual(prepared.fusions["m2"]?.combination, Self.calin)
        XCTAssertEqual(prepared.fusions["m2"]?.partnerLocalId, "m1")
    }

    func test_prep_aCitationOfTheAbsorbedHalf_jumpsToTheFusion() {
        let prepared = prep(Self.twoHalves())

        XCTAssertEqual(prepared.serverIdToLocalId["s1"], "m2")
        XCTAssertEqual(prepared.serverIdToLocalId["s2"], "m2")
    }

    func test_prep_withoutTheTable_keepsBothRows() {
        let prepared = prep(Self.twoHalves(), table: .empty)

        XCTAssertEqual(prepared.messageItems, [.message(localId: "m2"), .message(localId: "m1")])
        XCTAssertTrue(prepared.fusions.isEmpty)
        XCTAssertEqual(prepared.serverIdToLocalId["s1"], "m1")
    }

    func test_prep_ordinaryWindow_isTheSameWithOrWithoutTheTable() {
        let records = [
            Self.record("m1", sender: "alice", serverId: "s1"),
            Self.record("m2", sender: "bob", template: "cat.animes.arc-en-ciel", serverId: "s2", after: 60),
        ]

        XCTAssertEqual(prep(records).bodyItems, prep(records, table: .empty).bodyItems)
        XCTAssertTrue(prep(records).fusions.isEmpty)
    }

    func test_prep_aBlurredHalf_joinsOnceThisReaderHasLiftedItsBlur() {
        let records = Self.aVeiledHalfAndItsComplement()

        let veiled = prep(records, openings: Self.reader("carol"))
        let lifted = prep(records, openings: Self.reader("carol", revealed: ["sv-22947-1"]))

        XCTAssertEqual(veiled.messageItems, [.message(localId: "voile-2"), .message(localId: "voile-1")])
        XCTAssertTrue(veiled.fusions.isEmpty)
        XCTAssertTrue(veiled.absorbedServerIds.isEmpty)
        XCTAssertEqual(
            lifted.messageItems, [.message(localId: "voile-2"), .message(localId: "voile-1")],
            "la moitié floutée garde sa ligne : c'est elle qui tient son voile"
        )
        XCTAssertEqual(lifted.fusions["voile-2"]?.combination, Self.calin)
        XCTAssertTrue(lifted.absorbedServerIds.isEmpty)
    }

    func test_prep_keepsWhereEachAbsorbedHalfWent() {
        XCTAssertEqual(prep(Self.twoHalves()).absorbedServerIds, ["s1": "m2"])
        XCTAssertTrue(prep(Self.twoHalves(), table: .empty).absorbedServerIds.isEmpty)
    }

    // MARK: - L'empreinte

    func test_fingerprint_withoutTheTable_isBlindToStickers() {
        var changed = Self.twoHalves()
        changed[1].stickerJson = "{\"templateId\":\"cat.animes.arc-en-ciel\",\"slots\":{}}"

        XCTAssertEqual(fingerprint(Self.twoHalves(), table: .empty), fingerprint(changed, table: .empty))
        XCTAssertEqual(fingerprint(Self.twoHalves(), table: .empty).pairingHash, 0)
    }

    func test_fingerprint_changesWhenTheTableArrives() {
        XCTAssertNotEqual(fingerprint(Self.twoHalves(), table: .empty), fingerprint(Self.twoHalves()))
    }

    func test_fingerprint_changesWithWhatThePairingLawReads() {
        let base = Self.twoHalves()
        var otherSticker = base
        otherSticker[1].stickerJson = "{\"templateId\":\"cat.animes.arc-en-ciel\",\"slots\":{}}"
        var erased = base
        erased[0].stickerJson = nil
        var otherSender = base
        otherSender[1].senderId = "alice"
        var otherTarget = base
        otherTarget[1].replyToId = "s0"
        var protected = base
        protected[1].effectFlags = MessageEffectFlags.viewOnce.rawValue
        var veiledPiece = base
        veiledPiece[1].attachmentsJson = Data(#"[{"id":"a1","isBlurred":true}]"#.utf8)
        var erasedMessage = base
        erasedMessage[0].deletedAt = Self.t0.addingTimeInterval(120)
        var expiring = base
        expiring[0].expiresAt = Self.t0.addingTimeInterval(3600)
        var timed = base
        timed[0].ephemeralDuration = 30
        var openedOnce = base
        openedOnce[0].viewOnceOpenedAt = Self.t0.addingTimeInterval(90)

        let changes = [
            otherSticker, erased, otherSender, otherTarget, protected, veiledPiece, erasedMessage,
            expiring, timed, openedOnce,
        ]
        for (index, changed) in changes.enumerated() {
            XCTAssertNotEqual(fingerprint(base), fingerprint(changed), "changement \(index)")
        }
    }

    func test_fingerprint_changesWithWhatThisReaderHasOpened() {
        let records = Self.aVeiledHalfAndItsComplement()
        let carol = fingerprint(records, openings: Self.reader("carol"))

        XCTAssertNotEqual(carol, fingerprint(records, openings: Self.reader("alice")), "l'auteur a toujours vu sa moitié")
        XCTAssertNotEqual(carol, fingerprint(records, openings: Self.reader("carol", revealed: ["sv-22947-1"])))
        XCTAssertNotEqual(carol, fingerprint(records, openings: Self.reader("carol", revealed: ["voile-1"])))
        XCTAssertEqual(
            carol,
            fingerprint(records, openings: Self.reader("carol", revealed: ["ailleurs"])),
            "un flou levé dans une autre conversation ne refait pas la préparation de celle-ci"
        )
    }

    func test_fingerprint_ignoresWhatThePairingLawDoesNotRead() {
        let base = Self.twoHalves()
        var bumped = base
        bumped[1].changeVersion = 9
        bumped[1].readCount = 4
        var decorated = base
        decorated[1].effectFlags = MessageEffectFlags.confetti.rawValue

        XCTAssertEqual(fingerprint(base), fingerprint(bumped))
        XCTAssertEqual(fingerprint(base), fingerprint(decorated))
    }

    // MARK: - Le contrôleur

    func test_controller_twoHalves_showOneRow_andTheMessageCarriesItsFusion() async throws {
        let vc = try await makeMountedSUT(records: Self.twoHalves(), table: Self.table)

        XCTAssertEqual(vc.dataSource.snapshot().itemIdentifiers.filter(Self.isMessage), [.message(localId: "m2")])

        let message = try XCTUnwrap(vc.store.domainMessage(for: "m2", currentUserId: "user_me"))
        let fusion = vc.stickerFusions.fusion(
            of: message, localId: "m2", prep: vc.lastSnapshotPrep, store: vc.store, viewerId: "user_me")

        XCTAssertEqual(fusion?.combination, Self.calin)
        XCTAssertEqual(fusion?.authorAName, "Alice")
        XCTAssertEqual(fusion?.authorBName, "Bob")
    }

    func test_controller_anOrdinaryRow_carriesNoFusion() async throws {
        let records = [Self.record("m1", sender: "alice", name: "Alice", template: Self.calin.a, serverId: "s1")]
        let vc = try await makeMountedSUT(records: records, table: Self.table)

        let message = try XCTUnwrap(vc.store.domainMessage(for: "m1", currentUserId: "user_me"))

        XCTAssertNil(vc.stickerFusions.fusion(
            of: message, localId: "m1", prep: vc.lastSnapshotPrep, store: vc.store, viewerId: "user_me"))
    }

    func test_controller_whenTheTableArrives_theHalvesJoin() async throws {
        let vc = try await makeMountedSUT(records: Self.twoHalves(), table: .empty)
        XCTAssertEqual(
            vc.dataSource.snapshot().itemIdentifiers.filter(Self.isMessage),
            [.message(localId: "m2"), .message(localId: "m1")]
        )

        XCTAssertTrue(vc.stickerFusions.adopt(Self.table))
        vc.applySnapshot()

        XCTAssertEqual(vc.dataSource.snapshot().itemIdentifiers.filter(Self.isMessage), [.message(localId: "m2")])
        XCTAssertEqual(vc.lastSnapshotPrep?.fusions["m2"]?.combination, Self.calin)
        XCTAssertTrue(vc.stickerFusions.pendingRows.isEmpty, "la ligne a été redessinée dans la même pose")
    }

    func test_controller_theSameTableTwice_rebuildsNothing() async throws {
        let vc = try await makeMountedSUT(records: Self.twoHalves(), table: Self.table)
        let builds = vc.snapshotPrepBuildsForTesting

        XCTAssertFalse(vc.stickerFusions.adopt(Self.table), "la même table n'appelle aucune pose")
        vc.update(isDark: true, accentColor: "#111111")

        XCTAssertEqual(vc.snapshotPrepBuildsForTesting, builds)
    }

    func test_controller_whenTheAbsorbedHalfIsDeleted_theFusionComesApart() async throws {
        let vc = try await makeMountedSUT(records: Self.twoHalves(), table: Self.table)
        var erased = try XCTUnwrap(vc.store.messages.first { $0.localId == "m1" })
        erased.stickerJson = nil
        erased.deletedAt = Self.t0.addingTimeInterval(120)
        erased.changeVersion += 1

        vc.store.apply(records: vc.store.messages.map { $0.localId == "m1" ? erased : $0 })
        vc.update(isDark: true, accentColor: "#111111")

        XCTAssertEqual(
            vc.dataSource.snapshot().itemIdentifiers.filter(Self.isMessage),
            [.message(localId: "m2"), .message(localId: "m1")]
        )
        XCTAssertNil(vc.lastSnapshotPrep?.fusions["m2"])
    }

    func test_controller_whenThisReaderLiftsTheBlurOfAHalf_theHalvesJoin() async throws {
        let vc = try await makeMountedSUT(records: Self.aVeiledHalfAndItsComplement(), table: Self.table)
        XCTAssertEqual(
            vc.dataSource.snapshot().itemIdentifiers.filter(Self.isMessage),
            [.message(localId: "voile-2"), .message(localId: "voile-1")],
            "sous son voile, la moitié reste à sa place"
        )

        XCTAssertTrue(vc.stickerFusions.adopt(revealed: ["sv-22947-1"]))
        vc.applySnapshot()

        XCTAssertEqual(
            vc.dataSource.snapshot().itemIdentifiers.filter(Self.isMessage),
            [.message(localId: "voile-2"), .message(localId: "voile-1")],
            "la moitié floutée garde sa ligne, celle qui la complète porte le sticker entier"
        )
        XCTAssertEqual(vc.lastSnapshotPrep?.fusions["voile-2"]?.combination, Self.calin)
        XCTAssertTrue(vc.stickerFusions.pendingRows.isEmpty, "la ligne a été redessinée dans la même pose")
    }

    func test_controller_theSameLiftedBlursTwice_rebuildNothing() async throws {
        let vc = try await makeMountedSUT(records: Self.aVeiledHalfAndItsComplement(), table: Self.table)
        XCTAssertTrue(vc.stickerFusions.adopt(revealed: ["sv-22947-1"]))
        vc.applySnapshot()
        let builds = vc.snapshotPrepBuildsForTesting

        XCTAssertFalse(vc.stickerFusions.adopt(revealed: ["sv-22947-1"]))
        vc.update(isDark: true, accentColor: "#111111")

        XCTAssertEqual(vc.snapshotPrepBuildsForTesting, builds)
    }

    // MARK: - Ce que la ligne d'une moitié absorbée lui devait (#22947)

    func test_seen_aProtectedHalf_isCountedByItsOwnRowOnly() {
        let fusions = MessageListStickerFusions()
        let prepared = prep(
            Self.aVeiledHalfAndItsComplement(), openings: Self.reader("carol", revealed: ["sv-22947-1"]))

        XCTAssertEqual(
            fusions.seen(["sv-22947-2"], prep: prepared), ["sv-22947-2"],
            "voir la fusion n'est pas voir la moitié protégée : sa ligne le dira"
        )
    }

    func test_seen_theFusedRow_alsoCountsTheHalfItAbsorbed() {
        let fusions = MessageListStickerFusions()
        let prepared = prep(Self.twoHalves())

        XCTAssertEqual(fusions.seen(["s2"], prep: prepared), ["s2", "s1"])
        XCTAssertEqual(fusions.seen(["s2", "s1"], prep: prepared), ["s2", "s1"], "déjà comptée : pas deux fois")
        XCTAssertEqual(fusions.seen([], prep: prepared), [])
    }

    func test_seen_anotherRow_countsOnlyItself() {
        let fusions = MessageListStickerFusions()
        let records = Self.twoHalves() + [Self.record("m3", sender: "carol", serverId: "s3", after: 120)]

        XCTAssertEqual(fusions.seen(["s3"], prep: prep(records)), ["s3"])
        XCTAssertEqual(fusions.seen(["s3", "s2"], prep: prep(records)), ["s3", "s2", "s1"])
    }

    func test_seen_withoutAnyFusion_leavesTheListAlone() {
        let fusions = MessageListStickerFusions()

        XCTAssertEqual(fusions.seen(["s1", "s2"], prep: prep(Self.twoHalves(), table: .empty)), ["s1", "s2"])
        XCTAssertEqual(fusions.seen(["s1"], prep: nil), ["s1"])
    }

    // MARK: - La citation de la ligne réunie

    private static func aHalfAndItsReply() -> [MessageRecord] {
        [
            record("m1", sender: "alice", name: "Alice", template: calin.a, serverId: "s1"),
            record("m2", sender: "bob", name: "Bob", template: calin.b, serverId: "s2", replyTo: "s1", after: 60),
        ]
    }

    func test_controller_aComplementSentAsAReply_carriesTheFusion_andNoLongerQuotesItsOwnHalf() async throws {
        let vc = try await makeMountedSUT(records: Self.aHalfAndItsReply(), table: Self.table)
        var message = try XCTUnwrap(vc.store.domainMessage(for: "m2", currentUserId: "user_me"))
        message.replyTo = ReplyReference(messageId: "s1", authorName: "Alice", previewText: "")

        vc.stickerFusions.pose(on: &message, localId: "m2", prep: vc.lastSnapshotPrep, store: vc.store, viewerId: "user_me")

        XCTAssertEqual(message.stickerFusion?.combination, Self.calin)
        XCTAssertNil(message.replyTo, "la citation mènerait à la ligne elle-même, qui montre déjà les deux moitiés")
    }

    func test_controller_withoutTheTable_theReplyKeepsItsQuote() async throws {
        let vc = try await makeMountedSUT(records: Self.aHalfAndItsReply(), table: .empty)
        var message = try XCTUnwrap(vc.store.domainMessage(for: "m2", currentUserId: "user_me"))
        let quote = ReplyReference(messageId: "s1", authorName: "Alice", previewText: "")
        message.replyTo = quote

        vc.stickerFusions.pose(on: &message, localId: "m2", prep: vc.lastSnapshotPrep, store: vc.store, viewerId: "user_me")

        XCTAssertNil(message.stickerFusion)
        XCTAssertEqual(message.replyTo, quote, "deux stickers séparés : la réponse se lit comme une réponse")
    }

    func test_controller_aHalfCompletedAtADistance_keepsItsQuote() async throws {
        let records = [
            Self.record("m1", sender: "alice", name: "Alice", template: Self.calin.a, serverId: "s1"),
            Self.record("m2", sender: "carol", name: "Carol", serverId: "s2", after: 30),
            Self.record("m3", sender: "bob", name: "Bob", template: Self.calin.b, serverId: "s3", replyTo: "s1", after: 60),
        ]
        let vc = try await makeMountedSUT(records: records, table: Self.table)
        var message = try XCTUnwrap(vc.store.domainMessage(for: "m3", currentUserId: "user_me"))
        let quote = ReplyReference(messageId: "s1", authorName: "Alice", previewText: "")
        message.replyTo = quote

        vc.stickerFusions.pose(on: &message, localId: "m3", prep: vc.lastSnapshotPrep, store: vc.store, viewerId: "user_me")

        XCTAssertEqual(message.stickerFusion?.combination, Self.calin)
        XCTAssertEqual(message.replyTo, quote, "la moitié est restée à sa place : la citation y mène")
    }

    // MARK: - Les lignes dont la fusion change

    private static func placed(partner: String) -> StickerFusionPlacement.Fusion {
        StickerFusionPlacement.Fusion(combination: calin, partnerLocalId: partner, authorAId: "alice", authorBId: "bob")
    }

    func test_pendingRows_joinTheReconfigure_onlyWhenAlreadyInTheSnapshot() {
        let fusions = MessageListStickerFusions()
        let present: Set<MessageListItem> = [.message(localId: "m2"), .message(localId: "m9")]
        fusions.note(from: [:], to: ["m2": Self.placed(partner: "m1"), "m7": Self.placed(partner: "m6")])

        XCTAssertEqual(fusions.pendingRows, ["m2", "m7"])
        XCTAssertEqual(fusions.rows(addedTo: [], previousItems: present), [.message(localId: "m2")])
        XCTAssertEqual(
            fusions.rows(addedTo: [.message(localId: "m2")], previousItems: present),
            [.message(localId: "m2")],
            "une ligne déjà à redessiner ne s'ajoute pas deux fois"
        )
    }

    /// Un report (geste en cours) ne solde rien : les lignes attendent la pose suivante, et s'accumulent.
    func test_pendingRows_waitUntilAPoseSettles() {
        let fusions = MessageListStickerFusions()
        fusions.note(from: [:], to: ["m2": Self.placed(partner: "m1")])
        fusions.note(from: ["m2": Self.placed(partner: "m1")], to: ["m2": Self.placed(partner: "m1"), "m5": Self.placed(partner: "m4")])

        XCTAssertEqual(fusions.pendingRows, ["m2", "m5"])

        fusions.settle()

        XCTAssertTrue(fusions.pendingRows.isEmpty)
    }

    func test_pendingRows_withNothingPending_leaveTheListAlone() {
        let fusions = MessageListStickerFusions()

        XCTAssertEqual(
            fusions.rows(addedTo: [.message(localId: "m1")], previousItems: [.message(localId: "m1")]),
            [.message(localId: "m1")]
        )
    }

    // MARK: - La table suivie

    func test_follow_readsTheTableAtOnce_thenCallsBackOnEachDifferentOne() async {
        let center = StickerCombinationCenter(store: FixedStore(stored: Self.table, fresh: .empty))
        let fusions = MessageListStickerFusions()
        var changes = 0

        fusions.follow(center, viewerId: "user_me") { changes += 1 }
        XCTAssertEqual(fusions.combinations, Self.table)
        XCTAssertEqual(changes, 0, "la table lue à l'abonnement n'est pas un changement")

        await center.adoptRevalidated()

        XCTAssertEqual(fusions.combinations, .empty)
        XCTAssertEqual(changes, 1)
    }

    func test_follow_readsTheLiftedBlursAtOnce_thenCallsBackOnEachNewOne() {
        let center = StickerCombinationCenter(store: FixedStore(stored: Self.table, fresh: nil))
        let reveals = BlurRevealMemory(currentAccountId: { "user_me" })
        reveals.note("s0")
        let fusions = MessageListStickerFusions()
        var changes = 0

        fusions.follow(center, reveals: reveals, viewerId: "user_me") { changes += 1 }
        XCTAssertEqual(fusions.revealedOnce, ["s0"])
        XCTAssertEqual(changes, 0, "les flous lus à l'abonnement ne sont pas un changement")

        reveals.note("s1")
        reveals.note("s1")

        XCTAssertEqual(changes, 1, "le même flou levé deux fois n'appelle qu'une pose")
        XCTAssertEqual(
            fusions.openings(viewerId: "user_me"),
            StickerHalfOpenings(viewerId: "user_me", revealedOnce: ["s0", "s1"])
        )
    }

    func test_follow_ignoresTheBlursAnotherAccountLifted() {
        let center = StickerCombinationCenter(store: FixedStore(stored: Self.table, fresh: nil))
        let account = AccountBox("autre_compte")
        let reveals = BlurRevealMemory(currentAccountId: { account.id })
        reveals.note("s0")
        let fusions = MessageListStickerFusions()
        var changes = 0

        fusions.follow(center, reveals: reveals, viewerId: "user_me") { changes += 1 }
        reveals.note("s1")

        XCTAssertTrue(fusions.revealedOnce.isEmpty, "ce qu'un autre compte a levé n'ouvre rien à celui-ci")
        XCTAssertEqual(changes, 0)

        account.id = "user_me"
        reveals.note("s1")

        XCTAssertEqual(fusions.revealedOnce, ["s1"])
        XCTAssertEqual(changes, 1)
    }

    private actor FixedStore: StickerCombinationStoreProviding {
        private let stored: StickerCombinationTable
        private let fresh: StickerCombinationTable?

        init(stored: StickerCombinationTable, fresh: StickerCombinationTable?) {
            self.stored = stored
            self.fresh = fresh
        }

        nonisolated func storedTable() -> StickerCombinationTable { stored }
        func revalidated() async -> StickerCombinationTable? { fresh }
    }

    // MARK: - Montage

    private static func isMessage(_ item: MessageListItem) -> Bool {
        if case .message = item { return true }
        return false
    }

    private func makeStore(records: [MessageRecord]) async throws -> MessageStore {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        try await pool.write { db in
            for record in records {
                try record.insert(db)
            }
        }
        let store = MessageStore(conversationId: "c1", persistence: MessagePersistenceActor(dbWriter: pool))
        await store.refreshFromDB()
        return store
    }

    private func makeMountedSUT(
        records: [MessageRecord],
        table: StickerCombinationTable
    ) async throws -> MessageListViewController {
        let store = try await makeStore(records: records)
        let vc = MessageListViewController(
            store: store,
            currentUserId: "user_me",
            accentColor: "#6366F1",
            isDirect: false,
            isDark: false,
            router: Router(),
            storyViewModel: StoryViewModel(),
            statusViewModel: StatusViewModel(),
            conversationListViewModel: ConversationListViewModel()
        )
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = vc
        window.makeKeyAndVisible()
        vc.view.layoutIfNeeded()
        vc.stopSeenTracking()
        if vc.stickerFusions.adopt(table) {
            vc.applySnapshot()
        }
        return vc
    }
}

/// Le compte connecté, que le témoin change en cours de route.
@MainActor
private final class AccountBox {
    var id: String?
    init(_ id: String?) { self.id = id }
}
