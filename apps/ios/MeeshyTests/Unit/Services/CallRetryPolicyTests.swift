import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - Retry-on-failure decision

/// `CallRetryPolicy.isRetryable` decides which ended calls warrant a
/// « Réessayer » affordance. Only TRANSIENT establishment/drop failures
/// (`.failed` / `.connectionLost`) — a retry often recovers those (prod
/// 2026-07-12: ~16% of calls). Normal outcomes (local/remote hangup, missed,
/// rejected) never re-dial. Parité web `isRetryableCallFailure` / Android
/// `CallRetryPolicy`: one rule, three platforms.
final class CallRetryPolicyTests: XCTestCase {

    func test_isRetryable_transientFailures_true() {
        XCTAssertTrue(CallRetryPolicy.isRetryable(.failed("Couldn't establish the call connection")))
        XCTAssertTrue(CallRetryPolicy.isRetryable(.connectionLost))
    }

    func test_isRetryable_normalOutcomes_false() {
        XCTAssertFalse(CallRetryPolicy.isRetryable(.local))
        XCTAssertFalse(CallRetryPolicy.isRetryable(.remote))
        XCTAssertFalse(CallRetryPolicy.isRetryable(.missed))
        XCTAssertFalse(CallRetryPolicy.isRetryable(.rejected))
    }
}

// MARK: - #25575 — « Réessayer » ne rappelle que l'appel SORTANT qui vient d'échouer

/// Le contexte composé vit autant que l'appel qui l'a composé. Quand l'écran de fin de cet appel se
/// règle, ou qu'un autre appel le remplace, le contexte part avec lui : sinon l'échec d'un appel REÇU
/// ensuite offrirait « Réessayer » et rappellerait le correspondant précédent. Un appel en cours garde
/// le sien quand un second sonne par-dessus.
@MainActor
final class CallRetryOutgoingOnlyTests: XCTestCase {

    private let dialed = OutgoingCallContext(
        conversationId: "conv-a", userId: "user-a", displayName: "Awa", kind: CallKind(isVideo: false)
    )

    private func withCallManager(_ body: (CallManager) -> Void) {
        let manager = CallManager.shared
        let saved = (manager.callState, manager.lastOutgoingContext)
        defer {
            manager.callState = saved.0
            manager.lastOutgoingContext = saved.1
        }
        body(manager)
    }

    func test_canRetryCall_dialedCallFailed_true() {
        withCallManager { manager in
            manager.lastOutgoingContext = dialed
            manager.callState = .ended(reason: .connectionLost)

            XCTAssertTrue(manager.canRetryCall)
        }
    }

    func test_canRetryCall_receivedCallFailsAfterADialedOne_false() {
        withCallManager { manager in
            manager.lastOutgoingContext = dialed
            manager.callState = .ended(reason: .connectionLost)

            manager.resetEndedStateForNewCall()
            manager.callState = .ended(reason: .connectionLost)

            XCTAssertNil(manager.lastOutgoingContext)
            XCTAssertFalse(manager.canRetryCall, "un appel reçu qui échoue ne rappelle pas le correspondant composé avant lui")
        }
    }

    func test_resetEndedStateForNewCall_callInProgress_keepsItsDialedContext() {
        withCallManager { manager in
            manager.lastOutgoingContext = dialed
            manager.callState = .connected

            manager.resetEndedStateForNewCall()

            XCTAssertEqual(manager.lastOutgoingContext, dialed, "un second appel qui sonne n'efface pas le contexte de l'appel en cours")
        }
    }
}
