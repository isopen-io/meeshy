import Foundation
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("Un sticker vivant dessine sa donnée — l'heure qui vit, le jour, le niveau, le ciel (#23432)")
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

    @Test("un calendrier met le numéro du jour en grand, et garde entière une date sans numéro")
    func calendarDay() {
        #expect(StickerVivantCalendarDay.of("11 déc. 2026") == StickerVivantCalendarDay(day: "11", rest: "déc. 2026"))
        #expect(StickerVivantCalendarDay.of("Dec 11, 2026") == StickerVivantCalendarDay(day: "11", rest: "Dec 2026"))
        #expect(StickerVivantCalendarDay.of("Samedi") == StickerVivantCalendarDay(day: nil, rest: "Samedi"))
        #expect(StickerVivantCalendarDay.of("2026") == StickerVivantCalendarDay(day: nil, rest: "2026"))
    }

    @Test("une pile se remplit au premier nombre de sa valeur, borné à 0…100")
    func batteryLevel() {
        #expect(StickerVivantLevel.fraction("82 %") == 0.82)
        #expect(StickerVivantLevel.fraction("%100") == 1)
        #expect(StickerVivantLevel.fraction("250 %") == 1)
        #expect(StickerVivantLevel.fraction("pleine") == nil)
        #expect(StickerVivantLevel.fraction(nil) == nil)
    }

    @Test("une météo écrite choisit son ciel dans toutes les langues, et le soleil par défaut")
    func weatherSky() {
        #expect(StickerVivantSky.symbol("Pluie fine") == "cloud.rain.fill")
        #expect(StickerVivantSky.symbol("Light rain") == "cloud.rain.fill")
        #expect(StickerVivantSky.symbol("Schnee") == "cloud.snow.fill")
        #expect(StickerVivantSky.symbol("Nuageux") == "cloud.sun.fill")
        #expect(StickerVivantSky.symbol("Orage") == "cloud.bolt.rain.fill")
        #expect(StickerVivantSky.symbol("Grand soleil") == "sun.max.fill")
        #expect(StickerVivantSky.symbol(nil) == "sun.max.fill")
    }


    @Test("un dessin figé montre la saisie d'abord, un exemple pour chaque donnée qui manque, et rien d'autre")
    func shownStillValues() {
        let typed: [StickerInstantData: String] = [.lieu: "  Lyon ", .batterie: "12 %"]
        let calendrier = StickerVivant.calendrier.shown(over: typed, at: Self.instant, locale: Self.paris)
        #expect(Set(calendrier.keys) == [.date, .heure, .texte])
        #expect(calendrier[.date]?.contains("2026") == true)
        #expect(StickerVivant.epingle.shown(over: typed, at: Self.instant, locale: Self.paris)[.lieu] == "Lyon")
        let pile = StickerVivant.pile.shown(over: typed, at: Self.instant, locale: Self.paris)
        #expect(pile[.batterie] == "12 %")
        #expect(pile[.appareil] == nil)
    }

    @Test("la case montre la saisie d'abord, et un exemple pour chaque donnée qui manque, l'heure comprise")
    func shownValues() {
        let shown = StickerVivant.horloge.shown(over: [.lieu: "  Lyon ", .heure: "10:30", .batterie: "12 %"])
        #expect(shown[.lieu] == "Lyon")
        #expect(shown[.texte] == StickerVivant.horloge.sampleText)
        #expect(shown[.heure] == "10:30")
        #expect(Set(shown.keys) == [.heure, .lieu, .texte])
        #expect(StickerVivant.horloge.shown(over: [:])[.heure]?.isEmpty == false)
    }

    @Test("une horloge envoyée EN DIRECT porte le fuseau de l'auteur, et le lecteur lit l'heure qu'il est chez lui")
    func liveClockSendsItsZone() throws {
        let vivant = StickerVivant.horloge
        let slots = vivant.slots(shown: vivant.shown(over: [.lieu: "Tokyo"]), live: true, timeZoneID: "Asia/Tokyo")
        let live = try #require(StickerLive.of(slots))
        #expect(live == StickerLive(datum: .heure, timeZoneID: "Asia/Tokyo"))
        #expect(slots[StickerInstantData.heure.rawValue]?.isEmpty == false)
        #expect(StickerVivantClock.reading(at: Self.instant, timeZoneID: live.timeZoneID)
                == StickerVivantClock.Reading(hour: 2, minute: 42, second: 30))
        #expect(StickerLive.of(vivant.slots(shown: vivant.shown(over: [:]))) == nil)
    }

    @Test("l'heure en direct d'un Instant de Mee s'écrit comme celle des dessins")
    func liveTextMatchesDigits() {
        let text = StickerVivantTick.text(at: Self.instant, timeZoneID: "Asia/Tokyo")
        #expect(text.contains("42"))
    }

    @Test("en direct, l'heure écrite cède la place à celle qu'il est ; le reste des données ne bouge pas")
    func liveReplacesTheHour() {
        let values = StickerVivantValues(slots: ["heure": "10:30", "texte": "RDV"])
        let shown = values.replacing(.heure, with: "18:42")
        #expect(shown(.heure) == "18:42")
        #expect(shown(.texte) == "RDV")
    }

    @Test("VoiceOver dit le nom, ce que l'auteur a saisi, et l'heure que l'horloge montre en direct, une seule fois")
    func speech() {
        let values = StickerVivantValues(slots: ["heure": "02:42", "lieu": "Tokyo", "texte": "Bonne nuit"])
        let label = StickerVivantSpeech.label(.horloge, values: values, live: "02:42")
        #expect(label.hasPrefix(StickerVivant.horloge.title))
        #expect(label.contains("Tokyo"))
        #expect(label.contains("Bonne nuit"))
        #expect(label.contains("02:42"))
        #expect(label.components(separatedBy: "02:42").count == 2)
        #expect(StickerVivantSpeech.label(.horloge, values: values, live: nil).contains("02:42"))
        #expect(StickerVivantSpeech.label(.horloge, values: StickerVivantValues(slots: [:]), live: "02:42")
                .hasPrefix(StickerVivant.horloge.title + ", "))
        #expect(!StickerVivantSpeech.label(.meteo, values: StickerVivantValues(slots: [:]), live: nil).contains(","))
    }

    @Test("l'heure en direct bat à la minute ronde")
    func minuteStart() {
        #expect(StickerVivantTick.minuteStart(of: Self.instant) == Date(timeIntervalSince1970: 1_797_010_920))
    }

    @Test("chaque dessin d'Instant a un nom et un mot par défaut")
    func everyVivantIsNamed() {
        #expect(StickerVivant.allCases.allSatisfy { !$0.title.isEmpty && !$0.sampleText.isEmpty })
    }
}
