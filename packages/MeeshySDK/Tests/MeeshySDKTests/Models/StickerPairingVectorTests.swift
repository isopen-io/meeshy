import Foundation
import Testing
@testable import MeeshySDK

/// **La loi d'appariement des stickers à deux rejoue le fichier de vecteurs
/// COMMUN (#22857)** — `packages/shared/fixtures/sticker-pairing/sticker-pairing.vectors.json`,
/// que la loi TypeScript (`resolveStickerPairings`, `awaitedStickerHalf`) rejoue
/// telle quelle. Les deux lois ne peuvent pas diverger sans qu'une des deux
/// rougisse.
@Suite("StickerPairingLaw — les vecteurs partagés avec le web")
struct StickerPairingVectorTests {

    struct WireMessage: Decodable, Sendable {
        let id: String
        let senderId: String
        let replyToId: String?
        let halves: [StickerHalf]

        var message: StickerPairingMessage {
            StickerPairingMessage(id: id, senderId: senderId, replyToId: replyToId, halves: halves)
        }
    }

    struct WirePairing: Decodable, Sendable {
        let kind: String
        let awaits: [StickerHalf]?
        let intoId: String?
        let byId: String?
        let key: String?
        let withId: String?
        let authorA: String?
        let authorB: String?
    }

    struct WireAwaited: Decodable, Sendable {
        let messageId: String
        let complements: [StickerHalf]
    }

    struct PairingVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let input: [WireMessage]
        let expected: [WirePairing]
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    struct AwaitedVector: Decodable, Sendable, CustomTestStringConvertible {
        struct Input: Decodable, Sendable {
            let messages: [WireMessage]
            let viewerId: String
        }

        let label: String
        let input: Input
        let expected: WireAwaited?
        var testDescription: String { label }

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    private struct File: Decodable {
        let pairings: [PairingVector]
        let awaited: [AwaitedVector]
    }

    private struct MalformedVector: Error {
        let kind: String
    }

    static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/sticker-pairing/sticker-pairing.vectors.json")
    }()

    private static func file() throws -> File {
        try JSONDecoder().decode(File.self, from: Data(contentsOf: fileURL))
    }

    /// Un fichier illisible rend une liste vide, et `fileIsReadAndCoversEveryOutcome` rougit à sa place.
    static let pairingVectors: [PairingVector] = (try? file().pairings) ?? []
    static let awaitedVectors: [AwaitedVector] = (try? file().awaited) ?? []

    /// Ce que le vecteur ATTEND, dans le vocabulaire Swift. Un vecteur qu'on ne
    /// sait pas lire lève : il ne passe jamais pour un message sans appariement.
    private static func pairing(of wire: WirePairing) throws -> StickerPairing {
        switch wire.kind {
        case "none":
            return .ordinary
        case "open":
            guard let awaits = wire.awaits else { throw MalformedVector(kind: wire.kind) }
            return .open(awaits: awaits)
        case "absorbed":
            guard let intoId = wire.intoId else { throw MalformedVector(kind: wire.kind) }
            return .absorbed(intoId: intoId)
        case "completed":
            guard let byId = wire.byId else { throw MalformedVector(kind: wire.kind) }
            return .completed(byId: byId)
        case "fusion":
            guard let key = wire.key, let withId = wire.withId, let authorA = wire.authorA, let authorB = wire.authorB else {
                throw MalformedVector(kind: wire.kind)
            }
            return .fusion(key: key, withId: withId, authorA: authorA, authorB: authorB)
        default:
            throw MalformedVector(kind: wire.kind)
        }
    }

    @Test("le fichier de vecteurs est lu, et couvre chaque issue de la loi")
    func fileIsReadAndCoversEveryOutcome() throws {
        let file = try Self.file()
        #expect(file.pairings.count >= 40)
        #expect(file.awaited.count >= 12)
        let kinds = Set(file.pairings.flatMap { $0.expected.map(\.kind) })
        #expect(kinds == ["none", "open", "absorbed", "completed", "fusion"])
        #expect(file.awaited.contains { $0.expected == nil })
        #expect(file.awaited.contains { $0.expected != nil })
    }

    @Test("les vecteurs couvrent une moitié qui entre dans plusieurs combinaisons")
    func fileCoversHalvesOfSeveralCombinations() throws {
        let file = try Self.file()
        let several = file.pairings.filter { vector in vector.input.contains { $0.halves.count > 1 } }
        #expect(several.count >= 10)
        #expect(file.awaited.contains { ($0.expected?.complements.count ?? 0) > 1 })
    }

    @Test("chaque vecteur partagé rend l'appariement de chaque message", arguments: StickerPairingVectorTests.pairingVectors)
    func eachPairingVector(_ vector: PairingVector) throws {
        let expected = try vector.expected.map(Self.pairing(of:))
        #expect(StickerPairingLaw.resolve(vector.input.map(\.message)) == expected)
    }

    @Test("chaque vecteur partagé rend la moitié à compléter (ou rien)", arguments: StickerPairingVectorTests.awaitedVectors)
    func eachAwaitedVector(_ vector: AwaitedVector) {
        let expected = vector.expected.map { AwaitedStickerHalf(messageId: $0.messageId, complements: $0.complements) }
        let awaited = StickerPairingLaw.awaitedHalf(in: vector.input.messages.map(\.message), viewerId: vector.input.viewerId)
        #expect(awaited == expected)
    }

    @Test("la portée vaut huit messages, et se règle")
    func reachDefaultsToEightAndCanBeNarrowed() {
        let messages = [
            StickerPairingMessage(id: "m1", senderId: "alice", replyToId: nil, halves: [StickerHalf(key: "calin", role: .a)]),
            StickerPairingMessage(id: "m2", senderId: "bob", replyToId: nil, halves: []),
            StickerPairingMessage(id: "m3", senderId: "bob", replyToId: nil, halves: []),
        ]
        let expected = AwaitedStickerHalf(messageId: "m1", complements: [StickerHalf(key: "calin", role: .b)])
        #expect(StickerPairingLaw.defaultReach == 8)
        #expect(StickerPairingLaw.awaitedHalf(in: messages, viewerId: "bob") == expected)
        #expect(StickerPairingLaw.awaitedHalf(in: messages, viewerId: "bob", reach: 2) == nil)
    }

    @Test("le résultat ne dépend pas de l'ordre où un sticker déclare ses combinaisons")
    func declarationOrderDoesNotChangeTheOutcome() {
        let declared = [
            StickerHalf(key: "calin", role: .a),
            StickerHalf(key: "ours.calin", role: .a),
            StickerHalf(key: "lune", role: .b),
        ]
        let complement = [StickerHalf(key: "ours.calin", role: .b), StickerHalf(key: "calin", role: .b)]
        let forwards = [
            StickerPairingMessage(id: "m1", senderId: "alice", replyToId: nil, halves: declared),
            StickerPairingMessage(id: "m2", senderId: "bob", replyToId: nil, halves: complement),
        ]
        let backwards = [
            StickerPairingMessage(id: "m1", senderId: "alice", replyToId: nil, halves: declared.reversed()),
            StickerPairingMessage(id: "m2", senderId: "bob", replyToId: nil, halves: complement.reversed()),
        ]
        #expect(StickerPairingLaw.resolve(backwards) == StickerPairingLaw.resolve(forwards))
        #expect(StickerPairingLaw.resolve([backwards[0]]) == StickerPairingLaw.resolve([forwards[0]]))
        #expect(StickerPairingLaw.resolve(forwards).last == .fusion(key: "calin", withId: "m1", authorA: "alice", authorB: "bob"))
    }
}
