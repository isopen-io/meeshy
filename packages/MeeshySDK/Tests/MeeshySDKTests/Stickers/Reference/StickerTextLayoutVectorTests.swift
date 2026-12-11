import Foundation
import Testing
@testable import MeeshySDK

/// **La mise en page d'une zone de texte rejoue les vecteurs COMMUNS (#23141, #23144)** —
/// `packages/shared/fixtures/sticker-text-layout/sticker-text-layout.vectors.json`, dont le README écrit la
/// définition que chaque miroir suit à la lettre.
@Suite("StickerTextLayout — les vecteurs partagés de la mise en page")
struct StickerTextLayoutVectorTests {

    static let path = "packages/shared/fixtures/sticker-text-layout/sticker-text-layout.vectors.json"

    struct Advances: Decodable, Sendable {
        let space, narrow, wide, fullWidth, capital, other: Double
    }

    struct Marks: Decodable, Sendable {
        let ltr, rtl: [String]
    }

    struct Isolates: Decodable, Sendable {
        let open: [String]
        let close: String
    }

    struct Constants: Decodable, Sendable {
        let lineHeight: Double
        let ellipsis: String
        let weights: [String: Double]
        let advances: Advances
        let fullWidthFrom: String
        let narrow, wide, spaces: [String]
        let clusterExtenders, clusterJoiners, ideographic, rtlRanges: [[String]]
        let directionMarks: Marks
        let isolates: Isolates
    }

    struct Zone: Decodable, Sendable, StickerTextFrame {
        let box: StickerTextBox
        let maxLines: Int
        let minFontSize: Int
        let maxFontSize: Int
        let weight: StickerTextWeight
    }

    struct LayoutVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let text: String
        let zone: Zone
        let expected: StickerTextLayout
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", text, zone, expected }
    }

    struct ClusterVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let text: String
        let expected: [String]
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", text, expected }
    }

    struct DirectionVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let text: String
        let expected: StickerTextDirection
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", text, expected }
    }

    struct File: Decodable, Sendable {
        let constants: Constants
        let layouts: [LayoutVector]
        let clusters: [ClusterVector]
        let directions: [DirectionVector]
    }

    static let loaded: File? = try? StickerReferenceFixtures.decode(File.self, from: path)
    static let layouts = loaded?.layouts ?? []
    static let clusterVectors = loaded?.clusters ?? []
    static let directions = loaded?.directions ?? []

    @Test("le fichier est lu en entier")
    func theFileIsReadWhole() throws {
        let file = try StickerReferenceFixtures.decode(File.self, from: Self.path)
        #expect(file.layouts.count >= 65 && file.clusters.count >= 19 && file.directions.count >= 32)
        #expect(file.layouts.contains { $0.expected.direction == .rtl })
        #expect(file.layouts.contains { $0.expected.truncated })
    }

    // MARK: - Les tables

    @Test("les mesures sont celles de la loi")
    func metrics() throws {
        let constants = try #require(Self.loaded?.constants)
        #expect(StickerTextMetrics.lineHeight == constants.lineHeight)
        #expect(StickerTextMetrics.ellipsis == constants.ellipsis)
        let weights = Dictionary(uniqueKeysWithValues: StickerTextWeight.allCases.map { ($0.rawValue, $0.factor) })
        #expect(weights == constants.weights)
        let advance = StickerTextMetrics.advance(of:)
        #expect(advance(" ") == constants.advances.space)
        #expect(advance("i") == constants.advances.narrow)
        #expect(advance("M") == constants.advances.wide)
        #expect(advance("\u{2E80}") == constants.advances.fullWidth)
        #expect(advance("A") == constants.advances.capital)
        #expect(advance("a") == constants.advances.other)
        #expect(UInt32(constants.fullWidthFrom, radix: 16) == StickerTextMetrics.fullWidthFrom)
        #expect(Set(constants.narrow.flatMap { $0.unicodeScalars.map(\.value) }) == StickerTextMetrics.narrow)
        #expect(Set(constants.wide.flatMap { $0.unicodeScalars.map(\.value) }) == StickerTextMetrics.wide)
    }

    @Test("les espaces, les grappes, les idéogrammes et le sens lisent les tables de la loi")
    func tables() throws {
        let constants = try #require(Self.loaded?.constants)
        let ranges = StickerReferenceFixtures.ranges
        let points = StickerReferenceFixtures.points
        #expect(points(constants.spaces) == StickerTextMetrics.spaces)
        #expect(ranges(constants.clusterExtenders) == StickerTextMetrics.clusterExtenders)
        #expect(ranges(constants.clusterJoiners) == StickerTextMetrics.clusterJoiners)
        #expect(ranges(constants.ideographic) == StickerTextMetrics.ideographic)
        #expect(ranges(constants.rtlRanges) == StickerTextMetrics.rtlRanges)
        #expect(points(constants.directionMarks.ltr) == StickerTextMetrics.ltrMarks)
        #expect(points(constants.directionMarks.rtl) == StickerTextMetrics.rtlMarks)
        #expect(points(constants.isolates.open) == StickerTextMetrics.isolateOpeners)
        #expect(UInt32(constants.isolates.close, radix: 16) == StickerTextMetrics.isolateCloser)
    }

    // MARK: - Les vecteurs

    @Test("mise en page d'un texte dans sa zone", arguments: StickerTextLayoutVectorTests.layouts)
    func layout(_ vector: LayoutVector) {
        #expect(StickerTextLayout.layout(vector.text, in: vector.zone) == vector.expected)
        #expect(StickerTextLayout.fit(vector.text, in: vector.zone) == (vector.expected.truncated ? nil : vector.expected))
    }

    @Test("les grappes d'un texte", arguments: StickerTextLayoutVectorTests.clusterVectors)
    func clusters(_ vector: ClusterVector) {
        #expect(StickerTextMetrics.clusters(of: vector.text) == vector.expected)
    }

    @Test("le sens d'un texte", arguments: StickerTextLayoutVectorTests.directions)
    func direction(_ vector: DirectionVector) {
        #expect(StickerTextMetrics.direction(of: vector.text) == vector.expected)
    }

    // MARK: - La zone d'un item de pack

    @Test("une zone d'item se met en page comme la zone du vecteur qui a sa géométrie")
    func packZoneLaysOutLikeTheVectorZone() throws {
        let vector = try #require(Self.layouts.first { $0.expected.lines.count > 1 })
        let zone = StickerPackTextZone(slot: "prenom", label: "Prénom", box: vector.zone.box, defaultText: "Mia",
                                       maxLength: 60, maxLines: vector.zone.maxLines, minFontSize: vector.zone.minFontSize,
                                       maxFontSize: vector.zone.maxFontSize, color: "#1c1941", weight: vector.zone.weight,
                                       align: .center)
        #expect(StickerTextLayout.layout(vector.text, in: zone) == vector.expected)
    }
}
