import Foundation
import Testing
@testable import MeeshySDK

/// Rejoue `packages/shared/fixtures/kernel-object.vectors.json`, que TypeScript, Swift et Kotlin lisent tous (#26485).
struct KernelObjectVectorsTests {

    private struct Vectors: Decodable {
        struct Part: Decodable { let octet: UInt8; let longueur: Int }
        struct Digest: Decodable { let label: String; let parts: [Part]; let partDigestsHex: [String]; let digest: String }
        struct Refused: Decodable { let label: String; let partDigestsHex: [String] }
        struct Expected: Decodable { let object: String; let mark: String; let whole: Bool }
        struct Object: Decodable {
            let label: String; let folder: String; let json: String; let partCount: Int; let contentDigest: String?; let expected: Expected?
        }
        struct Version: Decodable { let label: String; let a: String; let b: String; let same: Bool }
        struct Line: Decodable {
            let id: String; let clientItemId: String; let folder: String; let openedBy: String?
            let json: String; let partCount: Int; let contentDigest: String?
        }
        struct Superseded: Decodable { let label: String; let lines: [Line]; let cedes: [String: String] }
        struct Padded: Decodable { let json: String; let jsonBytes: Int; let paddedBytes: Int; let object: String }
        let digests: [Digest]
        let refusedDigests: [Refused]
        let objects: [Object]
        let versions: [Version]
        let superseded: [Superseded]
        let padded: Padded
    }

