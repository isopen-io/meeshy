import Foundation
import Testing
import UIKit
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("La vue Stickers à plat — chaque élément a un type et, s'il en a, une humeur")
struct StickerShelfItemTests {

    private static func mee(_ id: String, _ character: MeeSticker.Character) -> MeeSticker {
        MeeSticker(id: id, tab: character, intent: .bonjour, title: id, emoji: "👋", animated: false)
    }

    private static func entry(_ id: String, pack: String, mood: String, instantData: String? = nil,
                              render: StickerCatalogueEntry.Render = .svg) -> StickerCatalogueEntry {
        StickerCatalogueEntry(id: id, pack: pack, title: id, mood: mood, category: "c", instantData: instantData, render: render)
    }

    private static let packItem = StickerPackItem(key: "k", title: "K", emoji: "", kind: .still,
                                                  mimeType: "image/png", fileUrl: "", width: 1, height: 1)

    @Test("Mee, Meo et Mee & Meo sont des stickers normaux, un Instant de Mee instant")
    func meeKinds() throws {
        let instant = try #require(MeeInstantCatalog.sections.first?.instants.first)
        #expect(StickerShelfItem.mee(Self.mee("mee-coucou", .mee)).kind == .normal)
        #expect(StickerShelfItem.mee(Self.mee("meo-coucou", .meo)).kind == .normal)
        #expect(StickerShelfItem.mee(Self.mee("duo-calin", .duo)).kind == .normal)
        #expect(StickerShelfItem.meeInstant(instant).kind == .instant)
    }

