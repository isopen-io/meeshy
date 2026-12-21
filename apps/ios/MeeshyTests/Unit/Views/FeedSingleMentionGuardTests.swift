import XCTest
@testable import Meeshy

/// **Le fil et le détail d'un post n'affichent rien deux fois** (#21859, passe
/// d'interface #21517, règle 3). Chaque témoin nomme la valeur ou l'action qui
/// avait deux places sur un même écran, et vérifie qu'il ne lui en reste qu'une.
@MainActor
final class FeedSingleMentionGuardTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    private static let card = "Meeshy/Features/Main/Views/FeedPostCard.swift"
    private static let detail = "Meeshy/Features/Main/Views/PostDetailView.swift"
    private static let detailBar = "Meeshy/Features/Main/Views/PostDetailView+Actions.swift"
    private static let panel = "Meeshy/Features/Main/Views/FeedPostSecondaryTranslationPanel.swift"

    // MARK: - feed-05 : le panneau secondaire ne redit pas le drapeau de la puce

    func test_secondaryTranslationPanel_namesTheLanguage_withoutRepeatingTheChipFlag() throws {
        let panel = try source(Self.panel)
        XCTAssertFalse(panel.contains("display.flag"), "la puce active de l'en-tête montre déjà le drapeau")
        XCTAssertTrue(panel.contains("Text(display.name)"), "le nom de la langue reste")
        XCTAssertTrue(panel.contains("\"a11y.post.secondary_translation\""), "le nom accessible dit la langue")
    }

    func test_feedCard_mountsTheSharedSecondaryPanel_notATwin() throws {
        let card = try source(Self.card)
        XCTAssertTrue(card.contains("FeedPostSecondaryTranslationPanel("), "la carte monte le panneau partagé, pas un jumeau inline")
        XCTAssertFalse(card.contains("\"a11y.feed.post.translation\""), "l'ancien nom accessible ne disait pas la langue")
    }

    // MARK: - feed-06 : l'en-tête des commentaires ne redit pas le nombre de la bulle

    func test_detailCommentsHeader_saysCommentsOnce_theCountStaysInTheBar() throws {
        let detail = try source(Self.detailBar)
        XCTAssertFalse(detail.contains("Text(\"(\\(displayPost?.commentCount ?? 0))\")"), "« (N) » redisait la bulle de la barre")
        XCTAssertTrue(detail.contains("\"a11y.comment.section_header\""), "l'en-tête garde son nom et sa valeur accessibles")
    }

    // MARK: - feed-09 : « Envoyer » a la même place qu'au fil

    func test_detailSend_livesInTheBar_betweenBookmarkAndWand_notInTheMenu() throws {
        let bar = try source(Self.detailBar)
        let bookmark = try XCTUnwrap(bar.range(of: "count: detailBookmarkCount"))
        let send = try XCTUnwrap(bar.range(of: "PostDetailSendButton(post: post, sent: $sentPost)", range: bookmark.upperBound..<bar.endIndex))
        let wand = try XCTUnwrap(bar.range(of: "detailImagerButton\n", range: send.upperBound..<bar.endIndex))
        XCTAssertLessThan(send.lowerBound, wand.lowerBound)
        let link = try source("Meeshy/Features/Main/Views/PostDetailView+ShareLink.swift")
        XCTAssertFalse(link.contains("\"feed.post.send\""), "le ⋯ ne redit pas « Envoyer »")
        let presentations = try source("Meeshy/Features/Main/Views/PostDetailView+Presentations.swift")
        XCTAssertTrue(presentations.contains("MeeshySendSheet(sent: $sentPost, onSave:"), "la vue d'envoi du détail offre « Enregistrer » le média, comme au fil")
    }

    // MARK: - feed-10 : une portée, un ordre ; le détail compte comme le fil
    //
    // La portée a quitté le détail avec son bloc auteur (#24315) : elle reste
    // au fil et au réel, écrite par le même composant.

    func test_reach_isWrittenByOneComponent_everywhereAPostShowsIt() throws {
        for path in ["Meeshy/Features/Main/Views/FeedPostCard+Header.swift", "Meeshy/Features/Main/Views/ReelFeedCard.swift"] {
            let code = try source(path)
            XCTAssertTrue(code.contains("PostReachMetrics("), "\(path) : la portée passe par le composant unique")
            XCTAssertFalse(code.contains("icon: \"eye.fill\""), "\(path) : aucun compteur de portée écrit à la main")
        }
    }

    func test_detailBar_countsRepostsAndBookmarks_likeTheFeed() throws {
        let bar = try source(Self.detailBar)
        XCTAssertTrue(bar.contains("count: detailRepostCount"))
        XCTAssertTrue(bar.contains("count: detailBookmarkCount"))
    }

    // MARK: - feed-12, feed-22 : un seul dessin, celui du kit

    func test_videoTiles_drawOnePlayBadge_fromTheSDK_inTheFeedAndTheDetail() throws {
        for path in ["Meeshy/Features/Main/Views/FeedPostCardCarousel.swift", "Meeshy/Features/Main/Views/PostDetailView+Media.swift"] {
            let code = try source(path)
            XCTAssertTrue(code.contains("MeeshyPlayBadge("), "\(path) : la pastille de lecture vient du SDK")
            XCTAssertFalse(code.contains(".fill(.ultraThinMaterial)"), "\(path) : aucun disque de matière dessiné à la main")
        }
    }

    func test_carouselArrows_areKitGlassButtons_onlyWhereTheyAct() throws {
        let carousel = try source("Meeshy/Features/Main/Views/FeedPostCardCarousel.swift")
        XCTAssertTrue(carousel.contains("MeeshyGlassButton(systemImage: systemName, label: label, size: .s32"))
        XCTAssertTrue(carousel.contains("if offset > 0 {"), "pas de « précédent » sur la première page (loi 4)")
        XCTAssertTrue(carousel.contains("if offset < media.count - 1 {"), "pas de « suivant » sur la dernière (loi 4)")
        XCTAssertFalse(carousel.contains("Circle().fill(.black"), "plus de disque dessiné à la main")
    }

    func test_communityPosts_openTheComposerFromTheFeedEntry_notABorderedButton() throws {
        let tab = try source("Meeshy/Features/Community/CommunityPostsTab.swift")
        XCTAssertTrue(tab.contains("FeedComposerPlaceholder(onCompose: onCreatePost"), "même geste, même forme que le fil")
        XCTAssertFalse(tab.contains(".buttonStyle(.bordered)"))
        let placeholder = try source("Meeshy/Features/Main/Views/FeedComposerPlaceholder.swift")
        XCTAssertTrue(placeholder.contains("var onRecordAudio: (() -> Void)? = nil"), "le micro n'existe que là où un hôte le câble")
    }
}
