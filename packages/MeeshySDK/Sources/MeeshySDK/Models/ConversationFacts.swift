import Foundation

/// **Un seul fait d'une conversation, lu sans sa fiche (#26658).** `GET /conversations/:id?fields=<champ>` ne charge ni
/// les participants ni leur présence. Tout y est facultatif : la réponse ne porte que ce qui a été demandé.
public struct ConversationFacts: Decodable, Sendable, Equatable {
    /// Les noms que la passerelle connaît (`CONVERSATION_DETAIL_SERVED_FIELDS`).
    public enum Field: String, CodingKey, Sendable {
        case encryptionMode, isActive, openCommunity
    }

    public let encryptionMode: String?
    public let isActive: Bool?
    public let openCommunity: Bool?
    /// Ce que la réponse porte vraiment : un régime `null` est une réponse, un régime absent n'en est pas une.
    public let served: Set<Field>

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Field.self)
        encryptionMode = try container.decodeIfPresent(String.self, forKey: .encryptionMode)
        isActive = try container.decodeIfPresent(Bool.self, forKey: .isActive)
        openCommunity = try container.decodeIfPresent(Bool.self, forKey: .openCommunity)
        served = Set(container.allKeys)
    }

    public init(_ conversation: APIConversation) {
        encryptionMode = conversation.encryptionMode
        isActive = conversation.isActive
        openCommunity = conversation.openCommunity
        served = [.encryptionMode, .isActive, .openCommunity]
    }
}
