import Combine
import XCTest
@testable import Meeshy
import MeeshySDK

/// #26647 — un retour dans l'app rattrape la liste UNE fois : par la reconnexion du socket quand elle vient, par le
/// filet quand elle tarde.
@MainActor
final class ResumeListCatchUpTests: XCTestCase {

    @MainActor
    private final class Spy {
        nonisolated deinit {}
        private(set) var calls = 0
        func catchUp() { calls += 1 }
    }

    private let reconnections = PassthroughSubject<Void, Never>()

    /// `expires` : la reconnexion n'est pas venue dans le délai. Sinon, le délai ne finit qu'à l'annulation.
    private func makeSUT(_ spy: Spy, expires: Bool) -> ResumeListCatchUp {
        ResumeListCatchUp(
            reconnections: reconnections.eraseToAnyPublisher(),
            sleep: { _ in
                guard !expires else { return true }
                return await cancellableSleep(for: .seconds(3_600))
            },
            catchUp: { spy.catchUp() }
        )
    }

    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<200 where !condition() { _ = await cancellableSleep(for: .milliseconds(5)) }
    }

    private func settle() async {
        _ = await cancellableSleep(for: .milliseconds(100))
    }

    func test_reconnection_catchesUp_soTheFallbackPlaysNothing() async {
        let spy = Spy()
        let sut = makeSUT(spy, expires: false)

        sut.followReconnection()
        reconnections.send(())
        await settle()

        XCTAssertEqual(spy.calls, 0, "le moteur rejoue le delta de la reconnexion : un second relirait la même fenêtre")
    }

    func test_lateReconnection_playsTheFallbackOnce() async {
        let spy = Spy()
        let sut = makeSUT(spy, expires: true)

        sut.followReconnection()
        await waitUntil { spy.calls == 1 }
        await settle()

        XCTAssertEqual(spy.calls, 1)
    }

    func test_socketsKeptAliveByACall_catchUpAtOnce() async {
        let spy = Spy()
        let sut = makeSUT(spy, expires: false)

        sut.playNow()
        await waitUntil { spy.calls == 1 }

        XCTAssertEqual(spy.calls, 1)
    }

    func test_goingBackAway_cancelsTheFallback() async {
        let spy = Spy()
        let sut = makeSUT(spy, expires: false)

        sut.followReconnection()
        sut.cancel()
        await settle()

        XCTAssertEqual(spy.calls, 0)
    }
}
