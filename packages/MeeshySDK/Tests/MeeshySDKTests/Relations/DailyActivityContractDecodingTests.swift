import Foundation
import Testing
@testable import MeeshySDK

/// Le contrat de MES PAS DU JOUR (#18750, SAN-04), lu comme la passerelle le sert (`packages/shared/types/activity.ts`).
/// À la descente, un état illisible se lit `nil` et l'état tenu s'efface ; une distance absente reste absente. À la
/// montée, le rapport et l'accord sont stricts.
struct DailyActivityContractDecodingTests {

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: try JSONEncoder().encode(value)) as? [String: Any])
    }

    private let stateJSON = #"{"userId":"u1","day":"2026-12-04","steps":6400,"distanceMeters":4200,"updatedAt":"2026-12-04T14:05:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"}"#

    @Test func contract_mirrorsTheSharedConstants() throws {
        #expect(DailyActivityContract.consentMinimumAge == 15)
        #expect(DailyActivityContract.stepsGranularity == 100)
        #expect(DailyActivityContract.distanceGranularityMeters == 100)
        #expect(DailyActivityContract.maxSteps == 200_000)
        #expect(DailyActivityContract.maxDistanceMeters == 300_000)
        #expect(DailyActivityContract.graceAfterMidnight == 120 * 60)
        let source = String(decoding: try ActionPolicyVectorFixtures.sharedData("packages/shared/types/activity.ts"), as: UTF8.self)
        #expect(source.contains("maxSteps: 200_000"))
        #expect(source.contains("maxDistanceMeters: 300_000"))
        #expect(source.contains("stepsGranularity: 100"))
        #expect(source.contains("distanceGranularityMeters: 100"))
        #expect(source.contains("graceAfterMidnightMinutes: 120"))
        #expect(source.contains("ACTIVITY_CONSENT_MINIMUM_AGE = 15"))
    }

    @Test func state_decodesItsFields_andToleratesAnUnknownOne() throws {
        let state = try decode(DailyActivityState.self, String(stateJSON.dropLast()) + #","extra":1}"#)
        #expect(state.userId == "u1")
        #expect(state.day == "2026-12-04")
        #expect(state.steps == 6400)
        #expect(state.distanceMeters == 4200)
        #expect(state.updatedAt == WireDate.date(from: "2026-12-04T14:05:00.000Z"))
        #expect(state.expiresAt == WireDate.date(from: "2026-12-05T01:00:00.000Z"))
    }

    @Test func state_withoutDistance_keepsItAbsent() throws {
        let state = try decode(DailyActivityState.self,
                               #"{"userId":"u1","day":"2026-12-04","steps":800,"updatedAt":"2026-12-04T14:05:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"}"#)
        #expect(state.distanceMeters == nil)
        #expect(try object(state)["distanceMeters"] == nil)
    }

    @Test func state_anUnreadableDayStepsOrInstant_isRefused() {
        let bad = [
            #"{"userId":"u1","day":"04/12/2026","steps":800,"updatedAt":"2026-12-04T14:05:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"}"#,
            #"{"userId":"u1","day":"2026-02-30","steps":800,"updatedAt":"2026-12-04T14:05:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"}"#,
            #"{"userId":"u1","day":"2026-12-04","steps":-1,"updatedAt":"2026-12-04T14:05:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"}"#,
            #"{"userId":"u1","day":"2026-12-04","steps":800,"updatedAt":"hier","expiresAt":"2026-12-05T01:00:00.000Z"}"#,
            #"{"userId":" ","day":"2026-12-04","steps":800,"updatedAt":"2026-12-04T14:05:00.000Z","expiresAt":"2026-12-05T01:00:00.000Z"}"#,
        ]
        for json in bad {
            #expect(throws: (any Error).self) { try decode(DailyActivityState.self, json) }
        }
    }

    @Test func state_isExpired_fromItsExpiryOn_andIsTodayUntilTheEmittersMidnight() throws {
        let state = try decode(DailyActivityState.self, stateJSON)
        #expect(!state.isExpired(at: state.expiresAt.addingTimeInterval(-1)))
        #expect(state.isExpired(at: state.expiresAt))
        let midnight = state.expiresAt.addingTimeInterval(-DailyActivityContract.graceAfterMidnight)
        #expect(state.isToday(at: midnight.addingTimeInterval(-1)))
        #expect(!state.isToday(at: midnight))
    }

    @Test func state_roundTripsAtRest() throws {
        let state = try decode(DailyActivityState.self, stateJSON)
        let back = try JSONDecoder().decode(DailyActivityState.self, from: try JSONEncoder().encode(state))
        #expect(back == state)
    }

    @Test func updated_readsTheState_andAnUnreadableStateReadsNil() throws {
        let event = try decode(DailyActivityUpdated.self, #"{"userId":"u1","state":\#(stateJSON)}"#)
        #expect(event.state?.steps == 6400)
        let unreadable = try decode(DailyActivityUpdated.self, #"{"userId":"u1","state":{"userId":"u1","day":"?"}}"#)
        #expect(unreadable.userId == "u1")
        #expect(unreadable.state == nil)
    }

    @Test func updated_theStateOfSomeoneElse_isRefused() {
        #expect(throws: (any Error).self) {
            try decode(DailyActivityUpdated.self, #"{"userId":"u2","state":\#(stateJSON)}"#)
        }
    }

    @Test func cleared_readsTheUserId_andRefusesAnEmptyOne() throws {
        #expect(try decode(DailyActivityCleared.self, #"{"userId":"u1"}"#).userId == "u1")
        #expect(throws: (any Error).self) { try decode(DailyActivityCleared.self, #"{"userId":""}"#) }
    }

    @Test func snapshot_dropsAnUnreadableItem_only() throws {
        let snapshot = try decode(DailyActivitySnapshot.self, #"{"items":[\#(stateJSON),{"userId":"u2","day":"x"}]}"#)
        #expect(snapshot.items.map(\.userId) == ["u1"])
    }

    @Test func report_isStrict_andOmitsAnUnknownDistance() throws {
        let full = try object(DailyActivityReport(day: "2026-12-04", steps: 6432, distanceMeters: 4210, timezone: "Europe/Paris"))
        #expect(full.keys.sorted() == ["day", "distanceMeters", "steps", "timezone"])
        let stepsOnly = try object(DailyActivityReport(day: "2026-12-04", steps: 6432, distanceMeters: nil, timezone: "Europe/Paris"))
        #expect(stepsOnly.keys.sorted() == ["day", "steps", "timezone"])
    }

    @Test func ack_readsTheServedRoundedValues() throws {
        let ack = try decode(DailyActivityReportAck.self, #"{"recorded":true,"steps":6400,"distanceMeters":4200}"#)
        #expect(ack == DailyActivityReportAck(recorded: true, steps: 6400, distanceMeters: 4200))
    }

    @Test func consent_isCurrentOnlyOnTheCurrentVersion_andStaleOtherwise() throws {
        let current = try decode(DailyActivityConsentSettings.self,
                                 #"{"consentedAt":"2026-12-04T10:00:00.000Z","consentVersion":"2026-12-04","currentVersion":"2026-12-04"}"#)
        #expect(current.isConsented && !current.isStale)
        let stale = try decode(DailyActivityConsentSettings.self,
                               #"{"consentedAt":"2026-10-01T10:00:00.000Z","consentVersion":"2026-10-01","currentVersion":"2026-12-04"}"#)
        #expect(!stale.isConsented && stale.isStale)
        let none = try decode(DailyActivityConsentSettings.self, #"{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-12-04"}"#)
        #expect(!none.isConsented && !none.isStale)
    }

    @Test func consentUpdate_isStrict() throws {
        #expect(try object(DailyActivityConsentUpdate.consent(version: "2026-12-04")).keys.sorted() == ["consented", "version"])
        let withdraw = try object(DailyActivityConsentUpdate.withdraw)
        #expect(withdraw.keys.sorted() == ["consented"])
        #expect(withdraw["consented"] as? Bool == false)
    }

    @Test func personSettings_readsShared_andTheUpdateSendsOnlyShared() throws {
        let read = try decode(DailyActivityPersonSettings.self, #"{"userId":"u1","shared":true,"lockedByLevel":false,"extra":"x"}"#)
        #expect(read.isShared && read.lockedByLevel == false)
        #expect(try object(DailyActivityPersonSettingsUpdate(isShared: false)).keys.sorted() == ["shared"])
    }
}
