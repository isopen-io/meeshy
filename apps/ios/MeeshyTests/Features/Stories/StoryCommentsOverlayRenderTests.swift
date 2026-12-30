import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

// **#9859 — la barre de progression n'invalide plus les commentaires.**
// Recette du 2026-10-10 : commentaires ouverts sur une story qui boucle, 75 à
// 90 % de processeur, et un figeage à 100 % dans la mise en page de la liste.
// Chaque tick de la barre reconstruisait l'overlay, ses rangées et leurs menus.

final class StoryCommentsOverlayRenderTests: XCTestCase {

    private static func comments() -> [FeedComment] {
        [FeedComment(id: "c1", author: "Ana", content: "Bonjour"),
         FeedComment(id: "c2", author: "Ben", content: "Salut")]
    }

    private static func inputs(
        comments: [FeedComment],
        replies: [String: [FeedComment]] = [:],
        likedIds: Set<String> = []
    ) -> StoryCommentsRenderInputs {
        var hearts = CommentHeartLedger()
        hearts.seed(from: comments.filter { likedIds.contains($0.id) }.map {
            FeedComment(id: $0.id, author: $0.author, content: $0.content, currentUserReactions: [MeeshyQuickReactions.heart])
        })
        return StoryCommentsRenderInputs(
            comments: comments, commentCount: comments.count, replies: replies,
            expandedThreads: [], loadingReplies: [], repliesHasMore: [:],
            isLoading: false, isStoryExpired: false,
            targetCommentId: nil, targetParentCommentId: nil, safeBottom: 34,
            replyingToId: nil, hearts: hearts
        )
    }

    /// Un tick de la barre ne touche à aucune donnée des commentaires : les
    /// entrées de deux rendus successifs sont ÉGALES, l'overlay n'est pas
    /// reconstruit.
    func test_aProgressTick_leavesTheOverlayInputsEqual() {
        let comments = Self.comments()
        let replies = ["c1": [FeedComment(id: "r1", author: "Cléo", content: "Oui", parentId: "c1")]]
        XCTAssertEqual(Self.inputs(comments: comments, replies: replies),
                       Self.inputs(comments: comments, replies: replies))
    }

    /// La progression et la boucle ne sont PAS des entrées de la liste.
    func test_theOverlayInputs_ignoreTheStoryClock() {
        let labels = Mirror(reflecting: Self.inputs(comments: [])).children.compactMap(\.label)
        XCTAssertFalse(labels.isEmpty)
        for label in labels {
            XCTAssertFalse(label.lowercased().contains("progress"), label)
            XCTAssertFalse(label.lowercased().contains("loop"), label)
        }
    }

    func test_aNewComment_rebuildsTheOverlay() {
        let comments = Self.comments()
        var arrived = comments
        arrived.append(FeedComment(id: "c3", author: "Dan", content: "Hey"))
        XCTAssertNotEqual(Self.inputs(comments: comments), Self.inputs(comments: arrived))
    }

    /// Une mutation EN PLACE (un j'aime reconfirmé, un texte édité) alloue un
    /// nouveau stockage tant que l'ancien rendu tient le sien.
    func test_anEditedComment_rebuildsTheOverlay() {
        let comments = Self.comments()
        var edited = comments
        edited[0].likes += 1
        XCTAssertNotEqual(Self.inputs(comments: comments), Self.inputs(comments: edited))
    }

    /// La suite offerte, puis en route : le bouton paraît, et son anneau répond à l'appui (#26661).
    func test_theNextPage_rebuildsTheOverlay() {
        let comments = Self.comments()
        var offered = Self.inputs(comments: comments)
        offered.nextPage = .offered
        var loading = offered
        loading.nextPage = .loading
        XCTAssertNotEqual(Self.inputs(comments: comments), offered)
        XCTAssertNotEqual(offered, loading)
    }

    // MARK: - Qui fait descendre la liste (#26661)

    private static func tail(_ ages: [Double]) -> StoryCommentsTail {
        StoryCommentsTail(of: ages.map {
            FeedComment(id: "c\($0)", author: "Ana", content: "x", timestamp: Date(timeIntervalSince1970: 1_000 - $0))
        })
    }

    func test_theFirstRows_bringTheListToItsEnd() {
        XCTAssertTrue(Self.tail([1, 2]).isFollowed(from: Self.tail([])))
    }

    func test_aSentComment_bringsTheListToIt() {
        XCTAssertTrue(Self.tail([1, 2, 0]).isFollowed(from: Self.tail([1, 2])))
    }

