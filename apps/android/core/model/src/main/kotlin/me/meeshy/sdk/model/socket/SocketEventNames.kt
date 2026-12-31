package me.meeshy.sdk.model.socket

/**
 * Catalogue central des noms d'événements Socket.IO que le client Android parle.
 *
 * Source de vérité : `packages/shared/types/socketio-events/ (fichiers event-names.ts)` (miroir iOS :
 * `SocketEvent.swift`). Format `entité:action-mot`, traits d'union, jamais d'underscore.
 * `SocketEventNamesParityTest` relit le fichier TypeScript : un nom absent du contrat échoue.
 * Aucune autre classe ne doit épeler un nom en clair — une famille ajoute ici sa ligne, puis
 * enregistre sa route par `SocketEventRouter`.
 */
object SocketEventNames {
    // audio
    const val AUDIO_TRANSCRIPTION_READY = "audio:transcription-ready"
    const val AUDIO_TRANSLATION_READY = "audio:translation-ready"

    // auth
    const val AUTH_SESSION_REVOKED = "auth:session-revoked"
    const val AUTH_TOKEN_EXPIRED = "auth:token-expired"

    // batterie des Proches (#14147) : relevé et demande (client -> serveur), état et réveil (serveur -> client, `user:<id>`)
    const val BATTERY_CHANGED = "battery:changed"
    const val BATTERY_CLEARED = "battery:cleared"
    const val BATTERY_PULL = "battery:pull"
    const val BATTERY_PULL_REQUESTED = "battery:pull-requested"
    const val BATTERY_REPORT = "battery:report"
    // « Tu as la charge ? » : la demande et la réponse (client -> serveur), reçues par le destinataire et le demandeur
    const val BATTERY_ASK = "battery:ask"
    const val BATTERY_ASK_ANSWER = "battery:ask-answer"
    const val BATTERY_ASKED = "battery:asked"
    const val BATTERY_ASK_ANSWERED = "battery:ask-answered"

    // téléphone injoignable (#18737, TEL-01) : serveur -> client, `user:<lecteur>` ; aucun événement montant
    const val PHONE_UNREACHABLE = "phone:unreachable"
    const val PHONE_REACHABLE = "phone:reachable"

    // vérification d'inactivité (#18738, TEL-02) : serveur -> client, `user:<Sang>` ; aucun événement montant
    const val INACTIVITY_ALERT = "inactivity:alert"
    const val INACTIVITY_CLEARED = "inactivity:cleared"

    // en appel (#18753, ACT-01) : serveur -> client, `user:<Sang>` ; aucun événement montant (POST /me/device/call)
    const val PHONE_CALL_STARTED = "phone-call:started"
    const val PHONE_CALL_ENDED = "phone-call:ended"

    // chute détectée (#18748, SAN-01) : serveur -> client, `user:<Sang>` ; aucun événement montant (POST /me/health/fall, iPhone)
    const val FALL_DETECTED = "fall:detected"
    const val FALL_CLEARED = "fall:cleared"

    // heure locale d'un Ami (#18739, TEL-03) : serveur -> client, `user:<lecteur>` ; aucun événement montant (PUT /me/device/time-zone)
    const val LOCAL_TIME_UPDATED = "local-time:updated"
    const val LOCAL_TIME_CLEARED = "local-time:cleared"

    // sommeil déduit (#18740, TEL-04) : serveur -> client, `user:<lecteur>` ; aucun événement montant (POST /me/device/sleep)
    const val SLEEP_UPDATED = "sleep:updated"
    const val SLEEP_CLEARED = "sleep:cleared"

    // mode de déplacement (#18742, TEL-06) : serveur -> client, `user:<lecteur>` ; aucun événement montant (POST /me/device/motion)
    const val MOTION_UPDATED = "motion:updated"
    const val MOTION_CLEARED = "motion:cleared"

    // « je ne me sens pas bien » (#18749, SAN-02) : serveur -> client, `user:<lecteur>` ; aucun événement montant (POST|DELETE /me/health/unwell)
    const val UNWELL_DECLARED = "unwell:declared"
    const val UNWELL_CLEARED = "unwell:cleared"

    // « dispo pour un appel » (#18743, TEL-07) : serveur -> client, `user:<lecteur>` ; aucun événement montant (PUT|DELETE /me/call-availability)
    const val CALL_AVAILABILITY_UPDATED = "call-availability:updated"
    const val CALL_AVAILABILITY_CLEARED = "call-availability:cleared"

