package me.meeshy.sdk.socket

import me.meeshy.sdk.model.socket.SocketEventNames
import me.meeshy.sdk.model.socket.SocketMessageFrame
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.serializer
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiNotification
import me.meeshy.sdk.notification.NotificationCountsSocketEvent
import me.meeshy.sdk.notification.NotificationDeletedBulkSocketEvent
import me.meeshy.sdk.notification.NotificationDeletedSocketEvent
import me.meeshy.sdk.notification.NotificationReadBulkSocketEvent
import me.meeshy.sdk.notification.NotificationReadSocketEvent
import me.meeshy.sdk.model.ReactionUpdateEvent
import me.meeshy.sdk.model.game.GameUpdatedEvent
import me.meeshy.sdk.model.packs.PackInstallationUpdatedEvent
import me.meeshy.sdk.model.profile.ProfileDecorUpdatedEvent
import me.meeshy.sdk.model.kernel.KernelStateSocketEvent
import me.meeshy.sdk.model.profile.ProfileUpdatedEvent
import me.meeshy.sdk.model.ReadStatusUpdatedEvent
import me.meeshy.sdk.model.TranslationEvent
import me.meeshy.sdk.model.TranscriptionReadyEvent
import me.meeshy.sdk.model.TypingEvent
import me.meeshy.sdk.model.UnreadUpdateEvent
import me.meeshy.sdk.model.UserStatusEvent
import me.meeshy.sdk.model.UserUpdatedEvent
import me.meeshy.sdk.model.identity.UserIdentityUpdatedEvent
import me.meeshy.sdk.model.MessageDeletedEvent
import me.meeshy.sdk.model.MessageExpiredEvent
import me.meeshy.sdk.model.MessagePinnedEvent
import me.meeshy.sdk.model.MessageUnpinnedEvent
import me.meeshy.sdk.model.AudioTranslationEvent
import me.meeshy.sdk.model.ConversationEncryptionChangedSocketEvent
import me.meeshy.sdk.model.ConversationUpdatedSocketEvent
import me.meeshy.sdk.model.PresenceSnapshotEvent
import me.meeshy.sdk.model.ParticipantJoinedEvent
import me.meeshy.sdk.model.ParticipantLeftEvent
import me.meeshy.sdk.model.ParticipantUnbannedEvent
import me.meeshy.sdk.model.ParticipantBannedEvent
import me.meeshy.sdk.model.ParticipantRoleUpdatedEvent
import me.meeshy.sdk.model.ConversationClosedSocketEvent
import me.meeshy.sdk.model.ConversationObsoletedSocketEvent
import me.meeshy.sdk.model.ConversationDeletedSocketEvent
import me.meeshy.sdk.model.ConversationRestoredSocketEvent
import me.meeshy.sdk.model.LiveLocationStartedEvent
import me.meeshy.sdk.model.LiveLocationUpdatedEvent
import me.meeshy.sdk.model.LiveLocationStoppedEvent
import me.meeshy.sdk.socket.SocketInboundRoute.Companion.emitOrLog
import me.meeshy.sdk.sync.SyncSeqTracker
import org.json.JSONObject
import kotlinx.coroutines.Dispatchers
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Subscribes to messaging-domain Socket.IO events (ARCHITECTURE.md §3).
 * Mirrors iOS MessageSocketManager — event naming: entity:action-word (hyphens).
 *
 * Call [attach] once after socket connection is established.
 * All flows are hot SharedFlows; late subscribers miss prior events (no replay).
 */
