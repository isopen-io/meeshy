import XCTest
@testable import Meeshy
@testable import MeeshySDK
import MeeshyUI

/// « Envoyer » et « Partager » créent tous deux le lien suivi de l'utilisateur
/// (#14310, #14311) — une seule frappe, une seule loi d'audience.
@MainActor
final class TrackedShareLinkTests: XCTestCase {

    private func card(_ subject: ShareSubject) -> ShareCard {
        guard case .card(let card) = subject else { fatalError("une carte attendue") }
        return card
    }

    private func story(visibility: String?) -> StoryItem {
        StoryItem(id: "s1", content: "story", media: [], storyEffects: nil,
                  createdAt: Date(), expiresAt: nil, visibility: visibility, isViewed: false)
    }

    private func group() -> StoryGroup {
        StoryGroup(id: "author", username: "moussa", avatarColor: "FF2E63", stories: [])
    }

    // MARK: - La loi d'audience

    func test_mintsTrackedLink_forPostsReelsAndPublicStoriesOnly() {
        XCTAssertTrue(card(.publication(id: "p", isReel: false, authorName: "a")).mintsTrackedLink)
        XCTAssertTrue(card(.publication(id: "p", isReel: true, authorName: "a")).mintsTrackedLink)
        XCTAssertTrue(card(.story(id: "s", authorName: "a", isPublic: true)).mintsTrackedLink)
        XCTAssertFalse(card(.story(id: "s", authorName: "a", isPublic: false)).mintsTrackedLink,
                       "Un lien /l/ s'ouvre sans compte : une story non publique n'en reçoit pas.")
    }

    func test_publication_pointsAtThePostDetail_withItsKind() {
        let reel = card(.publication(id: "p9", isReel: true, authorName: "a"))
        XCTAssertEqual(reel.kind, .reel)
        XCTAssertEqual(reel.url?.absoluteString, "https://meeshy.me/reel/p9")
        let post = card(.publication(id: "p9", isReel: false, authorName: "a"))
        XCTAssertEqual(post.kind, .post)
        XCTAssertEqual(post.url?.absoluteString, "https://meeshy.me/post/p9")
        let mood = card(.publication(id: "p9", isReel: false, authorName: "a", type: .status))
        XCTAssertEqual(mood.kind, .post)
        XCTAssertEqual(mood.url?.absoluteString, "https://meeshy.me/mood/p9", "une humeur part à son adresse (#22422)")
    }

    func test_directAddress_isCanonicalByNature_andAnUnknownNatureReadsAsAPost() {
        func post(_ type: String?) -> FeedPost {
            FeedPost(id: "c1", author: "Aïssa", authorId: "u1", type: type, content: "")
        }

        XCTAssertEqual(ShareableLink.directAddress(of: post("POST")), "https://meeshy.me/post/c1")
        XCTAssertEqual(ShareableLink.directAddress(of: post("REEL")), "https://meeshy.me/reel/c1")
        XCTAssertEqual(ShareableLink.directAddress(of: post("STORY")), "https://meeshy.me/story/c1")
        XCTAssertEqual(ShareableLink.directAddress(of: post("STATUS")), "https://meeshy.me/mood/c1")
        XCTAssertEqual(ShareableLink.directAddress(of: post(nil)), "https://meeshy.me/post/c1")
        XCTAssertEqual(ShareableLink.fallback(for: post("REEL"))?.url.absoluteString, "https://meeshy.me/reel/c1")
    }

    func test_theOldAddress_isStillRead() {
        XCTAssertEqual(ContentLinkTarget.parse("https://meeshy.me/feeds/post/0123456789abcdef01234567"),
                       .content(ContentPathTarget(postId: "0123456789abcdef01234567", type: nil)))
    }

    // MARK: - La frappe

    func test_mint_asksTheGatewayForTheUsersLink_taggedByGesture() async {
        let service = MockPostService()

        let url = await TrackedShareLink.mint(for: card(.publication(id: "p1", isReel: true, authorName: "a")),
                                              gesture: .shareOut, service: service, isOnline: true)

        XCTAssertEqual(url?.absoluteString, "https://meeshy.me/l/mock123")
        XCTAssertEqual(service.lastSharePostId, "p1")
        XCTAssertEqual(service.lastShareGenerateLink, true)
        XCTAssertEqual(service.lastSharePlatform, "system")
    }

    func test_mint_neverCallsTheGateway_forAPrivateStory_orOffline() async {
        let service = MockPostService()

        let privateStory = await TrackedShareLink.mint(for: card(.story(id: "s", authorName: "a", isPublic: false)),
                                                       gesture: .send, service: service, isOnline: true)
        let offline = await TrackedShareLink.mint(for: card(.publication(id: "p", isReel: false, authorName: "a")),
                                                  gesture: .send, service: service, isOnline: false)

        XCTAssertNil(privateStory)
        XCTAssertNil(offline)
        XCTAssertEqual(service.shareCallCount, 0)
    }

