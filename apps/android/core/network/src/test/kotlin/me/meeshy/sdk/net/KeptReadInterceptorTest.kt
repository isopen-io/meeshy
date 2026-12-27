package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test

class KeptReadInterceptorTest {

    /** La passerelle : elle rend 304 quand le validateur reçu désigne son corps actuel, comme `conditionalGetOnSend`. */
    private class Gateway(private val capacity: Int = 1_000_000) {
        val validators = mutableListOf<String?>()
        val statuses = mutableListOf<Int>()
        val bodies = mutableMapOf<String, String>()
        var served: String = "v1"
        var status = 200
        var validates = true

        private val client = OkHttpClient.Builder()
            .addInterceptor(KeptReadInterceptor(capacity))
            .addInterceptor { chain ->
                val request = chain.request()
                val body = bodies[request.url.encodedPath] ?: served
                val etag = "\"$body\""
                validators += request.header("If-None-Match")
                val unchanged = status == 200 && validates && request.header("If-None-Match") == etag
                statuses += if (unchanged) 304 else status
                Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(statuses.last()).message("m")
                    .apply { if (validates) header("ETag", etag) }
                    .body((if (unchanged) "" else body).toResponseBody("application/json".toMediaType()))
                    .build()
            }
            .build()

        fun read(path: String, token: String = "t1", method: String = "GET", validator: String? = null): Pair<Int, String> {
            val request = Request.Builder().url("https://gate.meeshy.me/api/v1/$path").method(method, null)
                .header("Authorization", "Bearer $token")
                .apply { validator?.let { header("If-None-Match", it) } }
                .build()
            return client.newCall(request).execute().use { it.code to it.body!!.string() }
        }
    }

    @Test
    fun `an unchanged feed read again costs a 304 and still answers the whole page`() {
        val gateway = Gateway()

        gateway.read("posts/feed?limit=30")
        val again = gateway.read("posts/feed?limit=30")

        assertThat(again).isEqualTo(200 to "v1")
        assertThat(gateway.statuses).containsExactly(200, 304).inOrder()
    }

    @Test
    fun `a changed post answers its new body, then that one is the one kept`() {
        val gateway = Gateway()
        gateway.read("posts/$POST")
        gateway.served = "v2"

        assertThat(gateway.read("posts/$POST")).isEqualTo(200 to "v2")
        assertThat(gateway.read("posts/$POST")).isEqualTo(200 to "v2")
        assertThat(gateway.validators).containsExactly(null, "\"v1\"", "\"v2\"").inOrder()
    }

    @Test
    fun `the first comments page and the sticker packs are kept too, a next page never is`() {
        val gateway = Gateway()
        listOf("posts/$POST/comments?limit=20&replies=2", "sticker-packs", "sticker-packs/installed").forEach {
            gateway.validators.clear()
            gateway.read(it)
            gateway.read(it)
            assertThat(gateway.validators.last()).isEqualTo("\"v1\"")
        }
        listOf("posts/feed?cursor=abc", "posts/$POST/comments?cursor=abc", "posts/feed/reels", "posts/$POST/views", "conversations").forEach {
            gateway.validators.clear()
            gateway.read(it)
            gateway.read(it)
            assertThat(gateway.validators).containsExactly(null, null)
        }
    }

    @Test
    fun `what one account was served never answers another`() {
        val gateway = Gateway()
        gateway.read("posts/feed", token = "a")

        gateway.read("posts/feed", token = "b")
        gateway.read("posts/feed", token = "a")

        assertThat(gateway.validators).containsExactly(null, null, null)
    }

    @Test
    fun `a caller that sends its own validator gets the 304 it asked for`() {
        val gateway = Gateway()
        gateway.read("posts/$POST")

        assertThat(gateway.read("posts/$POST", validator = "\"v1\"")).isEqualTo(304 to "")
    }

    @Test
    fun `a gateway without validators and a failed read keep nothing`() {
        val gateway = Gateway().apply { validates = false }
        gateway.read("posts/feed")
        gateway.validates = true
        gateway.status = 500
        gateway.read("posts/feed")
        gateway.status = 200

        assertThat(gateway.read("posts/feed")).isEqualTo(200 to "v1")
        assertThat(gateway.validators).containsExactly(null, null, null)
    }

    @Test
    fun `the oldest bodies leave when the kept total goes past its bound`() {
        val gateway = Gateway(capacity = 100)
        val posts = listOf("a", "b", "c").map { it.repeat(24) }
        posts.forEach { gateway.bodies["/api/v1/posts/$it"] = it.first().toString().repeat(40) }

        posts.forEach { gateway.read("posts/$it") }
        gateway.validators.clear()
        gateway.read("posts/${posts[2]}")
        gateway.read("posts/${posts[0]}")

        assertThat(gateway.validators).containsExactly("\"${"c".repeat(40)}\"", null).inOrder()
    }

    private companion object {
        const val POST = "65f0c0ffee65f0c0ffee65f0"
    }
}
