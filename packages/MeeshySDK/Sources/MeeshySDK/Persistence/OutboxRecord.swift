import Foundation
import GRDB

/// Kind of write mutation persisted in the outbox.
///
/// Raw values are stable on-disk identifiers (column `outbox.kind`) — renaming
/// a case is a migration, not a refactor. New cases MUST be appended ;
/// existing cases MUST NOT have their raw value changed.
///
/// The first four (`.sendMessage`, `.sendReaction`, `.editMessage`,
/// `.deleteMessage`) are the message-centric kinds shipped in Phase 4 §6.
/// The 14 additional cases (Wave 1 Task 3.2) generalize the outbox to all
/// write mutations and key into the gateway `MutationLog` table via
/// `(userId, clientMutationId)`.
///
/// `CaseIterable` is required by `OutboxKindCodableTests` to lock the
/// total surface, by `OutboxKindEnqueuerInventoryGuardTests` (#24895), and by
/// future migration tooling.
///
/// **Un cas neuf a un enfileur de PRODUCTION, ou son absence est DÉCLARÉE.**
/// Un genre sans enfileur compile, se dispatche et se teste exactement comme un
/// genre enfilé — seul le second fait quelque chose, et hors ligne le geste du
/// premier est perdu sans que rien ne rougisse (#24817). Le cliquet part de
/// cette énumération, pas d'un `grep` de `enqueue(` : il exige du cas neuf
/// qu'il se fasse voir du balayage, ou qu'il s'inscrive dans l'un de ses deux
/// inventaires — un chemin dédié (avec le symbole dont un appelant de
/// production est exigé) ou une dette assumée (avec son issue).
public enum OutboxKind: String, Codable, CaseIterable, Sendable {
    // Message-centric (Phase 4 §6 — existing rows in the outbox table use
    // these raw values, do not rename).
    case sendMessage
    case sendReaction
    case editMessage
    case deleteMessage

    // Wave 1 Task 3.2 — non-message mutations. Keyed to the gateway
    // `MutationLog` via `clientMutationId` (`cmid_<uuid>`).
    case markAsRead
    case sendFriendRequest
    /// accept | reject — see `RespondFriendRequestPayload.action`.
    case respondFriendRequest
    case blockUser
    case unblockUser
    /// title, description, avatar — see `UpdateConversationPayload`.
    case updateConversation
    /// Le corps de `PATCH /users/me` en OCTETS, plus l'avatar à part — see
    /// `UpdateProfilePayload` (#24933).
    case updateProfile
    /// language, regional, custom, notifications, privacy — see `UpdateSettingsPayload`.
    case updateSettings
    /// Existing `StoryOfflineQueue` items will migrate here (Tier C). The
    /// payload (`PublishStoryPayload`) holds the offline-queue item id so
    /// the slide snapshot stays in its current JSON file for now.
    case publishStory
    case createPost
    /// Fil rouge du repost (lot 7, tâche 7.5) — porte `POST /posts/:id/repost`,
    /// PAS `.createPost` avec `repostOfId` (porte 3, cross-format, distincte de
    /// la republication simple). Voir `RepostPostPayload`. Un troisième genre,
    /// `.repostStory`, a porté un repost PRIVÉ en conversation : il est retiré
    /// (#24932), aucune cible ne produisant sa charge — repartager une story
    /// dans une conversation passe par `.sendMessage`.
    ///
    /// `targetType` y voyage OBLIGATOIRE
    /// (Loi 5 — « le repost miroite », spec 2026-08-23 §Loi 5) : jamais laissé
    /// au repli serveur `?? PostType.POST`, qui transforme silencieusement
    /// une source éphémère en post permanent.
    case repostPost
    /// R6 — état « vu » d'une story, durable offline (flush FIFO au reconnect).
    /// Idempotent côté gateway (P2002 no-op) ; coalescé par storyId (re-voir la
    /// même story ne stacke pas de doublons).
    case markStoryViewed
    case toggleLikePost
    /// #15997 — « Enregistrer » / « Retirer des favoris », durable hors ligne.
    /// Porte l'état VOULU (`ToggleBookmarkPostPayload.bookmarked`) et se
    /// coalesce par post : seule la dernière intention part au rejeu.
    case toggleBookmarkPost
    case createComment
    case deleteComment
    case toggleLikeComment
    /// Point 7 — consommation d'un média (écoute, visionnage, ouverture,
    /// enregistrement). Volontairement NON coalescé : chaque rapport porte
    /// une trace différente, voir `ReportAttachmentStatusPayload`.
    case reportAttachmentStatus
    /// #8303 — la consommation des messages flamme-œil lus, envoyée à la
    /// SORTIE de la conversation (`POST …/messages/after-read/consume`).
    /// Idempotente côté passerelle : un rejeu ne consomme rien de plus.
    case consumeAfterRead
    /// #9617 — la déclaration d'une capture d'un contenu qui disparaît,
    /// DURABLE : une capture faite hors ligne, socket coupée ou application
    /// tuée s'annonce quand même tant que la passerelle l'accepte (24 h après
    /// la lecture). Idempotente côté passerelle : une annonce au plus par
    /// (acteur, message, sorte de capture).
    case reportContentCapture
}

