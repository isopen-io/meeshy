import Foundation
import GRDB

public struct MessageRecord: Codable, FetchableRecord, PersistableRecord, Sendable {
    public static let databaseTableName = "messages"

    /// Les colonnes écrites sur le disque : celles de la ligne, sauf le texte
    /// d'un message chiffré de bout en bout, qui s'écrit en littéral (#12999).
    /// Aucun chemin d'écriture d'un `MessageRecord` ne peut y poser un clair.
    public func encode(to container: inout PersistenceContainer) throws {
        try MessageRecordDiskColumns(record: EndToEndDiskPlaintextLaw.sealed(self)).encode(to: &container)
    }

    // Identity
    public var localId: String
    public var serverId: String?
    public var conversationId: String
    public var senderId: String

    // Content
    public var content: String?
    public var originalLanguage: String
    public var messageType: String
    public var messageSource: String
    public var contentType: String

    // State machine
    public var state: MessageState
    public var retryCount: Int
    public var lastError: String?

    // Encryption
    public var isEncrypted: Bool
    public var encryptionMode: String?
    public var encryptedPayload: Data?

    // Reply / Forward
    public var replyToId: String?
    public var storyReplyToId: String?
    public var forwardedFromId: String?
    public var forwardedFromConversationId: String?
    public var replyToJson: Data?
    public var forwardedFromJson: Data?

    // Ephemeral / Effects
    public var expiresAt: Date?
    /// La DURÉE d'un éphémère, en secondes (#7451 point 4, suite #7508).
    ///
    /// Distincte d'`expiresAt`, et pas redondante avec elle : `expiresAt` est
    /// l'échéance SERVIE pour ce lecteur, que le temps réel ne peut pas porter
    /// (une diffusion de room est la même pour tous, l'échéance est par
    /// destinataire). La durée, elle, est la même pour tout le monde — elle
    /// voyage donc sur `message:new`, et c'est elle que le client recompose
    /// avec sa PREMIÈRE réception locale. Sans elle en base, un éphémère relu
    /// depuis GRDB n'a plus AUCUNE horloge.
    public var ephemeralDuration: Int?
    /// La durée de vie de la conversation, gravée à l'envoi (#26334), et son
    /// échéance : servie, ou comptée ici tant qu'elle ne l'est pas. Lues et
    /// écrites ENSEMBLE par `lifetime` ; deux colonnes pour que le balayage
    /// filtre l'échéance.
    public var lifetimeSeconds: Int?
    public var lifetimeEndsAt: Date?
    public var effectFlags: UInt32
    public var maxViewOnceCount: Int?
    public var viewOnceCount: Int

    // Edit / Delete
    public var isEdited: Bool
    public var editedAt: Date?
    /// #11375 — l'éditeur tiers de la dernière version tel que la passerelle
    /// l'a servi à ce lecteur : le `User.id` du modérateur (ADMIN, BIGBOSS,
    /// lui-même) ou la marque sans identité `"moderator"` ; `nil` quand c'est
    /// l'auteur (ou ligne antérieure).
    public var editedById: String?
    /// #14369 — l'identifiant client tel que la passerelle le sert (`nil` pour
    /// une ligne antérieure, remplie à la revalidation). Lu par la couche
    /// appareil d'un hybride pour rattacher son enveloppe à CE message.
    public var servedClientMessageId: String?
    public var origin: String?
    public var deletedAt: Date?

    // Pin
    public var pinnedAt: Date?
    public var pinnedBy: String?

    // Sender metadata (denormalized for offline display)
    public var senderName: String?
    public var senderUsername: String?
    public var senderColor: String?
    public var senderAvatarURL: String?

    // Delivery tracking
    public var deliveredCount: Int
    public var readCount: Int
    public var deliveredToAllAt: Date?
    public var readByAllAt: Date?
    /// Server's authoritative active-recipient denominator (participants
    /// excluding the sender), persisted so the all-or-nothing indicator survives
    /// a cache reload with the real count instead of the client `memberCount`.
    /// `0` = the server did not provide it; the display then falls back.
    public var recipientCount: Int

    // Timestamps
    public var createdAt: Date
    public var sentAt: Date?
    public var deliveredAt: Date?
    public var readAt: Date?
    public var updatedAt: Date

    // Attachments + Reactions (JSON blobs)
    public var attachmentsJson: Data?
    public var reactionsJson: Data?
    public var reactionCount: Int
    public var currentUserReactionsJson: Data?
    public var mentionedUsersJson: Data?

    // Structured call-summary metadata (JSON blob) for system call messages.
    public var callSummaryJson: Data?

