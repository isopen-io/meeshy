package me.meeshy.ui.component.media

import android.content.Context
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #26356 — l'adresse d'une pièce échoit, son identité non : la vidéo d'un fond se télécharge UNE fois, sous l'adresse du
 * moment, et se relit ensuite sous son identité, sans réseau.
 */
@UnstableApi
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyMediaCacheIdentityTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val cache = MeeshyMediaCache.get(context)
    private val identity = "https://gate.meeshy.me/api/v1/attachments/${UUID.randomUUID()}"
    private val film = ByteArray(6_000) { (it % 251).toByte() }
    private val asked = CopyOnWriteArrayList<String>()
    private val client: OkHttpClient = OkHttpClient.Builder()
        .addInterceptor { chain ->
            asked += chain.request().url.toString()
            Response.Builder()
                .request(chain.request())
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body(film.toResponseBody("video/mp4".toMediaType()))
                .build()
        }
        .build()

    private fun signedAddress() = "https://gate.meeshy.me/api/v1/attachments/signed/${UUID.randomUUID()}/film.mp4"

    private fun <T> withMediaClient(block: () -> T): T {
        val previous = MeeshyMediaCache.networkCallFactory
        MeeshyMediaCache.networkCallFactory = Call.Factory { request -> client.newCall(request) }
        try {
            return block()
        } finally {
            MeeshyMediaCache.networkCallFactory = previous
        }
    }

    private fun bytesOf(url: String): Int {
        val source = cache.playbackDataSourceFactory(MediaCacheCategory.VIDEO, url).createDataSource()
        val buffer = ByteArray(1_024)
        var total = 0
        try {
            source.open(DataSpec(Uri.parse(url)))
            while (true) {
                val read = source.read(buffer, 0, buffer.size)
                if (read == C.RESULT_END_OF_INPUT) return total
                total += read
            }
        } finally {
            source.close()
        }
    }

    @Test
    fun `une video telechargee sous une adresse qui echoit se relit sous son identite, sans rien redemander`() {
        val first = signedAddress()

        withMediaClient {
            assertThat(runBlocking { cache.prefetch(MediaCacheCategory.VIDEO, first, identity) }).isTrue()
            assertThat(runBlocking { cache.prefetch(MediaCacheCategory.VIDEO, signedAddress(), identity) }).isTrue()

            assertThat(runBlocking { cache.isOnDevice(MediaCacheCategory.VIDEO, identity) }).isTrue()
            assertThat(bytesOf(identity)).isEqualTo(film.size)
        }

        assertThat(asked).containsExactly(first)
    }

    @Test
    fun `sans identite donnee, l adresse reste la cle`() {
        val url = signedAddress()

        withMediaClient { assertThat(runBlocking { cache.prefetch(MediaCacheCategory.VIDEO, url) }).isTrue() }

        assertThat(cache.isFullyCached(MediaCacheCategory.VIDEO, MeeshyMediaCacheKey.of(url))).isTrue()
        assertThat(runBlocking { cache.isOnDevice(MediaCacheCategory.VIDEO, identity) }).isFalse()
    }
}
