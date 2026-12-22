import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #19444 — la face Liens d'un autre montre ce que mon cercle tient fermé (un compte, le cercle qui l'ouvre) et ses
/// communautés ouvertes, qu'on rejoint d'un geste, l'appartenance montrée avant la réponse du serveur.
@MainActor
final class RelationLinksReachTests: XCTestCase {

    private func community(id: String = "c1", isMember: Bool? = nil, members: Int? = 1204) -> ProfileOpenCommunity {
        ProfileOpenCommunity(id: id, identifier: "photo-rue", name: "Photo de rue", memberCount: members,
                             isMember: isMember)
    }

    func test_join_showsTheMembershipAtOnce_andKeepsItWhenTheServerAgrees() {
        var joins = RelationCommunityJoins()
        let started = joins.begin(community())
        XCTAssertTrue(started)
        XCTAssertTrue(joins.isMember(community()))
        XCTAssertTrue(joins.isPending("c1"))
        joins.settle("c1", succeeded: true)
        XCTAssertTrue(joins.isMember(community()))
        XCTAssertFalse(joins.isPending("c1"))
    }

    func test_join_isUndone_whenTheServerRefuses() {
        var joins = RelationCommunityJoins()
        _ = joins.begin(community())
        joins.settle("c1", succeeded: false)
        XCTAssertFalse(joins.isMember(community()))
        XCTAssertFalse(joins.isPending("c1"))
    }

    func test_join_doesNotLeaveTwice_norForACommunityIAmAlreadyIn() {
        var joins = RelationCommunityJoins()
        _ = joins.begin(community())
        let twice = joins.begin(community())
        XCTAssertFalse(twice)
        var fresh = RelationCommunityJoins()
        let alreadyIn = fresh.begin(community(id: "c2", isMember: true))
        XCTAssertFalse(alreadyIn)
        XCTAssertTrue(fresh.isMember(community(id: "c2", isMember: true)))
    }

    func test_status_saysTheMembersOrThatIAmIn() {
        XCTAssertEqual(RelationLinksReachCopy.status(of: community(), isMember: true), RelationLinksReachCopy.member)
        XCTAssertEqual(RelationLinksReachCopy.status(of: community(), isMember: false),
                       ProfileInCommonCopy.members(1204))
        XCTAssertNil(RelationLinksReachCopy.status(of: community(members: nil), isMember: false))
    }

    /// Loi 12 et #19674 — ce que mon cercle tient fermé ne se montre plus, pas même verrouillé ; les communautés sont
    /// des billets du kit, rien n'est dessiné sur place.
    func test_reach_isMadeOfTheKit_andShowsNothingLocked() throws {
        let reach = try source("RelationLinksReach.swift")
        XCTAssertFalse(reach.contains("MeeshyLockedRow("))
        XCTAssertTrue(reach.contains("MeeshyTicket("))
        XCTAssertTrue(reach.contains("MeeshyButton("))
        XCTAssertFalse(reach.contains("RoundedRectangle("), "aucun composant redessiné sur place")
        let face = try source("RelationReachSection.swift")
        XCTAssertFalse(face.contains("RelationLockedAddressRows("))
        XCTAssertFalse(face.contains("lockedAddresses"))
        XCTAssertTrue(face.contains("RelationOpenCommunitiesSection("))
    }

    private func source(_ name: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Profile/\(name)")
        return try String(contentsOf: url, encoding: .utf8)
    }
}

/// La passe d'interface de la fiche d'un autre (#25583, règles 3, 4 et 5 de #21517) : rien ne se dit deux fois, ce qui
/// s'ouvre paraît depuis ce qui l'a ouvert, ce qui se célèbre rebondit franchement.
@MainActor
final class ProfileRelationOnceTests: XCTestCase {

