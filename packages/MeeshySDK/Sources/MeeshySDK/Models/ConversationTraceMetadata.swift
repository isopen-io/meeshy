import Foundation

/// **La trace d'un regard** (#26335) : qui épie, capture ou enregistre la
/// conversation. Une ligne par personne et par geste, que le serveur réécrit
/// sous le MÊME identifiant quand le geste se répète. Miroir de
/// `parseConversationTrace` (`packages/shared/utils/conversation-trace.ts`),
/// rejoué sur `conversation-trace.vectors.json`.
///
/// Elle ne nomme ni ne date aucun message : l'acteur, le geste, un nombre.
public struct ConversationTraceMetadata: Codable, Sendable, Equatable {

    public static let kind = "conversation-trace"
    /// Au-delà, le nombre ne monte plus.
    public static let maxCount = 999

    /// Un nom n'est pas une identité : un invité peut s'appeler comme un membre,
    /// la ligne le dit donc invité.
    public struct Actor: Codable, Sendable, Equatable {
        public let participantId: String
        public let displayName: String
        public let isAnonymous: Bool

        public init(participantId: String, displayName: String, isAnonymous: Bool) {
            self.participantId = participantId
            self.displayName = displayName
            self.isAnonymous = isAnonymous
        }

        private enum CodingKeys: String, CodingKey {
            case participantId, displayName, isAnonymous
        }

        public init(from decoder: Decoder) throws {
            let named = try CallActionNoticeMetadata.Actor(from: decoder)
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self.init(
                participantId: named.participantId,
                displayName: named.displayName,
                isAnonymous: try c.decode(Bool.self, forKey: .isAnonymous)
            )
        }
    }

    public enum Action: String, Codable, Sendable, Equatable, CaseIterable {
        case peek, screenshot, recording
    }

    public let actor: Actor
    public let action: Action
    /// Combien de fois ; `nil` : une.
    public let count: Int?

    public init(actor: Actor, action: Action, count: Int? = nil) {
        self.actor = actor
        self.action = action
        self.count = count.flatMap { $0 > 1 ? min($0, Self.maxCount) : nil }
    }

    private enum CodingKeys: String, CodingKey {
        case kind, actor, action, count
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard try c.decodeIfPresent(String.self, forKey: .kind) == Self.kind else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "metadata.kind is not '\(Self.kind)'")
        }
        self.init(
            actor: try c.decode(Actor.self, forKey: .actor),
            action: try c.decode(Action.self, forKey: .action),
            count: try? c.decode(Int.self, forKey: .count)
        )
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(Self.kind, forKey: .kind)
        try c.encode(actor, forKey: .actor)
        try c.encode(action, forKey: .action)
        try c.encodeIfPresent(count, forKey: .count)
    }
}
