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

    @Test("la longueur d'une zone ne dépasse jamais celle d'une référence")
    func zoneLengthIsCappedByTheReference() throws {
        let long = String(repeating: "a", count: 90)
        let filled = try Self.ref().filling(["prenom": long], zones: [Self.zone("prenom", maxLength: 200)])
        #expect(filled.slots["prenom"]?.utf16.count == StickerRefLimits.maxSlotTextLength)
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
