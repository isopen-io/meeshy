import Foundation
import Testing
@testable import MeeshySDK

@Suite("Les Instants vivants écrivent leur donnée dans leur dessin — miroir de sticker-vivant (#23432)")
struct StickerVivantTests {

    @Test("chaque Instant porte au plus trois données, l'heure lue en direct comprise")
    func atMostThreeData() {
        for vivant in StickerVivant.allCases {
            #expect(vivant.data.count + (vivant.isLive ? 1 : 0) <= StickerVivant.maxData)
            #expect(!vivant.data.isEmpty)
            #expect(Set(vivant.data).count == vivant.data.count)
        }
    }

    @Test("chaque onglet des Instants sert au moins un Instant vivant")
    func everyTabServed() {
        let offered = StickerInstantTabs.offered(StickerVivant.allCases.map(\.instantOffer))
        #expect(offered == StickerInstantTab.allCases)
    }

    @Test("les premiers stickers live sont des horloges, et une horloge ne reçoit pas son heure")
    func liveAreClocks() {
        let live = StickerVivant.allCases.filter(\.isLive)
        #expect(live == [.horloge, .flip, .reveil, .neon])
        for vivant in live {
            #expect(vivant.tab == .heure)
            #expect(!vivant.data.contains(.heure))
        }
    }

    @Test("un templateId « vivant.<id> » désigne son Instant, et rien d'autre n'en désigne")
    func templateIdRoundTrip() {
        for vivant in StickerVivant.allCases {
            #expect(StickerVivant.of(templateId: vivant.templateId) == vivant)
        }
        #expect(StickerVivant.of(templateId: "vivant.inconnu") == nil)
        #expect(StickerVivant.of(templateId: "mee.instant-soleil") == nil)
        #expect(StickerVivant.of(templateId: nil) == nil)
    }

    @Test("ce qui part : les données montrées de l'Instant, sans les autres, sans les vides")
    func sentSlots() {
        let slots = StickerVivant.epingle.slots(shown: [.lieu: " Lyon ", .date: "", .texte: "On y est", .batterie: "80 %"])
        #expect(slots == ["lieu": "Lyon", "texte": "On y est"])
    }

    @Test("une horloge en direct emporte le fuseau de l'expéditeur ; un Instant figé, jamais")
    func liveCarriesTimeZone() {
        #expect(StickerVivant.horloge.slots(shown: [.lieu: "Tokyo"], timeZoneID: "Asia/Tokyo")
                == ["lieu": "Tokyo", StickerVivant.timeZoneSlot: "Asia/Tokyo"])
        #expect(StickerVivant.calendrier.slots(shown: [.date: "11 déc."], timeZoneID: "Asia/Tokyo") == ["date": "11 déc."])
        #expect(StickerVivant.neon.slots(shown: [.texte: "Tard"], timeZoneID: "  ") == ["texte": "Tard"])
    }

    @Test("une valeur trop longue se coupe à la longueur que le dessin loge")
    func longValueClipped() {
        let shown = StickerVivant.bulle.slots(shown: [.texte: String(repeating: "x", count: StickerVivant.maxLength + 10)])["texte"] ?? ""
        #expect(shown.count == StickerVivant.maxLength)
        #expect(shown.hasSuffix("…"))
    }

    @Test("le sticker de message désigne l'Instant et porte son repli")
    func messageSticker() {
        let sticker = StickerVivant.pile.messageSticker(slots: ["batterie": "82 %"])
        #expect(sticker.templateId == "vivant.pile")
        #expect(sticker.slots == ["batterie": "82 %"])
        #expect(sticker.emoji == "🔋")
    }

    @Test("l'horloge lit l'heure du fuseau donné")
    func clockReadsTimeZone() {
        let instant = Date(timeIntervalSince1970: 1_797_010_950) // 2026-12-11T17:42:30Z
        #expect(StickerVivantClock.reading(at: instant, timeZoneID: "Europe/Paris") == .init(hour: 18, minute: 42, second: 30))
        #expect(StickerVivantClock.reading(at: instant, timeZoneID: "Asia/Tokyo") == .init(hour: 2, minute: 42, second: 30))
    }

    @Test("un fuseau invalide ou absent rend l'heure du lecteur")
    func invalidTimeZoneFallsBack() {
        let instant = Date(timeIntervalSince1970: 1_797_010_950)
        #expect(StickerVivantClock.reading(at: instant, timeZoneID: "Mars/Olympus")
                == StickerVivantClock.reading(at: instant, timeZoneID: nil))
    }

    @Test("l'aiguille des heures avance avec les minutes, celle des minutes avec les secondes")
    func handsAdvance() {
        #expect(StickerVivantClock.hands(.init(hour: 18, minute: 30, second: 0)) == .init(hour: 195, minute: 180, second: 0))
        #expect(StickerVivantClock.hands(.init(hour: 0, minute: 0, second: 30)) == .init(hour: 0.25, minute: 3, second: 180))
    }
}
