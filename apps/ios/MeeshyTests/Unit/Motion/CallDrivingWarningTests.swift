import XCTest
import MeeshySDK
@testable import Meeshy

/// « Peut-être au volant » (#18754, ACT-02) : un avertissement AVANT l'appel quand le mode servi et non expiré de la
/// personne appelée est `automotive` ; un seul geste de plus, jamais un blocage.
@MainActor
final class CallDrivingWarningTests: XCTestCase {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    @MainActor
    private final class FakeAsker: CallDrivingAsking {
        var answer: CallDrivingAnswer
        private(set) var askedNames: [String] = []
        init(_ answer: CallDrivingAnswer) { self.answer = answer }
        nonisolated deinit {}
        func ask(name: String) async -> CallDrivingAnswer {
            askedNames.append(name)
            return answer
        }
    }

    private func state(_ mode: MotionMode, expiresIn: TimeInterval = 600) -> MotionState {
        MotionState(userId: "peer", mode: mode, since: t0.addingTimeInterval(-300), expiresAt: t0.addingTimeInterval(expiresIn))
    }

    private func makeSUT(_ served: MotionState?, answer: CallDrivingAnswer) -> (CallDrivingWarning, FakeAsker) {
        let asker = FakeAsker(answer)
        let t0 = self.t0
        return (CallDrivingWarning(state: { $0 == "peer" ? served : nil }, asker: asker, now: { t0 }), asker)
    }

    func test_mayCall_inACar_asksFirst_withTheName() async {
        let (sut, asker) = makeSUT(state(.automotive), answer: .callAnyway)
        let allowed = await sut.mayCall(userId: "peer", displayName: "Awa")
        XCTAssertTrue(allowed)
        XCTAssertEqual(asker.askedNames, ["Awa"])
    }

    func test_mayCall_inACar_cancelled_doesNotCall() async {
        let (sut, _) = makeSUT(state(.automotive), answer: .cancel)
        let allowed = await sut.mayCall(userId: "peer", displayName: "Awa")
        XCTAssertFalse(allowed)
    }

    func test_mayCall_theWarningCouldNotShow_neverBlocks() async {
        let (sut, _) = makeSUT(state(.automotive), answer: .unavailable)
        let allowed = await sut.mayCall(userId: "peer", displayName: "Awa")
        XCTAssertTrue(allowed)
    }

    func test_mayCall_anotherMode_anExpiredCar_orNoState_callsWithoutAsking() async {
        for served in [state(.walking), state(.transit), state(.automotive, expiresIn: -1), nil] {
            let (sut, asker) = makeSUT(served, answer: .cancel)
            let allowed = await sut.mayCall(userId: "peer", displayName: "Awa")
            XCTAssertTrue(allowed)
            XCTAssertTrue(asker.askedNames.isEmpty)
        }
    }

    func test_dial_goesThroughTheWarning_beforeTheMicrophone() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let src = try String(contentsOf: root.appendingPathComponent("Meeshy/Features/Call/Services/CallCollaborators/CallOutgoingDial.swift"),
                             encoding: .utf8)
        let warning = try XCTUnwrap(src.range(of: "drivingWarning.mayCall("))
        let microphone = try XCTUnwrap(src.range(of: "MediaPermissionCoordinator.ensureMicrophone()"))
        XCTAssertLessThan(warning.lowerBound, microphone.lowerBound)
    }
}
