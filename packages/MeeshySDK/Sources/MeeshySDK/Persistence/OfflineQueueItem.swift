import Foundation

// MARK: - Offline Queue Item

// Extrait d'`OfflineQueue.swift` (3 297 lignes, très au-delà du plafond DUR de
// 1 200 de la directive 2026-09-02, qui INTERDIT d'ajouter à un fichier hors
// budget) : l'ancre de la pièce citée (#6164) doit survivre à un envoi mis en
// file — on extrait d'abord, on ajoute ensuite.
//
// Le découpage suit la RESPONSABILITÉ, pas une tranche : l'ITEM est ce qu'on
// met dans la file, la FILE est l'acteur qui l'ordonne, le persiste et le
// rejoue. L'item ne connaît ni GRDB ni Combine — il se relit seul, et c'est
// ce que la séparation rend visible.

public struct OfflineQueueItem: Codable, Identifiable, Sendable {
    public let id: String
    /// Stable end-to-end identifier (`cid_<uuid v4 lowercase>`) used to dedup
    /// the message on the server (see `MessagingService.handleMessage`
    /// catch-P2002 pattern in the gateway) and to coalesce in-queue actions
    /// targeting the same logical message (edit-after-send, delete-after-edit,
    /// etc.). Replaces the legacy `temp_/offline_/retry_*` prefixed local ids.
    public let clientMessageId: String
    /// Backwards-compatible alias surfaced as `tempId` to existing consumers
    /// (Combine subscribers, optimistic UI, persisted message cache rows).
    /// Now identical to `clientMessageId` — the legacy local-id prefix scheme
    /// has been removed end-to-end as of Phase 4.
    public var tempId: String { clientMessageId }
    public let conversationId: String
    public let content: String
    public let originalLanguage: String?
    public let replyToId: String?
    /// La story ou l'humeur que ce message cite (#10820) : une réponse mise
    /// en file la garde au rejeu. Absente des lignes écrites avant elle.
    public let storyReplyToId: String?
    public let forwardedFromId: String?
    public let forwardedFromConversationId: String?
    public let attachmentIds: [String]?
    /// Raw values of `AttachmentKind` aligned with `attachmentIds` by index.
    /// `nil` when the queue item was created before this field existed (old
    /// on-disk rows decoded after a SDK upgrade) — the mapper falls back to
    /// `.image` per spec §4.2 in that case. Optional so the synthesized
    /// `Decodable` keeps reading legacy payloads without migration.
    public let attachmentKinds: [String]?
    /// Local filesystem path to a pending audio file kept under
    /// `Documents/pending-audio/<clientMessageId>.m4a` while the message
    /// waits for upload. `nil` for non-audio messages. The pattern is
    /// write-ahead: `OutboxRecord` is inserted FIRST (status `.pending`
    /// referencing this path), then the audio bytes are copied to disk.
    /// Boot recovery (`OfflineQueue.bootRecovery`) detects records whose
    /// referenced file is missing and marks them `.failed`.
    public let localAudioPath: String?
    /// Relative paths to N pending audio files for a MULTI-TRACK audio message,
    /// stored under `Documents/pending-audio/<clientMessageId>/<index>.m4a`.
    /// `nil` for non-audio and for legacy single-audio messages (which use
    /// `localAudioPath`). Decoded with `decodeIfPresent` so on-disk rows
    /// written before this field existed keep decoding without migration.
    public let localAudioPaths: [String]?
    /// Relative paths to N pending VISUAL media files (image/video) for an
    /// offline photo/video message, under
    /// `Documents/pending-media/<clientMessageId>/<index>.<ext>`. The original
    /// file extension is PRESERVED so the dispatcher can derive the upload MIME
    /// per file. `nil` for non-visual messages. Decoded with `decodeIfPresent`
    /// so on-disk rows written before this field existed keep decoding without
    /// migration (S7b — durable offline media, parity with `localAudioPaths`).
    public let localMediaPaths: [String]?
    /// Le nom d'ORIGINE de chaque fichier de `localMediaPaths` — ou de
    /// `localAudioPaths`, une ligne ne portant jamais les deux —, aligné par
    /// index (#11531, #11166) : le chemin disque reste `<index>.<ext>` — le nom choisi
    /// par une autre app n'entre jamais dans un chemin —, le nom voyage ici
    /// jusqu'au `filename` TUS. `nil` pour un fichier sans nom connu ET pour
    /// les lignes écrites avant ce champ (`decodeIfPresent`).
    public let localMediaOriginalNames: [String?]?
    /// Lieu partagé attaché au message (Lot 2 — chaîne d'écriture du lieu).
    /// Rejoué tel quel par le dispatcher sous la clé `location` du corps REST.
    /// `nil` pour un message sans lieu ET pour les lignes écrites avant ce
    /// champ — décodé en `decodeIfPresent` pour que les payloads déjà sur le
    /// disque des utilisateurs continuent à décoder sans migration (même
    /// convention que `attachmentKinds` / `localAudioPaths`).
    public let location: SharedPlace?
    /// Sticker du message (#4823) — ce que le PNG rejoué REPRÉSENTE, rejoué
    /// par le dispatcher sous la clé `sticker` (REST et socket) à côté des
    /// pièces jointes remontées. `nil` pour un message sans sticker ET pour
    /// les lignes écrites avant ce champ — même convention `decodeIfPresent`
    /// que `location`, pour que les payloads déjà sur disque décodent sans
    /// migration.
    public let sticker: MessageSticker?
    /// Fan-out de partage — le `clientMessageId` LOCAL de la cible qui porte
    /// les octets. Au moment de l'enfilage, cette cible n'a pas encore été
    /// envoyée : son identifiant SERVEUR n'existe pas. `OutboxDispatcher` le
    /// résout au moment de partir (`PendingIdRecord`) et, à défaut, réessaie
    /// plus tard. `nil` pour tout message ordinaire ET pour les lignes écrites
    /// avant ce champ — décodé en `decodeIfPresent` pour que les payloads déjà
    /// sur le disque des utilisateurs continuent à décoder sans migration
    /// (même convention que `attachmentKinds` / `localAudioPaths`).
    public let copyAttachmentsFromClientMessageId: String?
    /// Fan-out de partage — l'identifiant SERVEUR de la cible d'origine,
    /// quand il est DÉJÀ connu au moment de l'enfilage. Cas unique :
    /// `SharePendingSendConsumer` reprend une fiche dont l'origine a été
    /// servie par l'EXTENSION de partage, qui poste directement en REST sans
    /// jamais écrire de ligne locale — `PendingIdRecord` (alimenté par
    /// `applyEvent(.serverAck)` sur un envoi APP) ne peut donc jamais
    /// résoudre `copyAttachmentsFromClientMessageId` pour ce cas précis. La
    /// fiche de reprise porte déjà `serverMessageId` par cible ; ce champ le
    /// transporte jusqu'au dispatcher pour l'utiliser DIRECTEMENT, sans
    /// passer par une traduction GRDB qui ne peut pas aboutir. `nil` pour
    /// tout message ordinaire, pour une origine partie par l'app (résolution
    /// via `PendingIdRecord`, chemin inchangé), et pour les lignes écrites
    /// avant ce champ — même convention `decodeIfPresent`.
    public let copyAttachmentsFromServerMessageId: String?
    /// **L'ANCRE de la pièce citée** (#6164), rejouée telle quelle par le
    /// dispatcher sous la clé `attachmentReplyTo` du corps REST.
    ///
    /// Un identifiant NU, pas un `QuotedAttachmentSend` : ce qui se persiste
    /// doit se relire, et une file écrite avant ce champ ne connaît aucun type.
    /// Le dispatcher le rehabille au moment de partir — le seul endroit qui
    /// compose un corps.
    ///
    /// **Ce champ est la raison pour laquelle le repli socket refuse un envoi
    /// qui le porte** (`ConversationViewModel.sendMessage`) : le canal socket
    /// perdrait l'ancre en silence, alors que l'outbox la préserve. Sans lui,
    /// une réponse composée sur la troisième photo d'un carrousel partirait,
    /// après un échec réseau, en citant la première.
    ///
    /// `nil` pour toute réponse ordinaire ET pour les lignes écrites avant ce
    /// champ — même convention `decodeIfPresent` que `location` et `sticker`,
    /// pour que les payloads déjà sur disque décodent sans migration.
    public let attachmentReplyTo: String?
    /// **Les pièces CHOISIES d'un transfert** (#9914, #10947), rejouées sous la
    /// clé `forwardedAttachmentIds`. `nil` = tout le lot, et pour les lignes
    /// écrites avant ce champ (`decodeIfPresent`).
    public let forwardedAttachmentIds: [String]?
    /// **La protection armée à l'envoi** (#8303) — les bits de cycle de vie
    /// (`MessageProtectionIntent.lifecycleFlags`) et la durée d'un éphémère.
    ///
    /// Le rejeu les perdait TOUS : un message flouté, à vue unique ou éphémère
    /// envoyé hors ligne repartait en clair — alors que l'envoi en ligne
    /// renvoie ses échecs ici en affirmant que « l'outbox les préserve ».
    /// `nil` pour un message non protégé ET pour les lignes écrites avant ce
    /// champ (`decodeIfPresent`, même convention que `location`).
    public let protectionFlags: UInt32?
    public let ephemeralDuration: Int?
    public let createdAt: Date
    public var origin: String?
    /// Le Bring que ce message porte (#26050), rejoué sous la même clé que l'envoi direct. `nil` pour les lignes écrites
    /// avant ce champ.
    public var bringLink: BringLink?
    /// Comment chaque fichier de la ligne est né et ce qu'est un audio (#21179), aligné par index sur
    /// `localMediaPaths` ou `localAudioPaths` : le rejeu le redéclare au téléversement.
    public var mediaProvenances: [UploadProvenance]?