    // mes pas du jour (#18750, SAN-04) : serveur -> client, `user:<lecteur>` ; aucun événement montant (POST /me/device/activity)
    const val ACTIVITY_UPDATED = "activity:updated"
    const val ACTIVITY_CLEARED = "activity:cleared"

    // distance d'un Sang (#18752, PRX-01) : serveur -> client, `user:<lecteur>` ; aucun événement montant (calculée par la passerelle)
    const val BLOOD_DISTANCE_UPDATED = "blood-distance:updated"
    const val BLOOD_DISTANCE_CLEARED = "blood-distance:cleared"

    // écoute partagée d'un Proche ou d'un Sang (#13934, #16686) : serveur -> client, `user:<lecteur>`, tronquée au niveau du lecteur
    const val NOW_PLAYING_CHANGED = "now-playing:changed"
    const val NOW_PLAYING_CLEARED = "now-playing:cleared"

    // connection health
    const val HEARTBEAT_ACK = "heartbeat:ack"

    // call
    const val CALL_ALREADY_ANSWERED = "call:already-answered"
    const val CALL_ANALYTICS = "call:analytics"
    const val CALL_BACKGROUNDED = "call:backgrounded"
    const val CALL_CHECK_ACTIVE = "call:check-active"

    /** Serveur → room de l'appel : l'appel vit désormais dans le groupe des présents (#19650). */
    const val CALL_CONVERSATION_CHANGED = "call:conversation-changed"
    const val CALL_END = "call:end"
    const val CALL_ENDED = "call:ended"
    const val CALL_ERROR = "call:error"
    const val CALL_FORCE_LEAVE = "call:force-leave"
    const val CALL_FOREGROUNDED = "call:foregrounded"
    const val CALL_FRAME_SELECT = "call:frame-select"
    const val CALL_FRAME_SELECTED = "call:frame-selected"
    const val CALL_HEARTBEAT = "call:heartbeat"
    const val CALL_ICE_SERVERS_REFRESHED = "call:ice-servers-refreshed"
    const val CALL_INITIATE = "call:initiate"
    const val CALL_INITIATED = "call:initiated"
    const val CALL_INVITE_DECLINED = "call:invite-declined"
    const val CALL_INVITE_EXPIRED = "call:invite-expired"
    const val CALL_INVITE_PARTICIPANT = "call:invite-participant"
    const val CALL_JOIN = "call:join"
    const val CALL_LEAVE = "call:leave"
    const val CALL_MEDIA_TOGGLED = "call:media-toggled"
    const val CALL_MISSED = "call:missed"
    const val CALL_MUTE_PARTICIPANT = "call:mute-participant"
    const val CALL_MUTED_BY_MODERATOR = "call:muted-by-moderator"
    const val CALL_PARTICIPANT_INVITED = "call:participant-invited"
    const val CALL_PARTICIPANT_JOINED = "call:participant-joined"
    const val CALL_PARTICIPANT_LEFT = "call:participant-left"
    const val CALL_PEER_RECONNECTED = "call:peer-reconnected"
    const val CALL_PEER_RECONNECTING = "call:peer-reconnecting"
    const val CALL_PREVIEW_REQUEST = "call:preview-request"
    const val CALL_PREVIEW_REQUESTED = "call:preview-requested"
    const val CALL_PREVIEW_SIGNAL = "call:preview-signal"
    const val CALL_QUALITY_ALERT = "call:quality-alert"
    const val CALL_QUALITY_FEEDBACK = "call:quality-feedback"
    const val CALL_QUALITY_REPORT = "call:quality-report"
    const val CALL_REACTION = "call:reaction"
    const val CALL_REACTION_RECEIVED = "call:reaction-received"
    const val CALL_RECONNECTED = "call:reconnected"
    const val CALL_RECONNECTING = "call:reconnecting"
    const val CALL_RECORDING_CONSENT = "call:recording-consent"
    const val CALL_RECORDING_REQUEST = "call:recording-request"
    const val CALL_RECORDING_REQUESTED = "call:recording-requested"
    const val CALL_RECORDING_STARTED = "call:recording-started"
    const val CALL_RECORDING_STOP = "call:recording-stop"
    const val CALL_RECORDING_STOPPED = "call:recording-stopped"
    const val CALL_REQUEST_ICE_SERVERS = "call:request-ice-servers"
    const val CALL_SCREEN_CAPTURE_ALERT = "call:screen-capture-alert"
    const val CALL_SCREEN_CAPTURE_DETECTED = "call:screen-capture-detected"
    const val CALL_SIGNAL = "call:signal"
    const val CALL_TOGGLE_AUDIO = "call:toggle-audio"
    const val CALL_TOGGLE_SCREEN = "call:toggle-screen"
    const val CALL_TOGGLE_VIDEO = "call:toggle-video"
    const val CALL_TRANSCRIPTION_ACTIVE = "call:transcription-active"
    const val CALL_TRANSCRIPTION_SEGMENT = "call:transcription-segment"
    const val CALL_TRANSLATED_SEGMENT = "call:translated-segment"

