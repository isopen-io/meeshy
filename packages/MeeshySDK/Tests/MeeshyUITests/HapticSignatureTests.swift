import XCTest
@testable import MeeshyUI

/// **Cinq voix haptiques** (#25178, #25289, #26929) : l'impact doux du code du Kernel pour tout, la vibration d'échec pour une
/// erreur ou un refus, et deux voix propres à l'enregistrement vocal — son début et sa fin ;
/// la touche d'un code, plus faible que sa réponse.
final class HapticSignatureTests: XCTestCase {

    private static let recordingIntents: Set<HapticSignature.Intent> = [.recordingStarted, .recordingEnded]

    func test_of_errorAndWarning_playTheFailure() {
        XCTAssertEqual(HapticSignature.of(.error), .failure)
        XCTAssertEqual(HapticSignature.of(.warning), .failure)
    }

    func test_of_recordingStarted_playsItsOwnVoice() {
        XCTAssertEqual(HapticSignature.of(.recordingStarted), .recordingStart)
    }

    func test_of_recordingEnded_playsItsOwnVoice() {
        XCTAssertEqual(HapticSignature.of(.recordingEnded), .recordingEnd)
    }

    @MainActor
    func test_of_keyTap_isWeakerThanTheAnswerToTheCode() {
        XCTAssertEqual(HapticSignature.of(.keyTap), .key)
        XCTAssertLessThan(HapticFeedback.keyIntensity, 1)
        XCTAssertGreaterThan(HapticFeedback.keyIntensity, 0)
    }

    func test_of_everyOtherIntent_playsTheSoftImpactOfTheKernelCode() {
        let others = HapticSignature.Intent.allCases.filter {
            $0 != .error && $0 != .warning && $0 != .keyTap && !Self.recordingIntents.contains($0)
        }
        XCTAssertEqual(others.count, 6)
        XCTAssertTrue(others.allSatisfy { HapticSignature.of($0) == .soft },
                      "envoi, réception, appui long, seuil : l'impact doux")
    }

    func test_of_thereAreExactlyFiveVoices() {
        XCTAssertEqual(Set(HapticSignature.Intent.allCases.map { "\(HapticSignature.of($0))" }),
                       ["soft", "key", "failure", "recordingStart", "recordingEnd"])
    }

    func test_of_recordingVoices_differFromEachOtherAndFromTheSoftImpact() {
        let start = HapticSignature.of(.recordingStarted)
        let end = HapticSignature.of(.recordingEnded)
        XCTAssertNotEqual(start, end)
        XCTAssertNotEqual(start, .soft)
        XCTAssertNotEqual(end, .soft)
        XCTAssertNotEqual(start, .failure)
        XCTAssertNotEqual(end, .failure)
    }

    func test_recordingTransition_startingARecording_playsTheStart() {
        XCTAssertEqual(HapticSignature.recordingTransition(wasRecording: false, isRecording: true), .recordingStarted)
    }

    func test_recordingTransition_endingARecording_playsTheEnd() {
        XCTAssertEqual(HapticSignature.recordingTransition(wasRecording: true, isRecording: false), .recordingEnded)
    }

    func test_recordingTransition_noChange_playsNothing() {
        XCTAssertNil(HapticSignature.recordingTransition(wasRecording: true, isRecording: true),
                     "un second « en cours » publié par le recorder ne revibre pas")
        XCTAssertNil(HapticSignature.recordingTransition(wasRecording: false, isRecording: false))
    }
}
