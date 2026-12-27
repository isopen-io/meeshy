import Foundation

/// **Les demandes de traduction de cet appareil (#26314).** Elles survivent à la feuille, à l'écran et à l'app. Miroir de
/// `packages/shared/utils/translation-request-ledger.ts`, qui fait foi (vecteurs `translation-request-ledger.vectors.json`). Une VALEUR : l'app la range par compte, l'efface à la déconnexion et
/// parle au serveur. Aucun texte n'y entre.
public struct TranslationRequestLedger: Codable, Equatable, Sendable {

    /// Où le contenu se lit.
    public enum Place: Codable, Equatable, Sendable {
        case message(conversationId: String, messageId: String)
        case post(postId: String, commentId: String?)
        case story(storyId: String, commentId: String?)
        /// Une humeur, dans sa propre surface.
        case mood(statusId: String)

        public var contentId: String {
            switch self {
            case .message(_, let messageId): messageId
            case .post(let postId, let commentId): commentId ?? postId
            case .story(let storyId, let commentId): commentId ?? storyId
            case .mood(let statusId): statusId
            }
        }
    }

    public struct Entry: Codable, Equatable, Sendable {
        public var request: TranslationRequest
        /// `nil` : la demande vient d'un autre appareil.
        public var place: Place?
        public var isAnnounced: Bool
        /// Le serveur ne l'a pas encore, et peut la recevoir : elle repart au prochain retour.
        public var isUnsent: Bool

        public init(request: TranslationRequest, place: Place?, isAnnounced: Bool, isUnsent: Bool) {
            self.request = request
            self.place = place
            self.isAnnounced = isAnnounced
            self.isUnsent = isUnsent
        }

        public var key: String { TranslationRequestLedger.key(request.target, language: request.targetLanguage) }
        public var contentId: String { place?.contentId ?? request.target.id }
        /// Gardée sur l'appareil et à servir par Meeshy : elle seule attend le réseau.
        public var isToSend: Bool { isUnsent && request.engine == .meeshy }
        /// Le registre ne range pas la version du texte : une demande d'avant la dernière modification ne dit plus rien
        /// de ce qu'on lit (#26426).
        public func speaksOfText(editedAt: Date?) -> Bool { editedAt.map { request.requestedAt >= $0 } ?? true }
    }

    public static let maximumEntries = 200
    /// La version d'une demande que le serveur n'a pas encore vue.
    public static let localVersion = "local"

    public private(set) var entries: [String: Entry]

    public init(entries: [Entry] = []) {
        self.entries = Dictionary(entries.map { ($0.key, $0) }, uniquingKeysWith: { _, last in last })
    }

    public static func key(_ target: TranslationRequest.Target, language: String) -> String {
        [target.kind.rawValue, target.id, target.part ?? "", MeeshyUser.normalizeLanguageForDedup(language)].joined(separator: "|")
    }

    public func requests(forContent contentId: String) -> [TranslationRequest] {
        entries.values.filter { $0.contentId == contentId }.map(\.request).sorted { $0.requestedAt < $1.requestedAt }
    }

    /// Les demandes d'UN texte : une légende et le texte de sa publication se lisent au même endroit sans se mélanger.
    public func requests(for target: TranslationRequest.Target) -> [TranslationRequest] {
        entries(for: target).map(\.request)
    }

    /// Les mêmes, avec ce que l'appareil en sait : partie ou non, annoncée ou non (#26426).
    public func entries(for target: TranslationRequest.Target) -> [Entry] {
        Self.oldestFirst(entries.values.filter { $0.request.target == target })
    }

    /// Les entrées qu'une conversation donne à lire, par message : son texte, ses vocaux, et ce qu'un autre appareil a
    /// demandé sur ce message, dont le lieu n'est pas connu ici.
    public func entriesByMessage(inConversation conversationId: String) -> [String: [Entry]] {
        let read = entries.values.filter { entry in
            guard let place = entry.place else { return entry.request.target.kind == .message }
            guard case .message(let conversation, _) = place else { return false }
            return conversation == conversationId
        }
        return Dictionary(grouping: read, by: { $0.contentId }).mapValues(Self.oldestFirst)
    }

    /// Un ordre stable : deux lectures du même registre rendent la même valeur.
    private static func oldestFirst(_ entries: [Entry]) -> [Entry] {
        entries.sorted { ($0.request.requestedAt, $0.key) < ($1.request.requestedAt, $1.key) }
    }

