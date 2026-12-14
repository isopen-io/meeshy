import Foundation
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("La bande des Instants va chercher la donnée exacte (#23188)")
@MainActor
struct StickerInstantBandTests {

    private static let paris = SharedPlace(latitude: 48.8566, longitude: 2.3522, name: "Paris")
    private static let lyon = SharedPlace(latitude: 45.7640, longitude: 4.8357, name: "Lyon")

    private static func moment(_ zone: String, month: Int = 12) throws -> (Date, Calendar) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: zone))
        let date = try #require(calendar.date(from: DateComponents(year: 2026, month: month, day: 9, hour: 14, minute: 5)))
        return (date, calendar)
    }

    // MARK: - Ce que l'icône va chercher

    @Test("l'appareil relit l'heure, le moment, la date, la saison, la batterie et son modèle ; le message revient à la saisie")
    func localFetches() {
        for datum in [StickerInstantData.heure, .moment, .date, .saison, .batterie, .appareil] {
            #expect(StickerInstantFetch.of(datum, map: false, weather: false) == .exact)
        }
        #expect(StickerInstantFetch.of(.texte, map: false, weather: false) == .message)
        #expect(StickerInstantFetch.of(.pas, map: true, weather: true) == nil)
        #expect(StickerInstantFetch.of(.duree, map: true, weather: true) == nil)
    }

    @Test("le lieu et la distance ont besoin de la carte, la météo et la température d'une source")
    func hostFetches() {
        #expect(StickerInstantFetch.of(.lieu, map: false, weather: true) == nil)
        #expect(StickerInstantFetch.of(.lieu, map: true, weather: false) == .place)
        #expect(StickerInstantFetch.of(.distance, map: true, weather: false) == .destination)
        #expect(StickerInstantFetch.of(.meteo, map: true, weather: false) == nil)
        #expect(StickerInstantFetch.of(.temperature, map: false, weather: true) == .weather)
        let fetchable = StickerInstantFetch.fetchable(map: true, weather: false)
        #expect(fetchable.isSuperset(of: [.heure, .lieu, .distance, .texte, .batterie]))
        #expect(fetchable.isDisjoint(with: [.meteo, .temperature, .pas, .reference]))
    }

    // MARK: - La batterie

    @Test("la batterie dit son niveau, et l'éclair quand l'appareil est sur le secteur")
    func batteryText() {
        #expect(StickerBatteryReading(level: 0.42, charging: false).text == "42 %")
        #expect(StickerBatteryReading(level: 0.42, charging: true).text == "42 % ⚡")
        #expect(StickerBatteryReading(level: 1.2, charging: false).text == "100 %")
        #expect(StickerBatteryReading(level: -1, charging: true).text == nil)
    }

    // MARK: - Ce que l'appareil sait

    @Test("le champ Message montre la zone de saisie, et le lieu son nom ou, à défaut, son adresse")
    func deviceValues() throws {
        let (date, calendar) = try Self.moment("Europe/Paris")
        let band = StickerInstantBand(battery: StickerBatteryReading(level: 0.8, charging: true))
        let unnamed = SharedPlace(latitude: 48.85, longitude: 2.35, address: "12 rue des Lilas")
        let device = band.device(at: date, calendar: calendar, locale: Locale(identifier: "fr_FR"),
                                 place: unnamed, draft: "On se voit ce soir", model: "iPhone")
        #expect(device.filled[.heure] == "14:05")
        #expect(device.filled[.texte] == "On se voit ce soir")
        #expect(device.filled[.lieu] == "12 rue des Lilas")
        #expect(device.filled[.batterie] == "80 % ⚡")
        #expect(device.filled[.saison] == StickerInstantPrefill.seasonName(.winter))
    }

    @Test("décembre est l'été à Sydney")
    func southernSeason() throws {
        let (date, calendar) = try Self.moment("Australia/Sydney")
        let device = StickerInstantBand().device(at: date, calendar: calendar, locale: Locale(identifier: "fr_FR"),
                                                 place: nil, draft: "", model: nil)
        #expect(device.filled[.saison] == StickerInstantPrefill.seasonName(.summer))
        let buenosAires = try #require(TimeZone(identifier: "America/Argentina/Buenos_Aires"))
        let paris = try #require(TimeZone(identifier: "Europe/Paris"))
        #expect(StickerInstantPrefill.season(month: 7, timeZone: buenosAires) == .winter)
        #expect(StickerInstantPrefill.season(month: 7, timeZone: paris) == .summer)
    }

    @Test("un message vide laisse paraître la zone de saisie ; un message tapé l'emporte")
    func messageFollowsTheDraft() {
        let device = StickerInstantValues([.texte: "On se voit ce soir"])
        let band = StickerInstantBand()
        #expect(band.typedValues(message: "").shown(.texte, over: device) == "On se voit ce soir")
        #expect(band.typedValues(message: "").over(device).filled[.texte] == "On se voit ce soir")
        #expect(band.typedValues(message: "Bravo").over(device).filled[.texte] == "Bravo")
    }

    // MARK: - Les gestes

    @Test("toucher l'icône rend la valeur exacte ; une donnée inconnue rend la place à l'ouverture")
    func refreshing() {
        let band = StickerInstantBand(typed: StickerInstantValues([.heure: "09:00", .batterie: "12 %"]))
        let exact = StickerInstantValues([.heure: "14:05"])
        #expect(band.refreshing(.heure, from: exact).typed.filled[.heure] == "14:05")
        #expect(band.refreshing(.batterie, from: exact).typed.filled[.batterie] == nil)
    }

    @Test("la destination posée sur la carte donne la distance depuis le lieu, dans les unités de l'auteur")
    func measuring() throws {
        let band = StickerInstantBand(measuresDistance: true)
        let measured = band.measuring(to: Self.lyon, from: Self.paris, locale: Locale(identifier: "fr_FR"))
        let text = try #require(measured.typed.filled[.distance])
        let kilometres = try #require(Int(text.filter(\.isNumber)))
        #expect(text.contains("km"))
        #expect((380...400).contains(kilometres), "Paris–Lyon à vol d'oiseau : environ 392 km, lu « \(text) »")
        #expect(measured.measuresDistance == false)
        let miles = band.measuring(to: Self.lyon, from: Self.paris, locale: Locale(identifier: "en_US"))
        #expect(miles.typed.filled[.distance]?.contains("mi") == true)
    }

    @Test("sans point de départ connu, aucune distance ne s'invente")
    func measuringWithoutOrigin() {
        let measured = StickerInstantBand(measuresDistance: true).measuring(to: Self.lyon, from: nil)
        #expect(measured.typed.filled[.distance] == nil)
        #expect(measured.measuresDistance == false)
    }

    @Test("la source météo remplit la température dans l'unité de l'auteur et le temps en mots")
    func weathered() {
        let reading = StickerWeatherReading(celsius: 21.4, weather: .pluie)
        let metric = StickerInstantBand().weathered(reading, locale: Locale(identifier: "fr_FR"))
        #expect(metric.typed.filled[.temperature]?.contains("21") == true)
        #expect(metric.typed.filled[.temperature]?.contains("C") == true)
        #expect(metric.typed.filled[.meteo] == StickerInstantBand.weatherName(.pluie))
        let imperial = StickerInstantBand().weathered(reading, locale: Locale(identifier: "en_US"))
        #expect(imperial.typed.filled[.temperature]?.contains("71") == true)
        #expect(imperial.typed.filled[.temperature]?.contains("F") == true)
    }

    // MARK: - Ce que les gabarits écrivent

    @Test("l'heure saisie s'écrit dans le gabarit et déplace les aiguilles du cadran")
    func templateTime() {
        let base = [StickerSlotFiller.timeSlot: "14:05", StickerSlotFiller.hourSlot: "14",
                    StickerSlotFiller.minuteSlot: "05", StickerSlotFiller.dateSlot: "9 décembre 2026"]
        let typed = StickerInstantValues([.heure: "15:30", .date: "Samedi"])
        let slots = StickerInstantTemplateSlots.applying(typed, to: base)
        #expect(slots[StickerSlotFiller.timeSlot] == "15:30")
        #expect(slots[StickerSlotFiller.hourSlot] == "15")
        #expect(slots[StickerSlotFiller.minuteSlot] == "30")
        #expect(slots[StickerSlotFiller.dateSlot] == "Samedi")
    }

    @Test("une heure qu'on ne lit pas sans deviner s'écrit, mais ne bouge pas les aiguilles")
    func templateUnreadableTime() {
        let base = [StickerSlotFiller.timeSlot: "14:05", StickerSlotFiller.hourSlot: "14", StickerSlotFiller.minuteSlot: "05"]
        let slots = StickerInstantTemplateSlots.applying(StickerInstantValues([.heure: "l'heure du thé"]), to: base)
        #expect(slots[StickerSlotFiller.timeSlot] == "l'heure du thé")
        #expect(slots[StickerSlotFiller.hourSlot] == "14")
    }

    @Test("un gabarit sans heure ni date ne reçoit rien de la bande")
    func templateWithoutTime() {
        let base = [StickerSlotFiller.textSlot: "Coucou"]
        let typed = StickerInstantValues([.heure: "15:30", .date: "Samedi"])
        #expect(StickerInstantTemplateSlots.applying(typed, to: base) == base)
    }

    @Test("les heures écrites à la main se lisent en 24 heures")
    func clocks() {
        #expect(StickerInstantTemplateSlots.clock("9 h 05")?.hour == 9)
        #expect(StickerInstantTemplateSlots.clock("9 h 05")?.minute == 5)
        #expect(StickerInstantTemplateSlots.clock("3:05 PM")?.hour == 15)
        #expect(StickerInstantTemplateSlots.clock("12:10 am")?.hour == 0)
        #expect(StickerInstantTemplateSlots.clock("samedi 12:30")?.hour == 12)
        #expect(StickerInstantTemplateSlots.clock("25:00") == nil)
        #expect(StickerInstantTemplateSlots.clock("midi") == nil)
    }
}
