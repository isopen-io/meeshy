import XCTest
@testable import MeeshySDK

/// #26646 — jusqu'à quand la socket de messages a vraiment écouté.
final class SocketHearingTests: XCTestCase {

    private let clock = TestClock()

    private func makeSUT() -> SocketHearing { SocketHearing(now: clock.now) }

    func test_lastSign_beforeAnyConnection_isUnknown() {
        let sut = makeSUT()

        sut.heard()

        XCTAssertNil(sut.lastSign, "un battement sans connexion ne date rien")
    }

    func test_heard_whileThePulseGoesOn_movesTheLastSign() {
        let sut = makeSUT()
        sut.connected()

        for _ in 0..<4 {
            clock.advance(by: 25)
            sut.heard()
        }

        XCTAssertEqual(sut.lastSign, clock.now())
    }

    /// L'app suspendue une heure avec sa socket ouverte : le battement resté dans le tampon est lu au réveil, il n'en fait
    /// pas une socket qui a écouté tout ce temps.
    func test_heard_afterALongSilence_keepsTheSignThatPrecededIt() {
        let sut = makeSUT()
        sut.connected()
        let connection = clock.now()
        clock.advance(by: 3_600)

        sut.heard()

        XCTAssertEqual(sut.lastSign, connection)
    }

    func test_connected_afterALongSilence_startsAgain() {
        let sut = makeSUT()
        sut.connected()
        clock.advance(by: 3_600)

        sut.connected()

        XCTAssertEqual(sut.lastSign, clock.now())
    }
}
