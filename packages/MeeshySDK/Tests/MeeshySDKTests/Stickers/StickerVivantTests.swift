import Foundation
import Testing
@testable import MeeshySDK

@Suite("Les dessins d'Instants, et le direct choisi par l'expéditeur — miroir de sticker-vivant (#23432)")
struct StickerVivantTests {

    @Test("un sticker Instant porte au plus trois données, toutes distinctes")
    func atMostThreeData() {
        #expect(StickerInstantOffer.maxData == 3)
        for vivant in StickerVivant.allCases {
            #expect(vivant.data.count <= StickerInstantOffer.maxData)
            #expect(Set(vivant.data).count == vivant.data.count)
        }
    }

    @Test("chaque onglet des Instants sert au moins un sticker vivant")
    func everyTabServed() {
        let offered = StickerInstantTabs.offered(StickerVivant.allCases.map(\.instantOffer))
        #expect(offered == StickerInstantTab.allCases)
    }

    @Test("un Instant ne demande jamais plus de trois champs à la bande")
    func offerIsCapped() {
        let offer = StickerInstantOffer(tab: .texte, fields: [.heure, .date, .lieu, .texte])
        #expect(offer.fields.count == StickerInstantOffer.maxData)
    }

    @Test("un dessin PEUT vivre s'il porte une donnée de l'horloge — l'heure, la date, la saison ou le moment (#23810, #23811)")
    func livableCarryTheClock() {
        #expect(StickerVivant.allCases.filter { $0.livable != nil }
                == [.horloge, .flip, .reveil, .neon, .ciel, .calendrier, .billet, .epingle, .polaroid, .pile, .route,
                    .bulle])
        #expect(StickerVivant.meteo.livable == nil)
        #expect(StickerVivant.horloge.instantOffer == StickerInstantOffer(tab: .heure, fields: [.heure, .lieu, .texte]))
    }

    @Test("le tensiomètre écrit la suite des mesures saisies, dans l'onglet des niveaux, et part toujours figé (#23816)")
    func pressureIsTypedAndStill() {
        #expect(StickerVivant.tension.instantOffer == StickerInstantOffer(tab: .niveau, fields: [.tension, .texte]))
        #expect(StickerVivant.tension.livable == nil)
        #expect(StickerVivant.tension.emoji == "🩺")
        #expect(StickerVivant.tension.slots(shown: [.tension: " 120/80 118/79 ", .texte: "Ce matin"], live: true,
                                            timeZoneID: "Europe/Paris")
                == ["tension": "120/80 118/79", "texte": "Ce matin"])
        #expect(StickerInstantData.tension.field == .tension)
        #expect(StickerInstantData.tension.instantTab == .niveau)
        #expect(StickerInstantData.tension.plateCompanion == .date)
        #expect(!StickerInstantData.tension.isPrefilledByDevice)
    }

    @Test("le ciel montre le moment de la journée, l'heure et le lieu, et vit par l'heure (#23811)")
    func skyCarriesTheMomentOfDay() {
        #expect(StickerVivant.ciel.instantOffer == StickerInstantOffer(tab: .heure, fields: [.moment, .heure, .lieu]))
        #expect(StickerVivant.ciel.livable == .heure)
        #expect(StickerVivant.ciel.emoji == "🌅")
        #expect(StickerVivant.ciel.slots(shown: [.moment: "Soir", .heure: "19:30", .lieu: "Dakar"], live: true,
                                         timeZoneID: "Africa/Dakar")
                == ["moment": "Soir", "heure": "19:30", "lieu": "Dakar",
                    StickerLive.slot: "heure", StickerLive.timeZoneSlot: "Africa/Dakar"])
        #expect(StickerInstantData.moment.field == .moment)
        #expect(StickerInstantData.moment.instantTab == .heure)
        #expect(StickerInstantData.moment.plateCompanion == .heure)
        #expect(StickerInstantData.moment.isPrefilledByDevice)
        #expect(!StickerInstantData.moment.isLive)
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

    @Test("FIGÉ, un dessin envoie ses données montrées, l'heure comprise, sans marqueur ni fuseau")
    func stillSendsItsData() {
        let slots = StickerVivant.horloge.slots(shown: [.heure: "18:42", .lieu: " Tokyo ", .texte: "", .meteo: "Pluie"],
                                                timeZoneID: "Asia/Tokyo")
        #expect(slots == ["heure": "18:42", "lieu": "Tokyo"])
        #expect(StickerVivant.epingle.slots(shown: [.lieu: " Lyon ", .date: "", .texte: "On y est", .batterie: "80 %"])
                == ["lieu": "Lyon", "texte": "On y est"])
    }

    @Test("EN DIRECT, c'est l'expéditeur qui le décide : le marqueur et le fuseau s'ajoutent, l'heure saisie part en repli")
    func liveSendsTheMarker() {
        #expect(StickerVivant.calendrier.slots(shown: [.date: "11 déc.", .heure: "18:42"], live: true, timeZoneID: "Asia/Tokyo")
                == ["date": "11 déc.", "heure": "18:42", StickerLive.slot: "heure", StickerLive.timeZoneSlot: "Asia/Tokyo"])
        #expect(StickerVivant.horloge.slots(shown: [.texte: "Tard"], live: true, timeZoneID: "  ")
                == ["texte": "Tard", StickerLive.slot: "heure"])
        #expect(StickerVivant.meteo.slots(shown: [.meteo: "Pluie"], live: true, timeZoneID: "Asia/Tokyo") == ["meteo": "Pluie"])
    }

    @Test("le marqueur est élu par la priorité du direct, pas par l'ordre du dessin : un lecteur d'avant fait vivre l'heure")
    func markerFollowsPriority() {
        #expect(StickerVivant.calendrier.data.first == .date)
        #expect(StickerVivant.calendrier.livable == .heure)
        #expect(StickerVivant.epingle.livable == .date)
        #expect(StickerVivant.epingle.slots(shown: [.lieu: "Lyon", .date: "13 déc."], live: true, timeZoneID: "Asia/Tokyo")
                == ["lieu": "Lyon", "date": "13 déc.", StickerLive.slot: "date", StickerLive.timeZoneSlot: "Asia/Tokyo"])
    }

    @Test("le lecteur réécrit toutes les données de l'horloge que l'Instant porte, dans l'ordre de l'Instant")
    func readerRefreshesEveryClockDatum() {
        #expect(StickerLive.refreshed(in: [.date, .heure, .texte]) == [.date, .heure])
        #expect(StickerLive.refreshed(in: [.saison, .date, .lieu]) == [.saison, .date])
        #expect(StickerLive.refreshed(in: [.moment, .heure, .lieu]) == [.moment, .heure])
        #expect(StickerLive.refreshed(in: [.meteo, .temperature, .lieu]).isEmpty)
    }

    @Test("la pile et la route vivent par ce que l'expéditeur partage en direct ; le lieu écrit ne suit jamais")
    func followedDataLive() {
        #expect(StickerLive.data == StickerLive.clock + [.distance, .batterie])
        #expect(StickerVivant.pile.livable == .batterie)
        #expect(StickerVivant.route.livable == .distance)
        #expect(StickerVivant.epingle.livable == .date)
        #expect(StickerVivant.route.slots(shown: [.distance: "12 km", .lieu: "Lyon"], live: true,
                                          timeZoneID: "Europe/Paris")
                == ["distance": "12 km", "lieu": "Lyon", StickerLive.slot: "distance"])
        #expect(StickerLive.of(["vivant": "batterie"]) == StickerLive(datum: .batterie))
        #expect(StickerLive.followed == [.distance, .batterie])
        #expect(StickerLive.following(in: [.distance, .lieu, .texte]) == [.distance])
        #expect(StickerLive.following(in: [.lieu, .date, .texte]).isEmpty)
        #expect(StickerLive.refreshed(in: [.lieu, .date, .batterie]) == [.date])
    }

    @Test("le lecteur lit le direct dans les emplacements reçus, quelle que soit la famille")
    func readerReadsLive() {
        #expect(StickerLive.clock == [.heure, .date, .saison, .moment])
        #expect(StickerLive.of(["vivant": "moment"]) == StickerLive(datum: .moment))
        #expect(StickerLive.of(["vivant": "saison", "fuseau": "Australia/Sydney"])
                == StickerLive(datum: .saison, timeZoneID: "Australia/Sydney"))
        #expect(StickerLive.slots(.date, timeZoneID: " Asia/Tokyo ")
                == [StickerLive.slot: "date", StickerLive.timeZoneSlot: "Asia/Tokyo"])
        #expect(StickerLive.of(["time": "18:42", "vivant": "heure", "fuseau": "Asia/Tokyo"])
                == StickerLive(datum: .heure, timeZoneID: "Asia/Tokyo"))
        #expect(StickerLive.of(["vivant": "heure"]) == StickerLive(datum: .heure))
        #expect(StickerLive.of(["heure": "18:42", "fuseau": "Asia/Tokyo"]) == nil)
        #expect(StickerLive.of(["vivant": "meteo"]) == nil)
        #expect(StickerLive.slots(.lieu, timeZoneID: "Europe/Paris").isEmpty)
    }

    @Test("un cadran figé lit l'heure que l'expéditeur a écrite, dans tous les cycles")
    func stillDialParsesTheTypedHour() {
        #expect(StickerVivantClock.reading(parsing: "18:42") == .init(hour: 18, minute: 42, second: 0))
        #expect(StickerVivantClock.reading(parsing: "18h42") == .init(hour: 18, minute: 42, second: 0))
        #expect(StickerVivantClock.reading(parsing: "6:42 PM") == .init(hour: 18, minute: 42, second: 0))
        #expect(StickerVivantClock.reading(parsing: "12:05 AM") == .init(hour: 0, minute: 5, second: 0))
        #expect(StickerVivantClock.reading(parsing: "٦:٤٢ م", am: "ص", pm: "م") == .init(hour: 18, minute: 42, second: 0))
        #expect(StickerVivantClock.reading(parsing: "Ce soir") == nil)
        #expect(StickerVivantClock.reading(parsing: "25:00") == nil)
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
