import Foundation
import Testing
@testable import MeeshySDK

@Suite("Un sticker vivant est un Instant dont une donnée se met à jour par événement — miroir de sticker-vivant (#23432)")
struct StickerVivantTests {

    @Test("un sticker Instant porte au plus trois données, la vivante comprise")
    func atMostThreeData() {
        #expect(StickerInstantOffer.maxData == 3)
        for vivant in StickerVivant.allCases {
            #expect(vivant.data.count <= StickerInstantOffer.maxData)
            #expect(Set(vivant.data).count == vivant.data.count)
            #expect(vivant.data.contains(vivant.live))
        }
    }

    @Test("un Instant ne demande jamais plus de trois champs à la bande")
    func offerIsCapped() {
        let offer = StickerInstantOffer(tab: .texte, fields: [.heure, .date, .lieu, .texte])
        #expect(offer.fields.count == StickerInstantOffer.maxData)
    }

    @Test("le premier, l'exemple, est l'horloge : l'heure vit, le lieu et un mot se saisissent")
    func theClock() {
        #expect(StickerVivant.allCases == [.horloge])
        #expect(StickerVivant.horloge.tab == .heure)
        #expect(StickerVivant.horloge.live == .heure)
        #expect(StickerVivant.horloge.written == [.lieu, .texte])
        #expect(StickerVivant.horloge.instantOffer == StickerInstantOffer(tab: .heure, fields: [.lieu, .texte]))
    }

    @Test("un templateId « vivant.<id> » désigne son sticker, et rien d'autre n'en désigne")
    func templateIdRoundTrip() {
        for vivant in StickerVivant.allCases {
            #expect(StickerVivant.of(templateId: vivant.templateId) == vivant)
        }
        #expect(StickerVivant.of(templateId: "vivant.inconnu") == nil)
        #expect(StickerVivant.of(templateId: "mee.instant-soleil") == nil)
        #expect(StickerVivant.of(templateId: nil) == nil)
    }

    @Test("ce qui part : les données saisies et le fuseau ; jamais l'heure, que le lecteur lit")
    func sentSlots() {
        let slots = StickerVivant.horloge.slots(shown: [.heure: "18:42", .lieu: " Tokyo ", .texte: "", .meteo: "Pluie"],
                                                timeZoneID: "Asia/Tokyo")
        #expect(slots == ["lieu": "Tokyo", StickerVivant.timeZoneSlot: "Asia/Tokyo"])
        #expect(StickerVivant.horloge.slots(shown: [.texte: "Tard"], timeZoneID: "  ") == ["texte": "Tard"])
    }

    @Test("une valeur trop longue se coupe à la longueur que le dessin loge")
    func longValueClipped() {
        let long = String(repeating: "x", count: StickerVivant.maxLength + 10)
        let shown = StickerVivant.horloge.slots(shown: [.texte: long])["texte"] ?? ""
        #expect(shown.count == StickerVivant.maxLength)
        #expect(shown.hasSuffix("…"))
    }

    @Test("le sticker de message désigne l'horloge et porte son repli")
    func messageSticker() {
        let sticker = StickerVivant.horloge.messageSticker(slots: ["lieu": "Paris"])
        #expect(sticker.templateId == "vivant.horloge")
        #expect(sticker.slots == ["lieu": "Paris"])
        #expect(sticker.emoji == "🕰️")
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
