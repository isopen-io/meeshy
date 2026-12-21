import Foundation
import Testing
@testable import MeeshySDK

/// **Les alias des stickers rejouent les vecteurs COMMUNS (#23999)** —
/// `packages/shared/fixtures/sticker-pack-aliases/sticker-pack-aliases.vectors.json`. Un ancien id de pack ou de
/// sticker se résout comme `resolveStickerIdentity` et `stickerPackSuccessors` le résolvent.
@Suite("StickerPackAliases — les vecteurs partagés des alias")
struct StickerPackAliasesVectorTests {

    static let path = "packages/shared/fixtures/sticker-pack-aliases/sticker-pack-aliases.vectors.json"

    struct Address: Decodable, Equatable, Sendable {
        let pack: String
        let key: String
    }

    struct Canonical: Decodable, Equatable, Sendable {
        let publisher: String
        let pack: String
        let key: String
    }

    struct IdentityCase: Decodable, Sendable, CustomTestStringConvertible {
        let input: String
        let expected: Address?
        var testDescription: String { input.isEmpty ? "(vide)" : input }
    }

    struct PackCase: Decodable, Sendable, CustomTestStringConvertible {
        let slug: String
        let expected: [String]
        var testDescription: String { slug }
    }

    struct CanonicalCase: Decodable, Sendable, CustomTestStringConvertible {
        let input: String
        let expected: Canonical?
        var testDescription: String { input }
    }

    struct File: Decodable, Sendable {
        let table: StickerJSONValue
        let identities: [IdentityCase]
        let packs: [PackCase]
        let canonical: [CanonicalCase]
    }

    static func file() throws -> File {
        try StickerReferenceFixtures.decode(File.self, from: path)
    }

    static func table() throws -> StickerPackAliases {
        try #require(StickerPackAliases(json: try file().table))
    }

    @Test("chaque identité se résout comme le résolveur TS", arguments: try file().identities)
    func identities(_ vector: IdentityCase) throws {
        let resolved = try Self.table().resolve(identity: vector.input).map { Address(pack: $0.pack, key: $0.key) }
        #expect(resolved == vector.expected)
    }

    @Test("chaque pack rend ses successeurs comme le résolveur TS", arguments: try file().packs)
    func packs(_ vector: PackCase) throws {
        #expect(try Self.table().successors(of: vector.slug) == vector.expected)
    }

    @Test("l'identifiant `créateur.pack.clé` se lit comme le lecteur TS", arguments: try file().canonical)
    func canonical(_ vector: CanonicalCase) {
        let read = StickerCanonicalID(vector.input).map { Canonical(publisher: $0.publisher, pack: $0.pack, key: $0.key) }
        #expect(read == vector.expected)
    }

    @Test("une table qui n'a pas la forme ne se lit pas")
    func malformedTable() {
        #expect(StickerPackAliases(json: .null) == nil)
        #expect(StickerPackAliases(json: .object(["version": .number(2), "publisher": .string("meeshy"), "packs": .object([:]), "items": .object([:])])) == nil)
    }
}
