import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **« Imager » n'a qu'une porte, et un échange chiffré n'interroge aucun site** (#26087).
@MainActor
final class ImagerOneDoorTests: XCTestCase {

    // MARK: - Une seule porte

    func test_onlyThePresenterBuildsTheWorkshop() throws {
        let root = MyStoriesSourceCorpus.appRoot().appendingPathComponent("Meeshy")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        XCTAssertGreaterThan(files.count, 500, "la garde lit bien l'application")

        let builders = try files.filter {
            AppSourceGuard.stripComments(try AppSourceGuard.text(at: $0)).contains("MessageCardExportSheet(")
        }.map(\.lastPathComponent)

        XCTAssertEqual(builders, ["MessageCardExportPresenter.swift"],
                       "chaque entrée passe par MessageCardExportPresenter.present")
    }

    // MARK: - Lien

    @MainActor
    private final class MockSitePreviews: ImagerSitePreviewProviding {
        var known: LinkMetadata?
        var resolved: LinkMetadata?
        private(set) var asked: [String] = []

        func metadata(for urlString: String) -> LinkMetadata? {
            asked.append(urlString)
            return known
        }

        private(set) var readings: [LinkPreviewReading] = []

        func resolvedMetadata(for urlString: String, reading: LinkPreviewReading) async -> LinkMetadata? {
            asked.append(urlString)
            readings.append(reading)
            return resolved
        }

        nonisolated deinit {}
    }

    private static let site = "https://example.com/article"
    private static let postId = "65a1b2c3d4e5f6a7b8c9d0e1"
    private static let post = "https://meeshy.me/post/\(postId)"

    private static func card(visibility: String?) -> ContentCard {
        let audience = visibility.map { ",\"visibility\":\"\($0)\"" } ?? ""
        let post: APIPost = JSONStub.decode("""
        {"id":"\(postId)","type":"POST","content":"Le coucher de soleil","createdAt":"2026-11-04T09:55:10.287Z",\
        "author":{"id":"a1","username":"amani","displayName":"Amani Diallo"},\
        "likeCount":5,"commentCount":0,"bookmarkCount":12\(audience)}
        """)
        return ContentCard(post: post, preferredLanguages: [])
    }

    private func makeSUT(card: ContentCard? = nil, sites: MockSitePreviews? = nil, readsSites: Bool = true)
        -> (ImagerLinkPreviews, ContentLinkCardViewModelTests.MockContentCardStore, MockSitePreviews) {
        let store = ContentLinkCardViewModelTests.MockContentCardStore()
        store.refreshResult = card.map { .card($0) } ?? .notContent
        let sites = sites ?? MockSitePreviews()
        return (ImagerLinkPreviews(cards: store, sites: sites, readsSites: { readsSites }), store, sites)
    }

    func test_link_endToEndEncrypted_neverAsksASite() async {
        let (sut, _, sites) = makeSUT()

        XCTAssertTrue(sut.known(Self.site, isEndToEndEncrypted: true).settled, "rien à attendre")
        let glimpse = await sut.resolved(Self.site, isEndToEndEncrypted: true)

        XCTAssertEqual(sites.asked, [])
        XCTAssertNil(glimpse.preview)
        XCTAssertTrue(glimpse.settled)
    }

    func test_link_previewsTurnedOff_neverAsksASite() async {
        let (sut, _, sites) = makeSUT(readsSites: false)
        _ = sut.known(Self.site, isEndToEndEncrypted: false)
        _ = await sut.resolved(Self.site, isEndToEndEncrypted: false)
        XCTAssertEqual(sites.asked, [])
    }

    func test_link_externalSite_readsItsPreview() async {
        let (sut, _, sites) = makeSUT()
        let glimpse = await sut.resolved(Self.site, isEndToEndEncrypted: false)
        XCTAssertEqual(sites.asked, [Self.site])
        XCTAssertEqual(sites.readings, [.throughMeeshy], "un échange en clair : le site n'apprend rien de l'appareil")
        XCTAssertNil(glimpse.content)
        XCTAssertTrue(glimpse.settled)
    }

    func test_link_publicMeeshyContent_isPaintedAsItsCard_evenEndToEndEncrypted() async {
        for encrypted in [false, true] {
            let (sut, _, sites) = makeSUT(card: Self.card(visibility: "PUBLIC"))
            let glimpse = await sut.resolved(Self.post, isEndToEndEncrypted: encrypted)
            XCTAssertEqual(glimpse.content?.author, "Amani Diallo")
            XCTAssertEqual(glimpse.content?.text, "Le coucher de soleil")
            XCTAssertEqual(sites.asked, [], "un contenu Meeshy ne passe jamais par le magasin des sites")
        }
    }

    func test_link_reservedOrUnknownAudience_showsOnlyTheAddress() async {
        for visibility in ["FRIENDS", nil] {
            let (sut, _, _) = makeSUT(card: Self.card(visibility: visibility))
            let glimpse = await sut.resolved(Self.post, isEndToEndEncrypted: false)
            XCTAssertNil(glimpse.content, visibility ?? "audience inconnue")
            XCTAssertNil(glimpse.preview)
        }
    }

    func test_request_carriesWhetherTheExchangeIsEndToEndEncrypted() throws {
        for encrypted in [false, true] {
            let message = Message(id: "m", conversationId: "c", senderId: "u-awa", content: "Regarde \(Self.site)", senderName: "Awa")
            let request = try XCTUnwrap(MessageCardExportMenu.request(
                message: message, translations: [], servedText: nil, viewer: .init(id: "me", displayName: "Moi"), handle: nil,
                quotedMessage: nil, conversationTitle: nil, accentColor: "6366F1", quick: false, isEndToEndEncrypted: encrypted))
            XCTAssertEqual(request.isEndToEndEncrypted, encrypted)
            XCTAssertEqual(request.quickly.isEndToEndEncrypted, encrypted, "l'export rapide suit la même loi")
        }
    }
}
