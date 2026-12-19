package me.meeshy.sdk.model.push

import kotlinx.serialization.Serializable

/**
 * Le toucher d'une bannière d'un autre compte, en attente de la relance qui suit la bascule (#21303, ADR-034) : le
 * processus meurt pendant la bascule, la destination visée l'attend donc sur disque. Elle ne se rejoue que sous le
 * compte qu'elle nomme, et seulement peu après : une bascule ratée ou abandonnée n'ouvre rien plus tard.
 */
@Serializable
public data class PendingAccountTap(
    val accountId: String,
    val kind: Kind,
    /** Les seules clés du toucher ([TAP_KEYS]) : jamais le titre ni le corps de la bannière. */
    val data: Map<String, String> = emptyMap(),
    val savedAtMillis: Long,
) {
    @Serializable
    public enum class Kind {
        /** Ouvrir la destination une fois la bascule faite. */
        OPEN_AFTER_SWITCH,

        /** Présenter la connexion pré-remplie sur le compte. */
        SIGN_IN,
    }

    /** La charge du toucher à rejouer, quand [activeUserId] est le compte qu'elle nomme et que l'attente est fraîche. */
    public fun replayFor(activeUserId: String?, nowMillis: Long): Map<String, String>? =
        data.takeIf { kind == Kind.OPEN_AFTER_SWITCH && activeUserId == accountId && isFresh(nowMillis) }

    /** Le compte à pré-remplir, tant que personne n'est connecté et que l'attente est fraîche. */
    public fun signInAccountFor(activeUserId: String?, nowMillis: Long): String? =
        accountId.takeIf { kind == Kind.SIGN_IN && activeUserId == null && isFresh(nowMillis) }

    private fun isFresh(nowMillis: Long): Boolean = nowMillis - savedAtMillis in 0..TTL_MILLIS

    public companion object {
        /** Une relance prend quelques secondes ; au-delà, l'attente n'est plus celle d'un geste en cours. */
        public const val TTL_MILLIS: Long = 5 * 60 * 1_000L

        /** Les clés qui décident de la destination d'un toucher (`PushTapExtras` les fait voyager dans l'intent). */
        public val TAP_KEYS: Set<String> = setOf(
            "type", "conversationId", "messageId", "postId", "postType",
            "commentId", "parentCommentId", "senderId", "route", "notificationId", "recipientUserId",
            "communityId", "userId",
        )

        public fun opening(accountId: String, data: Map<String, String>, nowMillis: Long): PendingAccountTap =
            PendingAccountTap(accountId, Kind.OPEN_AFTER_SWITCH, data.filterKeys { it in TAP_KEYS }, nowMillis)

        public fun signingIn(accountId: String, nowMillis: Long): PendingAccountTap =
            PendingAccountTap(accountId, Kind.SIGN_IN, emptyMap(), nowMillis)
    }
}
