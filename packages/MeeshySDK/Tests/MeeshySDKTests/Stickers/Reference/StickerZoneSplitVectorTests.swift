import Foundation
import Testing
@testable import MeeshySDK

/// **Les morceaux d'une zone rejouent les vecteurs COMMUNS (#23531)** —
/// `packages/shared/fixtures/sticker-zone-split/sticker-zone-split.vectors.json`, écrits à la main d'après la loi
/// de `packages/shared/types/sticker-zone-pieces.ts`, que `__tests__/sticker-zone-split.vectors.test.ts` rejoue
/// côté web.
@Suite("StickerZoneSplit — les vecteurs partagés des morceaux d'une zone")
struct StickerZoneSplitVectorTests {

    static let path = "packages/shared/fixtures/sticker-zone-split/sticker-zone-split.vectors.json"

    struct ReadVector: Decodable, Sendable {
        let _label: String
        let split: StickerJSONValue
        let expected: StickerJSONValue
    }

    struct TextsVector: Decodable, Sendable {
        let _label: String
        let split: StickerJSONValue
        let value: String
        let expected: [String]?
    }

    struct Writing: Decodable, Sendable {
        let box: StickerTextBox
        let maxFontSize: Int
        let maxLines: Int
        let text: String
    }

    struct WrittenVector: Decodable, Sendable {
        let _label: String
        let zone: StickerPackTextZone
        let value: String
        let expected: [Writing]
    }

    struct File: Decodable, Sendable {
        let zone: StickerPackTextZone
        let read: [ReadVector]
        let texts: [TextsVector]
        let written: [WrittenVector]
    }

    static func file() throws -> File {
        try StickerReferenceFixtures.decode(File.self, from: path)
    }

    static func split(_ value: StickerJSONValue, in zone: StickerPackTextZone) -> StickerZoneSplit? {
        StickerZoneSplit.read(value, box: zone.box, minFontSize: zone.minFontSize)
    }

    @Test("la répartition lue à côté d'une zone, ou retirée")
    func reads() throws {
        let file = try Self.file()
        #expect(!file.read.isEmpty)
        for vector in file.read {
            let read = try Self.split(vector.split, in: file.zone).map(StickerReferenceFixtures.json) ?? .null
            #expect(read == vector.expected, "\(vector._label) : \(read)")
        }
    }

    @Test("les parts d'une valeur, une par morceau, ou la valeur entière")
    func texts() throws {
        let file = try Self.file()
        #expect(!file.texts.isEmpty)
        for vector in file.texts {
            let split = try #require(Self.split(vector.split, in: file.zone), "\(vector._label) : répartition illisible")
            #expect(split.texts(for: vector.value) == vector.expected, "\(vector._label)")
        }
    }

    @Test("ce que la zone écrit : les boîtes, leurs tailles, leurs lignes et leurs textes, dans l'ordre")
    func written() throws {
        let file = try Self.file()
        #expect(!file.written.isEmpty)
        for vector in file.written {
            let written = vector.zone.written(vector.value)
            #expect(written.map(\.zone.box) == vector.expected.map(\.box), "\(vector._label)")
            #expect(written.map(\.zone.maxFontSize) == vector.expected.map(\.maxFontSize), "\(vector._label)")
            #expect(written.map(\.zone.maxLines) == vector.expected.map(\.maxLines), "\(vector._label)")
            #expect(written.map(\.text) == vector.expected.map(\.text), "\(vector._label)")
            for writing in written {
                #expect(writing.zone.split == nil, "\(vector._label) : un morceau ne se recoupe pas")
                #expect(writing.zone.rotation == vector.zone.rotation, "\(vector._label) : chaque morceau garde l'inclinaison de la zone")
                #expect(writing.zone.color == vector.zone.color && writing.zone.weight == vector.zone.weight,
                        "\(vector._label) : chaque morceau garde le style de la zone")
            }
        }
    }

    @Test("une zone garde ses morceaux à l'écriture et à la relecture, à la forme du manifeste")
    func roundTrip() throws {
        let file = try Self.file()
        let pieced = try #require(file.written.first { $0.zone.split != nil }?.zone)
        let decoded = try JSONDecoder().decode(StickerPackTextZone.self, from: JSONEncoder().encode(pieced))
        #expect(decoded == pieced)
    }

    @Test("des morceaux illisibles se retirent sans refuser la zone")
    func lenientZone() throws {
        let file = try Self.file()
        let encoded = try StickerReferenceFixtures.json(file.zone)
        guard case .object(var fields) = encoded else {
            Issue.record("la zone des vecteurs ne s'écrit pas en objet")
            return
        }
        fields["split"] = .object(["by": .string("colonnes"), "pieces": .array([])])
        let zone = try JSONDecoder().decode(StickerPackTextZone.self, from: JSONEncoder().encode(StickerJSONValue.object(fields)))
        #expect(zone.split == nil)
        #expect(zone.box == file.zone.box)
    }
}
