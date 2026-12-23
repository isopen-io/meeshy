import Foundation

/// **L'indicateur Bring d'un message de conversation** (#26042) : le message choisi en faisant sonner, ou la réponse
/// choisie en arrêtant, s'écrit dans la conversation privée comme un texte ordinaire de son auteur. `metadata`
/// (`kind == "bring"`) dit d'où il vient et quelle phrase il porte ; l'app l'écrit dans la langue de celui qui lit.
///
/// Jumeau TypeScript : `packages/shared/utils/bring-message.ts`. Une forme ou un sens inconnus ⇒ aucun indicateur ;
/// une phrase absente ou inconnue ⇒ l'indicateur reste, et `content` s'affiche.
public struct BringMark: Codable, Sendable, Equatable, Hashable {
    public static let kind = "bring"

    /// Le sens et la phrase ne font qu'un : un message ne peut pas porter la phrase d'une réponse. `nil` ⇒ le
    /// texte est le `content` du message : réponse libre (#26050), ou conversation chiffrée de bout en bout.
    public enum Phrase: Sendable, Equatable, Hashable {
        case message(BringMessage?)
        case reply(BringStopReply?)
    }

    public let bringId: String
    public let phrase: Phrase

    public init(bringId: String, phrase: Phrase) {
        self.bringId = bringId
        self.phrase = phrase
    }

    /// Le même indicateur, qui ne dit plus sa phrase : ce que garde un message dont le texte est scellé ou protégé.
    public var withoutPhrase: BringMark {
        switch phrase {
        case .message: BringMark(bringId: bringId, phrase: .message(nil))
        case .reply: BringMark(bringId: bringId, phrase: .reply(nil))
        }
    }

    private enum CodingKeys: String, CodingKey { case kind, bringId, direction, phrase }
    private enum Direction: String, Codable { case sent, reply }

    /// `kind` est absent de la forme hissée (dernier message, message cité) ; présent, il doit être `bring`.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decodeIfPresent(String.self, forKey: .kind)
        let bringId = try c.decode(String.self, forKey: .bringId)
        let raw = (try? c.decodeIfPresent(String.self, forKey: .phrase)) ?? nil
        let phrase: Phrase = switch try c.decode(Direction.self, forKey: .direction) {
        case .sent: .message(raw.flatMap(BringMessage.init(rawValue:)))
        case .reply: .reply(raw.flatMap(BringStopReply.init(rawValue:)))
        }
        guard kind == nil || kind == Self.kind, Self.isObjectId(bringId) else {
            throw DecodingError.dataCorruptedError(forKey: .bringId, in: c, debugDescription: "indicateur Bring illisible")
        }
        self.init(bringId: bringId, phrase: phrase)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(Self.kind, forKey: .kind)
        try c.encode(bringId, forKey: .bringId)
        switch phrase {
        case .message(let message):
            try c.encode(Direction.sent, forKey: .direction)
            try c.encodeIfPresent(message?.rawValue, forKey: .phrase)
        case .reply(let reply):
            try c.encode(Direction.reply, forKey: .direction)
            try c.encodeIfPresent(reply?.rawValue, forKey: .phrase)
        }
    }

    private static func isObjectId(_ value: String) -> Bool {
        value.utf8.count == 24 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
}

/// `Message.metadata` lue comme un message de Bring : partagée par toutes les familles, elle doit dire son `kind`.
struct BringMetadata: Decodable {
    let mark: BringMark

    private enum CodingKeys: String, CodingKey { case kind }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard try c.decode(String.self, forKey: .kind) == BringMark.kind else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "metadata n'est pas un Bring")
        }
        mark = try BringMark(from: decoder)
    }
}

extension KeyedDecodingContainer {
    /// Un indicateur illisible est ABSENT. Les décodeurs synthétisés du module (ligne de liste, nature, citation)
    /// passent aussi par ici : une phrase inconnue ne coûte jamais le message, la ligne ni la citation.
    func decodeIfPresent(_ type: BringMark.Type, forKey key: Key) throws -> BringMark? {
        try? decode(type, forKey: key)
    }
}

public extension MeeshyConversation {
    /// L'indicateur Bring du dernier message : il vit dans sa nature, donc change et s'efface avec lui.
    var lastMessageBring: BringMark? { lastMessageNature?.bring }
}
