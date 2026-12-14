import Foundation
import Testing
import UIKit
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("La vue Stickers à plat — puces, catégories, recherche et champs d'Instant (#23116)")
@MainActor
struct StickerFlatShelfTests {

    private static func mee(_ id: String, _ character: MeeSticker.Character, title: String? = nil) -> MeeSticker {
        MeeSticker(id: id, tab: character, intent: .bonjour, title: title ?? id, emoji: "👋", animated: false)
    }

    private static func entry(_ id: String, mood: String, title: String? = nil, pack: String = "meeshy-animes",
                              instantData: String? = nil) -> StickerCatalogueEntry {
        StickerCatalogueEntry(id: id, pack: pack, title: title ?? id, mood: mood, category: "c",
                              instantData: instantData, render: .svg)
    }

    // MARK: - Les puces

    @Test("les puces suivent l'ordre Suggérés · Favoris · Récents · Normal · Instant · Duo · GIF")
    func chipOrder() {
        let chips = StickerFlatChip.offered(suggested: true, favorites: true, recents: true,
                                            kinds: [.duo, .normal, .instant], gif: true)
        #expect(chips == [.suggested, .favorites, .recents, .normal, .instant, .duo, .gif])
    }

    @Test("la puce Vivant se range juste après Instant, et n'existe que si un sticker vivant est servi (#23432)")
    func vivantChipBesideInstant() {
        let served = StickerFlatChip.offered(suggested: false, favorites: false, recents: false,
                                             kinds: [.normal, .instant, .duo], vivant: true, gif: true)
        #expect(served == [.normal, .instant, .vivant, .duo, .gif])
        let absent = StickerFlatChip.offered(suggested: false, favorites: false, recents: false,
                                             kinds: [.normal, .instant], gif: false)
        #expect(!absent.contains(.vivant))
        #expect(StickerFlatChip.vivant.kind == nil)
        #expect(StickerFlatChip.families(of: .vivant, offered: StickerFlatChip.livingFamilies).isEmpty)
    }

    @Test("une puce sans contenu n'apparaît pas — GIF compris tant que rien ne la sert")
    func emptyChipsAreAbsent() {
        let chips = StickerFlatChip.offered(suggested: false, favorites: false, recents: true,
                                            kinds: [.normal], gif: false)
        #expect(chips == [.recents, .normal])
    }

