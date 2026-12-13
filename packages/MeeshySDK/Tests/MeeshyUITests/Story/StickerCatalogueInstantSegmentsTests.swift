import Foundation
import SwiftUI
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("Les segments d'un afficheur du catalogue s'allument à l'heure de l'emplacement (#23630)")
@MainActor
struct StickerCatalogueInstantSegmentsTests {

    /// Quatre chiffres de sept segments ; le segment `r` du chiffre `d` est un carré posé en (10·d, r).
    private static let afficheur: String = {
        let digits = (0..<4).map { d in
            "[" + (0..<7).map { r in "{\"points\":[[\(d * 10),\(r)],[\(d * 10 + 1),\(r)],[\(d * 10 + 1),\(r + 1)]],\"pd\":null}" }
                .joined(separator: ",") + "]"
        }
        return """
        {"v":1,"box":240,"fonts":{},"items":{"fait-main.heure-segments-5":{"src":"0","freeze":[],"lines":[],\
        "display":{"slot":"ligne.1","text":"12:00","layers":[{"fill":"#5dfdcb","stroke":null,"sw":0,"opacity":1}],\
        "digits":[\(digits.joined(separator: ","))]}}}}
        """
    }()

    private static func instant() throws -> StickerCatalogueInstant {
        let index = try #require(StickerCatalogueInstantIndex(data: Data(afficheur.utf8)))
        return try #require(index.instant(forTemplateId: "cat.fait-main.heure-segments-5"))
    }

    @Test("19:53 peint 2 + 6 + 5 + 5 segments, avec la peinture du dessin")
    func paintsTheLitSegments() throws {
        let segments = try #require(StickerCatalogueInstantSegments.of(try Self.instant(), slots: ["ligne.1": "19:53"]))
        #expect(segments.paths.count == 18)
        #expect(segments.layers.first?.fill == "#5dfdcb")
    }

    @Test("sans valeur, l'afficheur peint l'heure du dessin : « 12:00 » allume 2 + 5 + 6 + 6 segments")
    func paintsTheDrawnTimeWithoutValue() throws {
        let segments = try #require(StickerCatalogueInstantSegments.of(try Self.instant(), slots: [:]))
        #expect(segments.paths.count == 19)
        let first = try #require(segments.paths.first).boundingRect
        #expect(first.minX < 2 && first.minY >= 1)
    }
}
