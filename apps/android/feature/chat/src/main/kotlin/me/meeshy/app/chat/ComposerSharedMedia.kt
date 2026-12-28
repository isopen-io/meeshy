package me.meeshy.app.chat

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import me.meeshy.sdk.composer.SharedMediaAnswer
import me.meeshy.sdk.composer.SharedMediaSearching
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.composer.ShareableFile

/** Où en est la réponse à une puce servie. Seul [ANSWERED] permet de dire qu'il n'y a rien. */
internal enum class SharedMediaPhase {
    /** L'appareil relit ce qu'il garde : ni liste, ni attente dessinée. */
    LOOKING,
    READING,
    ANSWERED,
    OFFLINE,
    FAILED,
}

internal data class SharedMediaShown(val ask: SharedMediaAsk?, val files: List<ShareableFile>, val phase: SharedMediaPhase)

/**
 * Les médias, sons et documents de mes conversations, cache d'abord (#23090, iOS `ConversationSourceModel`) : ce qui est gardé
 * se montre tout de suite ; frais, il ne se redemande pas ; vieilli ou absent, le serveur répond derrière. Une réponse ne
 * s'écrit que pour la recherche encore demandée.
 */
@Stable
internal class ComposerSharedMedia(private val source: SharedMediaSearching?) {
    var shown by mutableStateOf(SharedMediaShown(null, emptyList(), SharedMediaPhase.LOOKING))
        private set

    /** Change quand la même demande doit se refaire : « Réessayer », ou un verrou qui a bougé. */
    var turn by mutableIntStateOf(0)
        private set
    private var asked: SharedMediaAsk? = null
    private val listings = mutableMapOf<ComposerFilesFilter, List<ShareableFile>>()

    /** Les demandes répondues depuis le dernier verrou posé ou levé ; `null` : aucun n'a bougé, la fraîcheur gardée fait foi. */
    private var answeredSinceLocks: MutableSet<SharedMediaAsk>? = null

    fun retry() {
        turn++
    }

    fun locksChanged() {
        answeredSinceLocks = mutableSetOf()
        turn++
    }

    fun drop(leaves: (ShareableFile) -> Boolean) {
        shown = shown.copy(files = shown.files.filterNot(leaves))
        listings.replaceAll { _, files -> files.filterNot(leaves) }
    }

    suspend fun answer(ask: SharedMediaAsk) {
        val served = source ?: return
        asked = ask
        val meanwhile = meanwhile(ask)
        shown = SharedMediaShown(ask, meanwhile, if (meanwhile.isEmpty()) SharedMediaPhase.LOOKING else SharedMediaPhase.READING)
        if (!ask.asks) return
        val kept = served.kept(ask)
        if (asked != ask) return
        if (kept != null && kept.files.isNotEmpty()) {
            val settled = kept.isFresh && answeredSinceLocks?.contains(ask) != false
            show(ask, kept.files, if (settled) SharedMediaPhase.ANSWERED else SharedMediaPhase.READING)
            if (settled) return
        } else {
            shown = shown.copy(phase = SharedMediaPhase.READING)
        }
        if (!ask.isListing) delay(TYPING_MILLIS)
        val answer = served.search(ask)
        if (asked != ask) return
        when (answer) {
            is SharedMediaAnswer.Served -> {
                answeredSinceLocks?.add(ask)
                show(ask, answer.files, SharedMediaPhase.ANSWERED)
            }
            SharedMediaAnswer.Offline -> shown = shown.copy(phase = SharedMediaPhase.OFFLINE)
            SharedMediaAnswer.Failed -> shown = shown.copy(phase = SharedMediaPhase.FAILED)
        }
    }

    private fun show(ask: SharedMediaAsk, files: List<ShareableFile>, phase: SharedMediaPhase) {
        shown = SharedMediaShown(ask, files, phase)
        if (ask.isListing) listings[ask.filter] = files
    }

    /** En attendant : la même puce telle qu'elle est montrée, ou sa dernière liste, filtrée par le nom tapé. */
    private fun meanwhile(ask: SharedMediaAsk): List<ShareableFile> {
        if (!ask.asks) return emptyList()
        val files = shown.takeIf { it.ask == ask }?.files ?: listings[ask.filter]
            ?: shown.takeIf { it.ask?.filter == ask.filter }?.files.orEmpty()
        val query = ComposerPanelQuery(ask.text)
        return files.filter { query.matches(ComposerPanelQuery.haystack(it.name)) }
    }

    private companion object {
        /** Le temps qu'un mot se tape, comme sur l'iPhone. */
        const val TYPING_MILLIS = 300L
    }
}
