package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import java.util.concurrent.TimeUnit
import okhttp3.Interceptor
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test

class MessageWindowInterceptorTest {

    private fun sent(pathAndQuery: String, languages: List<String> = listOf("fr", "en"), post: Boolean = false): Request {
        var seen: Request? = null
        val request = Request.Builder().url("https://gate.meeshy.me/api/v1/$pathAndQuery").header("If-None-Match", "\"e1\"")
            .apply { if (post) post("{}".toRequestBody(null)) }.build()
        val chain = object : Interceptor.Chain {
            override fun request(): Request = request
            override fun proceed(request: Request): Response {
                seen = request
                return Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("m")
                    .body("".toResponseBody(null)).build()
            }
            override fun connection() = null
            override fun call(): okhttp3.Call = throw UnsupportedOperationException()
            override fun connectTimeoutMillis() = 0
            override fun withConnectTimeout(timeout: Int, unit: TimeUnit) = this
            override fun readTimeoutMillis() = 0
            override fun withReadTimeout(timeout: Int, unit: TimeUnit) = this
            override fun writeTimeoutMillis() = 0
            override fun withWriteTimeout(timeout: Int, unit: TimeUnit) = this
        }
        MessageWindowInterceptor { languages }.intercept(chain)
        return seen!!
    }

    @Test
    fun `l ouverture d un fil demande les langues du lecteur sans decompte, son validateur compris`() {
        val request = sent("conversations/c1/messages")
        assertThat(request.url.queryParameter("languages")).isEqualTo("fr,en")
        assertThat(request.url.queryParameter("total")).isEqualTo("false")
        assertThat(request.header("If-None-Match")).isEqualTo("\"e1\"")
    }

    @Test
    fun `la pagination arriere garde son curseur et ne recoit que les langues`() {
        val request = sent("conversations/c1/messages?limit=30&before=m9")
        assertThat(request.url.queryParameterNames).containsExactly("limit", "before", "languages")
        assertThat(request.url.queryParameter("before")).isEqualTo("m9")
    }

    @Test
    fun `un envoi et les autres routes partent tels quels`() {
        assertThat(sent("conversations/c1/messages", post = true).url.query).isNull()
        listOf("conversations/c1", "conversations/c1/messages/search?q=ab", "messages/m1/translations").forEach {
            assertThat(sent(it).url.toString()).isEqualTo("https://gate.meeshy.me/api/v1/$it")
        }
    }
}
