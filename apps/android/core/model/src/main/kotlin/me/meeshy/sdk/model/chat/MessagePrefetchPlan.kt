package me.meeshy.sdk.model.chat

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.isoToEpochMillisOrNull

/** Une ligne de la liste, réduite à ce que le préchargement en lit. */
data class PrefetchCandidate(
    val conversationId: String,
    val lastMessageId: String?,
    val lastMessageAtMillis: Long,
) {
    /** Le dernier message que la LIGNE annonce — ce qu'une passe réussie a déjà rapporté. */
    val latestMark: String get() = lastMessageId ?: "@$lastMessageAtMillis"
}

/**
 * Ce que la base locale (Room, la table que le fil peint) détient d'une conversation.
 *
 * [heldIds] : toutes les identités des lignes tenues, serveur ET locales — mon envoi optimiste est le dernier message de
 * la ligne sous son `cid_`, et il n'y a rien à rapporter pour lui.
 *
 * [isWindowRead] : la fenêtre récente de ce fil a déjà été lue du serveur, à son ouverture ou par une passe. Moins de
 * [MessagePrefetchPlan.MINIMUM_HELD_WINDOW] lignes tenues disent alors un fil COURT, détenu en entier, et non une fenêtre
 * à remplir : une seconde lecture rendrait la même page (#26651).
 */
data class HeldMessageWindow(
    val count: Int,
    val heldIds: Set<String>,
    val newestServerCreatedAtMillis: Long?,
    val isWindowRead: Boolean = false,
) {
    /** La fenêtre contient-elle le dernier message que la ligne annonce ? */
    fun holdsLatest(candidate: PrefetchCandidate): Boolean {
        val announced = candidate.lastMessageId
        val holdsAnnounced = if (announced == null) isWindowRead else announced in heldIds
        if (holdsAnnounced) return true
        val newest = newestServerCreatedAtMillis ?: return false
        return newest >= candidate.lastMessageAtMillis
    }

    companion object {
        val EMPTY = HeldMessageWindow(count = 0, heldIds = emptySet(), newestServerCreatedAtMillis = null)
    }
}

/**
 * Loi du préchargement des messages des premières conversations de la liste — miroir de
 * `ConversationListMessagePrefetcher` (iOS, #10572).
 */
object MessagePrefetchPlan {
    const val MAX_CONVERSATIONS = 20

    /** La fenêtre récente que la passerelle sert à l'ouverture : un écran plein de bulles, avec de la marge. */
    const val MINIMUM_HELD_WINDOW = 20
    const val MAX_CONCURRENT_FETCHES = 4

    /** Le temps que l'ingestion du direct range le message que la ligne annonce déjà : sa fenêtre de rafale, avec de la marge. */
    const val LIVE_ARRIVAL_SETTLE_MILLIS = 500L

    /** Les premières lignes à identifiant NON VIDE, dans l'ordre. */
    fun targets(conversations: List<ApiConversation>): List<PrefetchCandidate> =
        conversations
            .filter { it.id.isNotEmpty() }
            .take(MAX_CONVERSATIONS)
            .map {
                PrefetchCandidate(
                    conversationId = it.id,
                    lastMessageId = it.lastMessage?.id?.takeIf(String::isNotEmpty),
                    lastMessageAtMillis = isoToEpochMillisOrNull(it.lastMessage?.createdAt)
                        ?: isoToEpochMillisOrNull(it.updatedAt)
                        ?: 0L,
                )
            }

    /**
     * Un fil se précharge quand son dernier message n'est pas tenu, ou quand il n'a jamais été lu et ne remplit pas un
     * écran. [prefetchedMark] : le dernier message d'une passe déjà faite, que la page servie ne contenait pas toujours.
     */
    fun needsPrefetch(candidate: PrefetchCandidate, held: HeldMessageWindow, prefetchedMark: String?): Boolean {
        if (prefetchedMark == candidate.latestMark) return false
        if (!held.holdsLatest(candidate)) return true
        return !held.isWindowRead && held.count < MINIMUM_HELD_WINDOW
    }

    fun ledgerKey(ownerId: String, conversationId: String): String = "$ownerId|$conversationId"
}
