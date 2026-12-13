import Foundation
import Testing
@testable import MeeshySDK

@Suite("« Ton texte » se répartit sur les lignes de son contenant — miroir de catalogueInstantFlow (#23609)")
struct StickerCatalogueInstantFlowTests {

    private static func line(_ text: String, index: Int, widths: [Double], upper: Bool = false) -> String {
        """
        {"slot":"ligne.1","datum":"texte","text":"\(text)","up":\(upper),"font":"f","size":50,"x":0,"y":0,"w":\(widths[index]),\
        "m":[1,0,0,1,0,0],"layers":[],"pd":"00000000","flow":{"index":\(index),"widths":[\(widths.map { String($0) }.joined(separator: ","))]}}
        """
    }

    private static func bulle() throws -> StickerCatalogueInstant {
        let widths: [Double] = [120, 90]
        let json = """
        {"v":1,"box":240,"fonts":{"f":{"file":"fonts/f.ttf","weight":700}},"items":{"fait-main.fratrie-touche-pas-a-mon-frere":{"src":"0","freeze":[],"lines":[\
        \(line("Touche pas à", index: 0, widths: widths)),\(line("mon frère", index: 1, widths: widths))]}}}
        """
        let index = try #require(StickerCatalogueInstantIndex(data: Data(json.utf8)))
        return try #require(index.instant(forTemplateId: "cat.fait-main.fratrie-touche-pas-a-mon-frere"))
    }

    @Test("le texte du dessin est la valeur par défaut de son emplacement, ses lignes rejointes")
    func defaultIsTheDrawnText() throws {
        #expect(try Self.bulle().slots == [StickerCatalogueInstantSlot(slot: "ligne.1", datum: "texte", text: "Touche pas à mon frère")])
    }

    @Test("le texte saisi se coupe entre deux mots, au plus près de la largeur de chaque ligne")
    func cutsBetweenWords() throws {
        let lines = try Self.bulle().lines
        #expect(lines.map { $0.shown(in: ["ligne.1": "On se voit ce soir ?"]) } == ["On se voit", "ce soir ?"])
        #expect(lines.map { $0.shown(in: ["ligne.1": "Touche pas à mon frère"]) } == ["Touche pas à", "mon frère"])
        #expect(StickerCatalogueInstantFlow.pieces(of: "Parce que c’est comme ça", widths: [80, 50, 70]) == ["Parce que", "c’est", "comme ça"])
    }

    @Test("un texte plus court que le contenant remplit ses premières lignes ; sans valeur, le dessin garde son texte")
    func shortTextAndDefault() throws {
        let lines = try Self.bulle().lines
        #expect(lines.map { $0.shown(in: ["ligne.1": "Coucou"]) } == ["Coucou", ""])
        #expect(lines.map { $0.shown(in: ["ligne.1": "  Bonne   nuit  "]) } == ["Bonne", "nuit"])
        #expect(lines.map { $0.shown(in: [:]) } == ["Touche pas à", "mon frère"])
        #expect(StickerCatalogueInstantFlow.pieces(of: "Bon courage", widths: [60, 60, 60]) == ["Bon", "courage", ""])
    }

    @Test("une répartition sans ligne n'écrit rien, au lieu de lire une largeur absente")
    func noLines() {
        #expect(StickerCatalogueInstantFlow.pieces(of: "On se voit ce soir ?", widths: []) == [])
        #expect(StickerCatalogueInstantFlow(index: 0, widths: []).piece(of: "On se voit ce soir ?") == "")
    }
}