    /// Avis d'arrivée (JSON `JoinNoticeMetadata`) pour les messages système
    /// `member-joined`. Sans cette colonne, le fil ROUVERT perdait le sens de
    /// l'avis et retombait sur le repli français générique.
    public var joinNoticeJson: Data?

    /// Lieu partagé (JSON `SharedPlace`), hissé depuis `APIMessage.location`.
    /// Stocké en texte (pas en `Data`) car décodé/réencodé côté serveur comme
    /// un objet JSON top-level, jamais binaire — cohérent avec les autres
    /// colonnes de position (`PostRecord`/`CommentRecord`, Task 16).
    public var locationJson: String?

    /// Sticker du message (JSON `MessageSticker`), hissé depuis
    /// `APIMessage.sticker` (#4823). Même forme que `locationJson` — texte,
    /// pas `Data` — et même raison d'exister : le pipeline ne stocke jamais
    /// l'`APIMessage` brut, donc un sticker affiché en ligne mais jamais
    /// persisté ici disparaîtrait au relaunch (principe Cache-First).
    public var stickerJson: String?

    /// La carte `url → token` des liens suivis (#9104), en `[TrackedLink]` JSON.
    public var trackedLinksJson: String?

    /// L'auteur n'a pas de compte (`Participant.type == "anonymous"`, #10286).
    /// Le fil ne lit que GRDB : sans cette colonne, ses adresses redevenaient
    /// cliquables au premier rechargement. `nil` (lignes antérieures) ⇒ inconnu.
    public var senderIsAnonymous: Bool?

    /// L'auteur a prouvé un compte (`sender.type` user ou bot, #10286) — ne
    /// gouverne que les liens. `nil` (lignes antérieures, écho sans sender
    /// jamais complété) ⇒ inconnu : liens inertes, sauf message propre ou
    /// système (fail-closed).
    public var senderHasAccount: Bool?

    /// Le contour d'avatar équipé de l'auteur (#10713), en `ServedProfileDecorItem` JSON.
    /// `nil` ⇒ aucun contour (ou ligne antérieure, remplie à la revalidation).
    public var senderRingJson: String?

    /// **L'instant où CE lecteur a ouvert cette vue unique** (#7579) — `nil`
    /// tant qu'il ne l'a pas ouverte. Colonne LOCALE et par personne : ce que
    /// les autres ouvrent n'y touche pas. Non nulle, elle est PERMANENTE : la
    /// ligne reste « déjà ouverte », son contenu purgé, jusqu'à l'échéance d'un
    /// éphémère ou une suppression explicite.
    public var viewOnceOpenedAt: Date?

    // Pre-computed layout (CTFramesetter)
    public var cachedBubbleWidth: Double?
    public var cachedBubbleHeight: Double?
    public var cachedLastLineWidth: Double?
    public var cachedLineCount: Int?
    public var cachedTimestampInline: Bool?
    public var layoutVersion: Int
    public var layoutMaxWidth: Double?

    // Pre-computed display string for the bubble timestamp (avoids DateFormatter in body)
    public var cachedTimeString: String?

    // Change tracking
    public var changeVersion: Int64

    // MARK: - Public memberwise init (required for cross-module usage)