    /// Lire la suite ne déplace pas le lecteur : les lignes plus anciennes arrivent sous lui.
    func test_anOlderPage_leavesTheReaderWhereHeIs() {
        XCTAssertFalse(Self.tail([1, 2, 3, 4]).isFollowed(from: Self.tail([1, 2])))
        XCTAssertFalse(Self.tail([0, 1, 2]).isFollowed(from: Self.tail([1, 2])), "un nouveau en tête non plus")
        XCTAssertFalse(Self.tail([1]).isFollowed(from: Self.tail([1, 2])), "ni une ligne supprimée")
    }

    /// The disk keeps dates to the second, the gateway serves milliseconds: the same last row, read again, is not a
    /// newer one.
    func test_theSameLastRow_readAgain_leavesTheReaderWhereHeIs() {
        XCTAssertFalse(Self.tail([0, 1, 1.8]).isFollowed(from: StoryCommentsTail(of: [
            FeedComment(id: "c1.0", author: "Ana", content: "x", timestamp: Date(timeIntervalSince1970: 999)),
            FeedComment(id: "c1.8", author: "Ana", content: "x", timestamp: Date(timeIntervalSince1970: 998)),
        ])))
    }

    func test_aLike_rebuildsTheOverlay() {
        let comments = Self.comments()
        XCTAssertNotEqual(Self.inputs(comments: comments), Self.inputs(comments: comments, likedIds: ["c1"]))
    }

    func test_aPageOfReplies_rebuildsTheOverlay() {
        let comments = Self.comments()
        let before = ["c1": [FeedComment(id: "r1", author: "Cléo", content: "Oui", parentId: "c1")]]
        var after = before
        after["c1", default: []].append(FeedComment(id: "r2", author: "Dan", content: "Non", parentId: "c1"))
        XCTAssertNotEqual(Self.inputs(comments: comments, replies: before),
                          Self.inputs(comments: comments, replies: after))
    }

    /// Prudence assumée : un contenu égal dans un AUTRE stockage compte pour
    /// différent — un rendu de trop, jamais un rendu manqué.
    func test_equalContentInAnotherStorage_rebuildsRatherThanMisses() {
        XCTAssertNotEqual(Self.inputs(comments: Self.comments()), Self.inputs(comments: Self.comments()))
        XCTAssertTrue(ArrayStorageIdentity.same([FeedComment](), []))
    }

    /// #9893 — la zone de la liste suit le composeur : la changer reconstruit
    /// l'overlay, un tick de la barre non.
    func test_aComposerMove_rebuildsTheOverlay() {
        let comments = Self.comments()
        var moved = Self.inputs(comments: comments)
        moved.zone = StoryCommentsZone.Frame(bottomInset: 382, maxHeight: 415)
        XCTAssertNotEqual(Self.inputs(comments: comments), moved)
    }

    /// La carte place la liste avec la zone sûre que le lecteur a déjà lue.
    @MainActor
    func test_placingTheOverlay_appliesTheLawWithTheReaderSafeBottom() {
        let reading = StoryCommentsZone.ComposerReading(
            state: .expanded, composerHeight: 92, keyboardHeight: 0,
            windowHeight: 956, topReserved: 159)
        let host = StoryCommentsOverlayHost(inputs: Self.inputs(comments: []), make: { _ in fatalError("non rendu") })
        XCTAssertEqual(host.placed(reading).inputs.zone, reading.frame(safeBottom: 34))
        XCTAssertEqual(host.placed(reading).inputs.zone.bottomInset, 34 + 20 + 46)
    }

    /// L'overlay est monté derrière sa comparaison.
    func test_theCardMountsTheOverlay_behindItsComparison() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        func read(_ name: String) throws -> String {
            AppSourceGuard.stripComments(try String(
                contentsOf: root.appendingPathComponent(AppSourceGuard.featureViewPath(name)), encoding: .utf8))
        }
        let canvas = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView+Canvas.swift"))
        XCTAssertTrue(canvas.contains("let makeCommentsOverlay: () -> StoryCommentsOverlayHost"))
        XCTAssertTrue(canvas.contains("makeCommentsOverlay().placed(commentsZoneReading(geometry: geometry)).equatable()"),
                      "la carte place la liste sur son composeur avant la comparaison (#9893)")
        XCTAssertTrue(try read("StoryViewerView.swift").contains("makeCommentsOverlay: { storyCommentsOverlayHost() }"))
    }
}

// MARK: - #25565 — les commentaires du lecteur, par le kit

final class StoryCommentsKitGuardTests: XCTestCase {