    /// Une demande de cet appareil attend encore sa réponse.
    public var isWaiting: Bool { entries.values.contains { !$0.request.state.isSettled } }

    public var unsent: [Entry] { entries.values.filter(\.isToSend) }

    public mutating func begin(
        _ target: TranslationRequest.Target, language: String, place: Place?, engine: TranslationEngine, mayReachServer: Bool, now: Date
    ) {
        put(Entry(
            request: TranslationRequest(
                target: target, sourceLanguage: nil, targetLanguage: language, contentVersion: Self.localVersion, engine: engine,
                stages: [.init(kind: .text, state: .pending)], state: .pending, failure: nil, requestedAt: now, updatedAt: now
            ),
            place: place, isAnnounced: false, isUnsent: mayReachServer
        ))
    }

    /// Ce que le serveur dit d'une demande. Une demande déjà conclue que cet appareil n'a jamais vue a été annoncée
    /// ailleurs : elle entre muette.
    @discardableResult
    public mutating func receive(_ served: TranslationRequest) -> Entry {
        let known = entries[Self.key(served.target, language: served.targetLanguage)]
        let entry: Entry
        if let known {
            let request = known.request.contentVersion == Self.localVersion ? served : known.request.reconciled(with: served)
            entry = Entry(request: request, place: known.place, isAnnounced: known.isAnnounced, isUnsent: false)
        } else {
            entry = Entry(request: served, place: nil, isAnnounced: served.state.isSettled, isUnsent: false)
        }
        put(entry)
        return entry
    }

    /// L'appareil conclut lui-même : `nil` = prête.
    public mutating func settle(_ key: String, failure: TranslationRequest.Failure?, now: Date) {
        guard var entry = entries[key], !entry.request.state.isSettled else { return }
        let request = entry.request
        let stages = request.stages.map { stage in
            stage.state == .ready || stage.state == .skipped
                ? stage
                : TranslationRequest.Stage(kind: stage.kind, state: failure == nil ? .ready : .failed, failure: failure)
        }
        entry.isUnsent = false
        entry.request = TranslationRequest(
            target: request.target, sourceLanguage: request.sourceLanguage, targetLanguage: request.targetLanguage,
            contentVersion: request.contentVersion, engine: request.engine, stages: stages,
            state: failure == nil ? .ready : .failed, failure: failure, requestedAt: request.requestedAt, updatedAt: now
        )
        put(entry)
    }

    public mutating func markAnnounced(_ key: String) {
        entries[key]?.isAnnounced = true
    }

    /// Une demande sans nouvelle depuis trop longtemps a échoué ; l'écran ne tourne pas sans fin.
    public mutating func expire(now: Date) {
        for (key, entry) in entries {
            let request = entry.request.expiredIfSilent(now: now)
            guard request != entry.request else { continue }
            entries[key]?.request = request
            entries[key]?.isUnsent = false
        }
    }

    /// Conclues, et pas encore dites à la personne.
    public var toAnnounce: [Entry] {
        entries.values.filter { $0.request.state.isSettled && !$0.isAnnounced }.sorted { $0.request.updatedAt < $1.request.updatedAt }
    }

    private mutating func put(_ entry: Entry) {
        entries[entry.key] = entry
        guard entries.count > Self.maximumEntries else { return }
        let kept = entries.values.sorted { $0.request.updatedAt > $1.request.updatedAt }.prefix(Self.maximumEntries)
        entries = Dictionary(uniqueKeysWithValues: kept.map { ($0.key, $0) })
    }
}

public extension TranslationRequest.Failure {
    /// Le refus du serveur, par son code. Miroir de `translationFailureOfServerCode`.
    init(serverCode: String?) {
        switch serverCode {
        case "TRANSLATION_GONE": self = .contentGone
        case "TRANSLATION_PROTECTED", "TRANSLATION_ENCRYPTED": self = .notAllowed
        case "TRANSLATION_REQUESTER_CONSENT_REQUIRED": self = .consentRequired
        case "TRANSLATION_NOTHING_TO_TRANSLATE", "TRANSLATION_UNSUPPORTED_TARGET", "TRANSLATION_UNSUPPORTED_PAIR": self = .unsupportedPair
        default: self = .unavailable
        }
    }
}