    func test_outgoingURL_fallsBackToTheDirectAddress_whenTheGatewayFails() async {
        let service = MockPostService()
        service.shareResult = .failure(URLError(.notConnectedToInternet))

        let url = await TrackedShareLink.outgoingURL(for: card(.publication(id: "p1", isReel: false, authorName: "a")),
                                                     service: service, isOnline: true)

        XCTAssertEqual(url?.absoluteString, "https://meeshy.me/post/p1")
    }

    // MARK: - « Partager » d'une story (menu ⋯)

    func test_storyOutsideShare_publicStory_carriesTheTrackedLink_toTheSystemSheet() async {
        let service = MockPostService()

        let wrapper = await StoryOutsideShare.wrapper(story: story(visibility: "PUBLIC"), group: group(),
                                                      service: service, isOnline: true)

        XCTAssertEqual(wrapper?.outgoing?.url.absoluteString, "https://meeshy.me/l/mock123")
        XCTAssertEqual(service.shareCallCount, 1)
    }

    func test_storyOutsideShare_privateStory_sharesItsDirectAddress_withoutMinting() async {
        let service = MockPostService()

        let wrapper = await StoryOutsideShare.wrapper(story: story(visibility: "FRIENDS"), group: group(),
                                                      service: service, isOnline: true)

        XCTAssertEqual(wrapper?.outgoing?.url.absoluteString, "https://meeshy.me/story/s1")
        XCTAssertEqual(service.shareCallCount, 0)
    }
}

/// Le rail du lecteur de réels porte « Envoyer », qui ouvre la feuille Meeshy (#14310).
final class ReelRailSendWiringGuardTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        try MyStoriesSourceCorpus.text(of: path)
    }

    func test_theReelRail_offersSend_andThePlayerPresentsTheMeeshySheet() throws {
        let rail = try source("Meeshy/Features/Main/Views/ReelsPlayerView+ActionRail.swift")
        XCTAssertTrue(rail.contains("\"reels.action.send\""))
        XCTAssertTrue(rail.contains("action: onSend"))

        let player = try source("Meeshy/Features/Main/Views/ReelsPlayerView.swift")
        XCTAssertTrue(player.contains("ReelSend.open(reel)"))
        XCTAssertTrue(player.contains(".modifier(ReelShareSheets("))

        let sheets = try source("Meeshy/Features/Main/Views/ReelsPlayerView+Send.swift")
        XCTAssertTrue(sheets.contains("ShareSheetView("), "« Envoyer » ouvre la feuille Meeshy.")
        XCTAssertFalse(sheets.contains("ShareSheet(activityItems:"),
                       "Le lecteur n'a plus de feuille système à lui : « Partager » vit dans la vue d'envoi (#21306).")
        XCTAssertFalse(player.contains("shareableLink"), "Aucun état mort de feuille système dans le lecteur.")

        let sendView = try source("Meeshy/Features/Share/ShareSheetView+Actions.swift")
        XCTAssertTrue(sendView.contains("[ShareAction.shareOut,"),
                      "« Partager » hors de Meeshy est le premier outil de la vue d'envoi (#21306).")
    }

    /// « Envoyer » n'est offert qu'une fois dans le lecteur (#25982) : le rail le
    /// porte, le ⋯ de la barre haute ne le redit pas.
    func test_theReelMoreMenu_doesNotRepeatTheRailSend() throws {
        let file = try source("Meeshy/Features/Main/Views/ReelsPlayerView+ActionRail.swift")
        let menuStart = try XCTUnwrap(file.range(of: "struct ReelMoreOptionsMenu"))
        let rail = String(file[..<menuStart.lowerBound])
        let menu = String(file[menuStart.lowerBound...])
        XCTAssertTrue(rail.contains("\"reels.action.send\""), "le rail porte « Envoyer »")
        XCTAssertFalse(menu.contains("\"feed.post.send\""), "le ⋯ du lecteur ne redit pas « Envoyer » du rail")
        XCTAssertFalse(menu.contains("onShare"), "le ⋯ du lecteur n'a plus de rappel d'envoi")

        let player = try source("Meeshy/Features/Main/Views/ReelsPlayerView.swift")
        let mount = try XCTUnwrap(player.range(of: "ReelMoreOptionsMenu("))
        let mountArguments = String(player[mount.upperBound...].prefix(400))
        XCTAssertFalse(mountArguments.contains("onShare:"), "le lecteur ne passe plus d'envoi au ⋯")
    }
}

/// Le bouton de la barre d'actions d'un post dit « Envoyer » et ouvre la
/// feuille Meeshy. Depuis #21306 (porteur 2026-12-02), « Partager » hors de
/// Meeshy vit DANS la vue d'envoi, avec « Enregistrer » le média ; le ⋯ n'a
/// plus de « Partager » de premier niveau : son entrée est « Envoyer » aussi.
final class FeedPostSendWiringGuardTests: XCTestCase {

