import XCTest
@testable import Meeshy
import MeeshySDK

final class PostSearchServiceTests: XCTestCase {

    private func page(_ items: String) -> PaginatedAPIResponse<[APIPost]> {
        JSONStub.decode("""
        {"success":true,"data":[\(items)],"pagination":{"limit":30,"hasMore":false,"nextCursor":null}}
        """)
    }

    private func post(id: String, type: String, content: String, translations: String = "null") -> String {
        """
        {"id":"\(id)","type":"\(type)","visibility":"PUBLIC","content":"\(content)","originalLanguage":"en",
         "createdAt":"2026-11-02T10:00:00.000Z","translations":\(translations),
         "author":{"id":"u1","username":"ami","displayName":"Aminata"}}
        """
    }

    /// Trois publications anglaises, dont une traduite en français, cherchées depuis une interface en français.
    private func found(accountDisplay: String?) async -> GlobalSearchLeg<GlobalSearchPostResult> {
        let api = MockAPIClientForApp()
        api.stub("/posts/search", result: page([
            post(id: "p1", type: "POST", content: "Hello world", translations: #"{"fr":{"text":"Bonjour le monde"}}"#),
            post(id: "r1", type: "REEL", content: "dance"),
            post(id: "s1", type: "STORY", content: "sunset"),
        ].joined(separator: ",")))
        let displays = TranslationDisplayStore(suiteName: "meeshy.tests.post-search.\(UUID().uuidString)")
        displays.adoptAccount(accountDisplay)
        let service = PostSearchService(api: api, displays: displays, interfaceLanguage: { "fr" })
        return await service.searchPosts(
            query: "hello",
            reader: MeeshyUser(id: "me", username: "lecteur", systemLanguage: "fr", deviceLocale: "fr")
        )
    }

    func test_searchPosts_byDefault_servesEachKind_inItsOriginalText() async {
        let leg = await found(accountDisplay: nil)

        XCTAssertNil(leg.failure)
        XCTAssertEqual(leg.items.map(\.kind), [.post, .reel, .story])
        XCTAssertEqual(leg.items.map(\.text), ["Hello world", "dance", "sunset"], "l'original se montre sans réglage (#26310)")
        XCTAssertEqual(leg.items.first?.authorName, "Aminata")
    }

    func test_searchPosts_translatingAutomatically_servesThePrismText() async {
        let leg = await found(accountDisplay: "translated")

        XCTAssertEqual(leg.items.map(\.text), ["Bonjour le monde", "dance", "sunset"], "le texte d'un post suit le Prisme du lecteur")
    }

    func test_searchPosts_aKindTheSearchDoesNotCover_isLeftOut() async {
        let api = MockAPIClientForApp()
        api.stub("/posts/search", result: page(post(id: "m1", type: "STATUS", content: "hello")))

        let leg = await PostSearchService(api: api).searchPosts(query: "hello", reader: nil)

        XCTAssertTrue(leg.items.isEmpty)
    }

    func test_searchPosts_networkFailure_saysSo() async {
        let api = MockAPIClientForApp()
        api.errorToThrow = URLError(.notConnectedToInternet)

        let leg = await PostSearchService(api: api).searchPosts(query: "hello", reader: nil)

        XCTAssertTrue(leg.items.isEmpty)
        XCTAssertNotNil(leg.failure, "une panne ne se confond pas avec un vide")
    }
}
