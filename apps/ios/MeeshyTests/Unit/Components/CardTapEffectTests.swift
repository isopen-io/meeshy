import XCTest
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **#25071 — toucher une carte produit le même effet partout** : dans le fil, le focal, les posts, les réels, les
/// commentaires de post et de scène, une carte répond comme la carte d'une publication — elle s'enfonce à l'appui
/// (`ElasticPress`) et n'ouvre qu'au toucher franc (`CardTapGate`), jamais après une pression tenue qui a ouvert le
/// menu du message.
@MainActor
final class CardTapEffectTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    // MARK: - La porte du toucher franc, une pour toutes les cartes

    func test_gate_francTap_opens() {
        var gate = CardTapGate()

        XCTAssertTrue(gate.tapOpens(at: Self.now))
    }

    func test_gate_pressHeldToTheLongPressDelay_opensNothingAtRelease() {
        var gate = CardTapGate()
        gate.held(at: Self.now)

        XCTAssertFalse(gate.tapOpens(at: Self.now.addingTimeInterval(0.8)))
        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(1.2)), "la pression tenue est consommée")
    }

    func test_gate_holdsNoLongerThanTheShortestLongPressOfTheThread() {
        XCTAssertEqual(CardTapGate.holdDuration, MessagePressClaim.pieceMinimumDuration)
        XCTAssertLessThan(CardTapGate.holdDuration, MessagePressClaim.rowMinimumDuration)
    }

    // MARK: - La carte d'un lieu : sa face ouvre, « Ouvrir dans Plans » et le pied restent à eux

    func test_locationFace_coversTheMapAndTheInfoBar_butNotTheOpenInMapsSquare() {
        let rects = CardTapEffect.locationFaceRects(width: 260)

        XCTAssertEqual(rects, [
            CGRect(x: 0, y: 0, width: 260, height: LocationCardMetrics.mapHeight),
            CGRect(x: 0, y: LocationCardMetrics.mapHeight,
                   width: 260 - LocationCardMetrics.infoBarHeight, height: LocationCardMetrics.infoBarHeight),
        ])
    }

    func test_locationFace_neverReachesTheFooterRow() {
        let bottom = CardTapEffect.locationFaceRects(width: 260).map(\.maxY).max()

        XCTAssertEqual(bottom, LocationCardMetrics.height(hasFooter: false))
        XCTAssertLessThan(bottom ?? .infinity, LocationCardMetrics.height(hasFooter: true))
    }

    func test_locationFace_aCardNarrowerThanTheSquare_neverYieldsANegativeWidth() {
        let rects = CardTapEffect.locationFaceRects(width: 30)

        XCTAssertEqual(rects.last?.width, 0)
    }

    // MARK: - La carte d'une conversation ouvre quand « Ouvrir » existe, jamais ailleurs

    func test_conversationCard_member_opensOnTouch() {
        XCTAssertTrue(CardTapEffect.opensConversationCard(.leaveOrOpen(conversationId: "c")))
    }

    func test_conversationCard_nonMemberOrNoAction_staysInert() {
        XCTAssertFalse(CardTapEffect.opensConversationCard(.join(identifier: "c", allowsAnonymous: true)))
        XCTAssertFalse(CardTapEffect.opensConversationCard(.none))
    }

    // MARK: - Le site unique : chaque carte du fil, des posts et des commentaires passe par lui

    func test_theEffect_isThePressOfAPublicationCard_plusTheFrancTap() throws {
        let effect = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))

        XCTAssertTrue(effect.contains("ElasticPress(isEnabled: isEnabled)"))
        XCTAssertTrue(effect.contains("CardFrankTap("))
        XCTAssertTrue(effect.contains(".simultaneousGesture("))
        XCTAssertFalse(effect.contains(".highPriorityGesture("), "la carte ne retient ni le balayage ni l'appui long")
    }

    func test_thePublicationCardOfTheThread_goesThroughTheSameGate() throws {
        let actions = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardActions.swift"))

        XCTAssertTrue(actions.contains("CardFrankTap(onOpen: onOpen)"))
        XCTAssertFalse(actions.contains("struct ContentLinkCardTapGate"), "une seule porte, celle de toutes les cartes")
    }

    func test_everyLocationCard_opensThroughTheSharedEffect() throws {
        let thread = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleLiveLocationCard.swift"))
        let focal = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Focal/Row/FocalNonMediaBlock.swift"))
        let publication = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedPostLocationView.swift"))

        XCTAssertEqual(thread.components(separatedBy: "OpensLocationCard {").count - 1, 2, "carte fixe et carte en direct")
        XCTAssertTrue(focal.contains("OpensLocationCard {"), "le repli du focal sans expéditeur")
        XCTAssertEqual(publication.components(separatedBy: "OpensCard(").count - 1, 2, "pastille et carte pleine")
        XCTAssertFalse(publication.contains(".buttonStyle(.plain)"), "la pastille ne répond plus par un simple fondu")
        XCTAssertFalse(publication.contains(".onTapGesture"))
    }

    func test_theLinkCardsOfTheThread_opensThroughTheSharedEffect() throws {
        let preview = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/LinkPreviewCard.swift"))
        let conversation = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/ConversationCard/ConversationLinkCard.swift"))
        let profile = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleProfileLinkCard.swift"))

        XCTAssertTrue(preview.contains("OpensCard {"))
        XCTAssertFalse(preview.contains(".buttonStyle(.plain)"))
        XCTAssertTrue(conversation.contains("CardTapEffect.opensConversationCard(model.actions)"))
        XCTAssertTrue(profile.contains("OpensCard {"))
    }

    // MARK: - Rebondir, puis ouvrir (#25176)

    /// Le toucher vit DANS la carte qui s'enfonce : posé par-dessus elle (la face d'une carte de lieu), il prenait le
    /// doigt sans que la carte le voie, et la carte ne rebondissait pas.
    func test_theTapLivesInsideThePress_soTheCardSeesIt() throws {
        let effect = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))
        let opensCard = try XCTUnwrap(effect.range(of: "struct OpensCard"))
        let card = String(effect[opensCard.upperBound...])
        let tap = try XCTUnwrap(card.range(of: "CardFrankTap(onOpen: onOpen, isEnabled: isEnabled)"))
        let press = try XCTUnwrap(card.range(of: "ElasticPress(isEnabled: isEnabled)"))
        XCTAssertLessThan(tap.lowerBound, press.lowerBound, "le toucher est posé avant la pression qui l'enveloppe")

        let opensLocation = try XCTUnwrap(effect.range(of: "struct OpensLocationCard"))
        let location = String(effect[opensLocation.upperBound...])
        let face = try XCTUnwrap(location.range(of: "LocationCardFaceTarget(onOpen: onOpen)"))
        let locationPress = try XCTUnwrap(location.range(of: "ElasticPress()"))
        XCTAssertLessThan(face.lowerBound, locationPress.lowerBound, "la face de la carte de lieu vit dans sa pression")
    }

    /// Le toucher franc confie son ouverture au rebond de la carte qui l'enveloppe.
    func test_theFrancTap_opensThroughTheBounceOfItsCard() throws {
        let effect = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))
        XCTAssertTrue(effect.contains("@Environment(\\.cardBounce)"))
        XCTAssertTrue(effect.contains("bounce.run(onOpen)"))
    }
}
