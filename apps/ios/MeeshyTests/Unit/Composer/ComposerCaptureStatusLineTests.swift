import XCTest
@testable import Meeshy

/// **Au viseur, un seul message d'état à la fois** (OPUS-19, CAM-9) : enregistrement >
/// retardateur > alerte thermique > astuce, rien quand tout va bien.
final class ComposerCaptureStatusLineTests: XCTestCase {

    private typealias Line = ComposerCaptureStatusLine

    private func message(recording: Bool = false, elapsed: TimeInterval = 0, timer: Int? = nil,
                         thermal: Bool = false, hint: Bool = false) -> Line.Message? {
        Line.message(recording: recording, elapsed: elapsed, timerRemaining: timer, thermal: thermal, hint: hint)
    }

    private func capsule(recording: Bool = false, timer: Int? = nil,
                         thermal: Bool = false, hint: Bool = false) -> Line.Message? {
        Line.capsule(recording: recording, elapsed: 4, timerRemaining: timer, thermal: thermal, hint: hint)
    }

    func test_message_allQuiet_isNil() {
        XCTAssertNil(message())
        XCTAssertNil(capsule())
    }

    func test_message_eachAlone_speaks() {
        XCTAssertEqual(message(recording: true, elapsed: 7), .recording(elapsed: 7))
        XCTAssertEqual(message(timer: 3), .timer(remaining: 3))
        XCTAssertEqual(message(thermal: true), .thermal)
        XCTAssertEqual(message(hint: true), .hint)
    }

    func test_message_recordingBeatsEveryOther() {
        XCTAssertEqual(message(recording: true, elapsed: 2, timer: 10), .recording(elapsed: 2))
        XCTAssertEqual(message(recording: true, elapsed: 2, thermal: true), .recording(elapsed: 2))
        XCTAssertEqual(message(recording: true, elapsed: 2, hint: true), .recording(elapsed: 2))
        XCTAssertEqual(message(recording: true, elapsed: 2, timer: 3, thermal: true, hint: true),
                       .recording(elapsed: 2))
    }

    func test_message_timerBeatsThermalAndHint() {
        XCTAssertEqual(message(timer: 10, thermal: true), .timer(remaining: 10))
        XCTAssertEqual(message(timer: 10, hint: true), .timer(remaining: 10))
        XCTAssertEqual(message(timer: 1, thermal: true, hint: true), .timer(remaining: 1))
    }

    func test_message_thermalBeatsHint() {
        XCTAssertEqual(message(thermal: true, hint: true), .thermal)
    }

    /// Le chrono a sa puce, le compte son grand chiffre : la capsule ne les répète pas.
    func test_capsule_carriesOnlyThermalAndHint() {
        XCTAssertNil(capsule(recording: true))
        XCTAssertNil(capsule(timer: 3))
        XCTAssertEqual(capsule(thermal: true), .thermal)
        XCTAssertEqual(capsule(hint: true), .hint)
    }

    /// Un message plus prioritaire, rendu ailleurs, fait taire la capsule : jamais deux états à l'écran.
    func test_capsule_silentWhileHigherPrioritySpeaksElsewhere() {
        XCTAssertNil(capsule(recording: true, thermal: true, hint: true))
        XCTAssertNil(capsule(timer: 10, thermal: true, hint: true))
        XCTAssertEqual(capsule(thermal: true, hint: true), .thermal)
    }

    func test_showsInCapsule() {
        XCTAssertFalse(Line.Message.recording(elapsed: 0).showsInCapsule)
        XCTAssertFalse(Line.Message.timer(remaining: 3).showsInCapsule)
        XCTAssertTrue(Line.Message.thermal.showsInCapsule)
        XCTAssertTrue(Line.Message.hint.showsInCapsule)
    }
}
