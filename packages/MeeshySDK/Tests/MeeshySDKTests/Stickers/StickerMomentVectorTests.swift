import Foundation
import Testing
@testable import MeeshySDK

/// **Le sticker du moment rejoue le fichier de vecteurs COMMUN (#23125)** —
/// `packages/shared/fixtures/sticker-moment/sticker-moment.vectors.json`, écrit
/// à la main, que la loi TypeScript (`utils/sticker-moment.ts`) rejoue telle quelle.
@Suite("StickerMoment — les vecteurs partagés avec le web")
struct StickerMomentVectorTests {

    /// Une entrée `{ id, q }` : une face illisible se lit `nil`, comme dans le catalogue.
    struct Entry: Decodable, Sendable {
        let id: String
        let moment: StickerMomentFace?

        enum CodingKeys: String, CodingKey {
            case id
            case moment = "q"
        }

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            id = try values.decode(String.self, forKey: .id)
            moment = try? values.decodeIfPresent(StickerMomentFace.self, forKey: .moment)
        }
    }

    struct ReadingVector: Decodable, Sendable, CustomTestStringConvertible {
        struct Input: Decodable, Sendable {
            let at: String
            let timeZone: String
            let weather: StickerWeather?
        }

        let label: String
        let input: Input
        let expected: StickerMomentReading
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    struct HemisphereVector: Decodable, Sendable, CustomTestStringConvertible {
        let timeZone: String
        let expected: StickerHemisphere
        var testDescription: String { timeZone }
    }

    struct FaceVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let face: StickerMomentFace?
        let valid: Bool
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case face = "q"
            case valid
        }

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            label = try values.decode(String.self, forKey: .label)
            face = try? values.decodeIfPresent(StickerMomentFace.self, forKey: .face)
            valid = try values.decode(Bool.self, forKey: .valid)
        }
    }

    struct NowVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let entries: [Entry]?
        let reading: StickerMomentReading
        let expected: [String]
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case entries, reading, expected
        }
    }

    private struct File: Decodable, Sendable {
        let catalogue: [Entry]
        let readings: [ReadingVector]
        let hemispheres: [HemisphereVector]
        let faces: [FaceVector]
        let now: [NowVector]
    }

    static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/sticker-moment/sticker-moment.vectors.json")
    }()

    private static func file() throws -> File {
        try JSONDecoder().decode(File.self, from: Data(contentsOf: fileURL))
    }

    /// Un fichier illisible rend des listes vides, et `fileIsReadAndCoversEveryDimension` rougit à leur place.
    private static let loaded: File? = try? file()
    static let readings: [ReadingVector] = loaded?.readings ?? []
    static let hemispheres: [HemisphereVector] = loaded?.hemispheres ?? []
    static let faces: [FaceVector] = loaded?.faces ?? []
    static let nows: [NowVector] = loaded?.now ?? []
    static let catalogue: [Entry] = loaded?.catalogue ?? []

    @Test("le fichier est lu, et couvre chaque dimension, les deux hémisphères et des faces refusées")
    func fileIsReadAndCoversEveryDimension() throws {
        let file = try Self.file()
        let dimensions = Set(file.catalogue.compactMap { $0.moment?.dimension })
        #expect(dimensions == Set(StickerMomentFace.Dimension.allCases))
        #expect(file.catalogue.allSatisfy { $0.moment != nil })
        #expect(Set(file.hemispheres.map(\.expected)) == [.nord, .sud])
        #expect(file.faces.contains { !$0.valid })
        #expect(file.readings.count >= 12)
        #expect(file.now.count >= 6)
    }

    @Test("lecture du moment", arguments: StickerMomentVectorTests.readings)
    func reading(_ vector: ReadingVector) throws {
        let date = try #require(ISO8601DateFormatter().date(from: vector.input.at))
        let zone = try #require(TimeZone(identifier: vector.input.timeZone))
        #expect(StickerMoment.reading(at: date, in: zone, weather: vector.input.weather) == vector.expected)
    }

    @Test("hémisphère d'un fuseau", arguments: StickerMomentVectorTests.hemispheres)
    func hemisphere(_ vector: HemisphereVector) {
        #expect(StickerHemisphere.of(timeZone: vector.timeZone) == vector.expected)
    }

    @Test("une face valide porte exactement une dimension connue", arguments: StickerMomentVectorTests.faces)
    func face(_ vector: FaceVector) {
        #expect((vector.face != nil) == vector.valid)
    }

    @Test("les stickers du moment, de la fête à la météo", arguments: StickerMomentVectorTests.nows)
    func now(_ vector: NowVector) {
        let entries = vector.entries ?? Self.catalogue
        let served = StickerMoment.now(entries, reading: vector.reading, face: \.moment)
        #expect(served.map(\.id) == vector.expected)
    }

    @Test("la loi sur le catalogue lit `StickerCatalogueEntry.moment`")
    func readsCatalogueEntries() {
        let entries = Self.catalogue.map {
            StickerCatalogueEntry(id: $0.id, pack: "meeshy-calendrier", title: $0.id, mood: "defi", category: "c",
                                  moment: $0.moment)
        }
        let tuesdayMorning = StickerMomentReading(jour: 2, heure: 8, moment: .matin, mois: 12, saison: .hiver, fete: "12-08")
        #expect(StickerMoment.now(entries, reading: tuesdayMorning).map(\.id) == [
            "calendrier.jour-mardi", "calendrier.moment-matin", "calendrier.heure-8",
            "calendrier.mois-decembre", "calendrier.saison-hiver",
        ])
    }
}
