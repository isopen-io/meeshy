import Foundation
import Testing
@testable import MeeshySDK

/// **La recherche de stickers par le sens rejoue le fichier de vecteurs COMMUN
/// (#22810)** — `packages/shared/fixtures/sticker-search/sticker-search.vectors.json`,
/// généré en exécutant la loi TypeScript (`utils/sticker-search.ts`) sur un
/// échantillon figé du catalogue, et que le web rejoue tel quel.
@Suite("StickerSearchIndex — les vecteurs partagés avec le web")
struct StickerSearchVectorTests {

    struct Served: Decodable, Equatable, Sendable {
        let id: String
        let score: Int
        let reasons: [StickerMatch.Reason]
        let matched: String

        init(_ match: StickerMatch) {
            id = match.entry.id
            score = match.score
            reasons = match.reasons
            matched = match.matched
        }
    }

    struct Options: Decodable, Sendable {
        let limit: Int?
        let perCategory: Int?
        let packs: [String]?

        var query: StickerQueryOptions {
            StickerQueryOptions(limit: limit, packs: packs.map(Set.init), perCategory: perCategory)
        }
    }

    struct TextVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let input: String
        let expected: String
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    struct QueryVector: Decodable, Sendable, CustomTestStringConvertible {
        struct Input: Decodable, Sendable {
            let languages: [String]
            let message: String?
            let query: String?
            let options: Options?
        }

        let label: String
        let input: Input
        let expected: [Served]
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    struct SemanticsVector: Decodable, Sendable, CustomTestStringConvertible {
        struct Input: Decodable, Sendable {
            let languages: [String]
            let id: String
            let language: String
        }

        let label: String
        let input: Input
        let expected: StickerSemanticsView?
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    struct File: Decodable, Sendable {
        struct Catalogue: Decodable, Sendable {
            let core: StickerCatalogueCore
            let docs: [String: StickerCatalogueLanguageDocument]
        }

        let catalogue: Catalogue
        let normalize: [TextVector]
        let suggest: [QueryVector]
        let search: [QueryVector]
        let semantics: [SemanticsVector]

        func index(_ languages: [String]) -> StickerSearchIndex {
            StickerSearchIndex(core: catalogue.core, documents: languages.compactMap { catalogue.docs[$0] })
        }
    }

    static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/sticker-search/sticker-search.vectors.json")
    }()

    private static func read() throws -> File {
        try JSONDecoder().decode(File.self, from: Data(contentsOf: fileURL))
    }

    /// Un fichier illisible rend `nil` et des listes vides : `fileIsReadAndCoversEveryLaw` rougit à leur place.
    static let file: File? = try? read()
    static let normalize: [TextVector] = file?.normalize ?? []
    static let suggest: [QueryVector] = file?.suggest ?? []
    static let search: [QueryVector] = file?.search ?? []
    static let semantics: [SemanticsVector] = file?.semantics ?? []

    @Test("le fichier de vecteurs est lu, et couvre la normalisation, la suggestion, la recherche et la fiche")
    func fileIsReadAndCoversEveryLaw() throws {
        let file = try Self.read()
        #expect(file.catalogue.core.stickers.count >= 100)
        #expect(file.normalize.count >= 20)
        #expect(file.suggest.filter { !$0.expected.isEmpty }.count >= 15)
        #expect(file.search.filter { !$0.expected.isEmpty }.count >= 15)
        #expect(file.semantics.contains { $0.expected == nil })
        let languages = Set((file.suggest + file.search).flatMap(\.input.languages))
        #expect(languages == ["fr", "en", "es", "de", "ar"])
    }

    @Test("aucun sticker de l'échantillon ne se perd à la lecture")
    func everySampledStickerDecodes() throws {
        let data = try Data(contentsOf: Self.fileURL)
        let raw = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let catalogue = try #require(raw["catalogue"] as? [String: Any])
        let core = try #require(catalogue["core"] as? [String: Any])
        let stickers = try #require(core["stickers"] as? [Any])
        #expect(try Self.read().catalogue.core.stickers.count == stickers.count)
    }

    @Test("normalise comme le web", arguments: normalize)
    func normalizes(_ vector: TextVector) {
        #expect(StickerSearchText.normalized(vector.input) == vector.expected)
    }

    @Test("suggère comme le web", arguments: suggest)
    func suggests(_ vector: QueryVector) throws {
        let file = try #require(Self.file)
        let matches = file.index(vector.input.languages)
            .suggestions(for: vector.input.message ?? "", options: vector.input.options?.query ?? StickerQueryOptions())
        #expect(matches.map(Served.init) == vector.expected)
    }

    @Test("cherche comme le web", arguments: search)
    func searches(_ vector: QueryVector) throws {
        let file = try #require(Self.file)
        let matches = file.index(vector.input.languages)
            .search(vector.input.query ?? "", options: vector.input.options?.query ?? StickerQueryOptions())
        #expect(matches.map(Served.init) == vector.expected)
    }

    @Test("rend la fiche d'un sticker comme le web", arguments: semantics)
    func describes(_ vector: SemanticsVector) throws {
        let file = try #require(Self.file)
        let view = file.index(vector.input.languages).semantics(of: vector.input.id, in: vector.input.language)
        #expect(view == vector.expected)
    }
}