    public init(
        localId: String, serverId: String?,
        conversationId: String, senderId: String,
        content: String?, originalLanguage: String,
        messageType: String, messageSource: String, contentType: String,
        state: MessageState, retryCount: Int, lastError: String?,
        isEncrypted: Bool, encryptionMode: String?, encryptedPayload: Data?,
        replyToId: String?, storyReplyToId: String?,
        forwardedFromId: String?, forwardedFromConversationId: String?,
        replyToJson: Data?, forwardedFromJson: Data?,
        expiresAt: Date?, effectFlags: UInt32,
        maxViewOnceCount: Int?, viewOnceCount: Int,
        isEdited: Bool, editedAt: Date?, deletedAt: Date?,
        pinnedAt: Date?, pinnedBy: String?,
        senderName: String?, senderUsername: String?,
        senderColor: String?, senderAvatarURL: String?,
        deliveredCount: Int, readCount: Int,
        deliveredToAllAt: Date?, readByAllAt: Date?,
        createdAt: Date, sentAt: Date?,
        deliveredAt: Date?, readAt: Date?, updatedAt: Date,
        attachmentsJson: Data?, reactionsJson: Data?,
        reactionCount: Int, currentUserReactionsJson: Data?,
        mentionedUsersJson: Data?,
        cachedBubbleWidth: Double?, cachedBubbleHeight: Double?,
        cachedLastLineWidth: Double?, cachedLineCount: Int?,
        cachedTimestampInline: Bool?,
        layoutVersion: Int, layoutMaxWidth: Double?,
        cachedTimeString: String? = nil,
        changeVersion: Int64,
        callSummaryJson: Data? = nil,
        joinNoticeJson: Data? = nil,
        recipientCount: Int = 0,
        locationJson: String? = nil,
        stickerJson: String? = nil,
        ephemeralDuration: Int? = nil,
        viewOnceOpenedAt: Date? = nil,
        trackedLinksJson: String? = nil,
        senderIsAnonymous: Bool? = nil,
        senderHasAccount: Bool? = nil,
        senderRingJson: String? = nil
    ) {
        self.viewOnceOpenedAt = viewOnceOpenedAt
        self.localId = localId
        self.serverId = serverId
        self.conversationId = conversationId
        self.senderId = senderId
        self.content = content
        self.originalLanguage = originalLanguage
        self.messageType = messageType
        self.messageSource = messageSource
        self.contentType = contentType
        self.state = state
        self.retryCount = retryCount
        self.lastError = lastError
        self.isEncrypted = isEncrypted
        self.encryptionMode = encryptionMode
        self.encryptedPayload = encryptedPayload
        self.replyToId = replyToId
        self.storyReplyToId = storyReplyToId
        self.forwardedFromId = forwardedFromId
        self.forwardedFromConversationId = forwardedFromConversationId
        self.replyToJson = replyToJson
        self.forwardedFromJson = forwardedFromJson
        self.expiresAt = expiresAt
        self.ephemeralDuration = ephemeralDuration
        self.effectFlags = effectFlags
        self.maxViewOnceCount = maxViewOnceCount
        self.viewOnceCount = viewOnceCount
        self.isEdited = isEdited
        self.editedAt = editedAt
        self.deletedAt = deletedAt
        self.pinnedAt = pinnedAt
        self.pinnedBy = pinnedBy
        self.senderName = senderName
        self.senderUsername = senderUsername
        self.senderColor = senderColor
        self.senderAvatarURL = senderAvatarURL
        self.deliveredCount = deliveredCount
        self.readCount = readCount
        self.deliveredToAllAt = deliveredToAllAt
        self.readByAllAt = readByAllAt
        self.createdAt = createdAt
        self.sentAt = sentAt
        self.deliveredAt = deliveredAt
        self.readAt = readAt
        self.updatedAt = updatedAt
        self.attachmentsJson = attachmentsJson
        self.reactionsJson = reactionsJson
        self.reactionCount = reactionCount
        self.currentUserReactionsJson = currentUserReactionsJson
        self.mentionedUsersJson = mentionedUsersJson
        self.cachedBubbleWidth = cachedBubbleWidth
        self.cachedBubbleHeight = cachedBubbleHeight
        self.cachedLastLineWidth = cachedLastLineWidth
        self.cachedLineCount = cachedLineCount
        self.cachedTimestampInline = cachedTimestampInline
        self.layoutVersion = layoutVersion
        self.layoutMaxWidth = layoutMaxWidth
        self.cachedTimeString = cachedTimeString
        self.changeVersion = changeVersion
        self.callSummaryJson = callSummaryJson
        self.joinNoticeJson = joinNoticeJson
        self.recipientCount = recipientCount
        self.locationJson = locationJson
        self.stickerJson = stickerJson
        self.trackedLinksJson = trackedLinksJson
        self.senderIsAnonymous = senderIsAnonymous
        self.senderHasAccount = senderHasAccount
        self.senderRingJson = senderRingJson
    }

    // MARK: - Timestamp pre-compute helper

    public static func computeTimeString(for date: Date) -> String {
        TimeStringCache.shared.format(date)
    }
}

// Thread-safe singleton formatter — avoids per-call DateFormatter allocations.
// DateFormatter.string(from:) is not thread-safe; Locked serializes concurrent callers.
public final class TimeStringCache: Sendable {
    public static let shared = TimeStringCache()

    private let formatter = Locked(uncheckedState: TimeStringCache.makeFormatter())

    private static func makeFormatter() -> DateFormatter {
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        f.locale = Locale.current
        return f
    }

    public func format(_ date: Date) -> String {
        formatter.read { $0.string(from: date) }
    }
}

// (O1) Equatable via changeVersion — O(1) per record, no blob comparison.
// INVARIANT (grdb-04) : toute écriture qui doit être visible par un
// consommateur de diff/refresh (MessageStore.refreshFromDB) DOIT bumper
// changeVersion — un changement d'état qui ne le fait pas est invisible à
// cette égalité et son refresh est silencieusement avalé.
extension MessageRecord: Equatable {
    public static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.localId == rhs.localId && lhs.changeVersion == rhs.changeVersion
    }
}