    private func source(_ name: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Profile/\(name)")
        return try String(contentsOf: url, encoding: .utf8)
            .split(separator: "\n", omittingEmptySubsequences: false)
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    // MARK: - profil-08, profil-09

    func test_relationAddresses_sayTheirCountOnce_byTheVisibleNote() throws {
        let reach = try source("RelationReachSection.swift")
        XCTAssertFalse(reach.contains("count: addresses.count"), "l'en-tête ne redit pas le nombre")
        XCTAssertTrue(reach.contains("RelationLinksCopy.visibleToYou(addresses.count)"), "« N visibles pour toi » reste")
    }

    func test_relationCodeSheet_writesTheAddressOnce_asTheCaption() throws {
        let reach = try source("RelationReachSection.swift")
        XCTAssertTrue(reach.contains("caption: link.displayText"))
        XCTAssertFalse(reach.contains("MeeshyNote(link.displayText"))
    }

    // MARK: - profil-17 à profil-20

    func test_acceptedCard_hasNoWriteButton_norBadgesThatRepeatTheNote() throws {
        let cards = try source("ProfileRequestStageCards.swift")
        XCTAssertFalse(cards.contains("accepted.write"), "écrire vit au seul bouton « Parler »")
        XCTAssertFalse(cards.contains("onWrite"))
        XCTAssertFalse(cards.contains("accepted.connected"), "« Connectés » redisait « Vous êtes amis »")
        XCTAssertFalse(cards.contains("accepted.friend"), "« Ami » redisait « Vous êtes amis »")
        XCTAssertTrue(cards.contains("if isOnline {"), "« En ligne » reste, sous la présence servie")
        let face = try source("UserProfileSheet+ActionsFace.swift")
        XCTAssertTrue(face.contains("ProfileAcceptedRequestCard(isOnline: resolvedPresence == .online)"))
    }

    func test_acceptedCard_celebrates_withTheNamedRecipe() throws {
        let cards = try source("ProfileRequestStageCards.swift")
        XCTAssertTrue(cards.contains("MeeshyMotion.animation(named: .celebrate, reduce: reduceMotion)"))
        XCTAssertFalse(cards.contains("MeeshyMotion.animation(.rise"), "le jeton discret ne célèbre pas")
        XCTAssertTrue(cards.contains("scaleEffect(hasArrived || reduceMotion ? 1 : 0.94)"), "sous réduction, l'échelle reste à 1")
        XCTAssertTrue(cards.contains("?? MeeshyMotion.animation(.morph, reduce: true)"),
                      "sous réduction, la recette se tait : la note paraît par le fondu de la table, jamais à plat (loi 7)")
    }

    /// La recette nommée rend `nil` sous réduction : sans repli, la note passerait de l'opacité 0 à 1 d'un coup.
    func test_acceptedCard_reducedArrival_isAFade_notAFlatAppearance() {
        XCTAssertNil(MeeshyMotion.animation(named: .celebrate, reduce: true))
        XCTAssertNotNil(MeeshyMotion.animation(named: .celebrate, reduce: true) ?? MeeshyMotion.animation(.morph, reduce: true))
    }

    func test_closedCard_hasNoDeadButton() throws {
        let cards = try source("ProfileRequestStageCards.swift")
        XCTAssertFalse(cards.contains("action: {}"), "aucun bouton mort ne redit l'état")
        XCTAssertFalse(cards.contains("closed.reason"))
        XCTAssertTrue(cards.contains("profile.relation.request.closed.detail"), "« Tu peux toujours lui écrire » reste")
    }

    // MARK: - profil-21

    func test_fallbackBanner_offersRetry_onlyWithoutThePendingCard() {
        XCTAssertTrue(ProfileCacheFallbackBanner.offersRetry(pendingCardMounted: false),
                      "sur les faces sans la carte, la bande garde son Réessayer (loi 8)")
        XCTAssertFalse(ProfileCacheFallbackBanner.offersRetry(pendingCardMounted: true),
                       "la carte porte le seul Réessayer, sous elle")
    }

    func test_pendingCardMounted_reducesToTrue_whenAnySectionCarriesTheCard() {
        var value = ProfilePendingCardMountedKey.defaultValue
        XCTAssertFalse(value)
        ProfilePendingCardMountedKey.reduce(value: &value) { true }
        ProfilePendingCardMountedKey.reduce(value: &value) { false }
        XCTAssertTrue(value)
    }

    func test_pendingCardMount_reachesTheSheet_andItsRetryRelaunchesBoth() throws {
        let pending = try source("ProfilePendingActionsCard.swift")
        XCTAssertTrue(pending.contains(".preference(key: ProfilePendingCardMountedKey.self, value: !model.actions.isEmpty)"))
        XCTAssertTrue(pending.contains("onRetry()\n                        Task { await model.retry(queue: queue) }"),
                      "le Réessayer de la carte relance la fiche et la file")
        let sheet = try source("UserProfileSheet.swift")
        XCTAssertTrue(sheet.contains("onPreferenceChange(ProfilePendingCardMountedKey.self)"))
        XCTAssertTrue(sheet.contains("pendingCardMounted: pendingCardMounted"))
    }

    // MARK: - profil-22

    func test_theirQR_zoomsFromItsRow_andNotUnderReducedMotion() throws {
        let parts = try source("ProfileActionsParts.swift")
        XCTAssertTrue(parts.contains(".zoomTransitionSource(id: Self.qrZoomSourceID, in: qrZoomSpace)"))
        XCTAssertTrue(parts.contains(".zoomTransitionDestination(sourceID: Self.qrZoomSourceID, in: qrZoomSpace)"))
        XCTAssertTrue(parts.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) ? nil : qrZoom"))
    }
}

/// L'action de relation d'une rangée (#25583, règles 1 et 6) : les boutons et pastilles du kit, et la paire ✗ ✓ assez
/// écartée pour que leurs zones de toucher invisibles ne se chevauchent pas.
@MainActor
final class ConnectionActionKitTests: XCTestCase {

