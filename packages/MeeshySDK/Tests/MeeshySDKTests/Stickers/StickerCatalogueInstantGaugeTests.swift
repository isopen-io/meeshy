import Foundation
import Testing
@testable import MeeshySDK

@Suite("La jauge d'un Instant du catalogue se pose à la valeur écrite (#23532)")
struct StickerCatalogueInstantGaugeTests {

    private static let gauge = """
    {"slot":"ligne.1","reading":"pourcentage","min":0,"max":100,"floor":0,"ceil":1,\
    "pieces":[{"kind":"barre","x":34,"y":150,"width":172,"height":16,"radius":8,"floor":16,"paint":{"color":"#0d9488"},"opacity":1}]}
    """

    private static func instant(gauge: String) throws -> StickerCatalogueInstant {
        let line = """
        {"slot":"ligne.1","datum":"batterie","text":"80 %","part":null,"up":false,"font":"quicksand-700","size":15,\
        "x":120,"y":60,"w":50,"ls":0,"m":[1,0,0,1,0,0],"layers":[{"fill":"#1c1941","stroke":null,"sw":0,"opacity":1}],"pd":"0"}
        """
        let index = try #require(StickerCatalogueInstantIndex(data: Data("""
        {"v":1,"box":240,"fonts":{"quicksand-700":{"file":"fonts/quicksand.ttf","weight":700}},\
        "items":{"instants.batterie-barre":{"src":"0","freeze":[],"lines":[\(line)],"gauge":\(gauge)}}}
        """.utf8)))
        return try #require(index.instant(forTemplateId: "cat.instants.batterie-barre"))
    }

    private static func barWidth(_ pose: StickerGaugePose?) -> Double? {
        guard case let .bar(_, _, width, _, _, _, _)? = pose?.shapes.first else { return nil }
        return width
    }

    @Test("la barre suit la valeur saisie, et sans saisie celle que le dessin écrit")
    func barFollowsTheTypedValue() throws {
        let instant = try Self.instant(gauge: Self.gauge)
        let typed = try #require(Self.barWidth(instant.gaugePose(["ligne.1": "25 %"])))
        let drawn = try #require(Self.barWidth(instant.gaugePose([:])))
        #expect(abs(typed - 43) < 1e-9)
        #expect(abs(drawn - 137.6) < 1e-9)
    }

    @Test("une valeur sans nombre ne pose aucune jauge")
    func noNumberNoGauge() throws {
        #expect(try Self.instant(gauge: Self.gauge).gaugePose(["ligne.1": "pleine"]) == nil)
    }

    @Test("une jauge illisible se retire, le dessin reste lisible")
    func unreadableGaugeIsDropped() throws {
        let instant = try Self.instant(gauge: #"{"slot":"ligne.1","reading":"vitesse"}"#)
        #expect(instant.gauge == nil)
        #expect(instant.lines.count == 1)
    }
}
