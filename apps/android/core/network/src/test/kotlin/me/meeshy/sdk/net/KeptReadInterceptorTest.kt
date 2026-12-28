package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import java.util.Base64

class KeptReadInterceptorTest {

    /** La passerelle : elle rend 304 quand le validateur reçu désigne son corps actuel, comme `conditionalGetOnSend`. */
    private class Gateway(
        val memory: KeptReadMemory = KeptReadMemory(1_000_000),
        private val shelf: KeptReadShelf = KeptReadShelf.NONE,
    ) {
        var whileServing: () -> Unit = {}
        val validators = mutableListOf<String?>()
        val statuses = mutableListOf<Int>()
        val bodies = mutableMapOf<String, String>()
        var served: String = "v1"
        var status = 200
        var validates = true
        var cacheControl: String? = null

        private val client = OkHttpClient.Builder()
            .addInterceptor(KeptReadInterceptor(memory) { shelf })
            .addInterceptor { chain ->
                val request = chain.request()
                val body = bodies[request.url.encodedPath] ?: served
                val etag = "\"$body\""
                validators += request.header("If-None-Match")
                val unchanged = status == 200 && validates && request.header("If-None-Match") == etag
                statuses += if (unchanged) 304 else status
                whileServing()
                Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(statuses.last()).message("m")
                    .apply { if (validates) header("ETag", etag) }
                    .apply { cacheControl?.let { header("Cache-Control", it) } }
                    .body((if (unchanged) "" else body).toResponseBody("application/json".toMediaType()))
                    .build()
            }
            .build()

        fun read(path: String, token: String = "t1", method: String = "GET", validator: String? = null): Pair<Int, String> =
            answer(path, RequestCredential.Bearer(token), method, validator)

        fun readAsGuest(path: String, sessionToken: String): Pair<Int, String> =
            answer(path, RequestCredential.AnonymousSession(sessionToken), "GET", null)

        private fun answer(path: String, credential: RequestCredential, method: String, validator: String?): Pair<Int, String> {
            val request = credential.applyTo(Request.Builder().url("https://gate.meeshy.me/api/v1/$path").method(method, null))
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
    fun `the first comments page and the sticker packs are kept too, the next comments page never is`() {
        val gateway = Gateway()
        listOf("posts/$POST/comments?limit=20&replies=2", "sticker-packs", "sticker-packs/installed").forEach {
            gateway.validators.clear()
            gateway.read(it)
            gateway.read(it)
            assertThat(gateway.validators.last()).isEqualTo("\"v1\"")
        }
        listOf("posts/$POST/comments?cursor=abc", "posts/search?q=abc", "posts/nearby/density?lat=1", "posts/$POST/views", "conversations").forEach {
            gateway.validators.clear()
            gateway.read(it)
            gateway.read(it)
            assertThat(gateway.validators).containsExactly(null, null)
        }
    }

    @Test
    fun `two connections with nothing new cost a 304 on the notifications and my profile, never on the disk`() {
        val disk = Disk()
        listOf("notifications?limit=30", "notifications/counts", "auth/me").forEach { path ->
            val gateway = Gateway(shelf = disk)
            gateway.read(path, token = "a")

            assertThat(gateway.read(path, token = "a")).isEqualTo(200 to "v1")
            assertThat(gateway.statuses).containsExactly(200, 304).inOrder()

            gateway.read(path, token = "b")
            assertThat(gateway.validators.last()).isNull()
        }
        assertThat(disk.rested).isEmpty()

        val gateway = Gateway()
        listOf("notifications?cursor=abc", "relations/states", "relations/65f0c0ffee65f0c0ffee65f0", "relations").forEach { path ->
            repeat(2) { gateway.read(path) }
        }
        assertThat(gateway.validators.toSet()).containsExactly(null)
    }

    @Test
    fun `an answer the gateway forbids to store is kept nowhere`() {
        val disk = Disk()
        val gateway = Gateway(shelf = disk)
        gateway.cacheControl = "private, no-store"

        repeat(2) { gateway.read("posts/feed?limit=30") }

        assertThat(gateway.validators).containsExactly(null, null)
        assertThat(disk.rested).isEmpty()
    }

    @Test
    fun `every feed is read again for a 304, its next pages as its first`() {
        val gateway = Gateway()

        val validators = FEEDS.flatMap { listOf(it, "$it?cursor=abc&limit=20") }.associateWith { feed ->
            gateway.validators.clear()
            repeat(2) { gateway.read(feed) }
            gateway.validators.toList()
        }

        assertThat(validators.filterValues { it != listOf(null, "\"v1\"") }).isEmpty()
        assertThat(validators).hasSize(FEEDS.size * 2)
    }

    @Test
    fun `scrolling far down a feed does not cost its first page a second download`() {
        val gateway = Gateway(KeptReadMemory()).apply { served = "x".repeat(150_000) }
        gateway.read("posts/feed?limit=30")
        (1..15).forEach { gateway.read("posts/feed?limit=30&cursor=$it") }

        gateway.read("posts/feed?limit=30")

        assertThat(gateway.statuses.last()).isEqualTo(304)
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
    fun `a renewed token of the same account still costs a 304`() {
        val gateway = Gateway()
        gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 1))

        val again = gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 2))

