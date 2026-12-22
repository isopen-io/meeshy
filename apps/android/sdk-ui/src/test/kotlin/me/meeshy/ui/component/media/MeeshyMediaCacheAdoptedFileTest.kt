package me.meeshy.ui.component.media

import android.content.Context
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.media.MediaCacheDirs
import me.meeshy.sdk.media.TypedMediaCache
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #25952 — à l'accusé, `MediaAdoption` range le fichier envoyé ENTIER dans le cache typé, à côté des tronçons Media3.
 * Le lecteur vidéo ne lisait que les tronçons : une vidéo que le serveur a réécrite repassait par le réseau. L'hôte
 * `.invalid` ne se résout jamais : ce qui se lit ici vient du disque.
 */
@UnstableApi
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyMediaCacheAdoptedFileTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val cache = MeeshyMediaCache.get(context)

    /** La racine du singleton, pas celle du contexte : Robolectric en donne une neuve à chaque témoin, le cache garde la première. */
    private val root = generateSequence(cache.spansDir(MediaCacheCategory.VIDEO)) { it.parentFile }.first { it.name == "media-cache" }.parentFile!!
    private val typed = TypedMediaCache(MediaCacheDirs(root, root))
    private val clip = "https://gate.invalid/api/v1/attachments/file/${UUID.randomUUID()}/sent.mp4"
    private val content = ByteArray(6_000) { (it % 251).toByte() }

    private fun adopt(url: String): File = runBlocking {
        val staged = File(typed.stagingDir(MediaCacheCategory.VIDEO), "${UUID.randomUUID()}.mp4").apply { writeBytes(content) }
        typed.store(MediaCacheCategory.VIDEO, url, staged)
    }

    private fun played(url: String): ByteArray {
        val source = cache.playbackDataSourceFactory(MediaCacheCategory.VIDEO, url).createDataSource()
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(1_024)
        try {
            source.open(DataSpec.Builder().setUri(Uri.parse(url)).build())
            while (true) {
                val read = source.read(buffer, 0, buffer.size)
                if (read == C.RESULT_END_OF_INPUT) break
                out.write(buffer, 0, read)
            }
        } finally {
            source.close()
        }
        return out.toByteArray()
    }

    @Test
    fun `la video adoptee a l accuse se lit depuis son fichier sans reseau`() {
        adopt(clip)

        assertThat(played(clip)).isEqualTo(content)
    }

    @Test
    fun `une video adoptee n est jamais retelechargee par le prechargement`() {
        adopt(clip)

        assertThat(runBlocking { cache.prefetch(MediaCacheCategory.VIDEO, clip) }).isTrue()
    }

    @Test
    fun `une video absente de l appareil ne pretend pas y etre`() {
        assertThat(runBlocking { cache.prefetch(MediaCacheCategory.VIDEO, clip) }).isFalse()
    }

    @Test
    fun `le compte suivant ne relit pas la video adoptee par le precedent`() {
        val file = adopt(clip)

        AccountMediaWipe.wipe(context)

        assertThat(file.exists()).isFalse()
    }
}
