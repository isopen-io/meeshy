package me.meeshy.sdk.translation

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch

/** Une pilule à montrer. [language] à `null` : plusieurs contenus, aucun seul endroit où mener. */
data class TranslationPill(
    val tone: TranslationAnnouncement.Tone,
    val language: String?,
    val count: Int = 1,
    val open: (() -> Unit)? = null,
)

/**
 * **La pilule qui dit qu'une traduction demandée est prête, ou qu'elle a échoué (#26314).** Une seule fois, et groupée
 * quand plusieurs se concluent ensemble. Jumeau de `TranslationAnnouncer.swift` et de
 * `apps/web/src/lib/translation/announcer.ts`. L'application en compose les mots.
 */
class TranslationPillCenter(private val scope: CoroutineScope) : TranslationAnnouncing {
    private data class Said(val language: String, val announcement: TranslationAnnouncement, val open: () -> Unit)

    private val lock = Any()
    private var waiting: List<Said> = emptyList()
    private val shown = Channel<TranslationPill>(Channel.UNLIMITED)

    val pills: Flow<TranslationPill> = shown.receiveAsFlow()

    override fun announce(entry: TranslationRequestLedger.Entry, announcement: TranslationAnnouncement, open: () -> Unit) {
        val isFirst = synchronized(lock) {
            waiting = waiting + Said(entry.request.targetLanguage, announcement, open)
            waiting.size == 1
        }
        if (!isFirst) return
        scope.launch {
            delay(GROUPING_MILLIS)
            flush()
        }
    }

    private fun flush() {
        val said = synchronized(lock) { waiting.also { waiting = emptyList() } }
        pillOf(said)?.let(shown::trySend)
    }

    /** Un succès et un échec ensemble disent le succès : l'échec attend dans la feuille. */
    private fun pillOf(said: List<Said>): TranslationPill? {
        val isFailure = said.all { it.announcement.tone == TranslationAnnouncement.Tone.ERROR }
        val counted = if (isFailure) said else said.filter { it.announcement.tone != TranslationAnnouncement.Tone.ERROR }
        val first = counted.firstOrNull() ?: return null
        if (counted.size == 1) return TranslationPill(first.announcement.tone, first.language, open = first.open)
        val tone = if (isFailure) TranslationAnnouncement.Tone.ERROR else TranslationAnnouncement.Tone.SUCCESS
        return TranslationPill(tone, language = null, count = counted.size)
    }

    internal companion object {
        const val GROUPING_MILLIS: Long = 400
    }
}
