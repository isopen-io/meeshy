import Foundation

// L'agent Meeshy en privé (#24284) — miroir de `packages/shared/types/agent-assistant.ts`.
// La passerelle décide de tout (disponible, activé, questions restantes) : ces types ne font que le porter.

/// Le ton des réponses. Un ton que cette version ne connaît pas se lit comme le défaut, jamais comme une erreur.
public enum AgentTone: String, Codable, CaseIterable, Sendable {
    case friendly, direct, funny, calm

    public init(from decoder: Decoder) throws {
        self = AgentTone(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .friendly
    }
}

/// La longueur des réponses, avec la même tolérance.
public enum AgentReplyLength: String, Codable, CaseIterable, Sendable {
    case short, medium, long

    public init(from decoder: Decoder) throws {
        self = AgentReplyLength(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .short
    }
}

/// Un centre d'intérêt ou un sujet à éviter, tel que la passerelle l'accepte. Le refus se dit avant l'envoi.
public enum AgentTopicRule {
    public static let maxLength = 60
    public static let maxCount = 10

    /// Le sujet nettoyé, ou `nil` s'il serait refusé (vide, trop long, caractère de contrôle ou saut de ligne).
    public static func cleaned(_ raw: String) -> String? {
        let topic = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !topic.isEmpty, topic.utf16.count <= maxLength else { return nil }
        let refused: Set<Unicode.GeneralCategory> = [.control, .lineSeparator, .paragraphSeparator]
        guard topic.unicodeScalars.allSatisfy({ !refused.contains($0.properties.generalCategory) }) else { return nil }
        return topic
    }

    /// La liste avec ce sujet de plus ; `nil` quand il est refusé, déjà là ou que la liste est pleine.
    public static func adding(_ raw: String, to topics: [String]) -> [String]? {
        guard topics.count < maxCount, let topic = cleaned(raw) else { return nil }
        guard !topics.contains(where: { $0.caseInsensitiveCompare(topic) == .orderedSame }) else { return nil }
        return topics + [topic]
    }
}

/// La manière de répondre de l'agent. Aucun réglage n'est obligatoire, aucun ne change ce qu'il a le droit de lire.
public struct AgentSettings: Codable, Equatable, Sendable {
    public let tone: AgentTone
    public let length: AgentReplyLength
    /// `nil` : la langue du message auquel il répond.
    public let language: String?
    public let interests: [String]
    public let avoid: [String]

    public static let defaults = AgentSettings(tone: .friendly, length: .short, language: nil, interests: [], avoid: [])

    public init(tone: AgentTone, length: AgentReplyLength, language: String?, interests: [String], avoid: [String]) {
        self.tone = tone
        self.length = length
        self.language = language
        self.interests = interests
        self.avoid = avoid
    }

    /// Une valeur absente ne retire que la sienne.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let base = AgentSettings.defaults
        self.init(tone: try c.decodeIfPresent(AgentTone.self, forKey: .tone) ?? base.tone,
                  length: try c.decodeIfPresent(AgentReplyLength.self, forKey: .length) ?? base.length,
                  language: try c.decodeIfPresent(String.self, forKey: .language),
                  interests: try c.decodeIfPresent([String].self, forKey: .interests) ?? base.interests,
                  avoid: try c.decodeIfPresent([String].self, forKey: .avoid) ?? base.avoid)
    }

    public func applying(_ change: AgentSettingsChange) -> AgentSettings {
        switch change {
        case .tone(let value): return AgentSettings(tone: value, length: length, language: language, interests: interests, avoid: avoid)
        case .length(let value): return AgentSettings(tone: tone, length: value, language: language, interests: interests, avoid: avoid)
        case .language(let value): return AgentSettings(tone: tone, length: length, language: value, interests: interests, avoid: avoid)
        case .interests(let value): return AgentSettings(tone: tone, length: length, language: language, interests: value, avoid: avoid)
        case .avoid(let value): return AgentSettings(tone: tone, length: length, language: language, interests: interests, avoid: value)
        }
    }
}

/// UN réglage changé : seule sa clé part, les autres ne bougent pas.
public enum AgentSettingsChange: Encodable, Equatable, Sendable {
    case tone(AgentTone)
    case length(AgentReplyLength)
    case language(String?)
    case interests([String])
    case avoid([String])

