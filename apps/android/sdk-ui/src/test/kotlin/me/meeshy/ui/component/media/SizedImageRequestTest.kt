package me.meeshy.ui.component.media

import android.content.Context
import android.graphics.Bitmap
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import coil.ImageLoader
import coil.decode.DataSource
import coil.disk.DiskCache
import coil.request.CachePolicy
import coil.request.ErrorResult
import coil.request.ImageRequest
import coil.request.ImageResult
import coil.request.SuccessResult
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import me.meeshy.sdk.model.MeeshyImageVariant
import me.meeshy.sdk.model.SizedImage
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.util.Collections
import java.util.UUID

/** #26656 — une photo à la taille de sa case, comptée en requêtes : une seule au plus, aucune quand l'appareil la tient déjà. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SizedImageRequestTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val requested: MutableList<String> = Collections.synchronizedList(mutableListOf())

    /** Le chargeur de l'app et un réseau qui compte : la passerelle sert ses fichiers pour longtemps, une lecture du seul cache ne sort pas. */
    private val loader: ImageLoader = ImageLoader.Builder(context)
        .memoryCache(null)
        .diskCache { DiskCache.Builder().directory(Files.createTempDirectory("image_cache").toFile()).build() }
        .okHttpClient {
            OkHttpClient.Builder().addInterceptor { chain ->
                if (chain.request().cacheControl.onlyIfCached) return@addInterceptor chain.proceed(chain.request())
                requested += chain.request().url.toString()
                Response.Builder()
                    .request(chain.request())
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .header("Cache-Control", "public, max-age=31536000, immutable")
                    .sentRequestAtMillis(System.currentTimeMillis())
                    .receivedResponseAtMillis(System.currentTimeMillis())
                    .body(png().toResponseBody("image/png".toMediaType()))
                    .build()
            }.build()
        }
        .build()

    private val folder = "http://gate.test/api/v1/attachments/file/2026/12/${UUID.randomUUID()}"
    private val original = "$folder/photo.png"
    private val variant640 = "$folder/640.webp"
    private val variant1080 = "$folder/1080.webp"

    private fun photo(targetWidthPx: Int = 662, variants: List<Pair<Int, String>> = listOf(640 to variant640, 1080 to variant1080)) = SizedImage(
        original = original,
        originalWidth = 4000,
        variants = variants.map { (width, url) -> MeeshyImageVariant(width = width, height = width, url = url, size = width) },
        targetWidthPx = targetWidthPx,
    )

    private fun png(): ByteArray = ByteArrayOutputStream().also { out ->
        Bitmap.createBitmap(6, 4, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, out)
    }.toByteArray()

    private fun adopt(url: String) {
        val image = png()
        assertThat(CoilUploadedImageCache { loader }.adopt(MediaCacheCategory.IMAGES, url, image.size.toLong()) { image.inputStream() }).isTrue()
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun load(image: SizedImage, network: CachePolicy = CachePolicy.ENABLED): ImageResult {
        val request = ImageRequest.Builder(context).sized(image).networkCachePolicy(network).build()
        val result = MainScope().async { loader.execute(request) }
        val deadline = System.currentTimeMillis() + LOAD_TIMEOUT_MILLIS
        while (!result.isCompleted && System.currentTimeMillis() < deadline) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        return result.getCompleted()
    }

    @Test
    fun `une photo recue telecharge la variante de sa case, une fois, et la relit ensuite sans requete`() {
        assertThat(load(photo())).isInstanceOf(SuccessResult::class.java)
        assertThat((load(photo()) as SuccessResult).dataSource).isEqualTo(DataSource.DISK)

        assertThat(requested).containsExactly(variant1080)
    }

    @Test
    fun `la photo que l'auteur vient d'envoyer se relit de son appareil, sans aucune requete`() {
        adopt(original)

        assertThat((load(photo()) as SuccessResult).dataSource).isEqualTo(DataSource.DISK)

        assertThat(requested).isEmpty()
    }

    @Test
    fun `reseau refuse, une photo deja telechargee en entier se peint et une photo absente ne demande rien`() {
        assertThat(load(photo(), network = CachePolicy.DISABLED)).isInstanceOf(ErrorResult::class.java)
        adopt(original)
        assertThat(load(photo(), network = CachePolicy.DISABLED)).isInstanceOf(SuccessResult::class.java)

        assertThat(requested).isEmpty()
    }

    @Test
    fun `sans variante servie, l'original est demande`() {
        assertThat(load(photo(variants = emptyList()))).isInstanceOf(SuccessResult::class.java)

        assertThat(requested).containsExactly(original)
    }

    private companion object {
        const val LOAD_TIMEOUT_MILLIS = 10_000L
    }
}
