import Foundation
import Testing
@testable import MeeshySDK

/// **La loi de taille des stickers rejoue le fichier de vecteurs COMMUN
/// (#22875)** — `packages/shared/fixtures/sticker-size/sticker-size.vectors.json`,
/// que la loi TypeScript (`stickerDisplaySide`) rejoue telle quelle.
@Suite("StickerSizeLaw — les vecteurs partagés avec le web")
struct StickerSizeVectorTests {

    struct Vector: Decodable, Sendable, CustomTestStringConvertible {
        struct Input: Decodable, Sendable {
            let gauge: StickerGauge?
            let fused: Bool
            let conversationWidth: Double
            let unit: Double?
        }

        let label: String
        let input: Input
        let expected: Double
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    private struct File: Decodable {
        let cases: [Vector]
    }

    static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/sticker-size/sticker-size.vectors.json")
    }()

    private static func file() throws -> File {
        try JSONDecoder().decode(File.self, from: Data(contentsOf: fileURL))
    }

    /// Un fichier illisible rend une liste vide, et `fileIsReadAndCoversEveryGauge` rougit à sa place.
    static let vectors: [Vector] = (try? file().cases) ?? []

    private static func side(of input: Vector.Input) -> Double {
        guard let unit = input.unit else {
            return StickerSizeLaw.side(gauge: input.gauge, fused: input.fused, conversationWidth: input.conversationWidth)
        }
        return StickerSizeLaw.side(gauge: input.gauge, fused: input.fused, conversationWidth: input.conversationWidth, unit: unit)
    }

    @Test("le fichier de vecteurs est lu, et couvre chaque gabarit, la fusion et l'écran étroit")
    func fileIsReadAndCoversEveryGauge() throws {
        let cases = try Self.file().cases
        #expect(cases.count >= 18)
        #expect(Set(cases.compactMap(\.input.gauge)) == Set(StickerGauge.allCases))
        #expect(cases.contains { $0.input.gauge == nil })
        #expect(cases.contains { $0.input.fused })
        #expect(cases.contains { $0.input.conversationWidth < 359 })
    }

    @Test("chaque vecteur partagé rend le côté du sticker", arguments: StickerSizeVectorTests.vectors)
    func eachVector(_ vector: Vector) {
        #expect(Self.side(of: vector.input) == vector.expected)
    }

    @Test("la fusion est plus grande que tout autre sticker, à toute largeur")
    func fusionIsTheLargestAtEveryWidth() {
        for width in [120.0, 240, 320, 358, 359, 375, 390, 430, 768, 1024, 1366] {
            let fusion = StickerSizeLaw.side(gauge: nil, fused: true, conversationWidth: width)
            for gauge in StickerGauge.allCases {
                #expect(fusion > StickerSizeLaw.side(gauge: gauge, fused: false, conversationWidth: width))
            }
        }
    }

    @Test("une largeur ou une unité qui n'est pas un nombre positif rend zéro")
    func degenerateInputsRenderZero() {
        #expect(StickerSizeLaw.side(gauge: nil, fused: false, conversationWidth: .nan) == 0)
        #expect(StickerSizeLaw.side(gauge: nil, fused: false, conversationWidth: -1) == 0)
        #expect(StickerSizeLaw.side(gauge: nil, fused: true, conversationWidth: 430, unit: .nan) == 0)
        #expect(StickerSizeLaw.side(gauge: nil, fused: true, conversationWidth: 430, unit: .infinity) == 0)
        #expect(StickerSizeLaw.side(gauge: nil, fused: true, conversationWidth: .infinity) == 280)
    }
}
