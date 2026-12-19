import Foundation
import Testing
@testable import MeeshySDK

/// **La graine du visuel Imager d'une publication sans média rejoue les vecteurs PARTAGÉS** (#21166, #21165) —
/// `packages/shared/fixtures/publication-visual-seed.vectors.json`, générés par la loi TS
/// (`packages/shared/utils/publication-visual-seed.ts`) et rejoués par le web, Android et la passerelle :
/// la même publication se peint pareil partout.
struct PublicationVisualSeedVectorTests {

    private struct Seed: Decodable {
        let palette: String
        let paletteIndex: Int
        let typeface: String
        let tilt: String
        let alignment: String
        let motif: String
    }

    private struct Vector: Decodable {
        let id: String
        let hash: UInt32
        let seed: Seed
    }

    private struct VectorFile: Decodable {
        let palettes: [String]
        let typefaces: [String]
        let tilts: [String]
        let tiltDegrees: [String: Double]
        let alignments: [String]
        let motifs: [String]
        let vectors: [Vector]
    }

    private static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/publication-visual-seed.vectors.json")
    }()

    private static func load() throws -> VectorFile {
        try JSONDecoder().decode(VectorFile.self, from: Data(contentsOf: fileURL))
    }

    @Test func catalogs_areTheSharedOnes_inTheSameOrder() throws {
        let file = try Self.load()
        #expect(MessageCardPaletteID.allCases.map(\.rawValue) == file.palettes)
        #expect(MessageCardTypefaceID.allCases.map(\.rawValue) == file.typefaces)
        #expect(PublicationVisualSeed.Tilt.allCases.map(\.rawValue) == file.tilts)
        #expect(PublicationVisualSeed.Alignment.allCases.map(\.rawValue) == file.alignments)
        #expect(PublicationVisualSeed.Motif.allCases.map(\.rawValue) == file.motifs)
        for tilt in PublicationVisualSeed.Tilt.allCases {
            #expect(tilt.degrees == file.tiltDegrees[tilt.rawValue], "\(tilt)")
        }
    }

    @Test func fnv1a32_everySharedVector_isTheUnsignedHash() throws {
        let file = try Self.load()
        #expect(!file.vectors.isEmpty)
        for vector in file.vectors {
            #expect(PublicationVisualSeed.fnv1a32(vector.id) == vector.hash, "\(vector.id)")
        }
    }

    @Test func seed_everySharedVector_isWhatTheSwiftLawAnswers() throws {
        let file = try Self.load()
        for vector in file.vectors {
            let seed = PublicationVisualSeed(publicationId: vector.id)
            #expect(seed.palette.rawValue == vector.seed.palette, "\(vector.id)")
            #expect(seed.paletteIndex == vector.seed.paletteIndex, "\(vector.id)")
            #expect(seed.typeface.rawValue == vector.seed.typeface, "\(vector.id)")
            #expect(seed.tilt.rawValue == vector.seed.tilt, "\(vector.id)")
            #expect(seed.alignment.rawValue == vector.seed.alignment, "\(vector.id)")
            #expect(seed.motif.rawValue == vector.seed.motif, "\(vector.id)")
        }
    }

    @Test func seed_isStable_acrossCalls() {
        #expect(PublicationVisualSeed(publicationId: "674b1f0e9c3a2d0012ab34cd") == PublicationVisualSeed(publicationId: "674b1f0e9c3a2d0012ab34cd"))
    }
}
