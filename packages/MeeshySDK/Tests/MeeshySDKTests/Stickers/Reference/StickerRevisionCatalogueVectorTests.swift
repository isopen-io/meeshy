import Foundation
import Testing
@testable import MeeshySDK

/// **La recherche, la suggestion et le moment se nourrissent des manifestes de pack (#23147)** —
/// `StickerRevisionCatalogue` rejoue les cas `catalogue`, `ids`, `categories`, `moment` et `search` du fichier COMMUN
/// `packages/shared/fixtures/sticker-revision-adapters/sticker-revision-adapters.vectors.json`.
@Suite("StickerRevisionCatalogue — les vecteurs partagés des adaptateurs")
struct StickerRevisionCatalogueVectorTests {

    typealias Citation = StickerRevisionCombinationVectorTests.ManifestCitation

    struct ExpectedDocument: Decodable, Sendable {
        let lang: String
        let categories: [String: String]
        let packs: [String: StickerCatalogueLanguageDocument.Pack]
        let titles: [String: String]
        let keywords: [String: [String]]
    }

    struct CatalogueVector: Decodable, Sendable {
        struct Expected: Decodable, Sendable {
            let core: StickerCatalogueCore
            let docs: [ExpectedDocument]
        }
        let label: String
        let manifests: [Citation]
        let lexicons: [String]
        let expected: Expected
        enum CodingKeys: String, CodingKey { case label = "_label", manifests, lexicons, expected }
    }

    struct IdsVector: Decodable, Sendable {
        let label: String
        let manifests: [Citation]
        let expected: [String]
        enum CodingKeys: String, CodingKey { case label = "_label", manifests, expected }
    }

    struct CategoriesVector: Decodable, Sendable {
        struct Expected: Decodable, Sendable {
            let of: [String: String]
            let labels: [String: [String: String]]
        }
        let label: String
        let manifests: [Citation]
        let lexicons: [String]
        let expected: Expected
        enum CodingKeys: String, CodingKey { case label = "_label", manifests, lexicons, expected }
    }

    struct MomentCase: Decodable, Sendable {
        let label: String
        let reading: StickerMomentReading
        let expected: [String]
        enum CodingKeys: String, CodingKey { case label = "_label", reading, expected }
    }

    struct Semantics: Decodable, Sendable {
        let id: String
        let lang: String
    }

    struct SearchCase: Decodable, Sendable {
        let label: String
        let search: String?
        let suggest: String?
        let packs: [String]?
        let semantics: Semantics?
        let expected: StickerJSONValue
        enum CodingKeys: String, CodingKey { case label = "_label", search, suggest, packs, semantics, expected }
    }

    struct SearchVector: Decodable, Sendable {
        let label: String
        let manifests: [Citation]
        let lexicons: [String]
        let cases: [SearchCase]
        enum CodingKeys: String, CodingKey { case label = "_label", manifests, lexicons, cases }
    }

    struct File: Decodable, Sendable {
        let lexicons: [String: [String: StickerCatalogueLanguageDocument.Mood]]
        let manifests: [String: StickerJSONValue]
        let catalogue: [CatalogueVector]
        let ids: [IdsVector]
        let categories: [CategoriesVector]
        let moment: StickerRevisionCombinationVectorTests.Group<MomentCase>
        let search: [SearchVector]

        var combinationsFile: StickerRevisionCombinationVectorTests.File {
            get throws { try StickerRevisionCombinationVectorTests.file() }
        }
    }

    static func file() throws -> File {
        try JSONDecoder().decode(File.self, from: Data(contentsOf: StickerRevisionCombinationVectorTests.fileURL))
    }

    static func revisions(_ citations: [Citation], in file: File) throws -> [StickerPackRevision] {
        try StickerRevisionCombinationVectorTests.revisions(citations, in: try file.combinationsFile)
    }

    static func lexicons(_ langs: [String], in file: File) -> [StickerMoodLexicon] {
        langs.map { StickerMoodLexicon(lang: $0, moods: file.lexicons[$0] ?? [:]) }
    }

