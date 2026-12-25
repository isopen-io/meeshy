package me.meeshy.sdk.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.lang.resolveLastMessagePreview
import me.meeshy.sdk.model.preview.ConversationActiveCall
import me.meeshy.sdk.model.preview.ConversationLastReaction
import me.meeshy.sdk.model.preview.ConversationPreviewSticker
import me.meeshy.sdk.model.preview.LastMessageAttachmentSummary
import me.meeshy.sdk.model.preview.LastMessageCallSummary
import me.meeshy.sdk.model.preview.LastMessageSystemEvent
import me.meeshy.sdk.model.preview.TolerantActiveCallSerializer
import me.meeshy.sdk.model.preview.TolerantAttachmentSummarySerializer
import me.meeshy.sdk.model.preview.TolerantCallSummarySerializer
import me.meeshy.sdk.model.preview.TolerantLastReactionSerializer
import me.meeshy.sdk.model.preview.TolerantPreviewStickerSerializer
import me.meeshy.sdk.model.preview.TolerantSystemEventSerializer
import me.meeshy.sdk.model.serialization.LossyListSerializer
import me.meeshy.sdk.model.serialization.TolerantSerializer

/** Conversation — port of APIConversation (ConversationModels.swift). */
@Serializable
data class ApiConversation(
    val id: String,
    val identifier: String? = null,
    val type: String = "direct",
    val title: String? = null,
    val description: String? = null,
    val avatar: String? = null,
    val avatarThumbHash: String? = null,
    val banner: String? = null,
    val participants: List<ApiParticipant> = emptyList(),
    val lastMessage: ApiConversationLastMessage? = null,
    /**
     * The Prisme pair of the row's last-message line, shipped at the CONVERSATION root
     * by `GET /conversations` (`conversationMinimalSchema`, `packages/shared/types/
     * api-schemas.ts`) — not inside [lastMessage].
     *
     * [lastMessageTranslations] is `{ language: truncated preview }`, already restricted
     * server-side to the READER's prism; `null` when nothing useful remains, which the
     * resolver reads as "show the original".
     *
     * Both were absent from this class, so kotlinx-serialization discarded them at
     * decode AND at re-encode into the Room cache: the row rendered
     * `lastMessage.content` — the sender's language — for every reader, on every cold
     * start, while web and iOS resolved the same payload into the reader's language.
     * See [me.meeshy.sdk.lang.resolveLastMessagePreview].
     */
    val lastMessageTranslations: Map<String, String>? = null,
    val lastMessageOriginalLanguage: String? = null,
    val unreadCount: Int = 0,
    /**
     * Ce que cette conversation a rapporté au LECTEUR (« N (M) 🔥 », #8906) : servi par la passerelle sur
     * chaque ligne de la liste et du détail. Alimente la Flamme de l'en-tête du fil ; jamais recalculé ici.
     */
    @Serializable(with = TolerantEngagementSerializer::class)
    val viewerEngagement: ConversationEngagementSnapshot? = null,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    val defaultWriteRole: String? = null,
    val isAnnouncementChannel: Boolean = false,
    val slowModeSeconds: Int? = null,
    /** Durée de vie des messages, la même pour tous (#26334) ; `null` = désactivée. */
    val messageLifetimeSeconds: Int? = null,
    /** Le fond posé pour TOUS (#26356), `{ v, background }` : se lit par `SharedConversationBackground.read`. */
    val sharedBackground: JsonElement? = null,
    /** The conversation's encryption posture (`"e2ee"` / `"server"` / `"hybrid"`),
     * or `null` when it is not encrypted. Drives the top-of-history E2EE notice. */
    val encryptionMode: String? = null,
    val autoTranslateEnabled: Boolean? = null,
    val isActive: Boolean? = null,
    val preferences: ApiConversationPreferences? = null,
    val userPreferences: List<ApiConversationPreferences> = emptyList(),
    /**
     * The reader's own [MemberRole], computed server-side
     * (`currentUserRoleMap`, `services/gateway/src/routes/conversations/core-list.ts`)
     * and shipped at the conversation root by `conversationMinimalSchema`
     * (`packages/shared/types/api-schemas.ts`) — authoritative, unlike scanning
     * [participants], which `GET /conversations` truncates to 5 with no `orderBy`.
     * `null` when the caller isn't a member, or on a legacy cached row written
     * before this field existed. See [currentUserRole] (the resolving property).
     */
    val currentUserRole: String? = null,
    /**
     * The server-computed member count (`memberCount`/`memberCountCapped`,
     * capped at 199 for non platform-admins) — authoritative, unlike
     * `participants.size`, which `GET /conversations` truncates to 5. `null`
     * on a legacy cached row written before this field existed. See
     * [memberCount] (the resolving property).
     */
    @SerialName("memberCount")
    val serverMemberCount: Int? = null,
    /** Vrai quand [serverMemberCount] arrive plafonné à 199 (lecteur non admin) : afficher « 199+ ». */
    val memberCountCapped: Boolean? = null,
    val communityId: String? = null,
    /**
     * #24605 — le salon appartient à une communauté NON PRIVÉE et vivante : sa portée de mention est l'annuaire
     * (`mentionableScope`, #24377). Servi par `GET /conversations/:id` seul ; `null` = serveur antérieur ou liste.
     */
    val openCommunity: Boolean? = null,
    /** Vignette (ThumbHash) de la bannière, pour le flou d'attente. `null` sur une ligne plus ancienne. */
    val bannerThumbHash: String? = null,
    /** Étiquettes du lecteur posées à la racine ; les étiquettes de préférences restent dans [preferences]. */
    @Serializable(with = LossyTagListSerializer::class)
    val tags: List<String> = emptyList(),
    /** Les derniers messages, du plus récent au plus ancien ; un élément illisible est écarté. */
    @Serializable(with = LossyRecentMessagesSerializer::class)
    val recentMessages: List<ApiConversationLastMessage> = emptyList(),
    /** Ce qui s'est passé DEPUIS le dernier message (#7545) : sa dernière réaction et l'appel en cours. */
    @Serializable(with = TolerantLastReactionSerializer::class)
    val lastReaction: ConversationLastReaction? = null,
    @Serializable(with = TolerantActiveCallSerializer::class)
    val activeCall: ConversationActiveCall? = null,
    /** Rang SERVI de la ligne (#9026), instant ISO 8601, le même pour tous les participants. */
    val listRankAt: String? = null,
    /** Pourquoi le lecteur ne peut pas écrire ici (#9927) ; une valeur illisible vaut « aucune ». */
    @Serializable(with = ConversationWriteRestrictionSerializer::class)
    val viewerWriteRestriction: ConversationWriteRestriction? = null,
    /**
     * Ce que la passerelle accorde au LECTEUR sur cette conversation (#14690), calculé par la décision
     * même qui garde la route. `null` = serveur antérieur, lecture ratée ou charge illisible : la règle
     * locale décide, jamais un « non » implicite.
     */
    @Serializable(with = TolerantViewerCapabilitiesSerializer::class)
    val viewerCapabilities: ConversationViewerCapabilities? = null,
    /** Pont ✦ précalculé serveur ; absent quand il n'y a rien de non lu. */
    @Serializable(with = TolerantConversationBridgeSerializer::class)
    val bridge: ConversationBridge? = null,
    /**
     * Le curseur de lecture SERVEUR du lecteur (#7198/#7222), à la racine de la ligne. Absent
     * sans curseur connu, jamais fabriqué : c'est l'entrée de la loi du premier non lu
     * (`first-unread.ts`), qui exclut [lastReadMessageId] des candidats.
     */
    val lastReadMessageId: String? = null,
    val lastReadAt: String? = null,
    val lastReadMessageCreatedAt: String? = null,
    val lastDeliveredAt: String? = null,
) {
    /** La conversation « World » : le salon global, reconnu à son identifiant. */
    val isWorldWide: Boolean get() = identifier == WORLD_WIDE_IDENTIFIER

    /** Prefers the server-computed count over [participants], which is truncated to 5. */
    val memberCount: Int get() = serverMemberCount ?: participants.size

    /**
     * The effective per-user preferences. The gateway sends the signed-in user's
     * row as `userPreferences[0]`; [preferences] is only ever set locally by an
     * optimistic mutation, so an in-flight override wins over the server value.
     */
    val resolvedPreferences: ApiConversationPreferences?
        get() = preferences ?: userPreferences.firstOrNull()
}