    // categories
    const val CATEGORIES_REORDERED = "categories:reordered"

    // category
    const val CATEGORY_CREATED = "category:created"
    const val CATEGORY_DELETED = "category:deleted"
    const val CATEGORY_UPDATED = "category:updated"

    // comment
    const val COMMENT_ADDED = "comment:added"
    const val COMMENT_DELETED = "comment:deleted"
    const val COMMENT_LIKED = "comment:liked"
    const val COMMENT_MEDIA_UPDATED = "comment:media-updated"
    const val COMMENT_REACTION_ADD = "comment:reaction-add"
    const val COMMENT_REACTION_ADDED = "comment:reaction-added"
    const val COMMENT_REACTION_REMOVE = "comment:reaction-remove"
    const val COMMENT_REACTION_REMOVED = "comment:reaction-removed"
    const val COMMENT_TRANSLATION_UPDATED = "comment:translation-updated"
    const val COMMENT_UNLIKED = "comment:unliked"
    const val COMMENT_UPDATED = "comment:updated"

    // community
    const val COMMUNITY_DELETED = "community:deleted"
    const val COMMUNITY_JOIN_REQUEST_DECIDED = "community:join-request-decided"
    const val COMMUNITY_JOIN_REQUESTED = "community:join-requested"
    const val COMMUNITY_MEMBER_JOINED = "community:member-joined"
    const val COMMUNITY_MEMBER_LEFT = "community:member-left"
    const val COMMUNITY_MEMBER_ROLE_UPDATED = "community:member-role-updated"
    const val COMMUNITY_UPDATED = "community:updated"

    // conversation
    const val CONVERSATION_CLOSED = "conversation:closed"
    const val CONVERSATION_DELETED = "conversation:deleted"
    const val CONVERSATION_ENCRYPTION_CHANGED = "conversation:encryption-changed"
    const val CONVERSATION_NEW = "conversation:new"
    const val CONVERSATION_OBSOLETED = "conversation:obsoleted"
    const val CONVERSATION_PARTICIPANT_BANNED = "conversation:participant-banned"
    const val CONVERSATION_PARTICIPANT_JOINED = "conversation:participant-joined"
    const val CONVERSATION_PARTICIPANT_LEFT = "conversation:participant-left"
    const val CONVERSATION_PARTICIPANT_UNBANNED = "conversation:participant-unbanned"
    const val CONVERSATION_RESTORED = "conversation:restored"
    const val CONVERSATION_UNREAD_UPDATED = "conversation:unread-updated"
    const val CONVERSATION_UPDATED = "conversation:updated"

    // e2ee (#14591) — vers la room de la GÉNÉRATION de l'appareil, jamais de l'utilisateur
    const val E2EE_ENVELOPE = "e2ee:envelope"

    // kernel (#23850) — l'état du coffre My Kernel, vers `user:<moi>` seulement, sans aucun secret
    const val KERNEL_STATE = "kernel:state"

    // location
    const val LOCATION_LIVE_START = "location:live-start"
    const val LOCATION_LIVE_STARTED = "location:live-started"
    const val LOCATION_LIVE_STOP = "location:live-stop"
    const val LOCATION_LIVE_STOPPED = "location:live-stopped"
    const val LOCATION_LIVE_UPDATE = "location:live-update"
    const val LOCATION_LIVE_UPDATED = "location:live-updated"

    // position partagée à des personnes (#14109, #16985) : serveur -> client, sur la room `user:<id>`, déjà tronquée
    const val LOCATION_SHARE_CHANGED = "location:share-changed"
    const val LOCATION_SHARE_ENDED = "location:share-ended"

    // MON partage a changé sur la passerelle, ici ou sur un autre appareil du compte (#18389, #18578) : sans charge
    const val LOCATION_SHARE_OWN_CHANGED = "location:share-own-changed"

