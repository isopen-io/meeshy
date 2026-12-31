package me.meeshy.sdk.thread

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.sdk.conversation.MessageWindowLanguages
import me.meeshy.sdk.conversation.MessageWindowLanguagesModule
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.net.api.ThreadRepliesApi
import me.meeshy.sdk.session.SessionRepository
import okhttp3.HttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Test

/**
 * #26651 — le fil de réponses, de l'assemblage HTTP de production jusqu'à ce que l'écran lit, sur les pages que la route
 * sert à un fil de quatre réponses lu deux par deux : `uncounted` par la passerelle qui ne compte plus, `counted` par
 * l'ancienne, qui ignore `total=false`. La seconde page est PLEINE et le fil ÉPUISÉ : c'est le seul rang où « il en reste »
 * deviné à la taille de la page et « il en reste » servi se contredisent.
 */
class ThreadRepliesWithoutTotalTest {

    private val server = MockWebServer().apply { start() }
    private val session = SessionRepository(mockk<AuthApi>(relaxed = true), InMemoryTokenStore()).apply { adopt(READER) }
    private val api = MeeshyApi.create(
        MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
        InMemoryTokenStore(),
        extraContributors = listOf(MessageWindowLanguagesModule.providesMessageWindowContributor(MessageWindowLanguages(dagger.Lazy { session }))),
    )
    private val thread = ThreadRepliesLoader(api.service(ThreadRepliesApi::class.java), mockk<MessageDao>())

    @After
    fun tearDown() = server.shutdown()

    private fun served(page: String): String =
        requireNotNull(javaClass.classLoader?.getResourceAsStream("message-window/$page.json")) { page }.use { it.readBytes().decodeToString() }

    private suspend fun read(page: String, offset: Int = 0): Pair<HttpUrl, ThreadRepliesPage> {
        server.enqueue(MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json").setBody(served(page)))
        val read = thread.load(CONVERSATION, PARENT, READER.id, PRISM, offset = offset, limit = PAGE)
        return requireNotNull(server.takeRequest().requestUrl) to read
    }

    @Test
    fun `la premiere page ne fait pas compter le fil et dit qu'il en reste`() = runTest {
        val (asked, page) = read("thread.first-page.uncounted")

        assertThat(asked.encodedPath).isEqualTo("/api/v1/conversations/$CONVERSATION/messages")
        assertThat(asked.queryParameter("replyToId")).isEqualTo(PARENT)
        assertThat(asked.queryParameter("limit")).isEqualTo("2")
        assertThat(asked.queryParameter("offset")).isNull()
        assertThat(asked.queryParameter("total")).isEqualTo("false")
        assertThat(asked.queryParameter("languages").orEmpty().split(",")).containsAtLeast("fr", "en")
        assertThat(page.replies.map { it.id }).containsExactly(SECOND, NEWEST).inOrder()
        assertThat(page.hasMore).isTrue()
    }

    @Test
    fun `la derniere page, pleine, dit que le fil est epuise`() = runTest {
        val (asked, page) = read("thread.last-page.uncounted", offset = PAGE)

        assertThat(asked.queryParameter("offset")).isEqualTo("2")
        assertThat(asked.queryParameter("total")).isEqualTo("false")
        assertThat(served("thread.last-page.uncounted")).doesNotContain("\"total\"")
        assertThat(page.replies.map { it.id }).containsExactly(OLDEST, THIRD).inOrder()
        assertThat(page.replies).hasSize(PAGE)
        assertThat(page.hasMore).isFalse()
    }

    @Test
    fun `l'ancienne passerelle, qui compte encore, rend les deux memes pages`() = runTest {
        val first = read("thread.first-page.counted").second
        val last = read("thread.last-page.counted", offset = PAGE).second

        assertThat(served("thread.first-page.counted")).contains("\"total\":4")
        assertThat(served("thread.last-page.counted")).contains("\"total\":4")
        assertThat(first).isEqualTo(read("thread.first-page.uncounted").second)
        assertThat(last).isEqualTo(read("thread.last-page.uncounted", offset = PAGE).second)
        assertThat(first.hasMore).isTrue()
        assertThat(last.replies).hasSize(PAGE)
        assertThat(last.hasMore).isFalse()
    }

    private companion object {
        const val CONVERSATION = "507f1f77bcf86cd799439101"
        const val PARENT = "507f1f77bcf86cd799439299"
        const val NEWEST = "507f1f77bcf86cd799439300"
        const val SECOND = "507f1f77bcf86cd799439301"
        const val THIRD = "507f1f77bcf86cd799439302"
        const val OLDEST = "507f1f77bcf86cd799439303"
        const val PAGE = 2
        val PRISM = listOf("fr", "en")
        val READER = MeeshyUser(id = "507f1f77bcf86cd799439166", username = "lecteur", systemLanguage = "fr", regionalLanguage = "en")
    }
}