/**
 * The row's last-message text after the Prisme Linguistique, or `null` when there is no
 * last-message text to show.
 *
 * Delegates to [resolveLastMessagePreview] — the shared rule — rather than restating it:
 * this conversation's job is only to say WHERE each of the three inputs lives on the
 * Android payload (the raw preview inside [ApiConversation.lastMessage], the pair at the
 * root), which is exactly what the web twin does
 * (`apps/web/components/conversations/conversation-item/ConversationItem.tsx`).
 *
 * Returns the raw preview unchanged whenever no preferred language is served, so a caller
 * can substitute the result for `lastMessage.content` unconditionally.
 *
 * Un avis de réglage (durée de vie, fond de tous) n'a pas de traduction à servir : sa phrase se compose dans la
 * langue du lecteur, comme dans le fil.
 */
fun ApiConversation.resolvedLastMessagePreview(preferredLanguages: List<String>): String? =
    ConversationSettingNoticeText.ofRow(lastMessage?.systemEvent, preferredLanguages.firstOrNull()) ?: resolveLastMessagePreview(
        preview = lastMessage?.content,
        translations = lastMessageTranslations,
        originalLanguage = lastMessageOriginalLanguage,
        preferredLanguages = preferredLanguages,
    )

/**
 * The signed-in user's own [MemberRole] within this conversation — looked up
 * from [ApiConversation.participants] by [currentUserId], defaulting to
 * [MemberRole.MEMBER] (matching [MemberRole.from]) when the id is absent or
 * not found in the roster. Gates creator-only affordances (e.g. deleting the
 * conversation for every participant) without a separate member-list fetch.
 */
