import Foundation

/// `Conversation.sharedBackground` (#26356) — le fond de TOUS, tel qu'il se range
/// et se sert : `{ v, background }`, ni accent ni auteur. Miroir de
/// `SharedBackground` (`packages/shared/types/conversation-appearance.ts`).
///
/// Il ne dit jamais Signature : « aucun fond commun » s'écrit `null`. Un fond
/// illisible, ou d'une passerelle plus récente, LÈVE ; ses lecteurs l'attrapent
/// en « aucun ».
public struct SharedConversationBackground: Codable, Hashable, Sendable {
    public let background: ConversationBackground

    public init?(_ background: ConversationBackground) {
        guard background != .signature else { return nil }
        self.background = background
    }

    private enum CodingKeys: String, CodingKey {
        case v, background
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let shared = SharedConversationBackground(try c.decode(ConversationBackground.self, forKey: .background)) else {
            throw DecodingError.dataCorruptedError(forKey: .background, in: c, debugDescription: "un fond commun ne dit pas Signature")
        }
        self = shared
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(ConversationAppearance.currentVersion, forKey: .v)
        try c.encode(background, forKey: .background)
    }
}

public extension ConversationBackground {
    /// Le fond PEINT : le mien, sinon celui de tous, sinon Signature (le fond du type).
    static func elect(personal: ConversationBackground, shared: SharedConversationBackground?) -> ConversationBackground {
        personal == .signature ? shared?.background ?? .signature : personal
    }

    /// La Signature choisie POUR MOI par-dessus un fond commun se range en modèle :
    /// `.signature` veut dire « rien de choisi », donc « celui de tous ».
    static func explicitSignature(forConversationType type: String, catalog: AppearanceCatalog = .shared) -> ConversationBackground {
        guard let pack = catalog.conversationDefaults?.pack,
              let design = catalog.defaultWallpaper(forConversationType: type) else { return .signature }
        return .design(pack: pack, design: design.key)
    }
}
