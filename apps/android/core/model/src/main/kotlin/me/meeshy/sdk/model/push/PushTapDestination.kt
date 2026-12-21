package me.meeshy.sdk.model.push

import me.meeshy.sdk.model.StoryViewerInitialAction
import me.meeshy.sdk.model.game.GameTarget
import me.meeshy.sdk.model.navigation.NotificationContentRouter
import me.meeshy.sdk.model.navigation.NotificationContentSurface

/**
 * Où mène le toucher d'une notification système : la table `type × identifiants → destination`
 * de l'application, miroir de iOS `RootNotificationNavigator.navigateFromNotification` et de
 * `NotificationContentRouter`. Pure : la plateforme lit les extras du toucher, ce module décide.
 *
 * Le TYPE n'est jamais le discriminant de l'entité : le fan-out de commentaires émet
 * `story_thread_reply` pour n'importe quel contenu, réel compris. Seul `postType` dit lequel.
 */
public sealed interface PushTapDestination {
    public data class Conversation(val conversationId: String, val highlightMessageId: String?) : PushTapDestination
    public data class Post(val postId: String) : PushTapDestination
    public data class Reel(val postId: String) : PushTapDestination
    public data class Story(val userId: String) : PushTapDestination

    /**
     * Une story NOMMÉE par son id (réaction, commentaire, lien) : le lecteur s'ouvre sur CETTE story, sur la feuille que
     * l'intention désigne (iOS `StoryNotificationIntent` : commentaires, vues ou rien).
     */
    public data class StoryContent(
        val postId: String,
        val action: StoryViewerInitialAction?,
        val commentId: String?,
        val parentCommentId: String?,
    ) : PushTapDestination

    public data class Mood(val statusId: String) : PushTapDestination
    public data class Profile(val userId: String) : PushTapDestination

    /** Le détail d'une communauté (iOS `.communityDetail`, #18061). */
    public data class Community(val communityId: String) : PushTapDestination
    /** La carte d'une personne, centrée sur elle et sur moi (iOS `PersonLocationMapScreen`) : un Sang s'approche (#20540). */
    public data class PersonMap(val userId: String) : PushTapDestination
    public data object Notifications : PushTapDestination
    public data class Game(val target: GameTarget) : PushTapDestination
    public data object None : PushTapDestination

