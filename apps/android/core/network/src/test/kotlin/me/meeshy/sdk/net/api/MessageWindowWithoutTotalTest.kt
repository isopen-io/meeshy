package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.net.ConditionalResult
import me.meeshy.sdk.net.MessageWindowInterceptor
import org.junit.Test

/**
 * #26651 — ouvrir un fil ne fait plus compter tous ses messages : la première page part avec `total=false`, et ce que la
 * passerelle en rend se lit sans total.
 *
 * Les charges de `message-window/` sont les corps que la route de la passerelle sérialise (handler et schéma de réponse
 * réels, base simulée) pour la requête du témoin : `*.uncounted.json` par la passerelle qui honore le renoncement — aucun
 * décompte, `pagination.total` absent, `hasMore` mesuré — et `*.counted.json` par la passerelle d'avant, qui ignore le
 * paramètre, compte encore et sert son total. Les deux servent les mêmes messages.
 */
class MessageWindowWithoutTotalTest {

    private fun served(name: String): String =
        checkNotNull(javaClass.classLoader?.getResourceAsStream("message-window/$name")) { name }.use { it.readBytes().decodeToString() }

    private fun gateway(page: String) = RecordingHttp(responseBody = served(page), outer = MessageWindowInterceptor { READER })

    @Test
    fun `l ouverture d un fil part sans decompte sous son validateur, et sa page sans total se lit`() = runTest {
        val http = gateway("opening.uncounted.json")

        val opened = http.serve(MessageApi::class.java).listConditionalResult(CONVERSATION, ifNoneMatch = "\"held\"") as ConditionalResult.Fresh

        assertThat(http.only.path).isEqualTo("/api/v1/conversations/$CONVERSATION/messages")
        assertThat(http.only.queryParameter("total")).isEqualTo("false")
        assertThat(http.only.queryParameter("languages")).isEqualTo("fr,en")
        assertThat(http.only.header("If-None-Match")).isEqualTo("\"held\"")
        assertThat(opened.data.map { it.id }).containsExactly(NEWEST, SECOND, OLDEST).inOrder()
        assertThat(opened.pagination?.total).isNull()
        assertThat(opened.pagination?.hasMore).isFalse()
    }

    @Test
    fun `une page servie dit ce que sa requete portait, completee en chemin`() = runTest {
        val opened = gateway("opening.uncounted.json").serve(MessageApi::class.java)
            .listConditionalResult(CONVERSATION, ifNoneMatch = null) as ConditionalResult.Fresh

        assertThat(opened.asked).containsExactly("languages", "fr,en", "total", "false")
    }

    @Test
    fun `l apercu d un fil part sans decompte, et sa page sans total dit qu il reste des messages`() = runTest {
        val http = gateway("preview.uncounted.json")

        val page = http.serve(MessageApi::class.java).list(CONVERSATION, offset = 0, limit = 2)

        assertThat(http.only.queryParameter("total")).isEqualTo("false")
        assertThat(http.only.queryParameter("offset")).isEqualTo("0")
        assertThat(http.only.queryParameter("limit")).isEqualTo("2")
        assertThat(page.success).isTrue()
        assertThat(page.data?.map { it.id }).containsExactly(NEWEST, SECOND).inOrder()
        assertThat(page.pagination?.total).isNull()
        assertThat(page.pagination?.hasMore).isTrue()
        assertThat(page.cursorPagination?.hasMore).isTrue()
        assertThat(page.cursorPagination?.nextCursor).isEqualTo(SECOND)
    }

    @Test
    fun `les reponses d un message partent sans decompte, et leur page sans total dit qu il en reste`() = runTest {
        val http = gateway("replies.uncounted.json")

        val page = http.serve(ThreadRepliesApi::class.java).replies(CONVERSATION, parentMessageId = PARENT, limit = 2)

        assertThat(http.only.queryParameter("total")).isEqualTo("false")
        assertThat(http.only.queryParameter("replyToId")).isEqualTo(PARENT)
        assertThat(page.data?.map { it.replyToId }).containsExactly(PARENT, PARENT)
        assertThat(page.pagination?.total).isNull()
        assertThat(page.pagination?.hasMore).isTrue()
    }

    @Test
    fun `une passerelle plus ancienne compte encore, et l ouverture lit la meme page sous son total`() = runTest {
        val older = gateway("opening.counted.json")

        val counted = older.serve(MessageApi::class.java).listConditionalResult(CONVERSATION, ifNoneMatch = null) as ConditionalResult.Fresh
        val uncounted = gateway("opening.uncounted.json").serve(MessageApi::class.java)
            .listConditionalResult(CONVERSATION, ifNoneMatch = null) as ConditionalResult.Fresh

        assertThat(older.only.queryParameter("total")).isEqualTo("false")
        assertThat(counted.pagination?.total).isEqualTo(3)
        assertThat(counted.data).isEqualTo(uncounted.data)
        assertThat(counted.pagination?.hasMore).isFalse()
    }

    @Test
    fun `une passerelle plus ancienne compte encore, et ce qui reste a lire se dit pareil sous son total`() = runTest {
        val older = gateway("preview.counted.json").serve(MessageApi::class.java).list(CONVERSATION, offset = 0, limit = 2)
        val current = gateway("preview.uncounted.json").serve(MessageApi::class.java).list(CONVERSATION, offset = 0, limit = 2)
        val olderReplies = gateway("replies.counted.json").serve(ThreadRepliesApi::class.java).replies(CONVERSATION, PARENT, limit = 2)
        val currentReplies = gateway("replies.uncounted.json").serve(ThreadRepliesApi::class.java).replies(CONVERSATION, PARENT, limit = 2)

        assertThat(older.pagination?.total).isEqualTo(3)
        assertThat(older.data).isEqualTo(current.data)
        assertThat(older.pagination?.hasMore).isTrue()
        assertThat(older.cursorPagination).isEqualTo(current.cursorPagination)
        assertThat(olderReplies.pagination?.total).isEqualTo(3)
        assertThat(olderReplies.data).isEqualTo(currentReplies.data)
        assertThat(olderReplies.pagination?.hasMore).isTrue()
    }

    @Test
    fun `une lecture par curseur ne renonce a rien, elle ne compte deja pas`() = runTest {
        val http = gateway("preview.uncounted.json")
        val api = http.serve(MessageApi::class.java)

        api.list(CONVERSATION, limit = 30, before = SECOND)
        api.listAfter(CONVERSATION, after = "2026-12-27T10:29:00.000Z", limit = 50)
        api.listAround(CONVERSATION, messageId = SECOND)
        api.listWindowAround(CONVERSATION, messageId = SECOND, limit = 30)

        assertThat(http.requests.map { it.hasQueryParameter("total") }).containsExactly(false, false, false, false)
        assertThat(http.requests.map { it.queryParameter("languages") }).containsExactly("fr,en", "fr,en", "fr,en", "fr,en")
    }

    private companion object {
        val READER = listOf("fr", "en")
        const val CONVERSATION = "507f1f77bcf86cd799439101"
        const val PARENT = "507f1f77bcf86cd799439299"
        const val NEWEST = "507f1f77bcf86cd799439200"
        const val SECOND = "507f1f77bcf86cd799439201"
        const val OLDEST = "507f1f77bcf86cd799439202"
    }
}
