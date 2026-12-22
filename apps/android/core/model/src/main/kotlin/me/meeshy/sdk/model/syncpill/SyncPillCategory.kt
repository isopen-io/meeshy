package me.meeshy.sdk.model.syncpill

import me.meeshy.sdk.model.connection.ConnectionPill
import me.meeshy.sdk.model.connection.SyncPillEntry
import me.meeshy.sdk.model.connection.SyncPillEntryKind
import me.meeshy.sdk.model.sync.OutboxNavigationSource

/**
 * CE QU'UNE ENTRÉE DE LA PASTILLE DIT, en une famille (#25340, miroir d'iOS `SyncPillCategory` #25336). La pastille est
 * le SEUL porteur des signaux d'état dynamiques à l'écran ; c'est la famille, jamais l'entrée, que l'utilisateur règle.
 * [OUTBOX_FAILURE] et [SAFETY] ne se taisent jamais : elles demandent une réaction. [SAFETY] passe devant tout le reste.
 */
enum class SyncPillCategory {
    TYPING,
    CONNECTION,
    OUTBOX,
    OUTBOX_FAILURE,
    CLOSE_ONES,
    GAME,
    SAFETY,
    ;

    val isSilenceable: Boolean get() = this != OUTBOX_FAILURE && this != SAFETY

    val leadsRotation: Boolean get() = this == SAFETY
}

/** OÙ L'ON ÉCRIT, du point de vue de celui qui lit la pastille. */
enum class SyncPillTypingDestination {
    DIRECT,
    GROUP,
    COMMUNITY,
    ;

    companion object {
        /** Un type inconnu (conversation pas encore en cache) se lit comme un groupe : dans le doute, la pastille se tait. */
        fun of(type: String?): SyncPillTypingDestination = when (type?.lowercase()) {
            "direct", "bot" -> DIRECT
            "public", "global", "community", "channel", "broadcast" -> COMMUNITY
            else -> GROUP
        }
    }
}

/**
 * CE QUE L'UTILISATEUR A CHOISI DE VOIR dans la pastille — un réglage LOCAL à l'appareil, qui ne change que
 * l'affichage. Les défauts disent l'essentiel sans bruit : la frappe ne s'annonce que dans l'Inbox.
 */
data class SyncPillPreferences(
    val showsConnection: Boolean = true,
    val showsOutbox: Boolean = true,
    val showsCloseOnes: Boolean = true,
    val showsGame: Boolean = true,
    val typingInDirect: Boolean = true,
    val typingInGroups: Boolean = false,
    val typingInCommunities: Boolean = false,
) {
    fun shows(category: SyncPillCategory): Boolean = when (category) {
        SyncPillCategory.TYPING -> typingInDirect || typingInGroups || typingInCommunities
        SyncPillCategory.CONNECTION -> showsConnection
        SyncPillCategory.OUTBOX -> showsOutbox
        SyncPillCategory.CLOSE_ONES -> showsCloseOnes
        SyncPillCategory.GAME -> showsGame
        SyncPillCategory.OUTBOX_FAILURE, SyncPillCategory.SAFETY -> true
    }

    fun showsTyping(destination: SyncPillTypingDestination): Boolean = when (destination) {
        SyncPillTypingDestination.DIRECT -> typingInDirect
        SyncPillTypingDestination.GROUP -> typingInGroups
        SyncPillTypingDestination.COMMUNITY -> typingInCommunities
    }

    companion object {
        val DEFAULTS: SyncPillPreferences = SyncPillPreferences()
    }
}

/** La famille d'une entrée : une alerte de proche (chute, malaise, inactivité) est de la SÉCURITÉ. */
val SyncPillEntry.category: SyncPillCategory
    get() = when (kind) {
        SyncPillEntryKind.TYPING -> SyncPillCategory.TYPING
        SyncPillEntryKind.OPERATION -> SyncPillCategory.OUTBOX
        SyncPillEntryKind.ERROR -> SyncPillCategory.OUTBOX_FAILURE
        SyncPillEntryKind.ANNOUNCEMENT -> when (glyph) {
            SyncPillGlyph.FALL, SyncPillGlyph.UNWELL, SyncPillGlyph.INACTIVITY -> SyncPillCategory.SAFETY
            SyncPillGlyph.GAME -> SyncPillCategory.GAME
            else -> SyncPillCategory.CLOSE_ONES
        }
    }

/** LA LOI QUI TRIE les entrées de la pastille : ce qui se montre selon les réglages, et dans quel ordre. Pure. */
object SyncPillFilter {
    /** [typingDestinations] : conversation → destination ; une conversation absente se lit comme un groupe. */
    fun visible(
        entries: List<SyncPillEntry>,
        preferences: SyncPillPreferences,
        typingDestinations: Map<String, SyncPillTypingDestination>,
    ): List<SyncPillEntry> {
        val kept = entries.filter { entry ->
            val category = entry.category
            when {
                !preferences.shows(category) -> false
                category != SyncPillCategory.TYPING -> true
                else -> preferences.showsTyping(typingDestinations[entry.typingConversationId()] ?: SyncPillTypingDestination.of(null))
            }
        }
        val (leading, rest) = kept.partition { it.category.leadsRotation }
        return leading + rest
    }

    fun connection(pill: ConnectionPill, preferences: SyncPillPreferences): ConnectionPill =
        if (preferences.shows(SyncPillCategory.CONNECTION)) pill else ConnectionPill.HIDDEN

    private fun SyncPillEntry.typingConversationId(): String? =
        (target as? OutboxNavigationSource.Conversation)?.id
}
