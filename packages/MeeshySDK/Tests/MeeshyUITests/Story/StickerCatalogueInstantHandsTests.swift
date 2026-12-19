import Foundation
import SwiftUI
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("Les aiguilles d'un cadran du catalogue tournent à l'heure de l'emplacement (#23606)")
@MainActor
struct StickerCatalogueInstantHandsTests {

    /// 2026-12-11T17:42:30Z : 02:42 à Tokyo.
    private static let instant = Date(timeIntervalSince1970: 1_797_010_950)

    /// Une aiguille des minutes posée sur 3 heures (90°), pointe en (180, 120).
    private static let cadran = """
    {"v":1,"box":240,"fonts":{},"items":{"fait-main.heure-cadran-1":{"src":"0","freeze":[],"lines":[],\
    "clock":{"slot":"ligne.1","text":"07:15","cx":120,"cy":120,"cap":{"r":6.5,"fill":"#1c1941"},"hands":[\
    {"unit":"minute","angle":90,"points":[[118,118],[180,120],[118,122]],"layers":[],"pd":"m"}]}}}}
    """

    private static func clockInstant() throws -> StickerCatalogueInstant {
        let index = try #require(StickerCatalogueInstantIndex(data: Data(cadran.utf8)))
        return try #require(index.instant(forTemplateId: "cat.fait-main.heure-cadran-1"))
    }

    @Test("à l'heure pile, l'aiguille des minutes pointe vers midi, au-dessus du pivot")
    func minuteHandPointsUpOnTheHour() throws {
        let hands = try #require(StickerCatalogueInstantHands.of(try Self.clockInstant(), slots: ["ligne.1": "19:00"]))
        let box = try #require(hands.hands.first).path.boundingRect
        #expect(abs(box.midX - 120) < 2.5)
        #expect(box.minY < 61)
        #expect(hands.cap?.fill == "#1c1941")
    }

    @Test("sans valeur, l'aiguille reste où le dessin la pose")
    func handStaysWithoutValue() throws {
        let hands = try #require(StickerCatalogueInstantHands.of(try Self.clockInstant(), slots: [:]))
        let box = try #require(hands.hands.first).path.boundingRect
        #expect(abs(box.maxX - 180) < 0.5)
    }

    @Test("en direct, l'heure des aiguilles s'écrit sur 24 heures, sans AM ni PM")
    func dialTextIsTwentyFourHour() {
        #expect(StickerVivantTick.dialText(at: Self.instant, timeZoneID: "Asia/Tokyo") == "02:42")
        #expect(StickerVivantTick.dialText(at: Self.instant, timeZoneID: "Europe/Paris") == "18:42")
    }
}
