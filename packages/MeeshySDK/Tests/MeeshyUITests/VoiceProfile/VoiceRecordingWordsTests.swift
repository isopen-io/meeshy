import XCTest
import MeeshySDK
@testable import MeeshyUI

/// L'enregistreur de profil vocal dit ses nombres par le format du catalogue,
/// et la croix d'un échantillon nomme celui qu'elle retire (#25634).
@MainActor
final class VoiceRecordingWordsTests: XCTestCase {

    func test_sampleTitle_carriesItsNumber_neverAPlaceholder() {
        let title = VoiceRecordingWords.sampleTitle(3)
        XCTAssertTrue(title.contains("3"), title)
        XCTAssertFalse(title.contains("%"), title)
    }

    func test_removeSampleLabel_namesTheSample_andDiffersFromItsTitle() {
        let label = VoiceRecordingWords.removeSampleLabel(2)
        XCTAssertTrue(label.contains("2"), label)
        XCTAssertFalse(label.contains("%"), label)
        XCTAssertNotEqual(label, VoiceRecordingWords.sampleTitle(2))
    }

    func test_minimumDurationText_carriesTheSeconds() {
        let text = VoiceRecordingWords.minimumDurationText(10)
        XCTAssertTrue(text.contains("10"), text)
        XCTAssertFalse(text.contains("%"), text)
    }

    func test_languageChip_isIdentifiedByItsCode_andNeverUntitled() {
        let chip = VoiceRecordingWords.languageChip("fr")
        XCTAssertEqual(chip.id, "fr")
        XCTAssertFalse(chip.title.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    func test_recorder_movesNoLocalSpring_andItsButtonsAreKit() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/VoiceProfile/VoiceRecordingView.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        XCTAssertFalse(source.contains(".spring("))
        XCTAssertTrue(source.contains("MeeshyWaveBars("))
        XCTAssertTrue(source.contains("MeeshyChipRow("))
        XCTAssertTrue(source.contains("kind: .accent, width: .fill"))
        XCTAssertTrue(source.contains("MeeshyTapTarget.inset(forVisualSide: MeeshyIconSize.md)"))
        XCTAssertFalse(source.contains("defaultValue: \"Échantillon \\("))
    }
}
