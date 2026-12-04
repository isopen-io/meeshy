import Foundation
import Testing
@testable import MeeshySDK

/// Le contrat de la distance d'un Sang (#18752, PRX-01), lu comme la passerelle le sert
/// (`packages/shared/types/blood-distance.ts`). À la descente, un palier inconnu n'est jamais une erreur de flux :
/// `blood-distance:updated` se lit, sans état, et l'état tenu s'efface.
struct BloodDistanceContractDecodingTests {

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: try JSONEncoder().encode(value)) as? [String: Any])
    }

    private let stateJSON = #"{"userId":"u1","distance":{"meters":3200,"bucket":"km"},"measuredAt":"2026-11-30T08:12:00.000Z","expiresAt":"2026-11-30T09:12:00.000Z"}"#

    @Test func bucket_readsTheThreeWireNames() {
        #expect(BloodDistanceBucket.allCases.map(\.rawValue) == ["near", "meters", "km"])
    }

    @Test func state_decodesEveryServedField_andToleratesAnUnknownOne() throws {
        let state = try decode(BloodDistanceState.self,
                               #"{"userId":"u1","distance":{"meters":400,"bucket":"meters"},"measuredAt":"2026-11-30T08:12:00.000Z","expiresAt":"2026-11-30T09:12:00.000Z","extra":1}"#)
        #expect(state.userId == "u1")
        #expect(state.distance == BloodDistanceValue(meters: 400, bucket: .meters))
        #expect(state.measuredAt == WireDate.date(from: "2026-11-30T08:12:00.000Z"))
        #expect(state.expiresAt == WireDate.date(from: "2026-11-30T09:12:00.000Z"))
    }

    @Test func state_anUnknownBucket_aNegativeDistance_anUnreadableInstantOrAnEmptyUser_isRefused() {
        #expect(throws: DecodingError.self) {
            try decode(BloodDistanceState.self, #"{"userId":"u1","distance":{"meters":0,"bucket":"miles"},"measuredAt":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T09:12:00Z"}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(BloodDistanceState.self, #"{"userId":"u1","distance":{"meters":-100,"bucket":"meters"},"measuredAt":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T09:12:00Z"}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(BloodDistanceState.self, #"{"userId":"u1","distance":{"meters":0,"bucket":"near"},"measuredAt":"ce matin","expiresAt":"2026-11-30T09:12:00Z"}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(BloodDistanceState.self, #"{"userId":" ","distance":{"meters":0,"bucket":"near"},"measuredAt":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T09:12:00Z"}"#)
        }
    }

    @Test func state_isNoLongerShown_onceItsExpiryHasPassed() throws {
        let state = try decode(BloodDistanceState.self, stateJSON)
        #expect(!state.isExpired(at: state.expiresAt.addingTimeInterval(-1)))
        #expect(state.isExpired(at: state.expiresAt))
    }

    @Test func state_roundTripsThroughTheCache_withOnlyItsFourFields() throws {
        let state = try decode(BloodDistanceState.self, stateJSON)
        #expect(try object(state).keys.sorted() == ["distance", "expiresAt", "measuredAt", "userId"])
        let back = try JSONDecoder().decode(BloodDistanceState.self, from: try JSONEncoder().encode(state))
        #expect(back == state)
    }

    @Test func updated_readsTheServedState() throws {
        let event = try decode(BloodDistanceUpdated.self, #"{"userId":"u1","state":\#(stateJSON)}"#)
        #expect(event.userId == "u1")
        #expect(event.state?.distance == BloodDistanceValue(meters: 3200, bucket: .km))
    }

    @Test func updated_anUnknownBucket_isReadWithoutAState_soTheHeldOneIsRemoved() throws {
        let event = try decode(BloodDistanceUpdated.self,
                               #"{"userId":"u1","state":{"userId":"u1","distance":{"meters":0,"bucket":"leagues"},"measuredAt":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T09:12:00Z"}}"#)
        #expect(event.userId == "u1")
        #expect(event.state == nil)
    }

    @Test func updated_anUnreadableOrMissingState_isReadWithoutAState_too() throws {
        let unreadable = try decode(BloodDistanceUpdated.self, #"{"userId":"u1","state":{"userId":"u1"}}"#)
        #expect(unreadable.state == nil)
        let missing = try decode(BloodDistanceUpdated.self, #"{"userId":"u1"}"#)
        #expect(missing.state == nil)
    }

    @Test func updated_theStateOfSomeoneElse_orNoUser_isRefused() {
        #expect(throws: DecodingError.self) {
            try decode(BloodDistanceUpdated.self, #"{"userId":"u2","state":\#(stateJSON)}"#)
        }
        #expect(throws: DecodingError.self) {
            try decode(BloodDistanceUpdated.self, #"{"state":{"distance":{"meters":0,"bucket":"near"}}}"#)
        }
    }

    @Test func cleared_readsTheUser_andRefusesAnEmptyOne() throws {
        #expect(try decode(BloodDistanceCleared.self, #"{"userId":"u1"}"#).userId == "u1")
        #expect(throws: DecodingError.self) { try decode(BloodDistanceCleared.self, #"{"userId":""}"#) }
    }

    @Test func snapshot_dropsAnUnreadableItem_andKeepsTheOthers() throws {
        let snapshot = try decode(BloodDistanceSnapshot.self,
                                  #"{"items":[\#(stateJSON),{"userId":"u2","distance":{"meters":0,"bucket":"leagues"},"measuredAt":"2026-11-30T08:12:00Z","expiresAt":"2026-11-30T09:12:00Z"}]}"#)
        #expect(snapshot.items.map(\.userId) == ["u1"])
        #expect(try decode(BloodDistanceSnapshot.self, "{}").items.isEmpty)
    }
}
