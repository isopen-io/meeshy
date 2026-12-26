import Foundation
@testable import MeeshySDK

/// **Les vecteurs écrits à la main des réponses suggérées** (#22901–#22904) —
/// `packages/shared/fixtures/suggested-replies/*.vectors.json`, que la loi
/// TypeScript rejoue aussi. Les formes ci-dessous ne servent qu'à LIRE ces
/// fichiers : un champ absent y prend la valeur que la loi TypeScript lui donne.
enum SuggestedReplyVectorFiles {

    struct File<Input: Decodable, Expected: Decodable>: Decodable {
        let cases: [Case<Input, Expected>]
    }

    struct Case<Input: Decodable, Expected: Decodable>: Decodable {
        let label: String
        let input: Input
        let expected: Expected

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    static let root: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url
    }()

    static func url(_ name: String) -> URL {
        root.appendingPathComponent("packages/shared/fixtures/suggested-replies/\(name).vectors.json")
    }

    static func load<Input: Decodable, Expected: Decodable>(
        _ name: String,
        as _: Input.Type,
        expecting _: Expected.Type
    ) throws -> [Case<Input, Expected>] {
        try JSONDecoder().decode(File<Input, Expected>.self, from: Data(contentsOf: url(name))).cases
    }

    /// Un fichier illisible rend une liste vide : le témoin de non-vacuité de chaque
    /// suite rougit à sa place, jamais une boucle vide qui passe.
    static func cases<Input: Decodable, Expected: Decodable>(
        _ name: String,
        as input: Input.Type,
        expecting expected: Expected.Type
    ) -> [Case<Input, Expected>] {
        (try? load(name, as: input, expecting: expected)) ?? []
    }
}

/// Les suites gardent leurs vecteurs dans un `static let` : sous Swift 6, il doit être
/// `Sendable`, et un générique ne l'est pas de lui-même.
extension SuggestedReplyVectorFiles.Case: Sendable where Input: Sendable, Expected: Sendable {}

// MARK: - Les formes lues dans les fichiers

struct ThreadItemVector: Decodable, Sendable {
    let id: String
    let role: String
    let speaker: String
    let text: String?
    let language: String?
    let kind: String?
    let durationSeconds: Double?
    let nature: String?
    let blurred: Bool?
    let endToEnd: Bool?
    let deleted: Bool?
    let expiresAt: Int64?
    let addressesMe: Bool?

    struct Unreadable: Error {
        let field: String
        let value: String
    }

    func item() throws -> SuggestedReplyThreadItem {
        guard let role = SuggestedReplyRole(rawValue: self.role) else { throw Unreadable(field: "role", value: self.role) }
        let kind = try self.kind.map { raw in
            guard let value = SuggestedReplyItemKind(rawValue: raw) else { throw Unreadable(field: "kind", value: raw) }
            return value
        } ?? .text
        let nature = try self.nature.map { raw in
            guard let value = SuggestedReplyNature(rawValue: raw) else { throw Unreadable(field: "nature", value: raw) }
            return value
        } ?? .ordinary
        return SuggestedReplyThreadItem(
            id: id,
            role: role,
            speaker: speaker,
            text: text,
            language: language,
            kind: kind,
            durationSeconds: durationSeconds,
            nature: nature,
            blurred: blurred ?? false,
            endToEnd: endToEnd ?? false,
            deleted: deleted ?? false,
            expiresAt: expiresAt,
            addressesMe: addressesMe ?? false
        )
    }
}

struct WitnessVector: Decodable, Sendable {
    let displayed: [String]?
    let revealed: [String]?
    let opened: [String]?
    let decrypted: [String]?

    var witness: SuggestedReplyWitness {
        SuggestedReplyWitness(
            displayed: Set(displayed ?? []),
            revealed: Set(revealed ?? []),
            opened: Set(opened ?? []),
            decrypted: Set(decrypted ?? [])
        )
    }
}

struct ReplyVector: Decodable, Equatable, Sendable {
    let stance: String
    let text: String

    struct Unreadable: Error {
        let stance: String
    }

    func reply() throws -> SuggestedReply {
        guard let stance = SuggestedReplyStance(rawValue: self.stance) else { throw Unreadable(stance: self.stance) }
        return SuggestedReply(stance: stance, text: text)
    }
}
