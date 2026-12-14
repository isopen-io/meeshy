import Foundation
import Testing
@testable import MeeshySDK

@Suite("La valeur saisie choisit le dessin de son palier — miroir de catalogueInstantDrawn (#23608)")
struct StickerCatalogueInstantScaleTests {

    private static func item(_ id: String, _ text: String, datum: String = "batterie") -> String {
        """
        "\(id)":{"src":"0","freeze":[],"lines":[{"slot":"ligne.1","datum":"\(datum)","text":"\(text)","part":null,"up":false,\
        "font":"quicksand-700","size":15,"x":120,"y":60,"w":50,"ls":0,"m":[1,0,0,1,0,0],\
        "layers":[{"fill":"#1c1941","stroke":null,"sw":0,"opacity":1}],"pd":"0"}]}
        """
    }

    private static func step(_ id: String, _ value: String, _ text: String) -> String {
        #"{"id":"\#(id)","value":\#(value),"text":"\#(text)"}"#
    }

    private static let pile = [
        ("fait-main.batterie-pile-0", "1", "1%"),
        ("fait-main.batterie-pile-1", "5", "5%"),
        ("fait-main.batterie-pile-3", "35", "35 %"),
        ("fait-main.batterie-pile-5", "87", "87 %"),
        ("fait-main.batterie-pile-7", "null", "en charge"),
    ]

    private static func index(scales: Bool = true) throws -> StickerCatalogueInstantIndex {
        let items = pile.map { item($0.0, $0.2) } + [item("fait-main.combo-fiche-4", "7°", datum: "temperature")]
        let steps = pile.map { step($0.0, $0.1, $0.2) }.joined(separator: ",")
        let scalesJSON = scales ? #","scales":{"fait-main.batterie-pile":{"datum":"batterie","slot":"ligne.1","steps":[\#(steps)]}}"# : ""
        let json = """
        {"v":1,"box":240,"fonts":{"quicksand-700":{"file":"fonts/quicksand.ttf","weight":700}},\
        "items":{\(items.joined(separator: ","))}\(scalesJSON)}
        """
        return try #require(StickerCatalogueInstantIndex(data: Data(json.utf8)))
    }

    @Test("une pile pleine à qui l'on écrit « 5 % » se dessine presque vide")
    func fullPileWrittenFivePercentIsDrawnNearlyEmpty() throws {
        let drawn = try Self.index().drawnTemplateId("cat.fait-main.batterie-pile-5", slots: ["ligne.1": "5 %"])
        #expect(drawn == "cat.fait-main.batterie-pile-1")
    }

    @Test("le palier est le plus proche, et à égalité le plus bas")
    func nearestStepLowestOnTie() throws {
        let index = try Self.index()
        #expect(index.drawnTemplateId("cat.fait-main.batterie-pile-0", slots: ["ligne.1": "70%"]) == "cat.fait-main.batterie-pile-5")
        #expect(index.drawnTemplateId("cat.fait-main.batterie-pile-0", slots: ["ligne.1": "20 %"]) == "cat.fait-main.batterie-pile-1")
    }

    @Test("un palier sans nombre se choisit par son texte")
    func textualStep() throws {
        #expect(try Self.index().drawnTemplateId("cat.fait-main.batterie-pile-3", slots: ["ligne.1": "En charge"])
            == "cat.fait-main.batterie-pile-7")
    }

    @Test("sans échelle, sans valeur ou avec une valeur qu'aucun palier ne dit, le dessin choisi reste")
    func otherwiseTheChosenDrawingStays() throws {
        let index = try Self.index()
        #expect(index.drawnTemplateId("cat.fait-main.batterie-pile-3", slots: [:]) == "cat.fait-main.batterie-pile-3")
        #expect(index.drawnTemplateId("cat.fait-main.batterie-pile-3", slots: ["ligne.1": "  "]) == "cat.fait-main.batterie-pile-3")
        #expect(index.drawnTemplateId("cat.fait-main.batterie-pile-3", slots: ["ligne.1": "presque à plat"]) == "cat.fait-main.batterie-pile-3")
        #expect(index.drawnTemplateId("cat.fait-main.combo-fiche-4", slots: ["ligne.1": "5 %"]) == "cat.fait-main.combo-fiche-4")
        #expect(try Self.index(scales: false).drawnTemplateId("cat.fait-main.batterie-pile-5", slots: ["ligne.1": "5 %"])
            == "cat.fait-main.batterie-pile-5")
    }

    @Test("le nombre d'une valeur est celui qu'elle commence par écrire")
    func numberOfAValue() {
        #expect(StickerCatalogueInstantScale.number(in: "87 %") == 87)
        #expect(StickerCatalogueInstantScale.number(in: "−2°") == -2)
        #expect(StickerCatalogueInstantScale.number(in: "- 4 °C") == -4)
        #expect(StickerCatalogueInstantScale.number(in: "12,5 km") == 12.5)
        #expect(StickerCatalogueInstantScale.number(in: "en charge") == nil)
    }
}