    @Test("la vue s'ouvre sur Suggérés quand le texte appelle un sticker, sur Duo quand une moitié attend")
    func opening() {
        let all: [StickerFlatChip] = [.suggested, .favorites, .recents, .normal, .instant, .duo]
        #expect(StickerFlatChip.opening(fromText: true, fromRecent: false, completingDuo: false, among: all) == .suggested)
        #expect(StickerFlatChip.opening(fromText: false, fromRecent: false, completingDuo: true, among: all) == .duo)
        #expect(StickerFlatChip.opening(fromText: false, fromRecent: true, completingDuo: false, among: all) == .recents)
        #expect(StickerFlatChip.opening(fromText: false, fromRecent: false, completingDuo: false, among: all) == .recents)
        #expect(StickerFlatChip.opening(fromText: true, fromRecent: false, completingDuo: false,
                                        among: [.normal, .instant]) == .normal)
    }

    @Test("sans texte qui appelle, Suggérés que le moment remplit passe avant Normal, jamais avant Récents (#23125)")
    func openingOnTheMoment() {
        #expect(StickerFlatChip.opening(fromText: false, fromRecent: false, completingDuo: false,
                                        among: [.suggested, .normal, .instant]) == .suggested)
        #expect(StickerFlatChip.opening(fromText: false, fromRecent: false, completingDuo: false,
                                        among: [.suggested, .recents, .normal]) == .recents)
        #expect(StickerFlatChip.opening(fromText: false, fromRecent: false, completingDuo: true,
                                        among: [.suggested, .normal, .duo]) == .duo)
    }

    @Test("une puce choisie qui n'est plus servie retombe sur l'ouverture")
    func resolved() {
        #expect(StickerFlatChip.resolved(.favorites, opening: .normal, among: [.normal, .duo]) == .normal)
        #expect(StickerFlatChip.resolved(.duo, opening: .normal, among: [.normal, .duo]) == .duo)
        #expect(StickerFlatChip.resolved(nil, opening: .normal, among: [.normal, .duo]) == .normal)
    }

    @Test("une puce choisie qui QUITTE l'offre est oubliée : la rendre ne ramène pas la vue dessus (#23326)")
    func keptForgetsAChipThatLeaves() {
        #expect(StickerFlatChip.kept(.favorites, before: [.favorites, .recents], after: [.recents]) == nil)
        #expect(StickerFlatChip.kept(.recents, before: [.favorites, .recents], after: [.recents]) == .recents)
        #expect(StickerFlatChip.kept(nil, before: [.favorites], after: []) == nil)
    }

    @Test("une puce choisie pas encore servie reste retenue : Suggérés attend le catalogue (#23097)")
    func keptHoldsAChipNotYetServed() {
        #expect(StickerFlatChip.kept(.suggested, before: [.recents], after: [.recents]) == .suggested)
        #expect(StickerFlatChip.kept(.suggested, before: [.recents], after: [.suggested, .recents]) == .suggested)
    }

    @Test("chaque puce de type montre les éléments de son type")
    func chipKinds() {
        #expect(StickerFlatChip.normal.kind == .normal)
        #expect(StickerFlatChip.instant.kind == .instant)
        #expect(StickerFlatChip.duo.kind == .duo)
        #expect(StickerFlatChip.recents.kind == nil)
    }

    // MARK: - Les constructions : aucune famille ne se perd, plus aucun smiley

    @Test("Normal porte Mes stickers et les décorations figées, Instant les familles vivantes, aucun emoji")
    func familiesOfChips() {
        let offered = StickerPaletteTab.offered(hasLibrary: true, hasNearbyPlaces: true)
        let normal = StickerFlatChip.families(of: .normal, offered: offered)
        let instant = StickerFlatChip.families(of: .instant, offered: offered)
        #expect(normal.first == .library)
        #expect(instant == [.text, .place, .time, .weather])
        #expect(!(normal + instant).contains(.emoji))
        #expect(Set(normal).isDisjoint(with: Set(instant)))
    }

    @Test("toute famille servie, l'emoji mis à part, appartient à une puce")
    func noFamilyUnreachable() {
        for hasLibrary in [true, false] {
            for hasPlaces in [true, false] {
                let offered = StickerPaletteTab.offered(hasLibrary: hasLibrary, hasNearbyPlaces: hasPlaces)
                #expect(StickerFlatChip.unreachable(among: offered) == [])
            }
        }
    }

    // MARK: - Les catégories

    @Test("plusieurs humeurs donnent des intertitres, dans l'ordre du catalogue")
    func sectionsByMood() {
        let joy = Self.entry("cat.a", mood: "joie")
        let love = Self.entry("cat.b", mood: "amour")
        let joy2 = Self.entry("cat.c", mood: "joie")
        let moods = StickerShelfMoods(catalogue: [joy, love, joy2], order: ["amour", "joie"])
        let sections = StickerFlatListing.sections([.catalogue(joy), .catalogue(love), .catalogue(joy2)],
                                                   moods: moods, category: nil)
        #expect(sections.map(\.mood) == ["amour", "joie"])
        #expect(sections.last?.items.map(\.id) == ["cat:cat.a", "cat:cat.c"])
    }

    @Test("une seule humeur, ou aucune, ne donne aucun intertitre ; ce qui n'en a pas ferme la liste")
    func sectionsWithoutTitles() {
        let joy = Self.entry("cat.a", mood: "joie")
        let love = Self.entry("cat.b", mood: "amour")
        let moods = StickerShelfMoods(catalogue: [joy, love], order: ["amour", "joie"])
        let single = StickerFlatListing.sections([.catalogue(joy)], moods: moods, category: nil)
        #expect(single.map(\.mood) == [nil])
        let mixed = StickerFlatListing.sections([.mee(Self.mee("mee-x", .mee)), .catalogue(joy), .catalogue(love)],
                                                moods: moods, category: nil)
        #expect(mixed.map(\.mood) == ["amour", "joie", nil])
        #expect(StickerFlatListing.sections([], moods: moods, category: nil).isEmpty)
    }

    @Test("le filtre de catégorie restreint à une humeur")
    func categoryFilter() {
        let joy = Self.entry("cat.a", mood: "joie")
        let love = Self.entry("cat.b", mood: "amour")
        let moods = StickerShelfMoods(catalogue: [joy, love], order: ["amour", "joie"])
        let sections = StickerFlatListing.sections([.catalogue(joy), .catalogue(love), .mee(Self.mee("mee-x", .mee))],
                                                   moods: moods, category: "joie")
        #expect(sections.flatMap(\.items).map(\.id) == ["cat:cat.a"])
    }

    @Test("des rangées pleines de `columns`, la dernière incomplète")
    func rows() {
        let items = (0..<5).map { StickerShelfItem.catalogue(Self.entry("cat.\($0)", mood: "joie")) }
        #expect(StickerFlatListing.rows(items, columns: 4).map(\.count) == [4, 1])
    }

    // MARK: - La recherche unique

    @Test("la recherche trouve un Mee par son titre sans casse ni accent, toute case par le sens du catalogue")
    func search() {
        let mee = StickerShelfItem.mee(Self.mee("mee-fete", .mee, title: "Fête"))
        let other = StickerShelfItem.mee(Self.mee("mee-dodo", .mee, title: "Dodo"))
        let meant = StickerShelfItem.catalogue(Self.entry("cat.coeur", mood: "amour", title: "Cœur"))
        let library = StickerShelfItem.library(StoryStickerLibraryItem(id: "l", thumbnail: UIImage()))
        let found = StickerFlatListing.matching([mee, other, meant, library], query: " fete ", catalogueHits: [])
        #expect(found.map(\.id) == ["mee:mee-fete"])
        let bySense = StickerFlatListing.matching([mee, meant], query: "amoureux", catalogueHits: [meant.id])
        #expect(bySense.map(\.id) == ["cat:cat.coeur"])
        let meeBySense = StickerFlatListing.matching([mee, other, meant], query: "salut", catalogueHits: [other.id])
        #expect(meeBySense.map(\.id) == ["mee:mee-dodo"], "le sens du catalogue trouve aussi un Mee (#22958)")
        #expect(StickerFlatListing.matching([mee, other], query: "  ", catalogueHits: []).count == 2)
    }

    // MARK: - Les champs d'Instant

    @Test("l'appareil préremplit l'heure, le moment, la date, la saison, la batterie, l'appareil et le lieu connu")
    func prefill() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "Europe/Paris"))
        let date = try #require(calendar.date(from: DateComponents(year: 2026, month: 12, day: 9, hour: 14, minute: 5)))
        let values = StickerInstantPrefill.values(
            at: date, calendar: calendar, locale: Locale(identifier: "fr_FR"),
            battery: StickerBatteryReading(level: 0.42, charging: false), device: "iPhone", place: "Lyon"
        )
        #expect(values.filled[.heure] == "14:05")
        #expect(values.filled[.moment] == StickerInstantPrefill.momentName(.apresMidi))
        #expect(values.filled[.date]?.contains("2026") == true)
        #expect(values.filled[.saison] == StickerInstantPrefill.seasonName(.winter))
        #expect(values.filled[.batterie] == "42 %")
        #expect(values.filled[.appareil] == "iPhone")
        #expect(values.filled[.lieu] == "Lyon")
        #expect(values.filled[.texte] == nil)
    }

    @Test("une batterie inconnue ou un lieu absent ne préremplit rien")
    func prefillUnknown() {
        let values = StickerInstantPrefill.values(at: Date(), calendar: .current, locale: .current,
                                                  battery: StickerBatteryReading(level: -1, charging: false),
                                                  device: nil, place: nil)
        #expect(values.filled[.batterie] == nil)
        #expect(values.filled[.lieu] == nil)
        #expect(values.filled[.appareil] == nil)
    }

    @Test("ce que l'auteur saisit l'emporte sur l'appareil, et une saisie effacée rend la valeur de l'appareil")
    func typedWinsOverPrefill() {
        let device = StickerInstantValues([.heure: "14:05", .lieu: "Lyon"])
        let typed = StickerInstantValues([.lieu: "Paris", .texte: "Coucou"])
        let merged = typed.over(device)
        #expect(merged.filled == [.heure: "14:05", .lieu: "Paris", .texte: "Coucou"])
        #expect(typed.setting(.lieu, to: "  ").over(device).filled[.lieu] == "Lyon")
    }

    @Test("un champ montre la frappe telle que tapée : ses espaces tiennent, et il peut s'effacer")
    func shownKeepsTheTyping() {
        let device = StickerInstantValues([.heure: "14:05", .lieu: "Lyon"])
        let typed = StickerInstantValues([.texte: "bonne ", .heure: ""])
        #expect(typed.shown(.texte, over: device) == "bonne ", "l'espace tapé n'est pas mangé à la frappe")
        #expect(typed.shown(.heure, over: device) == "", "un champ effacé reste vide pendant qu'on le retape")
        #expect(typed.shown(.lieu, over: device) == "Lyon", "un champ jamais touché montre l'appareil")
        #expect(typed.over(device).filled[.heure] == "14:05", "la vignette garde la valeur de l'appareil")
    }

    @Test("la saison suit le mois dans l'hémisphère nord")
    func seasons() {
        #expect(StickerInstantPrefill.season(month: 1) == .winter)
        #expect(StickerInstantPrefill.season(month: 4) == .spring)
        #expect(StickerInstantPrefill.season(month: 7) == .summer)
        #expect(StickerInstantPrefill.season(month: 10) == .autumn)
        #expect(StickerInstantPrefill.season(month: 12) == .winter)
    }
}
