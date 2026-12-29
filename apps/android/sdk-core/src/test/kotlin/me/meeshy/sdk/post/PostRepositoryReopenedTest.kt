package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.model.PostEngagementPatch
import me.meeshy.sdk.model.net.PublicationReads
import me.meeshy.sdk.net.api.PostApi
import org.junit.Test

/**
 * #26655 — un détail rouvert dans les cinq minutes ne relit pas le post : la copie que sa lecture a rendue a suivi tout ce
 * qui lui est arrivé depuis, ou elle n'est plus fraîche.
 */
class PostRepositoryReopenedTest {

    private var span: Any? = Any()
    private var reader = MeeshyUser(id = "me", username = "me", systemLanguage = "fr")
    private val clock = object : CacheClock {
        override fun nowMillis(): Long = 1_000L
    }
    private val api: PostApi = mockk(relaxed = true)
    private val reads = PublicationReads({ span }, { publicationReaderOf(reader) }, clock::nowMillis)
    private val repository = PostRepository(api, mockk(relaxed = true), clock, reads = reads)

    private val served = ApiPost(id = "p1", content = "Lu", likeCount = 3, commentCount = 1, isLikedByMe = false)

    private suspend fun read() {
        coEvery { api.getPost("p1") } returns ApiResponse(success = true, data = served)
        repository.getPost("p1")
    }

    @Test
    fun `a post just read is fresh, and it is the read post that shows, not the feed card`() = runTest {
        coEvery { api.getFeed(any(), any()) } returns
            ApiResponse(success = true, data = listOf(ApiPost(id = "p1", content = "Carte")), pagination = Pagination(nextCursor = null, hasMore = false))
        repository.refresh()
        assertThat(repository.isFreshlyRead("p1")).isFalse()

        read()

        assertThat(repository.isFreshlyRead("p1")).isTrue()
        assertThat(repository.lastRead("p1")?.content).isEqualTo("Lu")
    }

    @Test
    fun `a cut, an edit, a deletion, other languages or a closed account make the next opening read it`() = runTest {
        val cancels = mapOf<String, suspend () -> Unit>(
            "cut" to { span = Any() },
            "edit" to { repository.applyPostUpdate(served.copy(content = "Corrigé")) },
            "deletion" to { repository.applyDeletion("p1") },
            "languages" to { reader = reader.copy(regionalLanguage = "es") },
            "account" to { repository.clear() },
            "own edit" to { repository.update("p1", content = "Corrigé") },
        )
        cancels.forEach { (why, happens) ->
            read()
            assertWithMessage(why).that(repository.isFreshlyRead("p1")).isTrue()
            happens()
            assertWithMessage(why).that(repository.isFreshlyRead("p1")).isFalse()
        }
    }

    @Test
    fun `live counts, a translation and my own heart are written in the copy, which stays fresh`() = runTest {
        read()

        repository.applyEngagement("p1") { PostEngagementPatch.commented(it, 6) }
        repository.applyTranslationUpdate("p1", "es", ApiPostTranslationEntry(text = "Leído"))
        repository.setLiked("p1", true)

        val kept = repository.lastRead("p1")!!
        assertThat(kept.commentCount).isEqualTo(6)
        assertThat(kept.translations?.get("es")?.text).isEqualTo("Leído")
        assertThat(kept.isLikedByMe).isTrue()
        assertThat(kept.likeCount).isEqualTo(4)
        assertThat(repository.isFreshlyRead("p1")).isTrue()
    }

    @Test
    fun `a heart set on the feed card is not counted twice in the copy`() = runTest {
        coEvery { api.getFeed(any(), any()) } returns
            ApiResponse(success = true, data = listOf(served), pagination = Pagination(nextCursor = null, hasMore = false))
        repository.refresh()
        read()

        repository.setLiked("p1", true)

        assertThat(repository.lastRead("p1")?.likeCount).isEqualTo(4)
        assertThat(repository.cachedPost("p1")?.likeCount).isEqualTo(4)
    }

    @Test
    fun `a failed read leaves nothing fresh`() = runTest {
        coEvery { api.getPost("p1") } throws java.io.IOException("offline")
        repository.getPost("p1")
        assertThat(repository.isFreshlyRead("p1")).isFalse()
    }
}
