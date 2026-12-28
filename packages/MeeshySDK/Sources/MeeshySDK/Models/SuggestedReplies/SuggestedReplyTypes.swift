import Foundation

// MARK: - Les réponses suggérées rédigées sur l'appareil (#22901–#22907)

// Les FORMES des réponses suggérées, miroir de `packages/shared/types/suggested-replies.ts`.
// Les lois vivent à côté (`SuggestedReplyText`, `SuggestedReplySituationClassifier`,
// `SuggestedReplyContextLaw`, `SuggestedReplyPlanLaw`, `SuggestedReplyOutputLaw`,
// `SuggestedReplyPrompt`), le catalogue est GÉNÉRÉ (`SuggestedReplyCatalog`), et les
// vecteurs écrits à la main (`packages/shared/fixtures/suggested-replies/`) les éprouvent
// sur les trois plateformes. Rien de ce que ces formes portent ne se persiste.

/// La posture d'une suggestion : trois postures différentes par rangée.
public enum SuggestedReplyStance: String, Sendable, CaseIterable, Hashable {
    case positive
    case neutral
    case negative
}

/// Les situations que le PLANCHER sait reconnaître, dans l'ordre où le classifieur les essaie.
public enum SuggestedReplySituation: String, Sendable, CaseIterable, Hashable {
    case missedCall = "missed-call"
    case location
    case howAreYou = "how-are-you"
    case timeQuestion = "time-question"
    case placeQuestion = "place-question"
    case invitation
    case farewell
    case thanks
    case apology
    case goodNews = "good-news"
    case badNews = "bad-news"
    case laughter
    case greeting
    case acknowledgement
    case openQuestion = "open-question"
    case yesNoQuestion = "yes-no-question"
    case media
}

/// Le genre d'un élément du fil, vu par la loi du contexte.
public enum SuggestedReplyItemKind: String, Sendable, CaseIterable, Hashable {
    case text
    case voice
    case image
    case video
    case sticker
    case location
    case missedCall = "missed-call"
    case file
}

/// La nature de disparition d'un élément, celle de `contentExitLaw`.
public enum SuggestedReplyNature: String, Sendable, CaseIterable, Hashable {
    case ordinary
    case timedFlame = "timed-flame"
    case afterReadFlame = "after-read-flame"
    case viewOnce = "view-once"
}

/// Qui a écrit l'élément : moi, un autre participant, ou le système.
public enum SuggestedReplyRole: String, Sendable, CaseIterable, Hashable {
    case me
    case other
    case system
}

/// Pourquoi rien n'est proposé. Énumératif FERMÉ : il sert les témoins, jamais un texte montré.
public enum SuggestedReplySilenceReason: String, Sendable, CaseIterable, Hashable {
    case disabled
    case readOnly = "read-only"
    case emptyThread = "empty-thread"
    case lastIsSystem = "last-is-system"
    case lastIsMine = "last-is-mine"
    case lastUnavailable = "last-unavailable"
    case lastUnreadableE2EE = "last-unreadable-e2ee"
    case lastUnopenedProtected = "last-unopened-protected"
    case anchorNotDisplayed = "anchor-not-displayed"
    case composerNotEmpty = "composer-not-empty"
    case noLanguage = "no-language"
    case sensitiveTopic = "sensitive-topic"
    case groupTooLarge = "group-too-large"
    case groupNotAddressed = "group-not-addressed"
}

/// Une suggestion qui a passé la loi de sortie.
public struct SuggestedReply: Sendable, Equatable, Hashable {
    public let stance: SuggestedReplyStance
    public let text: String

    public init(stance: SuggestedReplyStance, text: String) {
        self.stance = stance
        self.text = text
    }
}

/// Une proposition BRUTE d'un moteur : rien n'y est encore garanti.
public struct SuggestedReplyCandidate: Sendable, Equatable {
    public let stance: String?
    public let text: String?

    public init(stance: String?, text: String?) {
        self.stance = stance
        self.text = text
    }
}

/// Un élément du fil tel que l'APPLICATION le remet à la loi : son texte est celui que
/// l'écran SERT (projection du Prisme qui alimente la bulle), jamais l'original relu ici.
/// Les valeurs par défaut sont celles qui ferment.
public struct SuggestedReplyThreadItem: Sendable, Equatable, Identifiable {
    public let id: String
    public let role: SuggestedReplyRole
    /// Clé opaque du locuteur (identifiant d'expéditeur). Jamais son nom.
    public let speaker: String
    /// Texte servi, légende servie ou transcription servie.
    public let text: String?
    /// Langue du texte servi.
    public let language: String?
    public let kind: SuggestedReplyItemKind
    public let durationSeconds: Double?
    public let nature: SuggestedReplyNature
    public let blurred: Bool
    public let endToEnd: Bool
    public let deleted: Bool
    /// Échéance de destruction, en millisecondes depuis l'époque.
    public let expiresAt: Int64?
    /// Le message me mentionne ou me répond.
    public let addressesMe: Bool

