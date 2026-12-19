import Foundation
import Testing
@testable import MeeshySDK

/// Le contrat du sommeil déduit (#18740), lu comme la passerelle le sert (`packages/shared/types/sleep.ts`).
struct SleepContractDecodingTests {

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func keys<T: Encodable>(_ value: T) throws -> [String] {
        let data = try JSONEncoder().encode(value)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any]).keys.sorted()
    }

    private func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: try JSONEncoder().encode(value)) as? [String: Any])
    }

    private let stateJSON = #"{"userId":"u1","state":"asleep","since":"2026-11-19T22:40:00.000Z","source":"inferred","expiresAt":"2026-11-20T10:40:00.000Z"}"#

    @Test func state_decodesEveryServedField_andToleratesAnUnknownOne() throws {
        let state = try decode(SleepState.self,
                               #"{"userId":"u1","state":"awake","since":"2026-11-20T06:05:00.000Z","source":"manual","expiresAt":"2026-11-20T18:05:00.000Z","extra":1}"#)
        #expect(state.userId == "u1")
        #expect(state.state == .awake)
        #expect(state.source == .manual)
        #expect(state.since == WireDate.date(from: "2026-11-20T06:05:00.000Z"))
        #expect(state.expiresAt == WireDate.date(from: "2026-11-20T18:05:00.000Z"))
    }

    @Test func state_anUnknownOrMissingSource_readsInferred() throws {
        let unknown = try decode(SleepState.self,
                                 #"{"userId":"u1","state":"asleep","since":"2026-11-19T22:40:00Z","source":"watch","expiresAt":"2026-11-20T10:40:00Z"}"#)
        #expect(unknown.source == .inferred)
        let missing = try decode(SleepState.self,
                                 #"{"userId":"u1","state":"asleep","since":"2026-11-19T22:40:00Z","expiresAt":"2026-11-20T10:40:00Z"}"#)
        #expect(missing.source == .inferred)
    }

    @Test func state_anUnknownStateAnUnreadableInstantOrAnEmptyUser_isRefused() {
        #expect(throws: DecodingError.self) {
            try decode(SleepState.self, #"{"userId":"u1","state":"napping","since":"2026-11-19T22:40:00Z","expiresAt":"2026-11-20T10:40:00Z"}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(SleepState.self, #"{"userId":"u1","state":"asleep","since":"hier soir","expiresAt":"2026-11-20T10:40:00Z"}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(SleepState.self, #"{"userId":" ","state":"asleep","since":"2026-11-19T22:40:00Z","expiresAt":"2026-11-20T10:40:00Z"}"#)
        }
    }

    @Test func state_isNoLongerShown_onceItsExpiryHasPassed() throws {
        let state = try decode(SleepState.self, stateJSON)
        #expect(!state.isExpired(at: state.expiresAt.addingTimeInterval(-1)))
        #expect(state.isExpired(at: state.expiresAt))
    }

    @Test func state_roundTripsThroughTheCache_withOnlyItsFiveFields() throws {
        let state = try decode(SleepState.self, stateJSON)
        #expect(try keys(state) == ["expiresAt", "since", "source", "state", "userId"])
        let back = try JSONDecoder().decode(SleepState.self, from: try JSONEncoder().encode(state))
        #expect(back == state)
    }

    @Test func updated_readsTheStateAndTheWakeAnnouncement() throws {
        let event = try decode(SleepUpdated.self,
                               #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"woke","at":"2026-11-20T06:05:00.000Z"}}"#)
        #expect(event.userId == "u1")
        #expect(event.state.state == .asleep)
        #expect(event.announcement?.kind == .woke)
        #expect(event.announcement?.at == WireDate.date(from: "2026-11-20T06:05:00.000Z"))
    }

    @Test func updated_withoutOrWithAnUnknownAnnouncement_isASilentUpdate() throws {
        let silent = try decode(SleepUpdated.self, #"{"userId":"u1","state":\#(stateJSON)}"#)
        #expect(silent.announcement == nil)
        let unknown = try decode(SleepUpdated.self,
                                 #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"snored","at":"2026-11-20T06:05:00Z"}}"#)
        #expect(unknown.announcement == nil)
        #expect(unknown.state.userId == "u1")
    }

    @Test func updated_aStateOfSomeoneElse_isRefused() {
        #expect(throws: DecodingError.self) {
            try decode(SleepUpdated.self, #"{"userId":"u2","state":\#(stateJSON)}"#)
        }
    }

    @Test func cleared_readsTheUser_andRefusesAnEmptyOne() throws {
        #expect(try decode(SleepCleared.self, #"{"userId":"u1"}"#).userId == "u1")
        #expect(throws: DecodingError.self) { try decode(SleepCleared.self, #"{"userId":""}"#) }
    }

    @Test func snapshot_dropsAnUnreadableItem_andKeepsTheOthers() throws {
        let snapshot = try decode(SleepSnapshot.self, #"{"items":[\#(stateJSON),{"userId":"u2","state":"??"}]}"#)
        #expect(snapshot.items.map(\.userId) == ["u1"])
        #expect(try decode(SleepSnapshot.self, #"{}"#).items.isEmpty)
    }

    @Test func report_sendsExactlyStateSinceAndSource_withAnIsoInstant() throws {
        let since = try #require(WireDate.date(from: "2026-11-19T22:40:00.000Z"))
        let report = SleepReport(state: .asleep, since: since, source: .inferred)
        let body = try object(report)
        #expect(body.keys.sorted() == ["since", "source", "state"])
        #expect(body["state"] as? String == "asleep")
        #expect(body["source"] as? String == "inferred")
        #expect((body["since"] as? String).flatMap(WireDate.date(from:)) == since)
    }

    @Test func consentSettings_isConsentedOnlyOnTheCurrentText() throws {
        let current = try decode(SleepConsentSettings.self,
                                 #"{"consentedAt":"2026-11-19T10:00:00.000Z","consentVersion":"2026-11-19","currentVersion":"2026-11-19"}"#)
        #expect(current.isConsented)
        let stale = try decode(SleepConsentSettings.self,
                               #"{"consentedAt":"2026-11-01T10:00:00.000Z","consentVersion":"2026-11-01","currentVersion":"2026-11-19"}"#)
        #expect(!stale.isConsented)
        let never = try decode(SleepConsentSettings.self, #"{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-11-19"}"#)
        #expect(!never.isConsented)
        #expect(!current.withdrawn.isConsented)
        #expect(current.withdrawn.currentVersion == "2026-11-19")
    }

    @Test func consentUpdate_carriesTheVersionRead_orOnlyTheWithdrawal() throws {
        let given = try object(SleepConsentUpdate.consent(version: "2026-11-19"))
        #expect(given.keys.sorted() == ["consented", "version"])
        #expect(given["consented"] as? Bool == true)
        #expect(given["version"] as? String == "2026-11-19")
        let withdrawn = try object(SleepConsentUpdate.withdraw)
        #expect(withdrawn.keys.sorted() == ["consented"])
        #expect(withdrawn["consented"] as? Bool == false)
    }

    @Test func personSettings_readsShared_closedWhenAbsent_andIgnoresTheLockFields() throws {
        let open = try decode(SleepPersonSettings.self,
                              #"{"userId":"u1","shared":true,"bloodLock":false,"lockedByLevel":false}"#)
        #expect(open.isShared)
        #expect(!(try decode(SleepPersonSettings.self, #"{"userId":"u1"}"#)).isShared)
        #expect(try keys(SleepPersonSettingsUpdate(isShared: true)) == ["shared"])
    }
}
