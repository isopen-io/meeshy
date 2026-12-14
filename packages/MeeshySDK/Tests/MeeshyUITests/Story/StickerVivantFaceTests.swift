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
        let label = StickerVivantSpeech.label(.horloge, values: values, live: true)
        #expect(label.hasPrefix(StickerVivant.horloge.title))
        #expect(label.contains("Tokyo"))
        #expect(label.contains("Bonne nuit"))
        #expect(label.contains("02:42"))
        #expect(label.components(separatedBy: "02:42").count == 2)
        #expect(StickerVivantSpeech.label(.horloge, values: values, live: false).contains("02:42"))
        #expect(StickerVivantSpeech.label(.horloge, values: StickerVivantValues(slots: [:]), live: true)
                .hasPrefix(StickerVivant.horloge.title + ", "))
        #expect(!StickerVivantSpeech.label(.meteo, values: StickerVivantValues(slots: [:]), live: false).contains(","))
    }

    @Test("un dessin en direct qui ne porte pas l'heure dit ses données, puis qu'il vit — jamais une heure qu'il ne montre pas (#23810)")
    func speechWithoutTheHour() {
        let values = StickerVivantValues(slots: ["lieu": "Lyon", "date": "13 déc.", "heure": "18:42"])
        let label = StickerVivantSpeech.label(.epingle, values: values, live: true)
        #expect(label.contains("Lyon"))
        #expect(label.contains("13 déc."))
        #expect(!label.contains("18:42"))
        #expect(label.hasSuffix(String(localized: "sticker.vivant.live.short.a11y", defaultValue: "en direct", bundle: .module)))
        #expect(StickerVivantSpeech.label(.epingle, values: values, live: false).components(separatedBy: ", ").count == 3)
    }

    @Test("la date en direct est celle du fuseau de l'expéditeur : déjà le 12 à Tokyo quand il est le 11 à Paris (#23810)")
    func liveDateFollowsTheSendersZone() {
        let noonOnThe12th = Date(timeIntervalSince1970: 1_797_076_800) // 2026-12-12T12:00:00Z
        let noonOnThe11th = Date(timeIntervalSince1970: 1_796_990_400) // 2026-12-11T12:00:00Z
        #expect(StickerVivantTick.dateText(at: Self.instant, timeZoneID: "Asia/Tokyo")
                == StickerVivantTick.dateText(at: noonOnThe12th, timeZoneID: "UTC"))
        #expect(StickerVivantTick.dateText(at: Self.instant, timeZoneID: "Europe/Paris")
                == StickerVivantTick.dateText(at: noonOnThe11th, timeZoneID: "UTC"))
    }

    @Test("la saison en direct est celle de l'hémisphère de l'expéditeur : l'été à Sydney, l'hiver à Paris, en décembre (#23810)")
    func liveSeasonFollowsTheSendersHemisphere() {
        #expect(StickerVivantTick.seasonText(at: Self.instant, timeZoneID: "Australia/Sydney")
                == StickerInstantPrefill.seasonName(.summer))
        #expect(StickerVivantTick.seasonText(at: Self.instant, timeZoneID: "Europe/Paris")
                == StickerInstantPrefill.seasonName(.winter))
    }

    @Test("le moment en direct est celui de l'heure de l'expéditeur : le soir à Paris, la nuit à Tokyo (#23811)")
    func liveMomentFollowsTheSendersClock() {
        #expect(StickerVivantTick.momentText(at: Self.instant, timeZoneID: "Europe/Paris")
                == StickerInstantPrefill.momentName(.soir))
        #expect(StickerVivantTick.momentText(at: Self.instant, timeZoneID: "Asia/Tokyo")
                == StickerInstantPrefill.momentName(.nuit))
        let fresh = StickerVivantTick.texts(StickerVivant.ciel.data, at: Self.instant, timeZoneID: "Asia/Tokyo")
        #expect(Set(fresh.keys) == [.moment, .heure])
        #expect(fresh[.moment] == StickerInstantPrefill.momentName(.nuit))
    }

    @Test("le ciel montre le moment écrit s'il en est un, sinon celui de l'heure (#23811)")
    func skyReadsTheWrittenMomentThenTheHour() {
        let soir = StickerInstantPrefill.momentName(.soir)
        #expect(StickerVivantDaylight.moment(written: soir, hour: 9) == .soir)
        #expect(StickerVivantDaylight.moment(written: " \(soir.uppercased()) ", hour: 9) == .soir)
        #expect(StickerVivantDaylight.moment(written: "Goûter", hour: 16) == .apresMidi)
        #expect(StickerVivantDaylight.moment(written: nil, hour: 2) == .nuit)
        #expect(StickerVivantDaylight.symbol(.nuit) == "moon.stars.fill")
        #expect(StickerMomentOfDay.allCases.allSatisfy { !StickerInstantPrefill.momentName($0).isEmpty })
    }

    @Test("sans saisie, le ciel écrit le moment de l'instant, jamais une valeur vide (#23811)")
    func skySampleIsTheMomentNow() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let now = try #require(calendar.date(from: DateComponents(year: 2026, month: 12, day: 13, hour: 7, minute: 10)))
        let shown = StickerVivant.ciel.shown(over: [:], at: now)
        #expect(shown[.moment] == StickerInstantPrefill.momentName(.aube))
        #expect(shown[.heure] != nil)
    }

    @Test("en direct, le lecteur réécrit chaque donnée de l'horloge que l'Instant porte, et rien d'autre (#23810)")
    func liveRewritesEveryClockDatum() {
        let fresh = StickerVivantTick.texts([.date, .heure, .texte], at: Self.instant, timeZoneID: "Asia/Tokyo")
        #expect(Set(fresh.keys) == [.date, .heure])
        #expect(fresh[.heure] == StickerVivantTick.text(at: Self.instant, timeZoneID: "Asia/Tokyo"))
        #expect(StickerVivantTick.texts([.heure], at: Self.instant, timeZoneID: "Asia/Tokyo", dial: true)[.heure] == "02:42")
        #expect(StickerVivantTick.texts([.meteo, .lieu], at: Self.instant, timeZoneID: nil).isEmpty)
        let shown = StickerVivantValues(slots: ["date": "1 janv.", "texte": "RDV"]).replacing(fresh)
        #expect(shown(.date) == fresh[.date])
        #expect(shown(.texte) == "RDV")
    }

    @Test("le tensiomètre lit chaque mesure saisie, dans l'ordre, en mmHg (#23816)")
    func pressureReadsTypedSeries() {
        let reading = { (high: Int, low: Int) in StickerVivantPressureReading(systolic: high, diastolic: low) }
        #expect(StickerVivantPressure.readings("120/80 118/79, 122 / 81") == [reading(120, 80), reading(118, 79), reading(122, 81)])
        #expect(StickerVivantPressure.readings("12/8") == [reading(120, 80)])
        #expect(StickerVivantPressure.readings("120/80/72") == [reading(120, 80)])
        #expect(StickerVivantPressure.readings("١٢٠/٨٠") == [reading(120, 80)])
        #expect(StickerVivantPressure.readings("1/2 80/120 999/80 bien 3/4/5/6").isEmpty)
        #expect(StickerVivantPressure.readings(nil).isEmpty)
    }

    @Test("le tensiomètre ne garde que les dernières mesures, et sa courbe tient sur une échelle commune")
    func pressureKeepsTheLastReadings() {
        let typed = (0..<9).map { "\(110 + $0)/80" }.joined(separator: " ")
        let readings = StickerVivantPressure.readings(typed)
        #expect(readings.count == StickerVivantPressure.maxReadings)
        #expect(readings.last == StickerVivantPressureReading(systolic: 118, diastolic: 80))
        #expect(StickerVivantPressure.curve([80, 120], low: 80, high: 120) == [CGPoint(x: 0, y: 1), CGPoint(x: 1, y: 0)])
        #expect(StickerVivantPressure.curve([120], low: 80, high: 120).isEmpty)
    }

    @Test("sans saisie, le tensiomètre n'invente aucune mesure : rien ne part en son nom (#23816)")
    func pressureNeverSendsASample() {
        #expect(StickerVivant.tension.shown(over: [:])[.tension] == nil)
        #expect(StickerVivant.tension.shown(over: [.tension: "130/85"])[.tension] == "130/85")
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
