import Foundation
import Testing
@testable import MeeshySDK

/// **Les textes des zones sont bornés avant de voyager (#23147)** : une saisie que la lecture refuserait ne fait
/// jamais tomber la référence entière chez le destinataire.
@Suite("PackStickerRef+Zones — la saisie des zones bornée")
struct PackStickerRefZonesTests {

    static func zone(_ slot: String, maxLength: Int = 40) -> StickerPackTextZone {
        StickerPackTextZone(slot: slot, label: slot, box: StickerTextBox(x: 0, y: 0, width: 512, height: 96),
                            defaultText: "Toi", maxLength: maxLength, maxLines: 1, minFontSize: 20, maxFontSize: 64,
                            color: "#1c1941", weight: .bold, align: .center)
    }

    static func ref() throws -> PackStickerRef {
        try #require(PackStickerRef(pack: "chats-mignons", rev: 3, key: "carte", alt: "Carte"))
    }

    @Test("un slot que l'item ne déclare pas est retiré")
    func foreignSlotIsDropped() throws {
        let filled = try Self.ref().filling(["prenom": "Mia", "intrus": "Hop"], zones: [Self.zone("prenom")])
        #expect(filled.slots == ["prenom": "Mia"])
    }

    @Test("un texte trop long est coupé à la longueur de sa zone, sans couper un graphème")
    func tooLongIsTruncated() throws {
        let filled = try Self.ref().filling(["prenom": "Bonjour tout le monde"], zones: [Self.zone("prenom", maxLength: 7)])
        #expect(filled.slots == ["prenom": "Bonjour"])
        #expect(PackStickerRef.clippedSlotText("ab👍🏽", maxLength: 4) == "ab")
    }

    @Test("la longueur d'une zone ne dépasse jamais celle d'une référence, et 60 « a » ne tiennent pas sur une ligne")
    func zoneLengthIsCappedByTheReference() throws {
        let zone = Self.zone("prenom", maxLength: 200)
        let long = String(repeating: "a", count: 90)
        let filled = try Self.ref().filling(["prenom": long], zones: [zone])
        #expect(filled.slots["prenom"]?.utf16.count == StickerRefLimits.maxSlotTextLength)
        #expect(!filled.fits(zones: [zone]), "borner la longueur ne fait pas TENIR : la loi de la passerelle refuserait")
    }

    @Test("60 « W » ne tiennent pas dans une zone d'une ligne : la saisie ne passe pas")
    func sixtyWideLettersDoNotFit() throws {
        let zone = Self.zone("prenom", maxLength: 60)
        let filled = try Self.ref().filling(["prenom": String(repeating: "W", count: 60)], zones: [zone])
        #expect(filled.slots["prenom"]?.utf16.count == 60)
        #expect(!filled.fits(zones: [zone]))
    }

    @Test("un prénom court tient, et une saisie vide tient toujours")
    func shortTextFits() throws {
        let zone = Self.zone("prenom")
        #expect(try Self.ref().filling(["prenom": "Mia"], zones: [zone]).fits(zones: [zone]))
        #expect(try Self.ref().filling([:], zones: [zone]).fits(zones: [zone]))
    }

    static func shelfItem(pack: String = "chats-mignons", zones: [StickerPackTextZone]) throws -> StickerInstalledShelfItem {
        let ref = try #require(PackStickerRef(pack: pack, rev: 3, key: "carte", alt: "Carte"))
        let item = StickerPackRevisionItem(key: "carte", titles: ["fr": "Carte"], alt: "Carte",
                                           meaning: StickerPackItemMeaning(mood: nil, category: nil, keywords: [:], moment: nil),
                                           variants: [], zones: zones)
        return StickerInstalledShelfItem(ref: ref, item: item, title: "Carte", kind: zones.isEmpty ? .normal : .instant)
    }

    @Test("un item à zones, ou un gabarit, se pose à l'échelle de référence ; un item nu, en grand")
    func referenceScaleIsReadOnTheItem() throws {
        #expect(try Self.shelfItem(zones: [Self.zone("prenom")]).posesAtReferenceScale)
        #expect(try Self.shelfItem(pack: StickerInstalledShelf.templatesPack, zones: []).posesAtReferenceScale)
        #expect(try !Self.shelfItem(zones: []).posesAtReferenceScale)
    }

    @Test("une zone dont le slot ne se lit pas n'ouvre aucune saisie")
    func undeclarableZoneIsNoZone() throws {
        #expect(try !Self.shelfItem(zones: [Self.zone("Prenom")]).hasZones)
        #expect(try Self.shelfItem(zones: [Self.zone("prenom")]).hasZones)
    }

    @Test("un texte vide ou blanc est retiré, et la référence reste valide sans textes")
    func blankIsDropped() throws {
        let filled = try Self.ref().filling(["prenom": "  \n "], zones: [Self.zone("prenom")])
        #expect(filled.slots.isEmpty)
        #expect(filled.key == "carte")
    }

    @Test("le texte est rogné de ses espaces et de ses lignes")
    func textIsTrimmed() throws {
        let filled = try Self.ref().filling(["prenom": "\n  Mia  \n"], zones: [Self.zone("prenom")])
        #expect(filled.slots == ["prenom": "Mia"])
    }

    @Test("au plus trois textes, ceux des trois premières zones")
    func atMostThreeSlots() throws {
        let zones = ["a", "b", "c", "d"].map { Self.zone($0) }
        let filled = try Self.ref().filling(["a": "1", "b": "2", "c": "3", "d": "4"], zones: zones)
        #expect(filled.slots == ["a": "1", "b": "2", "c": "3"])
    }

    @Test("un texte arabe est gardé tel quel")
    func arabicIsKept() throws {
        let filled = try Self.ref().filling(["prenom": "مرحبا"], zones: [Self.zone("prenom")])
        #expect(filled.slots == ["prenom": "مرحبا"])
    }

    @Test("la référence bornée se relit à l'identique par la loi partagée")
    func boundedReferenceReadsBack() throws {
        let filled = try Self.ref().filling(["prenom": " Mia "], zones: [Self.zone("prenom")])
        let data = try JSONEncoder().encode(StickerReference.pack(filled))
        #expect(try JSONDecoder().decode(StickerReference.self, from: data) == .pack(filled))
    }
}
