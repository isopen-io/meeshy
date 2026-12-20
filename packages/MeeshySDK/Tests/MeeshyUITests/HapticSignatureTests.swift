import XCTest
@testable import MeeshyUI

/// **Deux voix haptiques** (#25178) : l'impact doux du code du Kernel pour tout, la vibration d'échec pour une erreur
/// ou un refus — rien d'autre.
final class HapticSignatureTests: XCTestCase {

    func test_errorAndWarning_playTheFailure() {
        XCTAssertEqual(HapticSignature.of(.error), .failure)
        XCTAssertEqual(HapticSignature.of(.warning), .failure)
    }

    func test_everyOtherIntent_playsTheSoftImpactOfTheKernelCode() {
        let others = HapticSignature.Intent.allCases.filter { $0 != .error && $0 != .warning }
        XCTAssertEqual(others.count, 6)
        XCTAssertTrue(others.allSatisfy { HapticSignature.of($0) == .soft })
    }

    func test_thereAreOnlyTwoVoices() {
        XCTAssertEqual(Set(HapticSignature.Intent.allCases.map { "\(HapticSignature.of($0))" }), ["soft", "failure"])
    }
}
