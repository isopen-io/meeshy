import XCTest
import UIKit
@testable import MeeshyUI
@testable import MeeshySDK

/// #26806 — la carte d'une publication sur la scène : sa taille ne saute pas,
/// une lecture suffit, et une image qui PART ne montre que du public.
@MainActor
final class SceneContentCardLayerTests: XCTestCase {

    private final class FakeProvider: SceneContentCardProviding {
        var held: SceneContentCardFace?
        var served: [SceneContentCardFace] = []
        private(set) var refreshes = 0

        nonisolated deinit {}

        func title(of kind: PostType) -> String { kind.rawValue }
        func remembered(_ ref: SceneContentRef) -> SceneContentCardFace? { held }
        func refresh(_ ref: SceneContentRef, show: @escaping @MainActor (SceneContentCardFace) -> Void) async {
            refreshes += 1
            served.forEach(show)
        }
        func facts(about url: URL) async -> SceneLinkFacts { .none }
    }

    override func tearDown() async throws {
        SceneContentCards.provider = nil
        try await super.tearDown()
    }

    private let geometry = CanvasGeometry(renderSize: CGSize(width: 402, height: 715))
    private let publication = SceneContentRef(postId: "66f0c0ffee0000000000c0de", type: .reel)

    private func provide(_ provider: FakeProvider) {
        SceneContentCards.provider = provider
    }

    private func sticker(templateId: String = StickerTemplateCatalog.ID.linkCard) -> StorySticker {
        StorySticker(id: "card", emoji: "\u{1F517}", templateId: templateId,
                     slots: publication.slots(origin: "https://meeshy.me"))
    }

    private func face(_ text: String = "Coucher de soleil", mayTravel: Bool = false) -> SceneContentCardFace {
        SceneContentCardFace(state: .ready, kind: .reel, kindTitle: "Réel", author: "Amani", text: text,
                             counts: .init(views: 1234, likes: 5, comments: 2), mayTravel: mayTravel)
    }

    private func makeLayer(_ sticker: StorySticker, once: Bool = false) -> StoryStickerLayer {
        let layer = StoryStickerLayer()
        layer.configure(with: sticker, geometry: geometry, mode: once ? .edit : .play, renderScale: 2,
                        imageCache: once ? ComposerImageCacheReader(images: [:], version: 0) : nil)
        return layer
    }

    private func shows(_ layer: StoryStickerLayer, _ face: SceneContentCardFace) throws -> Bool {
        let drawn = try XCTUnwrap(SceneContentCardRenderer.image(face))
        return (layer.contents as AnyObject?) === (drawn as AnyObject)
    }

    // MARK: - La couche vivante

    func test_aKnownPublication_isShownAtOnce_andReadOnceForSeveralRenders() async throws {
        let provider = FakeProvider()
        provider.held = face()
        provide(provider)
        let layer = makeLayer(sticker())
        XCTAssertTrue(try shows(layer, face()))
        layer.configure(with: sticker(), geometry: geometry, mode: .play, renderScale: 2)
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(provider.refreshes, 1)
    }

    func test_aBetterFace_replacesTheFirst_withoutMovingTheCard() async throws {
        let provider = FakeProvider()
        let read = face("Lu chez le lecteur")
        provider.served = [read]
        provide(provider)
        let layer = makeLayer(sticker())
        let size = layer.bounds.size
        for _ in 0..<200 where !(try shows(layer, read)) { await Task.yield() }
        XCTAssertTrue(try shows(layer, read))
        XCTAssertEqual(layer.bounds.size, size)
        XCTAssertGreaterThan(size.width, 0)
    }

    func test_theOtherForms_neverReadThePublication() async {
        let provider = FakeProvider()
        provider.held = face()
        provide(provider)
        for form in SceneLinkStyle.ordered where form != StickerTemplateCatalog.ID.linkCard {
            XCTAssertNil(makeLayer(sticker(templateId: form)).contentCard, form)
        }
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(provider.refreshes, 0)
    }

    // MARK: - Une image qui part

    func test_aOneShotRender_staysNeutral_unlessThePublicationIsPublic() async throws {
        let provider = FakeProvider()
        provide(provider)
        provider.held = face("Réservé aux amis")
        XCTAssertFalse(try shows(makeLayer(sticker(), once: true), face("Réservé aux amis")))
        provider.held = face("Public", mayTravel: true)
        XCTAssertTrue(try shows(makeLayer(sticker(), once: true), face("Public", mayTravel: true)))
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(provider.refreshes, 0, "un rendu en un coup ne lance aucune lecture")
    }

    // MARK: - La face et son dessin

    func test_theCardSize_followsTheSharedLayout() {
        let size = SceneContentCardRenderer.size(side: CGFloat(SceneContentCardLayout.designSide))
        XCTAssertEqual(size, CGSize(width: SceneContentCardLayout.width, height: SceneContentCardLayout.height))
    }

    func test_everyState_drawsACard() {
        let states: [SceneContentCardFace] = [
            face(), .neutral(publication),
            SceneContentCardFace(state: .unavailable, kind: .story, kindTitle: "Story"),
        ]
        for state in states {
            XCTAssertNotNil(SceneContentCardRenderer.image(state), state.state.rawValue)
        }
    }

    func test_twoFacesThatDiffer_neverShareADrawing() {
        XCTAssertNotEqual(face("A").renderKey, face("B").renderKey)
        XCTAssertEqual(face("A").renderKey, face("A").renderKey)
        XCTAssertNotEqual(face().renderKey, SceneContentCardFace.neutral(publication).renderKey)
    }

    func test_aFriendsOnlyPost_neverTravels() throws {
        func card(_ audience: String) throws -> SceneContentCardFace {
            let json = """
            {"id":"\(publication.postId)","type":"REEL","content":"Coucher de soleil","visibility":"\(audience)",\
            "createdAt":"2026-11-04T09:55:10.287Z","author":{"id":"a1","username":"amani","displayName":"Amani Diallo"},\
            "viewCount":1234,"likeCount":5,"commentCount":2}
            """
            let post = try MeeshyCoders.decoder(.api).decode(APIPost.self, from: Data(json.utf8))
            return SceneContentCardFace(card: ContentCard(post: post, preferredLanguages: []), kindTitle: "Réel", cover: nil)
        }
        let shared = try card("PUBLIC")
        XCTAssertTrue(shared.mayTravel)
        XCTAssertEqual(shared.author, "Amani Diallo")
        XCTAssertEqual(shared.counts, .init(views: 1234, likes: 5, comments: 2))
        XCTAssertFalse(try card("FRIENDS").mayTravel)
    }
}