@Singleton
class MessageSocketManager @Inject constructor(
    private val socketManager: SocketManager,
    private val json: Json,
    private val syncSeqTracker: SyncSeqTracker,
    private val router: SocketEventRouter,
) {
    internal constructor(
        socketManager: SocketManager,
        json: Json,
        syncSeqTracker: SyncSeqTracker,
    ) : this(
        socketManager, json, syncSeqTracker,
        SocketEventRouter(SocketEventRegistrar { event, callback -> socketManager.on(event, callback) }, Dispatchers.Default),
    )

    private val _messageReceived = SocketInboundRoute.subject<ApiMessage>()
    private val _messageEdited = SocketInboundRoute.subject<ApiMessage>()
    private val _messageDeleted = SocketInboundRoute.subject<MessageDeletedEvent>()
    private val _messageExpired = SocketInboundRoute.subject<MessageExpiredEvent>()
    private val _messagePinned = SocketInboundRoute.subject<MessagePinnedEvent>()
    private val _messageUnpinned = SocketInboundRoute.subject<MessageUnpinnedEvent>()
    private val _typingStarted = SocketInboundRoute.subject<TypingEvent>()
    private val _typingStopped = SocketInboundRoute.subject<TypingEvent>()
    private val _reactionAdded = SocketInboundRoute.subject<ReactionUpdateEvent>()
    private val _reactionRemoved = SocketInboundRoute.subject<ReactionUpdateEvent>()
    private val _unreadUpdated = SocketInboundRoute.subject<UnreadUpdateEvent>()
    private val _translationReceived = SocketInboundRoute.subject<TranslationEvent>()
    private val _transcriptionReady = SocketInboundRoute.subject<TranscriptionReadyEvent>()
    private val _audioTranslationReady = SocketInboundRoute.subject<AudioTranslationEvent>()
    private val _conversationUpdated = SocketInboundRoute.subject<ConversationUpdatedSocketEvent>()
    private val _encryptionChanged = SocketInboundRoute.subject<ConversationEncryptionChangedSocketEvent>()
    private val _conversationDeleted = SocketInboundRoute.subject<ConversationDeletedSocketEvent>()
    private val _conversationRestored = SocketInboundRoute.subject<ConversationRestoredSocketEvent>()
    private val _conversationClosed = SocketInboundRoute.subject<ConversationClosedSocketEvent>()
    private val _conversationObsoleted = SocketInboundRoute.subject<ConversationObsoletedSocketEvent>()
    private val _userStatus = SocketInboundRoute.subject<UserStatusEvent>()
    private val _userUpdated = SocketInboundRoute.subject<UserUpdatedEvent>()
    private val _userIdentityUpdated = SocketInboundRoute.subject<UserIdentityUpdatedEvent>()
    private val _presenceSnapshot = SocketInboundRoute.subject<PresenceSnapshotEvent>()
    private val _participantLeft = SocketInboundRoute.subject<ParticipantLeftEvent>()
    private val _participantBanned = SocketInboundRoute.subject<ParticipantBannedEvent>()
    private val _participantJoined = SocketInboundRoute.subject<ParticipantJoinedEvent>()
    private val _participantUnbanned = SocketInboundRoute.subject<ParticipantUnbannedEvent>()
    private val _participantRoleUpdated = SocketInboundRoute.subject<ParticipantRoleUpdatedEvent>()
    private val _readStatusUpdated = SocketInboundRoute.subject<ReadStatusUpdatedEvent>()
    private val _liveLocationStarted = SocketInboundRoute.subject<LiveLocationStartedEvent>()
    private val _liveLocationUpdated = SocketInboundRoute.subject<LiveLocationUpdatedEvent>()
    private val _liveLocationStopped = SocketInboundRoute.subject<LiveLocationStoppedEvent>()
    private val _notificationReceived = SocketInboundRoute.subject<ApiNotification>()
    private val _notificationRead = SocketInboundRoute.subject<NotificationReadSocketEvent>()
    private val _notificationReadBulk = SocketInboundRoute.subject<NotificationReadBulkSocketEvent>()
    private val _notificationDeleted = SocketInboundRoute.subject<NotificationDeletedSocketEvent>()
    private val _notificationDeletedBulk = SocketInboundRoute.subject<NotificationDeletedBulkSocketEvent>()
    private val _notificationCounts = SocketInboundRoute.subject<NotificationCountsSocketEvent>()
    private val _profileDecorUpdated = SocketInboundRoute.subject<ProfileDecorUpdatedEvent>()
    private val _profileUpdated = SocketInboundRoute.subject<ProfileUpdatedEvent>()
    private val _kernelState = SocketInboundRoute.subject<KernelStateSocketEvent>()
    private val _packInstallationUpdated = SocketInboundRoute.subject<PackInstallationUpdatedEvent>()
    private val _gameUpdated = SocketInboundRoute.subject<GameUpdatedEvent>()

    val messageReceived: SharedFlow<ApiMessage> = _messageReceived.exposed()
    val messageEdited: SharedFlow<ApiMessage> = _messageEdited.exposed()
    val messageDeleted: SharedFlow<MessageDeletedEvent> = _messageDeleted.exposed()
    /**
     * `message:expired` — server-initiated twin of `messageDeleted` for a
     * self-destructing message burned by `ExpiredMessagesCleanupService`
     * rather than a user request. Same local effect (drop the bubble),
     * distinct flow so a consumer that needs to tell the two apart can.
     */
    val messageExpired: SharedFlow<MessageExpiredEvent> = _messageExpired.exposed()
    val messagePinned: SharedFlow<MessagePinnedEvent> = _messagePinned.exposed()
    val messageUnpinned: SharedFlow<MessageUnpinnedEvent> = _messageUnpinned.exposed()
    val typingStarted: SharedFlow<TypingEvent> = _typingStarted.exposed()
    val typingStopped: SharedFlow<TypingEvent> = _typingStopped.exposed()
    val reactionAdded: SharedFlow<ReactionUpdateEvent> = _reactionAdded.exposed()
    val reactionRemoved: SharedFlow<ReactionUpdateEvent> = _reactionRemoved.exposed()
    val unreadUpdated: SharedFlow<UnreadUpdateEvent> = _unreadUpdated.exposed()
    /**
     * La traduction d'un message. UN seul canal la porte, `message:translation`.
     *
     * Il y en avait deux : `message:translated` alimentait un flow
     * `translationCompleted` jumeau, dont le collecteur appliquait exactement
     * le même merge. Ce nom-là n'a jamais été émis par la passerelle — le
     * contrat le déclarait, personne ne le produisait (cycle 77).
     */
    val translationReceived: SharedFlow<TranslationEvent> = _translationReceived.exposed()
    val transcriptionReady: SharedFlow<TranscriptionReadyEvent> = _transcriptionReady.exposed()
    val audioTranslationReady: SharedFlow<AudioTranslationEvent> = _audioTranslationReady.exposed()
    val conversationUpdated: SharedFlow<ConversationUpdatedSocketEvent> = _conversationUpdated.exposed()
    /** `conversation:encryption-changed` (#12956) — `EndToEndRegimeBinding` en retient l'activation e2ee. */
    val encryptionChanged: SharedFlow<ConversationEncryptionChangedSocketEvent> = _encryptionChanged.exposed()
    val conversationDeleted: SharedFlow<ConversationDeletedSocketEvent> = _conversationDeleted.exposed()
    val conversationRestored: SharedFlow<ConversationRestoredSocketEvent> = _conversationRestored.exposed()
    val conversationClosed: SharedFlow<ConversationClosedSocketEvent> = _conversationClosed.exposed()
    /** `conversation:obsoleted` (#14645) — suit toujours `conversation:closed` ; la ligne et le fil partent pareil. */
    val conversationObsoleted: SharedFlow<ConversationObsoletedSocketEvent> = _conversationObsoleted.exposed()
    val userStatus: SharedFlow<UserStatusEvent> = _userStatus.exposed()
    /**
     * `user:updated` — un contact a changé son nom ou sa photo ; chaque copie qui le garde est repeinte par
     * `UserUpdatedEvent.repainted(...)` (loi unique, miroir de `UserProfileRepaint`). Sans replay, comme `user:status`.
     */
    val userUpdated: SharedFlow<UserUpdatedEvent> = _userUpdated.exposed()
    /**
     * `user:identity-updated` (#23310) — l'identité d'un contact (pseudo, nom, avatar, CONTOUR) a changé, et la charge
     * n'en porte que la nouvelle VERSION. Le contour n'arrive par aucun autre canal : `user:updated` ne porte que nom et
     * photo. `InterlocutorIdentityBinding` relit l'identité par lot et repeint les lignes en cache. Sans replay.
     */
    val userIdentityUpdated: SharedFlow<UserIdentityUpdatedEvent> = _userIdentityUpdated.exposed()
    val presenceSnapshot: SharedFlow<PresenceSnapshotEvent> = _presenceSnapshot.exposed()
    val participantLeft: SharedFlow<ParticipantLeftEvent> = _participantLeft.exposed()
    val participantBanned: SharedFlow<ParticipantBannedEvent> = _participantBanned.exposed()
    val participantJoined: SharedFlow<ParticipantJoinedEvent> = _participantJoined.exposed()
    val participantUnbanned: SharedFlow<ParticipantUnbannedEvent> = _participantUnbanned.exposed()
    val participantRoleUpdated: SharedFlow<ParticipantRoleUpdatedEvent> = _participantRoleUpdated.exposed()
    val readStatusUpdated: SharedFlow<ReadStatusUpdatedEvent> = _readStatusUpdated.exposed()
    val liveLocationStarted: SharedFlow<LiveLocationStartedEvent> = _liveLocationStarted.exposed()
    val liveLocationUpdated: SharedFlow<LiveLocationUpdatedEvent> = _liveLocationUpdated.exposed()
    val liveLocationStopped: SharedFlow<LiveLocationStoppedEvent> = _liveLocationStopped.exposed()

    /**
     * Real-time notifications (ARCHITECTURE.md §18) — the gateway's socket payload is the
     * durable [ApiNotification] shape plus a couple of toast-only fields (`title`/`subtitle`)
     * that [Json.ignoreUnknownKeys] silently drops, so decoding straight into [ApiNotification]
     * is safe and needs no separate wire type. Mirrors iOS
     * `MessageSocketManager.notificationReceived`.
     *
     * `_seq` is dropped by the decoder too, but it is NOT ignored: it is read off the RAW
     * payload first and handed to [SyncSeqTracker] — see [attach].
     */
    val notificationReceived: SharedFlow<ApiNotification> = _notificationReceived.exposed()

    /**
     * Notification sync family (issue notif-sync) — the OTHER four events a notification's
     * lifecycle emits besides its arrival, all plain-emitted by the gateway (no `_seq`,
     * `NotificationService.ts`'s `announceReadBulk`/`announceDeletedBulk`/`emitCountsUpdate`
     * doc-comments: estampiller ferait avancer un curseur sans lecteur). Mirrors iOS
     * `MessageSocketRoutes+Notifications.swift` — the web mirror this paragraph used to
     * name (`notification-socketio.singleton.ts`) left the repository at #7668.
     */
    val notificationRead: SharedFlow<NotificationReadSocketEvent> = _notificationRead.exposed()
    val notificationReadBulk: SharedFlow<NotificationReadBulkSocketEvent> = _notificationReadBulk.exposed()
    val notificationDeleted: SharedFlow<NotificationDeletedSocketEvent> = _notificationDeleted.exposed()
    val notificationDeletedBulk: SharedFlow<NotificationDeletedBulkSocketEvent> = _notificationDeletedBulk.exposed()
    val notificationCounts: SharedFlow<NotificationCountsSocketEvent> = _notificationCounts.exposed()

    /** `profile:decor-updated` : le décor d'un compte a changé ; le filtrage par compte est celui du consommateur. */
    val profileDecorUpdated: SharedFlow<ProfileDecorUpdatedEvent> = _profileDecorUpdated.exposed()

    /** #18924 — `profile:updated` : MON profil, changé sur un autre de mes appareils (`user:<moi>` seulement). */
    val profileUpdated: SharedFlow<ProfileUpdatedEvent> = _profileUpdated.exposed()

    /** #23850 — `kernel:state` : mon coffre My Kernel a changé d'état (`user:<moi>` seulement, aucun secret). */
    val kernelState: SharedFlow<KernelStateSocketEvent> = _kernelState.exposed()

    /** `pack:installation-updated` : un pack s'installe ou se retire sur mon compte (ici ou sur un autre appareil). */
    val packInstallationUpdated: SharedFlow<PackInstallationUpdatedEvent> = _packInstallationUpdated.exposed()

    /** `game:updated` — l'état du jeu (dont le solde de Meeshes) changé ici ou sur un autre appareil. */
    val gameUpdated: SharedFlow<GameUpdatedEvent> = _gameUpdated.exposed()

    /**
     * Déclare les routes de la famille messagerie. Gelé (socket-routage-evenements-ordre-arrivee) :
     * une nouvelle famille d'événements ajoute sa propre classe et enregistre ses routes par
     * [SocketEventRouter.install], elle n'ajoute rien ici.
     */
    fun attach() {
        router.install(routes())
    }

    private fun routes(): List<SocketInboundRoute> = buildList {
        route(SocketEventNames.MESSAGE_NEW, _messageReceived, SocketMessageFrame)
        route(SocketEventNames.MESSAGE_EDITED, _messageEdited, SocketMessageFrame)
        route(SocketEventNames.MESSAGE_DELETED, _messageDeleted)
        route(SocketEventNames.MESSAGE_EXPIRED, _messageExpired)
        route(SocketEventNames.MESSAGE_PINNED, _messagePinned)
        route(SocketEventNames.MESSAGE_UNPINNED, _messageUnpinned)
        route(SocketEventNames.TYPING_START, _typingStarted)
        route(SocketEventNames.TYPING_STOP, _typingStopped)
        route(SocketEventNames.REACTION_ADDED, _reactionAdded)
        route(SocketEventNames.REACTION_REMOVED, _reactionRemoved)
        route(SocketEventNames.CONVERSATION_UNREAD_UPDATED, _unreadUpdated)
        route(SocketEventNames.MESSAGE_TRANSLATION, _translationReceived)
        route(SocketEventNames.AUDIO_TRANSCRIPTION_READY, _transcriptionReady)
        route(SocketEventNames.AUDIO_TRANSLATION_READY, _audioTranslationReady)
        route(SocketEventNames.CONVERSATION_UPDATED, _conversationUpdated)
        route(SocketEventNames.CONVERSATION_ENCRYPTION_CHANGED, _encryptionChanged)
        route(SocketEventNames.CONVERSATION_DELETED, _conversationDeleted)
        route(SocketEventNames.CONVERSATION_RESTORED, _conversationRestored)
        route(SocketEventNames.CONVERSATION_CLOSED, _conversationClosed)
        route(SocketEventNames.CONVERSATION_OBSOLETED, _conversationObsoleted)
        route(SocketEventNames.USER_STATUS, _userStatus)
        route(SocketEventNames.USER_UPDATED, _userUpdated)
        route(SocketEventNames.USER_IDENTITY_UPDATED, _userIdentityUpdated)
        route(SocketEventNames.PRESENCE_SNAPSHOT, _presenceSnapshot)
        route(SocketEventNames.CONVERSATION_PARTICIPANT_LEFT, _participantLeft)
        route(SocketEventNames.CONVERSATION_PARTICIPANT_BANNED, _participantBanned)
        route(SocketEventNames.CONVERSATION_PARTICIPANT_JOINED, _participantJoined)
        route(SocketEventNames.CONVERSATION_PARTICIPANT_UNBANNED, _participantUnbanned)
        route(SocketEventNames.PARTICIPANT_ROLE_UPDATED, _participantRoleUpdated)
        route(SocketEventNames.READ_STATUS_UPDATED, _readStatusUpdated)
        route(SocketEventNames.LOCATION_LIVE_STARTED, _liveLocationStarted)
        route(SocketEventNames.LOCATION_LIVE_UPDATED, _liveLocationUpdated)
        route(SocketEventNames.LOCATION_LIVE_STOPPED, _liveLocationStopped)
        // SyncEngine — observer le `_seq` AVANT de livrer l'event : un trou prouve
        // que des notifications ont été manquées. Le curseur suit le flux SERVEUR,
        // donc il avance même si le décodage échoue ensuite (un décodage raté est
        // notre bug, pas un trou d'émission) et même si aucun écran n'écoute.
        //
        // Les miroirs sont iOS (`MessageSocketRoutes+Notifications.swift`) et, DEPUIS
        // #18601, le web (`apps/web/src/lib/api/sync-seq.ts`). Cette ligne a dit
        // « comme le web (`notification-socketio.singleton.ts`) » jusqu'au 2026-11-14,
        // en nommant un fichier du web LEGACY sorti du dépôt au #7668, puis « le web
        // n'observe aucun curseur » jusqu'au 2026-11-22 — deux états vrais à leur
        // date. Ce qui estampille et ce qui observe se lisent au cliquet
        // `socket-seq-lockstep-gate` (#18602), jamais ici.
        route(SocketEventNames.NOTIFICATION_NEW, _notificationReceived) { raw ->
            syncSeqTracker.observe((raw.opt(SEQ_KEY) as? Number)?.toLong())
        }
        // Plain emissions (no `_seq`) — the gateway deliberately does not stamp them, so unlike
        // SocketEventNames.NOTIFICATION_NEW above there is no cursor to observe here.
        route(SocketEventNames.NOTIFICATION_READ, _notificationRead)
        route(SocketEventNames.NOTIFICATION_READ_BULK, _notificationReadBulk)
        route(SocketEventNames.NOTIFICATION_DELETED, _notificationDeleted)
        route(SocketEventNames.NOTIFICATION_DELETED_BULK, _notificationDeletedBulk)
        route(SocketEventNames.NOTIFICATION_COUNTS, _notificationCounts)
        route(SocketEventNames.PROFILE_DECOR_UPDATED, _profileDecorUpdated)
        route(SocketEventNames.PROFILE_UPDATED, _profileUpdated)
        route(SocketEventNames.KERNEL_STATE, _kernelState)
        route(SocketEventNames.PACK_INSTALLATION_UPDATED, _packInstallationUpdated)
        route(SocketEventNames.GAME_UPDATED, _gameUpdated)
    }

    private val activitySignals = ActivitySignalsSocket(socketManager)

    /** Fire-and-forget, et gardé par l'état connecté : un signal de frappe hors connexion ne part pas. */
    /**
     * Une frappe chiffrée reçue (#14618) passe par les MÊMES sujets que `typing:start` et `typing:stop` : le fil, la liste et
     * la présence l'affichent sans savoir d'où elle vient.
     */
    internal fun deliverEndToEndTyping(event: TypingEvent, active: Boolean) {
        (if (active) _typingStarted else _typingStopped).emitArrived(event)
    }

    fun emitTypingStart(conversationId: String) = activitySignals.emitTypingStart(conversationId)

    fun emitTypingStop(conversationId: String) = activitySignals.emitTypingStop(conversationId)

    private inline fun <reified T> MutableList<SocketInboundRoute>.route(
        event: String,
        subject: RouteSubject<T>,
        frame: KSerializer<T> = serializer<T>(),
        noinline arrival: ((JSONObject) -> Unit)? = null,
    ) {
        add(SocketInboundRoute.decoding(event, json, frame, arrival) { subject.emitOrLog(event, it) })
    }

    private companion object {
        /** Transport-level per-user cursor stamped by the gateway's `emitWithSeq`. */
        const val SEQ_KEY = "_seq"
    }
}