fun ApiConversation.currentUserRole(currentUserId: String?): MemberRole =
    MemberRole.from(participants.firstOrNull { it.userId == currentUserId }?.role)

/**
 * Le rôle du lecteur quand il est CONNU — celui que la passerelle a calculé, sinon celui du roster servi — et `null`
 * quand rien ne le dit. À la différence de [currentUserRole], l'inconnu ne se replie pas sur [MemberRole.MEMBER] : la
 * garde de rôle du cache de la fiche d'un participant (ADR-032) ne lit aucune copie sous un rôle qu'elle ignore.
 */
fun ApiConversation.knownUserRole(currentUserId: String?): MemberRole? {
    if (currentUserId == null) return null
    val raw = currentUserRole ?: participants.firstOrNull { it.userId == currentUserId }?.role ?: return null
    return MemberRole.from(raw)
}

/**
 * Le lecteur est-il un membre ACTIF de cette conversation ? La passerelle ne sert
 * [ApiConversation.currentUserRole] qu'à un participant actif (`resolveCallerParticipant`) ;
 * à défaut, sa présence dans le roster servi le prouve aussi. Rien de cela ⇒ `false` :
 * une appartenance inconnue n'en est pas une (#14066, fail-closed).
 */
fun ApiConversation.isActiveMember(currentUserId: String?): Boolean =
    currentUserRole != null ||
        (currentUserId != null && participants.any { it.userId == currentUserId || it.id == currentUserId })

@Serializable
data class ApiParticipant(
    val id: String,
    val userId: String? = null,
    val displayName: String? = null,
    val username: String? = null,
    val avatar: String? = null,
    val role: String? = null,
    val joinedAt: String? = null,
    /**
     * La présence que la passerelle sert sur la ligne de liste (amis acceptés / soi / ADMIN, sinon
     * masquée : `false` et `null`). Elle ne sert qu'à SEMER la carte de présence au démarrage à froid
     * ([servedPresence]) : le cache Room n'en garde rien ([withoutServedPresence]).
     */
    val isOnline: Boolean? = null,
    val lastActiveAt: String? = null,
    /** Servi `true` seulement quand le compte est supprimé ou désactivé (#15717). */
    val accountClosed: Boolean? = null,
    /** `user` ou `anonymous` (`ParticipantType`) ; absent d'une vieille passerelle. */
    val type: String? = null,
    /** Le décor équipé du participant (#10713, ne sert que son contour ici) ; absent d'une vieille passerelle ou ligne Room. */
    @Serializable(with = TolerantServedProfileDecorSerializer::class)
    val profileDecor: ServedProfileDecor? = null,
    /**
     * Le compte du participant tel que `GET /conversations` le sert (#23242) : son identité et la version de celle-ci. Un
     * client `identity-ref` le reçoit réduit à `{ id, identityVersion }` ([identityRef]) et le complète depuis son cache de
     * personnes ([hydrated]) avant toute écriture en cache.
     */
    val user: ApiParticipantAccount? = null,
)