    public func mediaProvenance(at index: Int) -> UploadProvenance {
        guard let provenances = mediaProvenances, provenances.indices.contains(index) else { return .none }
        return provenances[index]
    }

    /// Le nom d'origine du fichier `index` de la ligne, s'il est connu.
    public func originalMediaName(at index: Int) -> String? {
        guard let names = localMediaOriginalNames, names.indices.contains(index) else { return nil }
        return names[index]
    }

    /// La protection que le dispatcher rejoue — l'intention reconstruite
    /// depuis ce que la ligne a persisté, TELLE QUELLE : la ligne a déjà
    /// traversé le composeur et la contagion, un flou et une vue unique qui y
    /// cohabitent viennent d'une citation floue (#8567).
    public var replayProtection: MessageProtectionIntent {
        let flags = MessageEffectFlags(rawValue: protectionFlags ?? 0)
        return MessageProtectionIntent(
            ephemeralDurationSeconds: ephemeralDuration,
            ephemeralAfterRead: flags.contains(.ephemeralAfterRead),
            isBlurred: flags.contains(.blurred),
            isViewOnce: flags.contains(.viewOnce),
            maxViewOnceCount: nil,
            veilsMayCombine: ()
        )
    }

    public init(
        conversationId: String,
        content: String,
        clientMessageId: String,
        originalLanguage: String? = nil,
        replyToId: String? = nil,
        storyReplyToId: String? = nil,
        forwardedFromId: String? = nil,
        forwardedFromConversationId: String? = nil,
        attachmentIds: [String]? = nil,
        attachmentKinds: [String]? = nil,
        localAudioPath: String? = nil,
        localAudioPaths: [String]? = nil,
        localMediaPaths: [String]? = nil,
        localMediaOriginalNames: [String?]? = nil,
        location: SharedPlace? = nil,
        sticker: MessageSticker? = nil,
        copyAttachmentsFromClientMessageId: String? = nil,
        copyAttachmentsFromServerMessageId: String? = nil,
        attachmentReplyTo: String? = nil,
        forwardedAttachmentIds: [String]? = nil,
        protection: MessageProtectionIntent = .none
    ) {
        self.id = UUID().uuidString
        self.protectionFlags = protection.persistedFlags
        self.ephemeralDuration = protection.ephemeralDurationSeconds
        self.clientMessageId = clientMessageId
        self.conversationId = conversationId
        self.content = content
        self.originalLanguage = originalLanguage
        self.replyToId = replyToId
        self.storyReplyToId = storyReplyToId
        self.forwardedFromId = forwardedFromId
        self.forwardedFromConversationId = forwardedFromConversationId
        self.attachmentIds = attachmentIds
        self.attachmentKinds = attachmentKinds
        self.localAudioPath = localAudioPath
        self.localAudioPaths = localAudioPaths
        self.localMediaPaths = localMediaPaths
        self.localMediaOriginalNames = localMediaOriginalNames
        self.location = location
        self.sticker = sticker
        self.copyAttachmentsFromClientMessageId = copyAttachmentsFromClientMessageId
        self.copyAttachmentsFromServerMessageId = copyAttachmentsFromServerMessageId
        self.attachmentReplyTo = attachmentReplyTo
        self.forwardedAttachmentIds = forwardedAttachmentIds
        self.createdAt = Date()
    }

