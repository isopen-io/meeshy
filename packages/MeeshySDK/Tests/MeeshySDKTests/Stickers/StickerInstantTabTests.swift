import Foundation
import Testing
@testable import MeeshySDK

@Suite("La vue des Instants, rangée par donnée — miroir de sticker-instant-tabs (#23220)")
struct StickerInstantTabTests {

    private static func entry(pack: String = "meeshy-instants", datum: String?,
                              render: StickerCatalogueEntry.Render = .svg) -> StickerCatalogueEntry {
        StickerCatalogueEntry(id: "instants.x", pack: pack, title: "X", mood: "joie", category: "c",
                              instantData: datum, render: render)
    }

    @Test("les onglets sont ceux du shared, dans le même ordre")
    func tabsMirrorShared() {
        #expect(StickerInstantTab.allCases.map(\.rawValue) == ["heure", "date", "lieu", "distance", "meteo", "niveau", "texte"])
    }

    @Test("une donnée sans champ à elle s'écrit en mots, dans l'onglet Message")
    func datumWithoutFieldIsText() {
        for datum in [StickerInstantData.evenement, .combinaison, .musique, .sante, .jeu] {
            #expect(datum.field == .texte)
            #expect(datum.instantTab == .texte)
        }
    }

    @Test("les données de même sorte partagent leur onglet")
    func sameSortSameTab() {
        #expect(StickerInstantData.duree.instantTab == .heure)
        #expect(StickerInstantData.saison.instantTab == .date)
        #expect(StickerInstantData.temperature.instantTab == .meteo)
        #expect(StickerInstantData.batterie.instantTab == .niveau)
        #expect(StickerInstantData.reference.instantTab == .texte)
    }

    @Test("les onglets servis se dérivent des Instants, dans l'ordre ; un onglet sans Instant n'existe pas")
    func offeredTabsDeriveFromInstants() {
        let offers = [StickerInstantOffer(writing: .meteo), StickerInstantOffer(writing: .heure)]
        #expect(StickerInstantTabs.offered(offers) == [.heure, .meteo])
        #expect(StickerInstantTabs.offered([]).isEmpty)
    }

    @Test("l'onglet choisi reste s'il est servi, sinon le premier")
    func resolvedTab() {
        #expect(StickerInstantTabs.resolved(.meteo, among: [.heure, .meteo]) == .meteo)
        #expect(StickerInstantTabs.resolved(.lieu, among: [.heure, .meteo]) == .heure)
        #expect(StickerInstantTabs.resolved(nil, among: []) == nil)
    }

    @Test("la bande d'un onglet montre les champs de ses Instants, dans l'ordre de la bande")
    func fieldsOfTab() {
        let offers = [StickerInstantOffer(writing: .meteo), StickerInstantOffer(writing: .heure),
                      StickerInstantOffer(tab: .heure, fields: [.duree])]
        #expect(StickerInstantTabs.fields(of: .heure, among: offers) == [.heure, .date, .duree])
        #expect(StickerInstantTabs.fields(of: .meteo, among: offers) == [.meteo, .temperature])
        #expect(StickerInstantTabs.fields(of: .lieu, among: offers).isEmpty)
    }

    @Test("un Instant du catalogue attend sa donnée et son compagnon ; un dessin sans donnée n'attend rien")
    func catalogueOffer() {
        #expect(Self.entry(datum: "batterie").instantOffer == StickerInstantOffer(tab: .niveau, fields: [.batterie, .appareil]))
        #expect(Self.entry(datum: "evenement").instantOffer == StickerInstantOffer(tab: .texte, fields: [.texte]))
        #expect(Self.entry(datum: nil).instantOffer == nil)
        #expect(Self.entry(pack: "mee", datum: "date", render: .mee).instantOffer == nil)
    }

    @Test("la plaque nomme la donnée en haut, la porte en grand, et son compagnon en petit")
    func plateSlots() {
        let values = StickerInstantValues([.heure: "10:30", .date: "mer. 10 déc."])
        let slots = StickerInstantPlate.slots(writing: .heure, values: values) { $0.rawValue.uppercased() }
        #expect(slots == ["instant.haut": "HEURE", "instant.grand": "10:30", "instant.petit": "mer. 10 déc."])
    }

    @Test("un message se porte seul ; sans valeur, pas de plaque")
    func plateWithoutValue() {
        let typed = StickerInstantValues([.texte: "On arrive"])
        #expect(StickerInstantPlate.slots(writing: .evenement, values: typed) { $0.rawValue } == ["instant.grand": "On arrive"])
        #expect(StickerInstantPlate.slots(writing: .heure, values: StickerInstantValues([.date: "mer."])) { $0.rawValue }.isEmpty)
    }

    @Test("un sticker reçu ne garde que les emplacements de la plaque, non vides")
    func plateOfReceivedSlots() {
        #expect(StickerInstantPlate.of(["instant.grand": "10:30", "instant.petit": "", "message": "x"]) == ["instant.grand": "10:30"])
    }
}
