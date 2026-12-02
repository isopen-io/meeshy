import Foundation
import Testing
@testable import MeeshySDK

/// **L'accent posé sur un média rejoue les vecteurs PARTAGÉS** (#21166, #21165) —
/// `packages/shared/fixtures/accent-on-media.vectors.json`, générés par `accentOnMedia`
/// (`packages/shared/utils/accent-on-media.ts`) : le liseré d'un like, d'un favori ou d'une vue déjà faits
/// tient 3:1 contre le blanc de la face, avec la même teinte sur les trois plateformes.
struct AccentOnMediaVectorTests {

    private struct Vector: Decodable {
        let input: String
        let output: String
    }

    private struct VectorFile: Decodable {
        let minContrast: Double
        let step: Double
        let vectors: [Vector]
    }

    private static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/accent-on-media.vectors.json")
    }()

    private static func load() throws -> VectorFile {
        try JSONDecoder().decode(VectorFile.self, from: Data(contentsOf: fileURL))
    }

    @Test func constants_areTheSharedOnes() throws {
        let file = try Self.load()
        #expect(AccentOnMedia.minimumContrast == file.minContrast)
        #expect(AccentOnMedia.step == file.step)
    }

    @Test func hex_everySharedVector_isWhatTheSwiftLawAnswers() throws {
        let file = try Self.load()
        #expect(!file.vectors.isEmpty)
        for vector in file.vectors {
            #expect(AccentOnMedia.hex(vector.input) == vector.output, "\(vector.input)")
        }
    }

    @Test func hex_invalidInput_isBlack() {
        #expect(AccentOnMedia.hex("not a colour") == "#000000")
        #expect(AccentOnMedia.hex("#12345") == "#000000")
    }
}
