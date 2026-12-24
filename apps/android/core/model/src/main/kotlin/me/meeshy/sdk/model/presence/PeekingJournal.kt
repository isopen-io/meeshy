package me.meeshy.sdk.model.presence

/**
 * Un ÉPIAGE vu pendant la session (#26295) : qui, depuis quand, jusqu'à quand ([endedAtMillis] `null` = en cours), à
 * l'horloge de CE téléphone. [closedByCut] : il s'est fermé parce que NOTRE lien est tombé, on ne sait donc pas s'il a
 * vraiment arrêté.
 */
public data class PeekEpisode(
    val id: Long,
    val userId: String,
    val startedAtMillis: Long,
    val endedAtMillis: Long? = null,
    val closedByCut: Boolean = false,
) {
    public val isOngoing: Boolean get() = endedAtMillis == null
}

/**
 * Le journal des épiages de la session : une DÉRIVATION de l'état déjà montré (les épieurs avant, les épieurs après),
 * jamais une seconde lecture du fil. Il ne vit qu'en mémoire : ni disque, ni réseau, effacé quand le compte s'en va.
 * [episodesByConversation] : le plus récent d'abord ; les conversations, de la plus anciennement touchée à la dernière.
 */
public data class PeekingJournal(
    val episodesByConversation: Map<String, List<PeekEpisode>> = emptyMap(),
    private val nextId: Long = 0L,
) {
    public fun episodesIn(conversationId: String): List<PeekEpisode> = episodesByConversation[conversationId].orEmpty()

    /** [cut] : c'est la coupure de notre lien qui a vidé [after], personne n'a dit avoir arrêté. */
    public fun recording(
        before: ConversationPeekers,
        after: ConversationPeekers,
        atMillis: Long,
        cut: Boolean = false,
    ): PeekingJournal {
        if (before == after) return this
        return (before.usersByConversation.keys + after.usersByConversation.keys).fold(this) { journal, conversationId ->
            val was = before.usersIn(conversationId)
            val now = after.usersIn(conversationId)
            val left = (was - now).fold(journal) { open, userId -> open.closing(conversationId, userId, atMillis, cut) }
            (now - was).fold(left) { open, userId -> open.opening(conversationId, userId, atMillis) }
        }
    }

    private fun opening(conversationId: String, userId: String, atMillis: Long): PeekingJournal {
        val episodes = episodesIn(conversationId)
        val last = episodes.firstOrNull { it.userId == userId }
        return when {
            last == null -> starting(conversationId, userId, atMillis)
            last.isOngoing -> this
            last.resumesAt(atMillis) -> with(conversationId, episodes.replacing(last.copy(endedAtMillis = null, closedByCut = false)))
            else -> starting(conversationId, userId, atMillis)
        }
    }

    private fun starting(conversationId: String, userId: String, atMillis: Long): PeekingJournal =
        copy(nextId = nextId + 1).with(conversationId, listOf(PeekEpisode(nextId, userId, atMillis)) + episodesIn(conversationId))

    private fun closing(conversationId: String, userId: String, atMillis: Long, cut: Boolean): PeekingJournal {
        val episodes = episodesIn(conversationId)
        val open = episodes.firstOrNull { it.userId == userId && it.isOngoing } ?: return this
        val ended = open.copy(endedAtMillis = maxOf(atMillis, open.startedAtMillis), closedByCut = cut)
        return with(conversationId, episodes.replacing(ended))
    }

    private fun with(conversationId: String, episodes: List<PeekEpisode>): PeekingJournal =
        copy(episodesByConversation = (episodesByConversation - conversationId + (conversationId to episodes.bounded())).boundedConversations())

    private companion object {
        fun PeekEpisode.resumesAt(atMillis: Long): Boolean =
            closedByCut && endedAtMillis != null && atMillis - endedAtMillis <= PeekingTiming.CLIENT_EXPIRY_MS

        fun List<PeekEpisode>.replacing(episode: PeekEpisode): List<PeekEpisode> = map { if (it.id == episode.id) episode else it }

        /** Le plus ancien TERMINÉ part d'abord : un épiage en cours ne perd pas sa ligne tant qu'il reste mieux à oublier. */
        fun List<PeekEpisode>.bounded(): List<PeekEpisode> =
            if (size <= PeekingJournalBounds.EPISODES_PER_CONVERSATION) this else this - (lastOrNull { !it.isOngoing } ?: last())

        fun Map<String, List<PeekEpisode>>.boundedConversations(): Map<String, List<PeekEpisode>> =
            if (size <= PeekingJournalBounds.CONVERSATIONS) this else this - (entries.firstOrNull { it.value.none(PeekEpisode::isOngoing) } ?: entries.first()).key
    }
}

/** Ce que le journal garde au plus. */
public object PeekingJournalBounds {
    public const val EPISODES_PER_CONVERSATION: Int = 50
    public const val CONVERSATIONS: Int = 200
}

/** Ce que la session sait des regards : l'état montré et le journal qui en dérive, avancés d'un seul pas. */
public data class PeekingSession(
    val ledger: PeekingLedger = PeekingLedger(),
    val journal: PeekingJournal = PeekingJournal(),
) {
    /** [PeekingEvent.AccountLeft] rend une session VIERGE ; [PeekingEvent.LinkLost] ne fait que fermer les épiages. */
    public fun applying(event: PeekingEvent, currentUserId: String?, atMillis: Long): PeekingSession {
        if (event == PeekingEvent.AccountLeft) return PeekingSession()
        val next = ledger.applying(event, currentUserId)
        return PeekingSession(
            ledger = next,
            journal = journal.recording(ledger.peekers, next.peekers, atMillis, cut = event == PeekingEvent.LinkLost),
        )
    }
}
