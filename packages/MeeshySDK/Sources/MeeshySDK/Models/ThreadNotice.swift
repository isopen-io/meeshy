import Foundation

/// **Ce que le fil dit de la conversation elle-même** (#26333) : la trace d'un
/// regard (#26335), la durée de vie réglée (#26334), le fond commun changé
/// (#26356).
///
/// Même contrat que les autres avis : le sens voyage dans `Message.metadata`, la
/// phrase se compose CHEZ LE LECTEUR, et `content` n'est qu'un repli français.
/// UN type pour les trois : le fil, la base locale et la politique d'actions les
/// traitent pareil, seule la phrase les distingue.
public enum ThreadNotice: Codable, Sendable, Equatable {
    case trace(ConversationTraceMetadata)
    case lifetime(MessageLifetimeNoticeMetadata)
    case background(ConversationBackgroundNoticeMetadata)

    public static let kinds: Set<String> = [
        ConversationTraceMetadata.kind, MessageLifetimeNoticeMetadata.kind, ConversationBackgroundNoticeMetadata.kind,
    ]

    /// Une trace ne remonte pas la conversation, ne compte pas en non-lue et
    /// n'est pas un aperçu de liste.
    public var isTrace: Bool {
        if case .trace = self { return true }
        return false
    }

    /// La phrase, dans la langue des libellés prêtés par l'app.
    public func text(_ strings: ConversationPreviewStrings) -> String {
        switch self {
        case .trace(let trace): return ConversationTraceText.compose(trace, language: strings.language.rawValue)
        case .lifetime(let lifetime): return lifetime.text(strings)
        case .background(let background): return background.text(strings)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case kind
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch try c.decodeIfPresent(String.self, forKey: .kind) {
        case ConversationTraceMetadata.kind: self = .trace(try ConversationTraceMetadata(from: decoder))
        case MessageLifetimeNoticeMetadata.kind: self = .lifetime(try MessageLifetimeNoticeMetadata(from: decoder))
        case ConversationBackgroundNoticeMetadata.kind: self = .background(try ConversationBackgroundNoticeMetadata(from: decoder))
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "ni trace, ni réglage du fil")
        }
    }

    public func encode(to encoder: Encoder) throws {
        switch self {
        case .trace(let trace): try trace.encode(to: encoder)
        case .lifetime(let lifetime): try lifetime.encode(to: encoder)
        case .background(let background): try background.encode(to: encoder)
        }
    }
}

/// Qui a réglé la durée de vie des messages, et sur quoi (#26334). Miroir de
/// `MessageLifetimeNotice` (`packages/shared/utils/conversation-notice.ts`).
public struct MessageLifetimeNoticeMetadata: Codable, Sendable, Equatable {

    public static let kind = "message-lifetime"

    public typealias Actor = CallActionNoticeMetadata.Actor

    public let actor: Actor
    /// `nil` : désactivée.
    public let seconds: Int?

    public init(actor: Actor, seconds: Int?) {
        self.actor = actor
        self.seconds = seconds
    }

    private enum CodingKeys: String, CodingKey {
        case kind, actor, seconds
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard try c.decodeIfPresent(String.self, forKey: .kind) == Self.kind else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "metadata.kind is not '\(Self.kind)'")
        }
        actor = try c.decode(Actor.self, forKey: .actor)
        // `null` désactive ; une clé ABSENTE ne dit rien, et l'avis ne se lit pas.
        seconds = try c.decodeNil(forKey: .seconds) ? nil : c.decode(Int.self, forKey: .seconds)
        if let seconds, MessageLifetime.spelling(seconds: seconds) == nil {
            throw DecodingError.dataCorruptedError(forKey: .seconds, in: c, debugDescription: "durée illisible")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(Self.kind, forKey: .kind)
        try c.encode(actor, forKey: .actor)
        try c.encode(seconds, forKey: .seconds)
    }

    public func text(_ strings: ConversationPreviewStrings) -> String {
        let name = CaptureNoticeText.sanitizedName(actor.displayName)
        guard let seconds, let duration = MessageLifetimeText.text(seconds: seconds, language: strings.language.rawValue) else {
            return strings(.systemLifetimeOff, ["actor": name])
        }
        return strings(.systemLifetimeSet, ["actor": name, "duration": duration])
    }
}

/// Qui a changé le fond COMMUN, ou l'a retiré (#26356). Jamais quel fond. Miroir de
/// `ConversationBackgroundNotice` (`packages/shared/utils/conversation-notice.ts`).
public struct ConversationBackgroundNoticeMetadata: Codable, Sendable, Equatable {

    public static let kind = "conversation-background"

    public typealias Actor = CallActionNoticeMetadata.Actor

    public enum Change: String, Codable, Sendable, Equatable, CaseIterable {
        case set, reset
    }

    public let actor: Actor
    public let change: Change

    public init(actor: Actor, change: Change) {
        self.actor = actor
        self.change = change
    }

    private enum CodingKeys: String, CodingKey {
        case kind, actor, change
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard try c.decodeIfPresent(String.self, forKey: .kind) == Self.kind else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "metadata.kind is not '\(Self.kind)'")
        }
        actor = try c.decode(Actor.self, forKey: .actor)
        change = try c.decode(Change.self, forKey: .change)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(Self.kind, forKey: .kind)
        try c.encode(actor, forKey: .actor)
        try c.encode(change, forKey: .change)
    }

    public func text(_ strings: ConversationPreviewStrings) -> String {
        strings(change == .set ? .systemBackgroundSet : .systemBackgroundReset,
                ["actor": CaptureNoticeText.sanitizedName(actor.displayName)])
    }
}