    func test_thePostActionBar_sendsIntoMeeshy_andTheMenuDoesNotRepeatIt() throws {
        let bar = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/FeedPostActionsBar.swift")
        XCTAssertTrue(bar.contains("\"feed.post.send\""))
        XCTAssertTrue(bar.contains("sent = SharedContentWrapper(subject: sendSubject)"))
        XCTAssertTrue(bar.contains(".modifier(MeeshySendSheet(sent: $sent, onSave: onSaveMedia))"),
                      "La vue d'envoi de la barre porte « Enregistrer » le média du post (#21306).")
        XCTAssertFalse(bar.contains("onShare"), "La barre n'ouvre plus la feuille système.")

        let card = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/FeedPostCard.swift")
        XCTAssertTrue(card.contains("sendSubject: .publication(post)"))
        let header = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/FeedPostCard+Header.swift")
        XCTAssertFalse(header.contains("onShare"), "« Envoyer » a son avion en papier dans la rangée : le ⋯ ne le redit pas (#21859).")
        XCTAssertFalse(header.contains("\"feed.post.send\""), "Le ⋯ ne redit pas « Envoyer » (#21859).")
        XCTAssertFalse(header.contains("\"feed.post.share\""), "Plus de « Partager » de premier niveau dans le ⋯ (#21306).")
    }

    /// « Envoyer » n'a plus qu'un chemin, l'avion en papier de la rangée, qui
    /// présente lui-même la vue d'envoi Meeshy (#21859) : la carte ne délègue
    /// plus d'envoi à son hôte, et aucun hôte ne sort de Meeshy par la feuille
    /// SYSTÈME (#21306).
    func test_everyPostCardHost_neverSendsToTheSystemSheet_andTheCardNoLongerDelegatesSending() throws {
        let card = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/FeedPostCard.swift")
        XCTAssertFalse(card.contains("var onShare"), "La carte ne délègue plus « Envoyer » : la rangée l'ouvre elle-même.")
        let hosts = [
            "Meeshy/Features/Main/Views/RootViewComponents.swift",
            "Meeshy/Features/Profile/Views/ProfileUserPostsList.swift",
            "Meeshy/Features/Community/CommunityPostsTab.swift",
            "Meeshy/Features/Main/Views/HashtagResultsView.swift",
            "Meeshy/Features/Main/Views/BookmarksView.swift",
        ]
        for host in hosts {
            let source = try MyStoriesSourceCorpus.text(of: host)
            XCTAssertTrue(source.contains("FeedPostCard("), "\(host) ne monte plus la carte du fil : liste à revoir.")
            XCTAssertFalse(source.contains("ShareSheet(activityItems:"), "\(host) : « Envoyer » du ⋯ ouvre la feuille système.")
        }
    }
}

/// Le rail des réels nomme ses boutons comme celui de la story (#14323) : le
/// compte quand il y en a un, sinon le nom de l'action.
@MainActor
final class ReelRailCaptionTests: XCTestCase {
    func test_caption_isTheCount_whenThereIsOne() {
        XCTAssertEqual(ReelRailCaption.text(count: 12, label: "Envoyer"), CompactCountLabel.text(12))
    }

    func test_caption_isTheActionName_withoutCount() {
        XCTAssertEqual(ReelRailCaption.text(count: 0, label: "Envoyer"), "Envoyer")
    }
}

/// Un post ou un réel envoyé nomme son auteur par son NOM AFFICHÉ, comme la
/// story et Android — le pseudo n'en est que le repli (#14324).
@MainActor
final class PublicationSendAuthorTests: XCTestCase {
    private func post(displayed: String, username: String?, comments: Int = 0, commentCount: Int? = nil) -> FeedPost {
        FeedPost(id: "p1", author: displayed, authorId: "a1", authorUsername: username, content: "",
                 comments: (0..<comments).map { FeedComment(id: "c\($0)", author: "x", content: "c") },
                 commentCount: commentCount)
    }

    private func authorName(_ subject: ShareSubject) -> String? {
        guard case .card(let card) = subject else { return nil }
        return card.authorName
    }

    func test_aSentPost_namesItsAuthorByDisplayName() {
        XCTAssertEqual(authorName(.publication(post(displayed: "Recette Retrait", username: "recretrait_b"))), "Recette Retrait")
    }

    func test_aSentReel_namesItsAuthorByDisplayName() {
        XCTAssertEqual(authorName(ReelSend.subject(for: post(displayed: "Recette Retrait", username: "recretrait_b"))), "Recette Retrait")
    }

    func test_theCommentsLink_countsTheServedTotal_notTheLoadedPreview() {
        XCTAssertEqual(post(displayed: "A", username: nil, comments: 3, commentCount: 10).servedCommentTotal, 10)
        XCTAssertEqual(post(displayed: "A", username: nil, comments: 3, commentCount: 1).servedCommentTotal, 3)
    }
}
