import XCTest
@testable import MeeshyUI

/// #25459 — une vidéo se pose dans sa forme FINALE dès la première image.
final class VideoBubbleAspectTests: XCTestCase {

    func test_ratio_knownDimensions_holdBeforeAnyMeasure() {
        XCTAssertEqual(VideoBubbleAspect.ratio(metadata: 9.0 / 16.0, display: nil, thumbnail: nil), 9.0 / 16.0, accuracy: 0.0001)
    }

    func test_ratio_measureThatConfirmsTheDimensions_redrawsNothing() {
        let known: CGFloat = 9.0 / 16.0
        XCTAssertEqual(VideoBubbleAspect.ratio(metadata: known, display: 0.5640, thumbnail: nil), known, accuracy: 0.0001,
            "un écart d'arrondi ne change pas la hauteur de la bulle")
        XCTAssertEqual(VideoBubbleAspect.ratio(metadata: known, display: nil, thumbnail: 0.57), known, accuracy: 0.0001)
    }

    func test_ratio_measureThatContradictsTheDimensions_wins() {
        XCTAssertEqual(VideoBubbleAspect.ratio(metadata: 16.0 / 9.0, display: 9.0 / 16.0, thumbnail: nil), 9.0 / 16.0, accuracy: 0.0001,
            "une vidéo portrait stockée en paysage + rotation s'affiche en portrait")
    }

    func test_ratio_withoutDimensions_takesTheMeasure_thenFallsBack() {
        XCTAssertEqual(VideoBubbleAspect.ratio(metadata: nil, display: nil, thumbnail: 0.75), 0.75, accuracy: 0.0001)
        XCTAssertEqual(VideoBubbleAspect.ratio(metadata: nil, display: 1.2, thumbnail: 0.75), 1.2, accuracy: 0.0001)
        XCTAssertEqual(VideoBubbleAspect.ratio(metadata: nil, display: nil, thumbnail: nil), VideoBubbleAspect.fallback, accuracy: 0.0001)
    }

    func test_ratio_degenerateValues_areIgnored() {
        XCTAssertEqual(VideoBubbleAspect.ratio(metadata: 0, display: .nan, thumbnail: .infinity), VideoBubbleAspect.fallback, accuracy: 0.0001)
    }

    /// Le ratio mesuré se lit SANS attendre l'acteur : une bulle qui se monte le
    /// trouve à sa construction.
    func test_memorized_isReadableSynchronously_afterAStore() async {
        let url = "https://example.com/\(UUID().uuidString).mp4"
        XCTAssertNil(VideoDisplayAspectCache.memorized(for: url))
        await VideoDisplayAspectCache().store(0.5625, for: url)
        XCTAssertEqual(VideoDisplayAspectCache.memorized(for: url) ?? 0, 0.5625, accuracy: 0.0001)
    }

    func test_memorize_followsTheServedAddress() {
        let local = "file:///tmp/\(UUID().uuidString).mov"
        let served = "/api/v1/attachments/\(UUID().uuidString)/file"
        VideoDisplayAspectCache.memorize(0.5625, for: local)
        VideoDisplayAspectCache.memorize(VideoDisplayAspectCache.memorized(for: local) ?? 0, for: served)
        XCTAssertEqual(VideoDisplayAspectCache.memorized(for: served) ?? 0, 0.5625, accuracy: 0.0001)
        VideoDisplayAspectCache.memorize(.nan, for: "nan")
        XCTAssertNil(VideoDisplayAspectCache.memorized(for: "nan"))
    }
}
