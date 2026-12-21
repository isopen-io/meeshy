import XCTest
import GRDB
import MeeshySDK
@testable import Meeshy

/// #23812 — l'état du téléphone que le serveur sert avec un partage en direct
/// atteint la session active de la conversation, pour la carte et les Instants vivants.
@MainActor
final class ConversationSocketHandlerLiveDeviceStateTests: XCTestCase {

    private let conversationId = "000000000000000000000077"
    private let sharerId = "000000000000000000000002"

    private func makeSUT() -> (ConversationSocketHandler, MockMessageSocket, MockConversationSocketDelegate) {
        let socket = MockMessageSocket()
        let sut = ConversationSocketHandler(
            conversationId: conversationId,
            currentUserId: "000000000000000000000001",
            messageSocket: socket
        )
        let delegate = MockConversationSocketDelegate()
        sut.delegate = delegate
        sut.armSocketSubscriptions()
        return (sut, socket, delegate)
    }

    private func started(device: String?) -> LiveLocationStartedEvent {
        let deviceField = device.map { #","device":\#($0)"# } ?? ""
        return JSONStub.decode("""
        {"conversationId":"\(conversationId)","userId":"\(sharerId)","username":"alice",
         "latitude":48.85,"longitude":2.35,"durationMinutes":60,
         "expiresAt":"2099-01-01T10:00:00.000Z","startedAt":"2026-12-14T09:00:00.000Z"\(deviceField)}
        """)
    }

    private func updated(device: String?) -> LiveLocationUpdatedEvent {
        let deviceField = device.map { #","device":\#($0)"# } ?? ""
        return JSONStub.decode("""
        {"conversationId":"\(conversationId)","userId":"\(sharerId)",
         "latitude":45.76,"longitude":4.83,"timestamp":"2026-12-14T09:05:00.000Z"\(deviceField)}
        """)
    }

    private func settle() async {
        let drained = expectation(description: "main queue drained")
        DispatchQueue.main.async { drained.fulfill() }
        await fulfillment(of: [drained], timeout: 1)
    }

    func test_liveLocationStarted_withDevice_storesItOnTheActiveSession() async {
        let (sut, socket, delegate) = makeSUT()
        socket.liveLocationStarted.send(started(device: #"{"battery":85,"charging":true,"network":"wifi"}"#))
        await settle()

        XCTAssertEqual(delegate.activeLiveLocations.first?.device,
                       LiveDeviceState(battery: 85, charging: true, network: .wifi))
        _ = sut
    }

    func test_liveLocationUpdated_withNewDevice_replacesTheState() async {
        let (sut, socket, delegate) = makeSUT()
        socket.liveLocationStarted.send(started(device: #"{"battery":85}"#))
        socket.liveLocationUpdated.send(updated(device: #"{"battery":60,"network":"cellular"}"#))
        await settle()

        XCTAssertEqual(delegate.activeLiveLocations.first?.device,
                       LiveDeviceState(battery: 60, network: .cellular))
        _ = sut
    }

    func test_liveLocationUpdated_withoutDevice_keepsTheLastKnownState() async {
        let (sut, socket, delegate) = makeSUT()
        socket.liveLocationStarted.send(started(device: #"{"battery":40,"charging":false}"#))
        socket.liveLocationUpdated.send(updated(device: nil))
        await settle()

        XCTAssertEqual(delegate.activeLiveLocations.first?.device, LiveDeviceState(battery: 40, charging: false))
        XCTAssertEqual(delegate.activeLiveLocations.first?.latitude ?? 0, 45.76, accuracy: 0.0001)
        _ = sut
    }

    func test_liveLocationStarted_withoutDevice_leavesTheStateAbsent() async {
        let (sut, socket, delegate) = makeSUT()
        socket.liveLocationStarted.send(started(device: nil))
        await settle()

        XCTAssertEqual(delegate.activeLiveLocations.count, 1)
        XCTAssertNil(delegate.activeLiveLocations.first?.device)
        _ = sut
    }
}
