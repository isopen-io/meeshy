import XCTest
import UIKit
import MeeshySDK
@testable import Meeshy

/// **#21175 — la carte d'une publication en conversation** : le toucher du média passe après les gestes de la
/// bulle, et la carte n'a plus de barre du bas (#21306) : Envoyer vit dans les compteurs, et le toucher ouvre le flux.
@MainActor
final class ContentLinkCardActionTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    func test_tapGate_francTap_opens() {
        var gate = CardTapGate()

        XCTAssertTrue(gate.tapOpens(at: Self.now))
    }

    func test_tapGate_pressHeldToTheLongPressDelay_opensNothingAtRelease() {
        var gate = CardTapGate()
        gate.held(at: Self.now)

        XCTAssertFalse(gate.tapOpens(at: Self.now.addingTimeInterval(1.2)))
    }

    func test_tapGate_theHoldIsConsumed_theNextFrancTapOpens() {
        var gate = CardTapGate()
        gate.held(at: Self.now)
        _ = gate.tapOpens(at: Self.now.addingTimeInterval(0.6))

        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(5)))
    }

    func test_tapGate_aStaleHoldNeverSwallowsALaterTap() {
        var gate = CardTapGate()
        gate.held(at: Self.now)

        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(CardTapGate.staleAfter + 1)))
    }

    func test_tapGate_holdsNoLongerThanTheShortestLongPressOfTheThread() {
        XCTAssertEqual(CardTapGate.holdDuration, MessagePressClaim.pieceMinimumDuration)
        XCTAssertLessThan(CardTapGate.holdDuration, MessagePressClaim.rowMinimumDuration)
    }

    func test_card_mediaTapsGoThroughTheGate_andTheCaptionNoLongerNavigates() throws {
        let visual = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardVisual.swift")
        let body = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardBody.swift")

        XCTAssertFalse(visual.contains("onTapGesture(perform: onOpen)"))
        XCTAssertFalse(body.contains("onTapGesture(perform: onOpen)"))
        XCTAssertEqual(visual.components(separatedBy: "ContentLinkCardOpenTap(onOpen: onOpen)").count - 1, 3)
        XCTAssertTrue(body.contains("ContentLinkCardOpenTap(onOpen: onOpen)"))
        XCTAssertFalse(body.contains("Button(action: onOpen)"), "le corps texte de la carte ne navigue pas")
    }

    // MARK: - #21306 — plus de barre du bas, Envoyer dans les compteurs, le flux à l'ouverture

    func test_flow_eachKindOpensItsFlow_neverTheDetail() {
        XCTAssertEqual(ContentCardFlow.destination(kind: .post, postId: "p"), .feed(postId: "p"))
        XCTAssertEqual(ContentCardFlow.destination(kind: .reel, postId: "r"), .reels(postId: "r"))
        XCTAssertEqual(ContentCardFlow.destination(kind: .story, postId: "s"), .stories(postId: "s"))
        XCTAssertEqual(ContentCardFlow.destination(kind: .status, postId: "m"), .moods(postId: "m"))
    }

    func test_feedFocus_aPostOutsideTheFeed_takesTheHead() {
        let feed = [FeedPost(id: "a", author: "A", content: "x"), FeedPost(id: "b", author: "B", content: "y")]

        let placed = FeedFocus.placing(FeedPost(id: "z", author: "Z", content: "z"), in: feed)

        XCTAssertEqual(placed.map(\.id), ["z", "a", "b"])
    }

    func test_feedFocus_aPostAlreadyInTheFeed_isNeitherDoubledNorMoved() {
        let feed = [FeedPost(id: "a", author: "A", content: "x"), FeedPost(id: "b", author: "B", content: "y")]

        XCTAssertEqual(FeedFocus.placing(FeedPost(id: "b", author: "B", content: "y"), in: feed).map(\.id), ["a", "b"])
    }

    func test_card_hasNoBottomBar_andSendSitsJustBeforeTheFavorite() throws {
        let body = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardBody.swift")
        let overlay = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardFaceOverlay.swift")
        let card = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCard.swift")

        XCTAssertFalse(body.contains("ContentLinkCardActionRow("), "plus de barre « Publication / copier / ouvrir »")
        XCTAssertFalse(card.contains("copyLink"), "copier passe par la vue d'envoi")
        let send = try XCTUnwrap(overlay.range(of: "identifier: \"content-link-card-send\""))
        let favorite = try XCTUnwrap(overlay.range(of: "identifier: \"content-link-card-bookmark\""))
        let like = try XCTUnwrap(overlay.range(of: "identifier: \"content-link-card-like\""))
        XCTAssertLessThan(like.lowerBound, send.lowerBound)
        XCTAssertLessThan(send.lowerBound, favorite.lowerBound)
    }

    func test_card_bottomZoneCarriesTheTextAlone_theMessageFlagsDriveItsLanguage() throws {
        let body = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardBody.swift")
        let embed = try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleLinkEmbed.swift")

        XCTAssertFalse(body.contains("LanguageFlagChip("), "les drapeaux du message suffisent : la carte n'en a plus")
        XCTAssertFalse(body.contains("availableFlags("))
        XCTAssertTrue(body.contains("card.shownText(in: chosenLanguage)"))
        XCTAssertTrue(embed.contains("chosenLanguage: text.contentLinkLanguage"))
    }

    /// Depuis #19363, la carte de bulle et la mini-carte d'une légende ouvrent par
    /// UNE porte, `ContentLinkCardViewModel.openFlow(using:)` : c'est elle qui
    /// passe par le flux, jamais par l'adresse de détail.
    func test_card_openGoesThroughTheFlow_neverThroughTheDetailURL() throws {
        let card = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCard.swift")
        let open = try XCTUnwrap(card.components(separatedBy: "private func open()").last)
        let flow = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentCardFlow.swift")
        let door = try XCTUnwrap(flow.components(separatedBy: "func openFlow(using router: RouterCommands)").last)

        XCTAssertTrue(flow.contains("func openFlow(using router: RouterCommands)"), "la porte commune existe")
        XCTAssertTrue(open.contains("model.openFlow(using: router)"), "la carte ouvre par la porte commune")
        XCTAssertFalse(open.contains("openURL("))
        XCTAssertTrue(door.contains("openContentFlow("), "la porte commune ouvre le flux")
        XCTAssertFalse(door.contains("openURL("), "jamais l'adresse de détail")
    }

    // MARK: - La carte d'une légende ouvre son flux DEVANT le lecteur (#19363)

    /// Touchée sous la légende d'une story, la carte d'une publication ouvrait le
    /// fil DERRIÈRE la story, qui continuait de jouer : le toucher semblait sans effet.
    func test_openContentFlow_postFromTheStoryViewer_closesTheViewerThenFocusesTheFeed() {
        let registry = PresentedSurfaceRegistry()
        let router = Router(surfaces: registry, surfaceHandoff: .zero)
        var closed = 0
        _ = registry.declare(.storyViewer, answer: { .closes }) { closed += 1 }

        router.openContentFlow(.feed(postId: "66f0c0ffee0000000000f00d"))

        XCTAssertEqual(closed, 1, "la story reste devant le fil qu'on vient d'ouvrir")
        XCTAssertEqual(router.pendingFeedFocusPostId, "66f0c0ffee0000000000f00d")
    }

    /// Même défaut sous la légende d'un réel, pour une humeur.
    func test_openContentFlow_moodFromTheReelsPlayer_closesThePlayerThenOpensTheMood() {
        let registry = PresentedSurfaceRegistry()
        let router = Router(surfaces: registry, surfaceHandoff: .zero)
        var closed = 0
        _ = registry.declare(.reels, answer: { .closes }) { closed += 1 }

        router.openContentFlow(.moods(postId: "66f0c0ffee0000000000d00d"))

        XCTAssertEqual(closed, 1, "le lecteur de réels reste devant l'humeur qu'on vient d'ouvrir")
        XCTAssertEqual(router.path.last, .moodSpotlight(statusId: "66f0c0ffee0000000000d00d"))
    }

    /// La vue d'envoi porte un bouton « Partager » visible, en tête des outils : la sortie de Meeshy.
    func test_sendView_leadsItsToolsWithAPlainSharePartagerButton() throws {
        let copy = try AppSourceGuard.unit("Meeshy/Features/Share/ShareSheetCopy.swift")
        let actions = try AppSourceGuard.unit("Meeshy/Features/Share/ShareSheetView+Actions.swift")

        XCTAssertTrue(copy.contains(#""share.sheet.action.share-out", defaultValue: "Partager", bundle"#))
        XCTAssertTrue(actions.contains("[ShareAction.shareOut, .save, .copyLink, .copyText, .imager]"))
    }

    /// Plus aucun « Partager » de premier niveau sur un post, un réel ou une story : ils disent « Envoyer ».
    /// La carte du fil et le détail le disent par le bouton de leur barre d'action, que le ⋯ ne redit pas (#21859).
    func test_contentMenus_sayEnvoyer_neverPartager() throws {
        let menus = [
            "Meeshy/Features/Main/Views/FeedPostCard+Header.swift",
            "Meeshy/Features/Main/Views/ReelFeedCard.swift",
            "Meeshy/Features/Main/Views/ReelsPlayerView+ActionRail.swift",
            "Meeshy/Features/Stories/Views/StoryViewerView+Header.swift",
            "Meeshy/Features/Main/Views/PostDetailView+ShareLink.swift",
        ]
        let senders = [
            "Meeshy/Features/Main/Views/FeedPostActionsBar.swift",
            "Meeshy/Features/Main/Views/ReelFeedCard.swift",
            "Meeshy/Features/Main/Views/ReelsPlayerView+ActionRail.swift",
            "Meeshy/Features/Stories/Views/StoryViewerView+Header.swift",
            "Meeshy/Features/Main/Views/PostDetailView+Actions.swift",
        ]
        for path in menus + senders {
            let source = try AppSourceGuard.unit(path)
            XCTAssertFalse(source.contains(#""feed.post.share", defaultValue: "Partager""#), path)
            XCTAssertFalse(source.contains(#""feed.post.detail.share", defaultValue: "Partager""#), path)
        }
        for path in senders {
            let source = try AppSourceGuard.unit(path)
            XCTAssertTrue(source.contains(#""feed.post.send", defaultValue: "Envoyer""#)
                || source.contains(#""reels.action.send", defaultValue: "Envoyer""#), path)
        }
    }

    /// #25759 — la carte d'un contenu se transfère : le mot et la flèche du menu d'un message.
    func test_cardSendButton_saysForwardWithTheForwardArrow() throws {
        XCTAssertEqual(ContentLinkCardCopy.send, MessageActionVerb.forward.label)
        let face = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardFaceOverlay.swift")
        XCTAssertTrue(face.contains("Image(systemName: MessageActionVerb.forward.filledSymbol)"))
        XCTAssertFalse(face.contains("paperplane"))
    }
}
