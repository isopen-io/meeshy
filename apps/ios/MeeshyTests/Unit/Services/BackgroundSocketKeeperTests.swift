import XCTest
@testable import Meeshy
import MeeshySDK

/// #26647 — un court passage en arrière-plan ne rebâtit plus les sockets ; un long, ou un socket qui ne répond plus, si.
@MainActor
final class BackgroundSocketKeeperTests: XCTestCase {

    @MainActor
    private final class Spy {
        nonisolated deinit {}
        var events: [String] = []
        var answers = true
    }

    private func makeSUT(_ spy: Spy, graceExpires: Bool = false) -> BackgroundSocketKeeper {
        BackgroundSocketKeeper(
            sockets: .init(
                suspend: { spy.events.append("suspend") },
                confirm: { spy.events.append("confirm"); return spy.answers },
                rebuild: { spy.events.append("rebuild") }
            ),
            sleep: { _ in
                guard !graceExpires else { return true }
                return await cancellableSleep(for: .seconds(3_600))
            }
        )
    }

    private func waitForGraceToStart() async {
        _ = await cancellableSleep(for: .milliseconds(50))
    }

    func test_returnWithinTheGrace_keepsTheSocketsThatAnswer() async {
        let spy = Spy()
        let sut = makeSUT(spy)
        let transition = Task { await sut.holdGrace(remaining: 28) }
        await waitForGraceToStart()

        sut.release()
        let outcome = await sut.resume(willRebuild: { spy.events.append("willRebuild") })
        await transition.value

        XCTAssertEqual(outcome, .kept)
        XCTAssertEqual(spy.events, ["confirm"], "0 reconnexion : rien n'a été coupé ni rebâti")
    }

    func test_returnWithinTheGrace_silentSocket_rebuildsAfterTheSafetyNetIsArmed() async {
        let spy = Spy()
        spy.answers = false
        let sut = makeSUT(spy)

        let outcome = await sut.resume(willRebuild: { spy.events.append("willRebuild") })

        XCTAssertEqual(outcome, .rebuilding)
        XCTAssertEqual(spy.events, ["confirm", "willRebuild", "rebuild"], "passerelle sans accusé : chemin d'avant")
    }

    func test_returnAfterTheGrace_rebuildsWithoutProbing() async {
        let spy = Spy()
        let sut = makeSUT(spy, graceExpires: true)
        await sut.holdGrace(remaining: 28)
        sut.suspend()

        let outcome = await sut.resume()

        XCTAssertEqual(outcome, .rebuilding)
        XCTAssertEqual(spy.events, ["suspend", "rebuild"])
        XCTAssertFalse(sut.areSuspended)
    }

    func test_expiration_cutsTheSockets_andReleasesTheTransition() async {
        let spy = Spy()
        let sut = makeSUT(spy)
        let transition = Task { await sut.holdGrace(remaining: 28) }
        await waitForGraceToStart()

        sut.suspend()
        await transition.value

        XCTAssertTrue(sut.areSuspended)
        XCTAssertEqual(spy.events, ["suspend"])
    }

    func test_departureDuringTheProbe_leavesTheSocketsToTheTransition() async {
        let spy = Spy()
        spy.answers = false
        let sut = makeSUT(spy)

        let outcome = await sut.resume(isCurrent: { false }, willRebuild: { spy.events.append("willRebuild") })

        XCTAssertNil(outcome)
        XCTAssertEqual(spy.events, ["confirm"])
    }

    func test_newTransition_forgetsWhatThePreviousOneCut() {
        let spy = Spy()
        let sut = makeSUT(spy)
        sut.suspend()
        sut.beginTransition()
        XCTAssertFalse(sut.areSuspended, "un socket rebâti entre-temps doit pouvoir être coupé à nouveau")
    }

    func test_graceSpan_neverOutlivesTheBackgroundBudget() {
        XCTAssertEqual(BackgroundSocketKeeper.graceSpan(remaining: .greatestFiniteMagnitude), 20)
        XCTAssertEqual(BackgroundSocketKeeper.graceSpan(remaining: 12), 7)
        XCTAssertEqual(BackgroundSocketKeeper.graceSpan(remaining: 5), 0)
        XCTAssertEqual(BackgroundSocketKeeper.graceSpan(remaining: 1), 0)
    }
}
