package me.meeshy.sdk.model.presence

import kotlinx.serialization.Serializable

/**
 * 👀 « Épie la conversation » (#26255, #26259), côté RÉCEPTION : qui en regarde le contenu sans l'ouvrir (aperçu
 * d'appui long, bannière tirée), tel que le serveur l'annonce par `peeking:start` / `peeking:stop` / `peeking:snapshot`.
 *
 * La marque dure exactement le temps de l'épiage, en direct comme en groupe. L'audience est décidée par la passerelle ;
 * le client ne fabrique rien, ne se montre jamais lui-même, et laisse « est dans la conversation » l'emporter.
 */

/** Les délais du contrat (`PEEKING_TIMING`, socketio-events). */
public object PeekingTiming {
    /** Un aperçu affiché se réannonce à ce rythme. */
    public const val RENEW_MS: Long = 10_000L

    /** Un épieur dont on n'a plus de nouvelle depuis ce délai est oublié. */
    public const val CLIENT_EXPIRY_MS: Long = 45_000L
}

/** `peeking:start` / `peeking:stop` reçus : UN compte, dans UNE conversation. */
@Serializable
public data class PeekingChange(val userId: String, val conversationId: String)

/** `peeking:snapshot` : la liste COMPLÈTE de ceux qui épient déjà. */
@Serializable
public data class PeekingSnapshot(val conversationId: String, val userIds: List<String> = emptyList())

public sealed interface PeekingEvent {
    /** Ceux dont cet événement donne des nouvelles : leur oubli est repoussé. */
    public val announced: Set<PeekingChange> get() = emptySet()

    public data class Started(val change: PeekingChange) : PeekingEvent {
        override val announced: Set<PeekingChange> get() = setOf(change)
    }

    public data class Stopped(val change: PeekingChange) : PeekingEvent

    public data class Snapshot(val snapshot: PeekingSnapshot) : PeekingEvent {
        override val announced: Set<PeekingChange>
            get() = snapshot.userIds.mapTo(LinkedHashSet()) { PeekingChange(it, snapshot.conversationId) }
    }

    /** `viewing:start` : ils ont vraiment ouvert la conversation. */
    public data class Opened(val conversationId: String, val userIds: Set<String>) : PeekingEvent

    /** `viewing:snapshot` : la liste complète de ceux qui l'ont ouverte. */
    public data class OpenedSnapshot(val conversationId: String, val userIds: Set<String>) : PeekingEvent

    /** `viewing:stop`. */
    public data class Closed(val conversationId: String, val userId: String) : PeekingEvent

    /** La room est quittée : `viewing:*` n'en arrive plus, « qui l'a ouverte » n'est plus su. */
    public data class RoomLeft(val conversationId: String) : PeekingEvent

    /** NOTRE socket est coupée : le serveur redira tout à la connexion. Personne n'a dit avoir arrêté. */
    public data object LinkLost : PeekingEvent

    /** Le compte s'en va (déconnexion, changement de compte) : rien de sa session ne lui survit. */
    public data object AccountLeft : PeekingEvent
}

/** Qui épie quelle conversation. Une conversation que personne n'épie n'y figure pas. */
public data class ConversationPeekers(val usersByConversation: Map<String, Set<String>> = emptyMap()) {
    public fun usersIn(conversationId: String): Set<String> = usersByConversation[conversationId].orEmpty()

    public fun holds(peek: PeekingChange): Boolean = peek.userId in usersIn(peek.conversationId)
}

/** Les épieurs montrés, et ceux dont on sait qu'ils ont la conversation ouverte ([opened]) : eux ne se montrent pas. */
public data class PeekingLedger(
    val peekers: ConversationPeekers = ConversationPeekers(),
    val opened: Map<String, Set<String>> = emptyMap(),
) {
    /** [currentUserId] : le compte de la session, qui ne se voit jamais épier, autres appareils compris. */
    public fun applying(event: PeekingEvent, currentUserId: String?): PeekingLedger = when (event) {
        is PeekingEvent.Started -> showing(
            event.change.conversationId,
            peekers.usersIn(event.change.conversationId) + event.change.userId,
            currentUserId,
        )
        is PeekingEvent.Stopped -> showing(
            event.change.conversationId,
            peekers.usersIn(event.change.conversationId) - event.change.userId,
            currentUserId,
        )
        is PeekingEvent.Snapshot -> showing(event.snapshot.conversationId, event.snapshot.userIds.toSet(), currentUserId)
        is PeekingEvent.Opened -> opening(event.conversationId, openedIn(event.conversationId) + event.userIds, currentUserId)
        is PeekingEvent.OpenedSnapshot -> opening(event.conversationId, event.userIds, currentUserId)
        is PeekingEvent.Closed -> copy(opened = opened.with(event.conversationId, openedIn(event.conversationId) - event.userId))
        is PeekingEvent.RoomLeft -> copy(opened = opened - event.conversationId)
        PeekingEvent.LinkLost, PeekingEvent.AccountLeft -> PeekingLedger()
    }

    private fun openedIn(conversationId: String): Set<String> = opened[conversationId].orEmpty()

    private fun opening(conversationId: String, users: Set<String>, currentUserId: String?): PeekingLedger =
        copy(opened = opened.with(conversationId, users)).let { it.showing(conversationId, it.peekers.usersIn(conversationId), currentUserId) }

    private fun showing(conversationId: String, users: Set<String>, currentUserId: String?): PeekingLedger {
        val shown = users - openedIn(conversationId) - setOfNotNull(currentUserId, "")
        return copy(peekers = ConversationPeekers(peekers.usersByConversation.with(conversationId, shown)))
    }

    private fun Map<String, Set<String>>.with(conversationId: String, users: Set<String>): Map<String, Set<String>> =
        if (users.isEmpty() || conversationId.isEmpty()) this - conversationId else this + (conversationId to users)
}
