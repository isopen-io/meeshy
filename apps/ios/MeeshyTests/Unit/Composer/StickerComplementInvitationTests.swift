import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// **#22810 — l'invitation à compléter la moitié qu'une autre personne a laissée ouverte.**
///
/// `docs/product/stickers-a-deux.md` : la feuille pose en premier les stickers qui complètent la moitié la plus
/// récente d'une AUTRE personne. Un message supprimé ne se joue pas à deux, ici comme dans le fil.
///
/// **#22947 — une moitié que ce lecteur n'a pas ouverte ne fait rien proposer.** Floutée, elle invite dès que le
/// flou a été levé une fois ; à vue unique, jamais ; éphémère, tant qu'elle vit.
///
/// **#22976 — et elle ne prend rien.** Son complément reste proposé, et elle ne cache pas la moitié ouverte qui la
/// précède : la feuille se tient comme si le message voilé était ordinaire.
@MainActor
final class StickerComplementInvitationTests: XCTestCase {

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
    private static let viewer = "user_me"

    private static func message(
        _ id: String,
        sender: String,
        template: String? = nil,
        replyTo: String? = nil,
        deletedAt: Date? = nil,
        expiresAt: Date? = nil,
        effects: MessageEffects = .none
    ) -> MeeshyMessage {
        MeeshyMessage(
            id: id, conversationId: "c1", senderId: sender, content: template == nil ? "bla" : "",
            deletedAt: deletedAt, replyToId: replyTo, expiresAt: expiresAt, effects: effects,
            sticker: template.map { MessageSticker(templateId: $0) })
    }

    private static func texts(_ count: Int, sender: String = viewer) -> [MeeshyMessage] {
        (0..<count).map { message("t\($0)", sender: sender) }
    }

    private static func invitation(
        in messages: [MeeshyMessage],
        table: StickerCombinationTable = table,
        viewer: String = viewer,
        revealedOnce: Set<String> = []
    ) -> StickerComplementInvitation? {
        StickerComplementInvitation.awaited(
            in: messages, combinations: table, viewerId: viewer, revealedOnce: revealedOnce)
    }

    // MARK: - L'invitation

    func test_awaited_anotherPersonsOpenHalf_invitesToCompleteIt() {
        let found = Self.invitation(in: [Self.message("m1", sender: "alice", template: Self.calin.a)])

        XCTAssertEqual(found?.messageId, "m1")
    }

    func test_awaited_aHalfThatCompletesSeveralWays_listsEveryComplement_inTableOrder() {
        let found = Self.invitation(in: [Self.message("m1", sender: "alice", template: Self.calin.a)])

        XCTAssertEqual(
            found?.templateIds, [Self.calin.b, Self.ours.b],
            "la moitié du catalogue se complète par celle du catalogue ET par celle d'un créateur")
    }

    func test_awaited_theOtherHalf_invitesToTheFirstOne() {
        let found = Self.invitation(in: [Self.message("m1", sender: "alice", template: Self.calin.b)])

        XCTAssertEqual(found, StickerComplementInvitation(messageId: "m1", templateIds: [Self.calin.a]))
    }

    func test_awaited_theMostRecentOpenHalfWins() {
        let found = Self.invitation(in: [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: Self.viewer),
            Self.message("m3", sender: "bob", template: Self.calin.b),
        ])