    /// Decoder-friendly init that accepts a pre-existing `id` and `createdAt`,
    /// used when re-hydrating from `OutboxRecord.payload` at boot or retry time.
    public init(
        id: String,
        clientMessageId: String,
        conversationId: String,
        content: String,
        originalLanguage: String?,
        replyToId: String?,
        storyReplyToId: String? = nil,
        forwardedFromId: String?,
        forwardedFromConversationId: String?,
        attachmentIds: [String]?,
        attachmentKinds: [String]? = nil,
        localAudioPath: String?,
        localAudioPaths: [String]? = nil,
        localMediaPaths: [String]? = nil,
        localMediaOriginalNames: [String?]? = nil,
        mediaProvenances: [UploadProvenance]? = nil,
        location: SharedPlace? = nil,
        sticker: MessageSticker? = nil,
        copyAttachmentsFromClientMessageId: String? = nil,
        copyAttachmentsFromServerMessageId: String? = nil,
        attachmentReplyTo: String? = nil,
        forwardedAttachmentIds: [String]? = nil,
        protectionFlags: UInt32? = nil,
        ephemeralDuration: Int? = nil,
        createdAt: Date
    ) {
        self.id = id
        self.protectionFlags = protectionFlags
        self.ephemeralDuration = ephemeralDuration
        self.clientMessageId = clientMessageId
        self.conversationId = conversationId
        self.content = content
        self.originalLanguage = originalLanguage
        self.replyToId = replyToId
        self.storyReplyToId = storyReplyToId
        self.forwardedFromId = forwardedFromId
        self.forwardedFromConversationId = forwardedFromConversationId
        self.attachmentIds = attachmentIds
        self.attachmentKinds = attachmentKinds
        self.localAudioPath = localAudioPath
        self.localAudioPaths = localAudioPaths
        self.localMediaPaths = localMediaPaths
        self.localMediaOriginalNames = localMediaOriginalNames
        self.mediaProvenances = mediaProvenances
        self.location = location
        self.sticker = sticker
        self.copyAttachmentsFromClientMessageId = copyAttachmentsFromClientMessageId
        self.copyAttachmentsFromServerMessageId = copyAttachmentsFromServerMessageId
        self.attachmentReplyTo = attachmentReplyTo
        self.forwardedAttachmentIds = forwardedAttachmentIds
        self.createdAt = createdAt
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case clientMessageId
        case conversationId
        case content
        case originalLanguage
        case replyToId
        case storyReplyToId
        case forwardedFromId
        case forwardedFromConversationId
        case attachmentIds
        case attachmentKinds
        case localAudioPath
        case localAudioPaths
        case localMediaPaths
        case localMediaOriginalNames
        case location
        case sticker
        case copyAttachmentsFromClientMessageId
        case copyAttachmentsFromServerMessageId
        case attachmentReplyTo
        case forwardedAttachmentIds
        case protectionFlags
        case ephemeralDuration
        case createdAt
        case origin
        case bringSent, bringReplyTo
        case mediaProvenances
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.clientMessageId = try c.decode(String.self, forKey: .clientMessageId)
        self.conversationId = try c.decode(String.self, forKey: .conversationId)
        self.content = try c.decode(String.self, forKey: .content)
        self.originalLanguage = try c.decodeIfPresent(String.self, forKey: .originalLanguage) ?? nil
        self.replyToId = try c.decodeIfPresent(String.self, forKey: .replyToId) ?? nil
        self.storyReplyToId = try c.decodeIfPresent(String.self, forKey: .storyReplyToId)
        self.forwardedFromId = try c.decodeIfPresent(String.self, forKey: .forwardedFromId) ?? nil
        self.forwardedFromConversationId = try c.decodeIfPresent(String.self, forKey: .forwardedFromConversationId) ?? nil
        self.attachmentIds = try c.decodeIfPresent([String].self, forKey: .attachmentIds) ?? nil
        self.attachmentKinds = try c.decodeIfPresent([String].self, forKey: .attachmentKinds) ?? nil
        self.localAudioPath = try c.decodeIfPresent(String.self, forKey: .localAudioPath) ?? nil
        self.localAudioPaths = try c.decodeIfPresent([String].self, forKey: .localAudioPaths) ?? nil
        self.localMediaPaths = try c.decodeIfPresent([String].self, forKey: .localMediaPaths) ?? nil
        self.localMediaOriginalNames = try c.decodeIfPresent([String?].self, forKey: .localMediaOriginalNames)
        // Clé absente des lignes écrites avant ce champ → nil, jamais d'échec.
        self.location = try c.decodeIfPresent(SharedPlace.self, forKey: .location)
        // Même tolérance : un sticker sans rien à porter (clé présente mais vide)
        // vaut absent ; celui de « Mes stickers » garde son `stickerId` au rejeu (#9635).
        self.sticker = try c.decodeIfPresent(MessageSticker.self, forKey: .sticker)?.ifWireWorthy
        self.copyAttachmentsFromClientMessageId = try c.decodeIfPresent(String.self, forKey: .copyAttachmentsFromClientMessageId)
        self.copyAttachmentsFromServerMessageId = try c.decodeIfPresent(String.self, forKey: .copyAttachmentsFromServerMessageId)
        self.attachmentReplyTo = try c.decodeIfPresent(String.self, forKey: .attachmentReplyTo)
        self.forwardedAttachmentIds = try c.decodeIfPresent([String].self, forKey: .forwardedAttachmentIds)
        self.protectionFlags = try c.decodeIfPresent(UInt32.self, forKey: .protectionFlags)
        self.ephemeralDuration = try c.decodeIfPresent(Int.self, forKey: .ephemeralDuration)
        self.createdAt = try c.decode(Date.self, forKey: .createdAt)
        self.origin = try c.decodeIfPresent(String.self, forKey: .origin)
        self.bringLink = BringLink(
            sent: try c.decodeIfPresent(String.self, forKey: .bringSent),
            replyTo: try c.decodeIfPresent(String.self, forKey: .bringReplyTo)
        )
        self.mediaProvenances = (try? c.decodeIfPresent([UploadProvenance].self, forKey: .mediaProvenances)) ?? nil
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(clientMessageId, forKey: .clientMessageId)
        try c.encode(conversationId, forKey: .conversationId)
        try c.encode(content, forKey: .content)
        try c.encodeIfPresent(originalLanguage, forKey: .originalLanguage)
        try c.encodeIfPresent(replyToId, forKey: .replyToId)
        try c.encodeIfPresent(storyReplyToId, forKey: .storyReplyToId)
        try c.encodeIfPresent(forwardedFromId, forKey: .forwardedFromId)
        try c.encodeIfPresent(forwardedFromConversationId, forKey: .forwardedFromConversationId)
        try c.encodeIfPresent(attachmentIds, forKey: .attachmentIds)
        try c.encodeIfPresent(attachmentKinds, forKey: .attachmentKinds)
        try c.encodeIfPresent(localAudioPath, forKey: .localAudioPath)
        try c.encodeIfPresent(localAudioPaths, forKey: .localAudioPaths)
        try c.encodeIfPresent(localMediaPaths, forKey: .localMediaPaths)
        try c.encodeIfPresent(localMediaOriginalNames, forKey: .localMediaOriginalNames)
        try c.encodeIfPresent(location, forKey: .location)
        try c.encodeIfPresent(sticker, forKey: .sticker)
        try c.encodeIfPresent(copyAttachmentsFromClientMessageId, forKey: .copyAttachmentsFromClientMessageId)
        try c.encodeIfPresent(copyAttachmentsFromServerMessageId, forKey: .copyAttachmentsFromServerMessageId)
        try c.encodeIfPresent(attachmentReplyTo, forKey: .attachmentReplyTo)
        try c.encodeIfPresent(forwardedAttachmentIds, forKey: .forwardedAttachmentIds)
        try c.encodeIfPresent(protectionFlags, forKey: .protectionFlags)
        try c.encodeIfPresent(ephemeralDuration, forKey: .ephemeralDuration)
        try c.encode(createdAt, forKey: .createdAt)
        try c.encodeIfPresent(origin, forKey: .origin)
        try c.encodeIfPresent(bringLink?.sent, forKey: .bringSent)
        try c.encodeIfPresent(bringLink?.replyTo, forKey: .bringReplyTo)
        try c.encodeIfPresent(mediaProvenances, forKey: .mediaProvenances)
    }
}

extension MessageProtectionIntent {
    /// Les bits que la file persiste — `nil` pour un envoi non protégé, la
    /// forme des lignes écrites avant la protection (#8303, #8350).
    var persistedFlags: UInt32? {
        isEmpty ? nil : lifecycleFlags.rawValue
    }
}

extension OfflineQueueItem {
    func carrying(_ link: BringLink?) -> OfflineQueueItem {
        var item = self
        item.bringLink = link
        return item
    }
}
