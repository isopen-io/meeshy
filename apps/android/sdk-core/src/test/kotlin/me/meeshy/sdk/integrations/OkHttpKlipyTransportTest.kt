package me.meeshy.sdk.integrations

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.net.HttpClientContributor
import okhttp3.Cache
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException

/** Un serveur de la machine tient lieu de KLIPY : rien ne sort. */
class OkHttpKlipyTransportTest {
    @get:Rule
    val server = MockWebServer()

    @get:Rule
    val disk = TemporaryFolder()

    private val seen = mutableListOf<String>()

    private fun transport(): OkHttpKlipyTransport {
        val shared = OkHttpClient.Builder()
            .cache(Cache(disk.root, 1024 * 1024))
            .addInterceptor { chain ->
                seen += chain.request().url.toString()
                chain.proceed(chain.request().newBuilder().header("Authorization", "Bearer secret").build())
            }
            .build()
        val journal = HttpClientContributor.of("journal", 1) { it.addInterceptor { chain -> chain.proceed(chain.request()).also { seen += "vu" } } }
        return OkHttpKlipyTransport(shared, setOf(journal))
    }

    @Test
    fun `aucune identite Meeshy ne part, et rien ne s'ecrit ni dans un cache ni dans un journal`() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setBody("{}").setHeader("Cache-Control", "max-age=600")) }
        val transport = transport()
        val url = server.url("/api/v1/$KLIPY_KEY/gifs/trending").toString()

        repeat(2) { assertThat(transport.send(KlipyRequest(url)).body.decodeToString()).isEqualTo("{}") }

        assertThat(server.requestCount).isEqualTo(2)
        val first = server.takeRequest()
        assertThat(first.method).isEqualTo("GET")
        assertThat(first.getHeader("Authorization")).isNull()
        assertThat(seen).isEmpty()
    }

    @Test
    fun `un signalement part en POST JSON`() = runBlocking {
        server.enqueue(MockResponse())
        transport().send(KlipyRequest(server.url("/share").toString(), """{"q":"chat"}"""))
        val request = server.takeRequest()
        assertThat(request.method).isEqualTo("POST")
        assertThat(request.getHeader("Content-Type")).startsWith("application/json")
        assertThat(request.body.readUtf8()).isEqualTo("""{"q":"chat"}""")
    }

    @Test
    fun `un media au-dela de la borne ne se charge pas`() = runBlocking {
        server.enqueue(MockResponse().setBody(okio.Buffer().write(ByteArray(KlipyTransport.MAX_BYTES + 1))))
        val failure = runCatching { transport().send(KlipyRequest(server.url("/lourd").toString())) }.exceptionOrNull()
        assertThat(failure).isInstanceOf(IOException::class.java)
    }
}
