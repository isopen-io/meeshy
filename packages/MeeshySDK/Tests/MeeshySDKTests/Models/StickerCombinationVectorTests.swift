import Foundation
import Testing
@testable import MeeshySDK

/// **La table des combinaisons rejoue le fichier de vecteurs COMMUN (#22857)** —
/// `packages/shared/fixtures/sticker-combinations/sticker-combinations.vectors.json`,
/// que `stickerCombinationTable` et ses lectures rejouent tels quels côté
/// TypeScript.
@Suite("StickerCombinationTable — les vecteurs partagés avec le web")
struct StickerCombinationVectorTests {

    struct TableVector: Decodable, Sendable, CustomTestStringConvertible {
        struct Expected: Decodable, Sendable {
            let admitted: [String]
            let refused: [[String]]
            let halves: [String: [StickerHalf]]
        }

        let label: String
        let input: [StickerCombination]
        let expected: Expected
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    struct FusionVector: Decodable, Sendable, CustomTestStringConvertible {
        struct Input: Decodable, Sendable {
            let combinations: [StickerCombination]
            let key: String
        }

        let label: String
        let input: Input
        let expected: String?
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    struct CompletingVector: Decodable, Sendable, CustomTestStringConvertible {
        struct Input: Decodable, Sendable {
            let combinations: [StickerCombination]
            let complements: [StickerHalf]
        }

        let label: String
        let input: Input
        let expected: [String]
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    struct CatalogueVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let input: [StickerCatalogueDuoEntry]
        let expected: [StickerCombination]
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    private struct File: Decodable {
        let tables: [TableVector]
        let fusions: [FusionVector]
        let completing: [CompletingVector]
        let catalogue: [CatalogueVector]
    }

    static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/sticker-combinations/sticker-combinations.vectors.json")
    }()

    private static func file() throws -> File {
        try JSONDecoder().decode(File.self, from: Data(contentsOf: fileURL))
    }

    /// Un fichier illisible rend des listes vides, et `fileIsReadAndCoversEveryRefusal` rougit à leur place.
    static let tableVectors: [TableVector] = (try? file().tables) ?? []
    static let fusionVectors: [FusionVector] = (try? file().fusions) ?? []
    static let completingVectors: [CompletingVector] = (try? file().completing) ?? []
    static let catalogueVectors: [CatalogueVector] = (try? file().catalogue) ?? []

    @Test("le fichier de vecteurs est lu, et couvre chaque refus")
    func fileIsReadAndCoversEveryRefusal() throws {
        let file = try Self.file()
        #expect(file.tables.count >= 12)
        #expect(file.fusions.count >= 4)
        #expect(file.completing.count >= 6)
        #expect(file.catalogue.count >= 7)
        let reasons = Set(file.tables.flatMap { $0.expected.refused.compactMap(\.last) })
        #expect(reasons == Set(StickerCombinationTable.Refusal.allCases.map(\.rawValue)))
    }

    @Test("chaque vecteur partagé rend la table : ce qu'elle admet, ce qu'elle refuse, les moitiés", arguments: StickerCombinationVectorTests.tableVectors)
    func eachTableVector(_ vector: TableVector) {
        let table = StickerCombinationTable(vector.input)
        #expect(table.combinations.map(\.key) == vector.expected.admitted)
        #expect(table.refused.map { [$0.combination.key, $0.reason.rawValue] } == vector.expected.refused)
        #expect(table.templateIdsOfHalves == Set(vector.expected.halves.keys))
        for (templateId, halves) in vector.expected.halves {
            #expect(table.halves(ofTemplateId: templateId) == halves)
        }
    }

    @Test("chaque vecteur partagé rend le sticker entier d'une combinaison", arguments: StickerCombinationVectorTests.fusionVectors)
    func eachFusionVector(_ vector: FusionVector) {
        let table = StickerCombinationTable(vector.input.combinations)
        #expect(table.fusionTemplateId(forKey: vector.input.key) == vector.expected)
    }

    @Test("chaque vecteur partagé rend les stickers à proposer en premier", arguments: StickerCombinationVectorTests.completingVectors)
    func eachCompletingVector(_ vector: CompletingVector) {
        let table = StickerCombinationTable(vector.input.combinations)
        #expect(table.templateIds(completing: vector.input.complements) == vector.expected)
    }

    @Test("chaque vecteur partagé rend les combinaisons du catalogue", arguments: StickerCombinationVectorTests.catalogueVectors)
    func eachCatalogueVector(_ vector: CatalogueVector) {
        #expect(StickerCombinationTable.combinations(ofCatalogue: vector.input) == vector.expected)
    }

    @Test("un message sans sticker, un sticker ordinaire et le sticker entier ne portent aucune moitié")
    func ordinaryStickersCarryNoHalf() {
        let calin = StickerCombination(
            key: "calin",
            a: "cat.animes.duo-calin-a",
            b: "cat.animes.duo-calin-b",
            fusion: "cat.animes.duo-calin"
        )
        let table = StickerCombinationTable([calin])
        #expect(table.halves(ofTemplateId: nil).isEmpty)
        #expect(table.halves(ofTemplateId: "cat.animes.arc-en-ciel").isEmpty)
        #expect(table.halves(ofTemplateId: calin.fusion).isEmpty)
        #expect(StickerCombinationTable.empty.halves(ofTemplateId: calin.a).isEmpty)
    }

    @Test("un duo au rôle inconnu se lit comme un sticker ordinaire, sans casser le catalogue")
    func unknownDuoRoleReadsAsNoDuo() throws {
        let json = Data(#"[{"id":"animes.x","u":{"key":"calin","role":"trio"}},{"id":"animes.y","u":{"key":"calin","role":"a"}}]"#.utf8)
        let entries = try JSONDecoder().decode([StickerCatalogueDuoEntry].self, from: json)
        #expect(entries == [
            StickerCatalogueDuoEntry(id: "animes.x", duo: nil),
            StickerCatalogueDuoEntry(id: "animes.y", duo: StickerCatalogueDuo(key: "calin", role: .a)),
        ])
    }
}
