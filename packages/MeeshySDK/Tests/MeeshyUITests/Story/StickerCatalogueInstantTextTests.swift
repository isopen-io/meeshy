import CoreGraphics
import CoreText
import Foundation
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("Un Instant du catalogue écrit sa donnée à la place, à la taille et dans la police du dessin (#23591)")
@MainActor
struct StickerCatalogueInstantTextTests {

    private static func face() throws -> StickerCatalogueInstantFace {
        StickerCatalogueInstantFace(graphics: try #require(CGFont("Helvetica-Bold" as CFString)))
    }

    private static func instant(size: Double = 40, width: Double = 120, letterSpacing: Double = 0,
                                matrix: String = "[1,0,0,1,0,0]") throws -> StickerCatalogueInstant {
        let json = """
        {"v":1,"box":240,"fonts":{"helvetica":{"file":"fonts/helvetica.ttf","weight":null}},"items":{"a.b":{"src":"0","freeze":[],"lines":[\
        {"slot":"ligne.1","datum":"texte","text":"HELLO","part":null,"up":true,"font":"helvetica","size":\(size),"x":120,"y":150,\
        "w":\(width),"ls":\(letterSpacing),"m":\(matrix),"layers":[{"fill":"#ffffff","stroke":"#000000","sw":6,"opacity":1}],"pd":"00000000"}]}}}
        """
        let index = try #require(StickerCatalogueInstantIndex(data: Data(json.utf8)))
        return try #require(index.instant(forTemplateId: "cat.a.b"))
    }

    private static func box(_ text: String, _ instant: StickerCatalogueInstant) throws -> CGRect {
        let line = try #require(instant.lines.first)
        return try #require(StickerCatalogueInstantTypesetter.path(text, line: line, face: try face())).boundingBoxOfPath
    }

    @Test("la ligne est centrée sur son centre et posée sur sa ligne de base")
    func centredOnTheBaseline() throws {
        let drawn = try Self.box("HELLO", try Self.instant())
        #expect(abs(drawn.midX - 120) < 2)
        #expect(abs(drawn.maxY - 150) < 1)
        #expect(drawn.minY < 150 - 20)
    }

    @Test("une valeur qui tient garde la taille du dessin ; une valeur trop longue rétrécit jusqu'à tenir")
    func longValueShrinksToFit() throws {
        let instant = try Self.instant()
        let short = try Self.box("HI", instant)
        let long = try Self.box("RENDEZ-VOUS", instant)
        #expect(long.height < short.height)
        #expect(long.width <= 120 * StickerCatalogueInstant.slack + 2)
    }

    @Test("elle ne rétrécit jamais sous son plancher : au-delà, elle déborde plutôt que de devenir illisible")
    func neverBelowTheFloor() throws {
        let instant = try Self.instant()
        let regular = try Self.box("HELLO", instant)
        let huge = try Self.box(String(repeating: "W", count: 39), instant)
        #expect(huge.height >= regular.height * StickerCatalogueInstant.minScale - 1)
        #expect(huge.width > 120 * StickerCatalogueInstant.slack)
    }

    @Test("l'interlettrage du dessin écarte les lettres")
    func letterSpacingWidens() throws {
        let tight = try Self.box("HELLO", try Self.instant(width: 400))
        let spaced = try Self.box("HELLO", try Self.instant(width: 400, letterSpacing: 6))
        #expect(abs(spaced.width - tight.width - 24) < 2)
        #expect(abs(spaced.midX - 120) < 2)
    }

    @Test("la ligne garde la transformation du dessin")
    func keepsTheDrawingTransform() throws {
        let instant = try Self.instant(matrix: "[0.5,0,0,0.5,10,20]")
        let line = try #require(instant.lines.first)
        #expect(line.transform == CGAffineTransform(a: 0.5, b: 0, c: 0, d: 0.5, tx: 10, ty: 20))
    }

    @Test("rien d'écrit, rien à peindre ; une police absente ne peint rien")
    func nothingToPaint() throws {
        let instant = try Self.instant()
        let line = try #require(instant.lines.first)
        #expect(StickerCatalogueInstantTypesetter.path("", line: line, face: try Self.face()) == nil)
        #expect(StickerCatalogueInstantInk.lines(of: instant, faces: [:], slots: [:]).isEmpty)
        #expect(StickerCatalogueInstantInk.lines(of: instant, faces: ["helvetica": try Self.face()], slots: [:]).count == 1)
    }

    @Test("VoiceOver dit la valeur écrite, ou le texte du dessin")
    func spokenValues() throws {
        let instant = try Self.instant()
        #expect(instant.spokenValues(["ligne.1": "Salut"]) == "Salut")
        #expect(instant.spokenValues([:]) == "HELLO")
    }
}
