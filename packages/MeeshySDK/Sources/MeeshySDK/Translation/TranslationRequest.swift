import Foundation

/// Une personne demande un contenu dans une langue (#26311). Transcription, texte
/// et voix traduite sont les ÉTAPES d'une seule demande. Aucun champ ne porte de
/// texte. Contrat : `packages/shared/types/translation-request.ts` ; règles :
/// `packages/shared/utils/translation-request.ts`, qui fait foi.
public struct TranslationRequest: Codable, Equatable, Sendable {
    public struct Target: Codable, Hashable, Sendable {
        public enum Kind: String, Codable, CaseIterable, Sendable {
            case message, attachment, post, comment
            case postMedia = "post-media"
            case mediaCaption = "media-caption"
            case storyText = "story-text"
        }

        public let kind: Kind
        public let id: String
        /// Une partie que `id` ne suffit pas à nommer.
        public let part: String?

        public init(kind: Kind, id: String, part: String? = nil) {
            self.kind = kind
            self.id = id
            self.part = part
        }
    }

    public struct Stage: Codable, Equatable, Sendable {
        public enum Kind: String, Codable, CaseIterable, Sendable {
            case transcription, text, voice
        }

        public enum State: String, Codable, Sendable {
            case pending, running, ready, failed, skipped
        }

        public let kind: Kind
        public let state: State
        /// 0...1 quand le moteur le MESURE ; `nil` = indéterminé, jamais estimé.
        public let progress: Double?
        public let failure: Failure?

        public init(kind: Kind, state: State, progress: Double? = nil, failure: Failure? = nil) {
            self.kind = kind
            self.state = state
            self.progress = progress
            self.failure = failure
        }
    }

    public enum State: String, Codable, Sendable {
        case pending, running, partial, ready, failed, cancelled

        /// Au-delà, plus rien ne viendra sans une nouvelle demande.
        public var isSettled: Bool { self != .pending && self != .running }

        /// L'état se DÉRIVE des étapes. Partiel : le texte est arrivé, une étape suivante a
        /// échoué. Une transcription seule n'est pas une traduction.
        public init(stages: [Stage]) {
            let kept = stages.filter { $0.state != .skipped }
            let stateOf: (Stage.Kind) -> Stage.State? = { kind in kept.first { $0.kind == kind }?.state }
            if kept.isEmpty {
                self = .ready
            } else if stateOf(.transcription) == .failed || stateOf(.text) == .failed {
                self = .failed
            } else if kept.allSatisfy({ $0.state == .pending }) {
                self = .pending
            } else if kept.contains(where: { $0.state == .pending || $0.state == .running }) {
                self = .running
            } else if kept.allSatisfy({ $0.state == .ready }) {
                self = .ready
            } else {
                self = stateOf(.text) == .ready ? .partial : .failed
            }
        }
    }

    public enum Failure: String, Codable, CaseIterable, Sendable {
        case unavailable, rejected, timeout, offline
        case unsupportedPair = "unsupported-pair"
        case consentRequired = "consent-required"
        case notAllowed = "not-allowed"
        case contentGone = "content-gone"

        /// Refaire la même demande n'y changerait rien. Miroir de `isTranslationFailureFinal`
        /// (`packages/shared/utils/translation-request.ts`), qui fait foi.
        public var isFinal: Bool { self == .unsupportedPair || self == .notAllowed || self == .contentGone }

        /// Un code plus récent que cette version se lit comme une panne, jamais comme une charge illisible.
        public init(from decoder: Decoder) throws {
            self = Failure(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unavailable
        }
    }

    public let target: Target
    public let sourceLanguage: String?
    public let targetLanguage: String
    public let contentVersion: String
    public let engine: TranslationEngine
    public let stages: [Stage]
    public let state: State
    public let failure: Failure?
    public let requestedAt: Date
    public let updatedAt: Date

    public init(
        target: Target, sourceLanguage: String?, targetLanguage: String, contentVersion: String, engine: TranslationEngine,
        stages: [Stage], state: State, failure: Failure?, requestedAt: Date, updatedAt: Date
    ) {
        self.target = target
        self.sourceLanguage = sourceLanguage
        self.targetLanguage = targetLanguage
        self.contentVersion = contentVersion
        self.engine = engine
        self.stages = stages
        self.state = state
        self.failure = failure
        self.requestedAt = requestedAt
        self.updatedAt = updatedAt
    }

    /// Même contenu, même version, même langue : une seule tâche.
    public var key: String {
        [target.kind.rawValue, target.id, target.part ?? "", contentVersion, MeeshyUser.normalizeLanguageForDedup(targetLanguage)]
            .joined(separator: "|")
    }

    /// Le plafond du traducteur : sans nouvelle au-delà, la demande a échoué.
    public static let maximumSilence: TimeInterval = 30 * 60

    /// La mémoire locale face à ce que le serveur sert. Un état conclu ne redevient jamais
    /// « en cours », sauf demande plus récente ; une autre version du texte l'emporte.
    public func reconciled(with served: TranslationRequest?) -> TranslationRequest {
        guard let served else { return self }
        guard served.contentVersion == contentVersion else { return served }
        let isRetry = served.requestedAt > requestedAt
        if state.isSettled, !served.state.isSettled, !isRetry { return self }
        return served.updatedAt >= updatedAt ? served : self
    }

    public func expiredIfSilent(now: Date) -> TranslationRequest {
        guard !state.isSettled, now.timeIntervalSince(updatedAt) > Self.maximumSilence else { return self }
        let stages = stages.map { stage in
            stage.state == .pending || stage.state == .running ? Stage(kind: stage.kind, state: .failed, failure: .timeout) : stage
        }
        return TranslationRequest(
            target: target, sourceLanguage: sourceLanguage, targetLanguage: targetLanguage, contentVersion: contentVersion,
            engine: engine, stages: stages, state: State(stages: stages), failure: .timeout, requestedAt: requestedAt, updatedAt: now
        )
    }
}

/// Ce que la pilule dit d'une demande conclue. `nil` : muette — traduction automatique, contenu
/// visible ou protégé, ou déjà annoncé.
public struct TranslationAnnouncement: Equatable, Sendable {
    public enum Tone: String, Sendable { case success, warning, error }
    public enum Destination: String, Sendable { case content, sheet }

    public let tone: Tone
    public let opens: Destination
    public let failure: TranslationRequest.Failure?

    public init?(
        state: TranslationRequest.State, failure: TranslationRequest.Failure?,
        isAutomatic: Bool, isVisible: Bool, isProtected: Bool, wasAnnounced: Bool
    ) {
        guard !isAutomatic, !isVisible, !isProtected, !wasAnnounced else { return nil }
        switch state {
        case .ready: (tone, opens, self.failure) = (.success, .content, nil)
        case .partial: (tone, opens, self.failure) = (.warning, .content, failure)
        case .failed: (tone, opens, self.failure) = (.error, .sheet, failure)
        case .pending, .running, .cancelled: return nil
        }
    }
}
