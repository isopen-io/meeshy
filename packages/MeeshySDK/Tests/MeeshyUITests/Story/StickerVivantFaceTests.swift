import Foundation
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("L'horloge vivante dessine sa donnée et lit l'heure tant qu'elle est visible (#23432)")
@MainActor
struct StickerVivantFaceTests {

    private static let paris = Locale(identifier: "fr_FR")
    private static let newYork = Locale(identifier: "en_US")
    /// 2026-12-11T17:42:30Z.
    private static let instant = Date(timeIntervalSince1970: 1_797_010_950)

    @Test("un cadran numérique écrit l'heure dans le cycle de la locale du lecteur")
    func digitsFollowTheReadersCycle() {
        let evening = StickerVivantClock.Reading(hour: 18, minute: 42, second: 30)
        #expect(StickerVivantDigits.of(evening, twelveHour: false).text == "18:42")
        #expect(StickerVivantDigits.of(evening, twelveHour: true).text == "6:42 PM")
        #expect(StickerVivantDigits.of(StickerVivantClock.Reading(hour: 0, minute: 5, second: 0), twelveHour: true).text == "12:05 AM")
        #expect(StickerVivantDigits.of(StickerVivantClock.Reading(hour: 7, minute: 5, second: 0), twelveHour: false).text == "07:05")
        #expect(StickerVivantDigits.usesTwelveHour(Self.newYork))
        #expect(!StickerVivantDigits.usesTwelveHour(Self.paris))
    }

    @Test("la case montre la saisie d'abord, un exemple pour chaque donnée saisie qui manque, jamais l'heure vivante")
    func shownValues() {
        let shown = StickerVivant.horloge.shown(over: [.lieu: "  Lyon ", .heure: "10:30", .batterie: "12 %"])
        #expect(shown[.lieu] == "Lyon")
        #expect(shown[.texte] == StickerVivant.horloge.sampleText)
        #expect(shown[.heure] == nil)
        #expect(Set(shown.keys) == [.lieu, .texte])
        #expect(StickerVivant.horloge.shown(over: [:])[.lieu]?.isEmpty == false)
    }

    @Test("une horloge envoyée ne fige pas l'heure : elle porte le fuseau, et le lecteur lit l'heure qu'il est")
    func clockSendsItsZoneNotItsTime() {
        let vivant = StickerVivant.horloge
        let slots = vivant.slots(shown: vivant.shown(over: [.lieu: "Tokyo"]), timeZoneID: "Asia/Tokyo")
        #expect(slots[StickerInstantData.heure.rawValue] == nil)
        #expect(slots[StickerVivant.timeZoneSlot] == "Asia/Tokyo")
        #expect(StickerVivantClock.reading(at: Self.instant, timeZoneID: slots[StickerVivant.timeZoneSlot])
                == StickerVivantClock.Reading(hour: 2, minute: 42, second: 30))
    }

    @Test("VoiceOver dit le nom, ce que l'auteur a saisi, et l'heure que l'horloge montre")
    func speech() {
        let values = StickerVivantValues(slots: ["lieu": "Tokyo", "texte": "Bonne nuit"])
        let label = StickerVivantSpeech.label(.horloge, values: values, live: "02:42")
        #expect(label.hasPrefix(StickerVivant.horloge.title))
        #expect(label.contains("Tokyo"))
        #expect(label.contains("Bonne nuit"))
        #expect(label.contains("02:42"))
        #expect(StickerVivantSpeech.label(.horloge, values: StickerVivantValues(slots: [:]), live: "02:42")
                .hasPrefix(StickerVivant.horloge.title + ", "))
    }

    @Test("l'heure vivante bat à la minute ronde")
    func minuteStart() {
        #expect(StickerVivantTick.minuteStart(of: Self.instant) == Date(timeIntervalSince1970: 1_797_010_920))
    }

    @Test("chaque sticker vivant a un nom et un mot par défaut")
    func everyVivantIsNamed() {
        #expect(StickerVivant.allCases.allSatisfy { !$0.title.isEmpty && !$0.sampleText.isEmpty })
    }
}