    public companion object {
        private val CONVERSATION_TYPES = setOf(
            "new_message", "message_reply", "reply", "story_reply", "voicemail",
            "message_edited", "message_deleted", "message_pinned", "message_forwarded",
            "user_mentioned", "mention", "message_reaction", "reaction",
            "translation_completed", "translation_ready", "transcription_completed",
            "missed_call", "call_declined", "incoming_call", "call_ended", "call",
            "added_to_conversation", "new_conversation", "new_conversation_direct", "new_conversation_group",
            "removed_from_conversation",
            "community_invite", "community_joined", "community_left",
            "member_joined", "member_left", "member_removed", "member_promoted", "member_demoted",
            "member_role_changed",
        )

        /**
         * La famille communauté / membres d'iOS (`RootNotificationNavigator`) : la communauté qu'elle NOMME passe avant la
         * conversation (#18052) ; sans elle, le chemin d'avant (la conversation, sinon rien).
         */
        private val COMMUNITY_TYPES = setOf(
            "community_invite", "community_joined", "community_left",
            "member_joined", "member_left", "member_removed", "member_promoted", "member_demoted", "member_role_changed",
            "added_to_conversation", "new_conversation", "new_conversation_direct", "new_conversation_group",
            "removed_from_conversation",
        )

        private val RELATION_TYPES = setOf(
            "friend_request", "contact_request", "friend_accepted", "contact_accepted", "status_update",
            "contact_joined", "contact_recently_active",
            // #18737 : le téléphone injoignable d'un Proche ouvre le profil de l'émetteur.
            "device_unreachable",
            // #18738 : l'alerte d'inactivité d'un Sang ouvre le profil de la personne (l'acteur, `senderId`).
            "inactivity_alert",
            // #24087 : une demande de position ouvre la fiche du demandeur, où la feuille de partage répond.
            "location_ask", "location_share_requested",
            // #25270 : « Tu vas bien ? », « Dispo pour un appel ? » et leurs réponses ouvrent le profil de qui les a posées.
            "wellbeing_ask", "call_ask", "wellbeing_answered", "call_ask_answered",
        )

        private val ACCOUNT_TYPES = setOf(
            "security_alert", "login_new_device", "system_alert", "password_changed",
            "two_factor_enabled", "two_factor_disabled", "system", "maintenance", "update_available",
            "voice_clone_ready", "report_resolved",
        )

        private val COMMENT_TYPES = setOf(
            "post_comment", "comment_reply", "comment_reaction", "comment_like",
            "story_new_comment", "friend_story_comment", "story_thread_reply",
        )
        private val REACTION_TYPES = setOf("story_reaction", "status_reaction", "post_like")

        /**
         * Le signal NEUTRE d'un Sang (« {nom} a besoin de toi », #18749) : sa fiche quand aucune conversation directe n'est
         * connue (l'hôte du toucher préfère le direct, `CircleSignalTapRoute`) ; sa levée n'ouvre rien.
         */
        private const val CIRCLE_SIGNAL = "circle_signal"
        private const val CIRCLE_SIGNAL_CLEARED = "circle_signal_cleared"

        /**
         * « Dispo pour un appel » (#18743) : sa fiche quand aucune conversation directe n'est connue (l'hôte du toucher
         * préfère le direct, `CallAvailabilityTapRoute`) ; sa fin n'ouvre rien.
         */
        private const val CALL_AVAILABILITY = "call_availability"
        private const val CALL_AVAILABILITY_ENDED = "call_availability_ended"

        /** `BLOOD_PROXIMITY_NOTIFICATION_TYPE` de `packages/shared/types/blood-location.ts`. */
        private const val BLOOD_PROXIMITY = "blood_proximity"

        private const val PROGRESSION_ROUTE = "progression"
        private val EPHEMERAL_ENTITIES = setOf("STORY", "STATUS", "MOOD")

        public fun resolve(payload: PushPayload, routeHint: String? = null): PushTapDestination {
            val type = payload.type?.lowercase()
            val conversationId = payload.conversationId
            val postId = payload.postId
            val conversation = conversationId?.let { Conversation(it, payload.messageId) }

            return when {
                type == null -> conversation ?: None
                type == BLOOD_PROXIMITY -> (payload.userId ?: payload.senderId)?.let(::PersonMap) ?: Notifications
                type == CIRCLE_SIGNAL -> payload.userId?.trim()?.takeIf { it.isNotEmpty() }?.let(::Profile) ?: Notifications
                type == CIRCLE_SIGNAL_CLEARED -> None
                type == CALL_AVAILABILITY -> payload.userId?.trim()?.takeIf { it.isNotEmpty() }?.let(::Profile) ?: Notifications
                type == CALL_AVAILABILITY_ENDED -> None
                type in COMMUNITY_TYPES && payload.communityId != null -> Community(payload.communityId)
                type in CONVERSATION_TYPES -> conversation ?: postId?.let { content(payload, type, it) } ?: None
                type in RELATION_TYPES -> payload.senderId?.let(::Profile) ?: Notifications
                type in GameTarget.NOTIFICATION_TYPES -> Game(GameTarget.forNotification(type) ?: GameTarget.Home)
                routeHint.equals(PROGRESSION_ROUTE, ignoreCase = true) -> Game(GameTarget.Home)
                type in ACCOUNT_TYPES -> Notifications
                postId != null -> content(payload, type, postId)
                else -> conversation ?: None
            }
        }

        private fun content(payload: PushPayload, type: String, postId: String): PushTapDestination {
            if (type == "friend_new_mood") return Mood(postId)
            val entity = (payload.postType ?: payload.contentType)?.uppercase()
            val surface = NotificationContentRouter.surface(payload.postType, payload.contentType, type, false)
            if (surface == NotificationContentSurface.REEL) return Reel(postId)
            if (entity in EPHEMERAL_ENTITIES && type == "friend_new_story") {
                payload.senderId?.let { return Story(it) }
            }
            if (entity == "STORY") return StoryContent(postId, storyAction(type), payload.commentId, payload.parentCommentId)
            return Post(postId)
        }

        private fun storyAction(type: String): StoryViewerInitialAction? = when (type) {
            in COMMENT_TYPES -> StoryViewerInitialAction.COMMENTS
            in REACTION_TYPES -> StoryViewerInitialAction.VIEWS
            else -> null
        }
    }
}
