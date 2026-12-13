import Foundation
import Testing
@testable import MeeshySDK

/// **Le manifeste d'une version de pack rejoue les vecteurs COMMUNS (#23141, #23143)** —
/// `packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json`. Le juge du format
/// rend la même copie que `readStickerPackRevision`, ou les mêmes problèmes.
@Suite("StickerPackRevision — les vecteurs partagés du manifeste")
struct StickerPackRevisionVectorTests {

    static let path = "packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json"

    struct Problem: Decodable, Hashable, Sendable, Comparable {
        let path: String
        let code: String

        static func < (lhs: Problem, rhs: Problem) -> Bool {
            (lhs.path, lhs.code) < (rhs.path, rhs.code)
        }
    }

    struct Expected: Decodable, Sendable {
        let ok: Bool
        let revision: StickerJSONValue?
        let problems: [Problem]?
    }

    /// L'entrée est `input` quand la clé est présente, MÊME nulle ; sinon `base` modifiée par `patch`.
    struct Vector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let input: StickerJSONValue?
        let patch: [StickerJSONPatch]
        let expected: Expected
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey { case label = "_label", input, patch, expected }

        init(from decoder: any Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            label = try values.decode(String.self, forKey: .label)
            input = values.contains(.input) ? try values.decode(StickerJSONValue.self, forKey: .input) : nil
            patch = try values.decodeIfPresent([StickerJSONPatch].self, forKey: .patch) ?? []
            expected = try values.decode(Expected.self, forKey: .expected)
        }