    @Test("le cœur et les documents de chaque langue")
    func catalogue() throws {
        let file = try Self.file()
        #expect(!file.catalogue.isEmpty)
        for vector in file.catalogue {
            let catalogue = StickerRevisionCatalogue.catalogue(
                of: try Self.revisions(vector.manifests, in: file), lexicons: Self.lexicons(vector.lexicons, in: file))
            #expect(catalogue.core == vector.expected.core, "\(vector.label)")
            #expect(catalogue.documents.map(\.lang) == vector.expected.docs.map(\.lang), "\(vector.label)")
            for (document, expected) in zip(catalogue.documents, vector.expected.docs) {
                #expect(document.categories == expected.categories, "\(vector.label) — \(expected.lang)")
                #expect(document.packs == expected.packs, "\(vector.label) — \(expected.lang)")
                #expect(document.titles == expected.titles, "\(vector.label) — \(expected.lang)")
                #expect(document.keywords == expected.keywords, "\(vector.label) — \(expected.lang)")
                #expect(document.moods == (file.lexicons[expected.lang] ?? [:]), "\(vector.label) — \(expected.lang)")
            }
        }
    }

    @Test("les identités des entrées, une version par pack")
    func ids() throws {
        let file = try Self.file()
        for vector in file.ids {
            let catalogue = StickerRevisionCatalogue.catalogue(of: try Self.revisions(vector.manifests, in: file), lexicons: [])
            #expect(catalogue.core.stickers.map(\.id) == vector.expected, "\(vector.label)")
        }
    }

    @Test("la catégorie de chaque entrée appartient à son éditeur")
    func categories() throws {
        let file = try Self.file()
        for vector in file.categories {
            let catalogue = StickerRevisionCatalogue.catalogue(
                of: try Self.revisions(vector.manifests, in: file), lexicons: Self.lexicons(vector.lexicons, in: file))
            let of = Dictionary(uniqueKeysWithValues: catalogue.core.stickers.map { ($0.id, $0.category) })
            #expect(of == vector.expected.of, "\(vector.label)")
            for document in catalogue.documents {
                #expect(document.categories == vector.expected.labels[document.lang], "\(vector.label) — \(document.lang)")
            }
        }
    }

    @Test("le moment lit les entrées des manifestes")
    func moment() throws {
        let file = try Self.file()
        let catalogue = StickerRevisionCatalogue.catalogue(of: try Self.revisions(file.moment.manifests, in: file), lexicons: [])
        for vector in file.moment.cases {
            let now = StickerMoment.now(catalogue.core.stickers, reading: vector.reading).map(\.id)
            #expect(now == vector.expected, "\(vector.label)")
        }
    }

    @Test("la recherche, la suggestion et la fiche lisent les manifestes")
    func search() throws {
        let file = try Self.file()
        for vector in file.search {
            let index = StickerRevisionCatalogue.searchIndex(
                of: try Self.revisions(vector.manifests, in: file), lexicons: Self.lexicons(vector.lexicons, in: file))
            for item in vector.cases {
                let options = StickerQueryOptions(packs: item.packs.map(Set.init))
                if let query = item.search {
                    let found = index.search(query, options: options).map { StickerJSONValue.string($0.entry.id) }
                    #expect(StickerJSONValue.array(found) == item.expected, "\(vector.label) — \(item.label)")
                } else if let message = item.suggest {
                    let found = index.suggestions(for: message, options: options).map { StickerJSONValue.string($0.entry.id) }
                    #expect(StickerJSONValue.array(found) == item.expected, "\(vector.label) — \(item.label)")
                } else if let semantics = item.semantics {
                    let view = try #require(index.semantics(of: semantics.id, in: semantics.lang), "\(item.label)")
                    let data = try JSONEncoder().encode(item.expected)
                    #expect(view == (try JSONDecoder().decode(StickerSemanticsView.self, from: data)), "\(vector.label) — \(item.label)")
                } else {
                    Issue.record("cas sans requête : \(item.label)")
                }
            }
        }
    }
}