extension OutboxKind {
    /// Whether a still-pending row of this kind should keep the app's
    /// « Synchronisation… » indicator visible.
    ///
    /// `markAsRead` est un accusé de lecture purement informatif et
    /// idempotent : s'il échoue ou reste coincé (session expirée, etc.) le
    /// contenu de la conversation est malgré tout synchronisé. Le compter
    /// ferait croire à l'utilisateur qu'une synchro est en cours alors que
    /// tout est à jour — c'est précisément le bandeau « bloqué » observé.
    /// `reportAttachmentStatus` relève de la même logique : personne n'attend
    /// qu'un rapport d'écoute parte pour considérer sa conversation à jour.
    /// `markStoryViewed` est le troisième de la famille : « vu » binaire,
    /// idempotent côté gateway (P2002 no-op), coalescé par storyId et sans
    /// destination de navigation (`OutboxUIItem.Source.unknown` → le tap sur la
    /// pastille ne mène nulle part). Le compter rendait la pastille PERMANENTE
    /// dès qu'un « vu » épuisait son budget de tentatives : `.exhausted` est
    /// explicitement surfacé (T14b), l'auto-masquage après 3 cycles a été
    /// retiré et la rétention GC est de 7 jours au boot — d'où le
    /// « Vues story non synchronisées 7/7 » figé en tête d'écran, sans aucun
    /// geste pour l'écarter.
    public var countsTowardSyncIndicator: Bool {
        switch self {
        case .markAsRead, .reportAttachmentStatus, .markStoryViewed, .consumeAfterRead, .reportContentCapture:
            return false
        default:
            return true
        }
    }

    /// **Ce genre porte-t-il un RÉGLAGE de l'utilisateur** — ce que le bandeau
    /// « Modifications en attente » annonce (#24933) ?
    ///
    /// Le bandeau lisait `SettingsActionQueue`, une seconde file durable. Celle-ci
    /// partie, il lit la file unique et ne garde que ces genres : un message non
    /// envoyé n'est pas une « modification en attente », et la pastille de
    /// synchro le dit déjà.
    public var isUserSettingsMutation: Bool {
        switch self {
        case .updateProfile, .updateSettings:
            return true
        default:
            return false
        }
    }

    /// Les mêmes, en valeurs brutes — la forme sous laquelle `OutboxUIItem.Kind`
    /// les porte (`.other(rawValue)`), donc celle que lit une surface.
    ///
    /// `static let` et non `var` : son appelant la lit dans un `filter`, donc une
    /// propriété CALCULÉE reconstruirait l'ensemble une fois par ligne de file et
    /// par émission du flux.
    public static let userSettingsRawValues: Set<String> =
        Set(allCases.filter(\.isUserSettingsMutation).map(\.rawValue))

    /// **Une publication non envoyée attend son AUTEUR, jamais une horloge**
    /// (#13415, demande du porteur). Elle quitte l'appareil à la
    /// confirmation du serveur ou par le geste explicite de l'auteur
    /// (« Supprimer » dans « Publications non envoyées ») — aucune purge par
    /// ancienneté ne la touche.
    public var isKeptUntilTheAuthorDecides: Bool {
        self == .createPost
    }

    public static var keptUntilTheAuthorDecides: [String] {
        allCases.filter(\.isKeptUntilTheAuthorDecides).map(\.rawValue)
    }

    /// **Une ligne TERMINALE de ce genre peut-elle être jetée sans rien perdre ?**
    /// (#5965)
    ///
    /// Quand le budget de rejeu est épuisé, la ligne ne partira plus jamais :
    /// la garder ne sert qu'à ce qu'une surface puisse encore en faire quelque
    /// chose. Deux surfaces le font, et elles décident de cette liste :
    ///
    /// - **la bulle en échec** relit la ligne `.sendMessage` pour rejouer un
    ///   envoi qui PORTE DES MÉDIAS — elle seule tient les identifiants
    ///   d'attachments réellement téléversés
    ///   (`ConversationViewModel.retryMessage`) ;
    /// - **la reprise de brouillon** relit les lignes `.createPost`
    ///   `.exhausted` pour reproposer un post, un réel ou un mood non parti
    ///   (`OfflineQueue.recoverLastUnsentPost`).
    ///
    /// L'énumération va donc dans le sens JETABLE, jamais dans le sens gardé :
    /// un genre qui naît demain est GARDÉ par défaut. Une ligne gardée pour
    /// rien coûte une ligne de base ; une ligne jetée à tort coûte à
    /// l'utilisateur ce qu'il avait écrit — les deux erreurs n'ont pas le même
    /// prix de réparation.
    ///
    /// Ne dit RIEN de ce que la pastille affiche : celle-ci borne toute entrée
    /// terminale à une minute, jetable ou non
    /// (`SyncPillViewModel.terminalDisplayWindow`).
    public var isDiscardableWhenTerminal: Bool {
        switch self {
        case .sendReaction,
             .markAsRead,
             .markStoryViewed,
             .reportAttachmentStatus,
             .consumeAfterRead,
             .reportContentCapture,
             .sendFriendRequest,
             .respondFriendRequest,
             .blockUser,
             .unblockUser,
             .toggleLikePost,
             .toggleBookmarkPost,
             .toggleLikeComment,
             .deleteMessage,
             .deleteComment:
            return true
        case .sendMessage,
             .editMessage,
             .updateConversation,
             .updateProfile,
             .updateSettings,
             .publishStory,
             .createPost,
             .repostPost,
             .createComment:
            return false
        }
    }
}