    func test_pendingPairSpacing_leavesRoomForBothTouchMargins() {
        let overflow = MeeshyTapTarget.margin(forVisualSide: ConnectionActionView.pendingPairSide)
        XCTAssertGreaterThanOrEqual(ConnectionActionView.pendingPairSpacing, 2 * overflow)
        XCTAssertGreaterThanOrEqual(ConnectionActionView.pendingPairSpacing, 12)
    }

    func test_connectionAction_isMadeOfTheKit_andKeepsTheNamedLabels() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Profile/ConnectionActionView.swift")
        let code = try String(contentsOf: url, encoding: .utf8)
        for drawn in ["Capsule().fill", "Capsule().stroke", "Circle().fill", ".font(.system(size:"] {
            XCTAssertFalse(code.contains(drawn), "\(drawn) : aucun bouton ni pastille redessinés")
        }
        XCTAssertTrue(code.contains("MeeshyBadge(.label(text)"), "Contact et Bloqué sont K41")
        XCTAssertEqual(code.components(separatedBy: "MeeshyGlassButton(").count - 1, 2, "✗ et ✓ sont K02")
        XCTAssertTrue(code.contains("size: .s32"))
        for named in ["\"\\(declineLabel) — \\(userName)\"", "\"\\(acceptLabel) — \\(userName)\"",
                      "\"\\(cancelLabel) — \\(userName)\"", "\"\\(addLabel) — \\(userName)\""] {
            XCTAssertTrue(code.contains(named), "\(named) : le nom accessible dit à qui")
        }
    }
}

/// Le bouton rond du sélecteur de faces d'autrui porte le ton du thème, comme celui de mon profil (#25583) : sans lui,
/// l'encre blanche d'un `.active` tombe sur un verre clair en thème clair.
final class RelationFaceSelectorToneTests: XCTestCase {
    func test_relationFaceSelector_roundButton_wearsTheThemeTone() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Profile/RelationFace.swift")
        let code = try String(contentsOf: url, encoding: .utf8)
        XCTAssertTrue(code.contains("kind: .active, size: .s48, tone: .theme,"))
    }
}
