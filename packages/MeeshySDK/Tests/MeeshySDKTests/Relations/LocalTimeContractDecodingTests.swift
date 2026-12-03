import Foundation
import Testing
@testable import MeeshySDK

/// Le contrat de l'heure locale (#18739), lu comme la passerelle le sert (`packages/shared/types/local-time.ts`), et
/// les fonctions pures du fuseau, miroir de `packages/shared/utils/local-time.ts`.
struct LocalTimeContractDecodingTests {

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func encoded<T: Encodable>(_ value: T) throws -> String {
        String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
    }

    private let stateJSON = #"{"userId":"u1","timeZone":"Asia/Tokyo"}"#

    // MARK: - Le fil

    @Test func state_decodesBothFields_andToleratesAnUnknownOne() throws {
        let state = try decode(LocalTimeState.self, #"{"userId":"u1","timeZone":"Asia/Tokyo","extra":1}"#)
        #expect(state == LocalTimeState(userId: "u1", timeZone: "Asia/Tokyo"))
    }

    @Test func state_emptyUserOrUnreadableZone_isRefused() {
        #expect(throws: DecodingError.self) { try decode(LocalTimeState.self, #"{"userId":"  ","timeZone":"Asia/Tokyo"}"#) }
        #expect(throws: DecodingError.self) { try decode(LocalTimeState.self, #"{"userId":"u1","timeZone":""}"#) }
        let tooLong = String(repeating: "A", count: 65)
        #expect(throws: DecodingError.self) { try decode(LocalTimeState.self, #"{"userId":"u1","timeZone":"\#(tooLong)"}"#) }
    }

    @Test func updated_readsTheStateAndTheChangedAnnouncement() throws {
        let event = try decode(LocalTimeUpdated.self,
                               #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"changed","at":"2026-11-30T08:00:00.000Z"}}"#)
        #expect(event.state.timeZone == "Asia/Tokyo")
        #expect(event.announcement?.kind == .changed)
        #expect(event.announcement?.at == WireDate.date(from: "2026-11-30T08:00:00.000Z"))
    }

    @Test func updated_withoutAnnouncement_isASilentUpdate() throws {
        let event = try decode(LocalTimeUpdated.self, #"{"userId":"u1","state":\#(stateJSON)}"#)
        #expect(event.announcement == nil)
    }

    @Test func updated_anUnknownAnnouncement_isIgnored_theStateStays() throws {
        let event = try decode(LocalTimeUpdated.self,
                               #"{"userId":"u1","state":\#(stateJSON),"announcement":{"kind":"travelled","at":"2026-11-30T08:00:00Z"}}"#)
        #expect(event.announcement == nil)
        #expect(event.state.userId == "u1")
    }

    @Test func updated_aStateOfSomeoneElse_isRefused() {
        #expect(throws: DecodingError.self) {
            try decode(LocalTimeUpdated.self, #"{"userId":"u2","state":\#(stateJSON)}"#)
        }
    }

    @Test func cleared_readsTheUser_andRefusesAnEmptyOne() throws {
        #expect(try decode(LocalTimeCleared.self, #"{"userId":"u1"}"#).userId == "u1")
        #expect(throws: DecodingError.self) { try decode(LocalTimeCleared.self, #"{"userId":""}"#) }
    }

    @Test func snapshot_dropsAnUnreadableItem() throws {
        let snapshot = try decode(LocalTimeSnapshot.self, #"{"items":[\#(stateJSON),{"userId":"u2"}]}"#)
        #expect(snapshot.items.map(\.userId) == ["u1"])
    }

    @Test func report_carriesTheTimeZone_andNothingElse() throws {
        #expect(try encoded(LocalTimeReport(timeZone: "Europe/Paris")) == #"{"timeZone":"Europe\/Paris"}"#)
    }

    @Test func emitterSettings_readAndWriteSharingEnabled() throws {
        #expect(try decode(LocalTimeEmitterSettings.self, #"{"sharingEnabled":false}"#).sharingEnabled == false)
        #expect(try encoded(LocalTimeEmitterSettings(sharingEnabled: true)) == #"{"sharingEnabled":true}"#)
    }

    // MARK: - Le fuseau (`timeZonesDiffer`)

    private let summer = Date(timeIntervalSince1970: 1_783_000_000)
    private let winter = Date(timeIntervalSince1970: 1_798_000_000)

    @Test func differ_twoZonesWithDifferentOffsetsNow_differ() {
        #expect(LocalTimeZones.differ(mine: "Europe/Paris", theirs: "Asia/Tokyo", at: summer))
    }

    @Test func differ_twoNamesWithTheSameOffsetNow_doNotDiffer() {
        #expect(!LocalTimeZones.differ(mine: "Europe/Paris", theirs: "Europe/Berlin", at: summer))
        #expect(!LocalTimeZones.differ(mine: "Europe/Paris", theirs: "Europe/Paris", at: winter))
    }

    @Test func differ_dependsOnTheInstant_notOnTheName() {
        #expect(!LocalTimeZones.differ(mine: "Europe/London", theirs: "Africa/Abidjan", at: winter))
        #expect(LocalTimeZones.differ(mine: "Europe/London", theirs: "Africa/Abidjan", at: summer))
    }

    @Test func differ_anUnreadableZone_neverDiffers() {
        #expect(!LocalTimeZones.differ(mine: "Europe/Paris", theirs: "Mars/Olympus", at: summer))
        #expect(!LocalTimeZones.differ(mine: "", theirs: "Asia/Tokyo", at: summer))
    }

    @Test func offsetSeconds_readsTheOffsetAtTheInstant() {
        #expect(LocalTimeZones.offsetSeconds(of: "Asia/Tokyo", at: summer) == 9 * 3_600)
        #expect(LocalTimeZones.offsetSeconds(of: "Mars/Olympus", at: summer) == nil)
    }

    @Test func city_isTheLastSegment_withSpaces() {
        #expect(LocalTimeZones.city(of: "Asia/Tokyo") == "Tokyo")
        #expect(LocalTimeZones.city(of: "America/New_York") == "New York")
        #expect(LocalTimeZones.city(of: "America/Argentina/Buenos_Aires") == "Buenos Aires")
        #expect(LocalTimeZones.city(of: "UTC") == "UTC")
    }

    @Test func offsetLabel_saysHoursAndMinutes_withATrueMinusSign() {
        #expect(LocalTimeZones.offsetLabel(seconds: 9 * 3_600) == "UTC+9")
        #expect(LocalTimeZones.offsetLabel(seconds: 5 * 3_600 + 1_800) == "UTC+5:30")
        #expect(LocalTimeZones.offsetLabel(seconds: -3 * 3_600) == "UTC\u{2212}3")
        #expect(LocalTimeZones.offsetLabel(seconds: 0) == "UTC")
    }
}