    @Test("le catalogue suit sa règle, un pack tiers et Mes stickers sont normaux")
    func otherKinds() {
        #expect(StickerShelfItem.catalogue(Self.entry("animes.a", pack: "meeshy-animes", mood: "joie")).kind == .normal)
        #expect(StickerShelfItem.catalogue(Self.entry("instants.h", pack: "meeshy-instants", mood: "quotidien", instantData: "heure")).kind == .normal,
                "un dessin du catalogue garde sa donnée figée : il devient Instant par l'index des Instants (#23432)")
        #expect(StickerShelfItem.catalogue(Self.entry("mee.h", pack: "meeshy-mee", mood: "quotidien", instantData: "heure", render: .mee)).kind == .instant,
                "un Mee qui écrit une donnée vivante est un Instant (#23432)")
        #expect(StickerShelfItem.pack(slug: "tiers", item: Self.packItem).kind == .normal)
        #expect(StickerShelfItem.library(StoryStickerLibraryItem(id: "l", thumbnail: UIImage())).kind == .normal)
    }

    @Test("une donnée est vivante exactement quand elle remplit un emplacement de Mee")
    func liveDataAreTheMeeSlots() {
        for datum in StickerInstantData.allCases {
            #expect(datum.isLive == (datum.meeSlot != nil), "\(datum.rawValue)")
        }
    }

    @Test("chaque élément a un identifiant distinct, même quand deux sources partagent un nom")
    func distinctIdentifiers() throws {
        let instant = try #require(MeeInstantCatalog.sections.first?.instants.first)
        let items: [StickerShelfItem] = [
            .mee(Self.mee("x", .mee)), .meeInstant(instant), .catalogue(Self.entry("x", pack: "meeshy-animes", mood: "joie")),
            .pack(slug: "tiers", item: Self.packItem), .pack(slug: "autre", item: Self.packItem),
            .library(StoryStickerLibraryItem(id: "x", thumbnail: UIImage())),
        ]
        #expect(Set(items.map(\.id)).count == items.count)
    }

    @Test("un Mee prend l'humeur de son entrée du catalogue ; un pack tiers n'en a pas")
    func moodsComeFromTheCatalogue() {
        let moods = StickerShelfMoods(catalogue: [
            Self.entry("mee.mee-coucou", pack: "mee", mood: "salut", render: .mee),
            Self.entry("animes.a", pack: "meeshy-animes", mood: "joie"),
        ], order: ["joie", "salut"])

        #expect(moods.mood(of: .mee(Self.mee("mee-coucou", .mee))) == "salut")
        #expect(moods.mood(of: .mee(Self.mee("inconnu", .mee))) == nil)
        #expect(moods.mood(of: .catalogue(Self.entry("animes.b", pack: "meeshy-animes", mood: "rire"))) == "rire")
        #expect(moods.mood(of: .pack(slug: "tiers", item: Self.packItem)) == nil)
    }

    @Test("un Instant de Mee prend l'humeur de son entrée du catalogue, comme un Mee")
    func meeInstantMoodComesFromTheCatalogue() throws {
        let instant = try #require(MeeInstantCatalog.sections.first?.instants.first)
        let name = String(instant.templateId.dropFirst(MeeStickerCatalog.templatePrefix.count))
        let moods = StickerShelfMoods(catalogue: [
            Self.entry("meo.\(name)", pack: "meo", mood: "cool", instantData: "meteo", render: .mee),
        ], order: ["cool"])

        #expect(moods.mood(of: .meeInstant(instant)) == "cool")
        #expect(moods.categories(of: [.meeInstant(instant)]) == ["cool"])
    }

    @Test("les catégories d'un ensemble suivent l'ordre du catalogue, sans doublon, l'inconnue à la fin")
    func categoriesInCatalogueOrder() {
        let moods = StickerShelfMoods(catalogue: [], order: ["joie", "rire", "amour"])
        let items: [StickerShelfItem] = [
            .catalogue(Self.entry("a", pack: "meeshy-animes", mood: "amour")),
            .catalogue(Self.entry("b", pack: "meeshy-animes", mood: "nouvelle")),
            .catalogue(Self.entry("c", pack: "meeshy-animes", mood: "joie")),
            .catalogue(Self.entry("d", pack: "meeshy-animes", mood: "amour")),
            .pack(slug: "tiers", item: Self.packItem),
        ]
        #expect(moods.categories(of: items) == ["joie", "amour", "nouvelle"])
    }

    @Test("une puce de type garde les seuls éléments de ce type, dans leur ordre")
    func filterByKind() throws {
        let instant = try #require(MeeInstantCatalog.sections.first?.instants.first)
        let items: [StickerShelfItem] = [.mee(Self.mee("a", .mee)), .meeInstant(instant), .mee(Self.mee("b", .duo)), .mee(Self.mee("c", .meo))]
        #expect(StickerShelfItem.only(.normal, in: items).map(\.id) == [items[0].id, items[2].id, items[3].id])
        #expect(StickerShelfItem.only(.instant, in: items).map(\.id) == [items[1].id])
        #expect(StickerShelfItem.only(.duo, in: items).isEmpty)
    }

    @Test("un dessin d'Instant se range sous Instant, figé ; sous Vivant, la version EN DIRECT de chaque Instant qui porte l'heure (#23432)")
    func liveInstantsHaveTheirOwnChip() throws {
        let moment = try #require(MeeInstantCatalog.all.first { $0.slots.contains(.time) })
        let message = try #require(MeeInstantCatalog.all.first { !$0.slots.contains(.time) })
        let base: [StickerShelfItem] = [.meeInstant(moment), .meeInstant(message), .vivant(.horloge), .vivant(.meteo),
                                        .mee(Self.mee("a", .mee))]
        let items = base + base.compactMap(\.offeredLive)
        #expect(StickerShelfItem.vivant(.horloge).chip == .instant)
        #expect(StickerShelfItem.live(.vivant(.horloge)).kind == .instant)
        #expect(StickerShelfItem.shown(by: .instant, in: items).map(\.id) == [base[0].id, base[1].id, base[2].id, base[3].id])
        #expect(StickerShelfItem.shown(by: .vivant, in: items).map(\.id) == ["live:\(base[0].id)", "live:\(base[2].id)"])
        #expect(StickerShelfItem.shown(by: .normal, in: items).map(\.id) == [base[4].id])
        #expect(StickerShelfItem.live(.meeInstant(moment)).instantOffer == moment.instantOffer)
    }

    @Test("l'étagère des Instants assemble vivants, Instants de Mee et catalogue, puis la version EN DIRECT de chacun (#23669)")
    func assembledInstants() throws {
        let moment = try #require(MeeInstantCatalog.all.first { $0.slots.contains(.time) })
        let normal = StickerShelfItem.catalogue(Self.entry("animes.a", pack: "meeshy-animes", mood: "joie"))
        let items = StickerShelfItem.assembled(vivants: [.horloge, .meteo], meeInstants: [moment], catalogue: [normal])
        let head: [StickerShelfItem] = [.vivant(.horloge), .vivant(.meteo), .meeInstant(moment)]
        #expect(items.map(\.id) == head.map(\.id) + head.compactMap(\.offeredLive).map(\.id) + [normal.id])
        #expect(StickerShelfItem.shown(by: .vivant, in: items).map(\.id) == ["live:\(head[0].id)", "live:\(head[2].id)"])
    }

    @Test("la pile et la route ont leur version EN DIRECT : elles suivent le partage de l'expéditeur (#23813, #23815)")
    func pileAndRouteGoLive() {
        #expect(StickerShelfItem.vivant(.pile).offeredLive?.id == "live:\(StickerShelfItem.vivant(.pile).id)")
        #expect(StickerShelfItem.vivant(.route).offeredLive?.id == "live:\(StickerShelfItem.vivant(.route).id)")
        #expect(StickerShelfItem.vivant(.meteo).offeredLive == nil)
    }

    @Test("les champs saisis nourrissent les emplacements de Mee : heure, lieu, météo et mots")
    func instantValuesFeedMeeSlots() {
        let values = StickerInstantValues()
            .setting(.heure, to: "10:30").setting(.lieu, to: "Biarritz")
            .setting(.meteo, to: "☀️").setting(.texte, to: "Coucou").setting(.batterie, to: "80 %")
        #expect(values.meeSlots == [.time: "10:30", .place: "Biarritz", .weather: "☀️", .message: "Coucou"])
    }
}