    // MA position partagée à des personnes (#16985) : client -> serveur, chacun avec son accusé
    const val LOCATION_SHARE_START = "location:share-start"
    const val LOCATION_SHARE_STOP = "location:share-stop"
    const val LOCATION_SHARE_UPDATE = "location:share-update"

    // media
    const val MEDIA_CAPTION_TRANSLATION_UPDATED = "media:caption-translation-updated"

    // message
    const val MESSAGE_ATTACHMENT_UPDATED = "message:attachment-updated"
    const val MESSAGE_DELETE = "message:delete"
    const val MESSAGE_DELETED = "message:deleted"
    const val MESSAGE_EDIT = "message:edit"
    const val MESSAGE_EDITED = "message:edited"
    const val MESSAGE_EXPIRED = "message:expired"
    const val MESSAGE_NEW = "message:new"
    const val MESSAGE_PINNED = "message:pinned"
    const val MESSAGE_SEND = "message:send"
    const val MESSAGE_SEND_WITH_ATTACHMENTS = "message:send-with-attachments"
    const val MESSAGE_TRANSLATION = "message:translation"
    const val MESSAGE_TRANSLATION_SHARED = "message:translation-shared"
    const val MESSAGE_UNPINNED = "message:unpinned"

    // notification
    const val NOTIFICATION_COUNTS = "notification:counts"
    const val NOTIFICATION_DELETED = "notification:deleted"
    const val NOTIFICATION_DELETED_BULK = "notification:deleted-bulk"
    const val NOTIFICATION_NEW = "notification:new"
    const val NOTIFICATION_READ = "notification:read"
    const val NOTIFICATION_READ_BULK = "notification:read-bulk"

    // participant
    const val PARTICIPANT_ROLE_UPDATED = "participant:role-updated"

    // post
    const val POST_BOOKMARKED = "post:bookmarked"
    const val POST_CREATED = "post:created"
    const val POST_DELETED = "post:deleted"
    const val POST_JOIN = "post:join"
    const val POST_REACTION_ADD = "post:reaction-add"
    const val POST_REACTION_REMOVE = "post:reaction-remove"
    const val POST_REACTION_REQUEST_SYNC = "post:reaction-request-sync"
    const val FEED_SUBSCRIBE = "feed:subscribe"
    const val FEED_UNSUBSCRIBE = "feed:unsubscribe"
    const val COMMENT_REACTION_REQUEST_SYNC = "comment:reaction-request-sync"
    const val POST_LEAVE = "post:leave"
    const val POST_LIKED = "post:liked"
    const val POST_REACTION_ADDED = "post:reaction-added"
    const val POST_REACTION_REMOVED = "post:reaction-removed"
    const val POST_REPOSTED = "post:reposted"
    const val POST_TRANSLATION_UPDATED = "post:translation-updated"
    const val POST_UNLIKED = "post:unliked"
    const val POST_UPDATED = "post:updated"

    // presence
    const val PRESENCE_APP_STATE = "presence:app-state"
    const val PRESENCE_SNAPSHOT = "presence:snapshot"

    // game
    const val GAME_MISSIONS_UPDATED = "game:missions-updated"
    const val GAME_UPDATED = "game:updated"

    // group-challenge
    const val GROUP_CHALLENGE_PROGRESSED = "group-challenge:progressed"

    // pack
    const val PACK_INSTALLATION_UPDATED = "pack:installation-updated"

    // reaction
    const val PROFILE_DECOR_UPDATED = "profile:decor-updated"

    /** #18924 — mon profil changé sur un autre de mes appareils, vers `user:<moi>` seulement. */
    const val PROFILE_UPDATED = "profile:updated"
    const val REACTION_ADD = "reaction:add"
    const val REACTION_ADDED = "reaction:added"
    const val REACTION_REMOVE = "reaction:remove"
    const val REACTION_REMOVED = "reaction:removed"

    // friend-request : annulation et refus, signaux temps réel purs (aucune ligne Notification)
    const val USER_BLOCKED_BY_ME = "user:blocked-by-me"
    const val USER_UNBLOCKED_BY_ME = "user:unblocked-by-me"
    const val FRIEND_REQUEST_CANCELLED = "friend-request:cancelled"
    const val FRIEND_REQUEST_REJECTED = "friend-request:rejected"

