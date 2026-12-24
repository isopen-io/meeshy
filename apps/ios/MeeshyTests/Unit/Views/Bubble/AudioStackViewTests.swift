import XCTest
import MeeshySDK
@testable import Meeshy

/// #10654 — un message à plusieurs vocaux les montre l'un sous l'autre, sous UN
/// seul pied. Chaque ligne garde son rang pour VoiceOver, que le pager i/N disait à l'œil.
@MainActor
final class AudioStackViewTests: XCTestCase {

    // MARK: - Rang annoncé par VoiceOver

    func test_rowAccessibilityLabel_secondOfThree_speaksRankAndTotal() {
        let label = AudioStackView.rowAccessibilityLabel(index: 1, count: 3)

        XCTAssertTrue(label.contains("2"), label)
        XCTAssertTrue(label.contains("3"), label)
        XCTAssertFalse(label.contains("bubble.audio"), "la clé ne doit jamais être lue brute : \(label)")
    }

    func test_rowAccessibilityLabel_eachRow_isDistinct() {
        let labels = (0..<3).map { AudioStackView.rowAccessibilityLabel(index: $0, count: 3) }

        XCTAssertEqual(Set(labels).count, 3)
    }

    // MARK: - #10678 — chaque piste reçoit ce que reçoit un vocal seul

    private func audioAttachment(_ id: String) -> MessageAttachment {
        MessageAttachment(id: id, mimeType: "audio/mp4", fileUrl: "https://example.test/\(id).m4a")
    }

    func test_fullscreenOpener_secondTrack_opensThatTrackNotTheFirst() {
        var opened: [String] = []
        let second = audioAttachment("a2")

        let opener = AudioStackView.fullscreenOpener(for: second, via: { opened.append($0.id) })
        opener?()

        XCTAssertEqual(opened, ["a2"])
    }

    func test_fullscreenOpener_withoutConversationOpener_isNilSoTheLocalCoverServes() {
        XCTAssertNil(AudioStackView.fullscreenOpener(for: audioAttachment("a1"), via: nil))
    }
}