    private func source(_ name: String) throws -> String {
        MyStoriesSourceCorpus.strippingComments(
            try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/\(name)"))
    }

    func test_linkTouchMargin_growsTheLink_butStopsHalfwayToTheNeighbor() {
        XCTAssertEqual(StoryCommentThread.linkTouchMargin(drawnHeight: 19, gapToNeighbor: 8), 4, accuracy: 0.001)
        XCTAssertEqual(StoryCommentThread.linkTouchMargin(drawnHeight: 19, gapToNeighbor: 100), 12.5, accuracy: 0.001)
        XCTAssertEqual(StoryCommentThread.linkTouchMargin(drawnHeight: 44, gapToNeighbor: 8), 0, accuracy: 0.001)
    }

    func test_theThread_extendsBothLinks_andWaitsWithTheKitRing() throws {
        let thread = try source("StoryCommentThread.swift")
        XCTAssertEqual(thread.components(separatedBy: ".meeshyTouchMargin(vertical: Self.linkTouchInset)").count - 1, 2)
        XCTAssertFalse(thread.contains("ProgressView("))
        XCTAssertTrue(thread.contains("StoryCommentsLoadingRing()"))
    }

    func test_theOverlay_movesByK26_andDrawsNoCapsuleByHand() throws {
        let overlay = try source("StoryCommentsOverlayView.swift")
        XCTAssertFalse(overlay.contains(".easeOut("))
        XCTAssertFalse(overlay.contains(".easeInOut("))
        XCTAssertFalse(overlay.contains("ProgressView("))
        XCTAssertFalse(overlay.contains("Capsule().fill("))
        XCTAssertTrue(overlay.contains("MeeshyMotion.animation(.travel, reduce: reduceMotion)"))
        XCTAssertTrue(overlay.contains(".meeshyMotion(.rise, value: replyingToStoryComment?.id)"))
        XCTAssertTrue(overlay.contains("leading: .systemImage(\"clock.badge.xmark\"), kind: .err"))
    }

    /// #26315 — la version se choisit par la marque de traduction commune. Les deux moitiés restent gardées : le texte
    /// de la rangée bascule par K26 sur la version choisie, et le geste est animé par la marque, jamais par une courbe
    /// écrite ici.
    func test_theRow_flipsByK26() throws {
        let row = try source("StoryCommentRowView.swift")
        XCTAssertFalse(row.contains(".easeInOut("))
        XCTAssertTrue(row.contains(".meeshyMotion(.flip, value: translation.chosen)"))
        XCTAssertTrue(row.contains("SocialTranslationMark("), "la rangée monte la marque commune, au pied du texte")
        let mark = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/SocialTranslationView.swift")
        XCTAssertFalse(mark.contains(".easeInOut("))
        XCTAssertTrue(mark.contains("meeshyWithMotion(.morph, reduceMotion: reduceMotion) { translation.show(language, of: content) }"))
    }

    /// #25588 — une seule bannière de citation, son ✕ au verre du kit : la réponse privée et la réponse à un commentaire
    /// dans le lecteur de stories, dans un fil et dans le détail d'une publication.
    func test_everyQuoteBanner_isTheSameBanner_withAGlassCancel() throws {
        let shared = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/CommentSheetBanners.swift")
        XCTAssertTrue(shared.contains("MeeshyGlassButton(systemImage: \"xmark\""))
        XCTAssertTrue(shared.contains("size: .s32"))
        let bar = try source("StoryViewerView+CanvasComposerBar.swift")
        let reply = try source("StoryPrivateReply.swift")
        XCTAssertTrue(reply.contains("QuoteBanner("))
        let hosts = try [bar, MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/FeedCommentsSheet+Composer.swift"),
                         MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift")]
        for text in hosts {
            XCTAssertTrue(text.contains("CommentReplyBanner(reply: reply, ground: "))
            XCTAssertFalse(text.contains("a11y.comment.cancel_reply"), "aucune bannière recopiée à la main")
        }
        for text in [bar, reply] {
            XCTAssertFalse(text.contains(".frame(width: 22, height: 22)"))
            XCTAssertFalse(text.contains(".spring("))
        }
        XCTAssertTrue(bar.contains("meeshyWithMotion(.rise, reduceMotion: reduceMotion)"))
    }

    /// Le ✕ se lit sur son fond : verre foncé sur le média du lecteur, verre du thème sur une feuille.
    func test_theCancelGlass_followsTheGroundItSitsOn() {
        XCTAssertEqual(QuoteBanner.Ground.media(showsBottomRule: false).closeTone, .deep)
        XCTAssertEqual(QuoteBanner.Ground.sheet(tint: "6366F1").closeTone, .theme)
    }
}
