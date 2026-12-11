import Foundation
import Testing
@testable import MeeshySDK

/// **Une zone d'Instant porte tout ce que le shared en sert (#23141, #23144)** : sa boîte, ses lignes, ses
/// tailles, sa couleur, son poids et son alignement, de quoi la mettre en page par la loi commune.
@Suite("StickerPackTextZone — la zone servie se met en page")
struct StickerPackTextZoneTests {

    static let zoneJSON = """
    { "slot": "prenom", "label": "Prénom", "box": { "x": 64, "y": 352, "width": 384, "height": 96 },
      "defaultText": "Mia", "maxLength": 12, "maxLines": 1, "minFontSize": 20, "maxFontSize": 64,
      "color": "#1c1941", "weight": "black", "align": "center" }
    """

    @Test("chaque champ du shared se lit, et se réécrit à l'identique")
    func everyFieldRoundTrips() throws {
        let zone = try JSONDecoder().decode(StickerPackTextZone.self, from: Data(Self.zoneJSON.utf8))
        #expect(zone == StickerPackTextZone(slot: "prenom", label: "Prénom", box: StickerTextBox(x: 64, y: 352, width: 384, height: 96),
                                            defaultText: "Mia", maxLength: 12, maxLines: 1, minFontSize: 20, maxFontSize: 64,
                                            color: "#1c1941", weight: .black, align: .center))
        let served = try JSONDecoder().decode(StickerJSONValue.self, from: Data(Self.zoneJSON.utf8))
        #expect(try StickerReferenceFixtures.json(zone) == served)
    }

    @Test("une zone sans boîte, d'un cache ancien, laisse l'item sans zone au lieu de le faire tomber")
    func aZoneWithoutItsBoxDropsTheZonesNotTheItem() throws {
        let item = try JSONDecoder().decode(StickerPackItem.self, from: Data("""
        { "key": "prenom", "title": "Ton prénom", "emoji": "✍️", "kind": "instant", "mimeType": "image/png",
          "fileUrl": "/f/prenom.png", "width": 512, "height": 512,
          "zones": [{ "slot": "name", "label": "Prénom", "defaultText": "Toi", "maxLength": 12 }] }
        """.utf8))
        #expect(item.key == "prenom")
        #expect(item.zones.isEmpty)
    }

    @Test("le texte par défaut se pose entier dans sa zone, à la plus grande taille")
    func theDefaultTextFits() throws {
        let zone = try JSONDecoder().decode(StickerPackTextZone.self, from: Data(Self.zoneJSON.utf8))
        let layout = try #require(StickerTextLayout.fit(zone.defaultText, in: zone))
        #expect(layout == StickerTextLayout(fontSize: 64, lines: ["Mia"], truncated: false, direction: .ltr))
    }
}
