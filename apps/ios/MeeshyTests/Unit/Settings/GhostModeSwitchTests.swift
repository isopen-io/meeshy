import XCTest
import MeeshySDK
@testable import Meeshy

/// #25125 — l'état de l'interrupteur unique « Mode fantôme » : les six traces ET la position. Il n'est stocké nulle
/// part ; il se lit allumé quand TOUT est retenu, éteint quand rien ne l'est, partiel entre les deux.
final class GhostModeSwitchTests: XCTestCase {

    private var everyTrace: Int { TraceKind.allCases.count }

    func test_settingsCount_isTheSixTracesAndThePosition() {
        XCTAssertEqual(GhostModeSwitch.settingsCount, everyTrace + 1)
    }

    func test_state_isOn_onlyWhenEveryTraceIsRetainedAndThePositionMasked() {
        XCTAssertEqual(GhostModeSwitch.state(retainedTraces: everyTrace, positionMasked: true), .on)
        XCTAssertEqual(GhostModeSwitch.state(retainedTraces: everyTrace, positionMasked: false), .partial)
    }

    func test_state_isOff_onlyWhenNothingIsRetainedAndThePositionShows() {
        XCTAssertEqual(GhostModeSwitch.state(retainedTraces: 0, positionMasked: false), .off)
        XCTAssertEqual(GhostModeSwitch.state(retainedTraces: 0, positionMasked: true), .partial)
    }

    func test_retained_countsThePositionAsOneSettingMore() {
        XCTAssertEqual(GhostModeSwitch.retained(traces: 3, positionMasked: false), 3)
        XCTAssertEqual(GhostModeSwitch.retained(traces: 3, positionMasked: true), 4)
    }

    func test_state_isPartial_forEveryCountInBetween() {
        for traces in 1..<everyTrace {
            XCTAssertEqual(GhostModeSwitch.state(retainedTraces: traces, positionMasked: false), .partial, "\(traces)")
            XCTAssertEqual(GhostModeSwitch.state(retainedTraces: traces, positionMasked: true), .partial, "\(traces)")
        }
    }
}
