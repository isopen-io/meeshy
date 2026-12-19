import Foundation
import Testing
@testable import MeeshySDK

/// Le contrat « Dispo pour un appel » (#18743, TEL-07), lu comme la passerelle le sert
/// (`packages/shared/types/call-availability.ts`). À la descente, une annonce ou une raison inconnue se tait sans perdre
/// l'événement ; un état illisible se lit `nil`, et l'état tenu s'efface.
struct CallAvailabilityContractDecodingTests {

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: try JSONEncoder().encode(value)) as? [String: Any])
    }

    private let stateJSON = #"{"userId":"u1","since":"2026-12-04T17:30:00.000Z","until":"2026-12-04T18:30:00.000Z"}"#

    @Test func contract_mirrorsTheSharedConstants() {
        #expect(CallAvailabilityContract.hour == 3_600)
        #expect(CallAvailabilityContract.eveningMax == 12 * 3_600)
        #expect(CallAvailabilityContract.pushType == "call_availability")
        #expect(CallAvailabilityContract.endedPushType == "call_availability_ended")
        #expect(CallAvailabilityContract.category == "MEESHY_CALL_AVAILABILITY")
        #expect(CallAvailabilityDuration.allCases.map(\.rawValue) == ["hour", "evening"])
        #expect(CallAvailabilityClearedReason.allCases.map(\.rawValue) == ["ended", "withdrawn"])
    }

    @Test func state_decodesItsThreeFields_andToleratesAnUnknownOne() throws {
        let state = try decode(CallAvailabilityState.self,
                               #"{"userId":"u1","since":"2026-12-04T17:30:00.000Z","until":"2026-12-04T18:30:00.000Z","extra":1}"#)
        #expect(state.userId == "u1")
        #expect(state.since == WireDate.date(from: "2026-12-04T17:30:00.000Z"))
        #expect(state.until == WireDate.date(from: "2026-12-04T18:30:00.000Z"))
    }

    @Test func state_anUnreadableInstantOrAnEmptyUserId_isRefused() {
        #expect(throws: (any Error).self) {
            try decode(CallAvailabilityState.self, #"{"userId":"u1","since":"tout à l'heure","until":"2026-12-04T18:30:00.000Z"}"#)
        }
        #expect(throws: (any Error).self) {
            try decode(CallAvailabilityState.self, #"{"userId":" ","since":"2026-12-04T17:30:00.000Z","until":"2026-12-04T18:30:00.000Z"}"#)
        }
    }

    @Test func state_isExpired_fromItsUntilOn() throws {
        let state = try decode(CallAvailabilityState.self, stateJSON)
        #expect(!state.isExpired(at: state.until.addingTimeInterval(-1)))
        #expect(state.isExpired(at: state.until))
    }

    @Test func state_roundTripsAtRest() throws {
        let state = try decode(CallAvailabilityState.self, stateJSON)
        let back = try JSONDecoder().decode(CallAvailabilityState.self, from: try JSONEncoder().encode(state))
        #expect(back == state)
        #expect(try object(state).keys.sorted() == ["since", "until", "userId"])
    }

    @Test func updated_readsTheStateAndAnAvailableAnnouncement() throws {
        let event = try decode(CallAvailabilityUpdated.self,
                               #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"available","at":"2026-12-04T17:30:00.000Z"}}"#)
        #expect(event.state?.userId == "u1")
        #expect(event.announcedAt == WireDate.date(from: "2026-12-04T17:30:00.000Z"))
    }

    @Test func updated_anUnknownAnnouncement_isIgnored_notTheEvent() throws {
        let event = try decode(CallAvailabilityUpdated.self,
                               #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"sparkles","at":"2026-12-04T17:30:00.000Z"}}"#)
        #expect(event.state != nil)
        #expect(event.announcedAt == nil)
    }

    @Test func updated_anUnreadableState_readsNil_soTheHeldOneIsErased() throws {
        let event = try decode(CallAvailabilityUpdated.self, #"{"userId":"u1","state":{"userId":"u1","since":"hier"}}"#)
        #expect(event.userId == "u1")
        #expect(event.state == nil)
    }

    @Test func updated_aStateOfSomeoneElse_isRefused() {
        #expect(throws: (any Error).self) {
            try decode(CallAvailabilityUpdated.self, #"{"userId":"u2","state":\#(stateJSON)}"#)
        }
    }

    @Test func cleared_readsAKnownReason_andSilencesAnUnknownOne() throws {
        let ended = try decode(CallAvailabilityCleared.self, #"{"userId":"u1","reason":"ended"}"#)
        #expect(ended.reason == .ended)
        let unknown = try decode(CallAvailabilityCleared.self, #"{"userId":"u1","reason":"moonset"}"#)
        #expect(unknown.userId == "u1")
        #expect(unknown.reason == nil)
    }

    @Test func snapshot_dropsAnUnreadableItem_keepsTheOthers() throws {
        let snapshot = try decode(CallAvailabilitySnapshot.self, #"{"items":[\#(stateJSON),{"userId":"u2"}]}"#)
        #expect(snapshot.items.map(\.userId) == ["u1"])
    }

    @Test func set_encodesTheClosedDurationAndTheZone_only() throws {
        let body = try object(CallAvailabilitySet(duration: .evening, timezone: "Europe/Paris"))
        #expect(body.keys.sorted() == ["timezone", "until"])
        #expect(body["until"] as? String == "evening")
        #expect(body["timezone"] as? String == "Europe/Paris")
    }

    @Test func setAck_readsTheServedWindow() throws {
        let ack = try decode(CallAvailabilitySetAck.self,
                             #"{"recorded":false,"since":"2026-12-04T17:30:00.000Z","availableUntil":"2026-12-04T23:00:00.000Z","servedCount":3}"#)
        #expect(!ack.recorded)
        #expect(ack.until == WireDate.date(from: "2026-12-04T23:00:00.000Z"))
        #expect(ack.servedCount == 3)
    }

    @Test func mine_available_readsTheWindow_andUnavailable_readsNone() throws {
        let on = try decode(CallAvailabilityMine.self,
                            #"{"available":true,"since":"2026-12-04T17:30:00.000Z","availableUntil":"2026-12-04T18:30:00.000Z"}"#)
        #expect(on.window == CallAvailabilityWindow(since: WireDate.date(from: "2026-12-04T17:30:00.000Z")!,
                                                     until: WireDate.date(from: "2026-12-04T18:30:00.000Z")!))
        let off = try decode(CallAvailabilityMine.self, #"{"available":false,"since":null,"availableUntil":null}"#)
        #expect(off.window == nil)
        let unreadable = try decode(CallAvailabilityMine.self, #"{"available":true,"since":"hier","availableUntil":null}"#)
        #expect(unreadable.window == nil)
    }

    @Test func personSettings_readsShared_andTheUpdateSendsSharedOnly() throws {
        let settings = try decode(CallAvailabilityPersonSettings.self, #"{"userId":"u1","shared":false}"#)
        #expect(settings == CallAvailabilityPersonSettings(userId: "u1", isShared: false))
        #expect(try object(CallAvailabilityPersonSettingsUpdate(isShared: true)).keys.sorted() == ["shared"])
    }
}