        XCTAssertEqual(found, StickerComplementInvitation(messageId: "m3", templateIds: [Self.calin.a]))
    }

    func test_awaited_aMessageInBetween_doesNotCloseTheInvitation() {
        let found = Self.invitation(
            in: [Self.message("m1", sender: "alice", template: Self.calin.a)] + Self.texts(3, sender: "alice"))

        XCTAssertEqual(found?.messageId, "m1")
    }

    // MARK: - Ce qui n'invite pas

    func test_awaited_myOwnHalf_invitesNobodyHere() {
        XCTAssertNil(Self.invitation(in: [Self.message("m1", sender: Self.viewer, template: Self.calin.a)]))
    }

    func test_awaited_aPairAlreadyCompleted_invitesNoMore() {
        let byMe = [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: Self.viewer, template: Self.calin.b),
        ]
        let bySomeoneElse = [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: "bob", template: Self.calin.b),
        ]

        XCTAssertNil(Self.invitation(in: byMe))
        XCTAssertNil(Self.invitation(in: bySomeoneElse))
    }

    func test_awaited_aHalfCompletedByAReplyFurtherDown_invitesNoMore() {
        let messages = [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: "alice"),
            Self.message("m3", sender: "bob", template: Self.calin.b, replyTo: "m1"),
        ]

        XCTAssertNil(Self.invitation(in: messages))
    }

    func test_awaited_aConversationWithoutAnySticker_invitesNothing() {
        XCTAssertNil(Self.invitation(in: Self.texts(4, sender: "alice")))
        XCTAssertNil(Self.invitation(in: []))
    }

    func test_awaited_anOrdinarySticker_invitesNothing() {
        XCTAssertNil(Self.invitation(in: [Self.message("m1", sender: "alice", template: "cat.fait-main.jeune-tkt")]))
    }

    func test_awaited_aDeletedHalf_invitesNothing() {
        let deleted = Self.message("m1", sender: "alice", template: Self.calin.a, deletedAt: Date(timeIntervalSince1970: 1_800_000_000))

        XCTAssertNil(Self.invitation(in: [deleted]))
    }

    // MARK: - Les moitiés protégées (#22947)

    func test_awaited_aViewOnceHalf_invitesNothing_evenNotedAsRevealed() {
        let viewOnce = Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .viewOnce))

        XCTAssertNil(Self.invitation(in: [viewOnce]))
        XCTAssertNil(Self.invitation(in: [viewOnce], revealedOnce: ["m1"]))
    }

    func test_awaited_aBlurredHalf_invitesOnlyOnceItsBlurWasLifted() {
        let blurred = Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .blurred))

        XCTAssertNil(Self.invitation(in: [blurred]), "la proposition dirait ce que le voile cache")
        XCTAssertNil(Self.invitation(in: [blurred], revealedOnce: ["m9"]))
        XCTAssertEqual(Self.invitation(in: [blurred], revealedOnce: ["m1"])?.messageId, "m1")
    }

    func test_awaited_aLivingEphemeralHalf_invites() {
        let expiring = Self.message(
            "m1", sender: "alice", template: Self.calin.a, expiresAt: Date(timeIntervalSince1970: 4_000_000_000))
        let ephemeral = Self.message(
            "m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .ephemeral, ephemeralDuration: 3600))

        XCTAssertEqual(Self.invitation(in: [expiring])?.messageId, "m1")
        XCTAssertEqual(Self.invitation(in: [ephemeral])?.messageId, "m1")
    }

    // MARK: - Une moitié non ouverte ne prend rien (#22976)

    func test_awaited_anUnopenedHalf_noLongerHidesTheOlderOneBehindIt() {
        let messages = [
            Self.message("m1", sender: "alice", template: Self.calin.a),
            Self.message("m2", sender: "bob", template: Self.ours.b, effects: MessageEffects(flags: .blurred)),
        ]

        XCTAssertEqual(
            Self.invitation(in: messages),
            StickerComplementInvitation(messageId: "m1", templateIds: [Self.calin.b, Self.ours.b]),
            "sous son voile, la moitié de Bob n'a rien pris : celle d'Alice attend toujours")
        XCTAssertNil(Self.invitation(in: messages, revealedOnce: ["m2"]), "le voile levé, Bob a complété Alice")
    }

    func test_awaited_theComplementOfAVeiledHalf_staysProposed_untilTheVeilIsLifted() {
        let messages = [
            Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .blurred)),
            Self.message("m2", sender: "bob", template: Self.calin.b, replyTo: "m1"),
        ]

        XCTAssertEqual(
            Self.invitation(in: messages),
            StickerComplementInvitation(messageId: "m2", templateIds: [Self.calin.a]),
            "la moitié de Bob est seule pour qui n'a pas levé le voile : elle se propose comme une autre")
        XCTAssertNil(Self.invitation(in: messages, revealedOnce: ["m1"]))
    }

    func test_awaited_theComplementOfAViewOnceHalf_staysProposed_whateverWasNoted() {
        let messages = [
            Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .viewOnce)),
            Self.message("m2", sender: "bob", template: Self.calin.b, replyTo: "m1"),
        ]

        XCTAssertEqual(Self.invitation(in: messages)?.messageId, "m2")
        XCTAssertEqual(Self.invitation(in: messages, revealedOnce: ["m1"])?.messageId, "m2")
    }

    func test_awaited_aVeiledMessage_invitesExactlyLikeAnOrdinaryOne() {
        let veiled = [
            Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .blurred)),
            Self.message("m2", sender: "bob", template: Self.calin.b, replyTo: "m1"),
        ]
        let ordinary = [
            Self.message("m1", sender: "alice", template: "cat.fait-main.jeune-tkt"),
            veiled[1],
        ]

        XCTAssertEqual(
            Self.invitation(in: veiled), Self.invitation(in: ordinary),
            "rien dans la feuille ne dit que le message voilé est une moitié")
    }

    func test_living_dropsAnEphemeralWhoseTimeIsUp_andKeepsTheOthers() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let ledger = FakeEphemeralLedger(receptions: ["m2": now.addingTimeInterval(-7200), "m3": now.addingTimeInterval(-60)])
        let ordinary = Self.message("m1", sender: "alice", template: Self.calin.a)
        let elapsed = Self.message(
            "m2", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .ephemeral, ephemeralDuration: 3600))
        let alive = Self.message(
            "m3", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .ephemeral, ephemeralDuration: 3600))
        let served = Self.message("m4", sender: "alice", template: Self.calin.a, expiresAt: now.addingTimeInterval(-1))

        let living = ConversationStickerCatalogue.living([ordinary, elapsed, alive, served], ledger: ledger, now: now)

        XCTAssertEqual(living.map(\.id), ["m1", "m3"])
    }

    func test_awaited_anAppearanceEffect_doesNotProtectTheHalf() {
        let confetti = Self.message("m1", sender: "alice", template: Self.calin.a, effects: MessageEffects(flags: .confetti))

        XCTAssertEqual(Self.invitation(in: [confetti])?.messageId, "m1")
    }

    func test_awaited_withoutACombinationTable_invitesNothing() {
        let messages = [Self.message("m1", sender: "alice", template: Self.calin.a)]

        XCTAssertNil(Self.invitation(in: messages, table: StickerCombinationTable([])))
    }

    func test_awaited_withoutAViewer_invitesNothing() {
        let messages = [Self.message("m1", sender: "alice", template: Self.calin.a)]

        XCTAssertNil(Self.invitation(in: messages, viewer: ""))
    }

    // MARK: - La portée

    func test_awaited_aHalfWithinTheLastEightMessages_stillInvites() {
        let messages = [Self.message("m1", sender: "alice", template: Self.calin.a)] + Self.texts(7)

        XCTAssertEqual(Self.invitation(in: messages)?.messageId, "m1")
    }

    func test_awaited_aHalfBeyondTheLastEightMessages_invitesNoMore() {
        let messages = [Self.message("m1", sender: "alice", template: Self.calin.a)] + Self.texts(8)

        XCTAssertNil(Self.invitation(in: messages))
        XCTAssertEqual(StickerPairingLaw.defaultReach, 8)
    }

    // MARK: - Où attend le complément (#22861)

    func test_completesFromTheCatalogue_onlyWhenACatalogueStickerCompletes() {
        let mixed = StickerComplementInvitation(
            messageId: "m1", templateIds: ["pack.ours.calin-b", "cat.animes.duo-calin-b"])
        let creatorOnly = StickerComplementInvitation(messageId: "m1", templateIds: ["pack.ours.calin-b"])

        XCTAssertTrue(mixed.completesFromTheCatalogue)
        XCTAssertFalse(creatorOnly.completesFromTheCatalogue)
    }

    /// Le complément d'une moitié de créateur attend dans SON pack : la feuille ouvre le premier pack, dans
    /// l'ordre de la table, que ce lecteur a installé, avec les clés de ses compléments.
    func test_packComplements_namesTheFirstInstalledPackAndItsKeys() {
        let invitation = StickerComplementInvitation(
            messageId: "m1",
            templateIds: ["pack.chats.ronron-b", "pack.ours.calin-b", "cat.animes.duo-calin-b", "pack.ours.calin-c"])
        let ours = StickerPack(slug: "ours", name: "Ours")
        let chats = StickerPack(slug: "chats", name: "Chats")

        XCTAssertEqual(invitation.packComplements(installed: [ours]),
                       StickerPackComplements(slug: "ours", keys: ["calin-b", "calin-c"]))
        XCTAssertEqual(invitation.packComplements(installed: [ours, chats]),
                       StickerPackComplements(slug: "chats", keys: ["ronron-b"]))
    }

    func test_packComplements_withoutAnInstalledPack_opensNothing() {
        let invitation = StickerComplementInvitation(
            messageId: "m1", templateIds: ["pack.ours.calin-b", "cat.animes.duo-calin-b"])

        XCTAssertNil(invitation.packComplements(installed: []))
        XCTAssertNil(invitation.packComplements(installed: nil))
        XCTAssertNil(invitation.packComplements(installed: [StickerPack(slug: "chats", name: "Chats")]))
    }

    // MARK: - #23049 — le complément attend dans un pack que ce lecteur n'a pas

    /// Aucune page de ce lecteur ne propose le complément : le pack à aller chercher est le premier de la table.
    func test_missingPack_whenNoPageOffersTheComplement_namesTheFirstPackOfTheTable() {
        let invitation = StickerComplementInvitation(
            messageId: "m1", templateIds: ["pack.ours.calin-b", "pack.chats.ronron-b"])

        XCTAssertEqual(invitation.missingPack(installed: []), "ours")
        XCTAssertEqual(invitation.missingPack(installed: [StickerPack(slug: "lapins", name: "Lapins")]), "ours")
    }

    /// Un pack installé propose le complément, même s'il n'est pas le premier de la table : la feuille s'ouvre
    /// sur lui, il n'y a rien à aller chercher.
    func test_missingPack_whenAnInstalledPackOffersTheComplement_isNil() {
        let invitation = StickerComplementInvitation(
            messageId: "m1", templateIds: ["pack.ours.calin-b", "pack.chats.ronron-b"])

        XCTAssertNil(invitation.missingPack(installed: [StickerPack(slug: "chats", name: "Chats")]))
    }

    /// Le catalogue Meeshy passe devant : sa page propose déjà un complément à ce lecteur.
    func test_missingPack_whenTheCatalogueOffersTheComplement_isNil() {
        let invitation = StickerComplementInvitation(
            messageId: "m1", templateIds: ["pack.ours.calin-b", "cat.animes.duo-calin-b"])

        XCTAssertNil(invitation.missingPack(installed: []))
    }

    /// Tant que les packs installés ne sont pas connus, la feuille ne dit pas « vous ne l'avez pas ».
    func test_missingPack_beforeInstalledPacksAreKnown_isNil() {
        let invitation = StickerComplementInvitation(messageId: "m1", templateIds: ["pack.ours.calin-b"])

        XCTAssertNil(invitation.missingPack(installed: nil))
    }

    func test_missingPack_withoutAPackComplement_isNil() {
        let invitation = StickerComplementInvitation(messageId: "m1", templateIds: ["mee-coucou"])

        XCTAssertNil(invitation.missingPack(installed: []))
    }

    /// La ligne ne paraît que là où la feuille mène à la vitrine : ailleurs, elle serait une porte sur rien.
    func test_missingComplementPack_onlyWhereTheSheetLeadsToTheVitrine() {
        let invitation = StickerComplementInvitation(messageId: "m1", templateIds: ["pack.ours.calin-b"])
        let conversation = StickerSheetDestination(diesCut: true, leadsToVitrine: true) { _ in }
        let scene = StickerSheetDestination(diesCut: false) { _ in }

        XCTAssertEqual(conversation.missingComplementPack(for: invitation, installed: []), "ours")
        XCTAssertNil(scene.missingComplementPack(for: invitation, installed: []))
        XCTAssertNil(conversation.missingComplementPack(for: nil, installed: []))
    }

    func test_packDoor_leadsToThePackInTheStickerVitrine() {
        XCTAssertEqual(StickerComplementPackDoor.vitrine(slug: "ours"), .packShop(domain: .sticker, pack: "ours"))
    }

    /// #23105 : la Boutique connaît le pack, sa fiche s'ouvre au-dessus de la feuille et on reste dans la
    /// conversation.
    func test_packDoor_packKnownToTheShop_opensItsFicheInPlace() {
        let shop = [StickerPack(slug: "chats", name: "Chats"), StickerPack(slug: "ours", name: "Ours")]

        XCTAssertEqual(StickerComplementPackDoor.opening(slug: "ours", shop: shop), .fiche(slug: "ours"))
    }

    /// Tant que la Boutique n'est pas lue, ou si elle ne liste pas ce pack, la ligne garde le chemin de la
    /// vitrine : une fiche sans pack serait une feuille vide.
    func test_packDoor_packUnknownToTheShop_leadsToTheVitrine() {
        let vitrine = StickerComplementPackDoor.Opening.vitrine(.packShop(domain: .sticker, pack: "ours"))

        XCTAssertEqual(StickerComplementPackDoor.opening(slug: "ours", shop: nil), vitrine)
        XCTAssertEqual(StickerComplementPackDoor.opening(slug: "ours", shop: []), vitrine)
        XCTAssertEqual(
            StickerComplementPackDoor.opening(slug: "ours", shop: [StickerPack(slug: "chats", name: "Chats")]),
            vitrine
        )
    }

    /// La ligne nomme le pack quand la Boutique le connaît ; sinon elle le dit sans le nommer.
    func test_packDoor_namesThePackWhenItIsKnown() {
        let named = StickerComplementPackDoor.line(packName: "Ours polaires")
        let unnamed = StickerComplementPackDoor.line(packName: nil)

        XCTAssertTrue(named.contains("Ours polaires"))
        XCTAssertFalse(unnamed.isEmpty)
        XCTAssertFalse(unnamed.contains("%@"))
        XCTAssertEqual(StickerComplementPackDoor.line(packName: "  "), unnamed)
    }
}
