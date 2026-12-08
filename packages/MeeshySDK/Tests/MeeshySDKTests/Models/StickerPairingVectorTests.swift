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
        let half: StickerHalf?

        var message: StickerPairingMessage {
            StickerPairingMessage(id: id, senderId: senderId, replyToId: replyToId, half: half)
        }
    }

    struct WirePairing: Decodable, Sendable {
        let kind: String
        let awaits: StickerHalf.Role?
        let intoId: String?
        let byId: String?
        let key: String?
        let withId: String?
        let authorA: String?
        let authorB: String?
    }

    struct WireAwaited: Decodable, Sendable {
        let messageId: String
        let key: String
        let role: StickerHalf.Role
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
        #expect(file.pairings.count >= 25)
        #expect(file.awaited.count >= 10)
        let kinds = Set(file.pairings.flatMap { $0.expected.map(\.kind) })
        #expect(kinds == ["none", "open", "absorbed", "completed", "fusion"])
        #expect(file.awaited.contains { $0.expected == nil })
        #expect(file.awaited.contains { $0.expected != nil })
    }

    @Test("chaque vecteur partagé rend l'appariement de chaque message", arguments: StickerPairingVectorTests.pairingVectors)
    func eachPairingVector(_ vector: PairingVector) throws {
        let expected = try vector.expected.map(Self.pairing(of:))
        #expect(StickerPairingLaw.resolve(vector.input.map(\.message)) == expected)
    }

    @Test("chaque vecteur partagé rend la moitié à compléter (ou rien)", arguments: StickerPairingVectorTests.awaitedVectors)
    func eachAwaitedVector(_ vector: AwaitedVector) {
        let expected = vector.expected.map { AwaitedStickerHalf(messageId: $0.messageId, key: $0.key, role: $0.role) }
        let awaited = StickerPairingLaw.awaitedHalf(in: vector.input.messages.map(\.message), viewerId: vector.input.viewerId)
        #expect(awaited == expected)
    }

    @Test("la portée vaut huit messages, et se règle")
    func reachDefaultsToEightAndCanBeNarrowed() {
        let messages = [
            StickerPairingMessage(id: "m1", senderId: "alice", replyToId: nil, half: StickerHalf(key: "calin", role: .a)),
            StickerPairingMessage(id: "m2", senderId: "bob", replyToId: nil, half: nil),
            StickerPairingMessage(id: "m3", senderId: "bob", replyToId: nil, half: nil),
        ]
        #expect(StickerPairingLaw.defaultReach == 8)
        #expect(StickerPairingLaw.awaitedHalf(in: messages, viewerId: "bob") == AwaitedStickerHalf(messageId: "m1", key: "calin", role: .b))
        #expect(StickerPairingLaw.awaitedHalf(in: messages, viewerId: "bob", reach: 2) == nil)
    }
}
