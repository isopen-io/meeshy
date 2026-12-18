package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.StoryItem
import org.junit.Test

/**
 * **Deux touchers du marque-page partent dans la file dans l'ordre où ils ont été posés** (#22636). Chaque geste est
 * remis à la file durable depuis sa propre coroutine ; sans file d'attente entre elles, le retrait d'un second toucher
 * peut atteindre la file AVANT l'ajout du premier quand celui-ci suspend, et le serveur garde un favori que l'écran a
 * retiré.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryViewerBookmarksOrderTest {

    @Test
    fun `a second tap is handed to the queue only once the first one is`() = runTest {
        val firstHandedOff = CompletableDeferred<Unit>()
        val calls = mutableListOf<String>()
        val bookmarks = StoryViewerBookmarks(CoroutineScope(UnconfinedTestDispatcher(testScheduler))) { _, on ->
            calls += "start:$on"
            if (on) firstHandedOff.await()
            calls += "end:$on"
        }
        val story = StoryItem(id = "s1", isBookmarkedByMe = false, bookmarkCount = 0)
        bookmarks.show(story)

        bookmarks.toggle(story)
        bookmarks.toggle(story)

        assertThat(calls).containsExactly("start:true")
        firstHandedOff.complete(Unit)
        assertThat(calls).containsExactly("start:true", "end:true", "start:false", "end:false").inOrder()
    }
}
