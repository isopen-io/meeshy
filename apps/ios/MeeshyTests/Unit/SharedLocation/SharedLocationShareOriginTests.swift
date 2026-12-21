import XCTest
import MeeshySDK
@testable import Meeshy

/// La précision présélectionnée selon l'origine du partage (#24087).
final class SharedLocationShareOriginTests: XCTestCase {

    private final class Clock: @unchecked Sendable {
        var date = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private func makeInbox() -> (SharedLocationRequestInbox, Clock) {
        let clock = Clock()
        return (SharedLocationRequestInbox(now: { clock.date }), clock)
    }

    func test_preselectedPrecision_request_isExact() {
        XCTAssertEqual(SharedLocationShareOrigin.request.preselectedPrecision, .exact)
    }

    func test_preselectedPrecision_spontaneous_staysCity() {
        XCTAssertEqual(SharedLocationShareOrigin.spontaneous.preselectedPrecision, .city)
    }

    func test_requester_shareRequestedNotification_namesTheSender() {
        XCTAssertEqual(SharedLocationShareOrigin.requester(type: "location_share_requested", senderId: "u-ada"), "u-ada")
    }

    func test_requester_otherTypeOrNoSender_isNil() {
        XCTAssertNil(SharedLocationShareOrigin.requester(type: "location_share_started", senderId: "u-ada"))
        XCTAssertNil(SharedLocationShareOrigin.requester(type: "location_ask", senderId: "u-ada"))
        XCTAssertNil(SharedLocationShareOrigin.requester(type: "location_share_requested", senderId: nil))
        XCTAssertNil(SharedLocationShareOrigin.requester(type: "location_share_requested", senderId: ""))
        XCTAssertNil(SharedLocationShareOrigin.requester(type: nil, senderId: "u-ada"))
    }

    func test_origin_withoutRequest_isSpontaneous() {
        let (inbox, _) = makeInbox()
        XCTAssertEqual(inbox.origin(for: "u-ada"), .spontaneous)
        XCTAssertFalse(inbox.takeOpening(for: "u-ada"))
    }

    func test_origin_afterRequest_isRequestForThatPersonOnly() {
        let (inbox, _) = makeInbox()
        inbox.note("U-Ada")
        XCTAssertEqual(inbox.origin(for: "u-ada"), .request)
        XCTAssertEqual(inbox.origin(for: "u-bob"), .spontaneous)
    }

    func test_takeOpening_opensOncePerRequest() {
        let (inbox, _) = makeInbox()
        inbox.note("u-ada")
        XCTAssertTrue(inbox.takeOpening(for: "u-ada"))
        XCTAssertFalse(inbox.takeOpening(for: "u-ada"))
        XCTAssertEqual(inbox.origin(for: "u-ada"), .request)
        inbox.note("u-ada")
        XCTAssertTrue(inbox.takeOpening(for: "u-ada"))
    }

    func test_origin_afterTheWindow_isSpontaneousAgain() {
        let (inbox, clock) = makeInbox()
        inbox.note("u-ada")
        clock.date = clock.date.addingTimeInterval(SharedLocationRequestInbox.window + 1)
        XCTAssertEqual(inbox.origin(for: "u-ada"), .spontaneous)
        XCTAssertFalse(inbox.takeOpening(for: "u-ada"))
    }
}
