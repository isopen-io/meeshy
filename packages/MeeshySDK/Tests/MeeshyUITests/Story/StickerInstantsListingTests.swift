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

    @Test("un Instant de Mee porte au plus trois données (#23432)")
    func meeInstantsStayUnderTheCap() {
        #expect(MeeInstantCatalog.all.allSatisfy { $0.slots.count <= StickerInstantOffer.maxData })
    }

    @Test("les Instants de Mee, les dessins d'Instants et les familles vivantes se rangent par donnée ; un dessin du catalogue non")
    func everyInstantIsOffered() {
        let catalogue = [Self.entry("a", datum: "batterie"), Self.entry("b", datum: "distance"), Self.entry("c", datum: nil)]
            .map(StickerShelfItem.catalogue)
        let vivants = StickerVivant.allCases.map(StickerShelfItem.vivant)
        let offers = StickerInstantTabs.offers(Self.meeInstants + vivants + catalogue,
                                               families: [.text, .time, .place, .weather, .love])
        #expect(offers.count == Self.meeInstants.count + StickerVivant.allCases.count + 4)
        #expect(StickerInstantTabs.offered(offers) == StickerInstantTab.allCases)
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
        let pile = [StickerShelfItem.vivant(.pile)]
        #expect(StickerInstantsListing(items: pile, families: [.text], chosen: .niveau).tab == .niveau)
        #expect(StickerInstantsListing(items: pile, families: [.text], chosen: .lieu).tab == .niveau)
        #expect(StickerInstantsListing(items: pile, families: [.text], chosen: .niveau).fields == [.batterie, .appareil, .texte])
        #expect(StickerInstantsListing(items: [.vivant(.horloge)], families: [], chosen: .heure).fields == [.heure, .lieu, .texte])
        #expect(StickerInstantsListing(items: [], families: [], chosen: .lieu).tab == nil)
    }
}
