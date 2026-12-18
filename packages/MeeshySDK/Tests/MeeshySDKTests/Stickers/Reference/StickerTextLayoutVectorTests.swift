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

    struct ZoneFontAdvances: Decodable, Sendable, Equatable {
        let space, narrow, wide, capital, small, symbol: Double
    }

    struct ZoneFont: Decodable, Sendable, Equatable {
        let file: String
        let weight: Double?
        let advances: ZoneFontAdvances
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
        let zoneFontWide: [String]
        let zoneFontCapitals, zoneFontSmalls, zoneFontSymbols: [[String]]
        let zoneFonts: [String: ZoneFont]
    }

    struct Zone: Decodable, Sendable, StickerTextFrame {
        let box: StickerTextBox
        let maxLines: Int
        let minFontSize: Int
        let maxFontSize: Int
        let weight: StickerTextWeight
        let font: String?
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

    // MARK: - Les polices de zone (#23530)

    @Test("les polices de zone sont la table des vecteurs")
    func zoneFonts() throws {
        let constants = try #require(Self.loaded?.constants)
        let mirrored = StickerZoneFonts.table.mapValues { font in
            ZoneFont(file: font.file, weight: font.weight,
                     advances: ZoneFontAdvances(space: font.advances.space, narrow: font.advances.narrow, wide: font.advances.wide,
                                                capital: font.advances.capital, small: font.advances.small, symbol: font.advances.symbol))
        }
        #expect(mirrored == constants.zoneFonts)
    }

    @Test("la classe et la chasse de chaque point de code jusqu'aux pleins carrés, dans chaque police de zone")
    func zoneFontAdvances() throws {
        let constants = try #require(Self.loaded?.constants)
        let ranges = StickerReferenceFixtures.ranges
        let wide = Set(constants.zoneFontWide.flatMap { $0.unicodeScalars.map(\.value) })
        let expectedClass = { (scalar: Unicode.Scalar) -> StickerZoneGlyphClass? in
            let code = scalar.value
            if code == 0x20 { return .space }
            if StickerTextMetrics.narrow.contains(code) { return .narrow }
            if StickerTextMetrics.wide.contains(code) || wide.contains(code) { return .wide }
            if ranges(constants.zoneFontCapitals).contains(where: { $0.contains(code) }) { return .capital }
            if ranges(constants.zoneFontSmalls).contains(where: { $0.contains(code) }) { return .small }
            return ranges(constants.zoneFontSymbols).contains(where: { $0.contains(code) }) ? .symbol : nil
        }
        let scalars = (0...UInt32(0x2E80)).compactMap(Unicode.Scalar.init)
        #expect(scalars.filter { StickerTextMetrics.zoneGlyphClass(of: $0) != expectedClass($0) }.isEmpty)
        for (id, font) in constants.zoneFonts {
            let table = [StickerZoneGlyphClass.space: font.advances.space, .narrow: font.advances.narrow, .wide: font.advances.wide,
                         .capital: font.advances.capital, .small: font.advances.small, .symbol: font.advances.symbol]
            let wrong = scalars.filter { scalar in
                let expected = expectedClass(scalar).flatMap { table[$0] } ?? StickerTextMetrics.advance(of: scalar)
                return StickerTextMetrics.advance(of: scalar, in: id) != expected
            }
            #expect(wrong.isEmpty, "\(id)")
        }
        #expect(StickerTextMetrics.advance(of: "i", in: "comic-sans") == StickerTextMetrics.advance(of: "i"))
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
