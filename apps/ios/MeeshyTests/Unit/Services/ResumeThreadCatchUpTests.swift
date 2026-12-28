import Combine
import XCTest
@testable import Meeshy
import MeeshySDK

/// #26647 — un fil ouvert ne se rattrape qu'une fois par retour dans l'app, réseau lent compris.
@MainActor
final class ResumeThreadCatchUpTests: XCTestCase {

    @MainActor
    private final class Spy {
        nonisolated deinit {}
        private(set) var calls = 0
        func catchUp() { calls += 1 }
    }

    private let resumes = PassthroughSubject<SocketResumeOutcome, Never>()
    private let reconnections = PassthroughSubject<Void, Never>()

    /// `expires` : la reconnexion n'est pas venue dans le délai. Sinon, le délai ne finit qu'à l'annulation.
    private func makeSUT(_ spy: Spy, expires: Bool = false) -> ResumeThreadCatchUp {
        ResumeThreadCatchUp(
            resumes: resumes.eraseToAnyPublisher(),
            reconnections: reconnections.eraseToAnyPublisher(),
            sleep: { _ in
                guard !expires else { return true }
                return await cancellableSleep(for: .seconds(3_600))
            },
            catchUp: { spy.catchUp() }
        )
    }

    private func settle() async {
        _ = await cancellableSleep(for: .milliseconds(100))
    }

    func test_socketsRebuilding_slowReconnection_catchesUpOnce() async {
        let spy = Spy()
        let sut = makeSUT(spy)

        resumes.send(.rebuilding)
        await settle()
        XCTAssertEqual(spy.calls, 0, "la reconnexion le jouera")
        reconnections.send(())
        await settle()

        XCTAssertEqual(spy.calls, 1)
        withExtendedLifetime(sut) {}
    }

    func test_socketsKept_catchesUpAtOnce() async {
        let spy = Spy()
        let sut = makeSUT(spy)

        resumes.send(.kept)
        await settle()

        XCTAssertEqual(spy.calls, 1)
        withExtendedLifetime(sut) {}
    }

    func test_reconnectionNeverComes_catchesUpOnceAtTheDeadline() async {
        let spy = Spy()
        let sut = makeSUT(spy, expires: true)

        resumes.send(.rebuilding)
        await settle()

        XCTAssertEqual(spy.calls, 1)
        withExtendedLifetime(sut) {}
    }

    func test_reconnectionWithoutAResume_catchesUpOnce() async {
        let spy = Spy()
        let sut = makeSUT(spy)

        reconnections.send(())
        await settle()

        XCTAssertEqual(spy.calls, 1)
        withExtendedLifetime(sut) {}
    }
}