    // read-status
    const val READ_STATUS_UPDATED = "read-status:updated"

    // relation (#13933, #13938) : tous serveur -> client, sur la room `user:<id>` ; une baisse ne se dit qu'à MES appareils (RG-07)
    const val RELATION_LEVEL_RAISED = "relation:level-raised"
    const val RELATION_LEVEL_LOWERED = "relation:level-lowered"
    const val RELATION_RITUAL_STARTED = "relation:ritual-started"
    const val RELATION_RITUAL_PROGRESS = "relation:ritual-progress"
    const val RELATION_RITUAL_COMPLETED = "relation:ritual-completed"
    // un réglage accordé à une personne a changé sur un de MES appareils (#19397, #22123) : à MA seule room
    const val RELATION_SETTINGS_CHANGED = "relation:settings-changed"
    const val BRING_STOPPED = "bring:stopped"

    // talkie (#13935, #16675) : serveur -> client, sur la room `user:<id>` ; le fragment voyage en binaire natif
    const val TALKIE_INCOMING = "talkie:incoming"
    const val TALKIE_CHUNK = "talkie:chunk"
    const val TALKIE_ENDED = "talkie:ended"

    // talkie réveillé (#17142, #17144) : client -> serveur, rattrapage d'une prise de parole par un appareil réveillé
    const val TALKIE_JOIN = "talkie:join"

    // talkie émis (#17150) : client -> serveur — ouvrir (accusé), un fragment (binaire natif), fermer
    const val TALKIE_START = "talkie:start"
    const val TALKIE_SEND_CHUNK = "talkie:send-chunk"
    const val TALKIE_END = "talkie:end"

    // status
    const val STATUS_CREATED = "status:created"
    const val STATUS_DELETED = "status:deleted"
    const val STATUS_REACTED = "status:reacted"
    const val STATUS_UNREACTED = "status:unreacted"
    const val STATUS_UPDATED = "status:updated"

    // story
    const val STORY_CREATED = "story:created"
    const val STORY_DELETED = "story:deleted"
    const val STORY_REACTED = "story:reacted"
    const val STORY_TRANSLATION_UPDATED = "story:translation-updated"
    const val STORY_UNREACTED = "story:unreacted"
    const val STORY_UPDATED = "story:updated"
    const val STORY_VIEWED = "story:viewed"

    // typing
    const val TYPING_START = "typing:start"
    const val TYPING_STOP = "typing:stop"

    // user
    const val USER_IDENTITY_UPDATED = "user:identity-updated"
    const val USER_PREFERENCES_UPDATED = "user:preferences-updated"
    const val USER_PREFERENCES_REORDERED = "user:preferences-reordered"
    const val USER_STATUS = "user:status"
    const val USER_UPDATED = "user:updated"

    // peeking (#26255) : 👀 « épie la conversation » ; montant (start, stop) et descendant (start, stop, snapshot)
    const val PEEKING_SNAPSHOT = "peeking:snapshot"
    const val PEEKING_START = "peeking:start"
    const val PEEKING_STOP = "peeking:stop"

    // viewing
    const val VIEWING_ACTIVITY = "viewing:activity"
    const val VIEWING_SNAPSHOT = "viewing:snapshot"
    const val VIEWING_START = "viewing:start"
    const val VIEWING_STOP = "viewing:stop"

    // lot: chat-realtime-events-and-local-deltas (famille du fil)
    const val ATTACHMENT_REACTION_ADD = "attachment:reaction-add"
    const val ATTACHMENT_REACTION_ADDED = "attachment:reaction-added"
    const val ATTACHMENT_REACTION_REMOVE = "attachment:reaction-remove"
    const val ATTACHMENT_REACTION_REMOVED = "attachment:reaction-removed"
    const val ATTACHMENT_DELETED = "attachment:deleted"
    const val ATTACHMENT_READY = "attachment:ready"
    const val ATTACHMENT_STATUS_UPDATED = "attachment-status:updated"
    const val AUDIO_TRANSCRIPTION_FAILED = "audio:transcription-failed"
    const val AUDIO_TRANSLATION_FAILED = "audio:translation-failed"
    const val AUDIO_TRANSLATIONS_COMPLETED = "audio:translations-completed"
    const val AUDIO_TRANSLATIONS_PROGRESSIVE = "audio:translations-progressive"
    const val CONVERSATION_JOIN = "conversation:join"
    const val CONVERSATION_LEAVE = "conversation:leave"
    const val CONVERSATION_JOIN_ERROR = "conversation:join-error"
    const val CONVERSATION_JOINED = "conversation:joined"
    const val CONVERSATION_LEFT = "conversation:left"
    const val CONVERSATION_STATS = "conversation:stats"
    const val MESSAGE_CITED_POST_WITHDRAWN = "message:cited-post-withdrawn"

