import Foundation
import Testing
@testable import MeeshySDK

@Suite("Le type d'un sticker — normal, instant ou duo, miroir de stickerKindOf")
struct StickerKindTests {

    private static func entry(pack: String = "meeshy-animes", instantData: String? = nil,
                              duo: StickerCatalogueDuo? = nil, render: StickerCatalogueEntry.Render = .svg) -> StickerCatalogueEntry {
        StickerCatalogueEntry(id: "animes.x", pack: pack, title: "X", mood: "joie", category: "c",
                              instantData: instantData, duo: duo, render: render)
    }

    @Test("les trois types sont ceux du shared, dans le même ordre")
    func kindsMirrorShared() {
        #expect(StickerKind.allCases.map(\.rawValue) == ["normal", "instant", "duo"])
    }

    @Test("une entrée sans donnée vivante ni moitié est normale")
    func plainEntryIsNormal() {
        #expect(Self.entry().stickerKind == .normal)
        #expect(Self.entry(pack: "mee", render: .mee).stickerKind == .normal)
        #expect(Self.entry(pack: "meo", render: .mee).stickerKind == .normal)
    }

    @Test("un Mee ou un Meo dont la donnée remplit un emplacement est un instant : il capture une valeur du moment")
    func redrawnLiveDatumIsInstant() {
        for datum in ["heure", "lieu", "meteo", "texte"] {
            #expect(Self.entry(pack: "mee", instantData: datum, render: .mee).stickerKind == .instant)
            #expect(Self.entry(pack: "meo", instantData: datum, render: .mee).stickerKind == .instant)
        }
    }

    @Test("les données vivantes sont celles du shared, dans le même ordre")
    func liveDataMirrorShared() {
        #expect(StickerInstantData.allCases.filter(\.isLive).map(\.rawValue) == ["heure", "lieu", "meteo", "texte"])
    }

    @Test("un dessin du catalogue reste normal même s'il déclare une donnée : sa valeur est figée dans le dessin (#23432)")
    func catalogueDrawingWithDatumIsNormal() {
        #expect(Self.entry(instantData: "heure").stickerKind == .normal)
        #expect(Self.entry(instantData: "une-donnee-future").stickerKind == .normal)
        #expect(Self.entry(pack: "meeshy-instants", instantData: "combinaison").stickerKind == .normal)
    }

    @Test("un dessin sans donnée reste normal, même dans le pack des Instants")
    func drawingWithoutDatumIsNormal() {
        #expect(Self.entry(pack: "meeshy-instants").stickerKind == .normal)
    }

    @Test("un Mee dont la donnée n'a aucun emplacement redessiné reste normal")
    func redrawnWithoutSlotIsNormal() {
        for datum in ["date", "saison", "batterie", "appareil", "jeu", "evenement", "combinaison", "une-donnee-future"] {
            #expect(Self.entry(pack: "mee", instantData: datum, render: .mee).stickerKind == .normal)
        }
    }

    @Test("seul un sticker qui se combine est duo ; Mee & Meo ensemble est un sticker normal")
    func onlyCombiningHalvesAreDuo() throws {
        let half = try JSONDecoder().decode(StickerCatalogueDuo.self, from: Data(#"{"key":"calin","role":"a"}"#.utf8))
        #expect(Self.entry(duo: half).stickerKind == .duo)
        #expect(Self.entry(pack: "mee-et-meo", render: .mee).stickerKind == .normal)
    }

    @Test("une moitié de duo qui porte aussi une donnée d'Instant reste duo")
    func duoHalfWithInstantDataIsDuo() throws {
        let half = try JSONDecoder().decode(StickerCatalogueDuo.self, from: Data(#"{"key":"decalage","role":"a"}"#.utf8))
        #expect(Self.entry(instantData: "heure", duo: half).stickerKind == .duo)
        #expect(Self.entry(pack: "meeshy-instants", duo: half).stickerKind == .duo)
    }

    @Test("un sticker de pack tiers est normal, sauf s'il se déclare Instant")
    func packItemKind() {
        let item = { (kind: StickerPackKind) in
            StickerPackItem(key: "k", title: "K", emoji: "", kind: kind, mimeType: "image/png", fileUrl: "", width: 1, height: 1)
        }
        #expect(item(.still).stickerKind == .normal)
        #expect(item(.cinematic).stickerKind == .normal)
        #expect(item(.unknown).stickerKind == .normal)
        #expect(item(.instant).stickerKind == .instant)
    }
}

@Suite("Les données d'un Instant — miroir de STICKER_INSTANT_DATA et les champs saisissables")
struct StickerInstantDataTests {

    @Test("chaque donnée du shared a son miroir, référence et pas compris")
    func mirrorsShared() {
        #expect(StickerInstantData.allCases.map(\.rawValue) == [
            "heure", "date", "duree", "distance", "lieu", "meteo", "temperature", "saison", "batterie",
            "evenement", "combinaison", "appareil", "musique", "sante", "jeu", "texte", "pas", "reference",
            "tension", "moment",
        ])
    }

    @Test("une entrée du catalogue rend sa donnée, et rien pour une donnée inconnue")
    func entryDatum() {
        let entry = { (datum: String?) in
            StickerCatalogueEntry(id: "instants.x", pack: "meeshy-instants", title: "X", mood: "joie", category: "c", instantData: datum)
        }
        #expect(entry("reference").instantDatum == .reference)
        #expect(entry("inconnue").instantDatum == nil)
        #expect(entry(nil).instantDatum == nil)
    }

    @Test("les champs saisissables couvrent les quinze données demandées, dans l'ordre de la bande")
    func fieldsInOrder() {
        #expect(StickerInstantData.fields == [
            .heure, .moment, .date, .duree, .saison, .meteo, .temperature, .lieu, .distance, .pas,
            .batterie, .appareil, .tension, .texte, .reference,
        ])
    }

    @Test("l'appareil préremplit ce qu'il sait ; le reste se saisit")
    func devicePrefill() {
        let prefilled = StickerInstantData.fields.filter(\.isPrefilledByDevice)
        #expect(prefilled == [.heure, .moment, .date, .saison, .meteo, .temperature, .lieu, .pas, .batterie, .appareil])
    }

    @Test("une valeur saisie se pose sans muter l'original, et une valeur vide ou blanche ne compte pas")
    func valuesAreImmutableAndTrimmed() {
        let empty = StickerInstantValues()
        let typed = empty.setting(.lieu, to: "  Biarritz ").setting(.texte, to: "   ").setting(.heure, to: "10:30")

        #expect(empty.filled.isEmpty)
        #expect(typed.filled == [.lieu: "Biarritz", .heure: "10:30"])
        #expect(typed.setting(.lieu, to: nil).filled == [.heure: "10:30"])
    }
}
