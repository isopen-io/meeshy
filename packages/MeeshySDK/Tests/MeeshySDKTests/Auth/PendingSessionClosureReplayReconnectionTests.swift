import Combine
import XCTest
@testable import MeeshySDK

/// #18942 — le rejeu des fermetures en attente écoute le retour du réseau.
/// `isOfflinePublisher` débounce et LIVRE sur une file de fond : un filtre
/// formé sous `@MainActor` y trappait (`_dispatch_assert_queue_fail`) et l'app
/// tombait au lancement, à la première transition réseau (2026-12-01, build 1994).
@MainActor
final class PendingSessionClosureReplayReconnectionTests: XCTestCase {

    func test_networkReturns_whenTheMonitorDeliversOnABackgroundQueue_yieldsEachReturnOnTheMainThread() async {
        let monitor = PassthroughSubject<Bool, Never>()
        let returns = PendingSessionClosureReplay.networkReturns(of: monitor.eraseToAnyPublisher())
        let received = expectation(description: "un retour du réseau")
        let listener = Task { @MainActor in
            for await _ in returns {
                XCTAssertTrue(Thread.isMainThread)
                received.fulfill()
                return
            }
        }

        let background = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
        background.schedule(deadline: .now(), repeating: .milliseconds(20))
        background.setEventHandler { monitor.send(false) }
        background.resume()
        defer { background.cancel() }

        await fulfillment(of: [received], timeout: 2)
        listener.cancel()
    }
}
