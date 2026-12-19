import Foundation
import Testing
@testable import MeeshySDK

@Suite("Un afficheur à segments allume l'heure de son emplacement — miroir de catalogueInstantDisplayLit (#23630)")
struct StickerCatalogueInstantDisplayTests {

    private static let segment = #"{"points":[[0,0],[1,0],[1,1],[0,1]],"pd":null}"#
    private static let digit = "[" + Array(repeating: segment, count: 7).joined(separator: ",") + "]"
    private static let afficheur = """
    {"v":1,"box":240,"fonts":{},"items":{"fait-main.heure-segments-4":{"src":"0","freeze":["boil"],"lines":[],\
    "display":{"slot":"ligne.1","text":"23:59","layers":[{"fill":"#c6ff4d","stroke":"#c6ff4d","sw":1,"opacity":1}],\
    "digits":[\(digit),\(digit),\(digit),\(digit)]}}}}
    """

    private static func instant() throws -> StickerCatalogueInstant {
        let index = try #require(StickerCatalogueInstantIndex(data: Data(afficheur.utf8)))
        return try #require(index.instant(forTemplateId: "cat.fait-main.heure-segments-4"))
    }

    private static func segments(_ digits: String...) -> [[Bool]] {
        digits.map { lit in StickerCatalogueInstantDisplay.roles.map { lit.contains($0) } }
    }

    @Test("un afficheur sans ligne est un Instant : son emplacement est celui de l'heure, avec l'heure du dessin")
    func displayIsAnHourSlot() throws {
        let instant = try Self.instant()
        #expect(instant.slots == [StickerCatalogueInstantSlot(slot: "ligne.1", datum: "heure", text: "23:59")])
        #expect(instant.livable == .heure)
    }

    @Test("19:53 allume, chiffre par chiffre, les segments de 1, 9, 5 et 3")
    func litSegmentsOfTheTime() throws {
        let display = try #require(try Self.instant().display)
        #expect(display.lit(for: "19:53") == Self.segments("bc", "abcdfg", "acdfg", "abcdg"))
    }

    @Test("une heure à un chiffre garde son zéro ; sans heure lisible, l'afficheur montre celle du dessin")
    func zeroKeptAndDrawnTimeByDefault() throws {
        let display = try #require(try Self.instant().display)
        #expect(display.lit(for: "7h05") == Self.segments("abcdef", "abc", "abcdef", "acdfg"))
        #expect(display.lit(for: nil) == Self.segments("abdeg", "abcdg", "acdfg", "abcdfg"))
        #expect(display.lit(for: "bientôt") == Self.segments("abdeg", "abcdg", "acdfg", "abcdfg"))
    }
}