/** L'identité du compte d'un participant servi ; la présence qui l'accompagne sur le fil n'est pas gardée. */
@Serializable
data class ApiParticipantAccount(
    val id: String? = null,
    val username: String? = null,
    val displayName: String? = null,
    val avatar: String? = null,
    val identityVersion: String? = null,
)

/**
 * Wire-preview of a conversation's last message.
 *
 * The three "kind" fields — [isBlurred], [isViewOnce] and [expiresAt] — mirror the
 * iOS `MeeshyConversation.lastMessage*` triplet (source of truth:
 * `packages/MeeshySDK/Sources/MeeshySDK/Models/CoreModels.swift`). The gateway
 * already spreads them onto the `lastMessage` payload (see
 * `services/gateway/src/routes/conversations/core.ts`), so this widening is purely
 * additive on the wire. They feed the pure classifier
 * `MessageSummaryKind.of(...)` which drives the row's kind-aware preview
 * (expired / hidden / view-once / ephemeral-active / standard).
 */
@Serializable
data class ApiConversationLastMessage(
    val id: String? = null,
    val content: String? = null,
    val senderId: String? = null,
    val senderName: String? = null,
    val messageType: String? = null,
    val originalLanguage: String? = null,
    val createdAt: String? = null,
    val isBlurred: Boolean = false,
    val isViewOnce: Boolean = false,
    val expiresAt: String? = null,
    /** Pièces du dernier message ; un élément illisible est écarté, l'absence reste `null`. */
    @Serializable(with = LossyApiMessageAttachmentListOrNullSerializer::class)
    val attachments: List<ApiMessageAttachment>? = null,
    @SerialName("_count")
    @Serializable(with = TolerantMessageCountSerializer::class)
    val count: ApiMessageCount? = null,
    /** Position hissée (message géolocalisé) : un message position-seule a un `content` vide. */
    @Serializable(with = TolerantSharedPlaceSerializer::class)
    val location: SharedPlace? = null,
    /** Sous-groupe NATURE du contrat #7545 — mêmes noms de clés que la passerelle et iOS. */
    val effectFlags: Int? = null,
    val ephemeralDuration: Int? = null,
    val isEncrypted: Boolean? = null,
    val isForwarded: Boolean? = null,
    @Serializable(with = TolerantSystemEventSerializer::class)
    val systemEvent: LastMessageSystemEvent? = null,
    @Serializable(with = TolerantCallSummarySerializer::class)
    val callSummary: LastMessageCallSummary? = null,
    @Serializable(with = TolerantAttachmentSummarySerializer::class)
    val attachmentSummary: LastMessageAttachmentSummary? = null,
    /** Sticker hissé de `metadata.sticker` (#10752) : sa présence fait du message un sticker. */
    @Serializable(with = TolerantPreviewStickerSerializer::class)
    val sticker: ConversationPreviewSticker? = null,
    /** La durée de vie du message et son échéance (#26334), mêmes règles que sur un message ; `null` tant que rien n'est servi. */
    val lifetimeSeconds: Int? = null,
    val lifetimeEndsAt: String? = null,
) {
    /** La nature telle que le serveur la sert ; `null` sur un serveur antérieur à #7545. */
    val nature: LastMessageNature?
        get() = LastMessageNature(
            messageType = messageType,
            effectFlags = effectFlags,
            ephemeralDuration = ephemeralDuration,
            isEncrypted = isEncrypted ?: false,
            isForwarded = isForwarded ?: false,
            systemEvent = systemEvent,
            callSummary = callSummary,
            attachmentSummary = attachmentSummary,
            sticker = sticker,
        ).takeUnless { it.isEmpty }
}