    public init(
        id: String,
        role: SuggestedReplyRole,
        speaker: String,
        text: String? = nil,
        language: String? = nil,
        kind: SuggestedReplyItemKind = .text,
        durationSeconds: Double? = nil,
        nature: SuggestedReplyNature = .ordinary,
        blurred: Bool = false,
        endToEnd: Bool = false,
        deleted: Bool = false,
        expiresAt: Int64? = nil,
        addressesMe: Bool = false
    ) {
        self.id = id
        self.role = role
        self.speaker = speaker
        self.text = text
        self.language = language
        self.kind = kind
        self.durationSeconds = durationSeconds
        self.nature = nature
        self.blurred = blurred
        self.endToEnd = endToEnd
        self.deleted = deleted
        self.expiresAt = expiresAt
        self.addressesMe = addressesMe
    }
}

/// Le témoin du lecteur : ce que CETTE visite a fait des contenus protégés. Il meurt avec l'écran.
public struct SuggestedReplyWitness: Sendable, Equatable {
    /// Éphémères (à durée ou après lecture) affichés pendant cette visite.
    public let displayed: Set<String>
    /// Floutés ou voilés révélés pendant cette visite.
    public let revealed: Set<String>
    /// Vues uniques ouvertes pendant cette visite, contenu encore en mémoire.
    public let opened: Set<String>
    /// Messages chiffrés de bout en bout déchiffrés sur cet appareil.
    public let decrypted: Set<String>

    public static let empty = SuggestedReplyWitness()

    public init(
        displayed: Set<String> = [],
        revealed: Set<String> = [],
        opened: Set<String> = [],
        decrypted: Set<String> = []
    ) {
        self.displayed = displayed
        self.revealed = revealed
        self.opened = opened
        self.decrypted = decrypted
    }
}

public struct SuggestedReplyContextEntry: Sendable, Equatable {
    /// `Me`, ou une étiquette neutre `A`, `B`… : aucun nom n'entre dans le prompt.
    public let speaker: String
    public let text: String
    public let language: String?

    public init(speaker: String, text: String, language: String?) {
        self.speaker = speaker
        self.text = text
        self.language = language
    }
}

public struct SuggestedReplyContext: Sendable, Equatable {
    public let entries: [SuggestedReplyContextEntry]
    /// Deux à cinq de mes réponses courtes, tirées du SEUL fil courant (D11, #26783), du plus
    /// récent au plus ancien : le modèle y lit mon ton, jamais un contenu à reprendre.
    public let styleExamples: [String]
    /// Les éléments entrés grâce au témoin : la suggestion meurt dès que l'un d'eux en sort.
    public let protectedIds: [String]
    /// La plus proche échéance de destruction du contexte, en millisecondes : la suggestion meurt avec elle.
    public let expiresAt: Int64?

    public init(
        entries: [SuggestedReplyContextEntry],
        styleExamples: [String] = [],
        protectedIds: [String],
        expiresAt: Int64?
    ) {
        self.entries = entries
        self.styleExamples = styleExamples
        self.protectedIds = protectedIds
        self.expiresAt = expiresAt
    }
}

public struct SuggestedRepliesPlanInput: Sendable, Equatable {
    public let items: [SuggestedReplyThreadItem]
    public let witness: SuggestedReplyWitness
    /// L'instant de la décision, en millisecondes depuis l'époque.
    public let now: Int64
    /// Rang 1 du Prisme du lecteur : la langue dans laquelle on lui propose d'écrire.
    public let readerLanguage: String?
    public let enabled: Bool
    public let composerEmpty: Bool
    public let anchorDisplayed: Bool
    public let readOnly: Bool
    public let isGroup: Bool
    public let activeMembers: Int?

    public init(
        items: [SuggestedReplyThreadItem],
        witness: SuggestedReplyWitness,
        now: Int64,
        readerLanguage: String?,
        enabled: Bool,
        composerEmpty: Bool,
        anchorDisplayed: Bool,
        readOnly: Bool,
        isGroup: Bool,
        activeMembers: Int? = nil
    ) {
        self.items = items
        self.witness = witness
        self.now = now
        self.readerLanguage = readerLanguage
        self.enabled = enabled
        self.composerEmpty = composerEmpty
        self.anchorDisplayed = anchorDisplayed
        self.readOnly = readOnly
        self.isGroup = isGroup
        self.activeMembers = activeMembers
    }
}

/// Ce que la loi du déclenchement rend quand elle ne se tait pas.
public struct SuggestedRepliesSuggestion: Sendable, Equatable {
    public let anchorId: String
    public let replyLanguage: String
    public let situation: SuggestedReplySituation?
    /// Le plancher : trois phrases relues, ou rien si la langue n'est pas au catalogue.
    public let floor: [SuggestedReply]
    public let context: SuggestedReplyContext

    public init(
        anchorId: String,
        replyLanguage: String,
        situation: SuggestedReplySituation?,
        floor: [SuggestedReply],
        context: SuggestedReplyContext
    ) {
        self.anchorId = anchorId
        self.replyLanguage = replyLanguage
        self.situation = situation
        self.floor = floor
        self.context = context
    }
}

public enum SuggestedRepliesPlan: Sendable, Equatable {
    case silent(SuggestedReplySilenceReason)
    case suggest(SuggestedRepliesSuggestion)
}