        assertThat(again).isEqualTo(200 to "v1")
        assertThat(gateway.validators).containsExactly(null, "\"v1\"").inOrder()
    }

    @Test
    fun `what one account was served never answers another, each under its own token`() {
        val gateway = Gateway()
        gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 1))

        gateway.read("posts/feed", token = sessionToken("u2", issuedAt = 1))
        gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 1))

        assertThat(gateway.validators).containsExactly(null, null, null)
    }

    @Test
    fun `a guest keeps its own reads and never answers from an account's`() {
        val gateway = Gateway()
        gateway.read("posts/$POST", token = sessionToken("u1", issuedAt = 1))

        gateway.readAsGuest("posts/$POST", sessionToken = "guest-1")
        gateway.readAsGuest("posts/$POST", sessionToken = "guest-1")
        gateway.readAsGuest("posts/$POST", sessionToken = "guest-2")

        assertThat(gateway.validators).containsExactly(null, null, "\"v1\"", null).inOrder()
    }

    @Test
    fun `an account that closed left nothing, not even for itself when it signs back in`() {
        val gateway = Gateway()
        gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 1))

        gateway.memory.clear()
        val back = gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 2))

        assertThat(back).isEqualTo(200 to "v1")
        assertThat(gateway.validators).containsExactly(null, null)
    }

    @Test
    fun `an answer that lands once the account has closed is not kept`() {
        val gateway = Gateway().apply { whileServing = { memory.clear() } }
        gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 1))
        gateway.whileServing = {}

        gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 1))

        assertThat(gateway.validators).containsExactly(null, null)
    }

    @Test
    fun `an answer that lands once another account reads is not kept for that one`() {
        val gateway = Gateway().apply { served = "for u1" }
        gateway.whileServing = {
            gateway.whileServing = {}
            gateway.served = "for u2"
            gateway.read("posts/feed", token = sessionToken("u2", issuedAt = 1))
        }
        gateway.read("posts/feed", token = sessionToken("u1", issuedAt = 1))

        val again = gateway.read("posts/feed", token = sessionToken("u2", issuedAt = 1))

        assertThat(again).isEqualTo(200 to "for u2")
        assertThat(gateway.validators).containsExactly(null, null, "\"for u2\"").inOrder()
    }

    @Test
    fun `an account that closed leaves its whole room to the next one`() {
        val gateway = Gateway(KeptReadMemory(100)).apply { served = "x".repeat(40) }
        val first = sessionToken("u1", issuedAt = 1)
        listOf("posts/feed", "posts/$POST").forEach { gateway.read(it, token = first) }

        gateway.memory.clear()
        gateway.validators.clear()
        val next = sessionToken("u2", issuedAt = 1)
        repeat(2) { listOf("posts/feed", "posts/$POST").forEach { gateway.read(it, token = next) } }

        assertThat(gateway.validators).containsExactly(null, null, "\"${"x".repeat(40)}\"", "\"${"x".repeat(40)}\"").inOrder()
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
        val gateway = Gateway(KeptReadMemory(100))
        val posts = listOf("a", "b", "c").map { it.repeat(24) }
        posts.forEach { gateway.bodies["/api/v1/posts/$it"] = it.first().toString().repeat(40) }

        posts.forEach { gateway.read("posts/$it") }
        gateway.validators.clear()
        gateway.read("posts/${posts[2]}")
        gateway.read("posts/${posts[0]}")

        assertThat(gateway.validators).containsExactly("\"${"c".repeat(40)}\"", null).inOrder()
    }

    /** Le disque d'un compte : ce qu'un lancement range, le suivant le retrouve ; sans compte connecté, rien. */
    private class Disk(var owner: String? = "lea") : KeptReadShelf {
        val rested = mutableMapOf<String, KeptBody>()

        override fun reader(): KeptReadShelf.Reader? = owner?.let { account ->
            object : KeptReadShelf.Reader {
                override fun load(key: String): KeptBody? = rested["$account|$key"]
                override fun save(key: String, body: KeptBody) { rested["$account|$key"] = body }
                override fun drop(key: String) { rested.remove("$account|$key") }
            }
        }
    }

    @Test
    fun `after a restart the first read goes out with its validator and a 304 answers the kept page`() {
        val disk = Disk()
        Gateway(shelf = disk).read("posts/feed", token = "before")
        val restarted = Gateway(shelf = disk)

        assertThat(restarted.read("posts/feed", token = "after")).isEqualTo(200 to "v1")
        assertThat(restarted.statuses).containsExactly(304)
        assertThat(disk.rested.keys.joinToString()).doesNotContain("before")
    }

    @Test
    fun `only what is reopened rests on the disk, never the people, the settings or the next pages`() {
        val disk = Disk()
        val gateway = Gateway(shelf = disk)
        listOf(
            "directory/contacts", "directory/friend-requests", "me/preferences", "conversations?offset=0&limit=50", "translation-requests",
            "posts/user/$POST", "posts/feed?cursor=abc", "sticker-packs/aliases",
        ).forEach { gateway.read(it) }
        assertThat(disk.rested).isEmpty()

        listOf("posts/feed", "posts/$POST", "posts/$POST/comments", "sticker-packs", "sticker-packs/installed").forEach { gateway.read(it) }
        assertThat(disk.rested).hasSize(5)
    }

    @Test
    fun `another account starts from nothing after a restart`() {
        val disk = Disk()
        Gateway(shelf = disk).read("posts/feed")
        disk.owner = "sam"
        val restarted = Gateway(shelf = disk)

        restarted.read("posts/feed")

        assertThat(restarted.validators).containsExactly(null)
    }

    @Test
    fun `a post whose reading is counted never rests on the disk`() {
        val disk = Disk()
        val gateway = Gateway(shelf = disk)
        gateway.read("posts/$POST")
        assertThat(disk.rested).hasSize(1)

        gateway.served = "{'data':{'referenceAccess':{'state':'granted'}}}".replace('\'', '"')
        gateway.read("posts/$POST")
        assertThat(disk.rested).isEmpty()

        gateway.served = "{'data':{'referenceAccess':null}}".replace('\'', '"')
        gateway.read("posts/$POST")
        assertThat(disk.rested).hasSize(1)
    }

    @Test
    fun `a post that is gone leaves the disk`() {
        val disk = Disk()
        val gateway = Gateway(shelf = disk)
        gateway.read("posts/$POST")
        gateway.status = 404

        gateway.read("posts/$POST")

        assertThat(disk.rested).isEmpty()
    }

    private companion object {
        const val POST = "65f0c0ffee65f0c0ffee65f0"

        /** Les fils dont le corps ne porte aucun identifiant tiré au hasard, en production comme sur dev. */
        val FEEDS = listOf(
            "posts/feed", "posts/feed/reels", "posts/feed/stories", "posts/stories/mine", "posts/feed/statuses",
            "posts/feed/statuses/discover", "posts/bookmarks", "posts/user/$POST", "posts/community/$POST",
        )

        /** La charge de `signSessionToken` (`session-jwt.ts`), la même sur la passerelle de production. */
        fun sessionToken(userId: String, issuedAt: Long): String {
            val claims = """{"userId":"$userId","username":"$userId","role":"USER","sid":"s1","gen":0,"iat":$issuedAt,"exp":4102444800}"""
            return "h." + Base64.getUrlEncoder().withoutPadding().encodeToString(claims.toByteArray()) + ".s"
        }
    }
}