    /** `engagement:conversation-updated` : l'instantané « N (M) 🔥 » du lecteur, vers sa room personnelle (#8906). */
    const val ENGAGEMENT_CONVERSATION_UPDATED = "engagement:conversation-updated"

    /** `engagement:post-updated` : ce qu'un post a rapporté au lecteur `{ postId, viewerPoints, at }`, vers sa room personnelle (#9569). */
    const val ENGAGEMENT_POST_UPDATED = "engagement:post-updated"
    const val MESSAGE_CONSUMED = "message:consumed"
    const val MESSAGE_COUNTDOWN_STARTED = "message:countdown-started"
    const val MESSAGE_HIDDEN_FOR_ME = "message:hidden-for-me"
    const val MESSAGE_PENDING_DELIVERED = "message:pending-delivered"
    const val MESSAGE_RESTORED_FOR_ME = "message:restored-for-me"
    const val MESSAGE_VIEW_ONCE_PURGED = "message:view-once-purged"
    const val PARTICIPANT_RIGHTS_UPDATED = "participant:rights-updated"
    const val TRANSLATION_FAILED = "translation:failed"

    // sondage dans un message (#12638, #21277) : serveur -> client, room de la conversation ; aucun événement montant (PUT …/poll/vote)
    const val POLL_VOTED = "poll:voted"
    const val POLL_CLOSED = "poll:closed"