public enum OutboxStatus: String, Codable, Sendable {
    case pending
    case inflight
    case failed
    case exhausted
}

public struct OutboxRecord: Codable, FetchableRecord, PersistableRecord, Sendable {
    public static let databaseTableName = "outbox"

    public let id: String
    public let kind: OutboxKind
    public let conversationId: String
    public let messageLocalId: String?
    /// Stable end-to-end identifier (`cid_<uuid v4 lowercase>`) used for idempotent
    /// dedup with the gateway and for in-queue coalescing of edit/delete/reaction
    /// records targeting the same message.
    public let clientMessageId: String
    public let payload: Data
    public var status: OutboxStatus
    public var attempts: Int
    public var lastError: String?
    public let createdAt: Date
    public var updatedAt: Date
    public var nextAttemptAt: Date
    /// Task 10, round 2 de revue (Important) — l'instant où CETTE ligne a
    /// été différée pour la PREMIÈRE FOIS parce qu'elle attend sa cible
    /// d'origine de fan-out (`OutboxDeferralError.waitingForFanoutOrigin`).
    /// `nil` tant que la ligne n'a jamais rencontré ce cas.
    ///
    /// Distinct de `createdAt` À DESSEIN : pour une copie de fan-out,
    /// `createdAt` porte l'horodatage du PARTAGE posé par l'extension (voir
    /// `SharePendingShare.createdAt`), qui peut précéder de plusieurs JOURS
    /// l'entrée réelle de cette ligne dans l'outbox — la reprise n'a lieu
    /// qu'au démarrage de l'app (`SharePendingSendConsumer.consumeAll`).
    /// Mesurer `OutboxFlusher.fanoutOriginWaitTimeout` depuis `createdAt`
    /// rouvrait donc, pour toute reprise différée, le défaut Critical corrigé
    /// au round 1. Ce champ, lui, est posé au moment du premier report RÉEL
    /// et PERSISTE avec la ligne (donc survit à un redémarrage de l'app),
    /// sans jamais retoucher `createdAt` — qui porte l'ordre de départ
    /// (l'epsilon du round 1) et la règle « ne pas antidater un partage
    /// repris ».
    public var waitingForFanoutOriginSince: Date?
    /// #10321 — l'auteur a retiré cette publication PENDANT son envoi.
    /// `nil` tant que personne n'a rien demandé. Une ligne `.inflight` ne se
    /// supprime pas sous les pieds du dispatcher (il lit ses fichiers) : on la
    /// MARQUE, le dispatcher relit la marque avant chaque téléversement et avant
    /// le `POST`, et le flusher la retire sans émettre `.applied`. La marque
    /// survit à un redémarrage : une ligne reprise par le reclaim des périmés
    /// s'arrête au premier point de contrôle.
    public var cancelRequestedAt: Date?

    public init(
        id: String = UUID().uuidString,
        kind: OutboxKind,
        conversationId: String,
        messageLocalId: String? = nil,
        clientMessageId: String,
        payload: Data,
        status: OutboxStatus = .pending,
        attempts: Int = 0,
        lastError: String? = nil,
        createdAt: Date = Date(),
        updatedAt: Date = Date(),
        nextAttemptAt: Date = Date(),
        waitingForFanoutOriginSince: Date? = nil,
        cancelRequestedAt: Date? = nil
    ) {
        self.id = id
        self.kind = kind
        self.conversationId = conversationId
        self.messageLocalId = messageLocalId
        self.clientMessageId = clientMessageId
        self.payload = payload
        self.status = status
        self.attempts = attempts
        self.lastError = lastError
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.nextAttemptAt = nextAttemptAt
        self.waitingForFanoutOriginSince = waitingForFanoutOriginSince
        self.cancelRequestedAt = cancelRequestedAt
    }
}