        func manifest(from base: StickerJSONValue) -> StickerJSONValue {
            input ?? patch.reduce(base) { manifest, operation in operation.applied(to: manifest) }
        }
    }

    struct Capacity: Decodable, Sendable {
        let manifest: [String: StickerJSONValue]
        let item: [String: StickerJSONValue]

        func manifest(items count: Int) -> StickerJSONValue {
            let items = (0..<max(0, count)).map { index -> StickerJSONValue in
                .object(item.merging(["key": .string("k-\(index)")]) { _, key in key })
            }
            return .object(manifest.merging(["items": .array(items)]) { _, items in items })
        }
    }

    struct Variant: Decodable, Sendable {
        let lang: String
        let format: StickerAssetFormat
        let sha256: String
        let bytes: Int
    }

    struct AssetPathVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let variant: Variant
        let expected: String
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", variant, expected }
    }

    struct TextTable: Decodable, Sendable { let whitespace: [[String]] }

    struct File: Decodable, Sendable {
        let limits: [String: Int]
        let assetMaxBytes: [String: Int]
        let text: TextTable
        let reservedSlugs: [String]
        let base: StickerJSONValue
        let read: [Vector]
        let order: [Vector]
        let capacity: Capacity
        let assetPath: [AssetPathVector]
    }

    static let loaded: File? = try? StickerReferenceFixtures.decode(File.self, from: path)
    static let reads = loaded?.read ?? []
    static let orders = loaded?.order ?? []
    static let assetPaths = loaded?.assetPath ?? []

    @Test("le fichier est lu en entier")
    func theFileIsReadWhole() throws {
        let file = try StickerReferenceFixtures.decode(File.self, from: Self.path)
        #expect(file.read.count >= 178 && file.order.count >= 21 && file.assetPath.count >= 2)
        #expect(file.read.contains { $0.input == .null })
    }

    // MARK: - Les tables

    @Test("les plafonds sont ceux de STICKER_PACK_REVISION_LIMITS")
    func limits() throws {
        let file = try #require(Self.loaded)
        typealias L = StickerPackRevisionLimits
        let mirrored: [String: Int] = [
            "maxRev": L.maxRev, "maxPackSlugLength": L.maxPackSlugLength,
            "maxPublisherSlugLength": L.maxPublisherSlugLength, "maxPublisherNameLength": L.maxPublisherNameLength,
            "maxNameLength": L.maxNameLength, "maxDescriptionLength": L.maxDescriptionLength, "maxPrice": L.maxPrice,
            "maxCategories": L.maxCategories, "maxCategoryKeyLength": L.maxCategoryKeyLength,
            "maxCategoryLabelLength": L.maxCategoryLabelLength, "minItems": L.minItems, "maxItems": L.maxItems,
            "maxKeyLength": L.maxKeyLength, "maxTitleLength": L.maxTitleLength, "maxAltLength": L.maxAltLength,
            "maxKeywords": L.maxKeywords, "maxKeywordLength": L.maxKeywordLength, "maxVariants": L.maxVariants,
            "maxVariantBytes": L.maxVariantBytes, "maxZones": L.maxZones, "canvas": L.canvas, "minZoneEdge": L.minZoneEdge,
            "maxZoneRotation": L.maxZoneRotation, "maxZoneFontLength": L.maxZoneFontLength, "maxZoneLabelLength": L.maxZoneLabelLength, "maxSlotLength": L.maxSlotLength,
            "maxZoneTextLength": L.maxZoneTextLength, "maxZoneLines": L.maxZoneLines, "minFontSize": L.minFontSize,
            "maxFontSize": L.maxFontSize, "maxCombinations": L.maxCombinations,
            "maxCombinationKeyLength": L.maxCombinationKeyLength,
        ]
        #expect(mirrored == file.limits)
    }

    @Test("le poids au plus d'un actif, les espaces d'un bord et les slugs réservés")
    func tables() throws {
        let file = try #require(Self.loaded)
        let weights = Dictionary(uniqueKeysWithValues: StickerAssetFormat.allCases.map { ($0.rawValue, $0.maxBytes) })
        #expect(weights == file.assetMaxBytes)
        #expect(StickerReferenceFixtures.ranges(file.text.whitespace) == StickerPackRevisionLimits.textWhitespace)
        #expect(StickerPackRevisionLimits.reservedSlugs == file.reservedSlugs)
    }

    @Test("les humeurs sont celles de STICKER_MOODS, dans leur ordre")
    func moods() throws {
        let source = try String(contentsOf: StickerReferenceFixtures.url("packages/shared/types/sticker-catalogue.ts"), encoding: .utf8)
        let declaration = try #require(source.range(of: "export const STICKER_MOODS = ["))
        let end = try #require(source.range(of: "] as const;", range: declaration.upperBound..<source.endIndex))
        let moods = source[declaration.upperBound..<end.lowerBound]
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "'")) }
            .filter { !$0.isEmpty }
        #expect(StickerMood.allCases.map(\.rawValue) == moods)
    }

    // MARK: - Les vecteurs

    @Test("lecture d'un manifeste", arguments: StickerPackRevisionVectorTests.reads)
    func read(_ vector: Vector) throws {
        try expect(vector)
    }

    @Test("plusieurs invariants violés, dans l'ordre fixe", arguments: StickerPackRevisionVectorTests.orders)
    func order(_ vector: Vector) throws {
        try expect(vector)
    }

    @Test("un manifeste porte de minItems à maxItems items, et un de trop n'est pas parcouru")
    func capacity() throws {
        let file = try #require(Self.loaded)
        let refused = [StickerPackRevisionProblem(path: "items", code: .invalid)]
        #expect(StickerPackRevision.read(file.capacity.manifest(items: file.limits["minItems"] ?? 0)).revision != nil)
        #expect(StickerPackRevision.read(file.capacity.manifest(items: file.limits["maxItems"] ?? 0)).revision != nil)
        #expect(StickerPackRevision.read(file.capacity.manifest(items: (file.limits["maxItems"] ?? 0) + 1)).problems == refused)
        #expect(StickerPackRevision.read(file.capacity.manifest(items: (file.limits["minItems"] ?? 0) - 1)).problems == refused)
    }

    @Test("l'adresse d'un actif", arguments: StickerPackRevisionVectorTests.assetPaths)
    func assetPath(_ vector: AssetPathVector) {
        let variant = StickerPackVariant(lang: vector.variant.lang, format: vector.variant.format,
                                         sha256: vector.variant.sha256, bytes: vector.variant.bytes)
        #expect(variant.assetPath == vector.expected)
        #expect(vector.expected.hasSuffix("/" + variant.assetFile))
    }

    private func expect(_ vector: Vector) throws {
        let base = try #require(Self.loaded?.base)
        let reading = StickerPackRevision.read(vector.manifest(from: base))
        guard vector.expected.ok else {
            let expected = vector.expected.problems ?? []
            let problems = reading.problems.map { Problem(path: $0.path, code: $0.code.rawValue) }
            let shapeOnly = expected.allSatisfy { $0.code == StickerPackRevisionProblem.Code.invalid.rawValue }
            #expect(reading.revision == nil)
            #expect(shapeOnly ? problems.sorted() == expected.sorted() : problems == expected)
            return
        }
        let revision = try #require(reading.revision, "refusé : \(reading.problems)")
        #expect(try StickerReferenceFixtures.json(revision) == vector.expected.revision)
        let reread = try JSONDecoder().decode(StickerPackRevision.self, from: JSONEncoder().encode(revision))
        #expect(reread == revision)
    }
}
