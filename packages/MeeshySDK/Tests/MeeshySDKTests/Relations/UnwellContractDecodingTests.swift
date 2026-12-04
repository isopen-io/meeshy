import Foundation
import Testing
@testable import MeeshySDK

/// Le contrat « je ne me sens pas bien » (#18749, SAN-02), lu comme la passerelle le sert (`packages/shared/types/unwell.ts`).
/// À la descente, une annonce ou une raison inconnue se tait sans perdre l'événement ; un état illisible se lit `nil`, et
/// l'état tenu s'efface.
struct UnwellContractDecodingTests {

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: try JSONEncoder().encode(value)) as? [String: Any])
    }

    private let stateJSON = #"{"userId":"u1","since":"2026-11-30T14:10:00.000Z","expiresAt":"2026-12-01T02:10:00.000Z"}"#

    @Test func contract_mirrorsTheSharedConstants() {
        #expect(UnwellContract.stateTtl == 12 * 3_600)
        #expect(UnwellContract.consentMinimumAge == 15)
        #expect(UnwellContract.circleSignalPushType == "circle_signal")
        #expect(UnwellContract.circleSignalClearedPushType == "circle_signal_cleared")
        #expect(UnwellContract.circleSignalCategory == "MEESHY_CIRCLE_SIGNAL")
        #expect(UnwellClearedReason.allCases.map(\.rawValue) == ["better", "withdrawn"])
    }

    @Test func state_decodesItsThreeFields_andToleratesAnUnknownOne() throws {
        let state = try decode(UnwellState.self,
                               #"{"userId":"u1","since":"2026-11-30T14:10:00.000Z","expiresAt":"2026-12-01T02:10:00.000Z","extra":1}"#)
        #expect(state.userId == "u1")
        #expect(state.since == WireDate.date(from: "2026-11-30T14:10:00.000Z"))
        #expect(state.expiresAt == WireDate.date(from: "2026-12-01T02:10:00.000Z"))
    }

    @Test func state_anUnreadableInstantOrAnEmptyUserId_isRefused() {
        #expect(throws: (any Error).self) {
            try decode(UnwellState.self, #"{"userId":"u1","since":"hier","expiresAt":"2026-12-01T02:10:00.000Z"}"#)
        }
        #expect(throws: (any Error).self) {
            try decode(UnwellState.self, #"{"userId":"  ","since":"2026-11-30T14:10:00.000Z","expiresAt":"2026-12-01T02:10:00.000Z"}"#)
        }
    }

    @Test func state_isExpired_fromItsExpiryOn() throws {
        let state = try decode(UnwellState.self, stateJSON)
        #expect(!state.isExpired(at: state.expiresAt.addingTimeInterval(-1)))
        #expect(state.isExpired(at: state.expiresAt))
    }

    @Test func state_roundTripsAtRest() throws {
        let state = try decode(UnwellState.self, stateJSON)
        let back = try JSONDecoder().decode(UnwellState.self, from: try JSONEncoder().encode(state))
        #expect(back == state)
        #expect(try object(state).keys.sorted() == ["expiresAt", "since", "userId"])
    }

    @Test func declared_readsTheStateAndADeclaredAnnouncement() throws {
        let event = try decode(UnwellDeclared.self,
                               #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"declared","at":"2026-11-30T14:10:05.000Z"}}"#)
        #expect(event.userId == "u1")
        #expect(event.state?.userId == "u1")
        #expect(event.announcedAt == WireDate.date(from: "2026-11-30T14:10:05.000Z"))
    }

    @Test func declared_withoutAnnouncement_isSilent() throws {
        let event = try decode(UnwellDeclared.self, #"{"userId":"u1","state":\#(stateJSON)}"#)
        #expect(event.state != nil)
        #expect(event.announcedAt == nil)
    }

    @Test func declared_anUnknownAnnouncement_isIgnored_notTheEvent() throws {
        let unknownKind = try decode(UnwellDeclared.self,
                                     #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"escalated","at":"2026-11-30T14:10:05.000Z"}}"#)
        #expect(unknownKind.state != nil)
        #expect(unknownKind.announcedAt == nil)

        let unreadableAt = try decode(UnwellDeclared.self,
                                      #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"declared","at":42}}"#)
        #expect(unreadableAt.state != nil)
        #expect(unreadableAt.announcedAt == nil)
    }

    @Test func declared_anUnreadableState_readsNil_soTheHeldOneIsErased() throws {
        let event = try decode(UnwellDeclared.self,
                               #"{"userId":"u1","state":{"userId":"u1","since":"bientôt","expiresAt":"2026-12-01T02:10:00.000Z"}}"#)
        #expect(event.userId == "u1")
        #expect(event.state == nil)

        let missing = try decode(UnwellDeclared.self, #"{"userId":"u1"}"#)
        #expect(missing.state == nil)
    }

    @Test func declared_theStateOfSomeoneElse_isRefused() {
        #expect(throws: (any Error).self) {
            try decode(UnwellDeclared.self, #"{"userId":"u2","state":\#(stateJSON)}"#)
        }
    }

    @Test func declared_withoutUserId_isRefused() {
        #expect(throws: (any Error).self) {
            try decode(UnwellDeclared.self, #"{"state":\#(stateJSON)}"#)
        }
    }

    @Test func cleared_readsAKnownReason_andSilencesAnUnknownOne() throws {
        #expect(try decode(UnwellCleared.self, #"{"userId":"u1","reason":"better"}"#) == UnwellCleared(userId: "u1", reason: .better))
        #expect(try decode(UnwellCleared.self, #"{"userId":"u1","reason":"withdrawn"}"#).reason == .withdrawn)
        #expect(try decode(UnwellCleared.self, #"{"userId":"u1","reason":"moved"}"#) == UnwellCleared(userId: "u1"))
        #expect(try decode(UnwellCleared.self, #"{"userId":"u1"}"#).reason == nil)
    }

    @Test func snapshot_dropsAnUnreadableItem_keepsTheRest() throws {
        let snapshot = try decode(UnwellSnapshot.self,
                                  #"{"items":[\#(stateJSON),{"userId":"u2","since":"?","expiresAt":"2026-12-01T02:10:00.000Z"}]}"#)
        #expect(snapshot.items.map(\.userId) == ["u1"])
        #expect(try decode(UnwellSnapshot.self, #"{}"#).items.isEmpty)
    }

    @Test func declare_sendsAClosedStateOnly() throws {
        let body = try object(UnwellDeclare())
        #expect(body.keys.sorted() == ["state"])
        #expect(body["state"] as? String == "unwell")
    }

    @Test func declareAck_readsTheServedCount_andTheAlreadyDeclaredCase() throws {
        let ack = try decode(UnwellDeclareAck.self,
                             #"{"recorded":false,"since":"2026-11-30T14:10:00.000Z","expiresAt":"2026-12-01T02:10:00.000Z","servedCount":3}"#)
        #expect(!ack.recorded)
        #expect(ack.servedCount == 3)
        #expect(ack.since == WireDate.date(from: "2026-11-30T14:10:00.000Z"))
    }

    @Test func consentSettings_isConsentedOnlyOnTheCurrentVersion() throws {
        let none = try decode(UnwellConsentSettings.self, #"{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-11-30"}"#)
        #expect(!none.isConsented)
        #expect(!none.isStale)

        let current = try decode(UnwellConsentSettings.self,
                                 #"{"consentedAt":"2026-11-30T10:00:00.000Z","consentVersion":"2026-11-30","currentVersion":"2026-11-30"}"#)
        #expect(current.isConsented)
        #expect(!current.isStale)

        let stale = try decode(UnwellConsentSettings.self,
                               #"{"consentedAt":"2026-11-30T10:00:00.000Z","consentVersion":"2026-10-01","currentVersion":"2026-11-30"}"#)
        #expect(!stale.isConsented)
        #expect(stale.isStale)
    }

    @Test func consentUpdate_encodesTheTwoStrictShapes() throws {
        let consent = try object(UnwellConsentUpdate.consent(version: "2026-11-30"))
        #expect(consent.keys.sorted() == ["consented", "version"])
        #expect(consent["consented"] as? Bool == true)
        #expect(consent["version"] as? String == "2026-11-30")

        let withdraw = try object(UnwellConsentUpdate.withdraw)
        #expect(withdraw.keys.sorted() == ["consented"])
        #expect(withdraw["consented"] as? Bool == false)
    }

    @Test func personSettings_readsShared_andSendsSharedOnly() throws {
        let read = try decode(UnwellPersonSettings.self, #"{"userId":"u1","shared":true,"lockedByLevel":false,"extra":"x"}"#)
        #expect(read.isShared)
        #expect(read.lockedByLevel == false)
        #expect(try decode(UnwellPersonSettings.self, #"{"userId":"u1"}"#).isShared == false)

        let body = try object(UnwellPersonSettingsUpdate(isShared: false))
        #expect(body.keys.sorted() == ["shared"])
        #expect(body["shared"] as? Bool == false)
    }
}
