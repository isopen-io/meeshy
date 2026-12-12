import Foundation
import Testing
@testable import MeeshySDK

@Suite("Un cadran à aiguilles montre l'heure de son emplacement — miroir de catalogueInstantClockRotations (#23606)")
struct StickerCatalogueInstantClockTests {

    private static let cadran = """
    {"v":1,"box":240,"fonts":{},"items":{"fait-main.heure-cadran-0":{"src":"0","freeze":["boil"],"lines":[],\
    "clock":{"slot":"ligne.1","text":"18:42","cx":120,"cy":120,"cap":{"r":6.5,"fill":"#1c1941"},"hands":[\
    {"unit":"heure","angle":199.35,"points":[[118.6,109.8],[104,158.4],[106.2,159.3]],"layers":[],"pd":"h"},\
    {"unit":"minute","angle":251.23,"points":[[127.5,114],[58.9,139],[59.4,140.6]],"layers":[],"pd":"m"}]}}}}
    """

    private static func instant() throws -> StickerCatalogueInstant {
        let index = try #require(StickerCatalogueInstantIndex(data: Data(cadran.utf8)))
        return try #require(index.instant(forTemplateId: "cat.fait-main.heure-cadran-0"))
    }

    @Test("un cadran sans ligne est un Instant : son emplacement est celui de l'heure, avec l'heure du dessin")
    func clockIsAnHourSlot() throws {
        let instant = try Self.instant()
        #expect(instant.slots == [StickerCatalogueInstantSlot(slot: "ligne.1", datum: "heure", text: "18:42")])
        #expect(instant.livable == .heure)
        #expect(instant.slot(of: .heure) == "ligne.1")
    }

    @Test("les heures s'écrivent de plusieurs façons, et ce qui n'en est pas une n'est pas lu")
    func timesAreRead() {
        #expect(StickerCatalogueInstantClock.time(in: "19:53") == .init(hours: 19, minutes: 53))
        #expect(StickerCatalogueInstantClock.time(in: "7h15") == .init(hours: 7, minutes: 15))
        #expect(StickerCatalogueInstantClock.time(in: " 19 h 53 ") == .init(hours: 19, minutes: 53))
        #expect(StickerCatalogueInstantClock.time(in: "20 h") == .init(hours: 20, minutes: 0))
        #expect(StickerCatalogueInstantClock.time(in: "25:00") == nil)
        #expect(StickerCatalogueInstantClock.time(in: "bientôt") == nil)
    }

    @Test("une heure écrite en 12 heures, comme la pré-remplit une locale américaine, se lit sur 24 heures (#23637)")
    func twelveHourTimesAreRead() {
        #expect(StickerCatalogueInstantClock.time(in: "7:53\u{202F}PM") == .init(hours: 19, minutes: 53))
        #expect(StickerCatalogueInstantClock.time(in: "7:53 pm") == .init(hours: 19, minutes: 53))
        #expect(StickerCatalogueInstantClock.time(in: "7:53 p.m.") == .init(hours: 19, minutes: 53))
        #expect(StickerCatalogueInstantClock.time(in: "12:05 AM") == .init(hours: 0, minutes: 5))
        #expect(StickerCatalogueInstantClock.time(in: "12:30 PM") == .init(hours: 12, minutes: 30))
        #expect(StickerCatalogueInstantClock.time(in: "13:00 PM") == nil)
        #expect(StickerCatalogueInstantClock.time(in: "0:30 AM") == nil)
    }

    @Test("à 19:53, chaque aiguille tourne de l'écart entre l'heure visée et l'angle où le dessin la pose")
    func handsTurnToTheTime() throws {
        let clock = try #require(try Self.instant().clock)
        let turns = clock.rotations(for: "19:53")
        #expect(abs(turns[0] - (236.5 - 199.35)) < 0.001)
        #expect(abs(turns[1] - (318 - 251.23)) < 0.001)
    }

    @Test("sans heure lisible, les aiguilles restent où le dessin les pose")
    func unreadableTimeKeepsTheDrawing() throws {
        let clock = try #require(try Self.instant().clock)
        #expect(clock.rotations(for: nil) == [0, 0])
        #expect(clock.rotations(for: "midi pile") == [0, 0])
    }

    @Test("parti en direct, le cadran reçoit l'heure qui court dans son emplacement")
    func liveTimeLandsInTheClockSlot() throws {
        #expect(try Self.instant().shownSlots([:], liveText: "19:53") == ["ligne.1": "19:53"])
    }
}