    private enum CodingKeys: String, CodingKey { case tone, length, language, interests, avoid }

    /// Les deux changements portent-ils sur le même réglage ? Le second remplace alors le premier.
    public func concernsSameSetting(as other: AgentSettingsChange) -> Bool { key == other.key }

    private var key: CodingKeys {
        switch self {
        case .tone: return .tone
        case .length: return .length
        case .language: return .language
        case .interests: return .interests
        case .avoid: return .avoid
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .tone(let value): try c.encode(value, forKey: .tone)
        case .length(let value): try c.encode(value, forKey: .length)
        // `null` EXPLICITE : « la langue de mon message » est une valeur, une clé absente ne changerait rien.
        case .language(let value): try c.encode(value, forKey: .language)
        case .interests(let value): try c.encode(value, forKey: .interests)
        case .avoid(let value): try c.encode(value, forKey: .avoid)
        }
    }
}

public struct AgentQuota: Codable, Equatable, Sendable {
    public let limit: Int
    public let remaining: Int

    public init(limit: Int, remaining: Int) {
        self.limit = limit
        self.remaining = remaining
    }
}

/// Ce que `GET /me/agent` rend, et que chaque geste de cette famille rend aussi : l'écran n'a jamais à deviner.
public struct AgentAssistantState: Codable, Equatable, Sendable {
    /// `false` : l'agent ne peut pas répondre en ce moment (coupé par l'administration, ou service absent).
    public let available: Bool
    /// Le sous-traitant d'IA qui lira les messages, dit AVANT l'accord ; `nil` si inconnu.
    public let provider: String?
    public let granted: Bool
    /// La version de politique qu'un accord doit citer.
    public let policyVersion: String
    /// Le tête-à-tête avec l'agent ; `nil` tant que la personne ne l'a pas activé.
    public let conversationId: String?
    public let quota: AgentQuota
    public let settings: AgentSettings

    public init(
        available: Bool,
        provider: String?,
        granted: Bool,
        policyVersion: String,
        conversationId: String?,
        quota: AgentQuota,
        settings: AgentSettings
    ) {
        self.available = available
        self.provider = provider
        self.granted = granted
        self.policyVersion = policyVersion
        self.conversationId = conversationId
        self.quota = quota
        self.settings = settings
    }

    public func replacing(settings: AgentSettings) -> AgentAssistantState {
        AgentAssistantState(available: available, provider: provider, granted: granted, policyVersion: policyVersion,
                            conversationId: conversationId, quota: quota, settings: settings)
    }

    public func replacing(granted: Bool) -> AgentAssistantState {
        AgentAssistantState(available: available, provider: provider, granted: granted, policyVersion: policyVersion,
                            conversationId: conversationId, quota: quota, settings: settings)
    }

    public func replacing(conversationId: String?) -> AgentAssistantState {
        AgentAssistantState(available: available, provider: provider, granted: granted, policyVersion: policyVersion,
                            conversationId: conversationId, quota: quota, settings: settings)
    }
}

/// Ce que la passerelle a répondu à un geste, lu par son code, jamais par sa phrase.
public enum AgentGestureOutcome: Equatable, Sendable {
    case saved(AgentAssistantState)
    /// L'accord portait sur un texte qui n'est plus en vigueur : il se relit avant de valoir.
    case policyChanged
    /// L'agent ne peut pas répondre : rien n'a été activé.
    case unavailable
    /// Un autre geste est en cours sur cet agent.
    case busy
    case tooManyRequests
    case failed
}
