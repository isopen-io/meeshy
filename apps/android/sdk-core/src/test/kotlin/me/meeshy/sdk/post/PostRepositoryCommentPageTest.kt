package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.PagedResult
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.outbox.OutboxRepository
import okhttp3.HttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Test

/**
 * #26655 — la page de commentaires DEMANDE les premières réponses, de l'assemblage HTTP de production jusqu'à ce que
 * l'écran lit. `replies-2` est le corps que la route sert (relevé avec `apps/web/src/test-support/served-comments-page.ts`),
 * `without-replies` celui d'une passerelle qui ignore le paramètre : les mêmes racines, aucun aperçu.
 */
class PostRepositoryCommentPageTest {

    private val server = MockWebServer().apply { start() }
    private val api = MeeshyApi.create(
        MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
        InMemoryTokenStore(),
    )
    private val repository = PostRepository(api.service(PostApi::class.java), mockk<OutboxRepository>(relaxed = true))

    @After
    fun tearDown() = server.shutdown()

    private fun served(page: String): String =
        requireNotNull(javaClass.classLoader?.getResourceAsStream("comment-page/$page.json")) { page }.use { it.readBytes().decodeToString() }

    private suspend fun read(page: String, cursor: String? = null): Pair<HttpUrl, PagedResult<List<ApiPostComment>>> {
        server.enqueue(MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json").setBody(served(page)))
        val read = repository.commentPage(POST, cursor, limit = 20) as NetworkResult.Success
        return requireNotNull(server.takeRequest().requestUrl) to read.data
    }

    @Test
    fun `la premiere page demande deux reponses par racine`() = runTest {
        val (asked, _) = read("replies-2")

        assertThat(asked.encodedPath).isEqualTo("/api/v1/posts/$POST/comments")
        assertThat(asked.queryParameter("replies")).isEqualTo("2")
        assertThat(asked.queryParameter("limit")).isEqualTo("20")
        assertThat(asked.queryParameter("cursor")).isNull()
    }

    @Test
    fun `la page suivante les demande aussi, au curseur servi`() = runTest {
        val (asked, _) = read("replies-2", cursor = "served-20")

        assertThat(asked.queryParameter("replies")).isEqualTo("2")
        assertThat(asked.queryParameter("cursor")).isEqualTo("served-20")
    }

    @Test
    fun `les reponses servies arrivent avec leur racine, et la suite avec son curseur`() = runTest {
        val roots = read("replies-2").second.data.associateBy { it.id }

        val whole = requireNotNull(roots.getValue(SHORT_ROOT).repliesPreview)
        assertThat(whole.items.map { it.id }).containsExactly("0000000000000000000000dd")
        assertThat(whole.hasMore).isFalse()
        val long = requireNotNull(roots.getValue(LONG_ROOT).repliesPreview)
        assertThat(long.items.map { it.id }).containsExactly("0000000000000000000000c9", "0000000000000000000000ca").inOrder()
        assertThat(long.items.map { it.parentId }.distinct()).containsExactly(LONG_ROOT)
        assertThat(long.hasMore).isTrue()
        assertThat(long.nextCursor).isNotEmpty()
        assertThat(roots.getValue(BARE_ROOT).repliesPreview).isNull()
    }

    @Test
    fun `une passerelle qui ignore le parametre rend les memes racines, sans apercu`() = runTest {
        val older = read("without-replies").second

        assertThat(older.data.mapNotNull { it.repliesPreview }).isEmpty()
        assertThat(older.data).isEqualTo(read("replies-2").second.data.map { it.copy(repliesPreview = null) })
        assertThat(older.data.single { it.id == LONG_ROOT }.replyCount).isEqualTo(4)
        assertThat(older.pagination?.hasMore).isFalse()
    }

    private companion object {
        const val POST = "00000000000000000000000a"
        const val LONG_ROOT = "000000000000000000000065"
        const val SHORT_ROOT = "000000000000000000000068"
        const val BARE_ROOT = "000000000000000000000067"
    }
}
