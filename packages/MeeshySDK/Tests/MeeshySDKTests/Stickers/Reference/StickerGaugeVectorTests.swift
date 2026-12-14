import Foundation
import Testing
@testable import MeeshySDK

/// **Les jauges d'un Instant rejouent les vecteurs COMMUNS (#23532)** —
/// `packages/shared/fixtures/sticker-gauge/sticker-gauge.vectors.json`, écrits à la main d'après la loi de
/// `packages/shared/types/sticker-gauge.ts`, que `__tests__/sticker-gauge.vectors.test.ts` rejoue côté web.
@Suite("StickerValueGauge — les vecteurs partagés des jauges")
struct StickerGaugeVectorTests {

    static let path = "packages/shared/fixtures/sticker-gauge/sticker-gauge.vectors.json"

    struct Format: Decodable, Sendable {
        let tolerance: Double
    }

    struct ValueVector: Decodable, Sendable {
        let _label: String
        let reading: StickerGaugeReading
        let text: String
        let expected: Double?
    }

    struct FractionVector: Decodable, Sendable {
        let _label: String
        let gauge: StickerJSONValue
        let text: String
        let expected: Double?
    }

    struct ShapeVector: Decodable, Sendable {
        let _label: String
        let gauge: StickerJSONValue
        let fraction: Double
        let expected: [StickerJSONValue]
    }

    struct File: Decodable, Sendable {
        let format: Format
        let values: [ValueVector]
        let fractions: [FractionVector]
        let shapes: [ShapeVector]

        private enum CodingKeys: String, CodingKey {
            case format = "$format", values, fractions, shapes
        }
    }

    static func file() throws -> File {
        try StickerReferenceFixtures.decode(File.self, from: path)
    }

    static func gauge(_ value: StickerJSONValue) throws -> StickerValueGauge {
        try #require(StickerValueGauge(json: value), "jauge des vecteurs illisible")
    }

    @Test("la valeur qu'un texte dit")
    func values() throws {
        let file = try Self.file()
        #expect(!file.values.isEmpty)
        for vector in file.values {
            let value = StickerValueGauge.value(vector.reading, in: vector.text)
            #expect(Self.close(value, vector.expected, tolerance: file.format.tolerance), "\(vector._label) : \(String(describing: value))")
        }
    }

    @Test("la fraction qu'une jauge peint")
    func fractions() throws {
        let file = try Self.file()
        #expect(!file.fractions.isEmpty)
        for vector in file.fractions {
            let fraction = try Self.gauge(vector.gauge).fraction(for: vector.text)
            #expect(Self.close(fraction, vector.expected, tolerance: file.format.tolerance), "\(vector._label) : \(String(describing: fraction))")
        }
    }

    @Test("les pièces posées à une fraction")
    func shapes() throws {
        let file = try Self.file()
        #expect(!file.shapes.isEmpty)
        for vector in file.shapes {
            let shapes = try Self.gauge(vector.gauge).shapes(at: vector.fraction).map(Self.json)
            #expect(shapes.count == vector.expected.count, "\(vector._label)")
            for (shape, expected) in zip(shapes, vector.expected) {
                #expect(Self.close(shape, expected, tolerance: file.format.tolerance), "\(vector._label) : \(shape)")
            }
        }
    }

    // MARK: - Comparer

    static func close(_ actual: Double?, _ expected: Double?, tolerance: Double) -> Bool {
        switch (actual, expected) {
        case (nil, nil): return true
        case let (actual?, expected?): return abs(actual - expected) <= tolerance
        default: return false
        }
    }

    static func close(_ actual: StickerJSONValue, _ expected: StickerJSONValue, tolerance: Double) -> Bool {
        switch (actual, expected) {
        case let (.number(a), .number(e)):
            return abs(a - e) <= tolerance
        case let (.object(a), .object(e)):
            return Set(a.keys) == Set(e.keys) && e.allSatisfy { key, value in a[key].map { close($0, value, tolerance: tolerance) } ?? false }
        default:
            return actual == expected
        }
    }

    static func json(_ shape: StickerGaugeShape) -> StickerJSONValue {
        func number(_ value: Double) -> StickerJSONValue { .number(value) }
        func paint(_ value: StickerGaugePaint) -> StickerJSONValue { (try? StickerReferenceFixtures.json(value)) ?? .null }
        switch shape {
        case let .arc(cx, cy, r, from, to, width, cap, painted, opacity):
            return .object(["kind": .string("arc"), "cx": number(cx), "cy": number(cy), "r": number(r), "from": number(from),
                            "to": number(to), "width": number(width), "cap": .string(cap.rawValue), "paint": paint(painted),
                            "opacity": number(opacity)])
        case let .bar(x, y, width, height, radius, painted, opacity):
            return .object(["kind": .string("barre"), "x": number(x), "y": number(y), "width": number(width),
                            "height": number(height), "radius": number(radius), "paint": paint(painted), "opacity": number(opacity)])
        case let .needle(x1, y1, x2, y2, width, cap, painted, opacity):
            return .object(["kind": .string("aiguille"), "x1": number(x1), "y1": number(y1), "x2": number(x2), "y2": number(y2),
                            "width": number(width), "cap": .string(cap.rawValue), "paint": paint(painted), "opacity": number(opacity)])
        case let .knob(cx, cy, r, fill, stroke, strokeWidth):
            return .object(["kind": .string("bouton"), "cx": number(cx), "cy": number(cy), "r": number(r), "fill": .string(fill),
                            "stroke": stroke.map(StickerJSONValue.string) ?? .null, "strokeWidth": number(strokeWidth)])
        }
    }
}
