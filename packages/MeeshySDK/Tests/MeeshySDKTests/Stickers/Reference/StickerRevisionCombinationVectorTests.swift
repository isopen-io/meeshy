import Foundation
import Testing
@testable import MeeshySDK

/// **Les stickers à deux se nourrissent des manifestes de pack (#23147)** — `StickerRevisionCombinations` rejoue
/// les cas `combinations`, `halves`, `fusion` et `pairing` du fichier COMMUN
/// `packages/shared/fixtures/sticker-revision-adapters/sticker-revision-adapters.vectors.json`, que les
/// adaptateurs TypeScript rejouent tels quels.
@Suite("StickerRevisionCombinations — les vecteurs partagés des adaptateurs")
struct StickerRevisionCombinationVectorTests {

    static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<7 { url.deleteLastPathComponent() }
        return url.appendingPathComponent(
            "packages/shared/fixtures/sticker-revision-adapters/sticker-revision-adapters.vectors.json")
    }()

    struct MalformedVector: Error {
        let reason: String
    }

    /// Un manifeste cité par son nom, ou par `{ manifest, rev, combinations? }` : une copie dont changent la
    /// version et, si elles sont données, les combinaisons.
    enum ManifestCitation: Decodable, Sendable {
        case named(String)
        case copy(manifest: String, rev: Int, combinations: StickerJSONValue?)

        private enum CodingKeys: String, CodingKey { case manifest, rev, combinations }

        init(from decoder: any Decoder) throws {
            if let name = try? decoder.singleValueContainer().decode(String.self) {
                self = .named(name)
                return
            }
            let values = try decoder.container(keyedBy: CodingKeys.self)
            self = .copy(manifest: try values.decode(String.self, forKey: .manifest),
                         rev: try values.decode(Int.self, forKey: .rev),
                         combinations: try values.decodeIfPresent(StickerJSONValue.self, forKey: .combinations))
        }
    }

    struct CombinationsVector: Decodable, Sendable {
        let label: String
        let manifests: [ManifestCitation]
        let expected: [StickerCombination]

        enum CodingKeys: String, CodingKey { case label = "_label", manifests, expected }
    }

    struct HalvesCase: Decodable, Sendable {
        let label: String
        let ref: StickerJSONValue
        let expected: [StickerHalf]

        enum CodingKeys: String, CodingKey { case label = "_label", ref, expected }
    }

    struct FusionCase: Decodable, Sendable {
        let label: String
        let ref: StickerJSONValue
        let key: String
        let expected: StickerJSONValue

        enum CodingKeys: String, CodingKey { case label = "_label", ref, key, expected }
    }

    struct PairingMessage: Decodable, Sendable {
        let id: String
        let senderId: String
        let replyToId: String?
        let ref: StickerJSONValue?
    }

    struct PairingCase: Decodable, Sendable {
        let label: String
        let messages: [PairingMessage]
        let expected: [StickerPairingVectorTests.WirePairing]
        let fusions: [String: StickerJSONValue]?

        enum CodingKeys: String, CodingKey { case label = "_label", messages, expected, fusions }
    }

    struct Group<Case: Decodable & Sendable>: Decodable, Sendable {
        let manifests: [ManifestCitation]
        let cases: [Case]
    }

    struct File: Decodable, Sendable {
        let manifests: [String: StickerJSONValue]
        let combinations: [CombinationsVector]
        let halves: Group<HalvesCase>
        let fusion: Group<FusionCase>
        let pairing: Group<PairingCase>
    }

    static func file() throws -> File {
        try JSONDecoder().decode(File.self, from: Data(contentsOf: fileURL))
    }

    /// Chaque manifeste passe d'abord le juge du format, comme dans les vecteurs TypeScript.
    static func revisions(_ citations: [ManifestCitation], in file: File) throws -> [StickerPackRevision] {
        try citations.map { citation in
            let json: StickerJSONValue
            switch citation {
            case .named(let name):
                guard let manifest = file.manifests[name] else { throw MalformedVector(reason: "manifeste \(name)") }
                json = manifest
            case .copy(let name, let rev, let combinations):
                guard case .object(var fields)? = file.manifests[name] else { throw MalformedVector(reason: "manifeste \(name)") }
                fields["rev"] = .number(Double(rev))
                if let combinations { fields["combinations"] = combinations }
                json = .object(fields)
            }
            guard let revision = StickerPackRevision.read(json).revision else {
                throw MalformedVector(reason: "manifeste refusé par le juge")
            }
            return revision
        }
    }

    static func pairing(of wire: StickerPairingVectorTests.WirePairing) throws -> StickerPairing {
        switch wire.kind {
        case "none": return .ordinary
        case "open": return .open(awaits: wire.awaits ?? [])
        case "absorbed":
            guard let intoId = wire.intoId else { throw MalformedVector(reason: wire.kind) }
            return .absorbed(intoId: intoId)
        case "completed":
            guard let byId = wire.byId else { throw MalformedVector(reason: wire.kind) }
            return .completed(byId: byId)
        case "fusion":
            guard let key = wire.key, let withId = wire.withId, let authorA = wire.authorA, let authorB = wire.authorB
            else { throw MalformedVector(reason: wire.kind) }
            return .fusion(key: key, withId: withId, authorA: authorA, authorB: authorB)
        default:
            throw MalformedVector(reason: wire.kind)
        }
    }

    @Test("le fichier est lu, et ses cas couvrent les moitiés, la fusion et l'appariement")
    func fileIsRead() throws {
        let file = try Self.file()
        #expect(!file.combinations.isEmpty)
        #expect(file.halves.cases.count >= 10)
        #expect(!file.fusion.cases.isEmpty)
        #expect(!file.pairing.cases.isEmpty)
    }

    @Test("ce qui se combine aujourd'hui : les combinaisons de la version courante, nommées par identités")
    func combinationsOfTheCurrentRevisions() throws {
        let file = try Self.file()
        for vector in file.combinations {
            let revisions = try Self.revisions(vector.manifests, in: file)
            #expect(StickerRevisionCombinations.combinations(of: revisions) == vector.expected, "\(vector.label)")
        }
    }

    @Test("les moitiés d'un message se lisent dans la version qu'il cite ; un item non combinable n'en a aucune")
    func halvesOfACitedRevision() throws {
        let file = try Self.file()
        let revisions = try Self.revisions(file.halves.manifests, in: file)
        for vector in file.halves.cases {
            let halves = StickerReference.read(vector.ref).map {
                StickerRevisionCombinations.halves(of: $0, among: revisions)
            } ?? []
            #expect(halves == vector.expected, "\(vector.label)")
        }
    }

    @Test("la fusion annoncée est l'item de la version que cite le message qui complète")
    func fusionOfTheCitedRevision() throws {
        let file = try Self.file()
        let revisions = try Self.revisions(file.fusion.manifests, in: file)
        for vector in file.fusion.cases {
            let fusion = StickerReference.read(vector.ref).flatMap {
                StickerRevisionCombinations.fusionRef(of: $0, key: vector.key, among: revisions)
            }
            #expect(fusion.map(StickerReference.pack) == StickerReference.read(vector.expected), "\(vector.label)")
        }
    }

    @Test("l'appariement d'une conversation se nourrit des manifestes, et chaque fusion dit son sticker entier")
    func pairingFromManifests() throws {
        let file = try Self.file()
        let revisions = try Self.revisions(file.pairing.manifests, in: file)
        for vector in file.pairing.cases {
            let refs = vector.messages.map { message in message.ref.flatMap { StickerReference.read($0) } }
            let messages = zip(vector.messages, refs).map { message, ref in
                StickerPairingMessage(id: message.id, senderId: message.senderId, replyToId: message.replyToId,
                                      halves: ref.map { StickerRevisionCombinations.halves(of: $0, among: revisions) } ?? [])
            }
            let pairings = StickerPairingLaw.resolve(messages)
            let expectedPairings = try vector.expected.map(Self.pairing(of:))
            #expect(pairings == expectedPairings, "\(vector.label)")
            for (index, pairing) in pairings.enumerated() {
                guard case .fusion(let key, _, _, _) = pairing, let ref = refs[index] else { continue }
                let expected = vector.fusions?[vector.messages[index].id].flatMap { StickerReference.read($0) }
                let fusion = StickerRevisionCombinations.fusionRef(of: ref, key: key, among: revisions)
                #expect(fusion.map(StickerReference.pack) == expected, "\(vector.label)")
            }
        }
    }

    @Test("un item que son manifeste ne combine pas reste un sticker ordinaire, même face à sa copie")
    func itemWithoutARoleDoesNotCombine() throws {
        let file = try Self.file()
        let revisions = try Self.revisions(file.halves.manifests, in: file)
        let normal = try #require(PackStickerRef(pack: "mee-et-meo", rev: 1, key: "calin", alt: "🤗"))
        let pairings = StickerPairingLaw.resolve([
            StickerPairingMessage(id: "m1", senderId: "alice", replyToId: nil,
                                  halves: StickerRevisionCombinations.halves(of: .pack(normal), among: revisions)),
            StickerPairingMessage(id: "m2", senderId: "bob", replyToId: nil,
                                  halves: StickerRevisionCombinations.halves(of: .pack(normal), among: revisions)),
        ])
        #expect(pairings == [.ordinary, .ordinary])
    }
}
