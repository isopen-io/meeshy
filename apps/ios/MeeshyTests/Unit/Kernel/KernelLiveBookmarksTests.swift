import MeeshySDK
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// #26059 — une publication gardée se relit en direct : ce que la carte montre vient de la seule réponse du serveur, ne vit
/// qu'en mémoire, et une panne n'est jamais dite « supprimée ».
@MainActor
final class KernelLiveBookmarksTests: XCTestCase {
    private func post(expiresAt: String? = nil, media: Bool = false) -> APIPost {
        let expiry = expiresAt.map { #","expiresAt":"\#($0)""# } ?? ""
        let image = media ? #"{"id":"m1","fileName":"a.jpg","mimeType":"image/jpeg","fileUrl":"https://cdn.meeshy.test/a.jpg","order":0}"# : ""
        return JSONStub.decode("""
        {"id":"p1","type":"POST","content":"Bonjour","originalLanguage":"fr","createdAt":"2026-12-08T10:00:00.000Z",
         "author":{"id":"a1","username":"awa","displayName":"Awa"},
         "translations":{"en":{"text":"Hello"}},"media":[\(image)]\(expiry)}
        """)
    }

    private func bookmarks(_ answers: [KernelLivePostReader.Reading], image: Data? = nil, languages: [String] = ["en"]) -> KernelLiveBookmarks {
        var remaining = answers
        return KernelLiveBookmarks(readPost: { _ in remaining.count > 1 ? remaining.removeFirst() : remaining[0] },
                                   readImage: { _ in image }, viewer: { "viewer" }, languages: { _ in languages })
    }

    func test_read_servedPublication_showsItInTheReadersLanguage() async {
        let live = bookmarks([.served(post())])
        XCTAssertNil(live.card(of: "p1"), "rien n'est encore lu")
        await live.read("p1")
        XCTAssertEqual(live.card(of: "p1"), .shown)
        XCTAssertEqual(live.content(of: "p1")?.text, "Hello")
    }

    func test_read_image_staysInMemory_andLeavesWithTheContent() async throws {
        let png = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 20)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 20, height: 20)) }
        let live = bookmarks([.served(post(media: true)), .refused(.deleted)], image: png)
        await live.read("p1")
        XCTAssertNotNil(live.images["p1"])
        await live.read("p1", now: later)
        XCTAssertEqual(live.card(of: "p1"), .deleted)
        XCTAssertNil(live.images["p1"])
        XCTAssertNil(live.content(of: "p1"))
    }

    /// La recherche (#26246) lit ce que disent les liens sans demander leur image, une seule fois chacun ; une panne se redemande.
    func test_readTexts_forTheSearch_readsEachLinkOnce_withoutItsImage_andRetriesOnlyAFailure() async {
        let png = Data([1])
        var asked: [String] = [], images = 0, isCut = true
        let answer = post(media: true)
        let live = KernelLiveBookmarks(readPost: { id in
            asked.append(id)
            return id == "coupé" && isCut ? .refused(.unreachable) : .served(answer)
        }, readImage: { _ in images += 1; return png }, viewer: { "viewer" }, languages: { _ in ["en"] })
        let links = (["coupé"] + (1...9).map { "p\($0)" }).map(Self.link)

        live.readTexts(of: links)
        live.readTexts(of: links)
        await waitUntil { links.allSatisfy { live.card(of: $0.linkedId ?? "") != nil } }

        XCTAssertEqual(asked.count, 10, "deux demandes de suite n'en font qu'une")
        XCTAssertEqual(images, 0)
        let finder = KernelKeptFinder()
        XCTAssertEqual(finder.found(links, words: ComposerContactQuery("hello awa"), in: live).count, 9, "l'auteur et le texte, dans la langue du lecteur")
        XCTAssertEqual(finder.found(links, words: ComposerContactQuery("bonjour"), in: live).count, 0, "pas ce que la carte ne montre pas")
        XCTAssertEqual(live.card(of: "coupé"), .unreachable)

        isCut = false
        live.retryTexts(of: links)
        await waitUntil { live.card(of: "coupé") == .shown }
        XCTAssertEqual(asked.count, 11)
        XCTAssertEqual(finder.found(links, words: ComposerContactQuery("hello"), in: live).count, 10, "ce qui vient d'être lu se retrouve aussitôt")
    }

    private static func link(_ id: String) -> KernelKeptEntry {
        KernelKeptEntry(id: "k-\(id)", createdAt: Date(), summary: .link(KernelKeptLink(.post(id: id, type: "POST"), keptAt: "")), clientItemId: "c-\(id)")
    }

    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<100 where !condition() { try? await Task.sleep(nanoseconds: 50_000_000) }
    }

    /// Vu au simulateur : la carte passait de l'attente au contenu, ce qui annulait la lecture de l'image en cours.
    func test_card_onScreen_loadsItsImage_whenTheContentReplacesThePlaceholder() async throws {
        let png = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 20)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 20, height: 20)) }
        let answer = post(media: true)
        let live = KernelLiveBookmarks(readPost: { _ in .served(answer) }, readImage: { _ in
            (try? await Task.sleep(nanoseconds: 300_000_000)) == nil ? nil : png
        }, viewer: { "viewer" }, languages: { _ in ["en"] })
        let screen = RenderedScreen(List {
            ForEach(["p1"], id: \.self) {
                KernelBookmarkCard(postId: $0, type: "POST", keptAt: Date(), bookmarks: live, onOpen: {}).modifier(KernelKeptRowActions(onDelete: {}))
            }
        }, size: CGSize(width: 402, height: 400))
        defer { screen.dismount() }
        for _ in 0..<60 where live.images["p1"] == nil { try? await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertNotNil(live.images["p1"])
    }

    func test_read_aFailureAfterASuccess_keepsWhatWasRead() async {
        let live = bookmarks([.served(post()), .refused(.unreachable)])
        await live.read("p1")
        await live.read("p1", now: later)
        XCTAssertEqual(live.card(of: "p1"), .shown)
    }

    private let later: @MainActor () -> Date = { Date().addingTimeInterval(KernelLiveBookmarks.freshness + 1) }

    /// Faire défiler la liste ne redemande pas ce qui vient d'être lu ; une panne, si.
    func test_read_aCardComingBackOnScreen_asksAgainOnlyOnceTheAnswerIsOld_orFailed() async {
        for (answer, asks) in [(KernelLivePostReader.Reading.served(post()), 1), (.refused(.deleted), 1), (.refused(.unreachable), 2)] {
            var asked = 0
            let live = KernelLiveBookmarks(readPost: { _ in asked += 1; return answer }, readImage: { _ in nil },
                                           viewer: { "viewer" }, languages: { _ in ["en"] })
            await live.read("p1")
            await live.read("p1")
            XCTAssertEqual(asked, asks, "\(answer)")
            await live.read("p1", now: later)
            XCTAssertEqual(asked, asks + 1, "\(answer)")
        }
    }

    func test_retry_afterAFailure_readsAgain() async {
        let live = bookmarks([.refused(.unreachable), .served(post())])
        await live.read("p1")
        XCTAssertEqual(live.card(of: "p1"), .unreachable)
        await live.retry("p1")
        XCTAssertEqual(live.card(of: "p1"), .shown)
    }

    /// L'échéance passe pendant que la carte est à l'écran : son contenu disparaît sans nouvelle réponse.
    func test_content_isGone_onceThePublicationExpires() async throws {
        let live = bookmarks([.served(post(expiresAt: "2030-01-01T00:00:00.000Z"))])
        await live.read("p1")
        let expiry = try XCTUnwrap(live.expiry(of: "p1"))
        XCTAssertNotNil(live.content(of: "p1", now: expiry.addingTimeInterval(-1)))
        XCTAssertNil(live.content(of: "p1", now: expiry.addingTimeInterval(1)))
        XCTAssertEqual(live.card(of: "p1", now: expiry.addingTimeInterval(1)), .unavailable)
    }

    func test_line_deletedHasNoLink_aFailureOffersToRetry_andSaysNothingElse() {
        let deleted = KernelBookmarkCard.Line.of(.deleted, content: nil, type: "POST")
        XCTAssertEqual(deleted.title, KernelBookmarkCopy.deleted)
        XCTAssertEqual(deleted.press, .none)
        XCTAssertEqual(KernelBookmarkCard.Line.of(.unavailable, content: nil, type: "POST").press, .retry)
        let cut = KernelBookmarkCard.Line.of(.unreachable, content: nil, type: "POST")
        XCTAssertEqual(cut.press, .retry)
        XCTAssertNotEqual(cut.title, KernelBookmarkCopy.deleted)
        XCTAssertEqual(KernelBookmarkCard.Line.of(.signedOut, content: nil, type: "POST").press, .none)
        XCTAssertEqual(KernelBookmarkCard.Line.of(.opensElsewhere, content: nil, type: "STORY").press, .open)
        XCTAssertNil(KernelBookmarkCard.Line.of(.opensElsewhere, content: nil, type: "STORY", opens: false).subtitle,
                     "là où la carte ne s'ouvre pas, elle ne dit pas « Ouvrir »")
    }

    func test_place_aStoryOpensInItsReader_aMoodInItsSurface_theRestInItsPage() {
        XCTAssertEqual(KernelBookmarkList.place(of: "p1", type: "status"), .mood(statusId: "p1"))
        XCTAssertEqual(KernelBookmarkList.place(of: "p1", type: "story"), .story(storyId: "p1", commentId: nil))
        XCTAssertEqual(KernelBookmarkList.place(of: "p1", type: "REEL"), .post(postId: "p1", commentId: nil))
    }
}