    /** Tous les noms du catalogue, dans l'ordre de déclaration. */
    val all: List<String> = listOf(
        BATTERY_CHANGED,
        BATTERY_CLEARED,
        BATTERY_PULL,
        BATTERY_PULL_REQUESTED,
        BATTERY_REPORT,
        BATTERY_ASK,
        BATTERY_ASK_ANSWER,
        BATTERY_ASKED,
        BATTERY_ASK_ANSWERED,
        PHONE_UNREACHABLE,
        PHONE_REACHABLE,
        INACTIVITY_ALERT,
        INACTIVITY_CLEARED,
        PHONE_CALL_STARTED,
        PHONE_CALL_ENDED,
        FALL_DETECTED,
        FALL_CLEARED,
        LOCAL_TIME_UPDATED,
        LOCAL_TIME_CLEARED,
        SLEEP_UPDATED,
        SLEEP_CLEARED,
        MOTION_UPDATED,
        MOTION_CLEARED,
        UNWELL_DECLARED,
        UNWELL_CLEARED,
        CALL_AVAILABILITY_UPDATED,
        CALL_AVAILABILITY_CLEARED,
        ACTIVITY_UPDATED,
        ACTIVITY_CLEARED,
        BLOOD_DISTANCE_UPDATED,
        BLOOD_DISTANCE_CLEARED,
        NOW_PLAYING_CHANGED,
        NOW_PLAYING_CLEARED,
        AUDIO_TRANSCRIPTION_READY,
        AUDIO_TRANSLATION_READY,
        AUTH_SESSION_REVOKED,
        AUTH_TOKEN_EXPIRED,
        HEARTBEAT_ACK,
        CALL_ALREADY_ANSWERED,
        CALL_ANALYTICS,
        CALL_BACKGROUNDED,
        CALL_CHECK_ACTIVE,
        CALL_CONVERSATION_CHANGED,
        CALL_END,
        CALL_ENDED,
        CALL_ERROR,
        CALL_FORCE_LEAVE,
        CALL_FOREGROUNDED,
        CALL_FRAME_SELECT,
        CALL_FRAME_SELECTED,
        CALL_HEARTBEAT,
        CALL_ICE_SERVERS_REFRESHED,
        CALL_INITIATE,
        CALL_INITIATED,
        CALL_INVITE_DECLINED,
        CALL_INVITE_EXPIRED,
        CALL_INVITE_PARTICIPANT,
        CALL_JOIN,
        CALL_LEAVE,
        CALL_MEDIA_TOGGLED,
        CALL_MISSED,
        CALL_MUTE_PARTICIPANT,
        CALL_MUTED_BY_MODERATOR,
        CALL_PARTICIPANT_INVITED,
        CALL_PARTICIPANT_JOINED,
        CALL_PARTICIPANT_LEFT,
        CALL_PEER_RECONNECTED,
        CALL_PEER_RECONNECTING,
        CALL_PREVIEW_REQUEST,
        CALL_PREVIEW_REQUESTED,
        CALL_PREVIEW_SIGNAL,
        CALL_QUALITY_ALERT,
        CALL_QUALITY_FEEDBACK,
        CALL_QUALITY_REPORT,
        CALL_REACTION,
        CALL_REACTION_RECEIVED,
        CALL_RECONNECTED,
        CALL_RECONNECTING,
        CALL_RECORDING_CONSENT,
        CALL_RECORDING_REQUEST,
        CALL_RECORDING_REQUESTED,
        CALL_RECORDING_STARTED,
        CALL_RECORDING_STOP,
        CALL_RECORDING_STOPPED,
        CALL_REQUEST_ICE_SERVERS,
        CALL_SCREEN_CAPTURE_ALERT,
        CALL_SCREEN_CAPTURE_DETECTED,
        CALL_SIGNAL,
        CALL_TOGGLE_AUDIO,
        CALL_TOGGLE_SCREEN,
        CALL_TOGGLE_VIDEO,
        CALL_TRANSCRIPTION_ACTIVE,
        CALL_TRANSCRIPTION_SEGMENT,
        CALL_TRANSLATED_SEGMENT,
        CATEGORIES_REORDERED,
        CATEGORY_CREATED,
        CATEGORY_DELETED,
        CATEGORY_UPDATED,
        COMMENT_ADDED,
        COMMENT_DELETED,
        COMMENT_LIKED,
        COMMENT_MEDIA_UPDATED,
        COMMENT_REACTION_ADD,
        COMMENT_REACTION_ADDED,
        COMMENT_REACTION_REMOVE,
        COMMENT_REACTION_REMOVED,
        COMMENT_TRANSLATION_UPDATED,
        COMMENT_UNLIKED,
        COMMENT_UPDATED,
        COMMUNITY_DELETED,
        COMMUNITY_JOIN_REQUEST_DECIDED,
        COMMUNITY_JOIN_REQUESTED,
        COMMUNITY_MEMBER_JOINED,
        COMMUNITY_MEMBER_LEFT,
        COMMUNITY_MEMBER_ROLE_UPDATED,
        COMMUNITY_UPDATED,
        CONVERSATION_CLOSED,
        CONVERSATION_DELETED,
        CONVERSATION_ENCRYPTION_CHANGED,
        CONVERSATION_NEW,
        CONVERSATION_OBSOLETED,
        CONVERSATION_PARTICIPANT_BANNED,
        CONVERSATION_PARTICIPANT_JOINED,
        CONVERSATION_PARTICIPANT_LEFT,
        CONVERSATION_PARTICIPANT_UNBANNED,
        CONVERSATION_RESTORED,
        CONVERSATION_UNREAD_UPDATED,
        CONVERSATION_UPDATED,
        E2EE_ENVELOPE,
        ENGAGEMENT_CONVERSATION_UPDATED,
        ENGAGEMENT_POST_UPDATED,
        GAME_MISSIONS_UPDATED,
        GAME_UPDATED,
        GROUP_CHALLENGE_PROGRESSED,
        LOCATION_LIVE_START,
        KERNEL_STATE,
        LOCATION_LIVE_STARTED,
        LOCATION_LIVE_STOP,
        LOCATION_LIVE_STOPPED,
        LOCATION_LIVE_UPDATE,
        LOCATION_LIVE_UPDATED,
        LOCATION_SHARE_CHANGED,
        LOCATION_SHARE_ENDED,
        LOCATION_SHARE_OWN_CHANGED,
        LOCATION_SHARE_START,
        LOCATION_SHARE_STOP,
        LOCATION_SHARE_UPDATE,
        MEDIA_CAPTION_TRANSLATION_UPDATED,
        MESSAGE_ATTACHMENT_UPDATED,
        MESSAGE_DELETE,
        MESSAGE_DELETED,
        MESSAGE_EDIT,
        MESSAGE_EDITED,
        MESSAGE_EXPIRED,
        MESSAGE_NEW,
        MESSAGE_PINNED,
        MESSAGE_SEND,
        MESSAGE_SEND_WITH_ATTACHMENTS,
        MESSAGE_TRANSLATION,
        MESSAGE_TRANSLATION_SHARED,
        MESSAGE_UNPINNED,
        NOTIFICATION_COUNTS,
        NOTIFICATION_DELETED,
        NOTIFICATION_DELETED_BULK,
        NOTIFICATION_NEW,
        NOTIFICATION_READ,
        NOTIFICATION_READ_BULK,
        PARTICIPANT_ROLE_UPDATED,
        POST_BOOKMARKED,
        POST_CREATED,
        POST_DELETED,
        POST_JOIN,
        POST_REACTION_ADD,
        POST_REACTION_REMOVE,
        POST_REACTION_REQUEST_SYNC,
        FEED_SUBSCRIBE,
        FEED_UNSUBSCRIBE,
        COMMENT_REACTION_REQUEST_SYNC,
        POST_LEAVE,
        POST_LIKED,
        POST_REACTION_ADDED,
        POST_REACTION_REMOVED,
        POST_REPOSTED,
        POST_TRANSLATION_UPDATED,
        POST_UNLIKED,
        POST_UPDATED,
        PACK_INSTALLATION_UPDATED,
        PRESENCE_APP_STATE,
        PRESENCE_SNAPSHOT,
        PROFILE_DECOR_UPDATED,
        PROFILE_UPDATED,
        REACTION_ADD,
        REACTION_ADDED,
        REACTION_REMOVE,
        REACTION_REMOVED,
        USER_BLOCKED_BY_ME,
        USER_UNBLOCKED_BY_ME,
        FRIEND_REQUEST_CANCELLED,
        FRIEND_REQUEST_REJECTED,
        READ_STATUS_UPDATED,
        RELATION_LEVEL_RAISED,
        RELATION_LEVEL_LOWERED,
        RELATION_RITUAL_STARTED,
        RELATION_RITUAL_PROGRESS,
        RELATION_RITUAL_COMPLETED,
        RELATION_SETTINGS_CHANGED,
        BRING_STOPPED,
        TALKIE_INCOMING,
        TALKIE_CHUNK,
        TALKIE_ENDED,
        TALKIE_JOIN,
        TALKIE_START,
        TALKIE_SEND_CHUNK,
        TALKIE_END,
        STATUS_CREATED,
        STATUS_DELETED,
        STATUS_REACTED,
        STATUS_UNREACTED,
        STATUS_UPDATED,
        STORY_CREATED,
        STORY_DELETED,
        STORY_REACTED,
        STORY_TRANSLATION_UPDATED,
        STORY_UNREACTED,
        STORY_UPDATED,
        STORY_VIEWED,
        TYPING_START,
        TYPING_STOP,
        USER_IDENTITY_UPDATED,
        USER_PREFERENCES_UPDATED,
        USER_PREFERENCES_REORDERED,
        USER_STATUS,
        USER_UPDATED,
        PEEKING_SNAPSHOT,
        PEEKING_START,
        PEEKING_STOP,
        VIEWING_ACTIVITY,
        VIEWING_SNAPSHOT,
        VIEWING_START,
        VIEWING_STOP,
        ATTACHMENT_REACTION_ADD,
        ATTACHMENT_REACTION_ADDED,
        ATTACHMENT_REACTION_REMOVE,
        ATTACHMENT_REACTION_REMOVED,
        ATTACHMENT_DELETED,
        ATTACHMENT_READY,
        ATTACHMENT_STATUS_UPDATED,
        AUDIO_TRANSCRIPTION_FAILED,
        AUDIO_TRANSLATION_FAILED,
        AUDIO_TRANSLATIONS_COMPLETED,
        AUDIO_TRANSLATIONS_PROGRESSIVE,
        CONVERSATION_JOIN,
        CONVERSATION_LEAVE,
        CONVERSATION_JOIN_ERROR,
        CONVERSATION_JOINED,
        CONVERSATION_LEFT,
        CONVERSATION_STATS,
        MESSAGE_CITED_POST_WITHDRAWN,
        MESSAGE_CONSUMED,
        MESSAGE_COUNTDOWN_STARTED,
        MESSAGE_HIDDEN_FOR_ME,
        MESSAGE_PENDING_DELIVERED,
        MESSAGE_RESTORED_FOR_ME,
        MESSAGE_VIEW_ONCE_PURGED,
        PARTICIPANT_RIGHTS_UPDATED,
        TRANSLATION_FAILED,
        POLL_VOTED,
        POLL_CLOSED,
    )
}
