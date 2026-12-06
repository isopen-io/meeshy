package me.meeshy.app.push

import android.content.Intent
import me.meeshy.sdk.model.push.PushPayload

/**
 * Les clés `data` du push que le toucher d'une notification transmet à l'activité, pour que
 * [me.meeshy.sdk.model.push.PushTapDestination] choisisse la destination (conversation, post,
 * profil…) — app tuée comme ouverte. Les mêmes noms voyagent dans l'intent quand le système rend
 * lui-même la bannière : un seul lecteur ([read]) pour les deux chemins.
 */
object PushTapExtras {
    private val KEYS = listOf(
        "type", "conversationId", "messageId", "postId", "postType",
        "commentId", "parentCommentId", "senderId", "route", "notificationId", "recipientUserId",
        "communityId", "userId",
        // « Tu as la charge ? » : la demande et le niveau du demandeur, pour ouvrir la modale au toucher.
        "askId", "askerLevel", "askerCharging", "senderUsername", "senderDisplayName", "senderAvatar",
    )

    fun put(intent: Intent, data: Map<String, String>) {
        KEYS.forEach { key -> data[key]?.takeIf { it.isNotBlank() }?.let { intent.putExtra(key, it) } }
    }

    fun read(intent: Intent): Pair<PushPayload, String?> {
        val present = data(intent)
        return PushPayload.decode(present) to present["route"]
    }

    /** Les clés du toucher présentes dans l'intent, telles quelles (#21303 : rejouées après une bascule de compte). */
    fun data(intent: Intent): Map<String, String> =
        KEYS.mapNotNull { key -> intent.getStringExtra(key)?.let { key to it } }.toMap()
}
