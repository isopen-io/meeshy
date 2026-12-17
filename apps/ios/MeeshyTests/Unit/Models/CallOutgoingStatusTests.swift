import XCTest
@testable import Meeshy

/// #24183 — l'appelant lit l'état RÉEL de l'appel : « Appel… » tant que l'autre appareil n'est pas
/// joint, « Sonnerie… » dès qu'il sonne (`.offering` : l'appelé rejoint à la sonnerie), puis la
/// connexion et la durée. « En attente du correspondant… » ne dit plus rien quand ça sonne déjà.
@MainActor
final class CallOutgoingStatusTests: XCTestCase {

    func test_beforeThePeerDeviceIsReached_itSaysCalling() {
        XCTAssertEqual(CallOutgoingStatus.of(state: .ringing(isOutgoing: true), waitedLong: false), .calling)
    }

    func test_whenThePeerDeviceIsReachedLate_itSaysWaiting() {
        XCTAssertEqual(CallOutgoingStatus.of(state: .ringing(isOutgoing: true), waitedLong: true), .waiting)
    }

    func test_whileThePeerDeviceRings_itSaysRinging_however_long() {
        XCTAssertEqual(CallOutgoingStatus.of(state: .offering, waitedLong: false), .ringing)
        XCTAssertEqual(CallOutgoingStatus.of(state: .offering, waitedLong: true), .ringing, "ça sonne : rien n'est « en attente »")
    }

    func test_theWords_areTheCatalogOnes_andOnlyWaitingExplainsItself() {
        XCTAssertEqual(CallOutgoingStatus.ringing.text, String(localized: "call.pill.status.ringing", bundle: .main))
        XCTAssertEqual(CallOutgoingStatus.calling.text, String(localized: "call.outgoing.ringing", bundle: .main))
        XCTAssertNil(CallOutgoingStatus.calling.hint)
        XCTAssertNil(CallOutgoingStatus.ringing.hint)
        XCTAssertNotNil(CallOutgoingStatus.waiting.hint)
    }

    func test_theRingingScreen_readsTheStatus() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+States.swift"))
        XCTAssertTrue(source.contains("CallOutgoingStatus.of(state: callManager.callState, waitedLong: sdpOfferSlow)"))
    }
}
