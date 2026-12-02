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
        var gate = ContentLinkCardTapGate()

        XCTAssertTrue(gate.tapOpens(at: Self.now))
    }

    func test_tapGate_pressHeldToTheLongPressDelay_opensNothingAtRelease() {
        var gate = ContentLinkCardTapGate()
        gate.held(at: Self.now)

        XCTAssertFalse(gate.tapOpens(at: Self.now.addingTimeInterval(1.2)))
    }

    func test_tapGate_theHoldIsConsumed_theNextFrancTapOpens() {
        var gate = ContentLinkCardTapGate()
        gate.held(at: Self.now)
        _ = gate.tapOpens(at: Self.now.addingTimeInterval(0.6))

        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(5)))
    }

    func test_tapGate_aStaleHoldNeverSwallowsALaterTap() {
        var gate = ContentLinkCardTapGate()
        gate.held(at: Self.now)

        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(ContentLinkCardTapGate.staleAfter + 1)))
    }

    func test_tapGate_holdsNoLongerThanTheShortestLongPressOfTheThread() {
        XCTAssertEqual(ContentLinkCardTapGate.holdDuration, MessagePressClaim.pieceMinimumDuration)
        XCTAssertLessThan(ContentLinkCardTapGate.holdDuration, MessagePressClaim.rowMinimumDuration)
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

    func test_card_openGoesThroughTheFlow_neverThroughTheDetailURL() throws {
        let card = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCard.swift")
        let open = try XCTUnwrap(card.components(separatedBy: "private func open()").last)

        XCTAssertTrue(open.contains("openContentFlow("))
        XCTAssertFalse(open.contains("openURL("))
    }

    /// La vue d'envoi porte un bouton « Partager » visible, en tête des outils : la sortie de Meeshy.
    func test_sendView_leadsItsToolsWithAPlainSharePartagerButton() throws {
        let copy = try AppSourceGuard.unit("Meeshy/Features/Share/ShareSheetCopy.swift")
        let actions = try AppSourceGuard.unit("Meeshy/Features/Share/ShareSheetView+Actions.swift")

        XCTAssertTrue(copy.contains(#""share.sheet.action.share-out", defaultValue: "Partager", bundle"#))
        XCTAssertTrue(actions.contains("[ShareAction.shareOut, .save, .copyLink, .copyText, .imager]"))
    }

    /// Plus aucun « Partager » de premier niveau sur un post, un réel ou une story : leurs ⋯ disent « Envoyer ».
    func test_contentMenus_sayEnvoyer_neverPartager() throws {
        let menus = [
            "Meeshy/Features/Main/Views/FeedPostCard+Header.swift",
            "Meeshy/Features/Main/Views/ReelFeedCard.swift",
            "Meeshy/Features/Main/Views/ReelsPlayerView+ActionRail.swift",
            "Meeshy/Features/Stories/Views/StoryViewerView+Header.swift",
            "Meeshy/Features/Main/Views/PostDetailView+ShareLink.swift",
        ]
        for path in menus {
            let source = try AppSourceGuard.unit(path)
            XCTAssertFalse(source.contains(#""feed.post.share", defaultValue: "Partager""#), path)
            XCTAssertFalse(source.contains(#""feed.post.detail.share", defaultValue: "Partager""#), path)
            XCTAssertTrue(source.contains(#""feed.post.send", defaultValue: "Envoyer""#), path)
        }
    }
}
