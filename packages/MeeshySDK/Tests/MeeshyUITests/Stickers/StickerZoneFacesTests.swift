import Foundation
import SwiftUI
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("Une zone qui déclare une police s'écrit dans le fichier servi, lu une fois (#23530)")
@MainActor
struct StickerZoneFacesTests {

    private actor Store: StickerCatalogueInstantProviding {
        private let data: Data?
        private(set) var asked: [StickerCatalogueInstantFont] = []

        init(data: Data?) {
            self.data = data
        }

        func instantIndex() async -> StickerCatalogueInstantIndex? { nil }

        func fontData(_ font: StickerCatalogueInstantFont) async -> Data? {
            asked.append(font)
            return data
        }
    }

    private static func servedFont(_ name: String) throws -> Data {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return try Data(contentsOf: url.appendingPathComponent("apps/web/public/stickers/catalogue/fonts/\(name)"))
    }

    @Test("une police hors de la liste fermée ne se demande pas : la zone garde la police système")
    func unknownFontIsNeverAsked() async {
        let store = Store(data: Data([1, 2, 3]))
        let faces = StickerZoneFaces(store: store)
        #expect(await faces.load("comic-sans") == nil)
        #expect(await faces.load(nil) == nil)
        #expect(await store.asked.isEmpty)
    }

    @Test("la police se demande par le fichier et la graisse de la table, puis se sert sans rien relire")
    func knownFontIsReadOnce() async throws {
        let store = Store(data: try Self.servedFont("baloo2.ttf"))
        let faces = StickerZoneFaces(store: store)
        #expect(faces.face("baloo2-800") == nil)
        #expect(await faces.load("baloo2-800") != nil)
        #expect(await faces.load("baloo2-800") != nil)
        #expect(faces.face("baloo2-800") != nil)
        #expect(await store.asked == [StickerCatalogueInstantFont(file: "fonts/baloo2.ttf", weight: 800)])
    }

    @Test("les polices d'une image fixe se chargent avant son rendu, une par identifiant")
    func stillTextsLoadEachFontOnce() async throws {
        let store = Store(data: try Self.servedFont("bungee.ttf"))
        let faces = StickerZoneFaces(store: store)
        let zone = StickerPackTextZone(slot: "ligne1", label: "Ligne 1", box: StickerTextBox(x: 0, y: 0, width: 512, height: 128),
                                       defaultText: "21 °C", maxLength: 40, maxLines: 1, minFontSize: 14, maxFontSize: 48,
                                       color: "#000000", weight: .bold, align: .center, font: "bungee")
        let layout = StickerTextLayout.layout("Il fait 21 °C", in: zone)
        let text = StickerZoneText(zone: zone, text: "Il fait 21 °C", layout: layout)
        await faces.load([text, text])
        #expect(faces.face("bungee") != nil)
        #expect(await store.asked.count == 1)
    }

    @Test("un fichier illisible ne se garde pas : la prochaine lecture le redemande")
    func unreadableFileIsNotKept() async {
        let store = Store(data: Data("pas une police".utf8))
        let faces = StickerZoneFaces(store: store)
        #expect(await faces.load("bungee") == nil)
        #expect(faces.face("bungee") == nil)
        _ = await faces.load("bungee")
        #expect(await store.asked.count == 2)
    }

    @Test("sans police chargée, la zone s'écrit dans la police système à sa graisse")
    func systemFontWithoutFace() {
        #expect(StickerZoneStyle.font(face: nil, size: 20, weight: .bold) == Font.system(size: 20, weight: .bold))
    }
}
