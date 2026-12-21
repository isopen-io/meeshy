package me.meeshy.app.stories

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.sdk.model.SocketPostBookmarkedData
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.story.StoryBookmarkState
import me.meeshy.sdk.model.story.StoryBookmarks

/**
 * **Le marque-page du lecteur de stories** (#22636) — son contrôleur, hors de `StoryViewerUiState` (règle d'extension
 * du lecteur). La loi est [StoryBookmarks] (`:core:model`) ; ce contrôleur publie l'état de la story à l'écran, pose le
 * geste à l'instant et le remet à [persist] — la file durable (`PostRepository.setBookmarked`, `BOOKMARK_POST` /
 * `UNBOOKMARK_POST`), qui le rejoue au retour du réseau. Une file qui lève garde le geste à l'écran. Les gestes sont
 * remis un à un, dans l'ordre des touchers : un retrait ne double jamais l'ajout qui le précède dans la file.
 */
internal class StoryViewerBookmarks(
    private val scope: CoroutineScope,
    private val persist: suspend (storyId: String, bookmarked: Boolean) -> Unit,
) {
    private var book = StoryBookmarks()
    private var shown: StoryItem? = null
    private val handOff = Mutex()
    private val _state = MutableStateFlow(StoryBookmarkState())
    val state: StateFlow<StoryBookmarkState> = _state.asStateFlow()

    /** La story à l'écran a changé, ou ses valeurs servies : l'état publié la suit. */
    fun show(item: StoryItem?) {
        shown = item
        publish()
    }

    fun toggle(item: StoryItem) {
        book = book.toggled(item)
        val wanted = book.stateOf(item).isBookmarked
        if (item.id == shown?.id) publish()
        scope.launch {
            handOff.withLock {
                try {
                    persist(item.id, wanted)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    Unit
                }
            }
        }
    }

    /** L'écho personnel `post:bookmarked` de la passerelle : l'état absolu de la story qu'il nomme. */
    fun follow(echoes: Flow<SocketPostBookmarkedData>) {
        scope.launch {
            echoes.collectEachSafely { echo ->
                book = book.echoed(echo.postId, echo.bookmarked, echo.bookmarkCount)
                if (echo.postId == shown?.id) publish()
            }
        }
    }

    private fun publish() {
        _state.value = shown?.let(book::stateOf) ?: StoryBookmarkState()
    }
}