internal object LossyTagListSerializer : KSerializer<List<String>> by LossyListSerializer(String.serializer())

internal object LossyRecentMessagesSerializer :
    KSerializer<List<ApiConversationLastMessage>> by LossyListSerializer(ApiConversationLastMessage.serializer())

/** `viewerCapabilities` (#14690) : `canMakeObsolete` — `DELETE /conversations/:id/obsolete` accepterait ce lecteur. */
@Serializable
data class ConversationViewerCapabilities(
    val canMakeObsolete: Boolean,
)

internal object TolerantViewerCapabilitiesSerializer :
    KSerializer<ConversationViewerCapabilities?> by TolerantSerializer(ConversationViewerCapabilities.serializer())

internal object TolerantEngagementSerializer :
    KSerializer<ConversationEngagementSnapshot?> by TolerantSerializer(ConversationEngagementSnapshot.serializer())

internal object TolerantMessageCountSerializer :
    KSerializer<ApiMessageCount?> by TolerantSerializer(ApiMessageCount.serializer())

/** User-scoped conversation preferences. */
@Serializable
data class ApiConversationPreferences(
    val isPinned: Boolean = false,
    val isMuted: Boolean = false,
    val isArchived: Boolean = false,
    val deletedForUserAt: String? = null,
    val customName: String? = null,
    val categoryId: String? = null,
    val mentionsOnly: Boolean = false,
    val reaction: String? = null,
    val tags: List<String> = emptyList(),
    /** Position de la conversation dans sa catégorie ; `null` = aucun ordre manuel. */
    val orderInCategory: Int? = null,
    /** Le fond et l'accent PERSONNELS (`ConversationAppearance`), blob lu en tolérant — `null` = Signature. */
    val appearance: kotlinx.serialization.json.JsonElement? = null,
    /**
     * Optimistic-vs-socket arbiter for `user:preferences-updated`
     * ([applyRemote]) — the port of iOS `ConversationUserState.version` and of
     * web's `UserConversationPreferences.version`.
     *
     * `GET /conversations` serves it on `userPreferences[0]` since #18925
     * (`conversationUserPreferencesSelect`, `services/gateway/src/routes/conversations/core-selects.ts`),
     * with `mentionsOnly`, `orderInCategory` and `clearHistoryBefore`. A gateway that
     * does not serve it yet leaves a row hydrated from REST at the `0` default — the
     * same baseline the two other clients use for an absent snapshot, and the reason
     * the gateway starts its first upsert at version 1 rather than the schema default 0.
     */
    val version: Int = 0,
    /** Masque les messages antérieurs à cet instant (effacement d'historique) ; `null` = rien de masqué. */
    val clearHistoryBefore: String? = null,
)

@Serializable
data class CreateConversationRequest(
    val type: String,
    val title: String? = null,
    val participantIds: List<String>,
    /**
     * Le mode de chiffrement choisi sur l'écran de création (`server` | `hybrid` | `e2ee`,
     * [CreationEncryptionMode.wire]). `null` = aucun choix : le champ part absent (encodeur
     * `explicitNulls = false`) et la passerelle pose Serveur — c'est le cas de toute création hors
     * de l'écran de création (profil, partage, transfert, réponse à une story).
     */
    val encryptionMode: String? = null,
    /**
     * `true` : le tête-à-tête que le serveur LIT (clair, `server` ou `hybrid`), retrouvé ou créé à côté d'un chiffré de bout
     * en bout (#12966, #20076). `null` : le champ part absent, la passerelle rouvre le chiffré d'abord.
     */
    val plaintext: Boolean? = null,
)

/**
 * Total unread-message count across a conversation list — the single source of
 * truth for both the in-app dashboard preview (`DashboardScreen.dashboardUnreadTotal`)
 * and the home-screen widget's unread badge, so the two surfaces can never drift.
 */
fun List<ApiConversation>.totalUnreadCount(): Int = sumOf { it.unreadCount }