    /// `packages/MeeshySDK/Tests/MeeshySDKTests/Kernel/…` : **5** composants à retirer pour atteindre `packages/`.
    private static func load() throws -> Vectors {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url.appendingPathComponent("shared/fixtures/kernel-object.vectors.json")))
    }

    private static func bytes(_ hex: String) -> Data {
        let digits = Array(hex)
        return Data(stride(from: 0, to: digits.count, by: 2).map { UInt8(String(digits[$0...$0 + 1]), radix: 16) ?? 0 })
    }

    private static func hex(_ bytes: Data) -> String { bytes.map { String(format: "%02x", $0) }.joined() }

    private static func reading(_ json: String, _ folder: String, _ partCount: Int, _ digest: String? = nil) -> KernelObjectReading? {
        KernelObjectReading(of: Data(json.utf8), folder: folder, partCount: partCount, contentDigest: digest)
    }

    private static func opened(_ line: Vectors.Line) -> KernelObjectLine {
        KernelObjectLine(id: line.id, clientItemId: line.clientItemId, folder: line.folder, withCode: line.openedBy.map { $0 == "dek:" },
                         reading: reading(line.json, line.folder, line.partCount, line.contentDigest))
    }

    private static func permutations<T>(_ items: [T]) -> [[T]] {
        guard items.count > 1 else { return [items] }
        return items.indices.flatMap { index in
            permutations(Array(items[..<index] + items[(index + 1)...])).map { [items[index]] + $0 }
        }
    }

    /// Le compte ne descend pas : un fichier tronqué ou mal décodé ferait passer un test vide.
    @Test("tous les cas du fichier sont là")
    func counts() throws {
        let vectors = try Self.load()
        #expect(vectors.digests.count >= 10)
        #expect(vectors.refusedDigests.count >= 3)
        #expect(vectors.objects.count >= 189)
        #expect(vectors.objects.filter { $0.expected != nil }.count >= 80)
        #expect(vectors.versions.count >= 91)
        #expect(vectors.superseded.count >= 76)
    }

    @Test("l'empreinte d'un média se calcule part par part")
    func digests() throws {
        let vectors = try Self.load()
        for vector in vectors.digests {
            let parts = try vector.parts.map { try KernelObject.partDigest(Data(repeating: $0.octet, count: $0.longueur)) }
            #expect(parts.map(Self.hex) == vector.partDigestsHex, "\(vector.label)")
            #expect(try KernelObject.contentDigest(parts) == vector.digest, "\(vector.label)")

            let content = vector.parts.reduce(into: Data()) { $0.append(Data(repeating: $1.octet, count: $1.longueur)) }
            #expect(try KernelObject.contentDigest(of: KernelDataSource(content)) == vector.digest, "\(vector.label), lu par fenêtres")
        }
        #expect(Set(vectors.digests.map(\.digest)).count == vectors.digests.count)
        for vector in vectors.refusedDigests {
            #expect(throws: KernelCrypto.Failure.malformed, "\(vector.label)") { try KernelObject.contentDigest(vector.partDigestsHex.map(Self.bytes)) }
        }
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelObject.partDigest(Data(count: 7 * 1_048_576 + 1)) }
    }

    @Test("un élément a une seule identité, et sa marque se vérifie")
    func objects() throws {
        for vector in try Self.load().objects {
            let reading = Self.reading(vector.json, vector.folder, vector.partCount, vector.contentDigest)
            #expect((reading == nil) == (vector.expected == nil), "\(vector.label)")
            guard let reading, let expected = vector.expected else { continue }
            #expect(reading.object.mark.utf8.elementsEqual(expected.object.utf8), "\(vector.label)")
            #expect(reading.mark.rawValue == expected.mark, "\(vector.label)")
            #expect(reading.whole == expected.whole, "\(vector.label)")
        }
    }

    @Test("un manifeste marqué se lit comme avant avec le lecteur des gardés")
    func markedReadsAsBefore() throws {
        let marked = try Self.load().objects.filter { $0.folder == KernelKept.folder && $0.expected != nil && $0.json.contains("\"object\":") }
        #expect(marked.count > 10)
        for vector in marked {
            guard case .object(var before) = try JSONDecoder().decode(StickerJSONValue.self, from: Data(vector.json.utf8)) else {
                Issue.record("\(vector.label)")
                continue
            }
            before["object"] = nil
            let unmarked = try JSONEncoder().encode(StickerJSONValue.object(before))
            #expect(KernelKept.read(Data(vector.json.utf8), partCount: vector.partCount) == KernelKept.read(unmarked, partCount: vector.partCount), "\(vector.label)")
        }
    }

    @Test("un signet marqué tient dans 8 Kio, marque comptée")
    func padded() throws {
        let vector = try Self.load().padded
        #expect(KernelKept.paddedManifestSize(vector.jsonBytes) == vector.paddedBytes)
        #expect(vector.json.utf8.count == vector.paddedBytes)
        let reading = try #require(Self.reading(vector.json, KernelKept.folder, 1))
        #expect(reading.object.mark == vector.object)
        #expect(reading.mark == .held && reading.whole)
    }

    @Test("deux gardes du même message sont-elles la même version")
    func versions() throws {
        let vectors = try Self.load().versions
        for vector in vectors {
            let a = try #require(Self.reading(vector.a, KernelKept.folder, 1), "\(vector.label)").version
            let b = try #require(Self.reading(vector.b, KernelKept.folder, 1), "\(vector.label)").version
            #expect(a.isSame(as: b) == vector.same, "\(vector.label)")
            #expect(b.isSame(as: a) == vector.same, "\(vector.label)")
            #expect(!a.isSame(as: .single) && !KernelObjectVersion.single.isSame(as: a), "\(vector.label)")
        }
        #expect(KernelObjectVersion.single.isSame(as: .single))
    }

    @Test("la ligne qui cède est la même quel que soit l'ordre de lecture, et celle qui reste ne cède jamais")
    func superseded() throws {
        for vector in try Self.load().superseded {
            for order in Self.permutations(vector.lines.map(Self.opened)) {
                let cedes = order.reduce(into: [String: String]()) { $0[$1.id] = $1.supersededBy(among: order)?.id }
                #expect(cedes == vector.cedes, "\(vector.label)")
                for survivor in order.compactMap({ $0.supersededBy(among: order) }) {
                    #expect(survivor.supersededBy(among: order) == nil, "\(vector.label)")
                }
            }
        }
    }

    /// L'un ne comprend pas une marque ou ignore une origine que l'autre connaît : à eux deux, ils ne retirent jamais tout.
    @Test("deux appareils qui ne savent pas la même chose gardent toujours une copie")
    func twoDevices() throws {
        let object = try #require(KernelObject.media(contentDigest: String(repeating: "A", count: 43)))
        typealias View = (withCode: Bool?, mark: KernelObjectMark)
        func pairs(_ views: [View]) -> [(View, View)] { views.flatMap { first in views.map { (first, $0) } } }
        let kinds = [true, false].flatMap { withCode in
            func known(_ mark: KernelObjectMark) -> [View] { [(withCode, mark), (nil, mark)] }
            return pairs(known(.absent)) + pairs(known(.held) + known(.doubtful))
        }
        #expect(kinds.count == 40)
        for first in kinds {
            for second in kinds {
                let removed = [0, 1].flatMap { device in
                    let lines = [first, second].enumerated().map { index, views in
                        let view = device == 0 ? views.0 : views.1
                        return KernelObjectLine(id: "64f0c0ffee0000000000010\(index)", clientItemId: "item-\(index)", folder: "IMAGE", withCode: view.withCode,
                                                reading: KernelObjectReading(object: object, mark: view.mark, whole: true, version: .single))
                    }
                    return lines.filter { $0.supersededBy(among: lines) != nil }.map(\.id)
                }
                #expect(Set(removed).count < 2)
            }
        }
    }

    @Test("un manifeste de 1 Mio se juge sans tomber")
    func huge() throws {
        let digest = String(repeating: "A", count: 43)
        let name = String(repeating: "a\\\\\\\"", count: 50_000)
        let json = "{\"name\":\"\(name)\",\"mimeType\":\"image/jpeg\",\"plainSize\":1,\"addedAt\":1,\"thumbnail\":\"\(String(repeating: "A", count: 700_000))\"}"
        #expect(Self.reading(json, "IMAGE", 1, digest)?.mark == .absent)
        for deep in [String(repeating: "[", count: 500_000), String(repeating: "{\"a\":", count: 200_000)] {
            #expect(Self.reading(deep, "IMAGE", 1, digest) == nil)
            #expect(Self.reading(deep, KernelKept.folder, 1) == nil)
        }
    }

    @Test("un octet UTF-8 invalide, une marque d'ordre des octets ou un nul en tête : aucun objet, et l'élément reste lisible")
    func strictDecoding() throws {
        let vector = try #require(try Self.load().objects.first { $0.folder == KernelKept.folder && $0.expected?.mark == "held" && $0.expected?.whole == true })
        let whole = Data(vector.json.utf8)
        func object(_ json: Data) -> KernelObjectReading? { KernelObjectReading(of: json, folder: vector.folder, partCount: vector.partCount) }
        #expect(object(whole) != nil)

        var unknownField = whole
        unknownField.removeLast()
        unknownField.append(Data(#","plus":""#.utf8) + [0xFF] + Data(#""}"#.utf8))
        let marked = Data([0xEF, 0xBB, 0xBF]) + whole
        for json in [unknownField, marked, Data([0xFF, 0xFE]) + whole, whole + [0], whole.dropLast() + [0xC3, 0x28]] { #expect(object(json) == nil) }
        #expect(object(try #require(vector.json.data(using: .utf16LittleEndian))) == nil)

        for json in [unknownField, marked] {
            #expect(KernelKept.read(json, partCount: vector.partCount) == KernelKept.read(whole, partCount: vector.partCount))
        }
    }
}
