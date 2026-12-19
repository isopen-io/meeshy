import Foundation
import Testing
@testable import MeeshySDK

/// Le contrat du mode de déplacement (#18742, TEL-06), lu comme la passerelle le sert (`packages/shared/types/motion.ts`).
/// À la descente, un mode inconnu n'est jamais une erreur de flux : `motion:updated` se lit, sans état, et l'état tenu
/// s'efface.
struct MotionContractDecodingTests {

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: try JSONEncoder().encode(value)) as? [String: Any])
    }

    private let stateJSON = #"{"userId":"u1","mode":"automotive","since":"2026-11-30T08:12:00.000Z","expiresAt":"2026-11-30T08:50:00.000Z"}"#

    @Test func mode_readsTheFiveWireNames() {
        #expect(MotionMode.allCases.map(\.rawValue) == ["walking", "cycling", "automotive", "transit", "stationary"])
    }

    @Test func state_decodesEveryServedField_andToleratesAnUnknownOne() throws {
        let state = try decode(MotionState.self,
                               #"{"userId":"u1","mode":"cycling","since":"2026-11-30T08:12:00.000Z","expiresAt":"2026-11-30T08:50:00.000Z","extra":1}"#)
        #expect(state.userId == "u1")
        #expect(state.mode == .cycling)
        #expect(state.since == WireDate.date(from: "2026-11-30T08:12:00.000Z"))
        #expect(state.expiresAt == WireDate.date(from: "2026-11-30T08:50:00.000Z"))
    }

    @Test func state_anUnknownModeAnUnreadableInstantOrAnEmptyUser_isRefused() {
        #expect(throws: DecodingError.self) {
            try decode(MotionState.self, #"{"userId":"u1","mode":"skiing","since":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T08:50:00Z"}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(MotionState.self, #"{"userId":"u1","mode":"walking","since":"ce matin","expiresAt":"2026-11-30T08:50:00Z"}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(MotionState.self, #"{"userId":" ","mode":"walking","since":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T08:50:00Z"}"#)
        }
    }

    @Test func state_isNoLongerShown_onceItsExpiryHasPassed() throws {
        let state = try decode(MotionState.self, stateJSON)
        #expect(!state.isExpired(at: state.expiresAt.addingTimeInterval(-1)))
        #expect(state.isExpired(at: state.expiresAt))
    }

    @Test func state_roundTripsThroughTheCache_withOnlyItsFourFields() throws {
        let state = try decode(MotionState.self, stateJSON)
        #expect(try object(state).keys.sorted() == ["expiresAt", "mode", "since", "userId"])
        let back = try JSONDecoder().decode(MotionState.self, from: try JSONEncoder().encode(state))
        #expect(back == state)
    }

    @Test func updated_readsTheServedState() throws {
        let event = try decode(MotionUpdated.self, #"{"userId":"u1","state":\#(stateJSON)}"#)
        #expect(event.userId == "u1")
        #expect(event.state?.mode == .automotive)
    }

    @Test func updated_anUnknownMode_isReadWithoutAState_soTheHeldOneIsRemoved() throws {
        let event = try decode(MotionUpdated.self,
                               #"{"userId":"u1","state":{"userId":"u1","mode":"skiing","since":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T08:50:00Z"}}"#)
        #expect(event.userId == "u1")
        #expect(event.state == nil)
    }

    @Test func updated_anUnreadableState_isReadWithoutAState_too() throws {
        let unreadable = try decode(MotionUpdated.self,
                                    #"{"userId":"u1","state":{"userId":"u1","mode":"walking","since":"ce matin","expiresAt":"2026-11-30T08:50:00Z"}}"#)
        #expect(unreadable.state == nil)
        let missing = try decode(MotionUpdated.self, #"{"userId":"u1"}"#)
        #expect(missing.state == nil)
    }

    @Test func updated_theStateOfSomeoneElse_orNoUser_isRefused() {
        #expect(throws: DecodingError.self) {
            try decode(MotionUpdated.self, #"{"userId":"u2","state":\#(stateJSON)}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(MotionUpdated.self, #"{"state":{"mode":"skiing"}}"#)
        }
    }

    @Test func cleared_readsTheUser_andRefusesAnEmptyOne() throws {
        #expect(try decode(MotionCleared.self, #"{"userId":"u1"}"#).userId == "u1")
        #expect(throws: DecodingError.self) { try decode(MotionCleared.self, #"{"userId":""}"#) }
    }

    @Test func snapshot_dropsAnUnreadableItem_andKeepsTheOthers() throws {
        let snapshot = try decode(MotionSnapshot.self,
                                  #"{"items":[\#(stateJSON),{"userId":"u2","mode":"skiing","since":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T08:50:00Z"}]}"#)
        #expect(snapshot.items.map(\.userId) == ["u1"])
        #expect(try decode(MotionSnapshot.self, "{}").items.isEmpty)
    }

    @Test func report_sendsModeAndSince_andNothingElse() throws {
        let report = MotionReport(mode: .walking, since: try #require(WireDate.date(from: "2026-11-30T08:12:00.000Z")))
        let body = try object(report)
        #expect(body.keys.sorted() == ["mode", "since"])
        #expect(body["mode"] as? String == "walking")
        #expect(body["since"] as? String == "2026-11-30T08:12:00.000Z")
    }

    @Test func emitterSettings_roundTripTheGlobalSwitch() throws {
        #expect(try decode(MotionEmitterSettings.self, #"{"sharingEnabled":false}"#).sharingEnabled == false)
        #expect(try object(MotionEmitterSettings(sharingEnabled: true)).keys.sorted() == ["sharingEnabled"])
    }

    @Test func personSettings_areClosedUntilServedOpen_andTheUpdateSendsSharedOnly() throws {
        let open = try decode(MotionPersonSettings.self, #"{"userId":"u1","shared":true,"lockedByLevel":false,"bloodBundleAccepted":true}"#)
        #expect(open.isShared)
        #expect(open.lockedByLevel == false)
        let missing = try decode(MotionPersonSettings.self, #"{"userId":"u1"}"#)
        #expect(!missing.isShared)
        #expect(try object(MotionPersonSettingsUpdate(isShared: true)).keys.sorted() == ["shared"])
    }
}
