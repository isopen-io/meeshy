import XCTest
@testable import Meeshy
import MeeshySDK

/// **Ce qu'une légende de plein écran SERT, et ce qui se TRADUIT sous elle** (#4934, #26315) : deux projections d'une
/// seule décision, quel texte est la légende de ce média.
final class SocialMediaCaptionServingTests: XCTestCase {

    private func media(_ id: String, caption: String? = nil, type: FeedMediaType = .image) -> FeedMedia {
        FeedMedia(id: id, type: type, url: "https://cdn.test/\(id)", caption: caption)
    }

    private let carrier = SocialCarrierText.from(post: FeedPost(
        id: "p1", author: "alice", authorId: "a1", content: "Le quai au petit matin", originalLanguage: "fr",
        translations: ["en": PostTranslation(text: "The quay at dawn")]
    ))

    func test_oneVisualWithoutItsOwnCaption_servesAndTranslatesTheCarrier() {
        let served = SocialMediaCaption.serving(for: [media("m1")], carrier: carrier)
        XCTAssertEqual(served["m1"]?.text, "Le quai au petit matin")
        XCTAssertEqual(served["m1"]?.content?.target, .init(kind: .post, id: "p1"))
        XCTAssertEqual(served["m1"]?.content?.translations, ["en": "The quay at dawn"])
    }

    /// Le Prisme sert un contenu traduit, jamais un contenu VOISIN traduit.
    func test_anOwnCaption_translatesItself_neverTheCarrier() {
        let served = SocialMediaCaption.serving(for: [media("m1", caption: "La grue rouge")], carrier: carrier)
        XCTAssertEqual(served["m1"]?.text, "La grue rouge")
        XCTAssertEqual(served["m1"]?.content?.target, .init(kind: .mediaCaption, id: "m1"))
        XCTAssertEqual(served["m1"]?.content?.translations, [:])
    }

    /// Au-delà d'un visuel, le texte du porteur décrit le LOT.
    func test_severalVisuals_neverCarryTheCarrierText() {
        XCTAssertTrue(SocialMediaCaption.serving(for: [media("m1"), media("m2")], carrier: carrier).isEmpty)
        let own = SocialMediaCaption.serving(for: [media("m1", caption: "quai"), media("m2", caption: "grue")], carrier: carrier)
        XCTAssertEqual(own.mapValues(\.text), ["m1": "quai", "m2": "grue"])
    }

    func test_noText_producesNoEntry() {
        XCTAssertTrue(SocialMediaCaption.serving(for: [media("m1")], carrier: .none).isEmpty)
    }

    func test_bothProjections_serveTheSameText() {
        let lots: [[FeedMedia]] = [
            [media("m1")], [media("m1", caption: "La grue rouge")], [media("m1"), media("m2")],
            [media("m1", caption: "quai"), media("m2", caption: "grue")], [],
        ]
        for lot in lots {
            XCTAssertEqual(SocialMediaCaption.serving(for: lot, carrier: carrier).mapValues(\.text),
                           SocialMediaCaption.map(for: lot, carrierText: carrier.served), "divergence sur \(lot.map(\.id))")
        }
    }
}
