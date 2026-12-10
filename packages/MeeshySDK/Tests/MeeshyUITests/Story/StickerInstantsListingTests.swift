import Foundation
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("La vue des Instants rangée par donnée sert TOUS les Instants (#23220)")
struct StickerInstantsListingTests {

    private static func entry(_ id: String, datum: String?, render: StickerCatalogueEntry.Render = .svg) -> StickerCatalogueEntry {
        StickerCatalogueEntry(id: id, pack: "meeshy-instants", title: id, mood: "quotidien", category: "c",
                              instantData: datum, render: render)
    }

    private static let meeInstants = MeeInstantCatalog.all.map(StickerShelfItem.meeInstant)

    @Test("chaque emplacement de Mee écrit sa donnée, et chaque famille de Mee a son onglet")
    func meeOffers() {
        #expect(MeeSlot.allCases.map(\.instantDatum) == [.texte, .lieu, .heure, .meteo])
        #expect(MeeSlot.allCases.allSatisfy { $0.instantDatum.meeSlot == $0 })
        #expect(Set(MeeInstantCatalog.all.map(\.instantOffer.tab)) == [.texte, .heure, .lieu, .meteo])
    }

    @Test("les Instants de Mee, du catalogue et les familles vivantes sont tous rangés")
    func everyInstantIsOffered() {
        let catalogue = [Self.entry("a", datum: "batterie"), Self.entry("b", datum: "distance"), Self.entry("c", datum: nil)]
            .map(StickerShelfItem.catalogue)
        let offers = StickerInstantTabs.offers(Self.meeInstants + catalogue, families: [.text, .time, .place, .weather, .love])
        #expect(offers.count == Self.meeInstants.count + 2 + 4)
        #expect(StickerInstantTabs.offered(offers) == StickerInstantTab.allCases.filter { $0 != .date })
    }

    @Test("la page ouvre le premier onglet servi ; ses champs, ses Instants et ses familles sont ceux de l'onglet")
    func pageOfFirstTab() {
        let page = StickerInstantsListing(items: Self.meeInstants, families: [.time, .text], chosen: nil)
        #expect(page.tab == .heure)
        #expect(page.fields.contains(.heure))
        #expect(!page.items.isEmpty)
        #expect(page.items.allSatisfy { $0.instantOffer?.tab == .heure })
        #expect(page.families == [.time])
    }

    @Test("l'onglet choisi reste ouvert ; un onglet sans Instant tombe sur le premier")
    func chosenTab() {
        let catalogue = [StickerShelfItem.catalogue(Self.entry("a", datum: "batterie"))]
        #expect(StickerInstantsListing(items: catalogue, families: [.text], chosen: .niveau).tab == .niveau)
        #expect(StickerInstantsListing(items: catalogue, families: [.text], chosen: .lieu).tab == .niveau)
        #expect(StickerInstantsListing(items: catalogue, families: [.text], chosen: .niveau).fields == [.batterie, .appareil])
        #expect(StickerInstantsListing(items: [], families: [], chosen: .lieu).tab == nil)
    }

    @Test("un dessin du catalogue porte sa plaque avec les valeurs de la bande ; un Mee ou un dessin sans donnée, rien")
    @MainActor
    func catalogueSlots() {
        let values = StickerInstantValues([.batterie: "82 %", .appareil: "iPhone"])
        let slots = StickerInstantPlate.slots(for: Self.entry("a", datum: "batterie"), values: values)
        #expect(slots[StickerInstantPlate.value] == "82 %")
        #expect(slots[StickerInstantPlate.detail] == "iPhone")
        #expect(slots[StickerInstantPlate.top]?.isEmpty == false)
        #expect(StickerInstantPlate.slots(for: Self.entry("b", datum: nil), values: values).isEmpty)
        #expect(StickerInstantPlate.slots(for: Self.entry("c", datum: "heure", render: .mee), values: values).isEmpty)
    }
}
